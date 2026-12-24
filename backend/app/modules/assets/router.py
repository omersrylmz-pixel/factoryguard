"""Merkezi cihaz envanteri API uç noktaları (`/api/v1/assets`)."""
from __future__ import annotations

import csv
import io
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.deps import DbSession, Tenant, TenantContext, client_ip, require_role
from app.asset_taxonomy import DEVICE_TYPES, FORM_FACTORS, INDUSTRIES, INTELLIGENCE_FIELDS
from app.models import Asset, AssetCommunication, AssetIdentifier, AssetObservation, RiskFinding, Site, Zone
from app.modules.assets.intelligence import (
    apply_field_changes, asset_purdue_level, classification_hint, classification_label, confirmed_fields, intelligence_values,
)
from app.modules.assets.metrics import inventory_count_columns, inventory_counts
from app.modules.ingestion.provenance import observation_scope, EvidenceScope, asset_source, flow_contributions, flow_samples
from app.models.asset import ASSET_TYPES
from app.models.base import CRITICALITY_LEVELS
from app.modules.assets.schemas import (
    AssetBulkVerifyOut,
    AssetBulkVerifyRequest,
    AssetCommunicationOut,
    AssetDetailOut,
    AssetIdentifierOut,
    AssetObservationOut,
    AssetOut,
    AssetPage,
    AssetUpdate,
    CsvImportRequest,
    CsvImportResult,
    CsvRowError,
    _validate_optional_ip,
    _validate_optional_mac,
    validate_device_type,
    validate_form_factor,
)
from app.modules.audit.service import changes, record
from app.modules.discovery.classifier import is_external_unicast_ip
from app.modules.ingestion.service import _upsert_identifier
from app.modules.risk_engine.router import _to_risk_out
from app.modules.risk_engine.service import evaluate_organization_risks
from app.modules.sensors import telemetry
from app.modules.sites.router import get_site_or_404

router = APIRouter(prefix="/assets", tags=["assets"])

AnalystTenant = Annotated[TenantContext, Depends(require_role("analyst"))]

_CSV_TYPE_ALIASES: dict[str, str] = {
    "plc": "plc",
    "hmi": "hmi",
    "scada": "scada_server",
    "scada_server": "scada_server",
    "scada server": "scada_server",
    "ipc": "industrial_pc",
    "industrial_pc": "industrial_pc",
    "industrial pc": "industrial_pc",
    "endustriyel pc": "industrial_pc",
    "network_device": "network_device",
    "network device": "network_device",
    "switch": "network_device",
    "router": "network_device",
    "firewall": "network_device",
    "engineering_workstation": "engineering_workstation",
    "engineering workstation": "engineering_workstation",
    "server": "server",
    "sunucu": "server",
    "computer": "computer",
    "bilgisayar": "computer",
    "unknown": "unknown_device",
    "unknown_device": "unknown_device",
}


