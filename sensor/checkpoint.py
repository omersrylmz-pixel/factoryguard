"""SQLite outbox and acknowledged positions. No credentials are persisted."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import shutil
import sqlite3
import stat
import uuid
from contextlib import closing, contextmanager
from dataclasses import asdict, fields
from datetime import datetime, timezone
from pathlib import Path

from sensor import CHECKPOINT_FORMAT
from sensor.delivery import CollectionPaused, DeliveryLimits
from sensor.normalizer.normalize import Device, Normalizer, valid_ip
from sensor.parsers.pcap_binary import parse_pcap_bytes
from sensor.parsers.zeek import SUPPORTED_LOGS, ZeekHeader, parse_zeek_line

log = logging.getLogger(__name__)
LOG_ORDER = ("conn", "dhcp", "modbus", "dnp3", "s7comm", "dns")
RECORD_LIMIT = 120  # Per input file per pass. Bounded below both API item limits.


def _json(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _signature(file, position: int) -> str:
    file.seek(0)
    prefix = file.read(min(position, 128))
    file.seek(max(0, position - 128))
    return hashlib.sha256(prefix + file.read(min(position, 128))).hexdigest()


def _file_identity(stat) -> str:
    return f"{stat.st_dev}:{stat.st_ino}"


@contextmanager
def checkpoint_lock(path: Path):
    lock = Path(f"{path}.lock")
    if lock.is_symlink():
        raise CollectionPaused("unsafe_checkpoint_path")
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
    except FileExistsError:
        fd = os.open(lock, os.O_RDWR | getattr(os, "O_NOFOLLOW", 0))
    else:
        if os.name == "posix" and os.geteuid() == 0 and path.exists():
            owner = path.stat()
            os.fchown(fd, owner.st_uid, owner.st_gid)
    with os.fdopen(fd, "r+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise CollectionPaused("checkpoint_in_use") from None
        yield


def _device_snapshot(device: Device) -> dict:
    return {key: sorted(value) if isinstance(value, set) else value for key, value in asdict(device).items()}


def _device_from_snapshot(snapshot: dict) -> Device:
    device = Device(ip=snapshot["ip"])
    for item in fields(device):
        if item.name in snapshot:
            value = snapshot[item.name]
            setattr(device, item.name, set(value) if isinstance(getattr(device, item.name), set) else value)
    return device


class CheckpointStore:
    def __init__(self, path: Path, sensor: str, destination: str, limits: DeliveryLimits):
        self.path = path
        self.sensor = sensor
        self.limits = limits
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        for local in (path, Path(f"{path}-wal"), Path(f"{path}-shm")):
            if local.is_symlink():
                raise CollectionPaused("unsafe_checkpoint_path")
            if local.exists():
                if not stat.S_ISREG(local.stat().st_mode):
                    raise CollectionPaused("unsafe_checkpoint_path")
                if os.name != "nt":
                    local.chmod(0o600)
        fd = os.open(path, os.O_CREAT | os.O_WRONLY, 0o600)
        os.close(fd)
        with closing(sqlite3.connect(path, timeout=15)) as db, db:
            if db.execute("PRAGMA user_version").fetchone()[0] > CHECKPOINT_FORMAT:
                raise CollectionPaused("checkpoint_format_unsupported")
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS files (
                  sensor TEXT, scope TEXT, input TEXT, identity TEXT, generation TEXT NOT NULL,
                  position INTEGER NOT NULL, signature TEXT NOT NULL, header TEXT NOT NULL,
                  processed_at TEXT NOT NULL, status TEXT NOT NULL,
                  PRIMARY KEY (sensor, scope, input, identity)
                );
                CREATE TABLE IF NOT EXISTS devices (
                  sensor TEXT, scope TEXT, ip TEXT, payload TEXT NOT NULL, PRIMARY KEY (sensor, scope, ip)
                );
                CREATE TABLE IF NOT EXISTS dns (
                  sensor TEXT, scope TEXT, ip TEXT, payload TEXT NOT NULL, PRIMARY KEY (sensor, scope, ip)
                );
                CREATE TABLE IF NOT EXISTS captures (
                  sensor TEXT, digest TEXT, processed_at TEXT NOT NULL, PRIMARY KEY (sensor, digest)
                );
                CREATE TABLE IF NOT EXISTS pending (
                  sensor TEXT PRIMARY KEY, id TEXT NOT NULL, scope TEXT NOT NULL,
                  batch TEXT NOT NULL, changes TEXT NOT NULL, created_at TEXT NOT NULL,
                  status TEXT NOT NULL DEFAULT 'pending'
                );
                CREATE TABLE IF NOT EXISTS capture_files (
                  sensor TEXT, identity TEXT, fingerprint TEXT NOT NULL, digest TEXT NOT NULL,
                  PRIMARY KEY (sensor, identity)
                );
                CREATE TABLE IF NOT EXISTS outbox (
                  seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, scope TEXT NOT NULL,
                  batch TEXT NOT NULL, digest TEXT NOT NULL, created_at TEXT NOT NULL,
                  bytes INTEGER NOT NULL, records INTEGER NOT NULL, oldest_event_at TEXT,
                  state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
                  first_attempt_at TEXT, last_attempt_at TEXT, next_attempt_at TEXT,
                  last_error TEXT, quarantined_at TEXT
                );
                CREATE INDEX IF NOT EXISTS outbox_state_seq ON outbox(state, seq);
                CREATE TABLE IF NOT EXISTS delivery_attempts (
                  batch_id TEXT, attempt INTEGER, started_at TEXT NOT NULL,
                  finished_at TEXT, result TEXT, PRIMARY KEY (batch_id, attempt)
                );
                CREATE TABLE IF NOT EXISTS delivery_state (
                  singleton INTEGER PRIMARY KEY CHECK(singleton=1), sensor TEXT NOT NULL,
                  destination TEXT NOT NULL, paused TEXT, last_success TEXT,
                  last_failure TEXT, last_error TEXT
                );
                CREATE TABLE IF NOT EXISTS inventory (
                  scope TEXT, input TEXT, identity TEXT, size INTEGER NOT NULL, active INTEGER NOT NULL,
                  PRIMARY KEY (scope,input,identity)
                );
                CREATE TABLE IF NOT EXISTS coverage_gaps (
                  id INTEGER PRIMARY KEY, scope TEXT NOT NULL, kind TEXT NOT NULL, detected_at TEXT NOT NULL
                );
            """)
            db.execute("PRAGMA synchronous=FULL")
            db.execute("BEGIN IMMEDIATE")
            binding = db.execute("SELECT sensor,destination FROM delivery_state").fetchone()
            if binding and binding != (sensor, destination):
                raise CollectionPaused("checkpoint_identity_mismatch")
            for table in ("pending", "files", "devices", "dns", "captures", "capture_files"):
                if db.execute(f"SELECT 1 FROM {table} WHERE sensor != ? LIMIT 1", (sensor,)).fetchone():
                    raise CollectionPaused("checkpoint_identity_mismatch")
            db.execute("INSERT OR IGNORE INTO delivery_state(singleton,sensor,destination) VALUES(1,?,?)",
                       (sensor, destination))
            for batch_id, scope, batch, changes, created_at in db.execute(
                "SELECT id,scope,batch,changes,created_at FROM pending WHERE sensor=?", (sensor,),
            ).fetchall():
                self._insert(db, batch_id, scope, batch, created_at)
                self._apply(db, scope, json.loads(changes))
                db.execute("DELETE FROM pending WHERE sensor=? AND id=?", (sensor, batch_id))
            db.execute(f"PRAGMA user_version={CHECKPOINT_FORMAT}")

    def require_archive_queue(self) -> None:
        with self.transaction() as db:
            incompatible = db.execute("""SELECT 1 FROM outbox WHERE state IN ('pending','retry')
                                         AND json_extract(batch,'$.capture_source')='sensor' LIMIT 1""").fetchone()
            if incompatible:
                raise CollectionPaused("archive_checkpoint_contains_live_batches")

    @contextmanager
    def transaction(self):
        with closing(sqlite3.connect(self.path, timeout=15)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA synchronous=FULL")
            db.execute("BEGIN IMMEDIATE")
            yield db

    @contextmanager
    def watcher(self):
        """One daemon owns a checkpoint while network calls run outside SQLite."""
        with checkpoint_lock(self.path):
            yield

    def delivery_paused(self):
        with self.transaction() as db:
            return db.execute("SELECT paused FROM delivery_state").fetchone()[0] is not None

    def pending(self, db):
        return db.execute("SELECT * FROM outbox WHERE state IN ('pending','retry') ORDER BY seq LIMIT 1").fetchone()

    def _insert(self, db, batch_id: str, scope: str, body: str, created_at: str):
        bundle = json.loads(body)
        obs, comms = bundle.get("observations", []), bundle.get("communications", [])
        times = []
        for raw in [row.get("observed_at") for row in obs] + [row.get("first_seen_at") or row.get("last_seen_at") for row in comms]:
            if raw:
                try:
                    at = datetime.fromisoformat(raw.replace("Z", "+00:00"))
                    if at.tzinfo is not None:
                        times.append(at.astimezone(timezone.utc))
                except (TypeError, ValueError):
                    pass
        oldest = min(times).isoformat() if times else None
        data = body.encode()
        db.execute("""INSERT INTO outbox(id,scope,batch,digest,created_at,bytes,records,oldest_event_at)
                      VALUES(?,?,?,?,?,?,?,?)""",
                   (batch_id, scope, body, hashlib.sha256(data).hexdigest(), created_at, len(data), len(obs) + len(comms), oldest))

    def _storage_limit(self, db, additional_bytes=0):
        limits = self.limits
        count, size = db.execute("SELECT count(*),coalesce(sum(bytes),0) FROM outbox WHERE state != 'quarantined'").fetchone()
        if count >= limits.queue_batches or size >= limits.queue_bytes or size + additional_bytes > limits.queue_bytes:
            return "queue_capacity"
        # Reserve room for the payload in both DB and WAL, plus SQLite page overhead.
        if shutil.disk_usage(self.path.parent).free < limits.min_disk_free + additional_bytes * 3:
            return "disk_reserve"
        return None

    def stage(self, db, scope: str, bundle: dict, changes: dict):
        batch_id = uuid.uuid4().hex
        bundle = {**bundle, "batch_id": batch_id}
        body = _json(bundle)
        if reason := self._storage_limit(db, len(body.encode())):
            raise CollectionPaused(reason)
        self._insert(db, batch_id, scope, body, _now())
        self._apply(db, scope, changes)
        return db.execute("SELECT * FROM outbox WHERE id=?", (batch_id,)).fetchone()

    def start_attempt(self):
        with self.transaction() as db:
            if db.execute("SELECT paused FROM delivery_state").fetchone()[0]:
                return None
            now = _now()
            blocked = db.execute("SELECT id,bytes FROM outbox WHERE state='quarantine_full' ORDER BY seq LIMIT 1").fetchone()
            if blocked and self._quarantine_has_room(db, blocked["bytes"]):
                db.execute("UPDATE outbox SET state='quarantined',quarantined_at=? WHERE id=?", (now, blocked["id"]))
            pending = self.pending(db)
            if pending is None or pending["next_attempt_at"] and pending["next_attempt_at"] > now:
                return None
            batch_id, attempt = pending["id"], pending["attempts"] + 1
            db.execute("""UPDATE outbox SET attempts=?,first_attempt_at=coalesce(first_attempt_at,?),
                          last_attempt_at=?,state='pending' WHERE id=?""", (attempt, now, now, batch_id))
            db.execute("UPDATE delivery_attempts SET finished_at=?,result='interrupted' WHERE batch_id=? AND result IS NULL",
                       (now, batch_id))
            db.execute("INSERT INTO delivery_attempts(batch_id,attempt,started_at) VALUES(?,?,?)", (batch_id, attempt, now))
            return db.execute("SELECT * FROM outbox WHERE id=?", (batch_id,)).fetchone()

    def acknowledge(self, batch_id: str) -> None:
        with self.transaction() as db:
            db.execute("DELETE FROM delivery_attempts WHERE batch_id=?", (batch_id,))
            db.execute("DELETE FROM outbox WHERE id=?", (batch_id,))
            db.execute("UPDATE delivery_state SET last_success=?", (_now(),))

    def failed(self, pending, category: str, next_attempt: str, *, permanent: bool, auth: bool) -> str:
        with self.transaction() as db:
            now = _now()
            db.execute("UPDATE delivery_attempts SET finished_at=?,result=? WHERE batch_id=? AND attempt=?",
                       (now, category, pending["id"], pending["attempts"]))
            state = "retry"
            quarantined_at = None
            if permanent:
                if self._quarantine_has_room(db, pending["bytes"]):
                    state, quarantined_at = "quarantined", now
                else:
                    state = "quarantine_full"
            db.execute("""UPDATE outbox SET state=?,next_attempt_at=?,last_error=?,quarantined_at=? WHERE id=?""",
                       (state, next_attempt, category, quarantined_at, pending["id"]))
            db.execute("UPDATE delivery_state SET last_failure=?, last_error=?, paused=coalesce(?,paused)",
                       (now, category, category if auth else None))
            return state

    def _quarantine_has_room(self, db, incoming_bytes):
        count, size = db.execute("SELECT count(*),coalesce(sum(bytes),0) FROM outbox WHERE state='quarantined'").fetchone()
        return count < self.limits.quarantine_batches and size + incoming_bytes <= self.limits.quarantine_bytes

    def pause(self, category: str):
        with self.transaction() as db:
            db.execute("UPDATE delivery_state SET paused=?", (category,))

    def resume(self):
        with self.transaction() as db:
            db.execute("UPDATE delivery_state SET paused=NULL")
            db.execute("UPDATE outbox SET next_attempt_at=NULL WHERE state!='quarantined'")

    def health(self, storage_error: str | None = None):
        with self.transaction() as db:
            now = datetime.now(timezone.utc)
            count, records, size, oldest, event = db.execute(
                """SELECT count(*),coalesce(sum(records),0),coalesce(sum(bytes),0),min(created_at),min(oldest_event_at)
                   FROM outbox WHERE state != 'quarantined'""",
            ).fetchone()
            quarantined = db.execute("SELECT count(*) FROM outbox WHERE state='quarantined'").fetchone()[0]
            paused, success, failure, error = db.execute("SELECT paused,last_success,last_failure,last_error FROM delivery_state").fetchone()
            head = self.pending(db)
            quarantine_full = db.execute("SELECT 1 FROM outbox WHERE state='quarantine_full' LIMIT 1").fetchone()
            gaps, last_gap = db.execute("SELECT count(*),max(detected_at) FROM coverage_gaps").fetchone()
            oldest_at = datetime.fromisoformat(oldest) if oldest else None
            age = int((now - oldest_at).total_seconds()) if oldest_at is not None and oldest_at <= now else None
            return {
                "pending_batches": count, "pending_records": records, "queue_bytes": size,
                "max_queue_bytes": self.limits.queue_bytes, "max_pending_batches": self.limits.queue_batches,
                "min_disk_free_bytes": self.limits.min_disk_free,
                "oldest_pending_at": oldest, "oldest_event_at": event, "queue_age_seconds": age,
                "age_warning": None if oldest and age is None else age is not None and age >= self.limits.age_warning_seconds,
                "quarantined_batches": quarantined, "last_successful_send_at": success,
                "last_failed_send_at": failure, "last_error_category": paused or error,
                "retry_state": "auth_paused" if paused else "quarantine_full" if quarantine_full else head["state"] if head else "idle",
                "next_attempt_at": head["next_attempt_at"] if head and not paused else None,
                "storage_status": storage_error or self._storage_limit(db) or "available",
                "coverage_gap_count": gaps, "last_coverage_gap_at": last_gap,
            }

    def _apply(self, db, scope: str, changes: dict) -> None:
        db.executemany("INSERT OR REPLACE INTO files VALUES (?,?,?,?,?,?,?,?,?,?)", [
            (self.sensor, scope, *entry, _now(), "staged") for entry in changes.get("files", [])
        ])
        for table in ("devices", "dns"):
            db.executemany(f"INSERT OR REPLACE INTO {table} VALUES (?,?,?,?)", [
                (self.sensor, scope, ip, _json(value)) for ip, value in changes.get(table, {}).items()
            ])
        if "capture" in changes:
            digest, identity, fingerprint = changes["capture"]
            db.execute("INSERT OR IGNORE INTO captures VALUES (?,?,?)", (self.sensor, digest, _now()))
            db.execute("INSERT OR REPLACE INTO capture_files VALUES (?,?,?,?)", (self.sensor, identity, fingerprint, digest))

    def _scan_zeek(self, directory: Path, scope: str):
        found = {}
        with self.transaction() as db:
            previous = {(row["input"], row["identity"]): row for row in db.execute(
                "SELECT * FROM files WHERE sensor=? AND scope=?", (self.sensor, scope),
            )}
            known = {(row["input"], row["identity"]): row for row in db.execute(
                "SELECT * FROM inventory WHERE scope=?", (scope,),
            )}
            present = set()
            for path in sorted(directory.iterdir()):
                try:
                    info = path.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue
                if not stat.S_ISREG(info.st_mode) or path.suffix in (".gz", ".bz2", ".xz", ".zip"):
                    continue
                identity = _file_identity(info)
                for name in SUPPORTED_LOGS:
                    key = name, identity
                    if (key in previous or key in known or path.name in (f"{name}.log", f"{name}.json")
                            or path.name.startswith((f"{name}.log.", f"{name}.json."))):
                        if key not in present:
                            found.setdefault(name, []).append((path, identity))
                            present.add(key)
                            if key not in known or known[key]["size"] != info.st_size or not known[key]["active"]:
                                db.execute("INSERT OR REPLACE INTO inventory VALUES(?,?,?,?,1)", (scope, name, identity, info.st_size))
                        break
            for key, row in known.items():
                if not row["active"] or key in present:
                    continue
                checkpoint = previous.get(key)
                if row["size"] > (checkpoint["position"] if checkpoint else 0):
                    self._gap(db, scope, "unread_source_disappeared")
                db.execute("UPDATE inventory SET active=0 WHERE scope=? AND input=? AND identity=?", (scope, *key))
        return found

    @staticmethod
    def _gap(db, scope, kind):
        db.execute("INSERT INTO coverage_gaps(scope,kind,detected_at) VALUES(?,?,?)", (scope, kind, _now()))

    def stage_zeek(self, directory: Path):
        scope = str(directory.resolve())
        found = self._scan_zeek(directory, scope)
        if not found:
            return None
        with self.transaction() as db:
            if reason := self._storage_limit(db):
                raise CollectionPaused(reason)
            previous = {
                (row["input"], row["identity"]): row for row in db.execute(
                    "SELECT * FROM files WHERE sensor = ? AND scope = ?", (self.sensor, scope),
                )
            }
            new_dns = {}

            def load_device(ip: str) -> Device | None:
                row = db.execute("SELECT payload FROM devices WHERE sensor=? AND scope=? AND ip=?", (self.sensor, scope, ip)).fetchone()
                return _device_from_snapshot(json.loads(row[0])) if row else None

            normalizer = Normalizer(self.sensor, device_loader=load_device, stream_key=scope)
            changes = []
            dns_answers = []
            for name in LOG_ORDER:
                budget = RECORD_LIMIT
                for path, identity in sorted(found.get(name, []), key=lambda f: (f[0].name in (f"{name}.log", f"{name}.json"), f[0].name)):
                    if budget == 0:
                        break
                    try:
                        entry, records, used, replaced = self._read(path, name, identity, previous.get((name, identity)), budget)
                    except (FileNotFoundError, PermissionError):
                        continue
                    if replaced:
                        self._gap(db, scope, "source_truncated_or_rewritten")
                    budget -= used
                    if entry:
                        changes.append(entry)
                    for position, record in records:
                        if name == "conn":
                            normalizer.add_conn(record, position=position)
                        elif name == "dns":
                            dns_answers.append(record)
                        else:
                            getattr(normalizer, f"add_{name}")(record)
            if not changes:
                return None

            for ip in tuple(normalizer.devices):
                row = db.execute("SELECT payload FROM dns WHERE sensor=? AND scope=? AND ip=?", (self.sensor, scope, ip)).fetchone()
                if row:
                    normalizer.add_dns(json.loads(row[0]))
            for answer in dns_answers:
                if answer.get("qtype_name") in ("A", "AAAA") and answer.get("query"):
                    for value in answer.get("answers") or []:
                        if ip := valid_ip(value):
                            new_dns.setdefault(ip, answer)
                    normalizer.add_dns(answer)

            observations = [row for row in normalizer.observations() if row["observed_at"] is not None]
            communications = normalizer.communications()
            state = {"files": changes, "devices": {ip: _device_snapshot(d) for ip, d in normalizer.devices.items()}, "dns": new_dns}
            if observations or communications:
                return self.stage(db, scope, {"capture_source": "sensor", "input_method": "zeek_watch", "sensor_processed_at": _now(),
                                              "capture_id": hashlib.sha256(scope.encode()).hexdigest(),
                                              "observations": observations,
                                              "communications": communications}, state)
            self._apply(db, scope, state)
            return None

    def stage_capture(self, path: Path):
        with self.transaction() as db:
            if reason := self._storage_limit(db):
                raise CollectionPaused(reason)
            with path.open("rb") as file:
                stat = os.fstat(file.fileno())
                identity = _file_identity(stat)
                fingerprint = f"{stat.st_size}:{stat.st_mtime_ns}:{stat.st_ctime_ns}"
                cached = db.execute("SELECT fingerprint FROM capture_files WHERE sensor = ? AND identity = ?",
                                    (self.sensor, identity)).fetchone()
                if cached and cached[0] == fingerprint:
                    return None
                raw = file.read()
                after = os.fstat(file.fileno())
                if (after.st_size, after.st_mtime_ns, after.st_ctime_ns) != (stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns):
                    return None
            digest = hashlib.sha256(raw).hexdigest()
            changes = {"capture": (digest, identity, fingerprint)}
            known = db.execute("SELECT 1 FROM captures WHERE sensor = ? AND digest = ?", (self.sensor, digest)).fetchone()
            if known:
                self._apply(db, "pcap", changes)
                return None
            bundle = parse_pcap_bytes(raw, self.sensor)
            if not bundle["observations"] and not bundle["communications"]:
                raise ValueError(f"{path.name}: no supported capture records")
            return self.stage(db, "pcap", {
                "capture_source": "historical", "input_method": "pcap_spool", "sensor_processed_at": _now(), "capture_id": digest,
                "observations": bundle["observations"], "communications": bundle["communications"],
            }, changes)

    @staticmethod
    def _read(path, name, identity, previous, limit):
        with path.open("rb") as file:
            stat = os.fstat(file.fileno())
            if _file_identity(stat) != identity:
                return None, [], 0, False
            start = previous["position"] if previous else 0
            resume = previous and start <= stat.st_size and _signature(file, start) == previous["signature"]
            generation = previous["generation"] if resume else uuid.uuid4().hex
            header = ZeekHeader(**json.loads(previous["header"])) if resume else ZeekHeader()
            start = start if resume else 0
            file.seek(start)
            position = start
            records = []
            used = 0
            consumed = hashlib.sha256()
            while position < stat.st_size and used < limit:
                raw = file.readline(min(stat.st_size - position, 2 * 1024 * 1024))
                if not raw.endswith(b"\n"):
                    if len(raw) == 2 * 1024 * 1024:
                        raise ValueError(f"{path.name}: Zeek record exceeds 2 MiB")
                    break
                cursor = f"{generation}:{position}"
                consumed.update(raw)
                position = file.tell()
                used += 1
                try:
                    record = parse_zeek_line(raw.decode("utf-8", errors="replace"), header)
                except ValueError as exc:
                    log.warning("%s:%s malformed Zeek record", name, cursor)
                    continue
                if record is not None:
                    records.append((cursor, record))
            if os.fstat(file.fileno()).st_size < position:
                return None, [], used, False
            if resume and _signature(file, start) != previous["signature"]:
                return None, [], used, False
            if position == start and not (previous and not resume):
                return None, [], used, False
            signature = _signature(file, position)
            file.seek(start)
            reread = hashlib.sha256()
            remaining = position - start
            while remaining and (block := file.read(min(remaining, 65536))):
                reread.update(block)
                remaining -= len(block)
            if (remaining or reread.digest() != consumed.digest() or os.fstat(file.fileno()).st_size < position
                    or _signature(file, position) != signature):
                return None, [], used, False
            return ((name, identity, generation, position, signature, _json(asdict(header))),
                    records, used, bool(previous and not resume))
