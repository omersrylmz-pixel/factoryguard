"""Read-only installation checks, with an optional management HTTPS probe."""
from __future__ import annotations

import importlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from sensor import CHECKPOINT_FORMAT, MIN_PYTHON, SENSOR_VERSION
from sensor.config import (
    ConfigError, backend_origin, configured_path, load_token, protected_file,
    queue_limits, read_config, service_identity, tls_context, token_file,
)
from sensor.parsers.zeek import SUPPORTED_LOGS

try:
    import sqlite3
except ImportError:
    sqlite3 = None

try:
    import ssl
except ImportError:
    ssl = None


def os_release() -> dict:
    reader = getattr(platform, "freedesktop_os_release", None)
    read = reader() if sys.platform == "linux" and reader else {}
    os_id = read.get("ID", platform.system().lower())
    version = read.get("VERSION_ID", "")
    safe = lambda value: value if re.fullmatch(r"[A-Za-z0-9._-]{1,40}", value) else ""
    return {"id": safe(os_id), "version": safe(version) or None}


def check_dependencies() -> bool:
    if sqlite3 is None or ssl is None:
        return False
    try:
        for module in ("sqlite3", "ssl", "venv"):
            importlib.import_module(module)
        with closing(sqlite3.connect(":memory:")) as db:
            return db.execute("SELECT json_valid('{}')").fetchone()[0] == 1
    except (ImportError, sqlite3.Error):
        return False


def _command(*args):
    try:
        return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace",
                              timeout=5, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None


def _service_account():
    if os.name != "posix":
        return "not_applicable", "Linux service account is not applicable."
    import pwd
    try:
        account = pwd.getpwnam("factoryguard")
    except KeyError:
        return "fail", "Dedicated service account is missing."
    if account.pw_uid == 0 or not account.pw_shell.endswith(("/nologin", "/false")):
        return "fail", "The service account must be non-root and non-interactive."
    if os.geteuid() != account.pw_uid:
        return "unknown", "Run the installer verify action to check as the service account."
    return "pass", "Checks run as the dedicated service account."


def _backend_probe(origin, context):
    from sensor.exporter.http_exporter import _NoRedirect

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect(),
                                        urllib.request.HTTPSHandler(context=context))
    try:
        with opener.open(origin + "/api/v1/health", timeout=5) as response:
            body = json.loads(response.read(4096))
            if response.status != 200 or not isinstance(body, dict) or body.get("status") != "ok":
                return "unexpected_backend_response"
    except urllib.error.HTTPError as exc:
        exc.close()
        return "unexpected_backend_response"
    except (urllib.error.URLError, OSError) as exc:
        reason = exc.reason if isinstance(exc, urllib.error.URLError) else exc
        return "tls_verification_failed" if isinstance(reason, ssl.SSLError) else "backend_unreachable"
    except (ValueError, UnicodeError):
        return "unexpected_backend_response"
    return "ok"


