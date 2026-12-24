"""Sensör yönetimi, kayıt (enroll) ve sağlık/heartbeat kontrolü."""
from __future__ import annotations

import base64
import hashlib
import sys
import tempfile
import uuid
from datetime import datetime
from pathlib import Path
from typing import Annotated

_CANDIDATE_ROOTS = [
    Path(__file__).resolve().parents[p]
    for p in (3, 4)
    if len(Path(__file__).resolve().parents) > p
]
_REPO_ROOT_PATH = next((p for p in _CANDIDATE_ROOTS if (p / "sensor").is_dir()), _CANDIDATE_ROOTS[-1])
if str(_REPO_ROOT_PATH) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT_PATH))

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.core.deps import (
    AdminTenant,
    AuthenticatedSensor,
    DbSession,
    Tenant,
    TenantContext,
    client_ip,
    get_tenant,
    lock_sensor_credential,
    require_sensor_credential,
    require_role,
)
from app.core.security import decode_access_token, hash_token, new_sensor_credential
from app.models import Asset, DiscoveryRun, Membership, RiskFinding, Sensor, User
from app.modules.audit.service import record
from app.modules.ingestion.schemas import CommunicationIn, ObservationIn
from app.modules.ingestion.service import ingest_bundle
from app.modules.ingestion.provenance import OPEN_FINDING_STATUSES, finding_source
from app.modules.sensors import telemetry
from app.modules.ingestion.source_policy import SourceProfile
from app.modules.sensors.health import SensorHealthSummary, compatibility_connection, summarize_health
from app.modules.sensors.telemetry import CaptureSource, QueueHealth, SensorTelemetry, record_contact, sensor_telemetry
from app.modules.sites.router import get_site_or_404
from app.modules.vulnerabilities.integrity import current_finding_evidence
from app.schemas.common import Name
from sensor.cli import run as run_zeek_dir
from sensor.normalizer.normalize import Normalizer
from sensor.parsers.pcap_binary import build_multi_protocol_ot_pcap, parse_pcap_bytes
from sensor.parsers.zeek import read_zeek_log

router = APIRouter(prefix="/sensors", tags=["sensors"])

AnalystTenant = Annotated[TenantContext, Depends(require_role("analyst"))]

VersionStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
_bearer = HTTPBearer(auto_error=False)


class SensorEnrollRequest(BaseModel):
    site_id: uuid.UUID
    name: Name
    version: VersionStr = "0.1.0"
    source_profile: SourceProfile = "archive"


class SensorProfileUpdate(BaseModel):
    source_profile: SourceProfile


class InstallationProgress(BaseModel):
    pairing_status: str
    paired_at: datetime | None
    connection_status: str
    delivery_status: str
    last_authenticated_delivery_at: datetime | None
    observation_status: str
    requires_attention: bool


def _installation(sensor: Sensor, health) -> InstallationProgress:
    return InstallationProgress(
        pairing_status="revoked" if sensor.status == "revoked" else sensor.pairing_state,
        paired_at=sensor.paired_at,
        connection_status=health.connection_status,
        delivery_status="received" if sensor.last_authenticated_delivery_at is not None else "pending",
        last_authenticated_delivery_at=sensor.last_authenticated_delivery_at,
        observation_status="not_applicable" if sensor.source_profile == "archive" else (
            "accepted" if sensor.last_operational_observation_at is not None else "pending"
        ),
        requires_attention=health.requires_attention,
    )


class SensorOut(SensorTelemetry):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    site_id: uuid.UUID
    name: str
    version: str
    status: str
    connectivity_status: str
    is_connected: bool
    credential_fingerprint: str
    last_seen_at: datetime | None
    created_at: datetime
    created_by: uuid.UUID | None
    installation: InstallationProgress


class SensorEnrollResponse(SensorOut):
    """`sensor_token` yalnızca kayıt anında bir kez döndürülür; veritabanında saklanmaz."""

    sensor_token: str


class DiscoveryRunOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    sensor_id: uuid.UUID
    started_at: datetime
    ended_at: datetime | None
    status: str
    devices_seen: int


