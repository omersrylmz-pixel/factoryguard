"""Raporlama uç noktaları (`/api/v1/reports`).

- `GET /api/v1/reports/summary`: Yönetici özeti ve önizleme istatistikleri (JSON)
- `GET /api/v1/reports/inventory`: Cihaz envanteri raporu (`format=csv|pdf`)
- `GET /api/v1/reports/risks`: Yönetici ve teknik risk bulguları raporu (`format=csv|pdf`)
"""
from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import func, select

from app.asset_taxonomy import DEVICE_TYPES, CONTEXT_FIELDS
from app.core.deps import DbSession, Tenant, client_ip
from app.models import (
    Asset,
    AuditLog,
    Organization,
    RiskFinding,
    Sensor,
    Site,
    Zone,
)
from app.modules.assets.router import collect_asset_evidence_maps
from app.modules.assets.intelligence import classification_hint, classification_label, field_evidence, device_category
from app.modules.assets.metrics import InventoryCounts, inventory_count_columns, inventory_counts
from app.modules.communications.router import list_communications
from app.modules.ingestion.provenance import EvidenceScope, OPEN_FINDING_STATUSES, asset_source, finding_scope, finding_source, operational_inventory
from app.modules.audit.service import record
from app.modules.reports.pdf_writer import build_pdf_document
from app.modules.sensors.telemetry import compute_connectivity, observation_is_fresh, utc_now
from app.modules.vulnerabilities.integrity import current_finding_evidence, evidence_status

router = APIRouter(prefix="/reports", tags=["reports"])

_CRIT_LABEL_TR = {
    "critical": "Kritik",
    "high": "Yüksek",
    "medium": "Orta",
    "low": "Düşük",
}

_STATUS_LABEL_TR = {
    "open": "Açık",
    "investigating": "İnceleniyor",
    "accepted": "Kabul Edildi",
    "resolved": "Çözüldü",
    "false_positive": "Yanlış Pozitif",
}

_TYPE_LABEL_TR = {
    "plc": "PLC",
    "hmi": "HMI",
    "scada_server": "SCADA Sunucusu",
    "industrial_pc": "Endüstriyel PC",
    "network_device": "Ağ Cihazı",
    "engineering_workstation": "Mühendislik İş İstasyonu",
    "server": "Sunucu",
    "computer": "Bilgisayar",
    "unknown_device": "Bilinmeyen Cihaz",
}


class AssetSummaryStats(InventoryCounts):
    by_criticality: dict[str, int]
    by_type: dict[str, int]
    by_device_type: dict[str, int]


class RiskSummaryStats(BaseModel):
    total: int
    open_total: int
    max_score: int
    avg_open_score: float
    by_severity: dict[str, int]
    by_status: dict[str, int]
    by_rule: dict[str, int]


class CommunicationSummaryStats(BaseModel):
    total_flows: int
    approved_flows: int = 0
    cross_zone_flows: int
    protocols: dict[str, int]


class SensorSummaryStats(BaseModel):
    total: int
    active: int
    offline: int
    revoked: int


class Iec62443RequirementOut(BaseModel):
    code: str
    title_tr: str
    title_en: str
    score: int | None
    formula: str
    evidence_tr: str
    evidence_en: str


class Iec62443ReadinessOut(BaseModel):
    overall_readiness_pct: int | None
    disclaimer_tr: str
    disclaimer_en: str
    requirements: list[Iec62443RequirementOut]


class ReportSummaryResponse(BaseModel):
    scope: EvidenceScope = "all"
    generated_at: datetime
    organization_id: uuid.UUID
    organization_name: str
    site_id: uuid.UUID | None
    site_name: str | None
    assets: AssetSummaryStats
    risks: RiskSummaryStats
    communications: CommunicationSummaryStats
    sensors: SensorSummaryStats
    iec62443: Iec62443ReadinessOut


def _org_name(db: DbSession, org_id: uuid.UUID) -> str:
    org = db.get(Organization, org_id)
    return org.name if org else str(org_id)


def _observed_protocols_map(
    db: DbSession,
    org_id: uuid.UUID,
    asset_ids: list[uuid.UUID],
) -> dict[uuid.UUID, list[str]]:
    proto_map, _ = collect_asset_evidence_maps(db, org_id, asset_ids)
    return proto_map