def collect_asset_evidence_maps(
    db: Session,
    org_id: uuid.UUID,
    asset_ids: list[uuid.UUID],
    scope: EvidenceScope = "all",
    observation_times: dict[tuple[uuid.UUID, str], datetime] | None = None,
) -> tuple[dict[uuid.UUID, list[str]], dict[uuid.UUID, uuid.UUID]]:
    """Varlıklar için doğrulanmış protokolleri (observed) ve son gözlemleyen sensör ID'sini toplar."""
    if not asset_ids:
        return {}, {}

    proto_sets: dict[uuid.UUID, set[str]] = {}
    last_sensor: dict[uuid.UUID, tuple[datetime, uuid.UUID]] = {}
    now = telemetry.utc_now()
    demo_ids = set(db.scalars(select(Asset.id).where(
        Asset.organization_id == org_id, Asset.id.in_(asset_ids), Asset.evidence_origin == "demo",
    )))

    obs_rows = db.scalars(
        select(AssetObservation).where(
            AssetObservation.organization_id == org_id,
            AssetObservation.asset_id.in_(asset_ids),
        )
    ).all()
    for o in obs_rows:
        source = observation_scope(o, now)
        if observation_times is not None:
            key = (o.asset_id, source)
            observation_times[key] = max(observation_times.get(key, o.observed_at), o.observed_at)
        if source == "demo" and o.asset_id not in demo_ids:
            continue
        if scope == "all" or source == scope:
            for p in o.evidence.get("observed_protocols") or []:
                if isinstance(p, str) and p and not p.endswith("?"):
                    proto_sets.setdefault(o.asset_id, set()).add(p.lower())
        prev = last_sensor.get(o.asset_id)
        if source == "sensor" and (prev is None or o.observed_at >= prev[0]):
            last_sensor[o.asset_id] = (o.observed_at, o.sensor_id)

    comm_rows = db.scalars(
        select(AssetCommunication).where(
            AssetCommunication.organization_id == org_id,
            or_(
                AssetCommunication.source_asset_id.in_(asset_ids),
                AssetCommunication.target_asset_id.in_(asset_ids),
            ),
        )
    ).all()
    samples = flow_samples(db, org_id, comm_rows)
    requested = set(asset_ids)
    for c in comm_rows:
        for sample in samples[c.id].values():
            if sample.provenance == "sensor" and sample.last_seen_at > now:
                continue
            for aid in (c.source_asset_id, c.target_asset_id):
                if aid not in requested or (sample.provenance == "demo" and aid not in demo_ids):
                    continue
                if observation_times is not None:
                    key = (aid, sample.provenance)
                    observation_times[key] = max(observation_times.get(key, sample.last_seen_at), sample.last_seen_at)
                if (scope == "all" or sample.provenance == scope) and sample.protocol_confidence == "observed" and sample.protocol != "unknown" and not sample.protocol.endswith("?"):
                    proto_sets.setdefault(aid, set()).add(sample.protocol.lower())
                prev = last_sensor.get(aid)
                if sample.provenance == "sensor" and len(sample.sensor_ids) == 1 and (prev is None or sample.last_seen_at >= prev[0]):
                    last_sensor[aid] = (sample.last_seen_at, sample.sensor_ids[0])

    return (
        {aid: sorted(ps) for aid, ps in proto_sets.items()},
        {aid: sid for aid, (_, sid) in last_sensor.items()},
    )


def _to_asset_out(
    asset: Asset,
    observed_protocols: list[str] | None = None,
    last_sensor_id: uuid.UUID | None = None,
    scoped_last_observed_at: datetime | None = None,
) -> AssetOut:
    protos = sorted({p.lower() for p in (observed_protocols or []) if p and not p.endswith("?")})
    hint = classification_hint(asset, protos)
    return AssetOut(
        id=asset.id,
        organization_id=asset.organization_id,
        site_id=asset.site_id,
        zone_id=asset.zone_id,
        name=asset.name,
        ip_address=asset.ip_address,
        mac_address=asset.mac_address,
        hostname=asset.hostname,
        asset_type=asset.asset_type,
        serial_number=asset.serial_number,
        criticality=asset.criticality,
        confidence=asset.confidence,
        is_verified=asset.is_verified,
        is_active=asset.is_active,
        first_seen_at=asset.first_seen_at,
        last_seen_at=asset.last_seen_at,
        created_at=asset.created_at,
        classification_label=classification_label(asset, hint.classification_label),
        vendor_status_label=hint.vendor_status_label,
        observed_protocols=protos,
        last_sensor_id=last_sensor_id,
        scoped_last_observed_at=scoped_last_observed_at,
        evidence_origin=asset.evidence_origin,
        is_external=is_external_unicast_ip(asset.ip_address),
        purdue_level=asset_purdue_level(asset, protos),
        **intelligence_values(asset),
    )


def _get_asset_or_404(db: Session, ctx: TenantContext, asset_id: uuid.UUID, *, lock: bool = False) -> Asset:
    stmt = select(Asset).where(Asset.id == asset_id, Asset.organization_id == ctx.organization_id)
    asset = db.scalar(stmt.with_for_update() if lock else stmt)
    if asset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Cihaz bulunamadı")
    return asset