class SensorDetailOut(SensorOut):
    recent_runs: list[DiscoveryRunOut]


class SensorHealthOut(SensorTelemetry):
    sensor_id: uuid.UUID
    status: str
    connectivity_status: str
    is_connected: bool
    version: str
    last_seen_at: datetime | None
    installation: InstallationProgress


class HeartbeatRequest(BaseModel):
    version: VersionStr | None = None
    queue_health: QueueHealth | None = None


def _to_sensor_out(sensor: Sensor, now: datetime | None = None) -> SensorOut:
    measured = sensor_telemetry(sensor, now or telemetry.utc_now())
    conn_status, is_conn = compatibility_connection(measured.health.connection_status)
    return SensorOut(
        id=sensor.id,
        organization_id=sensor.organization_id,
        site_id=sensor.site_id,
        name=sensor.name,
        version=sensor.version,
        status=sensor.status,
        connectivity_status=conn_status,
        is_connected=is_conn,
        credential_fingerprint=sensor.credential_fingerprint,
        last_seen_at=sensor.last_seen_at,
        created_at=sensor.created_at,
        created_by=sensor.created_by,
        installation=_installation(sensor, measured.health),
        **measured.model_dump(),
    )


def _get_sensor_or_404(db, ctx: TenantContext, sensor_id: uuid.UUID) -> Sensor:
    sensor = db.scalar(
        select(Sensor).where(Sensor.id == sensor_id, Sensor.organization_id == ctx.organization_id)
    )
    if sensor is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Sensör bulunamadı")
    return sensor


def _require_analysis_enabled(sensor: Sensor) -> None:
    if sensor.status == "revoked":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "İptal edilmiş sensör üzerinden analiz yapılamaz")


@router.post("/enroll", response_model=SensorEnrollResponse, status_code=status.HTTP_201_CREATED)
def enroll_sensor(body: SensorEnrollRequest, request: Request, db: DbSession, ctx: AdminTenant):
    sensor, raw_token = _register(body, request, db, ctx, legacy=True)
    return SensorEnrollResponse(**_to_sensor_out(sensor).model_dump(), sensor_token=raw_token)


@router.post("/register", response_model=SensorOut, status_code=status.HTTP_201_CREATED)
def register_sensor(body: SensorEnrollRequest, request: Request, db: DbSession, ctx: AdminTenant):
    sensor, _ = _register(body, request, db, ctx, legacy=False)
    return _to_sensor_out(sensor)


def _register(body, request, db, ctx, *, legacy: bool):
    get_site_or_404(db, ctx, body.site_id)
    raw_token, fp = new_sensor_credential()
    sensor = Sensor(
        organization_id=ctx.organization_id,
        site_id=body.site_id,
        name=body.name,
        version=body.version,
        source_profile=body.source_profile,
        status="active" if legacy else "offline",
        credential_fingerprint=fp,
        created_by=ctx.user.id,
        pairing_state="legacy" if legacy else "registered",
    )
    db.add(sensor)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Bu fabrikada aynı isimde bir sensör zaten var") from None
    record(
        db,
        "sensor.enroll" if legacy else "sensor.registered",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="sensor",
        target_id=sensor.id,
        metadata={"site_id": str(body.site_id), "name": body.name, "version": body.version, "source_profile": body.source_profile,
                  "result": "success"},
        ip_address=client_ip(request),
    )
    db.commit()
    return sensor, raw_token


@router.patch("/{sensor_id}/source-profile", response_model=SensorOut)
def update_source_profile(sensor_id: uuid.UUID, body: SensorProfileUpdate, request: Request, db: DbSession, ctx: AdminTenant):
    sensor = db.scalar(select(Sensor).where(Sensor.id == sensor_id, Sensor.organization_id == ctx.organization_id).with_for_update())
    if sensor is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Sensör bulunamadı")
    if sensor.status == "revoked":
        raise HTTPException(status.HTTP_409_CONFLICT, "Disabled sensor")
    previous = sensor.source_profile
    if previous != body.source_profile:
        sensor.source_profile = body.source_profile
        record(db, "sensor.source_profile", user_id=ctx.user.id, organization_id=ctx.organization_id,
               target_type="sensor", target_id=sensor.id, metadata={"previous": previous, "current": body.source_profile},
               ip_address=client_ip(request))
        db.commit()
    return _to_sensor_out(sensor)


