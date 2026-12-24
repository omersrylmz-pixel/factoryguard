"""Gözlemlenen cihazlar arası ağ iletişim ilişkileri ve topoloji grafiği (`/api/v1/communications`).

İlke (Bölüm 4.4): Bu ilişkiler yalnızca gözlemlenen trafik kanıtına dayanır;
ağda görülmeyen bir iletişim asla varmış gibi gösterilmez.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy import or_, select

from app.core.deps import DbSession, Tenant, TenantContext, client_ip, require_role
from app.models import Asset, AssetCommunication, RiskFinding
from app.modules.assets.intelligence import asset_purdue_level, classification_hint, classification_label, device_category
from app.modules.assets.router import collect_asset_evidence_maps
from app.modules.audit.service import record
from app.modules.ingestion.provenance import (
    EvidenceScope, FlowContributionOut, finding_source, flow_contributions, flow_samples, flow_source, operational_baseline, recorded_transport,
)
from app.modules.risk_engine.lifecycle import set_status
from app.modules.sensors import telemetry

router = APIRouter(prefix="/communications", tags=["communications"])

AnalystTenant = Annotated[TenantContext, Depends(require_role("analyst"))]


class CommunicationEdgeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    site_id: uuid.UUID
    sensor_id: uuid.UUID | None = None
    source_asset_id: uuid.UUID
    source_ip: str | None
    source_label: str
    source_type: str
    target_asset_id: uuid.UUID
    target_ip: str | None
    target_label: str
    target_type: str
    protocol: str
    protocol_confidence: str = "none"
    transport: str | None = None
    provenance: str = "unknown"
    contributions: list[FlowContributionOut] = []
    source_port: int | None
    target_port: int | None
    connection_count: int
    first_seen_at: datetime
    last_seen_at: datetime
    cross_zone: bool = False
    is_baseline_approved: bool = False


class BaselineApproveResult(BaseModel):
    approved_flows: int
    risks_accepted: int


class GraphNodeOut(BaseModel):
    id: uuid.UUID
    site_id: uuid.UUID
    zone_id: uuid.UUID | None
    label: str
    ip_address: str | None
    asset_type: str
    classification_label: str
    criticality: str
    is_verified: bool
    device_type: str | None = None
    device_category: str | None = None
    form_factor: str | None = None
    purdue_level: str | None = None


class CommunicationGraphOut(BaseModel):
    nodes: list[GraphNodeOut]
    edges: list[CommunicationEdgeOut]


def _asset_label(asset: Asset | None, fallback_id: uuid.UUID) -> str:
    if asset is None:
        return str(fallback_id)[:8]
    return asset.name or asset.hostname or asset.ip_address or str(asset.id)[:8]


@router.get("", response_model=list[CommunicationEdgeOut])
def list_communications(
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
    protocol: str | None = None,
    asset_id: uuid.UUID | None = None,
    scope: EvidenceScope = "all",
):
    stmt = select(AssetCommunication).where(AssetCommunication.organization_id == ctx.organization_id)
    if site_id is not None:
        stmt = stmt.where(AssetCommunication.site_id == site_id)
    if protocol and scope == "all":
        stmt = stmt.where(AssetCommunication.protocol == protocol.strip().lower())
    if scope != "all":
        stmt = stmt.where(flow_source(scope))
    if asset_id is not None:
        stmt = stmt.where(
            or_(
                AssetCommunication.source_asset_id == asset_id,
                AssetCommunication.target_asset_id == asset_id,
            )
        )

    comms = db.scalars(stmt.order_by(AssetCommunication.last_seen_at.desc(), AssetCommunication.id)).all()
    if not comms:
        return []
    sources = flow_contributions(db, ctx.organization_id, [c.id for c in comms])
    samples = flow_samples(db, ctx.organization_id, comms) if scope != "all" else {}

    asset_ids = {c.source_asset_id for c in comms} | {c.target_asset_id for c in comms}
    assets_by_id = {
        a.id: a
        for a in db.scalars(
            select(Asset).where(Asset.organization_id == ctx.organization_id, Asset.id.in_(asset_ids))
        ).all()
    }

    out: list[CommunicationEdgeOut] = []
    for c in comms:
        src = assets_by_id.get(c.source_asset_id)
        dst = assets_by_id.get(c.target_asset_id)
        sample = samples.get(c.id, {}).get(scope)
        if scope != "all" and (sample is None or (protocol and sample.protocol != protocol.strip().lower())):
            continue
        if scope == "sensor" and any(asset is None or not asset.is_active or asset.evidence_origin == "demo" for asset in (src, dst)):
            continue
        cross_zone = bool(src and dst and src.zone_id and dst.zone_id and src.zone_id != dst.zone_id)
        effective_sources = {row.provenance for row in sources.get(c.id, [])}
        if not effective_sources:
            effective_sources = {"unknown" if c.provenance in ("sensor", "mixed") else c.provenance}
        aggregate_scope = next(iter(effective_sources)) if len(effective_sources) == 1 else "mixed"
        out.append(
            CommunicationEdgeOut(
                id=c.id,
                site_id=c.site_id,
                sensor_id=(sample.sensor_ids[0] if len(sample.sensor_ids) == 1 else None) if sample else c.sensor_id,
                source_asset_id=c.source_asset_id,
                source_ip=src.ip_address if src else None,
                source_label=_asset_label(src, c.source_asset_id),
                source_type=src.asset_type if src else "unknown_device",
                target_asset_id=c.target_asset_id,
                target_ip=dst.ip_address if dst else None,
                target_label=_asset_label(dst, c.target_asset_id),
                target_type=dst.asset_type if dst else "unknown_device",
                protocol=sample.protocol if sample else c.protocol,
                protocol_confidence=sample.protocol_confidence if sample else c.protocol_confidence,
                transport=recorded_transport(c),
                provenance=sample.provenance if sample else aggregate_scope,
                contributions=[row for row in sources.get(c.id, []) if scope == "all" or row.provenance == scope],
                source_port=c.source_port,
                target_port=c.target_port,
                connection_count=sample.connection_count if sample else c.connection_count,
                first_seen_at=sample.first_seen_at if sample else c.first_seen_at,
                last_seen_at=sample.last_seen_at if sample else c.last_seen_at,
                cross_zone=cross_zone,
                is_baseline_approved=operational_baseline(c, scope),
            )
        )
    return out


@router.get("/graph", response_model=CommunicationGraphOut)
def get_communications_graph(
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
    scope: EvidenceScope = "all",
):
    edges = list_communications(db=db, ctx=ctx, site_id=site_id, scope=scope)
    node_ids = {e.source_asset_id for e in edges} | {e.target_asset_id for e in edges}
    if not node_ids:
        return CommunicationGraphOut(nodes=[], edges=[])

    assets = db.scalars(
        select(Asset)
        .where(Asset.organization_id == ctx.organization_id, Asset.id.in_(node_ids))
        .order_by(Asset.ip_address)
    ).all()
    proto_map, _ = collect_asset_evidence_maps(db, ctx.organization_id, [a.id for a in assets], scope=scope)

    nodes: list[GraphNodeOut] = []
    for a in assets:
        protocols = proto_map.get(a.id, [])
        hint = classification_hint(a, protocols)
        nodes.append(
            GraphNodeOut(
                id=a.id,
                site_id=a.site_id,
                zone_id=a.zone_id,
                label=_asset_label(a, a.id),
                ip_address=a.ip_address,
                asset_type=a.asset_type,
                classification_label=classification_label(a, hint.classification_label),
                criticality=a.criticality,
                is_verified=a.is_verified,
                device_type=a.device_type,
                device_category=device_category(a),
                form_factor=a.form_factor,
                purdue_level=asset_purdue_level(a, protocols),
            )
        )
    return CommunicationGraphOut(nodes=nodes, edges=edges)


def _operational_flow_ids(db, org_id, candidate_ids):
    flows = db.scalars(select(AssetCommunication).where(
        AssetCommunication.organization_id == org_id, AssetCommunication.id.in_(candidate_ids), flow_source("sensor")
    )).all()
    ids = {i for flow in flows for i in (flow.source_asset_id, flow.target_asset_id)}
    assets = set(db.scalars(select(Asset.id).where(
        Asset.id.in_(ids), Asset.organization_id == org_id, Asset.is_active.is_(True), Asset.evidence_origin != "demo"
    )).all())
    return {flow.id for flow in flows if flow.source_asset_id in assets and flow.target_asset_id in assets}


def _accept_flow_baseline(db: DbSession, ctx: TenantContext, comm: AssetCommunication, request: Request, operational: bool) -> int:
    """İletişim kaydını doğrudan onaylı baseline olarak işaretler; sahte RiskFinding üretmez."""
    now = telemetry.utc_now()
    if not comm.is_baseline_approved:
        comm.is_baseline_approved = True
        comm.baseline_approved_at = now
    if operational and comm.operational_baseline_at is None:
        comm.operational_baseline_at = now
    related = db.scalars(
        select(RiskFinding).where(
            RiskFinding.organization_id == ctx.organization_id,
            RiskFinding.rule_key.in_(("UNEXPECTED_COMMUNICATION", "PURDUE_VIOLATION", "CLEARTEXT_OT_ADMIN")),
            RiskFinding.status.in_(("open", "investigating")),
            RiskFinding.evidence["supporting_data"]["communication_id"].astext == str(comm.id),
            (finding_source() != "sensor") if not operational else True,
        ).order_by(RiskFinding.id).with_for_update()
    ).all()
    for existing in related:
        set_status(db, existing, "accepted", at=now, event="baseline_approved", reason="explicit_baseline_approval",
                   user_id=ctx.user.id, ip_address=client_ip(request),
                   decision_evidence={"communication_id": str(comm.id), "baseline_approved": True})
    return len(related)


@router.post("/{comm_id}/approve-baseline", response_model=BaselineApproveResult)
def approve_single_communication_baseline(
    comm_id: uuid.UUID,
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
    scope: EvidenceScope = "all",
) -> BaselineApproveResult:
    """Belirli bir iletişim akışını onaylı baseline (whitelist) olarak işaretler."""
    comm = db.scalar(
        select(AssetCommunication).where(
            AssetCommunication.id == comm_id,
            AssetCommunication.organization_id == ctx.organization_id,
        )
    )
    if comm is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "İletişim kaydı bulunamadı")

    operational = scope in ("all", "sensor") and comm.id in _operational_flow_ids(db, ctx.organization_id, [comm.id])
    if scope == "sensor" and not operational:
        raise HTTPException(status.HTTP_409_CONFLICT, "Operational evidence is required")
    if scope not in ("all", "sensor") and not db.scalar(select(AssetCommunication.id).where(
        AssetCommunication.id == comm.id, AssetCommunication.organization_id == ctx.organization_id, flow_source(scope)
    )):
        raise HTTPException(status.HTTP_409_CONFLICT, "Evidence is required in the selected scope")
    changed = _accept_flow_baseline(db, ctx, comm, request, operational)
    record(
        db,
        "communication.approve_baseline",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="communication",
        target_id=comm.id,
        metadata={"protocol": comm.protocol, "target_port": comm.target_port, "scope": scope, "operational": operational},
        ip_address=client_ip(request),
    )
    db.commit()
    return BaselineApproveResult(approved_flows=1, risks_accepted=changed)


@router.post("/approve-all-baseline", response_model=BaselineApproveResult)
def approve_all_communications_baseline(
    request: Request,
    db: DbSession,
    ctx: AnalystTenant,
    site_id: uuid.UUID | None = None,
    scope: EvidenceScope = "all",
) -> BaselineApproveResult:
    """Mevcut tüm ağ iletişimlerini onaylı fabrika baseline'ı (whitelist) olarak kaydeder."""
    stmt = select(AssetCommunication).where(AssetCommunication.organization_id == ctx.organization_id)
    if site_id is not None:
        stmt = stmt.where(AssetCommunication.site_id == site_id)
    if scope != "all":
        visible_ids = [edge.id for edge in list_communications(db, ctx, site_id=site_id, scope=scope)]
        stmt = stmt.where(AssetCommunication.id.in_(visible_ids))
    comms = list(db.scalars(stmt).all())

    operational_ids = _operational_flow_ids(db, ctx.organization_id, [c.id for c in comms]) if scope in ("all", "sensor") else set()
    accepted_count = 0
    for c in comms:
        accepted_count += _accept_flow_baseline(db, ctx, c, request, c.id in operational_ids)

    record(
        db,
        "communication.approve_all_baseline",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="communication",
        target_id=str(site_id) if site_id else "all",
        metadata={"approved_flows": len(comms), "risks_accepted": accepted_count, "scope": scope},
        ip_address=client_ip(request),
    )
    db.commit()
    return BaselineApproveResult(approved_flows=len(comms), risks_accepted=accepted_count)
