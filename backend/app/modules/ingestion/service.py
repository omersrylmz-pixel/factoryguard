"""Sensör gözlem ve iletişim verilerini işleme (ingestion) servisi.

Temel kurallar:
1. Aynı cihaz tekrar görüldüğünde mükerrer `Asset` kaydı oluşmaz.
2. DHCP veya tekil MAC kanıtıyla bir cihazın IP değiştirdiği tespit edilirse aynı `Asset`
   güncellenir ve hem eski hem yeni IP `asset_identifiers` tablosunda korunur.
3. Ancak birden fazla IP aynı MAC'i paylaşıyorsa (gateway/proxy durumu — D-009), yanlış
   birleştirme yapmamak için IP bazında ayrı `Asset` tutulur.
4. Bilinmeyen cihaza asla tahmini üretici (`vendor`) veya kesin tür atanmaz (`unknown_device`).
5. Aynı gözlem (`dedup_hash`) tekrar gönderildiğinde `asset_observations`'a mükerrer yazılmaz.
"""
from __future__ import annotations

import hashlib
import ipaddress
import json
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import (
    Asset, AssetCommunication, AssetIdentifier, AssetObservation, CommunicationContribution,
    DiscoveryRun, IngestReceipt, Sensor, Site,
)
from app.modules.assets.intelligence import apply_hostname_hint, field_evidence
from app.modules.ingestion.source_policy import Admission, OPERATIONAL, admit
from app.modules.ingestion.schemas import (
    BatchIngestStats,
    CommunicationIn,
    CommunicationIngestStats,
    ObservationIn,
    ObservationIngestStats,
)
from app.modules.risk_engine.service import evaluate_organization_risks
from app.modules.ingestion.provenance import managed_flow_key
from app.modules.sensors import telemetry
from app.modules.sensors.telemetry import CaptureSource, record_ingestion
from app.core.deps import require_sensor_credential

_CONF_RANK = {"none": 0, "port_hint": 1, "observed": 2}


def _utc(dt: datetime) -> datetime:
    return dt.astimezone(UTC) if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _is_unicast_device_ip(ip_str: str) -> bool:
    """Multicast, broadcast, loopback ve 0.0.0.0 adreslerinin sahte cihaz olmasını engeller."""
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    if addr.is_multicast or addr.is_unspecified or addr.is_loopback or (addr.is_link_local and addr.version == 6):
        return False
    if addr.version == 4 and (str(addr) == "255.255.255.255" or str(addr).endswith(".255")):
        return False
    return True


def _compute_observation_confidence(obs: ObservationIn) -> float:
    """Kanıt zenginliğine göre 0.0–1.0 arası gözlem güven puanı."""
    score = 0.4  # IP gözlemlendi
    if obs.device.mac:
        score += 0.2
    if obs.device.hostname:
        score += 0.15
    protos = obs.evidence.get("observed_protocols") or []
    if protos:
        score += 0.15
    logs = obs.evidence.get("source_logs") or []
    if "dhcp.log" in logs:
        score += 0.1
    return round(min(score, 0.95), 2)


def _observation_dedup_hash(obs: ObservationIn) -> str:
    canonical = {
        "observed_at": _utc(obs.observed_at).isoformat(),
        "source": obs.source,
        "ip": obs.device.ip,
        "mac": obs.device.mac,
        "hostname": obs.device.hostname,
        "evidence": obs.evidence,
    }
    return _digest(canonical)


def _digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _store_identifiers(db: Session, rows: list[dict]) -> None:
    pending = {}
    for row in rows:
        key = (row["asset_id"], row["identifier_type"], row["identifier_value"])
        if key in pending:
            existing = pending[key]
            existing["first_seen_at"] = min(existing["first_seen_at"], row["first_seen_at"])
            existing["last_seen_at"] = max(existing["last_seen_at"], row["last_seen_at"])
            existing["confidence"] = max(existing["confidence"], row["confidence"])
        else:
            pending[key] = row
    if pending:
        stmt = insert(AssetIdentifier).values(list(pending.values()))
        db.execute(stmt.on_conflict_do_update(
            index_elements=["asset_id", "identifier_type", "identifier_value"],
            set_={
                "first_seen_at": func.least(AssetIdentifier.first_seen_at, stmt.excluded.first_seen_at),
                "last_seen_at": func.greatest(AssetIdentifier.last_seen_at, stmt.excluded.last_seen_at),
                "confidence": func.greatest(AssetIdentifier.confidence, stmt.excluded.confidence),
            },
        ))