@router.get("", response_model=list[SensorOut])
def list_sensors(db: DbSession, ctx: Tenant, site_id: uuid.UUID | None = None):
    q = select(Sensor).where(Sensor.organization_id == ctx.organization_id)
    if site_id:
        q = q.where(Sensor.site_id == site_id)
    sensors = db.scalars(q.order_by(Sensor.name)).all()
    now = telemetry.utc_now()
    return [_to_sensor_out(s, now) for s in sensors]


@router.get("/summary", response_model=SensorHealthSummary)
def get_health_summary(db: DbSession, ctx: Tenant, site_id: uuid.UUID | None = None):
    query = select(Sensor).where(Sensor.organization_id == ctx.organization_id)
    if site_id is not None:
        query = query.where(Sensor.site_id == site_id)
    now = telemetry.utc_now()
    return summarize_health(telemetry.sensor_health(sensor, now) for sensor in db.scalars(query))


@router.get("/{sensor_id}", response_model=SensorDetailOut)
def get_sensor(sensor_id: uuid.UUID, db: DbSession, ctx: Tenant):
    sensor = _get_sensor_or_404(db, ctx, sensor_id)
    runs = db.scalars(
        select(DiscoveryRun)
        .where(DiscoveryRun.sensor_id == sensor.id)
        .order_by(DiscoveryRun.started_at.desc())
        .limit(20)
    ).all()
    base = _to_sensor_out(sensor)
    return SensorDetailOut(
        **base.model_dump(),
        recent_runs=[DiscoveryRunOut.model_validate(r) for r in runs],
    )


@router.get("/{sensor_id}/health", response_model=SensorHealthOut)
def sensor_health(
    sensor_id: uuid.UUID,
    db: DbSession,
    cred: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    x_sensor_token: Annotated[str | None, Header()] = None,
    x_organization_id: Annotated[uuid.UUID | None, Header()] = None,
):
    """Hem kullanıcı (Bearer JWT) hem de sensörün kendisi (`X-Sensor-Token`) tarafından çağrılabilir.

    Sensör kendi token'ı ile çağırdığında `last_seen_at` güncellenir (heartbeat).
    """
    raw_sensor = x_sensor_token
    if not raw_sensor and cred is not None and cred.credentials.startswith("fg_snr_"):
        raw_sensor = cred.credentials

    if raw_sensor:
        fp = hash_token(raw_sensor)
        sensor = db.scalar(select(Sensor).where(Sensor.id == sensor_id, Sensor.credential_fingerprint == fp))
        sensor = lock_sensor_credential(db, require_sensor_credential(sensor, fp))
        record_contact(db, sensor, telemetry.utc_now())
        db.commit()
    else:
        if cred is None or cred.scheme.lower() != "bearer":
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Kimlik doğrulama gerekli")
        user_id = decode_access_token(cred.credentials)
        if user_id is None:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Geçersiz veya süresi dolmuş token")
        user = db.get(User, user_id)
        if user is None or not user.is_active:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Geçersiz veya süresi dolmuş token")
        ctx = get_tenant(db, user, x_organization_id)
        sensor = _get_sensor_or_404(db, ctx, sensor_id)

    return _sensor_health_out(sensor)


def _sensor_health_out(sensor: Sensor) -> SensorHealthOut:
    measured = sensor_telemetry(sensor, telemetry.utc_now())
    conn_status, is_conn = compatibility_connection(measured.health.connection_status)
    return SensorHealthOut(
        sensor_id=sensor.id,
        status=sensor.status,
        connectivity_status=conn_status,
        is_connected=is_conn,
        version=sensor.version,
        last_seen_at=sensor.last_seen_at,
        installation=_installation(sensor, measured.health),
        **measured.model_dump(),
    )


