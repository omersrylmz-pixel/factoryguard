"""Pair an installed sensor using a staged, recoverable credential write."""
from __future__ import annotations

from contextlib import closing, nullcontext
import getpass
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
import urllib.request
import warnings
from uuid import UUID, uuid4

from sensor.checkpoint import checkpoint_lock
from sensor.config import ConfigError, backend_origin, load_token, parse_config, protected_file, read_config, tls_context
from sensor.exporter.http_exporter import _NoRedirect, SensorExporter

_CODE = re.compile(r"fg_pair_[a-zA-Z0-9_-]{43}")
_TOKEN = re.compile(r"fg_snr_[a-zA-Z0-9_-]{48}")


def read_pairing_code(path: Path | None, stdin: bool) -> str:
    if path is not None:
        protected_file(path)
        if os.name == "posix" and path.stat().st_mode & 0o077:
            raise ConfigError("pairing_code_file_permissions")
        with path.open(encoding="utf-8") as source:
            value = source.read(129)
    elif stdin:
        value = sys.stdin.readline(129)
    else:
        if not sys.stdin.isatty():
            raise ConfigError("hidden_input_requires_terminal")
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            try:
                value = getpass.getpass("Pairing code: ")
            except getpass.GetPassWarning:
                raise ConfigError("hidden_input_requires_terminal") from None
    value = value.strip()
    if not _CODE.fullmatch(value):
        raise ConfigError("pairing_code_invalid")
    return value


class PairingClient:
    def __init__(self, origin, ca_file):
        self.origin = origin
        self.opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}), _NoRedirect(), urllib.request.HTTPSHandler(context=tls_context(ca_file)),
        )

    def request(self, phase, headers):
        request = urllib.request.Request(
            self.origin + "/api/v1/sensors/pairing/" + phase,
            data=b"", method="POST", headers=headers,
        )
        try:
            with self.opener.open(request, timeout=10) as response:
                return json.loads(response.read(16384))
        except HTTPError as exc:
            exc.close()
            code = "pairing_rate_limited" if exc.code == 429 else "pairing_not_accepted"
            raise ConfigError(code) from None
        except (OSError, ValueError, http.client.HTTPException):
            raise ConfigError("pairing_connection_or_response_failed") from None


def _atomic_write(path, value, mode):
    if path.is_symlink():
        raise ConfigError("unsafe_pairing_file")
    previous = path.stat() if path.exists() else None
    pending_path = None
    try:
        with NamedTemporaryFile(dir=path.parent, prefix=".pair-", delete=False) as file:
            pending_path = Path(file.name)
            if os.name == "posix":
                os.fchmod(file.fileno(), mode)
                if previous is not None and os.geteuid() == 0:
                    os.fchown(file.fileno(), previous.st_uid, previous.st_gid)
            file.write(value)
            file.flush()
            os.fsync(file.fileno())
        os.replace(pending_path, path)
        if os.name == "posix":
            fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
    finally:
        if pending_path is not None:
            pending_path.unlink(missing_ok=True)


def _probe_writes(paths):
    for path in paths:
        if path.is_symlink():
            raise ConfigError("unsafe_pairing_file")
        with NamedTemporaryFile(dir=path.parent, prefix=".pair-preflight-") as probe:
            probe.write(b"ok")
            probe.flush()
            os.fsync(probe.fileno())


def _read_pending(path):
    protected_file(path)
    if os.name == "posix" and path.stat().st_mode & 0o077:
        raise ConfigError("unsafe_pairing_file")
    with path.open(encoding="utf-8") as file:
        return json.loads(file.read(32768))


def _identity(body):
    try:
        identity = {key: str(UUID(body[key])) for key in ("sensor_id", "organization_id", "site_id")}
        profile = body["source_profile"]
        if profile not in ("archive", "live_zeek") or not isinstance(body["site_name"], str):
            raise ValueError()
        site_name = "".join(character for character in body["site_name"] if character.isprintable())
        return {**identity, "site_name": site_name[:200], "source_profile": profile}
    except (KeyError, TypeError, ValueError, AttributeError):
        raise ConfigError("pairing_identity_invalid") from None


def _destination(origin, token, sensor_id):
    return SensorExporter(origin, token).destination_binding() + ":" + sensor_id


