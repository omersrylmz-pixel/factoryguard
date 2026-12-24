import hashlib
import json
from pathlib import Path
import sqlite3
from uuid import uuid4

import pytest

from sensor import cli, pairing
from sensor.config import ConfigError
from sensor.daemon import SensorWatchDaemon
from sensor.exporter.http_exporter import SensorExporter

ID = str(uuid4())
OTHER = str(uuid4())
URL = "https://factoryguard.example.invalid"
NEW = "fg_snr_" + "n" * 48
OLD = "fg_snr_" + "o" * 48
CODE = "fg_pair_" + "p" * 43


class LocalPairing:
    def __init__(self, previous=None, identifier=ID):
        self.identity = {"sensor_id": identifier, "organization_id": str(uuid4()), "site_id": str(uuid4()),
                         "site_name": "Fixture site", "source_profile": "archive"}
        self.previous = previous
        self.fail_claim = False
        self.lose_activation = False
        self.claims = 0
        self.activations = 0

    def request(self, phase, headers):
        if phase == "claim":
            self.claims += 1
            assert headers["X-Pairing-Code"] == CODE
            if self.fail_claim:
                raise ConfigError("pairing_connection_or_response_failed")
            return {**self.identity, "sensor_token": NEW,
                    "previous_fingerprint": hashlib.sha256(self.previous.encode()).hexdigest() if self.previous else None}
        assert headers == {"X-Sensor-Token": NEW, "X-Expected-Sensor-Id": self.identity["sensor_id"],
                           "X-Expected-Source-Profile": self.identity["source_profile"]}
        self.activations += 1
        if self.lose_activation:
            self.lose_activation = False
            raise ConfigError("pairing_connection_or_response_failed")
        return self.identity


def setup(tmp_path, old=False, identifier=ID):
    config = tmp_path / "sensor.json"
    secret = tmp_path / "sensor.token"
    checkpoint = tmp_path / "data" / "queue.sqlite3"
    checkpoint.parent.mkdir(mode=0o700)
    raw = {"schema_version": 1, "profile": "archive", "sensor_id": identifier if old else "REPLACE_WITH_SERVER_UUID",
           "api_url": URL, "spool": str(tmp_path), "checkpoint": str(checkpoint)}
    config.write_text(json.dumps(raw))
    config.chmod(0o640)
    secret.write_text(OLD + "\n" if old else "")
    secret.chmod(0o600)
    return config, secret, checkpoint


def perform(config, secret, server, resume=False):
    return pairing.pair(config, secret, code_input=lambda: CODE, client_factory=lambda *_: server, resume=resume)


def one_batch(checkpoint, identifier=ID):
    store = SensorWatchDaemon(identifier, SensorExporter(URL, OLD), checkpoint_path=checkpoint)._checkpoint
    with store.transaction() as db:
        staged = store.stage(db, "pcap", {
            "capture_source": "historical", "capture_id": "fixture-source", "input_method": "pcap_spool",
            "observations": [{"observed_at": "2026-12-23T00:00:00Z"}],
        }, {})
        return dict(staged)


def test_pair_hidden_cli_output_and_no_raw_secrets(tmp_path, monkeypatch, capsys):
    config, secret, _ = setup(tmp_path)
    code_file = tmp_path / "code"
    code_file.write_text(CODE)
    code_file.chmod(0o600)
    server = LocalPairing()
    actual_pair = pairing.pair
    monkeypatch.setattr(pairing, "pair", lambda *a, **kw: actual_pair(*a, **kw, client_factory=lambda *_: server))
    assert cli.main(["pair", "--config", str(config), "--credential-file", str(secret), "--code-file", str(code_file)]) == 0
    output = capsys.readouterr()
    assert CODE not in output.out + output.err and NEW not in output.out + output.err
    assert json.loads(output.out)["site_id"] == server.identity["site_id"]
    assert secret.read_text().strip() == NEW
    assert json.loads(config.read_text())["sensor_id"] == ID