@router.get("/summary", response_model=ReportSummaryResponse)
def get_report_summary(
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
    scope: EvidenceScope = "all",
) -> ReportSummaryResponse:
    org_id = ctx.organization_id
    site_name: str | None = None
    if site_id is not None:
        site = db.scalar(select(Site).where(Site.id == site_id, Site.organization_id == org_id))
        if site:
            site_name = site.name

    asset_stmt = select(Asset.asset_type, Asset.device_type, Asset.criticality, *inventory_count_columns(Asset)).where(
        Asset.organization_id == org_id,
    ).group_by(Asset.asset_type, Asset.device_type, Asset.criticality)
    if scope != "all":
        asset_stmt = asset_stmt.where(asset_source(scope))
    if site_id is not None:
        asset_stmt = asset_stmt.where(Asset.site_id == site_id)
    by_crit: dict[str, int] = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    by_type: dict[str, int] = {}
    by_device_type: dict[str, int] = {}
    total_assets = verified = industrial = 0
    for row in db.execute(asset_stmt):
        total_assets += row.total
        verified += row.verified
        industrial += row.industrial
        by_crit[row.criticality] = by_crit.get(row.criticality, 0) + row.total
        by_type[row.asset_type] = by_type.get(row.asset_type, 0) + row.total
        refined_type = row.device_type or row.asset_type
        by_device_type[refined_type] = by_device_type.get(refined_type, 0) + row.total

    risk_stmt = (
        select(RiskFinding)
        .join(Asset, Asset.id == RiskFinding.asset_id)
        .where(RiskFinding.organization_id == org_id)
    )
    if site_id is not None:
        risk_stmt = risk_stmt.where(Asset.site_id == site_id)
    if scope != "all":
        risk_stmt = risk_stmt.where(finding_source() == scope)
    if scope == "sensor":
        risk_stmt = risk_stmt.where(operational_inventory())
    risks = list(db.scalars(risk_stmt).all())

    by_sev: dict[str, int] = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    by_status: dict[str, int] = {
        "open": 0,
        "investigating": 0,
        "accepted": 0,
        "resolved": 0,
        "false_positive": 0,
    }
    by_rule: dict[str, int] = {}
    open_scores: list[int] = []
    max_score = 0
    open_risks = []
    summary_total = 0
    for r in risks:
        if evidence_status(r) != "current":
            continue
        summary_total += 1
        by_status[r.status] = by_status.get(r.status, 0) + 1
        by_rule[r.rule_key] = by_rule.get(r.rule_key, 0) + 1
        if r.status in OPEN_FINDING_STATUSES:
            open_risks.append(r)
            by_sev[r.severity] = by_sev.get(r.severity, 0) + 1
            open_scores.append(r.score)
            if r.score > max_score:
                max_score = r.score

    cross_zone_flows = 0
    approved_flows = 0
    cleartext_admin_flows = 0
    total_flows = 0
    protocols: dict[str, int] = {}
    for flow in list_communications(db, ctx, site_id=site_id, scope=scope):
        total_flows += 1
        protocols[flow.protocol] = protocols.get(flow.protocol, 0) + 1
        if flow.is_baseline_approved:
            approved_flows += 1
        if flow.protocol_confidence == "observed" and flow.protocol.lower() in ("telnet", "ftp", "tftp", "http"):
            cleartext_admin_flows += 1
        if flow.cross_zone:
            cross_zone_flows += 1

    sensor_stmt = select(Sensor).where(Sensor.organization_id == org_id)
    if site_id is not None:
        sensor_stmt = sensor_stmt.where(Sensor.site_id == site_id)
    sensors = list(db.scalars(sensor_stmt).all())
    s_active = s_offline = s_revoked = 0
    now = utc_now()
    for s in sensors:
        conn_status, _ = compute_connectivity(s, now=now)
        if conn_status == "active":
            s_active += 1
        elif conn_status == "revoked":
            s_revoked += 1
        else:
            s_offline += 1

    audit_count = int(
        db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.organization_id == org_id))
        or 0
    )

    remote_assets = len({r.asset_id for r in open_risks if r.rule_key == "UNAPPROVED_REMOTE_PATH"})
    vuln_assets = len({r.asset_id for r in open_risks if r.rule_key == "KNOWN_VULNERABILITY"})
    stale_assets = len({r.asset_id for r in open_risks if r.rule_key == "ASSET_NOT_SEEN"})

    fr1_score = round((verified / total_assets) * 100) if total_assets else None
    fr2_score = round(((total_assets - remote_assets) / total_assets) * 100) if total_assets else None
    fr3_score = round(((total_assets - vuln_assets) / total_assets) * 100) if total_assets else None
    fr4_score = (
        round(((total_flows - cleartext_admin_flows) / total_flows) * 100)
        if total_flows > 0
        else None
    )
    fr5_score = round((approved_flows / total_flows) * 100) if total_flows else None
    non_revoked_sensors = max(0, len(sensors) - s_revoked)
    fr6_score = round((s_active / non_revoked_sensors * 0.6 + 0.4 * bool(audit_count)) * 100) if non_revoked_sensors else None
    fr7_score = round(((total_assets - stale_assets) / total_assets) * 100) if total_assets else None

    fr_list = [
        Iec62443RequirementOut(
            code="FR 1 · IAC",
            title_tr="Kimlik Doğrulama & Varlık Envanteri",
            title_en="Identification & Authentication Control",
            score=fr1_score,
            formula="round(verified_assets / total_assets * 100)",
            evidence_tr=f"{verified}/{total_assets} OT varlığı doğrulandı",
            evidence_en=f"{verified}/{total_assets} OT assets verified",
        ),
        Iec62443RequirementOut(
            code="FR 2 · UC",
            title_tr="Kullanım & Uzaktan Erişim Kontrolü",
            title_en="Use & Remote Access Control",
            score=fr2_score,
            formula="round((total_assets - remote_exposed_assets) / total_assets * 100)",
            evidence_tr=f"Genel IP veya uzak yönetim portu göstergesi olan cihaz: {remote_assets}/{total_assets}",
            evidence_en=f"Assets with public IP or remote management port indicators: {remote_assets}/{total_assets}",
        ),
        Iec62443RequirementOut(
            code="FR 3 · SI",
            title_tr="Sistem Bütünlüğü & Firmware Zafiyet Hijyeni",
            title_en="System Integrity & Vulnerability Hygiene",
            score=fr3_score,
            formula="round((total_assets - cve_matched_assets) / total_assets * 100)",
            evidence_tr=f"Doğrulanmış CVE eşleşmeli cihaz: {vuln_assets}/{total_assets}",
            evidence_en=f"Assets with verified CVE match: {vuln_assets}/{total_assets}",
        ),
        Iec62443RequirementOut(
            code="FR 4 · DC",
            title_tr="Veri Gizliliği & Şifresiz Yönetim Eliminasyonu",
            title_en="Data Confidentiality & Cleartext Elimination",
            score=fr4_score,
            formula="round((total_flows - cleartext_admin_flows) / total_flows * 100)",
            evidence_tr=f"Düz metinle ilişkilendirilen protokolün gözlendiği akış: {cleartext_admin_flows}/{total_flows}",
            evidence_en=f"Flows with an observed protocol associated with cleartext: {cleartext_admin_flows}/{total_flows}",
        ),
        Iec62443RequirementOut(
            code="FR 5 · RDF",
            title_tr="Kısıtlı Veri Akışı (Zone & Conduit Baseline)",
            title_en="Restricted Data Flow (Zone & Conduit Baseline)",
            score=fr5_score,
            formula="round(baseline_approved_flows / total_flows * 100)",
            evidence_tr=f"{approved_flows}/{total_flows} akış baseline onaylı · Bölgeler arası: {cross_zone_flows}",
            evidence_en=f"{approved_flows}/{total_flows} flows baseline-approved · Cross-zone: {cross_zone_flows}",
        ),
        Iec62443RequirementOut(
            code="FR 6 · TRE",
            title_tr="Olaylara Zamanında Yanıt (Sensör & Denetim İzleri)",
            title_en="Timely Response to Events (Sensors & Audit Trail)",
            score=fr6_score,
            formula="round((active_sensor_ratio * 0.6 + has_audit_trail * 0.4) * 100)",
            evidence_tr=f"Çevrimiçi sensör: {s_active}/{non_revoked_sensors} · Denetim kaydı: {audit_count}",
            evidence_en=f"Active sensors: {s_active}/{non_revoked_sensors} · Audit entries: {audit_count}",
        ),
        Iec62443RequirementOut(
            code="FR 7 · RA",
            title_tr="Kaynak Sürekliliği & Saha Görünürlüğü",
            title_en="Resource Availability & Asset Continuity",
            score=fr7_score,
            formula="round((total_assets - stale_assets) / total_assets * 100)",
            evidence_tr=f"Pasif sensör gözlem aralığı bulgulu cihaz: {stale_assets}/{total_assets}",
            evidence_en=f"Assets with a passive sensor observation gap finding: {stale_assets}/{total_assets}",
        ),
    ]
    if scope != "sensor" or not any(sensor.status != "revoked" and sensor.last_operational_observation_at
                                    and observation_is_fresh(sensor.last_operational_observation_at, now) for sensor in sensors):
        for requirement in fr_list:
            requirement.score = None
    scores = [item.score for item in fr_list if item.score is not None]
    overall_readiness = round(sum(scores) / len(scores)) if len(scores) == len(fr_list) else None

    return ReportSummaryResponse(
        scope=scope,
        generated_at=now,
        organization_id=org_id,
        organization_name=_org_name(db, org_id),
        site_id=site_id,
        site_name=site_name,
        assets=AssetSummaryStats(
            **inventory_counts(total_assets, verified, industrial).model_dump(),
            by_criticality=by_crit,
            by_type=by_type,
            by_device_type=by_device_type,
        ),
        risks=RiskSummaryStats(
            total=summary_total,
            open_total=len(open_scores),
            max_score=max_score,
            avg_open_score=round(sum(open_scores) / len(open_scores), 1) if open_scores else 0.0,
            by_severity=by_sev,
            by_status=by_status,
            by_rule=by_rule,
        ),
        communications=CommunicationSummaryStats(
            total_flows=total_flows,
            approved_flows=approved_flows,
            cross_zone_flows=cross_zone_flows,
            protocols=protocols,
        ),
        sensors=SensorSummaryStats(
            total=len(sensors),
            active=s_active,
            offline=s_offline,
            revoked=s_revoked,
        ),
        iec62443=Iec62443ReadinessOut(
            overall_readiness_pct=overall_readiness,
            disclaimer_tr="Hazırlık puanları güncel operasyonel sensör kapsamı gerektirir. Bu pasif göstergeler resmî IEC 62443 sertifikasyonu değildir.",
            disclaimer_en="Readiness scores require fresh operational sensor evidence. These passive indicators do not establish formal IEC 62443 certification.",
            requirements=fr_list,
        ),
    )