@router.post("/heartbeat", response_model=SensorHealthOut)
def sensor_heartbeat(
    sensor: AuthenticatedSensor,
    db: DbSession,
    body: HeartbeatRequest | None = None,
):
    """Sensörün kendi kimliğiyle (`X-Sensor-Token`) periyodik heartbeat göndermesi."""
    sensor = lock_sensor_credential(db, sensor)
    record_contact(db, sensor, telemetry.utc_now(), body.queue_health if body else None)
    if body and body.version:
        sensor.version = body.version
    db.commit()
    return _sensor_health_out(sensor)


class SensorUploadAnalyzeRequest(BaseModel):
    filename: str | None = None
    content_base64: str | None = None
    sample: str | None = None


class SensorUploadAnalyzeOut(BaseModel):
    filename: str
    devices_discovered: int
    assets_created: int
    assets_updated: int
    communications_created: int
    communications_updated: int
    open_risks_total: int
    observation_scope: CaptureSource = "historical"


_PCAP_MAGICS = (
    b"\xd4\xc3\xb2\xa1",
    b"\xa1\xb2\xc3\xd4",
    b"\x4d\x3c\xb2\xa1",
    b"\xa1\xb2\x3c\x4d",
    b"\x0a\x0d\x0d\x0a",
)


@router.post("/{sensor_id}/analyze-upload", response_model=SensorUploadAnalyzeOut)
def analyze_sensor_upload(
    sensor_id: uuid.UUID,
    body: SensorUploadAnalyzeRequest,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
):
    """Web arayüzünden tek tıkla PCAP (`.pcap`/`.pcapng`), Zeek `.log` veya hazır örnek analizi."""
    received_at = telemetry.utc_now()
    sensor = _get_sensor_or_404(db, ctx, sensor_id)
    _require_analysis_enabled(sensor)

    repo_root = _REPO_ROOT_PATH
    capture_id = None
    if body.sample:
        if body.sample == "multi-ot-pcap":
            label = "Multi-Protocol-7-OT-DPI-Capture.pcap (Modbus/S7/ENIP/OPCUA/BACnet/DNP3/Profinet)"
            bundle = parse_pcap_bytes(build_multi_protocol_ot_pcap(base_ts=1_790_000_000), str(sensor.id))
        elif body.sample == "real-modbus-pcap":
            sample_dir = repo_root / "sample-data" / "zeek" / "real-modbus-testdata-part1"
            label = "MODBUS-TestDataPart1.pcap (Zeek 9.0.1)"
            if not sample_dir.is_dir():
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Örnek veri dizini bulunamadı")
            bundle = run_zeek_dir(sample_dir, str(sensor.id))
        elif body.sample in ("synthetic-zeek", "lab-basic"):
            sample_dir = repo_root / "sample-data" / "zeek" / "lab-basic"
            label = "Ornek-Fabrika-Zeek-Paketi (lab-basic)"
            if not sample_dir.is_dir():
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Örnek veri dizini bulunamadı")
            bundle = run_zeek_dir(sample_dir, str(sensor.id))
        else:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Geçersiz örnek veri adı")
    elif body.content_base64:
        label = (body.filename or "yuklenen-dosya").strip()
        try:
            raw_bytes = base64.b64decode(body.content_base64, validate=False)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Geçersiz Base64 dosya içeriği") from exc

        if not raw_bytes:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Yüklenen dosya boş")
        if len(raw_bytes) > 20 * 1024 * 1024:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Dosya boyutu en fazla 20 MB olabilir")

        capture_id = hashlib.sha256(raw_bytes).hexdigest()
        lower_name = label.lower()
        is_pcap = raw_bytes[:4] in _PCAP_MAGICS or lower_name.endswith((".pcap", ".pcapng", ".cap"))
        if is_pcap:
            try:
                bundle = parse_pcap_bytes(raw_bytes, str(sensor.id))
            except ValueError as exc:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc
        else:
            # Zeek JSON veya TSV log dosyası (conn -> dhcp -> modbus -> dns sırasıyla işle)
            with tempfile.TemporaryDirectory() as tmpdir:
                tmp_path = Path(tmpdir) / "uploaded.log"
                tmp_path.write_bytes(raw_bytes)
                norm = Normalizer(str(sensor.id))
                conn_recs, dhcp_recs, modbus_recs, dns_recs = [], [], [], []
                for rec in read_zeek_log(tmp_path):
                    if "func" in rec:
                        modbus_recs.append(rec)
                    elif "assigned_addr" in rec or "client_addr" in rec:
                        dhcp_recs.append(rec)
                    elif "query" in rec and "answers" in rec:
                        dns_recs.append(rec)
                    else:
                        conn_recs.append(rec)
                for rec in conn_recs:
                    norm.add_conn(rec)
                for rec in dhcp_recs:
                    norm.add_dhcp(rec)
                for rec in modbus_recs:
                    norm.add_modbus(rec)
                for rec in dns_recs:
                    norm.add_dns(rec)
                bundle = {
                    "observations": norm.observations(),
                    "communications": norm.communications(),
                }
    else:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Analiz için dosya ('content_base64') veya hazır senaryo ('sample') seçilmelidir",
        )

    raw_obs = bundle.get("observations") or []
    raw_comms = bundle.get("communications") or []
    if not raw_obs and not raw_comms:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Dosyada geçerli IPv4/TCP/UDP veya Zeek bağlantı kaydı bulunamadı",
        )

    obs_models = [ObservationIn.model_validate(o) for o in raw_obs]
    comm_models = [CommunicationIn.model_validate(c) for c in raw_comms]
    source: CaptureSource = "demo" if body.sample in ("multi-ot-pcap", "synthetic-zeek", "lab-basic") else "historical"

    imported = ingest_bundle(db, sensor, obs_models, comm_models, source=source,
                             capture_id=capture_id or bundle.get("capture_id"), received_at=received_at)
    obs_stats, comm_stats = imported.observations, imported.communications

    record(
        db,
        "sensor.analyze_upload",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="sensor",
        target_id=sensor.id,
        metadata={
            "filename": label,
            "devices_discovered": len(obs_models),
            "flows_discovered": len(comm_models),
        },
        ip_address=client_ip(request),
    )
    db.commit()

    open_risks = (
        db.scalar(
            select(func.count())
            .select_from(RiskFinding)
            .join(Asset, Asset.id == RiskFinding.asset_id)
            .where(
                RiskFinding.organization_id == ctx.organization_id,
                Asset.site_id == sensor.site_id,
                RiskFinding.status.in_(OPEN_FINDING_STATUSES),
                finding_source() == source,
                current_finding_evidence(),
            )
        )
        or 0
    )

    return SensorUploadAnalyzeOut(
        filename=label,
        devices_discovered=len(obs_models),
        assets_created=obs_stats.assets_created if obs_stats else 0,
        assets_updated=obs_stats.assets_updated if obs_stats else 0,
        communications_created=comm_stats.communications_created if comm_stats else 0,
        communications_updated=comm_stats.communications_updated if comm_stats else 0,
        open_risks_total=open_risks,
        observation_scope=source,
    )


