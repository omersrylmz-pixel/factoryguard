"""Reversible historical annotation for the known catalog correction."""

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import RiskFinding, VulnerabilityCatalog
from app.modules.audit.service import record
from app.modules.vulnerabilities.integrity import (
    ADVISORY_URL, INVALIDATION_KEY, LEGACY_CVE_ID, has_wrong_legacy_evidence, is_wrong_legacy_mapping,
)

CORRECTION_ID = "task-07d2a-ssa-472454"


def review_legacy_catalog(
    db: Session, organization_id: UUID, *, apply: bool = False, rollback: bool = False,
) -> dict:
    """Plan by default. Only annotate matching organization findings with retained evidence."""
    db.execute(select(func.set_config("app.current_org_id", str(organization_id), True)))
    catalog = db.scalar(select(VulnerabilityCatalog).where(VulnerabilityCatalog.cve_id == LEGACY_CVE_ID))
    stmt = select(RiskFinding).where(
        RiskFinding.organization_id == organization_id,
        RiskFinding.rule_key == "KNOWN_VULNERABILITY",
        RiskFinding.dedup_key == LEGACY_CVE_ID,
    ).order_by(RiskFinding.id)
    if apply:
        stmt = stmt.with_for_update()
    planned = []
    untouched = []
    for finding in db.scalars(stmt):
        evidence = dict(finding.evidence or {})
        previous = evidence.get(INVALIDATION_KEY)
        owned = isinstance(previous, dict) and previous.get("correction_id") == CORRECTION_ID
        eligible = owned if rollback else previous is None and has_wrong_legacy_evidence(finding)
        if not eligible:
            untouched.append(str(finding.id))
            continue
        planned.append(str(finding.id))
        if not apply:
            continue
        if rollback:
            evidence.pop(INVALIDATION_KEY)
        else:
            evidence[INVALIDATION_KEY] = {
                "correction_id": CORRECTION_ID,
                "advisory_url": ADVISORY_URL,
                "reason": "catalog_product_mismatch",
                "recorded_at": datetime.now(UTC).isoformat(),
            }
        finding.evidence = evidence
        record(
            db, "catalog.integrity.rollback" if rollback else "catalog.integrity.annotate",
            organization_id=organization_id, target_type="risk_finding", target_id=finding.id,
            metadata={"correction_id": CORRECTION_ID, "previous": previous, "current": evidence.get(INVALIDATION_KEY)},
        )
    return {
        "organization_id": str(organization_id),
        "mode": "apply" if apply else "dry-run",
        "operation": "rollback" if rollback else "annotate",
        "catalog_entry": str(catalog.id) if catalog else None,
        "catalog_product_mismatch": bool(catalog and is_wrong_legacy_mapping(catalog.cve_id, catalog.vendor, catalog.product)),
        "catalog_unchanged": True,
        "findings": planned,
        "untouched_findings": untouched,
        "changed": len(planned) if apply else 0,
    }
