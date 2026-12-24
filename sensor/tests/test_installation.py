"""Temporary filesystem and injected host tests for the managed sensor installer."""
from __future__ import annotations

from contextlib import closing
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sqlite3
import ssl
import shutil
import subprocess
import sys
import tarfile
from threading import Thread
from urllib.error import URLError

import pytest

from deployment.appliance.install import Installer, InstallError
from deployment.appliance.package import MANIFEST, RELEASE, build, digest, read_release
from sensor import SENSOR_VERSION
from sensor import cli, doctor
from sensor.config import ConfigError, backend_origin, load_token, parse_config, read_config
from sensor.config import tls_context
from sensor.daemon import SensorWatchDaemon
from sensor.delivery import CollectionPaused
from sensor.exporter.http_exporter import SensorExporter

ROOT = Path(__file__).resolve().parents[2]
FIXTURE_TOKEN = "fg_snr_local_fixture_only_do_not_emit"
SENSOR_ID = "8c9e2b10-0000-4000-8000-000000000001"


@pytest.fixture
def setup(tmp_path, monkeypatch):
    config = tmp_path / "sensor.json"
    credential = tmp_path / "sensor.token"
    state, spool, logs = (tmp_path / name for name in ("state", "spool", "logs"))
    for directory in (state, spool, logs):
        directory.mkdir(mode=0o700)
    (logs / "conn.log").write_text("", encoding="utf-8")
    raw = {
        "schema_version": 1, "profile": "archive", "sensor_id": SENSOR_ID, "spool": str(spool),
        "api_url": "https://factoryguard.example.invalid", "checkpoint": str(state / "checkpoint.sqlite3"),
    }

    def write():
        config.write_text(json.dumps(raw), encoding="utf-8")
        config.chmod(0o640)

    write()
    credential.write_text(FIXTURE_TOKEN + "\n", encoding="utf-8")
    credential.chmod(0o600)
    monkeypatch.setattr(doctor, "os_release", lambda: {"id": "ubuntu", "version": "22.04"})
    monkeypatch.setattr(doctor, "_service_account", lambda: ("pass", "Dedicated account"))
    monkeypatch.setattr(doctor, "_command", lambda *args: subprocess.CompletedProcess(args, 0, "yes", ""))
    monkeypatch.setattr(doctor.shutil, "which", lambda _name: None)
    actual_is_dir = Path.is_dir
    monkeypatch.setattr(Path, "is_dir", lambda path: actual_is_dir(path) or path.as_posix() == "/run/systemd/system")
    return config, credential, raw, write, state, spool, logs


def results(config, credential, **kwargs):
    output = doctor.run_doctor(config, credential, **kwargs)
    return output, {entry["id"]: entry for entry in output["checks"]}


def test_doctor_archive_json_contract_and_no_network_without_opt_in(setup, monkeypatch, capsys):
    config, token, _, _, state, _, _ = setup
    monkeypatch.setattr(doctor, "_backend_probe", lambda *_: pytest.fail("network access was not requested"))
    assert cli.main(["doctor", "--config", str(config), "--credential-file", str(token), "--json"]) == 0
    stdout = capsys.readouterr().out
    body = json.loads(stdout)
    assert body["schema_version"] == 1 and body["sensor_version"] == SENSOR_VERSION
    assert body["overall_status"] == "warning"
    assert not body["blocking_errors"] and FIXTURE_TOKEN not in stdout
    assert body["generated_at"].endswith("+00:00")
    by_id = {row["id"]: row["status"] for row in body["checks"]}
    assert by_id["zeek_version"] == "not_applicable"
    assert by_id["tls_certificate"] == "unknown" and by_id["backend_connectivity"] == "unknown"
    assert by_id["sqlite"] == "pass" and list(state.iterdir()) == []
    assert cli.main(["version"]) == 0
    assert capsys.readouterr().out.strip() == SENSOR_VERSION


