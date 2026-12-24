"""Audit-backed history for persisted risk findings."""

from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import RiskFinding
from app.modules.audit.service import record

LIFECYCLE_PREFIX = "risk.lifecycle."
MANUAL_ACTION = "risk.status_change"


def snapshot(finding: RiskFinding) -> dict:
    evidence = finding.evidence or {}
    scoring = evidence.get("scoring") or {}
    return {
        "status": finding.status,
        "score": finding.score,
        "severity": finding.severity,
        "confidence": finding.confidence,
        "last_seen_at": finding.last_seen_at.isoformat(),
        "model_version": scoring.get("model_version"),
        "score_breakdown": evidence.get("score_breakdown"),
        "evidence_reference": scoring.get("evidence_reference"),
        "supporting_data": evidence.get("supporting_data"),
        "resolution_note": evidence.get("resolution_note"),
    }


def record_event(
    db: Session, finding: RiskFinding, event: str, *, at: datetime, reason: str,
    before: dict | None = None, user_id: UUID | None = None, ip_address: str | None = None,
    decision_evidence: dict | None = None, action: str | None = None,
) -> None:
    after = snapshot(finding)
    entry = record(
        db, action or f"{LIFECYCLE_PREFIX}{event}", organization_id=finding.organization_id,
        user_id=user_id, target_type="risk_finding", target_id=finding.id, ip_address=ip_address,
        metadata={
            "event": event, "reason": reason, "actor": "user" if user_id else "system",
            "rule_key": finding.rule_key, "asset_id": str(finding.asset_id),
            "observation_scope": (finding.evidence or {}).get("observation_scope"),
            "old_status": before["status"] if before else None, "new_status": after["status"],
            "old_score": before["score"] if before else None, "new_score": after["score"],
            "before": before, "after": after,
            "decision_evidence": decision_evidence,
        },
    )
    entry.created_at = at


def set_status(
    db: Session, finding: RiskFinding, status: str, *, at: datetime, event: str, reason: str,
    user_id: UUID | None = None, note: str | None = None, ip_address: str | None = None,
    decision_evidence: dict | None = None,
) -> bool:
    evidence = finding.evidence or {}
    if finding.status == status and (not note or evidence.get("resolution_note") == note):
        return False
    before = snapshot(finding)
    if finding.status != status:
        finding.status = status
        finding.resolved_at = at if status in ("accepted", "resolved", "false_positive") else None
    if note:
        finding.evidence = {**evidence, "resolution_note": note}
    record_event(db, finding, event, at=at, reason=reason, before=before, user_id=user_id,
                 ip_address=ip_address, decision_evidence=decision_evidence,
                 action=MANUAL_ACTION if event == "user_decision" else None)
    return True