def _inspect_checkpoint(target: Path, profile: str | None):
    if target.exists() or target.is_symlink():
        protected_file(target)
        with closing(sqlite3.connect(target.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as existing:
            if existing.execute("PRAGMA user_version").fetchone()[0] > CHECKPOINT_FORMAT:
                raise ConfigError("checkpoint_format_unsupported")
            if profile == "archive":
                tables = {row[0] for row in existing.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                for table, condition in (("outbox", "state IN ('pending','retry') AND "), ("pending", "")):
                    if table in tables and existing.execute(
                        f"SELECT 1 FROM {table} WHERE {condition}json_extract(batch,'$.capture_source')='sensor' LIMIT 1"
                    ).fetchone():
                        raise ConfigError("archive_checkpoint_contains_live_batches")
    with tempfile.TemporaryDirectory(prefix=".doctor-", dir=target.parent) as work:
        with closing(sqlite3.connect(Path(work) / "probe.sqlite3")) as probe:
            mode = probe.execute("PRAGMA journal_mode=WAL").fetchone()[0]
            probe.execute("CREATE TABLE probe(id INTEGER)")
            probe.commit()
            if mode != "wal":
                raise ConfigError("sqlite_wal_unavailable")


def run_doctor(config_path: Path, credential: Path | None = None, check_backend: bool = False) -> dict:
    checks = []

    def add(check_id, status, detail, remedy=None):
        checks.append({"id": check_id, "status": status, "message": detail, "remediation": remedy})

    try:
        system = os_release()
    except OSError:
        system = {"id": "unknown", "version": None}
    supported = system["id"] == "ubuntu" and system["version"] in ("22.04", "24.04")
    add("operating_system", "pass" if supported else "unknown" if system["id"] == "unknown" else "fail",
        "Target Ubuntu LTS detected." if supported else "This platform is outside the managed installation targets.",
        "Use Ubuntu Server 22.04 or 24.04 for the managed service.")
    python_ok = sys.version_info[:2] >= MIN_PYTHON
    add("python", "pass" if python_ok else "fail", "Python " + platform.python_version(), "Provide Python 3.10 or newer.")
    dependencies = check_dependencies()
    add("dependencies", "pass" if dependencies else "fail", "Sensor runtime requires stdlib venv, TLS and SQLite with JSON support.",
        "Install the distribution Python runtime and python3-venv. Verify the SQLite module.")
    systemd = _command("systemctl", "show", "--property=Version", "--value") if supported else None
    live_systemd = bool(systemd and systemd.returncode == 0 and Path("/run/systemd/system").is_dir())
    add("systemd", "not_applicable" if not supported else "pass" if live_systemd else "fail",
        "A booted systemd manager is required for managed service operations.", "Run on a systemd-booted Ubuntu host.")
    account_status, account_detail = _service_account()
    add("service_account", account_status, account_detail, "Use the installer and its verify action.")

    raw = None
    try:
        raw = read_config(config_path)
        if raw.get("profile") not in ("live_zeek", "archive"):
            raise ConfigError("invalid_profile")
        service_identity(raw)
        add("configuration", "pass", "Configuration and registered sensor UUID were accepted.")
    except (OSError, ValueError):
        add("configuration", "fail", "Configuration is missing, unreadable or invalid.",
            "Use the protected sensor.json template and set the server-issued sensor UUID and profile.")
    try:
        load_token(token_file(credential))
        add("credential", "pass", "A protected credential was readable. Backend authorization has not been tested.")
    except ConfigError:
        add("credential", "fail", "The sensor credential is missing, unsafe or invalid.",
            "Set the sensor token in the protected credential file and run verify.")
    profile = raw.get("profile") if raw and raw.get("profile") in ("live_zeek", "archive") else None

    limits = target = origin = ca = context = None
    if raw is not None:
        try:
            limits = queue_limits(raw)
            add("queue_limits", "pass", "The configured queue and retry limits are valid.")
        except ConfigError:
            add("queue_limits", "fail", "A queue or retry limit is invalid.", "Review limits in sensor.json.")
        try:
            target = configured_path(raw, "checkpoint") or Path("/var/lib/factoryguard-sensor/checkpoints.sqlite3")
            paths = [target.parent, *(path for name in ("logs", "spool") if (path := configured_path(raw, name)) is not None)]
            if any(not path.is_dir() for path in paths) or not os.access(target.parent, os.R_OK | os.W_OK | os.X_OK):
                raise ConfigError("permissions")
            if target.exists() or target.is_symlink():
                protected_file(target)
                if not os.access(target, os.R_OK | os.W_OK):
                    raise ConfigError("permissions")
            for path in paths[1:]:
                if not os.access(path, os.R_OK | os.X_OK):
                    raise ConfigError("permissions")
            if os.name == "posix" and target.parent.stat().st_mode & 0o077:
                raise ConfigError("state_directory_permissions")
            status = "pass" if account_status == "pass" else "unknown"
            add("filesystem_permissions", status, "Source and state permissions checked for the current account.",
                "Keep state at 0700 and grant the service read/traverse access to sources. Run verify as the service account.")
        except (OSError, ConfigError):
            add("filesystem_permissions", "fail", "Source or state paths are missing or have unsafe access.",
                "Check paths, directory ownership, traversal rights and protected SQLite file permissions.")
        try:
            origin = backend_origin(raw.get("api_url"), raw.get("allow_loopback_http") is True)
            add("backend_address", "pass", "A valid configured management URL was found.")
        except ConfigError:
            add("backend_address", "fail", "The management URL is invalid or does not use HTTPS.",
                "Set a valid HTTPS URL without embedded credentials, query or fragment.")
        try:
            ca = configured_path(raw, "ca_file")
            context = tls_context(ca)
            add("tls_trust", "pass", "Certificate and hostname verification are enabled. The trust store loaded.")
        except (ImportError, OSError, ValueError):
            add("tls_trust", "fail", "TLS trust could not be loaded.", "Install the trusted CA or correct the PEM CA file.")
    else:
        for check in ("queue_limits", "filesystem_permissions", "backend_address", "tls_trust"):
            add(check, "unknown", "Configuration could not be read.")

    if target and target.parent.is_dir():
        if sqlite3 is None:
            add("sqlite", "fail", "Python SQLite support is missing.", "Install the distribution Python SQLite module.")
        else:
            try:
                _inspect_checkpoint(target, profile)
                add("sqlite", "pass", "SQLite and a temporary WAL write succeeded for the current account.")
            except ConfigError as exc:
                messages = {
                    "checkpoint_format_unsupported": ("Checkpoint format is newer than this release.", "Restart with a compatible release."),
                    "archive_checkpoint_contains_live_batches": ("The checkpoint has pending live batches.",
                                                                "Drain them under the original live profile or use a separate archive checkpoint."),
                }
                detail, action = messages.get(str(exc), ("Checkpoint or SQLite WAL is unavailable.", "Correct state permissions or recover SQLite."))
                add("sqlite", "fail", detail, action)
            except (OSError, sqlite3.Error):
                add("sqlite", "fail", "SQLite access or a temporary WAL write failed.", "Check state permissions, disk and database integrity.")
        try:
            free = shutil.disk_usage(target.parent).free
            status = "unknown" if limits is None else "fail" if free < limits.min_disk_free else (
                "warning" if free < limits.min_disk_free + limits.queue_bytes + limits.quarantine_bytes else "pass"
            )
            add("disk_space", status, f"Available bytes on the state filesystem: {free}.",
                "Free space or place state on a larger volume. Budget for WAL and source retention.")
        except OSError:
            add("disk_space", "unknown", "Free disk space could not be measured.")
    else:
        for check in ("sqlite", "disk_space"):
            add(check, "unknown", "State directory is unavailable.")

    if profile == "live_zeek":
        binary = shutil.which("zeek")
        result = _command(binary, "--version") if binary else None
        version = re.search(r"\d+\.\d+(?:\.\d+)?", result.stdout + result.stderr) if result and result.returncode == 0 else None
        add("zeek_version", "pass" if version else "unknown" if binary else "fail",
            "Zeek " + version.group() if version else "Zeek version could not be verified.",
            "Make the external Zeek binary available to the service and verify its version.")
        try:
            directory = configured_path(raw, "logs")
            spool = configured_path(raw, "spool")
        except ConfigError:
            directory, spool = None, None
        log_dir_ok = bool(directory and directory.is_dir() and os.access(directory, os.R_OK | os.X_OK) and spool is None)
        add("zeek_log_directory", "pass" if log_dir_ok else "fail", "The live profile requires one readable Zeek log directory.",
            "Set logs to the authorized Zeek directory and leave spool null.")
        if log_dir_ok:
            candidates = [directory / f"{name}.{suffix}" for name in SUPPORTED_LOGS for suffix in ("log", "json")]
            primary = [path for path in candidates if path.name in ("conn.log", "conn.json")]
            try:
                existing = [path for path in candidates if not path.is_symlink() and path.is_file()]
                has_primary = any(path in existing for path in primary)
                for path in existing:
                    with path.open("rb") as stream:
                        stream.read(1)
            except OSError:
                has_primary = False
            add("zeek_logs_readable", "pass" if has_primary else "fail", "The conn log and existing supported logs must be readable.",
                "Wait for conn.log or conn.json and grant read access to the service account.")
        else:
            add("zeek_logs_readable", "unknown", "The configured log directory could not be read.")
        add("archive_spool", "not_applicable", "The live profile uses Zeek logs.")
    else:
        for check in ("zeek_version", "zeek_log_directory", "zeek_logs_readable"):
            add(check, "not_applicable" if profile == "archive" else "unknown", "Live Zeek checks depend on the selected profile.")
        if profile == "archive":
            try:
                spool = configured_path(raw, "spool")
                valid = bool(spool and spool.is_dir() and os.access(spool, os.R_OK | os.X_OK) and raw.get("logs") is None)
            except ConfigError:
                valid = False
            add("archive_spool", "pass" if valid else "fail", "The archive profile requires a readable PCAP spool.",
                "Set spool to an accessible archive directory and leave logs null.")
        else:
            add("archive_spool", "unknown", "The profile is unknown.")

    sync = _command("timedatectl", "show", "-p", "NTPSynchronized", "--value") if supported else None
    sync_value = sync.stdout.strip() if sync and sync.returncode == 0 else ""
    add("clock_sync", {"yes": "pass", "no": "warning"}.get(sync_value, "unknown"),
        "Synchronization is reported by the host. Clock offset is unmeasured.", "Check the host time synchronization service.")
    if check_backend and origin and context:
        outcome = _backend_probe(origin, context)
        add("backend_connectivity", "pass" if outcome == "ok" else "fail", outcome,
            "Check the configured FactoryGuard HTTPS endpoint and its certificate chain. The probe sends no credentials.")
        status = "not_applicable" if origin.startswith("http:") else "pass" if outcome == "ok" else (
            "fail" if outcome == "tls_verification_failed" else "unknown"
        )
        add("tls_certificate", status, "TLS certificate and hostname validation for the configured endpoint.",
            "Use the expected hostname and install the issuing CA.")
    else:
        add("backend_connectivity", "unknown", "Backend network probe was not performed.")
        add("tls_certificate", "unknown", "The remote certificate was not checked.")

    blockers = [item["id"] for item in checks if item["status"] == "fail"]
    warnings = [item["id"] for item in checks if item["status"] in ("warning", "unknown")]
    return {"schema_version": 1, "sensor_version": SENSOR_VERSION, "operating_system": system, "profile": profile,
            "generated_at": datetime.now(timezone.utc).isoformat(), "overall_status": "fail" if blockers else "warning" if warnings else "pass",
            "checks": checks, "warnings": warnings, "blocking_errors": blockers}