def test_doctor_missing_production_requirements_are_blocking(setup, monkeypatch):
    path, token, raw, write, _, _, logs = setup
    raw.update(profile="live_zeek", logs=str(logs), spool=None)
    write()
    monkeypatch.setattr(doctor.sys, "version_info", (3, 9, 20))
    actual_import = doctor.importlib.import_module

    def import_module(name):
        if name == "venv":
            raise ModuleNotFoundError(name)
        return actual_import(name)

    monkeypatch.setattr(doctor.importlib, "import_module", import_module)
    report, by_id = results(path, token)
    assert {"python", "dependencies", "zeek_version"} <= set(report["blocking_errors"])
    assert by_id["archive_spool"]["status"] == "not_applicable"
    assert by_id["zeek_logs_readable"]["status"] == "pass"
    assert all(row["remediation"] for row in report["checks"] if row["status"] == "fail")


def test_doctor_detects_missing_paths_permissions_disk_and_sqlite_errors(setup, monkeypatch):
    path, token, raw, write, state, _, logs = setup
    raw.update(profile="live_zeek", logs=str(logs.parent / "missing"), spool=None)
    write()
    assert results(path, token)[1]["zeek_log_directory"]["status"] == "fail"
    raw["logs"] = str(logs)
    write()
    access = os.access
    monkeypatch.setattr(doctor.os, "access", lambda path, mode: False if path == logs else access(path, mode))
    monkeypatch.setattr(doctor.shutil, "disk_usage", lambda _: type("Usage", (), {"free": 64})())
    db = Path(raw["checkpoint"])
    db.write_bytes(b"not SQLite")
    db.chmod(0o600)
    result, by_id = results(path, token)
    assert {"filesystem_permissions", "disk_space", "sqlite"} <= set(result["blocking_errors"])
    assert by_id["zeek_logs_readable"]["status"] == "unknown"
    assert db.read_bytes() == b"not SQLite"
    assert list(state.iterdir()) == [db]


@pytest.mark.parametrize(("exception", "backend_message", "tls_status"), [
    (URLError(ssl.SSLCertVerificationError("fg_snr_tls_error_fixture")), "tls_verification_failed", "fail"),
    (URLError(ConnectionRefusedError("fg_snr_network_error_fixture")), "backend_unreachable", "unknown"),
])
def test_opt_in_probe_uses_one_fixed_endpoint_and_redacts_errors(setup, monkeypatch, exception, backend_message, tls_status):
    config, token, raw, _, _, _, _ = setup
    seen = []

    class Opener:
        def open(self, url, timeout):
            seen.append((url, timeout))
            raise exception

    monkeypatch.setattr(doctor.urllib.request, "build_opener", lambda *handlers: Opener())
    report, by_id = results(config, token, check_backend=True)
    assert seen == [(raw["api_url"] + "/api/v1/health", 5)]
    assert by_id["backend_connectivity"]["message"] == backend_message
    assert by_id["tls_certificate"]["status"] == tls_status
    assert "fg_snr_" not in json.dumps(report)


def test_missing_and_secret_bearing_configuration_is_not_echoed(setup, capsys):
    path, token, raw, write, _, _, _ = setup
    assert results(path.with_name("missing"), token)[1]["configuration"]["status"] == "fail"
    raw["api_url"] = f"https://user:{FIXTURE_TOKEN}@example.invalid/secret"
    write()
    assert cli.main(["doctor", "--config", str(path), "--credential-file", str(token), "--json", "--check-backend"]) == 2
    stdout = capsys.readouterr().out
    assert "backend_address" in json.loads(stdout)["blocking_errors"]
    assert FIXTURE_TOKEN not in stdout and "/secret" not in stdout
    raw["token"] = FIXTURE_TOKEN
    write()
    with pytest.raises(ConfigError, match="config_invalid"):
        read_config(path)


def test_managed_security_policy_and_legacy_safe_cli(setup, capsys):
    path, token, raw, write, _, _, logs = setup
    assert load_token(token) == FIXTURE_TOKEN
    assert parse_config(read_config(path)).profile == "archive"
    with pytest.raises(ConfigError):
        backend_origin("http://example.invalid")
    with pytest.raises(ConfigError):
        backend_origin("https://example.invalid|host")
    with pytest.raises(ConfigError):
        backend_origin("http://127.0.0.1")
    assert backend_origin("http://127.0.0.1:8000", True) == "http://127.0.0.1:8000"
    raw["logs"] = str(logs)
    write()
    with pytest.raises(ConfigError, match="profile_source_mismatch"):
        parse_config(read_config(path))
    assert cli.main(["normalize", "--logs", str(logs), "--sensor-id", "legacy-alias"]) == 0
    assert json.loads(capsys.readouterr().out)["sensor_id"] == "legacy-alias"


