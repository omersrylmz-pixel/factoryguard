"""Açıklanabilir ve kural tabanlı risk değerlendirme motoru (Bölüm 4.5 & Bölüm 8).

Kurallar:
1. NEW_ASSET (FG-RULE-001): İlk defa görülen ve henüz doğrulanmamış cihaz.
2. UNKNOWN_OT_ASSET (FG-RULE-002): Doğrulanmış endüstriyel protokol trafiği olan ancak türü/üreticisi doğrulanmamış cihaz.
3. UNEXPECTED_COMMUNICATION (FG-RULE-003): Endüstriyel porta doğrulanmamış bir cihazdan, farklı bir ağ bölgesinden gelen onaylanmamış iletişim veya Modbus yazma komutu.
4. UNAPPROVED_REMOTE_PATH (FG-RULE-004): Genel (global/public) IP ile veya uzaktan yönetim portları (SSH/Telnet/RDP/VNC) üzerinden iletişim.
5. KNOWN_VULNERABILITY (FG-RULE-005): Üretici + model + firmware sürümü kanıtıyla kesin eşleşen bilinen güvenlik açığı.
6. ASSET_NOT_SEEN (FG-RULE-006): Tesis ağındaki güncel trafiğe kıyasla tanımlı süre (7 gün) boyunca gözlemlenmeyen cihaz.

Temel ilkeler:
- Hiçbir bulgu "doğrulanmış saldırı" olarak sunulmaz; gözlem (`observation`), olası güvenlik endişesi
  (`potential_concern`) ve doğrulanmış sürüm zafiyet eşleşmesi (`verified_vulnerability_match`) açıkça ayrılır.
- Yalnızca port ipucu (`port_hint`) olan trafik, protokol kanıtı olarak kabul edilmez.
- Tetiklenme koşulu ortadan kalkan `open`/`investigating` bulgular otomatik olarak `resolved` durumuna geçer;
  ancak analistin `accepted` veya `false_positive` olarak işaretlediği kararlar korunur.
"""
from __future__ import annotations

import ipaddress
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import (
    Asset,
    AssetCommunication,
    AssetObservation,
    AssetVulnerability,
    RiskFinding,
    Sensor,
    VulnerabilityCatalog,
)
from app.modules.discovery.classifier import INDUSTRIAL_PROTOCOLS
from app.modules.ingestion.provenance import finding_scope, observation_scope as scope_for_observation, operational_baseline
from app.modules.ingestion.provenance import OPEN_FINDING_STATUSES, flow_samples, protocol_observation
from app.modules.risk_engine.lifecycle import record_event, set_status, snapshot
from app.modules.risk_engine.scoring import SCORING_MODEL_VERSION, RiskScoreResult, calculate_risk_score
from app.modules.sensors import telemetry
from app.modules.vulnerabilities.version_match import matches_firmware_version
from app.modules.assets.intelligence import confirmed_fields, field_evidence
from app.modules.vulnerabilities.integrity import (
    DEMO_ID_PREFIX, IDENTITY_MATCH_FIELDS, VERIFIED_FIELDS, current_finding_evidence, is_wrong_legacy_mapping,
)

OT_CRITICAL_PORTS = {
    502: "Modbus TCP",
    102: "Siemens S7 / MMS",
    44818: "EtherNet/IP",
    4840: "OPC UA",
    20000: "DNP3",
    2404: "IEC 60870-5-104",
    9600: "Omron FINS",
    5007: "Mitsubishi MELSEC",
    48898: "Beckhoff ADS",
    11740: "CODESYS V3",
}
REMOTE_ADMIN_PORTS = {22: "SSH", 23: "Telnet", 3389: "RDP", 5900: "VNC"}
CLEARTEXT_ADMIN_PORTS = {21: "FTP", 23: "Telnet", 69: "TFTP", 80: "HTTP"}
CLEARTEXT_ADMIN_PROTOS = {"ftp", "telnet", "tftp", "http"}
MODBUS_WRITE_FUNCTIONS = {
    "WRITE_SINGLE_COIL",
    "WRITE_SINGLE_REGISTER",
    "WRITE_MULTIPLE_COILS",
    "WRITE_MULTIPLE_REGISTERS",
    "READ_WRITE_MULTIPLE_REGISTERS",
    "MASK_WRITE_REGISTER",
    "WRITE_FILE_RECORD",
}
STALE_ASSET_DAYS = 7