@router.get("/inventory")
def export_inventory_report(
    request: Request,
    db: DbSession,
    ctx: Tenant,
    format: Literal["csv", "pdf"] = Query("csv"),
    site_id: uuid.UUID | None = None,
    zone_id: uuid.UUID | None = None,
    criticality: str | None = None,
    is_verified: bool | None = None,
    device_type: str | None = None,
    include_intelligence: bool = False,
    scope: EvidenceScope = "all",
) -> Response:
    org_id = ctx.organization_id
    stmt = select(Asset).where(Asset.organization_id == org_id)
    if scope != "all":
        stmt = stmt.where(asset_source(scope))
    if site_id is not None:
        stmt = stmt.where(Asset.site_id == site_id)
    if zone_id is not None:
        stmt = stmt.where(Asset.zone_id == zone_id)
    if criticality:
        stmt = stmt.where(Asset.criticality == criticality)
    if is_verified is not None:
        stmt = stmt.where(Asset.is_verified == is_verified)
    if device_type:
        stmt = stmt.where(func.coalesce(Asset.device_type, Asset.asset_type) == device_type.strip().lower())
    stmt = stmt.order_by(Asset.last_seen_at.desc(), Asset.created_at.desc())
    assets = list(db.scalars(stmt).all())

    sites_map = {
        s.id: s.name
        for s in db.scalars(select(Site).where(Site.organization_id == org_id)).all()
    }
    zones_map = {
        z.id: z.name
        for z in db.scalars(select(Zone).where(Zone.organization_id == org_id)).all()
    }
    proto_map = _observed_protocols_map(db, org_id, [a.id for a in assets])

    record(
        db,
        action="report.export_inventory",
        organization_id=org_id,
        user_id=ctx.user.id,
        target_type="report",
        target_id="inventory",
        metadata={
            "format": format,
            "count": len(assets),
            "site_id": str(site_id) if site_id else None,
        },
        ip_address=client_ip(request),
    )
    db.commit()

    date_tag = datetime.now(UTC).strftime("%Y%m%d")

    if format == "csv":
        buf = io.StringIO()
        # Excel'de Türkçe karakterlerin doğru açılması için UTF-8 BOM
        buf.write("\ufeff")
        writer = csv.writer(buf)
        writer.writerow(
            [
                "ip_address",
                "mac_address",
                "hostname",
                "name",
                "asset_type",
                "classification_label",
                "vendor",
                "vendor_status",
                "model",
                "firmware_version",
                "serial_number",
                "criticality",
                "confidence",
                "is_verified",
                "site_name",
                "zone_name",
                "observed_protocols",
                "first_seen_at",
                "last_seen_at",
            ] + (["device_type", "device_category", "form_factor", "model_family", *CONTEXT_FIELDS,
                  "device_type_source", "device_type_status", "evidence_origin", "zone"] if include_intelligence else [])
        )
        for a in assets:
            protos = proto_map.get(a.id, [])
            hint = classification_hint(a, protos)
            evidence = field_evidence(a).get("device_type", {}) if include_intelligence else {}
            writer.writerow(
                [
                    a.ip_address or "",
                    a.mac_address or "",
                    a.hostname or "",
                    a.name or "",
                    a.asset_type,
                    classification_label(a, hint.classification_label),
                    a.vendor or "",
                    hint.vendor_status_label,
                    a.model or "",
                    a.firmware_version or "",
                    a.serial_number or "",
                    a.criticality,
                    f"{a.confidence:.2f}",
                    "true" if a.is_verified else "false",
                    sites_map.get(a.site_id, ""),
                    zones_map.get(a.zone_id, "") if a.zone_id else "",
                    ",".join(protos),
                    a.first_seen_at.isoformat(),
                    a.last_seen_at.isoformat(),
                ] + ([a.device_type or "", device_category(a) or "", a.form_factor or "", a.model_family or "",
                      *(getattr(a, field) or "" for field in CONTEXT_FIELDS), evidence.get("source", ""),
                      evidence.get("status", ""), a.evidence_origin, zones_map.get(a.zone_id, "")]
                     if include_intelligence else [])
            )
        return Response(
            content=buf.getvalue().encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="factoryguard-envanter-{date_tag}.csv"'
            },
        )

    # PDF üretimi
    org_name = _org_name(db, org_id)
    verified_count = sum(1 for a in assets if a.is_verified)
    crit_count = sum(1 for a in assets if a.criticality in ("critical", "high"))
    summary_lines = [
        f"Organizasyon: {org_name}",
        f"Rapor Tarihi (UTC): {datetime.now(UTC).strftime('%Y-%m-%d %H:%M')}",
        f"Toplam Cihaz: {len(assets)} (Dogrulanmis: {verified_count}, Dogrulanmamis: {len(assets) - verified_count})",
        f"Yuksek / Kritik Cihaz Sayisi: {crit_count}",
        "Not: Bu rapor pasif ag gozlemlerine dayanir. Dogrulanmamis cihazlarda uretici/model tahmini yapilmaz.",
    ]

    asset_rows: list[str] = []
    for idx, a in enumerate(assets, start=1):
        protos = proto_map.get(a.id, [])
        hint = classification_hint(a, protos)
        type_name = DEVICE_TYPES[a.device_type].tr if a.device_type else _TYPE_LABEL_TR.get(a.asset_type, a.asset_type)
        site_label = sites_map.get(a.site_id, "-")
        zone_label = zones_map.get(a.zone_id, "Bolgesiz") if a.zone_id else "Bolgesiz"
        vendor_display = a.vendor if a.vendor else hint.vendor_status_label
        asset_rows.append(
            f"[{idx}] {a.name or a.hostname or a.ip_address or 'Isimsiz Cihaz'} "
            f"({type_name})\n"
            f"    IP: {a.ip_address or '-'} | MAC: {a.mac_address or '-'} | Hostname: {a.hostname or '-'}\n"
            f"    Siniflandirma: {classification_label(a, hint.classification_label)} "
            f"| Envanter: {'Dogrulandi' if a.is_verified else 'Dogrulanmadi'}\n"
            f"    Uretici / Model / FW: {vendor_display} / {a.model or '-'} / {a.firmware_version or '-'}\n"
            f"    Fabrika / Bolge: {site_label} / {zone_label} | Kritiklik: {_CRIT_LABEL_TR.get(a.criticality, a.criticality)}\n"
            f"    Gozlenen Protokoller: {', '.join(protos) if protos else '-'}"
        )

    pdf_bytes = build_pdf_document(
        title="FactoryGuard Lite - OT Cihaz Envanteri Raporu",
        subtitle=f"{org_name} | Pasif Varlik Gorunurlugu",
        summary_lines=summary_lines,
        sections=[("Cihaz Envanteri Listesi", asset_rows)],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="factoryguard-envanter-{date_tag}.pdf"'
        },
    )