def _identifier(asset: Asset, kind: str, value: str, first: datetime, last: datetime, confidence: float) -> dict:
    return {
        "id": uuid.uuid4(), "asset_id": asset.id, "identifier_type": kind, "identifier_value": value,
        "first_seen_at": first, "last_seen_at": last, "confidence": confidence,
    }


def _upsert_identifier(db: Session, asset_id: uuid.UUID, id_type: str, id_value: str | None,
                       first_seen: datetime, last_seen: datetime, confidence: float) -> None:
    if id_value:
        _store_identifiers(db, [{
            "id": uuid.uuid4(), "asset_id": asset_id, "identifier_type": id_type, "identifier_value": id_value,
            "first_seen_at": first_seen, "last_seen_at": last_seen, "confidence": confidence,
        }])


def _promote_asset(asset: Asset, first: datetime, last: datetime) -> None:
    was_demo = asset.evidence_origin == "demo"
    evidence = field_evidence(asset)
    asset.evidence_origin = "operational"
    asset.first_seen_at = first
    asset.last_seen_at = last
    if was_demo and not asset.is_verified:
        type_evidence = evidence.get("device_type", {})
        if type_evidence.get("status") != "verified" and type_evidence.get("source") not in ("manual", "csv"):
            asset.asset_type = "unknown_device"
            asset.device_type = None
            evidence.pop("device_type", None)
            asset.confidence = 0.3
        asset.mac_address = None
        asset.hostname = None
    asset.field_evidence = evidence


def _resolve_or_create_asset(
    db: Session,
    sensor: Sensor,
    ip: str,
    mac: str | None,
    hostname: str | None,
    first_seen: datetime,
    last_seen: datetime,
    confidence: float,
    source_logs: list[str],
    batch_seen_ips_by_mac: dict[str, set[str]],
    source: CaptureSource,
    assets_by_ip: dict[str, Asset],
) -> tuple[Asset, bool]:
    """Fabrika içinde mevcut varlığı bulur veya yeni oluşturur. (asset, created) döndürür."""
    # 1. Aynı IP ile kayıtlı aktif varlık var mı?
    by_ip = assets_by_ip.get(ip)
    if by_ip is not None:
        if source == "historical" or (source == "unknown" and by_ip.evidence_origin != "unknown"):
            return by_ip, False
        if source == "demo" and by_ip.evidence_origin != "demo":
            return by_ip, False
        if source == "sensor" and by_ip.evidence_origin in ("demo", "unknown"):
            _promote_asset(by_ip, first_seen, last_seen)
        if first_seen < by_ip.first_seen_at:
            by_ip.first_seen_at = first_seen
        if last_seen >= by_ip.last_seen_at:
            by_ip.last_seen_at = last_seen
            if mac:
                by_ip.mac_address = mac
            if hostname:
                by_ip.hostname = hostname
        else:
            if mac and not by_ip.mac_address:
                by_ip.mac_address = mac
            if hostname and not by_ip.hostname:
                by_ip.hostname = hostname
        if confidence > by_ip.confidence:
            by_ip.confidence = confidence
        return by_ip, False

    # 2. IP değişmiş olabilir mi?
    # Koşul: MAC var VE (DHCP kanıtı var VEYA bu MAC aynı batch'te birden fazla IP'de görülmedi
    # ve veritabanında bu sitede tam olarak 1 varlığa ait).
    if mac and source in ("sensor", "demo", "unknown"):
        shared_in_batch = len(batch_seen_ips_by_mac.get(mac, set())) > 1
        is_dhcp = "dhcp.log" in source_logs
        if is_dhcp or not shared_in_batch:
            mac_matches = db.scalars(
                select(Asset).where(
                    Asset.organization_id == sensor.organization_id,
                    Asset.site_id == sensor.site_id,
                    Asset.mac_address == mac,
                    Asset.evidence_origin == "unknown" if source == "unknown" else
                    Asset.evidence_origin == "demo" if source == "demo" else Asset.evidence_origin != "demo",
                ).with_for_update()
            ).all()
            if len(mac_matches) == 1:
                asset = mac_matches[0]
                if last_seen >= asset.last_seen_at:
                    assets_by_ip.pop(asset.ip_address, None)
                    asset.ip_address = ip
                    assets_by_ip[ip] = asset
                    asset.last_seen_at = last_seen
                    if hostname:
                        asset.hostname = hostname
                if first_seen < asset.first_seen_at:
                    asset.first_seen_at = first_seen
                if confidence > asset.confidence:
                    asset.confidence = confidence
                return asset, False

    # 3. Yeni varlık oluştur (tahmin yok -> unknown_device, vendor/model None).
    asset = Asset(
        organization_id=sensor.organization_id,
        site_id=sensor.site_id,
        ip_address=ip,
        mac_address=mac,
        hostname=hostname,
        asset_type="unknown_device",
        id=uuid.uuid4(),
        evidence_origin="demo" if source == "demo" else "operational" if source == "sensor" else "unknown",
        vendor=None,
        model=None,
        confidence=confidence,
        first_seen_at=first_seen,
        last_seen_at=last_seen,
    )
    db.add(asset)
    assets_by_ip[ip] = asset
    return asset, True