def test_claim_network_failure_keeps_current_setup_and_does_not_activate(tmp_path):
    config, secret, checkpoint = setup(tmp_path, old=True)
    first = one_batch(checkpoint)
    raw = config.read_bytes()
    server = LocalPairing(previous=OLD)
    server.fail_claim = True
    with pytest.raises(ConfigError, match="pairing_connection_or_response_failed"):
        perform(config, secret, server)
    assert server.activations == 0 and secret.read_text().strip() == OLD
    assert config.read_bytes() == raw
    with sqlite3.connect(checkpoint) as db:
        assert db.execute("SELECT id,batch FROM outbox").fetchone() == (first["id"], first["batch"])


def test_lost_activation_response_resumes_same_candidate_and_preserves_queue(tmp_path):
    config, secret, checkpoint = setup(tmp_path, old=True)
    first = one_batch(checkpoint)
    server = LocalPairing(previous=OLD)
    server.lose_activation = True
    journal = secret.with_name(secret.name + ".pairing-pending")
    with pytest.raises(ConfigError, match="pairing_connection_or_response_failed"):
        perform(config, secret, server)
    assert journal.exists() and secret.read_text().strip() == OLD
    with pytest.raises(ConfigError, match="pairing_resume_required"):
        perform(config, secret, server)
    assert perform(config, secret, server, resume=True)["sensor_id"] == ID
    assert server.claims == 1 and server.activations == 2 and not journal.exists()
    assert secret.read_text().strip() == NEW
    store = SensorWatchDaemon(ID, SensorExporter(URL, NEW), checkpoint_path=checkpoint)._checkpoint
    with store.transaction() as db:
        assert dict(store.pending(db)) == first


def test_unwritable_credential_journal_keeps_old_key_and_no_activation(tmp_path, monkeypatch):
    config, secret, checkpoint = setup(tmp_path, old=True)
    first = one_batch(checkpoint)
    server = LocalPairing(previous=OLD)

    def fail(*_args):
        raise PermissionError("synthetic disk/permission failure")

    monkeypatch.setattr(pairing, "_atomic_write", fail)
    with pytest.raises(PermissionError):
        perform(config, secret, server)
    assert server.claims == 1 and server.activations == 0 and secret.read_text().strip() == OLD
    assert pairing._queue_binding(checkpoint)[0] == ID


def test_failed_final_token_write_recovers_after_activation_and_queue_rebind(tmp_path, monkeypatch):
    config, secret, checkpoint = setup(tmp_path, old=True)
    first = one_batch(checkpoint)
    server = LocalPairing(previous=OLD)
    actual_write = pairing._atomic_write

    def fail_token(path, value, mode):
        if path == secret:
            raise PermissionError("synthetic final write failure")
        actual_write(path, value, mode)

    monkeypatch.setattr(pairing, "_atomic_write", fail_token)
    with pytest.raises(PermissionError):
        perform(config, secret, server)
    assert secret.read_text().strip() == OLD
    assert pairing._queue_binding(checkpoint) == (ID, pairing._destination(URL, NEW, ID))
    assert secret.with_name(secret.name + ".pairing-pending").exists()
    monkeypatch.setattr(pairing, "_atomic_write", actual_write)
    perform(config, secret, server, resume=True)
    assert server.claims == 1 and server.activations == 2
    assert secret.read_text().strip() == NEW
    with sqlite3.connect(checkpoint) as db:
        assert db.execute("SELECT id,batch FROM outbox").fetchone() == (first["id"], first["batch"])


def test_existing_queue_cannot_move_to_other_identity_or_backend(tmp_path):
    config, secret, checkpoint = setup(tmp_path, old=True)
    one_batch(checkpoint, identifier=OTHER)
    server = LocalPairing(previous=OLD)
    with pytest.raises(ConfigError, match="checkpoint_identity_mismatch"):
        perform(config, secret, server)
    assert server.claims == 0
    with pytest.raises(ConfigError, match="pairing_target_mismatch"):
        pairing.pair(config, secret, api_url="https://different.example.invalid", code_input=lambda: CODE,
                     client_factory=lambda *_: server)
    assert pairing._queue_binding(checkpoint)[0] == OTHER