@router.get("", response_model=AssetPage)
def list_assets(
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
    zone_id: uuid.UUID | None = None,
    ip: str | None = None,
    mac: str | None = None,
    asset_type: str | None = None,
    device_type: str | None = None,
    vendor: str | None = None,
    criticality: str | None = None,
    is_verified: bool | None = None,
    q: str | None = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    scope: EvidenceScope = "all",
):
    stmt = select(Asset).where(Asset.organization_id == ctx.organization_id)
    if scope != "all":
        stmt = stmt.where(asset_source(scope))
    if site_id is not None:
        stmt = stmt.where(Asset.site_id == site_id)
    if zone_id is not None:
        stmt = stmt.where(Asset.zone_id == zone_id)
    if ip:
        stmt = stmt.where(Asset.ip_address.ilike(f"%{ip.strip()}%"))
    if mac:
        stmt = stmt.where(Asset.mac_address.ilike(f"%{mac.strip()}%"))
    if asset_type:
        stmt = stmt.where(Asset.asset_type == asset_type.strip().lower())
    if device_type:
        stmt = stmt.where(func.coalesce(Asset.device_type, Asset.asset_type) == device_type.strip().lower())
    if vendor:
        stmt = stmt.where(Asset.vendor.ilike(f"%{vendor.strip()}%"))
    if criticality:
        stmt = stmt.where(Asset.criticality == criticality.strip().lower())
    if is_verified is not None:
        stmt = stmt.where(Asset.is_verified.is_(is_verified))
    if q and q.strip():
        pat = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                Asset.name.ilike(pat),
                Asset.ip_address.ilike(pat),
                Asset.mac_address.ilike(pat),
                Asset.hostname.ilike(pat),
                Asset.vendor.ilike(pat),
                Asset.model.ilike(pat),
                Asset.model_family.ilike(pat),
                Asset.functional_role.ilike(pat),
                Asset.production_line.ilike(pat),
            )
        )

    metrics = db.execute(stmt.with_only_columns(*inventory_count_columns(Asset))).one()
    rows = db.scalars(stmt.order_by(Asset.last_seen_at.desc(), Asset.ip_address).limit(limit).offset(offset)).all()
    observation_times: dict[tuple[uuid.UUID, str], datetime] = {}
    proto_map, sensor_map = collect_asset_evidence_maps(
        db, ctx.organization_id, [a.id for a in rows], scope=scope, observation_times=observation_times,
    )
    return AssetPage(
        items=[_to_asset_out(a, proto_map.get(a.id), sensor_map.get(a.id), observation_times.get((a.id, scope))) for a in rows],
        total=metrics.total,
        counts=inventory_counts(metrics.total, metrics.verified, metrics.industrial),
    )


@router.post("/bulk-verify", response_model=AssetBulkVerifyOut)
def bulk_verify_assets(
    body: AssetBulkVerifyRequest,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
) -> AssetBulkVerifyOut:
    """Seçili veya doğrulanmamış yerel fabrika cihazlarını topluca doğrulanmış (is_verified=True) işaretler."""
    stmt = select(Asset).where(
        Asset.organization_id == ctx.organization_id,
        Asset.is_verified.is_(False),
    )
    if body.asset_ids:
        stmt = stmt.where(Asset.id.in_(body.asset_ids))
    if body.site_id is not None:
        stmt = stmt.where(Asset.site_id == body.site_id)

    zone: Zone | None = None
    if body.zone_id is not None:
        zone = db.scalar(
            select(Zone).where(
                Zone.id == body.zone_id,
                Zone.organization_id == ctx.organization_id,
            )
        )
        if zone is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Bölge bulunamadı")

    assets = list(db.scalars(stmt).all())
    verified_count = 0
    for a in assets:
        # Dış ağ (public IP) uç noktalarını otomatik olarak fabrika cihazı diye doğrulama
        if not body.asset_ids and is_external_unicast_ip(a.ip_address):
            continue
        a.is_verified = True
        a.confidence = 1.0
        if zone is not None and a.site_id == zone.site_id:
            a.zone_id = zone.id
        verified_count += 1

    if verified_count > 0:
        record(
            db,
            "asset.bulk_verify",
            user_id=ctx.user.id,
            organization_id=ctx.organization_id,
            target_type="asset",
            target_id=None,
            metadata={
                "verified_count": verified_count,
                "site_id": str(body.site_id) if body.site_id else None,
                "zone_id": str(body.zone_id) if body.zone_id else None,
            },
            ip_address=client_ip(request),
        )
        db.commit()
        evaluate_organization_risks(db, ctx.organization_id, site_id=body.site_id)

    return AssetBulkVerifyOut(verified_count=verified_count)


@router.get("/taxonomy")
def get_taxonomy(ctx: Tenant):
    return {
        "types": [{"id": code, **kind._asdict()} for code, kind in DEVICE_TYPES.items()],
        "form_factors": FORM_FACTORS,
        "industries": INDUSTRIES,
    }


