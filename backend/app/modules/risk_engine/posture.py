"""Authoritative organization/site posture and counterfactual scoring policy."""

import uuid
from collections import Counter
from datetime import datetime
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Asset, RiskFinding, Sensor
from app.modules.assets.metrics import inventory_count_columns
from app.modules.ingestion.provenance import OPEN_FINDING_STATUSES, finding_source, operational_inventory
from app.modules.sensors import telemetry
from app.modules.vulnerabilities.integrity import current_finding_evidence

Grade = Literal["A", "B", "C", "D", "F"]
EvidenceStatus = Literal["ready", "insufficient_data", "stale"]
GRADE_THRESHOLDS: tuple[tuple[int, Grade], ...] = ((90, "A"), (75, "B"), (60, "C"), (40, "D"), (0, "F"))
GRADE_LABELS = {
    "A": "Güçlü OT Güvenlik Duruşu", "B": "İyi Duruş · Sınırlı Açık Bulgular",
    "C": "Orta Risk · İnceleme Gerekiyor", "D": "Yüksek Risk · Acil Müdahale Önerilir",
    "F": "Kritik Risk · Üretim Ağı Maruziyeti",
}
WEIGHTS = {"critical": 18, "high": 9, "medium": 4, "low": 1}
SIMULATED_RULES = {
    "baseline": "UNEXPECTED_COMMUNICATION",
    "cve": "KNOWN_VULNERABILITY",
    "remote": "UNAPPROVED_REMOTE_PATH",
}


class PostureProjection(BaseModel):
    health_score: int
    grade: Grade


class RiskPostureOut(BaseModel):
    health_score: int | None = None
    grade: Grade | None = None
    status_label: str | None = None
    evidence_status: EvidenceStatus
    evidence_reason: Literal["fresh_sensor_observation", "no_assets", "no_sensor_observations", "stale_sensor_observations"]
    last_observation_at: datetime | None
    last_sensor_observation_at: datetime | None
    calculated_at: datetime
    open_critical: int
    open_high: int
    open_medium: int
    open_low: int
    total_open: int
    verified_asset_ratio: float | None
    scope_asset_count: int
    penalty_evidence_count: int
    formula_explanation: str = (
        "clamp(100 - (sum(highest severity weight per communication record or independent finding) "
        "+ int((1 - round(verified/total, 2))*15)), 0, 100), weights critical/high/medium/low = 18/9/4/1"
    )
    penalty_breakdown: dict[str, int]
    projections: dict[str, PostureProjection]
    affected_assets: dict[str, int]


def grade_for_score(score: int) -> Grade:
    return next(grade for threshold, grade in GRADE_THRESHOLDS if score >= threshold)


def _projection(penalty: int) -> PostureProjection:
    score = max(0, min(100, 100 - penalty))
    return PostureProjection(health_score=score, grade=grade_for_score(score))


def _penalty_severities(rows, exclude_rule: str | None = None) -> Counter[str]:
    severity_by_evidence = {}
    for row in rows:
        if row.rule_key == exclude_rule:
            continue
        key = ("communication", row.communication_id) if row.communication_id else ("finding", row.id)
        previous = severity_by_evidence.get(key)
        if previous is None or WEIGHTS[row.severity] > WEIGHTS[previous]:
            severity_by_evidence[key] = row.severity
    return Counter(severity_by_evidence.values())


def calculate_posture(
    db: Session, organization_id: uuid.UUID, site_id: uuid.UUID | None = None, *, now: datetime | None = None,
) -> RiskPostureOut:
    now = now or telemetry.utc_now()
    inventory = select(*inventory_count_columns(Asset)).where(
        Asset.organization_id == organization_id, operational_inventory(),
    )
    findings = (
        select(RiskFinding.id, RiskFinding.asset_id, RiskFinding.severity, RiskFinding.rule_key,
               RiskFinding.evidence["supporting_data"]["communication_id"].astext.label("communication_id"))
        .join(Asset, Asset.id == RiskFinding.asset_id)
        .where(RiskFinding.organization_id == organization_id, Asset.organization_id == organization_id,
               operational_inventory(),
               RiskFinding.status.in_(OPEN_FINDING_STATUSES), current_finding_evidence(), finding_source() == "sensor")
    )
    evidence = select(
        func.max(Sensor.last_observation_at),
        func.max(Sensor.last_operational_observation_at).filter(
            Sensor.status != "revoked", Sensor.last_operational_observation_at <= now,
        ),
    ).where(Sensor.organization_id == organization_id)
    if site_id is not None:
        inventory = inventory.where(Asset.site_id == site_id)
        findings = findings.where(Asset.site_id == site_id)
        evidence = evidence.where(Sensor.site_id == site_id)

    counts = db.execute(inventory).one()
    last_observation, last_sensor_observation = db.execute(evidence).one()
    ratio = round(counts.verified / counts.total, 2) if counts.total else None
    finding_rows = db.execute(findings).all()
    severities = Counter(row.severity for row in finding_rows)
    penalty_severities = _penalty_severities(finding_rows)
    penalties = {f"{severity}_findings_penalty": penalty_severities[severity] * weight for severity, weight in WEIGHTS.items()}
    inventory_penalty = int((1.0 - ratio) * 15) if ratio is not None else 0
    penalties["unverified_inventory_penalty"] = inventory_penalty
    result = RiskPostureOut(
        evidence_status="insufficient_data",
        evidence_reason="no_assets" if not counts.total else "no_sensor_observations",
        last_observation_at=last_observation,
        last_sensor_observation_at=last_sensor_observation,
        calculated_at=now,
        open_critical=severities["critical"], open_high=severities["high"],
        open_medium=severities["medium"], open_low=severities["low"], total_open=severities.total(),
        verified_asset_ratio=ratio, scope_asset_count=counts.total, penalty_breakdown=penalties, projections={},
        penalty_evidence_count=penalty_severities.total(),
        affected_assets={
            key: len({row.asset_id for row in finding_rows if row.rule_key == rule})
            for key, rule in SIMULATED_RULES.items() if key != "baseline"
        },
    )
    if counts.total == 0 or last_sensor_observation is None:
        return result
    if not telemetry.observation_is_fresh(last_sensor_observation, now):
        result.evidence_status = "stale"
        result.evidence_reason = "stale_sensor_observations"
        return result

    penalty = sum(penalties.values())
    calculated = _projection(penalty)
    result.health_score = calculated.health_score
    result.grade = calculated.grade
    result.status_label = GRADE_LABELS[calculated.grade]
    result.evidence_status = "ready"
    result.evidence_reason = "fresh_sensor_observation"
    result.projections = {
        key: _projection(inventory_penalty + sum(WEIGHTS[severity] * count for severity, count in _penalty_severities(finding_rows, rule).items()))
        for key, rule in SIMULATED_RULES.items()
    }
    result.projections["verify"] = _projection(penalty - inventory_penalty)
    return result