RULE_CATALOG: dict[str, dict[str, str]] = {
    "NEW_ASSET": {
        "rule_id": "FG-RULE-001",
        "rule_key": "NEW_ASSET",
        "name": "Envanter Onayı Bekleyen Cihaz",
        "finding_category": "observation",
        "triggering_condition": "asset.is_verified == False",
        "description": "Envanter kaydının onayı tamamlanmamış cihaz.",
        "mitre_tactic_id": "TA0102",
        "mitre_tactic_name": "Discovery",
        "mitre_technique_id": "T0846",
        "mitre_technique_name": "Remote System Discovery",
    },
    "UNKNOWN_OT_ASSET": {
        "rule_id": "FG-RULE-002",
        "rule_key": "UNKNOWN_OT_ASSET",
        "name": "Türü veya Üreticisi Doğrulanmamış Endüstriyel Cihaz",
        "finding_category": "potential_concern",
        "triggering_condition": "observed_ot_protocols != [] AND (not verified(device_type) OR not verified(vendor))",
        "description": "Uygulama katmanında doğrulanmış endüstriyel protokol konuşan fakat kimliği eksik cihaz.",
        "mitre_tactic_id": "TA0100",
        "mitre_tactic_name": "Collection",
        "mitre_technique_id": "T0861",
        "mitre_technique_name": "Point & Tag Identification",
    },
    "UNEXPECTED_COMMUNICATION": {
        "rule_id": "FG-RULE-003",
        "rule_key": "UNEXPECTED_COMMUNICATION",
        "name": "İncelenecek OT İletişimi veya Yazma İşlevi Gözlemi",
        "finding_category": "potential_concern",
        "triggering_condition": "(not baseline_approved AND ot_flow AND (inventory_pending OR cross_zone)) OR modbus_write_observation",
        "description": "Akış koşulu kalıcı baseline durumuna bakar. Varlığa bağlı Modbus işlev kaydının yetki ve işlem sonucu bilinmez.",
        "mitre_tactic_id": "TA0109",
        "mitre_tactic_name": "Lateral Movement",
        "mitre_technique_id": "T0869",
        "mitre_technique_name": "Standard Application Layer Protocol",
    },
    "UNAPPROVED_REMOTE_PATH": {
        "rule_id": "FG-RULE-004",
        "rule_key": "UNAPPROVED_REMOTE_PATH",
        "name": "Genel IP veya Uzak Yönetim Portu Göstergesi",
        "finding_category": "potential_concern",
        "triggering_condition": "target_port IN {22, 23, 3389, 5900} OR peer_ip.is_global_unicast",
        "description": "Genel IP içeren veya uzaktan yönetimle ilişkilendirilen portu kullanan pasif akış gözlemi.",
        "mitre_tactic_id": "TA0108",
        "mitre_tactic_name": "Initial Access",
        "mitre_technique_id": "T0886",
        "mitre_technique_name": "Remote Services",
    },
    "KNOWN_VULNERABILITY": {
        "rule_id": "FG-RULE-005",
        "rule_key": "KNOWN_VULNERABILITY",
        "name": "Alanları Teyit Edilmiş Ürün ve Sürüm İçin Katalog Eşleşmesi",
        "finding_category": "verified_vulnerability_match",
        "triggering_condition": "verified(vendor, model, firmware_version) AND matching_catalog_product_and_firmware",
        "description": "Cihazın üretici, model ve firmware sürümü güvenlik açığı kataloğundaki CVE tam sürüm veya aralık ifadesiyle eşleşti.",
        "mitre_tactic_id": "TA0104",
        "mitre_tactic_name": "Execution",
        "mitre_technique_id": "T0866",
        "mitre_technique_name": "Exploitation of Remote Services",
    },
    "ASSET_NOT_SEEN": {
        "rule_id": "FG-RULE-006",
        "rule_key": "ASSET_NOT_SEEN",
        "name": "Belirli Süredir Ağda Gözlemlenmeyen Cihaz",
        "finding_category": "observation",
        "triggering_condition": f"prior_same_sensor_observation AND sensor_connected AND sensor_observation_fresh AND gap >= {STALE_ASSET_DAYS} days",
        "description": "Cihazı daha önce gözlemleyen erişilebilir sensörün güncel pasif kayıtlarında gözlem aralığı. Cihazın çalışma durumu bilinmez.",
        "mitre_tactic_id": "TA0107",
        "mitre_tactic_name": "Impact",
        "mitre_technique_id": "T0826",
        "mitre_technique_name": "Loss of Availability",
    },
    "PURDUE_VIOLATION": {
        "rule_id": "FG-RULE-007",
        "rule_key": "PURDUE_VIOLATION",
        "name": "Purdue Yerleşimi Açısından İncelenecek İletişim",
        "finding_category": "potential_concern",
        "triggering_condition": "not baseline_approved AND (legacy_source_type_hint OR public_source_ip) AND legacy_target_type_is_plc",
        "description": "Uç tipleri ve adres sınıfı inceleme ipucudur. Ağ yolu, Purdue katmanı ve politika kararı doğrulanmaz.",
        "mitre_tactic_id": "TA0109",
        "mitre_tactic_name": "Lateral Movement",
        "mitre_technique_id": "T0886",
        "mitre_technique_name": "Remote Services (Cross-Layer Conduit Bypass)",
    },
    "CLEARTEXT_OT_ADMIN": {
        "rule_id": "FG-RULE-008",
        "rule_key": "CLEARTEXT_OT_ADMIN",
        "name": "OT İletişiminde Düz Metin Protokolü veya Port İpucu",
        "finding_category": "potential_concern",
        "triggering_condition": "not is_baseline_approved AND (target_port IN {21, 23, 69, 80} OR protocol IN {'ftp', 'telnet', 'tftp', 'http'}) AND dst_is_ot",
        "description": "Yönetimle ilişkilendirilen protokol veya port gözlemi. Yönetim işlemi ve içerik bilinmez.",
        "mitre_tactic_id": "TA0100",
        "mitre_tactic_name": "Collection",
        "mitre_technique_id": "T0830",
        "mitre_technique_name": "Adversary-in-the-Middle (Cleartext Credential/Config Exposure)",
    },
    "DANGEROUS_OT_COMMAND": {
        "rule_id": "FG-RULE-009",
        "rule_key": "DANGEROUS_OT_COMMAND",
        "name": "İncelenecek OT Kontrol İşlevi Gözlemi",
        "finding_category": "potential_concern",
        "triggering_condition": "non_modbus_ot_write_observations != []",
        "description": "Pasif L7 ayrıştırıcısının kaydettiği işlev etiketi. İşlemin sonucu ve yetkisi bilinmez.",
        "mitre_tactic_id": "TA0106",
        "mitre_tactic_name": "Impair Process Control",
        "mitre_technique_id": "T0855",
        "mitre_technique_name": "Unauthorized Command Message",
    },
}


def _utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def _is_global_unicast_ip(ip_str: str | None) -> bool:
    """Yalnızca gerçek genel (public) unicast IP adresleri için True döner.
    RFC1918 özel ağlar, multicast, broadcast, link-local ve loopback için False döner."""
    if not ip_str:
        return False
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    if (
        addr.is_private
        or addr.is_multicast
        or addr.is_unspecified
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_reserved
    ):
        return False
    if addr.version == 4 and (str(addr) == "255.255.255.255" or str(addr).endswith(".255")):
        return False
    return addr.is_global


def _has_inventory_gap(asset: Asset) -> bool:
    return (not asset.is_verified) or (not asset.vendor) or (asset.zone_id is None)


def _enrich_evidence(
    rule_key: str,
    evaluated_at: datetime,
    evidence: dict[str, Any],
    triggering_condition: str | None = None,
) -> dict[str, Any]:
    meta = RULE_CATALOG.get(rule_key, {})
    return {
        "rule_id": meta.get("rule_id", rule_key),
        "rule_name": meta.get("name", rule_key),
        "finding_category": meta.get("finding_category", "potential_concern"),
        "triggering_condition": triggering_condition or meta.get("triggering_condition", ""),
        "mitre_tactic_id": meta.get("mitre_tactic_id"),
        "mitre_tactic_name": meta.get("mitre_tactic_name"),
        "mitre_technique_id": meta.get("mitre_technique_id"),
        "mitre_technique_name": meta.get("mitre_technique_name"),
        "evaluated_at": evaluated_at.isoformat(),
        **evidence,
    }


def _assessment(asset: Asset, score: RiskScoreResult, evidence: dict, scope: str, observed_at: datetime) -> dict:
    data = evidence.get("supporting_data") or {}
    missing = [name for name, value in (("vendor", asset.vendor), ("zone", asset.zone_id)) if not value]
    if "communication_id" in data:
        if data.get("target_port") is None:
            missing.append("target_port")
        if data.get("protocol_confidence") != "observed":
            missing.append("observed_protocol")
        if data.get("policy_evaluation") == "not_evaluated":
            missing.append("policy_evaluation")
    if score.inputs["scoring_criticality"] is None:
        missing.append("criticality")
    if scope == "unknown":
        missing.append("observation_source")
    if data.get("device_type_confirmed") is False:
        missing.append("device_type_confirmation")
    if data.get("vendor_confirmed") is False:
        missing.append("vendor_confirmation")
    reference = {name: data[name] for name in (
        "communication_id", "catalog_entry_id", "cve_id", "sensor_id", "sensor_ids", "observation_ids",
    ) if name in data}
    return {
        "model_version": SCORING_MODEL_VERSION,
        "inputs": {"asset_criticality": asset.criticality, **score.inputs},
        "missing_fields": missing,
        "evidence_reference": {"asset_id": str(asset.id), "scope": scope, "observed_at": observed_at.isoformat(), **reference},
    }