@router.get("/risks")
def export_risks_report(
    request: Request,
    db: DbSession,
    ctx: Tenant,
    format: Literal["csv", "pdf"] = Query("csv"),
    site_id: uuid.UUID | None = None,
    status: str | None = None,
    severity: str | None = None,
    rule_key: str | None = None,
    scope: EvidenceScope = "all",
) -> Response:
    org_id = ctx.organization_id
    stmt = (
        select(RiskFinding)
        .join(Asset, Asset.id == RiskFinding.asset_id)
        .where(RiskFinding.organization_id == org_id)
    )
    if site_id is not None:
        stmt = stmt.where(Asset.site_id == site_id)
    if status:
        stmt = stmt.where(RiskFinding.status.in_(OPEN_FINDING_STATUSES) if status == "active" else RiskFinding.status == status)
        if status in (*OPEN_FINDING_STATUSES, "active"):
            stmt = stmt.where(current_finding_evidence())
    if scope != "all":
        stmt = stmt.where(finding_source() == scope)
    if scope == "sensor":
        stmt = stmt.where(operational_inventory())
    if severity:
        stmt = stmt.where(RiskFinding.severity == severity)
    if rule_key:
        stmt = stmt.where(RiskFinding.rule_key == rule_key)
    stmt = stmt.order_by(RiskFinding.score.desc(), RiskFinding.last_seen_at.desc())
    findings = list(db.scalars(stmt).all())

    asset_ids = list({f.asset_id for f in findings})
    assets_map: dict[uuid.UUID, Asset] = {}
    if asset_ids:
        for a in db.scalars(
            select(Asset).where(Asset.organization_id == org_id, Asset.id.in_(asset_ids))
        ).all():
            assets_map[a.id] = a

    sites_map = {
        s.id: s.name
        for s in db.scalars(select(Site).where(Site.organization_id == org_id)).all()
    }

    record(
        db,
        action="report.export_risks",
        organization_id=org_id,
        user_id=ctx.user.id,
        target_type="report",
        target_id="risks",
        metadata={
            "format": format,
            "count": len(findings),
            "site_id": str(site_id) if site_id else None,
        },
        ip_address=client_ip(request),
    )
    db.commit()

    date_tag = datetime.now(UTC).strftime("%Y%m%d")

    if format == "csv":
        buf = io.StringIO()
        buf.write("\ufeff")
        writer = csv.writer(buf)
        writer.writerow(
            [
                "rule_key",
                "title",
                "severity",
                "score",
                "confidence",
                "status",
                "asset_ip",
                "asset_name",
                "site_name",
                "what_observed",
                "why_important",
                "recommendation",
                "first_seen_at",
                "last_seen_at",
                "evidence_status",
                "observation_scope",
                "scoring_model_version",
                "evaluated_at",
                "score_contributions",
            ]
        )
        for f in findings:
            asset = assets_map.get(f.asset_id)
            ev = f.evidence or {}
            writer.writerow(
                [
                    f.rule_key,
                    f.title,
                    f.severity,
                    str(f.score),
                    f"{f.confidence:.2f}",
                    f.status,
                    asset.ip_address if asset and asset.ip_address else "",
                    (asset.name or asset.hostname) if asset else "",
                    sites_map.get(asset.site_id, "") if asset else "",
                    str(ev.get("what_observed", f.description)),
                    str(ev.get("why_important", "")),
                    f.recommendation,
                    f.first_seen_at.isoformat(),
                    f.last_seen_at.isoformat(),
                    evidence_status(f),
                    finding_scope(ev),
                    (ev.get("scoring") or {}).get("model_version", ""),
                    ev.get("evaluated_at", ""),
                    json.dumps(ev["score_breakdown"], ensure_ascii=False) if ev.get("score_breakdown") else "",
                ]
            )
        return Response(
            content=buf.getvalue().encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="factoryguard-risk-raporu-{date_tag}.csv"'
            },
        )

    # PDF üretimi (Yönetici Özeti + Teknik Bulgular)
    org_name = _org_name(db, org_id)
    open_findings = [f for f in findings if f.status in ("open", "investigating")]
    sev_counts = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    for f in open_findings:
        sev_counts[f.severity] = sev_counts.get(f.severity, 0) + 1
    max_score = max((f.score for f in open_findings), default=0)

    summary_lines = [
        f"Organizasyon: {org_name}",
        f"Rapor Tarihi (UTC): {datetime.now(UTC).strftime('%Y-%m-%d %H:%M')}",
        f"Toplam Bulgu: {len(findings)} | Aktif (Acik/Incelenen) Bulgu: {len(open_findings)}",
        f"En Yuksek Risk Puani: {max_score} / 100",
        (
            f"Aktif Ciddiyet Dagilimi: Kritik={sev_counts['critical']}, "
            f"Yuksek={sev_counts['high']}, Orta={sev_counts['medium']}, Dusuk={sev_counts['low']}"
        ),
        "Metodoloji: Risk puani (0-100) ile kanit guveni (0.0-1.0) birbirinden ayrilmistir. "
        "Dogrulanmamis surumlerde kesin CVE iddiasinda bulunulmaz.",
    ]

    finding_rows: list[str] = []
    for idx, f in enumerate(findings, start=1):
        asset = assets_map.get(f.asset_id)
        asset_str = (
            f"{asset.name or asset.hostname or asset.ip_address} ({asset.ip_address or '-'})"
            if asset
            else str(f.asset_id)
        )
        ev = f.evidence or {}
        what_obs = ev.get("what_observed") or f.description
        why_imp = ev.get("why_important") or "-"
        integrity = evidence_status(f)
        finding_rows.append(
            f"[{idx}] {f.title} [{f.rule_key}]\n"
            f"    Ciddiyet: {_CRIT_LABEL_TR.get(f.severity, f.severity)} | Risk Puani: {f.score}/100 "
            f"| Sezgisel kanit katsayisi: {f.confidence:.2f} | Durum: {_STATUS_LABEL_TR.get(f.status, f.status)}\n"
            f"    Model: {(ev.get('scoring') or {}).get('model_version', '-')} | Degerlendirme (UTC): {ev.get('evaluated_at', '-')}\n"
            f"    Kanit durumu: {integrity} | Kaynak: {finding_scope(ev)}\n"
            f"    Etkilenen Cihaz: {asset_str} | Fabrika: {sites_map.get(asset.site_id, '-') if asset else '-'}\n"
            f"    Ne Gozlendi: {what_obs}\n"
            f"    Neden Onemli: {why_imp}\n"
            f"    Onerilen Aksiyon: {f.recommendation}"
        )

    pdf_bytes = build_pdf_document(
        title="FactoryGuard Lite - Yonetici ve Teknik Risk Raporu",
        subtitle=f"{org_name} | Aciklanabilir OT Risk Bulgulari",
        summary_lines=summary_lines,
        sections=[("Detayli Teknik Bulgular ve Oneriler", finding_rows)],
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="factoryguard-risk-raporu-{date_tag}.pdf"'
        },
    )


