"""Risk merkezi API uç noktaları (`/api/v1/risks`).

Desteklenen uç noktalar:
- `GET /api/v1/risks`: Severity, status, asset_id, rule_key, site_id ve tarih filtreleriyle listeleme.
- `GET /api/v1/risks/{id}`: Bulguların açıklanabilir detayları (ne gözlendi, neden önemli, kanıt, puan kırılımı, güven seviyesi, önerilen aksiyon).
- `PATCH /api/v1/risks/{id}`: Durum güncelleme (`open`, `investigating`, `accepted`, `resolved`, `false_positive`) + `audit_logs` kaydı (Test standardı #9).
- `POST /api/v1/risks/evaluate`: Kural motorunu manuel olarak yeniden çalıştırma.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import String, case, cast, func, or_, select
from sqlalchemy.orm import aliased
from sqlalchemy.orm import Session

from app.core.deps import DbSession, Tenant, TenantContext, client_ip, require_role
from app.models import Asset, AuditLog, RiskFinding
from app.modules.risk_engine.presentation import DATA, searchable_title, short_title
from app.modules.risk_engine.posture import RiskPostureOut, calculate_posture
from app.models.risk import RISK_STATUSES
from app.modules.audit.service import record
from app.modules.risk_engine.lifecycle import LIFECYCLE_PREFIX, MANUAL_ACTION, set_status
from app.modules.risk_engine.scoring import DEFAULT_WEIGHTS, SCORING_MODEL_VERSION
from app.modules.risk_engine.service import RULE_CATALOG, evaluate_organization_risks
from app.modules.ingestion.provenance import EvidenceScope, OPEN_FINDING_STATUSES, finding_scope, finding_source, operational_inventory
from app.modules.vulnerabilities.integrity import current_finding_evidence, evidence_status
from app.modules.sensors import telemetry

router = APIRouter(prefix="/risks", tags=["risks"])

AnalystTenant = Annotated[TenantContext, Depends(require_role("analyst"))]


class RiskFindingOut(BaseModel):
    evidence_status: str = "current"
    observation_scope: str = "unknown"
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    asset_id: uuid.UUID
    asset_ip: str | None = None
    asset_name: str | None = None
    site_id: uuid.UUID | None = None
    rule_key: str
    title: str
    short_title: dict[str, str] | None = None
    source_asset_name: str | None = None
    target_asset_name: str | None = None
    description: str
    severity: str
    score: int
    confidence: float
    score_explanation: dict[str, Any] | None = None
    evidence: dict[str, Any]
    recommendation: str
    status: str
    first_seen_at: datetime
    last_seen_at: datetime
    resolved_at: datetime | None


class RiskPage(BaseModel):
    items: list[RiskFindingOut]
    total: int


class RiskHistoryEvent(BaseModel):
    id: uuid.UUID
    occurred_at: datetime
    action: str
    user_id: uuid.UUID | None
    metadata: dict[str, Any]


class RiskHistoryPage(BaseModel):
    items: list[RiskHistoryEvent]
    total: int


class RiskStatusUpdate(BaseModel):
    status: str
    resolution_note: str | None = None

    @field_validator("status")
    @classmethod
    def _validate_status(cls, v: str) -> str:
        val = v.strip().lower().replace(" ", "_")
        if val not in RISK_STATUSES:
            raise ValueError(f"Durum şunlardan biri olmalı: {', '.join(RISK_STATUSES)}")
        return val


class RiskEvaluateOut(BaseModel):
    created: int
    updated: int
    total_open: int


class RiskBulkStatusUpdate(BaseModel):
    finding_ids: list[uuid.UUID] | None = None
    filter_status: str = "open"
    new_status: str | None = None
    status: str | None = None
    resolution_note: str | None = None

    def effective_status(self) -> str:
        raw = self.new_status or self.status or ""
        val = raw.strip().lower().replace(" ", "_")
        if val not in RISK_STATUSES:
            raise ValueError(f"Durum şunlardan biri olmalı: {', '.join(RISK_STATUSES)}")
        return val


class RiskBulkStatusOut(BaseModel):
    updated_count: int
    new_status: str


class RiskRuleDefinitionOut(BaseModel):
    rule_id: str
    rule_key: str
    name: str
    finding_category: str
    triggering_condition: str
    description: str
    mitre_tactic_id: str | None = None
    mitre_tactic_name: str | None = None
    mitre_technique_id: str | None = None
    mitre_technique_name: str | None = None
    description: str


class RiskRulesCatalogOut(BaseModel):
    scoring_model_version: str = SCORING_MODEL_VERSION
    scoring_method: str = "heuristic"
    scoring_weights: dict[str, int]
    rules: list[RiskRuleDefinitionOut]


def _to_risk_out(finding: RiskFinding, asset: Asset | None, endpoint_names: dict[str, str | None] | None = None) -> RiskFindingOut:
    evidence = finding.evidence or {}
    scoring = evidence.get("scoring")
    data = evidence.get("supporting_data")
    data = data if isinstance(data, dict) else {}
    endpoint_names = endpoint_names or {}
    return RiskFindingOut(
        evidence_status=evidence_status(finding),
        observation_scope=finding_scope(evidence),
        id=finding.id,
        organization_id=finding.organization_id,
        asset_id=finding.asset_id,
        asset_ip=asset.ip_address if asset else None,
        asset_name=(asset.name or asset.hostname) if asset else None,
        site_id=asset.site_id if asset else None,
        rule_key=finding.rule_key,
        title=finding.title,
        short_title=short_title(finding),
        source_asset_name=endpoint_names.get(str(data.get("source_asset_id"))),
        target_asset_name=endpoint_names.get(str(data.get("target_asset_id"))),
        description=finding.description,
        severity=finding.severity,
        score=finding.score,
        confidence=finding.confidence,
        score_explanation={**scoring, "evaluated_at": evidence.get("evaluated_at"),
                           "contributions": evidence.get("score_breakdown")} if isinstance(scoring, dict) else None,
        evidence=finding.evidence,
        recommendation=finding.recommendation,
        status=finding.status,
        first_seen_at=finding.first_seen_at,
        last_seen_at=finding.last_seen_at,
        resolved_at=finding.resolved_at,
    )


def _get_finding_or_404(db: Session, ctx: TenantContext, finding_id: uuid.UUID, *, lock: bool = False) -> RiskFinding:
    stmt = select(RiskFinding).where(
        RiskFinding.id == finding_id,
        RiskFinding.organization_id == ctx.organization_id,
    )
    finding = db.scalar(stmt.with_for_update() if lock else stmt)
    if finding is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Risk bulgusu bulunamadı")
    return finding


def _decision_reason(old: str, new: str) -> str:
    if old == new:
        return "user_note_updated"
    if new == "resolved":
        return "manual_resolution"
    if new == "open":
        return "manual_reopening"
    if new == "investigating":
        return "review_started"
    return "manual_disposition"


def _filter_scope(stmt, organization_id, scope, status_key=None):
    stmt = stmt.where(RiskFinding.organization_id == organization_id)
    if status_key:
        stmt = stmt.where(RiskFinding.status.in_(OPEN_FINDING_STATUSES) if status_key == "active" else RiskFinding.status == status_key)
        if status_key in (*OPEN_FINDING_STATUSES, "active"):
            stmt = stmt.where(current_finding_evidence())
    if scope != "all":
        stmt = stmt.where(finding_source() == scope)
    if scope == "sensor":
        stmt = stmt.where(operational_inventory())
    return stmt


def _asset_labels(db, org_id, values):
    ids = set()
    for value in values:
        if isinstance(value, uuid.UUID):
            ids.add(value)
        elif isinstance(value, str):
            try:
                ids.add(uuid.UUID(value))
            except ValueError:
                continue
    if not ids:
        return {}
    rows = db.execute(select(Asset.id, Asset.name, Asset.hostname, Asset.ip_address).where(
        Asset.organization_id == org_id, Asset.id.in_(ids)
    ))
    return {str(row.id): (row.name or row.hostname, row.ip_address) for row in rows}


@router.get("", response_model=RiskPage)
def list_risks(
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
    asset_id: uuid.UUID | None = None,
    severity: str | None = None,
    status: str | None = None,
    rule_key: str | None = None,
    since: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
    scope: EvidenceScope = "all",
    before: datetime | None = None,
    q: Annotated[str | None, Query(max_length=255)] = None,
    device: Annotated[str | None, Query(max_length=128)] = None,
    protocol: Annotated[str | None, Query(max_length=128)] = None,
    sort: Literal["score", "severity", "title", "status", "last"] = "score",
    direction: Literal["asc", "desc"] = "desc",
    language: Literal["tr", "en"] = "tr",
):
    status_key = status.strip().lower().replace(" ", "_") if status else None
    stmt = _filter_scope(select(RiskFinding, Asset).join(Asset, Asset.id == RiskFinding.asset_id),
                         ctx.organization_id, scope, status_key)
    if site_id is not None:
        stmt = stmt.where(Asset.site_id == site_id)
    if asset_id is not None:
        stmt = stmt.where(RiskFinding.asset_id == asset_id)
    if severity:
        stmt = stmt.where(RiskFinding.severity == severity.strip().lower())
    if rule_key:
        stmt = stmt.where(RiskFinding.rule_key == rule_key.strip().upper())
    if since is not None:
        stmt = stmt.where(RiskFinding.last_seen_at >= since)
    if before is not None:
        stmt = stmt.where(RiskFinding.last_seen_at < before)
    if protocol:
        stmt = stmt.where(func.lower(DATA["protocol"].astext) == protocol.lower())
    device_columns = (cast(RiskFinding.asset_id, String), Asset.ip_address, DATA["source_asset_id"].astext,
                      DATA["target_asset_id"].astext, DATA["source_ip"].astext, DATA["target_ip"].astext)
    if device:
        stmt = stmt.where(or_(*(field == device for field in device_columns)))
    if q and (term := q.strip()):
        endpoint = aliased(Asset)
        endpoint_matches = select(endpoint.id).where(
            endpoint.organization_id == ctx.organization_id,
            cast(endpoint.id, String).in_((DATA["source_asset_id"].astext, DATA["target_asset_id"].astext)),
            or_(endpoint.name.icontains(term, autoescape=True), endpoint.hostname.icontains(term, autoescape=True)),
        ).exists()
        rule_ids = [rule["rule_key"] for rule in RULE_CATALOG.values() if term.lower() in rule["rule_id"].lower()]
        fields = (RiskFinding.title, RiskFinding.rule_key, RiskFinding.evidence["rule_id"].astext, Asset.name, Asset.hostname,
                  DATA["source_name"].astext, DATA["target_name"].astext, DATA["protocol"].astext, DATA["cve_id"].astext,
                  searchable_title("tr"), searchable_title("en"), *device_columns)
        stmt = stmt.where(or_(endpoint_matches, RiskFinding.rule_key.in_(rule_ids),
                              *(field.icontains(term, autoescape=True) for field in fields)))
    sort_column = {
        "score": RiskFinding.score,
        "severity": case({"critical": 4, "high": 3, "medium": 2, "low": 1}, value=RiskFinding.severity, else_=0),
        "title": func.lower(searchable_title(language)),
        "status": RiskFinding.status,
        "last": RiskFinding.last_seen_at,
    }[sort]
    total = db.scalar(select(func.count()).select_from(stmt.with_only_columns(RiskFinding.id).subquery())) or 0
    rows = db.execute(stmt.order_by(sort_column.asc() if direction == "asc" else sort_column.desc(),
                                   RiskFinding.last_seen_at.desc(), RiskFinding.id).limit(limit).offset(offset)).all()
    endpoint_ids = []
    for finding, _ in rows:
        data = (finding.evidence or {}).get("supporting_data")
        if isinstance(data, dict):
            endpoint_ids.extend((data.get("source_asset_id"), data.get("target_asset_id")))
    names = {key: label for key, (label, _) in _asset_labels(db, ctx.organization_id, endpoint_ids).items()}
    return RiskPage(items=[_to_risk_out(f, a, names) for f, a in rows], total=total)


@router.get("/filters")
def risk_filters(db: DbSession, ctx: Tenant, scope: EvidenceScope = "all",
                 status: str | None = None):
    status_key = status.strip().lower().replace(" ", "_") if status else None
    def base(*columns):
        return _filter_scope(select(*columns).select_from(RiskFinding).join(Asset, Asset.id == RiskFinding.asset_id),
                             ctx.organization_id, scope, status_key)
    protocol = func.lower(DATA["protocol"].astext)
    protocols = db.scalars(base(protocol).where(protocol != "").distinct().order_by(protocol)).all()
    source = func.coalesce(func.nullif(DATA["source_asset_id"].astext, ""), DATA["source_ip"].astext)
    target = func.coalesce(func.nullif(DATA["target_asset_id"].astext, ""), DATA["target_ip"].astext)
    devices = db.execute(base(cast(RiskFinding.asset_id, String), Asset.ip_address).union(
        base(source, DATA["source_ip"].astext).where(source != ""),
        base(target, DATA["target_ip"].astext).where(target != ""),
    )).all()
    labels = _asset_labels(db, ctx.organization_id, (key for key, _ in devices))
    found = {}
    for key, recorded_ip in devices:
        name, ip = labels.get(key, (None, None))
        ip = ip or recorded_ip
        if key and (name or ip):
            found[key] = {"value": key, "name": name, "ip": ip}
    return {"protocols": protocols, "devices": sorted(found.values(), key=lambda item: item["value"])}


@router.get("/rules", response_model=RiskRulesCatalogOut)
def list_risk_rules(_ctx: Tenant) -> RiskRulesCatalogOut:
    """Açıklanabilir risk motorunun aktif kurallarını ve 100 puanlık ağırlık modelini döndürür."""
    return RiskRulesCatalogOut(
        scoring_weights={
            "production_criticality_max": DEFAULT_WEIGHTS.production_criticality_max,
            "network_exposure_max": DEFAULT_WEIGHTS.network_exposure_max,
            "verified_vulnerability_max": DEFAULT_WEIGHTS.verified_vulnerability_max,
            "unexpected_behavior_max": DEFAULT_WEIGHTS.unexpected_behavior_max,
            "inventory_gap_max": DEFAULT_WEIGHTS.inventory_gap_max,
        },
        rules=[RiskRuleDefinitionOut(**meta) for meta in RULE_CATALOG.values()],
    )


@router.get("/posture", response_model=RiskPostureOut)
def get_risk_posture(
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
):
    return calculate_posture(db, ctx.organization_id, site_id)


@router.post("/bulk-status", response_model=RiskBulkStatusOut)
def bulk_update_risk_status(
    body: RiskBulkStatusUpdate,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
):
    """Birden fazla risk bulgusunun durumunu tek işlemde günceller ve denetim kaydına yazar."""
    try:
        target_status = body.effective_status()
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc

    stmt = select(RiskFinding).where(RiskFinding.organization_id == ctx.organization_id)
    if body.finding_ids is not None:
        stmt = stmt.where(RiskFinding.id.in_(body.finding_ids))
    else:
        stmt = stmt.where(RiskFinding.status == body.filter_status.strip().lower())

    findings = list(db.scalars(stmt.order_by(RiskFinding.id).with_for_update()).all())
    now = telemetry.utc_now()
    updated = 0
    for f in findings:
        updated += int(set_status(db, f, target_status, at=now, event="user_decision",
                                  reason=_decision_reason(f.status, target_status), user_id=ctx.user.id,
                                  note=body.resolution_note, ip_address=client_ip(request)))

    if updated > 0:
        record(
            db,
            "risk.bulk_status",
            user_id=ctx.user.id,
            organization_id=ctx.organization_id,
            target_type="risk_finding",
            target_id=None,
            metadata={
                "updated_count": updated,
                "new_status": target_status,
                "filter_status": body.filter_status,
            },
            ip_address=client_ip(request),
        )
        db.commit()

    return RiskBulkStatusOut(updated_count=updated, new_status=target_status)


@router.get("/{finding_id}", response_model=RiskFindingOut)
def get_risk(finding_id: uuid.UUID, db: DbSession, ctx: Tenant):
    finding = _get_finding_or_404(db, ctx, finding_id)
    asset = db.get(Asset, finding.asset_id)
    data = (finding.evidence or {}).get("supporting_data")
    ids = (data.get("source_asset_id"), data.get("target_asset_id")) if isinstance(data, dict) else ()
    names = {key: label for key, (label, _) in _asset_labels(db, ctx.organization_id, ids).items()}
    return _to_risk_out(finding, asset, names)


@router.get("/{finding_id}/history", response_model=RiskHistoryPage)
def get_risk_history(
    finding_id: uuid.UUID, db: DbSession, ctx: Tenant,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> RiskHistoryPage:
    _get_finding_or_404(db, ctx, finding_id)
    stmt = select(AuditLog).where(
        AuditLog.organization_id == ctx.organization_id, AuditLog.target_type == "risk_finding",
        AuditLog.target_id == str(finding_id),
        or_(AuditLog.action.startswith(LIFECYCLE_PREFIX),
            AuditLog.action.in_((MANUAL_ACTION, "catalog.integrity.annotate", "catalog.integrity.rollback"))),
    )
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit).offset(offset))
    return RiskHistoryPage(items=[RiskHistoryEvent(
        id=row.id, occurred_at=row.created_at, action=row.action, user_id=row.user_id, metadata=row.meta or {},
    ) for row in rows], total=total)


@router.patch("/{finding_id}", response_model=RiskFindingOut)
@router.patch("/{finding_id}/status", response_model=RiskFindingOut)
def update_risk_status(
    finding_id: uuid.UUID,
    body: RiskStatusUpdate,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
):
    finding = _get_finding_or_404(db, ctx, finding_id, lock=True)
    if set_status(db, finding, body.status, at=telemetry.utc_now(), event="user_decision",
                  reason=_decision_reason(finding.status, body.status), user_id=ctx.user.id,
                  note=body.resolution_note, ip_address=client_ip(request)):
        db.commit()

    asset = db.get(Asset, finding.asset_id)
    return _to_risk_out(finding, asset)


@router.post("/evaluate", response_model=RiskEvaluateOut)
def trigger_risk_evaluation(
    db: DbSession,
    ctx: AnalystTenant,
    site_id: uuid.UUID | None = None,
):
    stats = evaluate_organization_risks(db, ctx.organization_id, site_id=site_id)
    return RiskEvaluateOut(**stats)