def _scoped_inventory_key(findings, asset_id: uuid.UUID, rule: str, scope: str, legacy_key: str) -> str:
    """Retain known same-source IDs from 07D.2B without adopting another source's decisions."""
    scoped_key = f"{scope}:{legacy_key}"
    candidate = findings.get((asset_id, rule, legacy_key))
    if (asset_id, rule, scoped_key) not in findings and candidate and (candidate.evidence or {}).get("observation_scope") == scope:
        return legacy_key
    return scoped_key


def _recorded_time(value: Any) -> datetime | None:
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return None
        if parsed.tzinfo is not None:
            return _utc(parsed)
    return None


def _resolution_proof(finding: RiskFinding, asset: Asset, approved_flows: set[str], last_seen: dict) -> tuple[str, dict] | None:
    evidence = finding.evidence or {}
    scope = evidence.get("observation_scope")
    if not scope or (scope == "sensor" and finding_scope(evidence) != "sensor") or (asset.evidence_origin == "demo") != (scope == "demo"):
        return None
    data = evidence.get("supporting_data") or {}
    rule = finding.rule_key
    if rule == "NEW_ASSET" and asset.is_verified:
        return "inventory_approved", {"asset_id": str(asset.id), "inventory_approved": True}
    if rule == "UNKNOWN_OT_ASSET" and {"device_type", "vendor"} <= confirmed_fields(asset):
        fields = field_evidence(asset)
        return "identity_fields_confirmed", {field: fields[field] for field in ("device_type", "vendor")}
    if rule == "KNOWN_VULNERABILITY" and evidence.get("vulnerability_verification") == VERIFIED_FIELDS:
        confirmed = confirmed_fields(asset)
        current_identity = (asset.vendor, asset.model, asset.firmware_version)
        assessed_identity = tuple(data.get(key) for key in ("matched_vendor", "matched_model", "matched_firmware"))
        if all(assessed_identity) and (current_identity != assessed_identity or not set(IDENTITY_MATCH_FIELDS) <= confirmed):
            return "catalog_identity_evidence_changed", {"catalog_entry_id": data.get("catalog_entry_id"),
                   "inventory_approved": asset.is_verified, "field_evidence": field_evidence(asset)}
    communication_id = data.get("communication_id")
    if rule in ("UNEXPECTED_COMMUNICATION", "PURDUE_VIOLATION", "CLEARTEXT_OT_ADMIN") and isinstance(communication_id, str) and communication_id in approved_flows:
        return "explicit_baseline_approval", {"communication_id": communication_id, "baseline_approved": True}
    if rule == "ASSET_NOT_SEEN" and scope == "sensor":
        seen = last_seen.get((asset.id, scope))
        last_assessed = _recorded_time(data.get("last_seen_at"))
        reference = _recorded_time(data.get("sensor_last_observation_at"))
        if seen and last_assessed and reference and seen > last_assessed and seen > reference - timedelta(days=STALE_ASSET_DAYS):
            return "asset_seen_by_operational_sensor", {"asset_id": str(asset.id), "observed_at": seen.isoformat()}
    return None


def _upsert_finding(
    db: Session,
    findings_by_key: dict[tuple[uuid.UUID, str, str], RiskFinding],
    *,
    organization_id: uuid.UUID,
    asset: Asset,
    rule_key: str,
    dedup_key: str,
    title: str,
    description: str,
    result: RiskScoreResult,
    confidence: float,
    evidence: dict[str, Any],
    recommendation: str,
    observed_at: datetime,
    evaluated_at: datetime,
    observation_scope: str,
    triggering_condition: str | None = None,
) -> tuple[bool, bool]:
    """Persist material changes for one scope and keep no-op replays silent."""
    obs_utc = _utc(observed_at)
    evidence = {**evidence, "observation_scope": observation_scope,
                "scoring": _assessment(asset, result, evidence, observation_scope, obs_utc)}
    if observation_scope == "sensor":
        evidence["source_admission"] = "profile_v1"
        # Previous decisions retain their original, unconfirmed evidence and record identity.
        dedup_key = "profile_v1:" + dedup_key
    full_evidence = _enrich_evidence(rule_key, evaluated_at, evidence, triggering_condition)
    key = (asset.id, rule_key, dedup_key)
    existing = findings_by_key.get(key)
    if existing is None:
        finding = RiskFinding(
            id=uuid.uuid4(),
            organization_id=organization_id,
            asset_id=asset.id,
            rule_key=rule_key,
            dedup_key=dedup_key,
            title=title,
            description=description,
            severity=result.severity,
            score=result.score,
            confidence=confidence,
            evidence=full_evidence,
            recommendation=recommendation,
            status="open",
            first_seen_at=obs_utc,
            last_seen_at=obs_utc,
        )
        db.add(finding)
        findings_by_key[key] = finding
        record_event(db, finding, "created", at=evaluated_at, reason="rule_matched")
        return True, False

    previous_evidence = existing.evidence or {}
    if previous_evidence.get("observation_scope") != observation_scope:
        return False, False
    note = previous_evidence.get("resolution_note")
    if note is not None:
        full_evidence["resolution_note"] = note
    newer = obs_utc > _utc(existing.last_seen_at)
    reopen_reason = None
    if existing.status == "resolved" and existing.resolved_at is not None:
        if rule_key != "KNOWN_VULNERABILITY" and newer and obs_utc > _utc(existing.resolved_at):
            reopen_reason = "newer_observation_after_resolution"
        elif rule_key == "KNOWN_VULNERABILITY":
            identity = evidence["supporting_data"]["field_evidence"]
            if any((verified_at := _recorded_time(entry.get("verified_at"))) and
                   _utc(existing.resolved_at) < verified_at <= evaluated_at for entry in identity.values()):
                reopen_reason = "new_identity_confirmation_after_resolution"
    material = any(value != previous_evidence.get(name) for name, value in full_evidence.items() if name != "evaluated_at")
    if not (reopen_reason or material or newer or result.score != existing.score or result.severity != existing.severity
            or confidence != existing.confidence or title != existing.title or description != existing.description
            or recommendation != existing.recommendation):
        return False, False
    before = snapshot(existing)
    existing.last_seen_at = max(obs_utc, _utc(existing.last_seen_at))
    existing.title = title
    existing.description = description
    existing.recommendation = recommendation
    existing.score = result.score
    existing.severity = result.severity
    existing.confidence = confidence
    existing.evidence = full_evidence
    if reopen_reason:
        existing.status = "open"
        existing.resolved_at = None
    record_event(db, existing, "reopened" if reopen_reason else "evaluated", at=evaluated_at,
                 reason=reopen_reason or "material_assessment_changed", before=before)
    return False, True