_CEF_SEV_MAP = {"critical": 10, "high": 8, "medium": 5, "low": 2}


def _cef_escape(val: str) -> str:
    return (val or "").replace("\\", "\\\\").replace("|", "\\|").replace("=", "\\=").replace("\n", " ")


@router.get("/siem-cef")
def export_siem_cef_report(
    request: Request,
    db: DbSession,
    ctx: Tenant,
    site_id: uuid.UUID | None = None,
    status: str | None = None,
    severity: str | None = None,
    rule_key: str | None = None,
    scope: EvidenceScope = "all",
) -> Response:
    """Kurumsal SIEM / SOC (QRadar, Splunk, Sentinel, FortiSIEM) için CEF (Common Event Format) çıktısı."""
    org_id = ctx.organization_id
    stmt = (
        select(RiskFinding)
        .join(Asset, Asset.id == RiskFinding.asset_id)
        .where(RiskFinding.organization_id == org_id, current_finding_evidence())
    )
    if site_id is not None:
        stmt = stmt.where(Asset.site_id == site_id)
    if status:
        stmt = stmt.where(RiskFinding.status.in_(OPEN_FINDING_STATUSES) if status == "active" else RiskFinding.status == status)
    if scope != "all":
        stmt = stmt.where(finding_source() == scope)
    if scope == "sensor":
        stmt = stmt.where(operational_inventory())
    if severity:
        stmt = stmt.where(RiskFinding.severity == severity)
    if rule_key:
        stmt = stmt.where(RiskFinding.rule_key == rule_key)
    stmt = stmt.order_by(RiskFinding.score.desc(), RiskFinding.last_seen_at.desc())
    findings = list(db.scalars(stmt).all())

    asset_ids = list({f.asset_id for f in findings})
    assets_map: dict[uuid.UUID, Asset] = {}
    if asset_ids:
        for a in db.scalars(
            select(Asset).where(Asset.organization_id == org_id, Asset.id.in_(asset_ids))
        ).all():
            assets_map[a.id] = a

    record(
        db,
        action="report.export_siem_cef",
        organization_id=org_id,
        user_id=ctx.user.id,
        target_type="report",
        target_id="siem-cef",
        metadata={
            "format": "cef",
            "count": len(findings),
            "site_id": str(site_id) if site_id else None,
        },
        ip_address=client_ip(request),
    )
    db.commit()

    lines: list[str] = []
    for f in findings:
        asset = assets_map.get(f.asset_id)
        sev_int = _CEF_SEV_MAP.get(f.severity, 5)
        dst_ip = asset.ip_address if asset and asset.ip_address else "0.0.0.0"
        dhost = (asset.name or asset.hostname or "") if asset else ""
        ext = (
            f"dst={dst_ip} "
            f"dhost={_cef_escape(dhost)} "
            f"cn1Label=RiskScore cn1={f.score} "
            f"cfp1Label=Heuristic evidence coefficient cfp1={f.confidence:.2f} "
            f"cs1Label=Status cs1={f.status} "
            f"cs3Label=Observation source cs3={finding_scope(f.evidence)} "
            f"cs2Label=Recommendation cs2={_cef_escape(f.recommendation)} "
            f"rt={int(f.last_seen_at.timestamp() * 1000)}"
        )
        lines.append(
            f"CEF:0|FactoryGuard|Lite|0.1.0|{f.rule_key}|{_cef_escape(f.title)}|{sev_int}|{ext}"
        )

    date_tag = datetime.now(UTC).strftime("%Y%m%d")
    body = ("\n".join(lines) + ("\n" if lines else "")).encode("utf-8")
    return Response(
        content=body,
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="factoryguard-siem-{date_tag}.cef"'
        },
    )