def _site_assets(db: Session, sensor: Sensor, ips: set[str]) -> dict[str, Asset]:
    if not ips:
        return {}
    return {asset.ip_address: asset for asset in db.scalars(select(Asset).where(
        Asset.organization_id == sensor.organization_id, Asset.site_id == sensor.site_id, Asset.ip_address.in_(ips),
    ).order_by(Asset.id).with_for_update())}


def _write_observations(
    db: Session, sensor: Sensor, items: list[ObservationIn], source: CaptureSource, now: datetime,
    capture_id: str | None, stored_source: CaptureSource, integrity: dict,
) -> tuple[ObservationIngestStats, datetime | None]:
    hashes = []
    for obs in items:
        legacy = _observation_dedup_hash(obs)
        observation_key = obs.event_id or [legacy, _utc(obs.first_seen_at).isoformat() if obs.first_seen_at else None]
        digest = _digest([stored_source, obs.source, capture_id, observation_key, obs.device.ip])
        hashes.append((digest, None if obs.event_id or capture_id else legacy))
    existing = {
        (row.dedup_hash, row.provenance)
        for row in db.execute(select(AssetObservation.dedup_hash, AssetObservation.provenance).where(
            AssetObservation.sensor_id == sensor.id,
            AssetObservation.organization_id == sensor.organization_id,
            AssetObservation.dedup_hash.in_({key for keys in hashes for key in keys if key}),
        ))
    }
    assets_by_ip = _site_assets(db, sensor, {obs.device.ip for obs in items})
    batch_ips_by_mac: dict[str, set[str]] = {}
    for obs in items:
        if obs.device.mac:
            batch_ips_by_mac.setdefault(obs.device.mac, set()).add(obs.device.ip)

    stored = created_count = 0
    updated_assets = set()
    seen_assets = set()
    identifiers = []
    latest_observation = None
    for obs, (digest, legacy) in zip(items, hashes, strict=True):
        if not _is_unicast_device_ip(obs.device.ip) or (digest, stored_source) in existing or (legacy, stored_source) in existing:
            continue
        existing.add((digest, stored_source))
        observed_at = _utc(obs.observed_at)
        if observed_at <= now and (latest_observation is None or observed_at > latest_observation):
            latest_observation = observed_at
        first_seen = min(_utc(obs.first_seen_at), observed_at) if obs.first_seen_at else observed_at
        confidence = _compute_observation_confidence(obs)
        logs = obs.evidence.get("source_logs")
        identity_allowed = source != "unknown" or integrity["decision"] == "unknown_source"
        asset, created = _resolve_or_create_asset(
            db, sensor, ip=obs.device.ip, mac=obs.device.mac if identity_allowed else None,
            hostname=obs.device.hostname if identity_allowed else None, first_seen=first_seen,
            last_seen=observed_at, confidence=confidence, source_logs=logs if isinstance(logs, list) else [],
            batch_seen_ips_by_mac=batch_ips_by_mac, source=source, assets_by_ip=assets_by_ip,
        )
        update_identity = identity_allowed and (created or (source == "unknown" and asset.evidence_origin == "unknown")
                                                or source in ("sensor", "demo")
                                                and (asset.evidence_origin == "demo") == (source == "demo"))
        if update_identity:
            apply_hostname_hint(asset, obs.device.hostname, source, observed_at, digest)
            for kind, value in (("ip", obs.device.ip), ("mac", obs.device.mac), ("hostname", obs.device.hostname)):
                if value:
                    identifiers.append(_identifier(asset, kind, value, first_seen, observed_at, confidence))
            if not created:
                updated_assets.add(asset.id)
        created_count += int(created)
        seen_assets.add(asset.id)
        evidence = dict(obs.evidence)
        if source in ("historical", "unknown"):
            evidence.setdefault("observed_identity", obs.device.model_dump(mode="json", exclude_none=True))
        db.add(AssetObservation(
            organization_id=sensor.organization_id, asset_id=asset.id, sensor_id=sensor.id, source=obs.source,
            provenance=stored_source, evidence=evidence, confidence=confidence, observed_at=observed_at,
            dedup_hash=digest, source_integrity={
                **integrity, "original_event_at": obs.observed_at.isoformat(),
                "original_first_seen_at": obs.first_seen_at.isoformat() if obs.first_seen_at else None,
            },
        ))
        stored += 1

    run = None
    if stored:
        run = DiscoveryRun(id=uuid.uuid4(), sensor_id=sensor.id, started_at=now, ended_at=telemetry.utc_now(),
                           status="completed", devices_seen=len(seen_assets))
        db.add(run)
        db.flush()
        _store_identifiers(db, identifiers)
    return ObservationIngestStats(
        discovery_run_id=run.id if run else None, received=len(items), observations_stored=stored,
        duplicates_skipped=len(items) - stored, assets_created=created_count, assets_updated=len(updated_assets),
    ), latest_observation