def evaluate_organization_risks(
    db: Session,
    organization_id: uuid.UUID,
    site_id: uuid.UUID | None = None,
    *,
    commit: bool = True,
) -> dict[str, int]:
    """Organizasyondaki veya belirli bir fabrikadaki varlıkları ve iletişimleri değerlendirir."""
    stmt = select(Asset).where(Asset.organization_id == organization_id, Asset.is_active.is_(True))
    if site_id is not None:
        stmt = stmt.where(Asset.site_id == site_id)
    assets = list(db.scalars(stmt).all())
    assets_by_id = {a.id: a for a in assets}

    now = telemetry.utc_now()
    created_count = 0
    updated_count = 0
    active_keys: set[tuple[uuid.UUID, str, str]] = set()

    # Varlık bazlı doğrulanmış protokolleri, Modbus ve diğer OT yazma/kontrol kanıtlarını topla
    obs_rows = db.scalars(
        select(AssetObservation).where(AssetObservation.organization_id == organization_id,
                                      AssetObservation.asset_id.in_(assets_by_id))
        .order_by(AssetObservation.observed_at.desc(), AssetObservation.id)
    ).all()
    protocols_by_asset: dict[tuple[uuid.UUID, str], set[str]] = {}
    logs_by_asset: dict[tuple[uuid.UUID, str], set[str]] = {}
    write_funcs_by_asset: dict[tuple[uuid.UUID, str], set[str]] = {}
    write_sources_by_asset: dict[tuple[uuid.UUID, str], set[str]] = {}
    ot_write_cmds_by_asset: dict[tuple[uuid.UUID, str], set[str]] = {}
    ot_write_srcs_by_asset: dict[tuple[uuid.UUID, str], set[str]] = {}
    last_seen: dict[tuple[uuid.UUID, str], datetime] = {}
    last_ot_protocol: dict[tuple[uuid.UUID, str], datetime] = {}
    last_modbus: dict[tuple[uuid.UUID, str], datetime] = {}
    last_ot_command: dict[tuple[uuid.UUID, str], datetime] = {}
    prior_sensors: dict[uuid.UUID, set[uuid.UUID]] = {}
    sources_by_asset: dict[uuid.UUID, set[str]] = {}
    observation_refs: dict[tuple[uuid.UUID, str, str], list[str]] = {}
    for o in obs_rows:
        source = scope_for_observation(o, now)
        if source == "demo" and assets_by_id[o.asset_id].evidence_origin != "demo":
            continue
        at = _utc(o.observed_at)
        if at > now or (source == "unknown" and (o.source_integrity or {}).get("decision") in
                        ("profile_mismatch", "future_event", "event_timezone_missing")):
            continue
        key = (o.asset_id, source)
        sources_by_asset.setdefault(o.asset_id, set()).add(source)
        last_seen[key] = max(last_seen.get(key, at), at)
        if source == "sensor":
            prior_sensors.setdefault(o.asset_id, set()).add(o.sensor_id)
        observed_ot = False
        for p in o.evidence.get("observed_protocols") or []:
            if isinstance(p, str) and p and not p.endswith("?"):
                protocols_by_asset.setdefault(key, set()).add(p.lower())
                if p.lower() in INDUSTRIAL_PROTOCOLS:
                    observed_ot = True
                    last_ot_protocol[key] = max(last_ot_protocol.get(key, at), at)
        for lg in o.evidence.get("source_logs") or []:
            if isinstance(lg, str):
                logs_by_asset.setdefault(key, set()).add(lg)
        for fn in o.evidence.get("modbus_functions") or []:
            if isinstance(fn, str) and fn.upper() in MODBUS_WRITE_FUNCTIONS:
                write_funcs_by_asset.setdefault(key, set()).add(fn.upper())
                last_modbus[key] = max(last_modbus.get(key, at), at)
        for src_ip in o.evidence.get("modbus_write_sources") or []:
            if isinstance(src_ip, str):
                write_sources_by_asset.setdefault(key, set()).add(src_ip)
        for cmd in o.evidence.get("ot_write_commands") or []:
            if isinstance(cmd, str) and cmd:
                ot_write_cmds_by_asset.setdefault(key, set()).add(cmd)
                if not cmd.startswith("modbus."):
                    last_ot_command[key] = max(last_ot_command.get(key, at), at)
        for src_ip in o.evidence.get("ot_write_sources") or []:
            if isinstance(src_ip, str) and src_ip:
                ot_write_srcs_by_asset.setdefault(key, set()).add(src_ip)
        for signal, present in (
            ("protocol", observed_ot),
            ("modbus", any(isinstance(item, str) and item.upper() in MODBUS_WRITE_FUNCTIONS for item in o.evidence.get("modbus_functions") or [])),
            ("control", any(isinstance(item, str) and item and not item.startswith("modbus.") for item in o.evidence.get("ot_write_commands") or [])),
        ):
            if present:
                refs = observation_refs.setdefault((*key, signal), [])
                if len(refs) < 8:
                    refs.append(str(o.id))

    # İletişim kayıtlarını topla (yalnızca protocol_confidence == 'observed' olanlar cihaz protokol kanıtıdır)
    comm_stmt = select(AssetCommunication).where(AssetCommunication.organization_id == organization_id)
    if site_id is not None:
        comm_stmt = comm_stmt.where(AssetCommunication.site_id == site_id)
    demo_ids = {asset.id for asset in assets if asset.evidence_origin == "demo"}
    comms = list(db.scalars(comm_stmt))
    samples = flow_samples(db, organization_id, comms, now=now)
    scoped_comms = []
    for comm in comms:
        endpoints = (comm.source_asset_id, comm.target_asset_id)
        for scope, sample in samples[comm.id].items():
            if scope == "demo" and not all(endpoint in demo_ids for endpoint in endpoints):
                continue
            if scope == "sensor" and (sample.last_seen_at > now or any(endpoint not in assets_by_id or endpoint in demo_ids for endpoint in endpoints)):
                continue
            scoped_comms.append((comm, sample))
            for endpoint in endpoints:
                key = (endpoint, scope)
                sources_by_asset.setdefault(endpoint, set()).add(scope)
                last_seen[key] = max(last_seen.get(key, sample.last_seen_at), sample.last_seen_at)
                if sample.protocol_confidence == "observed" and sample.protocol != "unknown" and not sample.protocol.endswith("?"):
                    protocols_by_asset.setdefault(key, set()).add(sample.protocol.lower())
                    at = sample.protocol_last_observed_at
                    if at is not None and sample.protocol.lower() in INDUSTRIAL_PROTOCOLS:
                        last_ot_protocol[key] = max(last_ot_protocol.get(key, at), at)

    overdue = {asset_id for asset_id in prior_sensors
               if now - last_seen[(asset_id, "sensor")] >= timedelta(days=STALE_ASSET_DAYS)}
    live_sensors = {}
    if overdue:
        ids = {sensor for asset_id in overdue for sensor in prior_sensors[asset_id]}
        live_sensors = {
            sensor.id: sensor for sensor in db.scalars(select(Sensor).where(
                Sensor.organization_id == organization_id, Sensor.id.in_(ids),
            )) if telemetry.compute_connectivity(sensor, now)[1] and sensor.last_operational_observation_at is not None
            and telemetry.observation_is_fresh(sensor.last_operational_observation_at, now)
        }

    catalog = [
        entry for entry in db.scalars(select(VulnerabilityCatalog))
        if not is_wrong_legacy_mapping(entry.cve_id, entry.vendor, entry.product)
    ]

    finding_asset_ids = set(assets_by_id)
    for comm in comms:
        finding_asset_ids.update((comm.source_asset_id, comm.target_asset_id))
    findings_by_key = {
        (finding.asset_id, finding.rule_key, finding.dedup_key): finding
        for finding in db.scalars(select(RiskFinding).where(
            RiskFinding.organization_id == organization_id, RiskFinding.asset_id.in_(finding_asset_ids),
        ).order_by(RiskFinding.id).with_for_update())
    }

    assets_with_scoped_inventory_findings = {
        finding.asset_id for finding in findings_by_key.values()
        if finding.rule_key in ("NEW_ASSET", "KNOWN_VULNERABILITY")
        and (finding.evidence or {}).get("observation_scope") in ("sensor", "historical")
    }
    asset_scopes = []
    for asset in assets:
        recorded_scopes = sources_by_asset.get(asset.id)
        scopes = recorded_scopes or {"demo" if asset.evidence_origin == "demo" else "unknown"}
        primary = "demo" if asset.evidence_origin == "demo" else next(scope for scope in ("sensor", "historical", "unknown", "demo") if scope in scopes)
        # Retention or missing capture data must not recreate the same inventory concern as unknown.
        inventory_assessable = primary != "unknown" or bool(recorded_scopes) or asset.id not in assets_with_scoped_inventory_findings
        asset_scopes.extend((asset, scope, scope == primary and inventory_assessable) for scope in sorted(scopes | {primary}))
    for asset, scope, is_primary in asset_scopes:
        key = (asset.id, scope)
        seen_at = last_seen.get(key) or asset.last_seen_at or now
        inv_gap = _has_inventory_gap(asset)
        asset_protos = protocols_by_asset.get(key, set())
        ot_protos = sorted(asset_protos & INDUSTRIAL_PROTOCOLS)

        # --- KURAL 1: NEW_ASSET ---
        if is_primary and not asset.is_verified:
            score_res = calculate_risk_score(
                asset_criticality=asset.criticality,
                network_exposure_ratio=0.2,
                has_unexpected_behavior=False,
                has_inventory_gap=True,
            )
            dedup = _scoped_inventory_key(findings_by_key, asset.id, "NEW_ASSET", scope, "unverified_asset")
            active_keys.add((asset.id, "NEW_ASSET", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=asset,
                rule_key="NEW_ASSET",
                dedup_key=dedup,
                title=f"Envanter onayı bekleyen cihaz ({asset.ip_address or asset.name or 'Bilinmeyen'})",
                description="Cihazın envanter kaydı için açık kullanıcı onayı bulunmuyor.",
                result=score_res,
                confidence=round(max(asset.confidence, 0.8), 2),
                evidence={
                    "what_observed": "İncelenen cihazın envanter onayı bekliyor.",
                    "why_important": "Envanter sahipliği ve bağımsız kimlik alanları ayrıca incelenebilir.",
                    "supporting_data": {
                        "ip_address": asset.ip_address,
                        "mac_address": asset.mac_address,
                        "hostname": asset.hostname,
                        "source_logs": sorted(logs_by_asset.get(key, set())),
                        "first_seen_at": asset.first_seen_at.isoformat(),
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    "Cihazın fiziksel ve ağ bağlantısını kontrol edin; bilinen bir üretim ekipmanıysa Cihaz Detay "
                    "ekranından türünü, üreticisini ve bölgesini girip 'Doğrulandı' olarak işaretleyin."
                ),
                observed_at=seen_at,
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 2: UNKNOWN_OT_ASSET ---
        confirmed = confirmed_fields(asset)
        is_unidentified_ot = bool(ot_protos) and not {"device_type", "vendor"} <= confirmed
        if is_unidentified_ot:
            score_res = calculate_risk_score(
                asset_criticality=asset.criticality if asset.criticality != "medium" else "high",
                network_exposure_ratio=0.4,
                has_unexpected_behavior=False,
                has_inventory_gap=True,
            )
            dedup = f"{scope}:unknown_ot_device"
            active_keys.add((asset.id, "UNKNOWN_OT_ASSET", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=asset,
                rule_key="UNKNOWN_OT_ASSET",
                dedup_key=dedup,
                title=f"Türü/üreticisi doğrulanmamış endüstriyel cihaz ({', '.join(p.upper() for p in ot_protos)})",
                description=(
                    f"Cihaza ait trafikte endüstriyel protokol ({', '.join(ot_protos)}) gözlemlendi ancak "
                    "cihaz türü veya üretici alanı henüz teyit edilmedi."
                ),
                result=score_res,
                confidence=0.85,
                evidence={
                    "what_observed": f"{asset.ip_address} adresli cihazda {', '.join(ot_protos)} protokolü gözlendi. Tür veya üretici alanının teyidi eksik.",
                    "why_important": "Endüstriyel haberleşme yapan cihazların model ve firmware bilgisi bilinmeden güvenlik açığı ve etki analizi yapılamaz.",
                    "supporting_data": {
                        "ip_address": asset.ip_address,
                        "mac_address": asset.mac_address,
                        "observed_protocols": ot_protos,
                        "observation_ids": observation_refs.get((*key, "protocol"), []),
                        "current_asset_type": asset.asset_type,
                        "vendor": asset.vendor,
                        "device_type_confirmed": "device_type" in confirmed,
                        "vendor_confirmed": "vendor" in confirmed,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    "Otomasyon ekibiyle birlikte bu IP adresine sahip PLC/HMI/SCADA cihazını tespit edin; "
                    "üretici, model ve firmware bilgilerini envantere işleyip doğrulayın."
                ),
                observed_at=last_ot_protocol[key],
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 3B (Faz 2): Endüstriyel Yazma / Kontrol Komutu Tespiti (MODBUS WRITE) ---
        write_funcs = sorted(write_funcs_by_asset.get(key, set()))
        write_sources = sorted(write_sources_by_asset.get(key, set()))
        if write_funcs and not asset.is_verified:
            score_res = calculate_risk_score(
                asset_criticality="critical",
                network_exposure_ratio=0.6,
                has_unexpected_behavior=True,
                has_inventory_gap=inv_gap,
            )
            dedup = f"{scope}:ot_write_command_detected"
            active_keys.add((asset.id, "UNEXPECTED_COMMUNICATION", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=asset,
                rule_key="UNEXPECTED_COMMUNICATION",
                dedup_key=dedup,
                title=f"Modbus yazma işlevi gözlemi ({', '.join(write_funcs)})",
                description=(
                    f"{asset.ip_address} ile ilişkili pasif kayıtta Modbus yazma işlevi etiketleri bulundu. "
                    "Yetkilendirme, baseline akışı ve işlem sonucu bu kayıttan belirlenemez."
                ),
                result=score_res,
                confidence=0.95,
                evidence={
                    "what_observed": f"Pasif ayrıştırıcı işlev etiketleri {', '.join(write_funcs)}.",
                    "why_important": "Modbus yazma fonksiyonları PLC bobin (coil) ve register değerlerini doğrudan değiştirerek üretimi durdurabilir veya fiziksel hasara yol açabilir.",
                    "supporting_data": {
                        "ip_address": asset.ip_address,
                        "mac_address": asset.mac_address,
                        "modbus_write_functions": write_funcs,
                        "observation_ids": observation_refs.get((*key, "modbus"), []),
                        "initiating_client_ips": write_sources,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    "Bu yazma komutlarını gönderen mühendislik istasyonu veya HMI'ın yetkili olup olmadığını "
                    "derhal doğrulayın; yetkisizse anahtarlayıcı (switch) ACL veya endüstriyel güvenlik duvarı ile "
                    "salt-okunur (read-only) kısıtlama uygulayın."
                ),
                observed_at=last_modbus[key],
                evaluated_at=now,
                observation_scope=scope,
                triggering_condition="modbus_write_functions != [] AND not asset.is_verified",
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 9: DANGEROUS_OT_COMMAND (S7/CIP/DNP3/IEC104/ADS yazma, durdurma ve blok indirme komutları) ---
        non_modbus_dangerous = sorted(
            c for c in ot_write_cmds_by_asset.get(key, set()) if not c.startswith("modbus.")
        )
        dangerous_srcs = sorted(ot_write_srcs_by_asset.get(key, set()))
        if non_modbus_dangerous:
            score_res = calculate_risk_score(
                asset_criticality="critical",
                network_exposure_ratio=0.65 if not asset.is_verified else 0.45,
                has_unexpected_behavior=True,
                has_inventory_gap=inv_gap,
            )
            dedup = f"{scope}:dangerous_l7_ot_command"
            active_keys.add((asset.id, "DANGEROUS_OT_COMMAND", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=asset,
                rule_key="DANGEROUS_OT_COMMAND",
                dedup_key=dedup,
                title=f"OT kontrol işlevi gözlemi ({', '.join(non_modbus_dangerous)})",
                description=(
                    f"{asset.ip_address or asset.name} ile ilişkili pasif L7 kaydında kontrol işlevi etiketleri bulundu. "
                    "İşlemin başarılı olup olmadığı ve yetkisi bilinmiyor."
                ),
                result=score_res,
                confidence=0.95,
                evidence={
                    "what_observed": f"Pasif ayrıştırıcı işlev etiketleri {', '.join(non_modbus_dangerous)}.",
                    "why_important": "PLC STOP, program bloğu indirme veya doğrudan etiket/anahtarlama yazma komutları üretimi anında durdurabilir veya güvenlik mantığını değiştirebilir.",
                    "supporting_data": {
                        "ip_address": asset.ip_address,
                        "ot_write_commands": non_modbus_dangerous,
                        "observation_ids": observation_refs.get((*key, "control"), []),
                        "initiating_client_ips": dangerous_srcs,
                        "asset_verified": asset.is_verified,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    "Komutu gönderen istemci IP adresinin yetkili mühendislik istasyonu olup olmadığını ve bakım "
                    "penceresi kaydını ayrı kanıtlarla kontrol edin."
                ),
                observed_at=last_ot_command[key],
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 5: KNOWN_VULNERABILITY (tam sürüm VEYA semantik sürüm aralığı eşleşmesiyle) ---
        if is_primary and asset.vendor and asset.model and asset.firmware_version and set(IDENTITY_MATCH_FIELDS) <= confirmed:
            v_norm = asset.vendor.strip().lower()
            m_norm = asset.model.strip().lower()
            identity_evidence = field_evidence(asset)
            for vuln in catalog:
                synthetic = vuln.cve_id.startswith(DEMO_ID_PREFIX)
                if (
                    vuln.vendor.strip().lower() == v_norm
                    and vuln.product.strip().lower() == m_norm
                    and matches_firmware_version(asset.firmware_version, vuln.version_exact)
                    and synthetic == (asset.evidence_origin == "demo")
                ):
                    av = db.scalar(
                        select(AssetVulnerability).where(
                            AssetVulnerability.asset_id == asset.id,
                            AssetVulnerability.vulnerability_id == vuln.id,
                        )
                    )
                    if av is None:
                        av = AssetVulnerability(
                            asset_id=asset.id,
                            vulnerability_id=vuln.id,
                            match_status="verified_match",
                        )
                        db.add(av)
                        db.flush()
                    if av.match_status == "dismissed":
                        continue

                    score_res = calculate_risk_score(
                        asset_criticality=asset.criticality,
                        network_exposure_ratio=0.5,
                        verified_vuln_cvss=vuln.cvss,
                        has_unexpected_behavior=False,
                        has_inventory_gap=inv_gap,
                    )
                    # Keep legacy records and their original evidence available as history.
                    dedup = _scoped_inventory_key(findings_by_key, asset.id, "KNOWN_VULNERABILITY", scope, f"verified:{vuln.cve_id}")
                    active_keys.add((asset.id, "KNOWN_VULNERABILITY", dedup))
                    created, changed = _upsert_finding(
                        db, findings_by_key,
                        organization_id=organization_id,
                        asset=asset,
                        rule_key="KNOWN_VULNERABILITY",
                        dedup_key=dedup,
                        title=(f"Sentetik katalog eşleşmesi: {vuln.cve_id}" if synthetic
                               else f"Güvenlik açığı katalog eşleşmesi: {vuln.cve_id} ({asset.vendor} {asset.model})"),
                        description=vuln.description,
                        result=score_res,
                        confidence=0.75,
                        evidence={
                            "vulnerability_verification": VERIFIED_FIELDS,
                            "what_observed": f"Teyitli ürün ve sürüm bilgileri ({asset.vendor} {asset.model} {asset.firmware_version}) yerel {vuln.cve_id} katalog koşuluyla eşleşti.",
                            "why_important": ("Bu kayıt eğitim amaçlı sentetik katalog örneğidir." if synthetic
                                              else f"Yerel katalog, {vuln.cve_id} için CVSS {vuln.cvss} bildiriyor."),
                            "supporting_data": {
                                "cve_id": vuln.cve_id,
                                "cpe": vuln.cpe,
                                "cvss": vuln.cvss,
                                "matched_vendor": asset.vendor,
                                "matched_model": asset.model,
                                "matched_firmware": asset.firmware_version,
                                "inventory_approved": asset.is_verified,
                                "asset_origin": asset.evidence_origin,
                                "catalog_origin": "synthetic" if synthetic else "local_catalog",
                                "catalog_entry_id": str(vuln.id),
                                "field_evidence": {field: identity_evidence[field] for field in IDENTITY_MATCH_FIELDS},
                            },
                            "score_breakdown": score_res.breakdown,
                        },
                        recommendation=vuln.recommendation
                        or (
                            "Eğitim senaryosunun katalog ve alan kanıtını inceleyin." if synthetic
                            else f"Üretici duyurusunda {vuln.cve_id} için ürün ve sürüm kapsamını kontrol edin."
                        ),
                        observed_at=seen_at,
                        evaluated_at=now,
                        observation_scope=scope,
                    )
                    created_count += int(created)
                    updated_count += int(changed)

        # --- KURAL 6: ASSET_NOT_SEEN (Belirli süredir gözlemlenmeyen cihaz) ---
        coverage_sensor = max((live_sensors[sensor_id] for sensor_id in prior_sensors.get(asset.id, ())
                               if sensor_id in live_sensors and live_sensors[sensor_id].site_id == asset.site_id),
                              key=lambda sensor: (sensor.last_operational_observation_at, sensor.id), default=None) if scope == "sensor" and asset.id in overdue else None
        if coverage_sensor:
            ref_time = coverage_sensor.last_operational_observation_at
            silent_delta = ref_time - seen_at
            if silent_delta >= timedelta(days=STALE_ASSET_DAYS):
                days_unseen = int(silent_delta.total_seconds() // 86400)
                score_res = calculate_risk_score(
                    asset_criticality=asset.criticality,
                    network_exposure_ratio=0.1,
                    has_unexpected_behavior=True,
                    has_inventory_gap=inv_gap,
                )
                dedup = "sensor:stale_asset"
                active_keys.add((asset.id, "ASSET_NOT_SEEN", dedup))
                created, changed = _upsert_finding(
                    db, findings_by_key,
                    organization_id=organization_id,
                    asset=asset,
                    rule_key="ASSET_NOT_SEEN",
                    dedup_key=dedup,
                    title=f"Pasif sensör gözlemleri arasında {days_unseen} günlük aralık ({asset.ip_address or asset.name or 'Bilinmeyen'})",
                    description=(
                        f"Cihazın son sensör gözlemi {seen_at:%Y-%m-%d %H:%M UTC}. Daha önce cihazı gören erişilebilir "
                        f"sensörün son pasif gözlemi {days_unseen} gün daha yeni. Cihaz durumu ve kesintisiz kapsama bilinmiyor."
                    ),
                    result=score_res,
                    confidence=0.9,
                    evidence={
                        "what_observed": f"Kayıtlı cihaz gözlemi ile sensörün son pasif gözlemi arasında {days_unseen} gün var.",
                        "why_important": "Cihaz durumu ve sensörün yakalama kapsamı ayrıca kontrol edilebilir.",
                        "supporting_data": {
                            "ip_address": asset.ip_address,
                            "mac_address": asset.mac_address,
                            "last_seen_at": seen_at.isoformat(),
                            "sensor_last_observation_at": ref_time.isoformat(),
                            "sensor_last_contact_at": coverage_sensor.last_contact_at.isoformat(),
                            "sensor_id": str(coverage_sensor.id),
                            "days_unseen": days_unseen,
                            "threshold_days": STALE_ASSET_DAYS,
                        },
                        "score_breakdown": score_res.breakdown,
                    },
                    recommendation=(
                        "Cihazın sahada çalışır durumda olup olmadığını ve SPAN/port mirror kapsamını kontrol edin; "
                        "kalıcı olarak kaldırıldıysa envanterde pasif olarak işaretleyin."
                    ),
                    observed_at=ref_time,
                    evaluated_at=now,
                    observation_scope=scope,
                )
                created_count += int(created)
                updated_count += int(changed)

    # --- İLETİŞİM TABANLI KURALLAR (KURAL 3 & KURAL 4) ---
    for comm, sample in scoped_comms:
        src = assets_by_id.get(comm.source_asset_id) or db.get(Asset, comm.source_asset_id)
        dst = assets_by_id.get(comm.target_asset_id) or db.get(Asset, comm.target_asset_id)
        if not src or not dst:
            continue

        port = comm.target_port
        scope = sample.provenance
        proto = sample.protocol.lower()
        proto_clean = proto.rstrip("?")
        observed_protocol = sample.protocol_confidence == "observed" and proto != "unknown" and not proto.endswith("?")
        protocol_note = protocol_observation(sample.protocol, sample.protocol_confidence, port)
        flow_dedup = f"{scope}:flow:{comm.id}"
        baseline = operational_baseline(comm, scope)
        flow_evidence = {
            "communication_id": str(comm.id), "source_asset_id": str(src.id), "target_asset_id": str(dst.id),
            "source_ip": src.ip_address, "target_ip": dst.ip_address, "target_port": port,
            "protocol": sample.protocol, "protocol_confidence": sample.protocol_confidence,
            "connection_count": sample.connection_count, "first_seen_at": sample.first_seen_at.isoformat(),
            "last_seen_at": sample.last_seen_at.isoformat(), "sensor_ids": [str(sensor_id) for sensor_id in sample.sensor_ids],
            "protocol_last_observed_at": sample.protocol_last_observed_at.isoformat() if observed_protocol and sample.protocol_last_observed_at else None,
            "is_baseline_approved": baseline, "policy_evaluation": "not_evaluated",
        }

        # --- KURAL 3: UNEXPECTED_COMMUNICATION ---
        # Baseline olarak onaylanmış akışlar beklenmeyen iletişim bulgusu üretmez
        is_ot_comm = (port in OT_CRITICAL_PORTS) or (
            proto_clean in INDUSTRIAL_PROTOCOLS and observed_protocol
        )
        cross_zone = bool(src.zone_id and dst.zone_id and src.zone_id != dst.zone_id)
        unverified_initiator = not src.is_verified
        if (not baseline) and is_ot_comm and (unverified_initiator or cross_zone):
            reason_str = (
                "farklı ağ bölgeleri arasında"
                if cross_zone
                else "envanter onayı bekleyen kaynaktan"
            )
            score_res = calculate_risk_score(
                asset_criticality=dst.criticality,
                network_exposure_ratio=0.5 if cross_zone else 0.4,
                has_unexpected_behavior=True,
                has_inventory_gap=_has_inventory_gap(dst) or _has_inventory_gap(src),
            )
            dedup = flow_dedup
            active_keys.add((dst.id, "UNEXPECTED_COMMUNICATION", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=dst,
                rule_key="UNEXPECTED_COMMUNICATION",
                dedup_key=dedup,
                title=f"Baseline onayı bulunmayan OT iletişim kaydı: {src.ip_address} → {dst.ip_address}",
                description=(
                    f"{src.ip_address} → {dst.ip_address} için {reason_str} {sample.connection_count} pasif bağlantı kaydı. "
                    f"{protocol_note}. Kalıcı baseline onayı bulunmaması politika ihlali kararı değildir."
                ),
                result=score_res,
                confidence=0.85 if observed_protocol else 0.65,
                evidence={
                    "what_observed": f"{src.ip_address} → {dst.ip_address}. {protocol_note}.",
                    "why_important": "Akışın işletme amacı ve varsa yürürlükteki politika ayrıca incelenebilir.",
                    "supporting_data": {
                        **flow_evidence,
                        "source_verified": src.is_verified,
                        "cross_zone": cross_zone,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    f"{src.ip_address} cihazının {dst.ip_address} ile endüstriyel haberleşme yapmasının "
                    "operasyonel olarak gerekli olup olmadığını inceleyin. Akışın baseline onayı ayrı bir karardır."
                ),
                observed_at=sample.last_seen_at,
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 4: UNAPPROVED_REMOTE_PATH ---
        # Genel (global unicast) IP ile haberleşme VEYA uzaktan yönetim portları (SSH/Telnet/RDP/VNC)
        external_peer = _is_global_unicast_ip(src.ip_address) or _is_global_unicast_ip(dst.ip_address)
        is_remote_admin_port = port in REMOTE_ADMIN_PORTS
        if external_peer or is_remote_admin_port:
            target_asset = dst if not _is_global_unicast_ip(dst.ip_address) else src
            path_desc = (
                f"Genel IP içeren pasif akış ({src.ip_address} → {dst.ip_address})"
                if external_peer
                else f"Uzaktan yönetimle ilişkilendirilen port {port} ({src.ip_address} → {dst.ip_address})"
            )
            score_res = calculate_risk_score(
                asset_criticality=target_asset.criticality,
                network_exposure_ratio=1.0 if external_peer else 0.75,
                has_unexpected_behavior=True,
                has_inventory_gap=_has_inventory_gap(target_asset),
            )
            dedup = flow_dedup
            active_keys.add((target_asset.id, "UNAPPROVED_REMOTE_PATH", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=target_asset,
                rule_key="UNAPPROVED_REMOTE_PATH",
                dedup_key=dedup,
                title=f"Genel IP veya uzak yönetim portu göstergesi: {src.ip_address} → {dst.ip_address}",
                description=(
                    f"{path_desc}. {protocol_note}. Erişim amacı, yetkilendirme ve ağ yolu bu kayıttan belirlenemez."
                ),
                result=score_res,
                confidence=0.9,
                evidence={
                    "what_observed": path_desc,
                    "why_important": "Kaydın beklenen bir bakım kanalıyla ilişkisi ayrıca incelenebilir.",
                    "supporting_data": {
                        **flow_evidence,
                        "external_ip_involved": external_peer,
                        "remote_admin_service": REMOTE_ADMIN_PORTS.get(port) if port else None,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    "Bu bağlantının yetkili bir bakım/uzaktan erişim kanalından (ör. endüstriyel DMZ / jump host) "
                    "ilişkili olup olmadığını ve varsa uygulanan politikayı kontrol edin."
                ),
                observed_at=sample.last_seen_at,
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 7: PURDUE_VIOLATION (L3/IT veya Dış Ağ -> doğrudan L1 PLC erişimi) ---
        src_is_l3_or_ext = src.asset_type in ("server", "computer", "network_device") or _is_global_unicast_ip(
            src.ip_address
        )
        dst_is_l1_plc = dst.asset_type == "plc"
        if (not baseline) and src_is_l3_or_ext and dst_is_l1_plc:
            score_res = calculate_risk_score(
                asset_criticality="critical",
                network_exposure_ratio=0.75,
                has_unexpected_behavior=True,
                has_inventory_gap=_has_inventory_gap(dst),
            )
            dedup = flow_dedup
            active_keys.add((dst.id, "PURDUE_VIOLATION", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=dst,
                rule_key="PURDUE_VIOLATION",
                dedup_key=dedup,
                title=f"Purdue yerleşimi açısından incelenecek iletişim: {src.ip_address} → {dst.ip_address}",
                description=(
                    "Uçların kayıtlı türleri veya kaynak adres sınıfı segment incelemesi için ipucu veriyor. "
                    "İzlenen ağ yolu, gerçek Purdue katmanları ve politika kararı bilinmiyor."
                ),
                result=score_res,
                confidence=0.9,
                evidence={
                    "what_observed": f"{src.ip_address} → {dst.ip_address}. {protocol_note}.",
                    "why_important": "Gözlenen iletişim, kayıtlı segment tasarımı ve izin verilen yollarla ayrıca karşılaştırılabilir.",
                    "supporting_data": {
                        **flow_evidence,
                        "source_type": src.asset_type,
                        "target_type": dst.asset_type,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    "Ağ yolu ve bölge atamalarını kayıtlı segment tasarımı ve geçerli politikayla karşılaştırın."
                ),
                observed_at=sample.last_seen_at,
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

        # --- KURAL 8: CLEARTEXT_OT_ADMIN (Telnet / FTP / TFTP / HTTP şifresiz yönetim) ---
        is_cleartext_admin = (port in CLEARTEXT_ADMIN_PORTS) or (observed_protocol and proto_clean in CLEARTEXT_ADMIN_PROTOS)
        dst_is_ot_role = dst.asset_type in (
            "plc",
            "hmi",
            "scada_server",
            "industrial_pc",
            "engineering_workstation",
            "network_device",
        ) or bool(protocols_by_asset.get((dst.id, scope), set()) & INDUSTRIAL_PROTOCOLS)
        if (not baseline) and is_cleartext_admin and dst_is_ot_role:
            svc_label = CLEARTEXT_ADMIN_PORTS.get(port or -1, proto_clean.upper())
            score_res = calculate_risk_score(
                asset_criticality=dst.criticality,
                network_exposure_ratio=0.55,
                has_unexpected_behavior=True,
                has_inventory_gap=_has_inventory_gap(dst),
            )
            dedup = flow_dedup
            active_keys.add((dst.id, "CLEARTEXT_OT_ADMIN", dedup))
            created, changed = _upsert_finding(
                db, findings_by_key,
                organization_id=organization_id,
                asset=dst,
                rule_key="CLEARTEXT_OT_ADMIN",
                dedup_key=dedup,
                title=f"OT iletişiminde düz metin protokolü veya port ipucu: {src.ip_address} → {dst.ip_address}",
                description=(
                    f"{protocol_note}. Gözlemden oturumun yönetim amacı, kimlik bilgisi veya içerik çıkarılamaz."
                ),
                result=score_res,
                confidence=0.9,
                evidence={
                    "what_observed": f"{src.ip_address} → {dst.ip_address}. {protocol_note}.",
                    "why_important": "Servisin gerçek kullanımı ve iletişim koruması ayrıca kontrol edilebilir.",
                    "supporting_data": {
                        **flow_evidence,
                        "cleartext_service": svc_label,
                    },
                    "score_breakdown": score_res.breakdown,
                },
                recommendation=(
                    f"{svc_label} ipucunun gerçek hizmeti yansıtıp yansıtmadığını ve varsa güvenli erişim politikasını kontrol edin."
                ),
                observed_at=sample.last_seen_at,
                evaluated_at=now,
                observation_scope=scope,
            )
            created_count += int(created)
            updated_count += int(changed)

    approved_flows = {str(comm.id) for comm in comms if comm.is_baseline_approved}
    operational_approvals = {str(comm.id) for comm in comms if operational_baseline(comm, "sensor")}
    for key, finding in findings_by_key.items():
        asset = assets_by_id.get(finding.asset_id)
        active_key = (key[0], key[1], key[2].removeprefix("profile_v1:"))
        if asset is None or finding.status not in OPEN_FINDING_STATUSES or key in active_keys or active_key in active_keys:
            continue
        approved = operational_approvals if finding_scope(finding.evidence) == "sensor" else approved_flows
        resolution = _resolution_proof(finding, asset, approved, last_seen)
        if resolution:
            reason, reference = resolution
            updated_count += int(set_status(db, finding, "resolved", at=now, event="auto_resolved", reason=reason,
                                            decision_evidence=reference))

    if commit:
        db.commit()
    total_open = (
        db.scalar(
            select(func.count()).where(
                RiskFinding.organization_id == organization_id,
                RiskFinding.status == "open",
                current_finding_evidence(),
            )
        )
        or 0
    )
    return {
        "created": created_count,
        "updated": updated_count,
        "total_open": total_open,
    }