class SiemPushRequest(BaseModel):
    mode: Literal["udp_syslog", "webhook"] = "udp_syslog"
    syslog_host: str | None = None
    syslog_port: int = 514
    webhook_url: str | None = None


class SiemPushOut(BaseModel):
    mode: str
    events_pushed: int
    target: str


@router.post("/push-siem", response_model=SiemPushOut)
def push_siem_alerts(
    body: SiemPushRequest,
    request: Request,
    db: DbSession,
    ctx: Tenant,
) -> SiemPushOut:
    """Açık risk bulgularını canlı olarak UDP Syslog (RFC 5424 + CEF) veya JSON Webhook üzerinden SIEM'e iletir."""
    import json as _json
    import socket as _socket
    import urllib.parse as _urlparse
    import urllib.request as _urlreq
    from fastapi import HTTPException, status as _st

    if not ctx.has_role("admin"):
        raise HTTPException(_st.HTTP_403_FORBIDDEN, "SIEM canlı aktarım için yönetici yetkisi gerekli")

    org_id = ctx.organization_id
    findings = list(
        db.scalars(
            select(RiskFinding)
            .join(Asset, Asset.id == RiskFinding.asset_id)
            .where(RiskFinding.organization_id == org_id, RiskFinding.status.in_(OPEN_FINDING_STATUSES),
                   current_finding_evidence(), finding_source() == "sensor", operational_inventory())
            .order_by(RiskFinding.score.desc())
            .limit(200)
        ).all()
    )
    asset_ids = list({f.asset_id for f in findings})
    assets_map = {
        a.id: a
        for a in (
            db.scalars(select(Asset).where(Asset.organization_id == org_id, Asset.id.in_(asset_ids))).all()
            if asset_ids
            else []
        )
    }

    cef_messages: list[str] = []
    for f in findings:
        asset = assets_map.get(f.asset_id)
        sev_int = _CEF_SEV_MAP.get(f.severity, 5)
        dst_ip = asset.ip_address if asset and asset.ip_address else "0.0.0.0"
        cef_messages.append(
            f"<134>1 {datetime.now(UTC).isoformat()} factoryguard - - - "
            f"CEF:0|FactoryGuard|Lite|0.2.0|{f.rule_key}|{_cef_escape(f.title)}|{sev_int}|"
            f"dst={dst_ip} cn1Label=RiskScore cn1={f.score} cs1Label=Status cs1={f.status}"
        )

    if body.mode == "udp_syslog":
        host = (body.syslog_host or "").strip()
        if not host or not (1 <= body.syslog_port <= 65535):
            raise HTTPException(_st.HTTP_422_UNPROCESSABLE_ENTITY, "Geçerli syslog_host ve syslog_port gerekli")
        try:
            with _socket.socket(_socket.AF_INET, _socket.SOCK_DGRAM) as sock:
                for msg in cef_messages:
                    sock.sendto(msg.encode("utf-8")[:2048], (host, body.syslog_port))
        except OSError as exc:
            raise HTTPException(_st.HTTP_502_BAD_GATEWAY, f"Syslog gönderim hatası: {exc}") from exc
        target = f"udp://{host}:{body.syslog_port}"
    else:
        url = (body.webhook_url or "").strip()
        parsed = _urlparse.urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise HTTPException(_st.HTTP_422_UNPROCESSABLE_ENTITY, "Geçerli bir http/https webhook_url gerekli")
        payload = _json.dumps(
            {
                "source": "FactoryGuard Lite",
                "organization_id": str(org_id),
                "sent_at": datetime.now(UTC).isoformat(),
                "events_count": len(cef_messages),
                "cef_events": cef_messages,
            }
        ).encode("utf-8")
        req = _urlreq.Request(url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
        try:
            with _urlreq.urlopen(req, timeout=8.0):
                pass
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(_st.HTTP_502_BAD_GATEWAY, f"Webhook gönderim hatası: {exc}") from exc
        target = url

    record(
        db,
        action="report.push_siem",
        organization_id=org_id,
        user_id=ctx.user.id,
        target_type="siem",
        metadata={"mode": body.mode, "target": target, "events_pushed": len(cef_messages)},
        ip_address=client_ip(request),
    )
    db.commit()
    return SiemPushOut(mode=body.mode, events_pushed=len(cef_messages), target=target)

