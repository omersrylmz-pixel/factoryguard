"""Bloklamayan (Non-Blocking) Arka Plan PCAP / Zeek Analiz İş Kuyruğu.

Büyük endüstriyel `.pcap` / `.pcapng` yakalamalarının HTTP istek işçilerini (worker) bloklamadan
arka planda ayrıştırılmasını, normalize edilmesini ve durumunun `job_id` ile sorgulanmasını sağlar.
"""
from __future__ import annotations

import hashlib
import tempfile
import threading
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import func, select

from app.core.db import get_sessionmaker
from app.core.deps import ROLE_RANK
from app.models import Asset, Membership, RiskFinding, Sensor, User
from app.modules.audit.service import record
from app.modules.ingestion.schemas import CommunicationIn, ObservationIn
from app.modules.ingestion.service import ingest_bundle
from app.modules.ingestion.provenance import OPEN_FINDING_STATUSES, finding_source
from app.modules.vulnerabilities.integrity import current_finding_evidence
from sensor.normalizer.normalize import Normalizer
from sensor.parsers.pcap_binary import parse_pcap_bytes
from sensor.parsers.zeek import read_zeek_log

_PCAP_MAGICS = (
    b"\xd4\xc3\xb2\xa1",
    b"\xa1\xb2\xc3\xd4",
    b"\x4d\x3c\xb2\xa1",
    b"\xa1\xb2\x3c\x4d",
    b"\x0a\x0d\x0d\x0a",
)

_MAX_JOBS_HISTORY = 200


@dataclass
class AnalysisJobRecord:
    job_id: str
    organization_id: uuid.UUID
    sensor_id: uuid.UUID
    filename: str
    status: str  # queued | running | completed | failed
    submitted_at: datetime
    completed_at: datetime | None = None
    error: str | None = None
    result: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "sensor_id": str(self.sensor_id),
            "filename": self.filename,
            "status": self.status,
            "submitted_at": self.submitted_at.isoformat(),
            "completed_at": self.completed_at.isoformat() if self.completed_at else None,
            "error": self.error,
            "result": self.result,
        }


class AnalysisJobRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._jobs: OrderedDict[str, AnalysisJobRecord] = OrderedDict()

    def create(
        self,
        *,
        organization_id: uuid.UUID,
        sensor_id: uuid.UUID,
        filename: str,
    ) -> AnalysisJobRecord:
        job_id = str(uuid.uuid4())
        rec = AnalysisJobRecord(
            job_id=job_id,
            organization_id=organization_id,
            sensor_id=sensor_id,
            filename=filename,
            status="queued",
            submitted_at=datetime.now(UTC),
        )
        with self._lock:
            self._jobs[job_id] = rec
            while len(self._jobs) > _MAX_JOBS_HISTORY:
                self._jobs.popitem(last=False)
        return rec

    def get_for_org(self, job_id: str, organization_id: uuid.UUID) -> AnalysisJobRecord | None:
        with self._lock:
            rec = self._jobs.get(job_id)
            if rec is None or rec.organization_id != organization_id:
                return None
            return rec

    def mark_running(self, job_id: str) -> None:
        with self._lock:
            if job_id in self._jobs:
                self._jobs[job_id].status = "running"

    def mark_completed(self, job_id: str, result: dict[str, Any]) -> None:
        with self._lock:
            if job_id in self._jobs:
                rec = self._jobs[job_id]
                rec.status = "completed"
                rec.result = result
                rec.completed_at = datetime.now(UTC)

    def mark_failed(self, job_id: str, error: str) -> None:
        with self._lock:
            if job_id in self._jobs:
                rec = self._jobs[job_id]
                rec.status = "failed"
                rec.error = error
                rec.completed_at = datetime.now(UTC)


job_registry = AnalysisJobRegistry()


def _authorized_sensor(db, organization_id, sensor_id, user_id):
    db.execute(select(func.set_config("app.current_org_id", str(organization_id), True)))
    actor = db.get(User, user_id)
    member = db.get(Membership, (organization_id, user_id))
    if actor is None or not actor.is_active or member is None or ROLE_RANK[member.role] < ROLE_RANK["analyst"]:
        return None
    return db.scalar(select(Sensor).where(
        Sensor.id == sensor_id, Sensor.organization_id == organization_id, Sensor.status != "revoked",
    ))