_MAX_STREAM_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB


@router.post("/{sensor_id}/analyze-stream", response_model=SensorUploadAnalyzeOut)
async def analyze_sensor_stream(
    sensor_id: uuid.UUID,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
    filename: str = "stream-capture.pcap",
):
    """Base64 yükü olmadan doğrudan ham ikili (application/octet-stream) PCAP/PCAPNG/Zeek log akış analizi."""
    received_at = telemetry.utc_now()
    sensor = _get_sensor_or_404(db, ctx, sensor_id)
    _require_analysis_enabled(sensor)

    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        if not chunk:
            continue
        total += len(chunk)
        if total > _MAX_STREAM_UPLOAD_BYTES:
            raise HTTPException(
                status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                "Akışlı dosya boyutu en fazla 50 MB olabilir",
            )
        chunks.append(chunk)

    raw_bytes = b"".join(chunks)
    if not raw_bytes:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Gönderilen ikili akış boş")

    label = (request.headers.get("X-Filename") or filename or "stream-capture.pcap").strip()
    is_pcap = raw_bytes[:4] in _PCAP_MAGICS or label.lower().endswith((".pcap", ".pcapng", ".cap"))
    if is_pcap:
        try:
            bundle = parse_pcap_bytes(raw_bytes, str(sensor.id))
        except ValueError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc
    else:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir) / "stream.log"
            tmp_path.write_bytes(raw_bytes)
            norm = Normalizer(str(sensor.id))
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
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Akışta geçerli IPv4/IPv6 veya Zeek bağlantı kaydı bulunamadı",
        )

    obs_models = [ObservationIn.model_validate(o) for o in raw_obs]
    comm_models = [CommunicationIn.model_validate(c) for c in raw_comms]
    imported = ingest_bundle(db, sensor, obs_models, comm_models, source="historical",
                             capture_id=hashlib.sha256(raw_bytes).hexdigest(), received_at=received_at)
    obs_stats, comm_stats = imported.observations, imported.communications

    record(
        db,
        "sensor.analyze_stream",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="sensor",
        target_id=sensor.id,
        metadata={"filename": label, "bytes": total, "devices_discovered": len(obs_models)},
        ip_address=client_ip(request),
    )
    db.commit()

    open_risks = (
        db.scalar(
            select(func.count())
            .select_from(RiskFinding)
            .join(Asset, Asset.id == RiskFinding.asset_id)
            .where(
                RiskFinding.organization_id == ctx.organization_id,
                Asset.site_id == sensor.site_id,
                RiskFinding.status.in_(OPEN_FINDING_STATUSES),
                finding_source() == "historical",
                current_finding_evidence(),
            )
        )
        or 0
    )
    return SensorUploadAnalyzeOut(
        filename=label,
        devices_discovered=len(obs_models),
        assets_created=obs_stats.assets_created if obs_stats else 0,
        assets_updated=obs_stats.assets_updated if obs_stats else 0,
        communications_created=comm_stats.communications_created if comm_stats else 0,
        communications_updated=comm_stats.communications_updated if comm_stats else 0,
        open_risks_total=open_risks,
    )