def test_actual_tls_rejects_unknown_ca_and_wrong_name(tmp_path):
    openssl = shutil.which("openssl")
    if openssl is None:
        pytest.skip("OpenSSL is needed to issue a temporary test certificate")
    key = tmp_path / "untrusted-key.pem"
    certificate = tmp_path / "temporary-ca.pem"
    subprocess.run([openssl, "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost",
                    "-keyout", str(key), "-out", str(certificate)], check=True, capture_output=True)
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append((self.path, self.headers.get("X-Sensor-Token"), self.headers.get("Authorization")))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"status":"ok","database":"ok","version":"fixture"}')

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(str(certificate), str(key))
        server.socket = context.wrap_socket(server.socket, server_side=True)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            origin = f"https://localhost:{server.server_port}"
            assert doctor._backend_probe(origin, tls_context()) == "tls_verification_failed"
            assert doctor._backend_probe(origin, tls_context(certificate)) == "ok"
            assert doctor._backend_probe(f"https://127.0.0.1:{server.server_port}", tls_context(certificate)) == "tls_verification_failed"
            assert seen == [("/api/v1/health", None, None)]
        finally:
            server.shutdown()
            thread.join()


def test_archive_refuses_live_pending_and_does_not_delete_it(setup):
    path, token, raw, _, state, spool, logs = setup
    exporter = SensorExporter(raw["api_url"], load_token(token))
    checkpoint = Path(raw["checkpoint"])
    watch = SensorWatchDaemon(SENSOR_ID, exporter, logs_dir=logs, checkpoint_path=checkpoint)
    with watch._checkpoint.transaction() as db:
        watch._checkpoint.stage(db, "fixture", {"capture_source": "sensor", "observations": [{}]}, {})
    assert results(path, token)[1]["sqlite"]["status"] == "fail"
    with pytest.raises(CollectionPaused, match="archive_checkpoint_contains_live_batches"):
        SensorWatchDaemon(SENSOR_ID, exporter, pcap_spool_dir=spool, checkpoint_path=checkpoint, archive_only=True)
    assert watch._checkpoint.health()["pending_batches"] == 1
    with closing(sqlite3.connect(checkpoint)) as db, db:
        db.execute("PRAGMA user_version=999")
    assert results(path, token)[1]["sqlite"]["status"] == "fail"


def expand(archive, root):
    root.mkdir()
    with tarfile.open(archive) as tar:
        for member in tar.getmembers():
            target = root / member.name
            target.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as contents:
                target.write_bytes(contents.read())
    return root


@pytest.fixture
def package(tmp_path):
    archive = build(ROOT, tmp_path / "out")
    return archive, expand(archive, tmp_path / "expanded")


def test_archive_integrity_and_byte_reproducibility(package, tmp_path):
    archive, expanded = package
    second = build(ROOT, tmp_path / "other")
    assert archive.read_bytes() == second.read_bytes()
    assert archive.with_name(archive.name + ".sha256").read_text().split()[0] == digest(archive.read_bytes())
    metadata, names = read_release(expanded)
    assert metadata["version"] == SENSOR_VERSION
    assert all(not any(x in name for x in (".env", ".pcap", ".sqlite", "__pycache__", "/tests/")) for name in names)
    assert FIXTURE_TOKEN.encode() not in (expanded / "deployment/appliance/sensor.example.json").read_bytes()
    launcher = (expanded / "deployment/appliance/install-sensor-appliance.sh").read_text()
    assert "ip addr" not in launcher and "iptables" not in launcher
    config = expanded / "deployment/appliance/sensor.example.json"
    config.write_text("{}")
    with pytest.raises(ValueError, match="manifest_checksum_mismatch"):
        read_release(expanded)