def _get_or_create_endpoint_asset(
    db: Session, sensor: Sensor, ip: str, first: datetime, last: datetime, source: CaptureSource,
    assets: dict[str, Asset], identifiers: list[dict],
) -> Asset:
    asset = assets.get(ip)
    if asset is None:
        asset = Asset(
            id=uuid.uuid4(), organization_id=sensor.organization_id, site_id=sensor.site_id, ip_address=ip,
            asset_type="unknown_device", confidence=0.3, first_seen_at=first, last_seen_at=last,
            evidence_origin="demo" if source == "demo" else "operational" if source == "sensor" else "unknown",
        )
        db.add(asset)
        assets[ip] = asset
        identifiers.append(_identifier(asset, "ip", ip, first, last, 0.3))
    elif source in ("historical", "unknown"):
        return asset
    elif source == "sensor" and asset.evidence_origin in ("demo", "unknown"):
        _promote_asset(asset, first, last)
        identifiers.append(_identifier(asset, "ip", ip, first, last, 0.3))
    elif source != "demo" or asset.evidence_origin == "demo":
        asset.first_seen_at = min(asset.first_seen_at, first)
        asset.last_seen_at = max(asset.last_seen_at, last)
    return asset


def _write_communications(
    db: Session, sensor: Sensor, items: list[CommunicationIn], source: CaptureSource,
    capture_id: str | None, now: datetime, stored_source: CaptureSource, integrity: dict,
) -> tuple[CommunicationIngestStats, datetime | None]:
    rows = []
    for item in items:
        if not _is_unicast_device_ip(item.source_ip) or not _is_unicast_device_ip(item.destination_ip):
            continue
        last = _utc(item.last_seen_at)
        first = min(_utc(item.first_seen_at), last) if item.first_seen_at else last
        transport = item.transport.lower() if item.transport else ""
        # Legacy anonymous inputs preserve their evidence format in the identity. Explicit IDs survive enrichment.
        identity = [item.source_ip, item.destination_ip, transport, item.destination_port]
        if item.event_id:
            event_key = _digest([item.source, identity, capture_id, item.event_id])
        elif capture_id:
            event_key = _digest([item.source, identity, capture_id])
        else:
            event_key = _digest([item.source, identity, item.source_port, first.isoformat(), last.isoformat(), item.connection_count])
        rows.append((item, event_key, first, last, transport))

    contributions = {
        row.event_key: row for row in db.scalars(select(CommunicationContribution).where(
            CommunicationContribution.organization_id == sensor.organization_id,
            CommunicationContribution.sensor_id == sensor.id,
            CommunicationContribution.provenance == stored_source,
            CommunicationContribution.event_key.in_({row[1] for row in rows}),
        ))
    } if rows else {}
    candidate_rows = []
    evidence = {key: (_CONF_RANK[row.protocol_confidence], row.first_seen_at, row.last_seen_at)
                for key, row in contributions.items()}
    for item, key, first, last, transport in rows:
        existing = contributions.get(key)
        if existing is not None and stored_source == "sensor" and (
            (existing.source_integrity or {}).get("decision") != OPERATIONAL or source != "sensor"
        ):
            continue
        confidence = max(_CONF_RANK[item.protocol_confidence], int(bool(item.protocol and item.protocol.endswith("?"))))
        prior = evidence.get(key)
        if prior and confidence <= prior[0] and first >= prior[1] and last <= prior[2]:
            continue
        evidence[key] = (max(confidence, prior[0]), min(first, prior[1]), max(last, prior[2])) if prior else (confidence, first, last)
        candidate_rows.append((item, key, first, last, transport))
    assets = _site_assets(db, sensor, {ip for item, *_ in candidate_rows for ip in (item.source_ip, item.destination_ip)})
    candidates = []
    identifiers = []
    for item, key, first, last, transport in candidate_rows:
        existing = contributions.get(key)
        if existing is not None:
            candidates.append((item, key, first, last, transport, None, None, None))
            continue
        src = _get_or_create_endpoint_asset(db, sensor, item.source_ip, first, last, source, assets, identifiers)
        dst = _get_or_create_endpoint_asset(db, sensor, item.destination_ip, first, last, source, assets, identifiers)
        flow_key = managed_flow_key(src.id, dst.id, transport, item.destination_port, source == "demo")
        candidates.append((item, key, first, last, transport, src.id, dst.id, flow_key))
    flow_keys = {row[-1] for row in candidates if row[-1]}
    flows = {
        row.flow_key: row for row in db.scalars(select(AssetCommunication).where(
            AssetCommunication.organization_id == sensor.organization_id, AssetCommunication.site_id == sensor.site_id,
            AssetCommunication.flow_key.in_(flow_keys),
        ))
    } if flow_keys else {}
    touched = {}
    created = updated = 0
    latest_observation = None
    new_contributions = []
    for item, key, first, last, transport, src_id, dst_id, flow_key in candidates:
        protocol = (item.protocol or transport or "unknown").lower().rstrip("?")
        confidence = ("port_hint" if item.protocol and item.protocol.endswith("?") and item.protocol_confidence == "none"
                      else item.protocol_confidence)
        contribution = contributions.get(key)
        if contribution is None:
            flow = flows.get(flow_key)
            if flow is None:
                flow = AssetCommunication(
                    id=uuid.uuid4(), organization_id=sensor.organization_id, site_id=sensor.site_id,
                    source_asset_id=src_id, target_asset_id=dst_id, sensor_id=sensor.id,
                    flow_key=flow_key, protocol=protocol, protocol_confidence=confidence,
                    provenance=source, source_port=item.source_port, target_port=item.destination_port,
                    first_seen_at=first, last_seen_at=last, connection_count=item.connection_count,
                )
                db.add(flow)
                flows[flow_key] = flow
                touched[flow.id] = flow
                created += 1
            else:
                updated += 1
            contribution = CommunicationContribution(
                id=uuid.uuid4(), communication_id=flow.id, organization_id=sensor.organization_id,
                sensor_id=sensor.id, provenance=stored_source, capture_id=capture_id, event_key=key, input_format=item.source,
                source_integrity={
                    **integrity, "original_event_at": item.last_seen_at.isoformat(),
                    "original_first_seen_at": item.first_seen_at.isoformat() if item.first_seen_at else None,
                },
                protocol=protocol, protocol_confidence=confidence, connection_count=item.connection_count,
                first_seen_at=first, last_seen_at=last,
            )
            new_contributions.append(contribution)
            contributions[key] = contribution
        else:
            # A reclassification changes evidence only. It does not add another session.
            if _CONF_RANK[confidence] > _CONF_RANK[contribution.protocol_confidence]:
                contribution.protocol_confidence = confidence
                contribution.protocol = protocol
            contribution.first_seen_at = min(first, contribution.first_seen_at)
            contribution.last_seen_at = max(last, contribution.last_seen_at)
            updated += 1
        touched.setdefault(contribution.communication_id, None)
        if last <= now and (latest_observation is None or last > latest_observation):
            latest_observation = last

    if touched:
        db.flush()
        _store_identifiers(db, identifiers)
        db.add_all(new_contributions)
        db.flush()
        _update_flow_summaries(db, sensor.organization_id, touched)

    return CommunicationIngestStats(
        received=len(items), communications_created=created, communications_updated=updated,
        duplicates_skipped=len(items) - created - updated,
    ), latest_observation