@router.post("/{sensor_id}/analyze-async", status_code=status.HTTP_202_ACCEPTED)
async def analyze_sensor_async_job(
    sensor_id: uuid.UUID,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
    filename: str | None = None,
) -> dict[str, object]:
    """Büyük PCAP/Zeek dosyalarını HTTP işçisini bloklamadan arka plan iş kuyruğuna alır (202 Accepted)."""
    from fastapi import BackgroundTasks
    from app.modules.sensors.jobs import execute_capture_analysis_job, job_registry

    received_at = telemetry.utc_now()
    sensor = _get_sensor_or_404(db, ctx, sensor_id)
    _require_analysis_enabled(sensor)
    max_stream_bytes = 50 * 1024 * 1024
    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > max_stream_bytes:
            raise HTTPException(
                status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                "Arka plan analiz dosyası en fazla 50 MB olabilir",
            )
        chunks.append(chunk)

    raw_bytes = b"".join(chunks)
    if not raw_bytes:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Gönderilen ikili akış boş")

    label = (request.headers.get("X-Filename") or filename or "async-capture.pcap").strip()
    db.refresh(sensor)
    _require_analysis_enabled(sensor)
    job = job_registry.create(
        organization_id=ctx.organization_id,
        sensor_id=sensor.id,
        filename=label,
    )

    bg = BackgroundTasks()
    bg.add_task(
        execute_capture_analysis_job,
        job_id=job.job_id,
        organization_id=ctx.organization_id,
        sensor_id=sensor.id,
        user_id=ctx.user.id,
        filename=label,
        raw_bytes=raw_bytes,
        ip_address=client_ip(request),
        received_at=received_at,
    )
    from fastapi.responses import JSONResponse

    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content=job.to_dict(),
        background=bg,
    )


@router.get("/jobs/{job_id}")
def get_analysis_job_status(
    job_id: str,
    ctx: Tenant,
) -> dict[str, object]:
    """Arka plan PCAP/Zeek analiz işinin durumunu ve tamamlandığında özet sonucunu döndürür."""
    from app.modules.sensors.jobs import job_registry

    job = job_registry.get_for_org(job_id, ctx.organization_id)
    if job is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Analiz işi bulunamadı")
    return job.to_dict()