@router.get("/{asset_id}", response_model=AssetDetailOut)
def get_asset(asset_id: uuid.UUID, db: DbSession, ctx: Tenant):
    asset = _get_asset_or_404(db, ctx, asset_id)
    identifiers = db.scalars(
        select(AssetIdentifier)
        .where(AssetIdentifier.asset_id == asset.id)
        .order_by(AssetIdentifier.last_seen_at.desc())
    ).all()
    observations = db.scalars(
        select(AssetObservation)
        .where(AssetObservation.asset_id == asset.id, AssetObservation.organization_id == ctx.organization_id)
        .order_by(AssetObservation.observed_at.desc())
        .limit(50)
    ).all()

    observed_protocols: set[str] = set()
    for obs in observations:
        if obs.provenance == "demo" and asset.evidence_origin != "demo":
            continue
        for p in obs.evidence.get("observed_protocols") or []:
            if isinstance(p, str):
                observed_protocols.add(p)

    comms = db.scalars(
        select(AssetCommunication)
        .where(
            AssetCommunication.organization_id == ctx.organization_id,
            or_(
                AssetCommunication.source_asset_id == asset.id,
                AssetCommunication.target_asset_id == asset.id,
            ),
        )
        .order_by(AssetCommunication.last_seen_at.desc())
    ).all()

    peer_ids = {
        c.target_asset_id if c.source_asset_id == asset.id else c.source_asset_id for c in comms
    }
    peers_by_id: dict[uuid.UUID, Asset] = {}
    if peer_ids:
        for p in db.scalars(select(Asset).where(Asset.id.in_(peer_ids))).all():
            peers_by_id[p.id] = p

    comm_out: list[AssetCommunicationOut] = []
    sources = flow_contributions(db, ctx.organization_id, [c.id for c in comms])
    detail_samples = flow_samples(db, ctx.organization_id, comms)
    communication_sources = {flow_id: next(iter(parts)) if len(parts) == 1 else "mixed"
                             for flow_id, parts in detail_samples.items()}
    for c in comms:
        is_out = c.source_asset_id == asset.id
        peer_id = c.target_asset_id if is_out else c.source_asset_id
        peer = peers_by_id.get(peer_id)
        comm_out.append(
            AssetCommunicationOut(
                id=c.id,
                direction="outbound" if is_out else "inbound",
                peer_asset_id=peer_id,
                peer_ip=peer.ip_address if peer else None,
                peer_name=peer.name or (peer.hostname if peer else None),
                protocol=c.protocol,
                protocol_confidence=c.protocol_confidence,
                provenance=communication_sources.get(c.id, "unknown" if c.provenance in ("sensor", "mixed") else c.provenance),
                contributions=sources.get(c.id, []),
                sensor_id=c.sensor_id,
                is_baseline_approved=c.is_baseline_approved,
                source_port=c.source_port,
                target_port=c.target_port,
                connection_count=c.connection_count,
                first_seen_at=c.first_seen_at,
                last_seen_at=c.last_seen_at,
            )
        )

    observation_times: dict[tuple[uuid.UUID, str], datetime] = {}
    proto_map, sensor_map = collect_asset_evidence_maps(db, ctx.organization_id, [asset.id], observation_times=observation_times)
    all_protos = sorted(observed_protocols | set(proto_map.get(asset.id, [])))

    hint = classification_hint(asset, all_protos)
    findings = db.scalars(
        select(RiskFinding)
        .where(
            RiskFinding.organization_id == ctx.organization_id,
            RiskFinding.asset_id == asset.id,
        )
        .order_by(RiskFinding.score.desc(), RiskFinding.last_seen_at.desc())
    ).all()
    base = _to_asset_out(asset, all_protos, sensor_map.get(asset.id))
    return AssetDetailOut(
        **base.model_dump(),
        observation_times={scope: moment for (_, scope), moment in observation_times.items()},
        classification_reasons=hint.reasons,
        classification_conflicts=asset.classification_conflicts or [],
        identifiers=[AssetIdentifierOut.model_validate(i) for i in identifiers],
        observations=[AssetObservationOut.model_validate(o) for o in observations],
        communications=comm_out,
        risk_findings=[_to_risk_out(f, asset).model_dump(mode="json") for f in findings],
    )