def execute_capture_analysis_job(
    *,
    job_id: str,
    organization_id: uuid.UUID,
    sensor_id: uuid.UUID,
    user_id: uuid.UUID,
    filename: str,
    raw_bytes: bytes,
    ip_address: str | None,
    received_at: datetime | None = None,
) -> None:
    """Bağımsız DB oturumuyla arka planda PCAP / Zeek log dosyasını ayrıştırır ve kaydeder."""
    try:
        with get_sessionmaker()() as db:
            if _authorized_sensor(db, organization_id, sensor_id, user_id) is None:
                job_registry.mark_failed(job_id, "Sensör devre dışı veya analiz yetkisi bulunmuyor")
                return
        job_registry.mark_running(job_id)
        is_pcap = raw_bytes[:4] in _PCAP_MAGICS or filename.lower().endswith(
            (".pcap", ".pcapng", ".cap")
        )
        if is_pcap:
            bundle = parse_pcap_bytes(raw_bytes, str(sensor_id))
        else:
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp_path = Path(tmpdir) / "async-stream.log"
                tmp_path.write_bytes(raw_bytes)
                norm = Normalizer(str(sensor_id))
                for rec in read_zeek_log(tmp_path):
                    if "func" in rec:
                        norm.add_modbus(rec)
                    elif "fc_request" in rec:
                        norm.add_dnp3(rec)
                    elif "function_name" in rec or "rosctr" in rec:
                        norm.add_s7comm(rec)
                    elif "assigned_addr" in rec or "client_addr" in rec:
                        norm.add_dhcp(rec)
                    elif "query" in rec and "answers" in rec:
                        norm.add_dns(rec)
                    else:
                        norm.add_conn(rec)
                bundle = {"observations": norm.observations(), "communications": norm.communications()}

        raw_obs = bundle.get("observations") or []
        raw_comms = bundle.get("communications") or []
        if not raw_obs and not raw_comms:
            job_registry.mark_failed(
                job_id, "Dosyada geçerli IPv4/IPv6 veya Zeek bağlantı kaydı bulunamadı"
            )
            return

        with get_sessionmaker()() as db:
            sensor = _authorized_sensor(db, organization_id, sensor_id, user_id)
            if sensor is None:
                job_registry.mark_failed(job_id, "Sensör devre dışı veya analiz yetkisi bulunmuyor")
                return

            obs_models = [ObservationIn.model_validate(o) for o in raw_obs]
            comm_models = [CommunicationIn.model_validate(c) for c in raw_comms]
            imported = ingest_bundle(db, sensor, obs_models, comm_models, source="historical",
                                     capture_id=hashlib.sha256(raw_bytes).hexdigest(), received_at=received_at)
            obs_stats, comm_stats = imported.observations, imported.communications

            record(
                db,
                "sensor.analyze_async",
                user_id=user_id,
                organization_id=organization_id,
                target_type="sensor",
                target_id=sensor.id,
                metadata={
                    "job_id": job_id,
                    "filename": filename,
                    "bytes": len(raw_bytes),
                    "devices_discovered": len(obs_models),
                },
                ip_address=ip_address,
            )
            db.commit()

            open_risks = (
                db.scalar(
                    select(func.count())
                    .select_from(RiskFinding)
                    .join(Asset, Asset.id == RiskFinding.asset_id)
                    .where(
                        RiskFinding.organization_id == organization_id,
                        Asset.site_id == sensor.site_id,
                        RiskFinding.status.in_(OPEN_FINDING_STATUSES),
                        finding_source() == "historical",
                        current_finding_evidence(),
                    )
                )
                or 0
            )

            job_registry.mark_completed(
                job_id,
                {
                    "filename": filename,
                    "devices_discovered": len(obs_models),
                    "assets_created": obs_stats.assets_created if obs_stats else 0,
                    "assets_updated": obs_stats.assets_updated if obs_stats else 0,
                    "communications_created": comm_stats.communications_created if comm_stats else 0,
                    "communications_updated": comm_stats.communications_updated if comm_stats else 0,
                    "open_risks_total": open_risks,
                    "observation_scope": "historical",
                },
            )
    except Exception:  # noqa: BLE001
        job_registry.mark_failed(job_id, "Sensör analizi tamamlanamadı")