def _update_flow_summaries(db: Session, org_id: uuid.UUID, touched: dict) -> None:
    flows = db.scalars(select(AssetCommunication).where(
        AssetCommunication.organization_id == org_id, AssetCommunication.id.in_(touched),
    )).all()
    c = CommunicationContribution
    rows = db.execute(select(
        c.communication_id, c.protocol, c.protocol_confidence, c.provenance, c.sensor_id,
        func.sum(c.connection_count), func.min(c.first_seen_at), func.max(c.last_seen_at),
    ).where(c.organization_id == org_id, c.communication_id.in_(touched))
     .group_by(c.communication_id, c.protocol, c.protocol_confidence, c.provenance, c.sensor_id))
    grouped = {}
    for row in rows:
        grouped.setdefault(row.communication_id, []).append(row)
    for flow in flows:
        parts = grouped[flow.id]
        flow.connection_count = sum(part[5] for part in parts)
        flow.first_seen_at = min(part[6] for part in parts)
        flow.last_seen_at = max(part[7] for part in parts)
        sources = {part.provenance for part in parts}
        flow.provenance = next(iter(sources)) if len(sources) == 1 else "mixed"
        sensors = {part.sensor_id for part in parts}
        flow.sensor_id = next(iter(sensors)) if len(sensors) == 1 else None
        confidence = max((part.protocol_confidence for part in parts), key=_CONF_RANK.__getitem__)
        protocols = {part.protocol for part in parts if part.protocol_confidence == confidence}
        flow.protocol = next(iter(protocols)) if len(protocols) == 1 else "unknown"
        flow.protocol_confidence = confidence if len(protocols) == 1 else "none"


