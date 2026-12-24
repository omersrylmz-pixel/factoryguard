"""Field-level registry evidence. Network hints cannot confirm or replace inventory values."""
from __future__ import annotations

from datetime import datetime
from uuid import UUID

from app.asset_taxonomy import DEVICE_TYPES, IDENTITY_FIELDS, INTELLIGENCE_FIELDS, hostname_device_type
from app.models.asset import Asset
from app.modules.discovery.classifier import infer_from_evidence, infer_purdue_level


def field_evidence(asset: Asset) -> dict:
    stored = dict(asset.field_evidence or {})
    for field in INTELLIGENCE_FIELDS:
        if asset.evidence_origin == "demo" and field not in stored and getattr(asset, field):
            stored[field] = {"source": "demo", "status": "unverified"}
        elif field not in stored and getattr(asset, field):
            stored[field] = {"source": "legacy", "status": "unverified"}
    if "device_type" not in stored and asset.asset_type not in (None, "unknown_device"):
        stored["device_type"] = {"source": "demo" if asset.evidence_origin == "demo" else "legacy", "status": "unverified"}
    return stored


def apply_field_changes(asset: Asset, updates: dict, now: datetime, *, source: str, actor: UUID, verify=(), unverify=()) -> None:
    evidence = field_evidence(asset)
    moment = now.isoformat()
    for field in INTELLIGENCE_FIELDS:
        if field in updates and updates[field] != getattr(asset, field):
            if updates[field] is not None:
                evidence[field] = {"source": source, "status": "unverified", "recorded_at": moment, "recorded_by": str(actor)}
            else:
                evidence.pop(field, None)
    for field in unverify:
        if field in evidence:
            item = evidence[field]
            evidence[field] = {k: v for k, v in item.items() if k not in ("verified_at", "verified_by")} | {"status": "unverified"}
    for field in verify:
        item = evidence.get(field, {"source": "demo" if asset.evidence_origin == "demo" else "legacy"})
        if item.get("status") != "verified":
            evidence[field] = item | {"status": "verified", "verified_at": moment, "verified_by": str(actor)}
    asset.field_evidence = evidence


def apply_hostname_hint(asset: Asset, hostname: str | None, source: str, observed_at: datetime, event_id: str) -> None:
    candidate = hostname_device_type(hostname)
    if not candidate:
        return
    evidence = asset.field_evidence or {}
    prior = asset.device_type or (asset.asset_type if asset.asset_type != "unknown_device" else None)
    if prior == candidate:
        return
    if prior or asset.is_verified or evidence.get("device_type", {}).get("source") in ("manual", "csv"):
        conflicts = list(asset.classification_conflicts or [])
        key = (prior, candidate, hostname, source)
        if any((item["current"], item["candidate"], item["hostname"], item["source"]) == key for item in conflicts):
            return
        asset.classification_conflicts = (conflicts + [{
            "current": prior, "candidate": candidate, "hostname": hostname, "source": source,
            "observed_at": observed_at.isoformat(), "observation_key": event_id,
        }])[-24:]
        return
    asset.device_type = candidate
    asset.asset_type = DEVICE_TYPES[candidate].legacy_type
    asset.field_evidence = {**evidence, "device_type": {
        "source": source, "status": "inferred", "recorded_at": observed_at.isoformat(),
        "evidence_key": event_id,
    }}


def device_category(asset: Asset) -> str | None:
    kind = DEVICE_TYPES.get(asset.device_type or "")
    return kind.category if kind else None


def intelligence_values(asset: Asset) -> dict:
    return {
        **{field: getattr(asset, field) for field in INTELLIGENCE_FIELDS},
        "device_category": device_category(asset),
        "field_evidence": field_evidence(asset),
    }


def confirmed_fields(asset: Asset) -> set[str]:
    evidence = asset.field_evidence or {}
    return {field for field in IDENTITY_FIELDS if evidence.get(field, {}).get("status") == "verified"}


def classification_hint(asset: Asset, protocols: list[str]):
    # The legacy helper still serves legacy callers, but arbitrary hostnames are never resolved on read.
    confirmed = confirmed_fields(asset)
    return infer_from_evidence(
        current_type=asset.asset_type, type_verified="device_type" in confirmed, vendor=asset.vendor,
        hostname=None, observed_protocols=protocols, base_confidence=0.0, mac_address=asset.mac_address,
        vendor_verified="vendor" in confirmed,
    )


def classification_label(asset: Asset, fallback: str) -> str:
    if not asset.device_type:
        return fallback
    title = DEVICE_TYPES[asset.device_type].tr
    state = (asset.field_evidence or {}).get("device_type", {}).get("status")
    if state == "verified":
        return f"{title} (Doğrulandı)"
    if state == "inferred":
        return f"Muhtemel {title} (Doğrulanmadı)"
    return f"{title} (Doğrulanmadı)"


def asset_purdue_level(asset: Asset, protocols: list[str]) -> str:
    # A legacy API projection of an extended type is not evidence of its installed level.
    if asset.device_type and asset.device_type != asset.asset_type:
        return "Belirsiz · Sınıflandırılmadı"
    return infer_purdue_level(asset_type=asset.asset_type, observed_protocols=protocols, ip_address=asset.ip_address)