def _queue_binding(checkpoint, profile=None):
    if not checkpoint.exists():
        return None
    protected_file(checkpoint)
    with closing(sqlite3.connect(checkpoint.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
        row = db.execute("SELECT sensor,destination FROM delivery_state WHERE singleton=1").fetchone()
        if row is None:
            raise ConfigError("checkpoint_identity_mismatch")
        if profile == "archive" and db.execute(
            """SELECT 1 FROM outbox WHERE state IN ('pending','retry')
               AND json_extract(batch,'$.capture_source')='sensor' LIMIT 1"""
        ).fetchone():
            raise ConfigError("archive_checkpoint_contains_live_batches")
        return row


def _rebind(checkpoint, sensor_id, before, after):
    if not checkpoint.exists():
        return
    # No event rows, batch IDs, metadata or source offsets are rewritten.
    with closing(sqlite3.connect(checkpoint.resolve().as_uri() + "?mode=rw", uri=True, timeout=3)) as db, db:
        db.execute("PRAGMA synchronous=FULL")
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT sensor,destination FROM delivery_state WHERE singleton=1").fetchone()
        if row not in ((sensor_id, before), (sensor_id, after)) or before is None:
            raise ConfigError("checkpoint_identity_mismatch")
        db.execute("""UPDATE delivery_state SET destination=?,paused=NULL
                      WHERE singleton=1 AND sensor=? AND destination=?""", (after, sensor_id, before))


def pair(config_path: Path, credential_path: Path, *, api_url=None, code_input=None, resume=False, client_factory=PairingClient):
    raw = read_config(config_path)
    journal = credential_path.with_name(credential_path.name + ".pairing-pending")
    if journal.is_symlink():
        raise ConfigError("unsafe_pairing_file")
    if journal.exists() != resume:
        raise ConfigError("pairing_resume_required" if journal.exists() else "pairing_journal_missing")
    saved = _read_pending(journal) if resume else None
    origin = backend_origin(saved["api_url"] if saved else api_url or raw.get("api_url"))
    if api_url and backend_origin(api_url) != origin:
        raise ConfigError("pairing_target_mismatch")
    old_token = load_token(credential_path) if credential_path.exists() and credential_path.stat().st_size else None
    if old_token and backend_origin(raw.get("api_url")) != origin:
        raise ConfigError("pairing_target_mismatch")
    configured_id = raw.get("sensor_id")
    if configured_id in (None, "", "REPLACE_WITH_SERVER_UUID"):
        configured_id = None
    if configured_id is not None:
        configured_id = str(UUID(configured_id))
    config = parse_config({**raw, "sensor_id": configured_id or str(uuid4()), "api_url": origin})
    checkpoint = config.checkpoint
    if checkpoint.is_symlink():
        raise ConfigError("unsafe_checkpoint_path")
    _probe_writes((config_path, credential_path, journal))
    lock = checkpoint_lock(checkpoint) if checkpoint.exists() else nullcontext()
    with lock:
        binding = _queue_binding(checkpoint, config.profile)
        client = client_factory(origin, config.ca_file)
        if saved is None:
            before = _destination(origin, old_token, configured_id) if old_token and configured_id else None
            if old_token and not configured_id or binding is not None and binding != (configured_id, before):
                raise ConfigError("checkpoint_identity_mismatch")
            headers = {"X-Pairing-Code": code_input()}
            if configured_id:
                headers["X-Expected-Sensor-Id"] = configured_id
            claim = client.request("claim", headers)
            identity = _identity(claim)
            token = claim.get("sensor_token")
            if not isinstance(token, str) or not _TOKEN.fullmatch(token):
                raise ConfigError("pairing_identity_invalid")
            if (configured_id and identity["sensor_id"] != configured_id or identity["source_profile"] != config.profile):
                raise ConfigError("pairing_identity_mismatch")
            if old_token and claim.get("previous_fingerprint") != hashlib.sha256(old_token.encode()).hexdigest():
                raise ConfigError("pairing_previous_credential_mismatch")
            saved = {"api_url": origin, "identity": identity, "candidate": token,
                     "before": before, "checkpoint": str(checkpoint)}
            _atomic_write(journal, json.dumps(saved).encode(), 0o600)
        identity = _identity(saved["identity"])
        token = saved["candidate"]
        if not isinstance(token, str) or not _TOKEN.fullmatch(token):
            raise ConfigError("pairing_identity_invalid")
        sensor_id = identity["sensor_id"]
        before = saved["before"]
        after = _destination(origin, token, sensor_id)
        if (configured_id not in (None, sensor_id) or identity["source_profile"] != config.profile
                or str(checkpoint) != saved["checkpoint"]
                or binding is not None and (before is None or binding not in ((sensor_id, before), (sensor_id, after)))
                or old_token is not None and _destination(origin, old_token, sensor_id) not in (before, after)):
            raise ConfigError("checkpoint_identity_mismatch")

        activated = _identity(client.request("activate", {
            "X-Sensor-Token": token, "X-Expected-Sensor-Id": sensor_id,
            "X-Expected-Source-Profile": identity["source_profile"],
        }))
        if any(activated[key] != identity[key] for key in ("sensor_id", "organization_id", "site_id", "source_profile")):
            raise ConfigError("pairing_identity_mismatch")
        _rebind(checkpoint, sensor_id, before, after)
        if raw.get("sensor_id") != sensor_id or raw.get("api_url") != origin:
            _atomic_write(config_path, (json.dumps({**raw, "sensor_id": sensor_id, "api_url": origin}, indent=2) + "\n").encode(), 0o640)
        _atomic_write(credential_path, (token + "\n").encode(), 0o600)
        journal.unlink()
    return {**activated, "pairing_status": "paired"}
