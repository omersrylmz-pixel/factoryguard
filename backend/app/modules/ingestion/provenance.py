"""Read source totals without guessing missing legacy contributions."""

from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import and_, case, func, or_, select

from app.models import Asset, AssetCommunication, AssetObservation, CommunicationContribution, RiskFinding
from app.modules.ingestion.source_policy import effective_source, scoped_source
from app.modules.sensors import telemetry

EvidenceScope = Literal["all", "sensor", "historical", "demo", "unknown"]
OPEN_FINDING_STATUSES = ("open", "investigating")


def managed_flow_key(source_id, target_id, transport, target_port, demo):
    identity = [str(source_id), str(target_id), transport, target_port, demo]
    return hashlib.sha256(json.dumps(identity, separators=(",", ":")).encode()).hexdigest()


def recorded_transport(flow: AssetCommunication) -> str | None:
    if flow.flow_key:
        for transport in ("tcp", "udp"):
            if managed_flow_key(flow.source_asset_id, flow.target_asset_id, transport, flow.target_port,
                                flow.provenance == "demo") == flow.flow_key:
                return transport
    return None


class FlowContributionOut(BaseModel):
    provenance: str
    input_format: str
    connection_count: int


def finding_source():
    source = func.coalesce(RiskFinding.evidence["observation_scope"].astext, "unknown")
    return case((and_(source == "sensor", func.coalesce(
        RiskFinding.evidence["source_admission"].astext, "") != "profile_v1"), "unknown"), else_=source)


def finding_scope(evidence):
    evidence = evidence or {}
    source = evidence.get("observation_scope") or "unknown"
    return "unknown" if source == "sensor" and evidence.get("source_admission") != "profile_v1" else source


def observation_scope(row, now):
    return effective_source(row.provenance, row.source_integrity, row.observed_at, now)


def operational_baseline(flow, scope):
    return bool(flow.is_baseline_approved and (scope != "sensor" or flow.operational_baseline_at is not None))


def flow_source(scope: EvidenceScope, flow=AssetCommunication):
    contribution = CommunicationContribution
    linked = select(contribution.id).where(
        contribution.organization_id == flow.organization_id, contribution.communication_id == flow.id,
    ).correlate(flow)
    source = scoped_source(contribution.provenance, contribution.source_integrity, contribution.last_seen_at, telemetry.utc_now())
    matching = linked.where(source == scope)
    legacy_source = case((flow.provenance.in_(("sensor", "mixed")), "unknown"), else_=flow.provenance)
    return or_(matching.exists(), and_(~linked.exists(), legacy_source == scope))


def asset_source(scope: EvidenceScope):
    obs = select(AssetObservation.id).where(
        AssetObservation.organization_id == Asset.organization_id, AssetObservation.asset_id == Asset.id,
    ).correlate(Asset)
    flows = select(AssetCommunication.id).where(
        AssetCommunication.organization_id == Asset.organization_id,
        or_(AssetCommunication.source_asset_id == Asset.id, AssetCommunication.target_asset_id == Asset.id),
    ).correlate(Asset)
    observed_source = scoped_source(AssetObservation.provenance, AssetObservation.source_integrity,
                                    AssetObservation.observed_at, telemetry.utc_now())
    matching_obs = obs.where(observed_source == scope)
    matching = or_(matching_obs.exists(), flows.where(flow_source(scope)).exists())
    if scope == "sensor":
        return and_(Asset.is_active.is_(True), Asset.evidence_origin != "demo", matching)
    if scope == "demo":
        return Asset.evidence_origin == "demo"
    if scope == "unknown":
        return or_(matching, and_(Asset.evidence_origin != "demo", ~obs.exists(), ~flows.exists()))
    return matching


def operational_inventory():
    return asset_source("sensor")