def ingest_bundle(
    db: Session, sensor: Sensor, observations: list[ObservationIn], communications: list[CommunicationIn], *,
    source: CaptureSource = "unknown", authenticated_sensor: bool = False, batch_id: str | None = None,
    capture_id: str | None = None, kind: str = "bundle", input_method: str | None = None,
    sensor_processed_at: datetime | None = None, received_at: datetime | None = None,
) -> BatchIngestStats:
    received_at = received_at or telemetry.utc_now()
    organization_id, site_id, sensor_id = sensor.organization_id, sensor.site_id, sensor.id
    fingerprint = sensor.credential_fingerprint
    # A site can be shared by several sensors. Serialize writes and read the current profile under lock.
    db.execute(select(Site.id).where(Site.id == site_id, Site.organization_id == organization_id).with_for_update()).scalar_one()
    sensor = db.scalars(select(Sensor).where(Sensor.id == sensor_id, Sensor.organization_id == organization_id)
                        .with_for_update().execution_options(populate_existing=True)).one()
    if authenticated_sensor:
        require_sensor_credential(sensor, fingerprint)
    elif sensor.status == "revoked":
        raise HTTPException(status_code=400, detail="İptal edilmiş sensör üzerinden analiz yapılamaz")
    body = [source, capture_id, [o.model_dump(mode="json") for o in observations],
            [c.model_dump(mode="json") for c in communications]]
    if input_method is not None or sensor_processed_at is not None:
        body.extend([input_method, sensor_processed_at.isoformat() if sensor_processed_at else None])
    body_hash = _digest(body)
    key = batch_id or body_hash
    receipt = db.scalar(select(IngestReceipt).where(
        IngestReceipt.organization_id == organization_id, IngestReceipt.sensor_id == sensor_id,
        IngestReceipt.kind == kind, IngestReceipt.batch_id == key,
    ))
    if receipt is not None:
        if receipt.body_hash != body_hash:
            raise HTTPException(status_code=409, detail="Batch identifier already used for a different payload")
        result = BatchIngestStats.model_validate(receipt.result)
        if result.observations:
            result.observations = ObservationIngestStats(
                discovery_run_id=result.observations.discovery_run_id, received=len(observations),
                observations_stored=0, duplicates_skipped=len(observations), assets_created=0, assets_updated=0,
            )
        if result.communications:
            result.communications = CommunicationIngestStats(
                received=len(communications), communications_created=0, communications_updated=0,
                duplicates_skipped=len(communications),
            )
        result.replayed = True
        db.commit()
        return result

    # Classify each item before writes and preserve original timestamps in the archive.
    grouped: dict[Admission, tuple[list[ObservationIn], list[CommunicationIn]]] = {}
    for items, index in ((observations, 0), (communications, 1)):
        for item in items:
            event_time = item.observed_at if isinstance(item, ObservationIn) else item.last_seen_at
            if item.first_seen_at is not None and (
                _utc(item.first_seen_at) > _utc(event_time) or item.first_seen_at.tzinfo is None
            ):
                event_time = max(_utc(item.first_seen_at), _utc(event_time)).replace(tzinfo=None)
            admission = admit(profile=sensor.source_profile, authenticated=authenticated_sensor, declared=source,
                              method=input_method, kind=kind, batch_id=batch_id, capture_id=capture_id,
                              input_format=item.source, observed_at=event_time, received_at=received_at)
            grouped.setdefault(admission, ([], []))[index].append(item)

    receipt_integrity = {
        "declared_source": source, "source_profile": sensor.source_profile, "received_at": received_at.isoformat(),
        "input_method": input_method or ("legacy_client" if authenticated_sensor else "demo_fixture" if source == "demo" else "user_file"),
        "sensor_processed_at": sensor_processed_at.isoformat() if sensor_processed_at else None,
    }
    stats = []
    all_obs = []
    all_comm = []
    latest = {}
    written_sources = set()
    for admission, (obs_items, comm_items) in grouped.items():
        effective, stored = admission.provenance, admission.stored_provenance
        integrity = {**receipt_integrity, "decision": admission.decision, "time_quality": admission.time_quality,
                     "persisted_at": telemetry.utc_now().isoformat()}
        obs, obs_time = _write_observations(db, sensor, obs_items, effective, received_at, capture_id, stored, integrity) if obs_items else (None, None)
        comm, comm_time = _write_communications(db, sensor, comm_items, effective, capture_id, received_at, stored, integrity) if comm_items else (None, None)
        if obs:
            all_obs.append(obs)
        if comm:
            all_comm.append(comm)
        written = (obs.observations_stored if obs else 0) + (comm.communications_created + comm.communications_updated if comm else 0)
        stats.append({"scope": effective, "decision": admission.decision, "time_quality": admission.time_quality,
                      "received": len(obs_items) + len(comm_items), "stored": written})
        if written:
            written_sources.add(effective)
        for at in (obs_time, comm_time):
            if at is not None:
                latest[effective] = max(latest.get(effective, at), at)

    def totals(rows, keys):
        return {key: sum(getattr(row, key) for row in rows) for key in keys}

    obs = ObservationIngestStats(
        discovery_run_id=next((row.discovery_run_id for row in all_obs if row.discovery_run_id), None),
        **totals(all_obs, ("received", "observations_stored", "duplicates_skipped", "assets_created", "assets_updated")),
    ) if all_obs else None
    comm = CommunicationIngestStats(
        **totals(all_comm, ("received", "communications_created", "communications_updated", "duplicates_skipped")),
    ) if all_comm else None
    receipt_integrity["groups"] = stats
    if written_sources:
        accepted_source = next(iter(written_sources)) if len(written_sources) == 1 else "unknown"
        record_ingestion(db, sensor, latest, accepted_source, integrity=receipt_integrity,
                         authenticated_sensor=authenticated_sensor)
        evaluate_organization_risks(db, organization_id, site_id=site_id, commit=False)
    result = BatchIngestStats(observations=obs, communications=comm)
    db.add(IngestReceipt(sensor_id=sensor_id, organization_id=organization_id, kind=kind, batch_id=key,
                         body_hash=body_hash, result=result.model_dump(mode="json"), source_integrity=receipt_integrity))
    db.commit()
    return result


def ingest_observations(db: Session, sensor: Sensor, items: list[ObservationIn], **kwargs) -> ObservationIngestStats:
    result = ingest_bundle(db, sensor, items, [], kind="observations", **kwargs)
    assert result.observations is not None
    return result.observations


def ingest_communications(db: Session, sensor: Sensor, items: list[CommunicationIn], **kwargs) -> CommunicationIngestStats:
    result = ingest_bundle(db, sensor, [], items, kind="communications", **kwargs)
    assert result.communications is not None
    return result.communications