@router.patch("/{asset_id}", response_model=AssetOut)
def update_asset(
    asset_id: uuid.UUID,
    body: AssetUpdate,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
):
    asset = _get_asset_or_404(db, ctx, asset_id, lock=True)
    updates = body.model_dump(exclude_unset=True, exclude={"verify_fields", "unverify_fields"})

    if "zone_id" in updates and updates["zone_id"] is not None:
        zone = db.scalar(
            select(Zone).where(
                Zone.id == updates["zone_id"],
                Zone.organization_id == ctx.organization_id,
                Zone.site_id == asset.site_id,
            )
        )
        if zone is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Bölge bulunamadı veya bu fabrikaya ait değil")

    for non_null_field in ("asset_type", "criticality", "is_verified", "is_active"):
        if non_null_field in updates and updates[non_null_field] is None:
            updates.pop(non_null_field)
    if updates.get("device_type"):
        projection = DEVICE_TYPES[updates["device_type"]].legacy_type
        if "asset_type" in updates and updates["asset_type"] != projection:
            raise HTTPException(422, "Ayrıntılı cihaz türü eski türle uyumlu değil")
        updates["asset_type"] = projection
    elif "device_type" not in updates and "asset_type" in updates and updates["asset_type"] != asset.asset_type and asset.device_type:
        if "device_type" in confirmed_fields(asset):
            raise HTTPException(409, "Doğrulanmış ayrıntılı türü güncellemek için device_type alanını kullanın")
        updates["device_type"] = None

    if set(body.verify_fields) & set(body.unverify_fields):
        raise HTTPException(422, "Bir alan aynı işlemde hem doğrulanamaz hem geri alınamaz")
    for field in INTELLIGENCE_FIELDS:
        if updates.get(field) == "":
            updates[field] = None
    for field in body.verify_fields:
        value = updates.get(field, getattr(asset, field))
        if not value or value == "unknown_device":
            raise HTTPException(422, f"Boş veya bilinmeyen alan doğrulanamaz: {field}")

    diff = changes(asset, updates)
    now = datetime.now(UTC)
    if set(updates).intersection(INTELLIGENCE_FIELDS) or body.verify_fields or body.unverify_fields:
        previous_evidence = asset.field_evidence or {}
        apply_field_changes(asset, updates, now, source="manual", actor=ctx.user.id,
                            verify=body.verify_fields, unverify=body.unverify_fields)
        if previous_evidence != asset.field_evidence:
            diff["field_evidence"] = {"old": previous_evidence, "new": asset.field_evidence}
    for k, v in updates.items():
        setattr(asset, k, v)

    if updates.get("is_verified") is True:
        asset.confidence = 1.0

    if "ip_address" in updates and asset.ip_address:
        _upsert_identifier(db, asset.id, "ip", asset.ip_address, now, now, asset.confidence)
    if "mac_address" in updates and asset.mac_address:
        _upsert_identifier(db, asset.id, "mac", asset.mac_address, now, now, asset.confidence)
    if "hostname" in updates and asset.hostname:
        _upsert_identifier(db, asset.id, "hostname", asset.hostname, now, now, asset.confidence)

    if diff:
        # UUID değerlerini JSON serileştirilebilir string'e çevir
        serializable_diff = {
            k: {
                "old": str(v["old"]) if isinstance(v["old"], uuid.UUID) else v["old"],
                "new": str(v["new"]) if isinstance(v["new"], uuid.UUID) else v["new"],
            }
            for k, v in diff.items()
        }
        record(
            db,
            "asset.update",
            user_id=ctx.user.id,
            organization_id=ctx.organization_id,
            target_type="asset",
            target_id=asset.id,
            metadata={"changes": serializable_diff},
            ip_address=client_ip(request),
        )
    db.commit()
    evaluate_organization_risks(db, ctx.organization_id, site_id=asset.site_id)
    proto_map, sensor_map = collect_asset_evidence_maps(db, ctx.organization_id, [asset.id])
    return _to_asset_out(asset, proto_map.get(asset.id), sensor_map.get(asset.id))


def _pick_col(row: dict[str, str], *names: str) -> str | None:
    for n in names:
        val = row.get(n)
        if val is not None and val.strip() != "":
            return val.strip()
    return None