@dataclass(frozen=True)
class FlowSample:
    provenance: str
    protocol: str
    protocol_confidence: str
    connection_count: int
    first_seen_at: datetime
    last_seen_at: datetime
    sensor_ids: tuple
    protocol_last_observed_at: datetime | None = None


def flow_samples(db, organization_id, flows, *, now=None):
    """Project each source independently. Aggregate hints cannot become sensor evidence."""
    if not flows:
        return {}
    now = now or telemetry.utc_now()
    c = CommunicationContribution
    admitted_scope = scoped_source(c.provenance, c.source_integrity, c.last_seen_at, now)
    parts = {}
    rows = db.execute(select(c.communication_id, admitted_scope, c.protocol, c.protocol_confidence,
                             func.sum(c.connection_count), func.min(c.first_seen_at), func.max(c.last_seen_at),
                             func.array_agg(c.sensor_id.distinct()))
                      .where(c.organization_id == organization_id, c.communication_id.in_([flow.id for flow in flows]))
                      .group_by(c.communication_id, admitted_scope, c.protocol, c.protocol_confidence))
    for flow_id, source, protocol, confidence, count, first, last, sensors in rows:
        parts.setdefault(flow_id, {}).setdefault(source, []).append((protocol, confidence, count, first, last, sensors))
    result = {}
    order = {"none": 0, "port_hint": 1, "observed": 2}
    for flow in flows:
        groups = parts.get(flow.id)
        if not groups:
            source = "unknown" if flow.provenance in ("mixed", "sensor") else flow.provenance
            result[flow.id] = {source: FlowSample(
                source, flow.protocol if flow.provenance != "mixed" else "unknown",
                flow.protocol_confidence if flow.provenance != "mixed" else "none", flow.connection_count,
                flow.first_seen_at, flow.last_seen_at, (flow.sensor_id,) if flow.sensor_id else (),
                flow.last_seen_at if flow.provenance != "mixed" and flow.protocol_confidence == "observed" else None,
            )}
            continue
        result[flow.id] = {}
        for source, samples in groups.items():
            best = max(samples, key=lambda part: order[part[1]])[1]
            protocols = {part[0] for part in samples if part[1] == best}
            result[flow.id][source] = FlowSample(
                source, next(iter(protocols)) if len(protocols) == 1 else "unknown", best if len(protocols) == 1 else "none",
                sum(part[2] for part in samples), min(part[3] for part in samples), max(part[4] for part in samples),
                tuple(sorted({sensor for part in samples for sensor in part[5]})),
                max(part[4] for part in samples if part[1] == "observed") if best == "observed" and len(protocols) == 1 else None,
            )
    return result


def protocol_observation(protocol: str | None, confidence: str, port: int | None) -> str:
    endpoint = f"Hedef port {port}" if port is not None else "Hedef port bilinmiyor"
    if confidence == "observed" and protocol and protocol != "unknown" and not protocol.endswith("?"):
        return f"{endpoint}, gözlenen protokol {protocol.upper()}"
    if (confidence == "port_hint" or (protocol or "").endswith("?")) and protocol and protocol != "unknown":
        return f"{endpoint}, port ipucu {protocol.rstrip('?').upper()}"
    return f"{endpoint}, protokol kanıtı yetersiz"


def flow_contributions(db, organization_id, ids):
    if not ids:
        return {}
    c = CommunicationContribution
    admitted_scope = scoped_source(c.provenance, c.source_integrity, c.last_seen_at, telemetry.utc_now())
    rows = db.execute(select(c.communication_id, admitted_scope, c.input_format, func.sum(c.connection_count))
                      .where(c.organization_id == organization_id, c.communication_id.in_(ids))
                      .group_by(c.communication_id, admitted_scope, c.input_format)
                      .order_by(admitted_scope, c.input_format))
    out = {}
    for comm_id, source, input_format, count in rows:
        out.setdefault(comm_id, []).append(FlowContributionOut(
            provenance=source, input_format=input_format, connection_count=count,
        ))
    return out