class SimulatedHost:
    def __init__(self):
        self.active = False
        self.calls = []

    def command(self, *args, check=True):
        self.calls.append(args)
        if "venv" in args:
            python = Path(args[-1]) / "bin/python"
            python.parent.mkdir(parents=True)
            python.touch()
        if "is-active" in args:
            return subprocess.CompletedProcess(args, 0 if self.active else 3)
        if "start" in args:
            self.active = True
        if "stop" in args:
            self.active = False
        return subprocess.CompletedProcess(args, 0)

    def chown(self, path, uid, gid):
        pass

    def check_started(self):
        assert self.active

    def protected(self, path, owner, writable_mask=0o022):
        assert path.exists() and not path.is_symlink()

    def account(self):
        return 17123, 17123


class WindowsInstaller(Installer):
    """Simulate version pointers on hosts where symlinks need elevation."""

    def switch(self, name, target):
        (self.base / name).write_text(target)

    def installed_pointer(self, name):
        link = self.base / name
        return link.read_text() if link.exists() else None


def simulate_new_release(package, version, checkpoint_format=1):
    release = package / RELEASE
    body = json.loads(release.read_text(encoding="utf-8"))
    body.update(version=version, checkpoint_format=checkpoint_format)
    release.write_text(json.dumps(body), encoding="utf-8")
    manifest = package / MANIFEST
    lines = manifest.read_text().splitlines()
    manifest.write_text("\n".join(f"{digest(release.read_bytes())}  {RELEASE}" if line.endswith("  " + RELEASE) else line
                                  for line in lines) + "\n", encoding="ascii")


def test_install_repeat_update_rollback_uninstall_preserve_state_and_config(package, tmp_path):
    _, expanded = package
    host = SimulatedHost()
    implementation = WindowsInstaller if os.name == "nt" else Installer
    install = implementation(tmp_path / "root", expanded, host)
    install.install("install")
    assert install.installed_pointer("current") == f"releases/{SENSOR_VERSION}" and install.unit.exists()
    assert not host.active and install.token.read_bytes() == b""
    install.token.write_text(FIXTURE_TOKEN)
    config = '{"schema_version":1,"profile":"archive"}'
    install.config.write_text(config)
    target = install.state / "checkpoints.sqlite3"
    with closing(sqlite3.connect(target)) as db, db:
        db.execute("PRAGMA user_version=1")
        db.execute("CREATE TABLE outbox(id TEXT, state TEXT)")
        db.executemany("INSERT INTO outbox VALUES (?,?)", [("retained", "pending"), ("rejected", "quarantined")])
    preserved = target.read_bytes()
    install.install("install")
    assert install.token.read_text() == FIXTURE_TOKEN and target.read_bytes() == preserved
    next_release = SENSOR_VERSION.rsplit(".", 1)[0] + "." + str(int(SENSOR_VERSION.rsplit(".", 1)[1]) + 1)
    simulate_new_release(expanded, next_release, checkpoint_format=2)
    host.active = True
    install.config.write_text('{"schema_version":999,"profile":"archive"}')
    with pytest.raises(InstallError, match="configuration_schema_incompatible_with_release"):
        install.install("update")
    assert host.active and target.read_bytes() == preserved
    install.config.write_text(config)
    install.install("update")
    assert install.installed_pointer("current") == f"releases/{next_release}"
    assert host.active and target.read_bytes() == preserved
    with closing(sqlite3.connect(target)) as db, db:
        db.execute("PRAGMA user_version=2")
    with pytest.raises(InstallError, match="checkpoint_incompatible_with_release"):
        install.rollback()
    with closing(sqlite3.connect(target)) as db, db:
        db.execute("PRAGMA user_version=1")
    install.rollback()
    assert install.installed_pointer("current") == f"releases/{SENSOR_VERSION}" and host.active
    install.uninstall()
    install.uninstall()
    assert not install.unit.exists() and install.token.read_text() == FIXTURE_TOKEN
    assert install.config.read_text() == config
    with closing(sqlite3.connect(target)) as db:
        assert db.execute("SELECT * FROM outbox ORDER BY id").fetchall() == [
            ("rejected", "quarantined"), ("retained", "pending"),
        ]