@router.post("/import", response_model=CsvImportResult)
def import_assets_csv(
    body: CsvImportRequest,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
):
    """CSV içeriğinden toplu cihaz envanteri içe aktarır.

    Desteklenen sütun adları (büyük/küçük harf duyarsız):
    name/cihaz_adi, ip_address/ip, mac_address/mac, hostname, asset_type/cihaz_turu,
    vendor/uretici, model, serial_number/seri_no, firmware_version/firmware,
    zone/bolge, criticality/kritiklik, is_verified/dogrulandi
    """
    site = get_site_or_404(db, ctx, body.site_id)
    db.execute(select(Site.id).where(Site.id == site.id).with_for_update()).scalar_one()

    zones_by_name = {
        z.name.lower(): z.id
        for z in db.scalars(
            select(Zone).where(Zone.organization_id == ctx.organization_id, Zone.site_id == site.id)
        ).all()
    }

    reader = csv.DictReader(io.StringIO(body.csv_content.lstrip("\ufeff")))
    if not reader.fieldnames:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "CSV başlık satırı bulunamadı")
    extended_csv = "device_type" in {name.strip().lower() for name in reader.fieldnames}

    created = 0
    updated = 0
    processed = 0
    errors: list[CsvRowError] = []
    now = datetime.now(UTC)

    for idx, raw_row in enumerate(reader, start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in raw_row.items()}
        if not any(row.values()):
            continue
        processed += 1

        try:
            ip = _validate_optional_ip(_pick_col(row, "ip_address", "ip"))
            mac = _validate_optional_mac(_pick_col(row, "mac_address", "mac"))
            hostname = _pick_col(row, "hostname", "host")
            name = _pick_col(row, "name", "cihaz_adi", "device_name")
            if not ip and not mac and not hostname and not name:
                raise ValueError("En az bir kimlik alanı (ip, mac, hostname veya name) gerekli")

            raw_type = (_pick_col(row, "asset_type", "cihaz_turu", "type") or "unknown_device").lower()
            asset_type = _CSV_TYPE_ALIASES.get(raw_type)
            refined_type = _pick_col(row, "device_type")
            if refined_type is None:
                refined_type = {"switch": "industrial_switch", "gateway": "industrial_gateway"}.get(raw_type)
                if raw_type in DEVICE_TYPES and raw_type not in ASSET_TYPES:
                    refined_type = raw_type
            if refined_type:
                refined_type = validate_device_type(refined_type)
                if asset_type and raw_type != "unknown_device" and asset_type != DEVICE_TYPES[refined_type].legacy_type:
                    raise ValueError("CSV cihaz türü eski türle uyumlu değil")
                if not asset_type and raw_type not in DEVICE_TYPES and raw_type != "gateway":
                    raise ValueError(f"Geçersiz cihaz türü: {raw_type}")
                asset_type = DEVICE_TYPES[refined_type].legacy_type
            if not asset_type or asset_type not in ASSET_TYPES:
                raise ValueError(f"Geçersiz cihaz türü: {raw_type}")

            crit = (_pick_col(row, "criticality", "kritiklik") or "medium").lower()
            if crit not in CRITICALITY_LEVELS:
                raise ValueError(f"Geçersiz kritiklik: {crit}")

            zone_name = _pick_col(row, "zone", "bolge", "zone_name")
            zone_id = None
            if zone_name:
                zone_id = zones_by_name.get(zone_name.lower())
                if zone_id is None:
                    raise ValueError(f"Bölge bulunamadı: {zone_name}")

            raw_verified = _pick_col(row, "is_verified", "dogrulandi", "verified")
            ver_raw = (raw_verified or ("false" if extended_csv else "true")).lower()
            is_verified = ver_raw in ("1", "true", "evet", "yes", "dogrulandi")
            is_demo_row = (_pick_col(row, "evidence_origin") or "").lower() == "demo"
            row_source = "demo" if is_demo_row else "csv"

            vendor = _pick_col(row, "vendor", "uretici")
            model = _pick_col(row, "model")
            serial = _pick_col(row, "serial_number", "seri_no", "serial")
            firmware = _pick_col(row, "firmware_version", "firmware")
            form_factor = _pick_col(row, "form_factor")
            entries = {
                **{key: row[key] for key in ("model_family", "functional_role", "production_line", "process_description", "installation_location") if row.get(key)},
                **{key: value for key, value in {"device_type": refined_type, "form_factor": form_factor,
                     "vendor": vendor, "model": model, "firmware_version": firmware}.items() if value},
            }
            intelligence = AssetUpdate.model_validate(entries).model_dump(exclude_unset=True)

            existing = None
            if ip:
                existing = db.scalar(
                    select(Asset).where(
                        Asset.organization_id == ctx.organization_id,
                        Asset.site_id == site.id,
                        Asset.ip_address == ip,
                    ).with_for_update()
                )
            if existing is None and mac:
                existing = db.scalar(
                    select(Asset).where(
                        Asset.organization_id == ctx.organization_id,
                        Asset.site_id == site.id,
                        Asset.mac_address == mac,
                    ).with_for_update()
                )

            type_supplied = bool(refined_type or raw_type != "unknown_device")
            if existing is not None:
                if is_demo_row and existing.evidence_origin != "demo":
                    raise ValueError("Demo CSV satırı mevcut operasyonel envanteri değiştiremez")
                if not refined_type and type_supplied and existing.device_type and asset_type != existing.asset_type:
                    intelligence["device_type"] = None
                conflicts = {key for key in confirmed_fields(existing) if key in intelligence and intelligence[key] != getattr(existing, key)}
                if conflicts:
                    raise ValueError(f"CSV doğrulanmış alanı değiştiremez: {', '.join(sorted(conflicts))}")
                if extended_csv and raw_verified is None:
                    is_verified = existing.is_verified
            conf = 1.0 if is_verified else 0.75
            if existing is None:
                asset = Asset(
                    organization_id=ctx.organization_id,
                    site_id=site.id,
                    zone_id=zone_id,
                    name=name,
                    ip_address=ip,
                    mac_address=mac,
                    hostname=hostname,
                    asset_type=asset_type,
                    evidence_origin="demo" if is_demo_row else "unknown",
                    serial_number=serial,
                    criticality=crit,
                    confidence=conf,
                    is_verified=is_verified,
                    first_seen_at=now,
                    last_seen_at=now,
                )
                apply_field_changes(asset, intelligence, now, source=row_source, actor=ctx.user.id)
                for key, value in intelligence.items():
                    setattr(asset, key, value)
                db.add(asset)
                db.flush()
                created += 1
            else:
                asset = existing
                original_evidence = asset.field_evidence or {}
                diff = changes(asset, intelligence | ({"asset_type": asset_type} if type_supplied else {}))
                apply_field_changes(asset, intelligence, now, source=row_source, actor=ctx.user.id)
                if original_evidence != asset.field_evidence:
                    diff["field_evidence"] = {"old": original_evidence, "new": asset.field_evidence}
                for key, value in intelligence.items():
                    setattr(asset, key, value)
                for attr, val in (
                    ("name", name),
                    ("ip_address", ip),
                    ("mac_address", mac),
                    ("hostname", hostname),
                    ("vendor", vendor),
                    ("model", model),
                    ("serial_number", serial),
                    ("firmware_version", firmware),
                    ("zone_id", zone_id),
                ):
                    if val is not None:
                        setattr(asset, attr, val)
                if type_supplied:
                    asset.asset_type = asset_type
                asset.criticality = crit
                asset.is_verified = is_verified
                asset.confidence = max(asset.confidence, conf)
                db.flush()
                if diff:
                    record(db, "asset.import_update", user_id=ctx.user.id, organization_id=ctx.organization_id,
                           target_type="asset", target_id=asset.id, metadata={"row": idx, "changes": diff},
                           ip_address=client_ip(request))
                updated += 1

            _upsert_identifier(db, asset.id, "ip", ip, now, now, conf)
            _upsert_identifier(db, asset.id, "mac", mac, now, now, conf)
            _upsert_identifier(db, asset.id, "hostname", hostname, now, now, conf)

        except ValueError as exc:
            errors.append(CsvRowError(row=idx, error=str(exc)))

    record(
        db,
        "asset.import",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="site",
        target_id=site.id,
        metadata={"processed": processed, "created": created, "updated": updated, "errors": len(errors)},
        ip_address=client_ip(request),
    )
    db.commit()
    evaluate_organization_risks(db, ctx.organization_id, site_id=site.id)
    return CsvImportResult(processed_rows=processed, created=created, updated=updated, errors=errors)
