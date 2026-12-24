"""Bilinen güvenlik açığı kataloğu yönetimi (`/api/v1/vulnerabilities`).

Katalog kayıtları `KNOWN_VULNERABILITY` kuralı tarafından yalnızca üretici (`vendor`), model (`product`)
ve tam firmware sürümü (`version_exact`) eşleştiğinde kullanılır.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.deps import AdminTenant, DbSession, Tenant, client_ip
from app.models import VulnerabilityCatalog
from app.modules.audit.service import record
from app.modules.risk_engine.service import evaluate_organization_risks
from app.modules.vulnerabilities.integrity import DEMO_ID_PREFIX, is_wrong_legacy_mapping

router = APIRouter(prefix="/vulnerabilities", tags=["vulnerabilities"])

NonEmptyStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class VulnerabilityCreate(BaseModel):
    cve_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=32)]
    cpe: str | None = Field(default=None, max_length=255)
    vendor: NonEmptyStr
    product: NonEmptyStr
    version_exact: NonEmptyStr
    cvss: float = Field(ge=0.0, le=10.0)
    description: str = Field(min_length=5, max_length=4000)
    recommendation: str | None = Field(default=None, max_length=4000)
    published_at: datetime | None = None


class VulnerabilityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    cve_id: str
    cpe: str | None
    vendor: str
    product: str
    version_exact: str
    cvss: float
    description: str
    recommendation: str | None
    published_at: datetime | None
    integrity_status: str = "current"


def _catalog_out(entry: VulnerabilityCatalog) -> VulnerabilityOut:
    result = VulnerabilityOut.model_validate(entry)
    if is_wrong_legacy_mapping(entry.cve_id, entry.vendor, entry.product):
        result.integrity_status = "invalid_catalog"
    elif entry.cve_id.startswith(DEMO_ID_PREFIX):
        result.integrity_status = "synthetic"
    return result


@router.get("/catalog", response_model=list[VulnerabilityOut])
def list_vulnerability_catalog(db: DbSession, _ctx: Tenant):
    return [_catalog_out(entry) for entry in db.scalars(select(VulnerabilityCatalog).order_by(VulnerabilityCatalog.cve_id))]


@router.post("/catalog", response_model=VulnerabilityOut, status_code=status.HTTP_201_CREATED)
def add_vulnerability_to_catalog(
    body: VulnerabilityCreate,
    request: Request,
    db: DbSession,
    ctx: AdminTenant,
):
    if is_wrong_legacy_mapping(body.cve_id, body.vendor, body.product):
        raise HTTPException(422, "Ürün eşleşmesi SSA-472454 ile çelişiyor")
    vuln = VulnerabilityCatalog(
        cve_id=body.cve_id.upper(),
        cpe=body.cpe,
        vendor=body.vendor,
        product=body.product,
        version_exact=body.version_exact,
        cvss=body.cvss,
        description=body.description,
        recommendation=body.recommendation,
        published_at=body.published_at,
    )
    db.add(vuln)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Bu CVE kimliği katalogda zaten mevcut") from None

    record(
        db,
        "vulnerability_catalog.create",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="vulnerability_catalog",
        target_id=vuln.id,
        metadata={"cve_id": vuln.cve_id, "vendor": vuln.vendor, "product": vuln.product, "version": vuln.version_exact},
        ip_address=client_ip(request),
    )
    db.commit()
    evaluate_organization_risks(db, ctx.organization_id)
    return _catalog_out(vuln)


_CURATED_ICS_KEV_FEED: list[dict[str, object]] = [
    {
        "cve_id": "CVE-2022-38465",
        "cpe": "cpe:2.3:o:siemens:simatic_s7-1200_firmware:*:*:*:*:*:*:*:*",
        "vendor": "Siemens AG",
        "product": "SIMATIC S7-1200",
        "version_exact": "<4.5.0",
        "cvss": 9.3,
        "description": "Siemens SIMATIC S7-1200/1500 CPU firmware içinde gömülü global private key nedeniyle korunan iletişim ve program bütünlüğünün aşılması (ICS-CERT ICSA-22-256-02).",
        "recommendation": "TIA Portal v17+ ve CPU Firmware v4.5.2+ sürümüne yükseltin; Port 102 erişimini yalnızca mühendislik istasyonlarıyla sınırlandırın.",
    },
    {
        "cve_id": "CVE-2020-15782",
        "cpe": "cpe:2.3:o:siemens:simatic_s7-1500_firmware:*:*:*:*:*:*:*:*",
        "vendor": "Siemens AG",
        "product": "SIMATIC S7-1500",
        "version_exact": "<2.9.2",
        "cvss": 8.1,
        "description": "SIMATIC S7-1500 bellek koruma aşımı nedeniyle uzaktan rastgele kod çalıştırma ve PLC çalışma döngüsü manipülasyonu.",
        "recommendation": "Firmware v2.9.2 veya üstüne güncelleyin ve PLC erişim koruma seviyesini etkinleştirin.",
    },
    {
        "cve_id": "CVE-2021-22681",
        "cpe": "cpe:2.3:o:rockwellautomation:controllogix_firmware:*:*:*:*:*:*:*:*",
        "vendor": "Rockwell Automation (Allen-Bradley)",
        "product": "ControlLogix 1756",
        "version_exact": "<=33.011",
        "cvss": 10.0,
        "description": "Studio 5000 Logix Designer ile ControlLogix denetleyiciler arasında kimlik doğrulama aşımı (CISA KEV).",
        "recommendation": "Denetleyici anahtarını RUN modunda kilitleyin ve CIP Security destekli firmware sürümüne yükseltin.",
    },
    {
        "cve_id": "CVE-2021-22779",
        "cpe": "cpe:2.3:o:schneider-electric:modicon_m340_firmware:*:*:*:*:*:*:*:*",
        "vendor": "Schneider Electric (Modicon)",
        "product": "Modicon M340",
        "version_exact": "<3.40",
        "cvss": 9.8,
        "description": "EcoStruxure Control Expert ve Modicon M340/M580 UMAS protokolünde kimlik doğrulama aşımı.",
        "recommendation": "Modicon M340 firmware v3.40+ sürümüne yükseltin ve Port 502 uygulama şifresini zorunlu kılın.",
    },
    {
        "cve_id": "CVE-2022-34151",
        "cpe": "cpe:2.3:o:omron:cj2m_firmware:*:*:*:*:*:*:*:*",
        "vendor": "Omron Corporation",
        "product": "CJ2M-CPU33",
        "version_exact": "<=2.14",
        "cvss": 8.8,
        "description": "Omron CJ/CS serisi PLC FINS protokolünde kimlik doğrulamasız bellek ve program okuma/yazma açığı.",
        "recommendation": "UDP/TCP 9600 FINS erişimini endüstriyel güvenlik duvarında yalnızca HMI IP adresiyle kısıtlayın.",
    },
    {
        "cve_id": "CVE-2022-40222",
        "cpe": "cpe:2.3:o:moxa:nport_5150a_firmware:*:*:*:*:*:*:*:*",
        "vendor": "Moxa Technologies",
        "product": "NPort 5150A",
        "version_exact": "<=1.6",
        "cvss": 8.2,
        "description": "Moxa NPort seri-Ethernet dönüştürücü web arayüzünde yetkisiz komut ve yapılandırma değişikliği.",
        "recommendation": "Moxa NPort firmware v1.7+ sürümüne yükseltin ve HTTP/Telnet yönetim arayüzlerini kapatın.",
    },
]


class KevSeedOut(BaseModel):
    inserted: int
    existing: int
    total_catalog: int


@router.post("/seed-kev", response_model=KevSeedOut)
def seed_curated_ics_kev(
    request: Request,
    db: DbSession,
    ctx: AdminTenant,
) -> KevSeedOut:
    """CISA KEV / ICS-CERT endüstriyel güvenlik açığı beslemesini (sürüm aralığı destekli) kataloğa yükler."""
    existing_cves = set(db.scalars(select(VulnerabilityCatalog.cve_id)).all())
    inserted = 0
    skipped = 0
    for item in _CURATED_ICS_KEV_FEED:
        cve_id = str(item["cve_id"]).upper()
        if cve_id in existing_cves:
            skipped += 1
            continue
        db.add(
            VulnerabilityCatalog(
                cve_id=cve_id,
                cpe=str(item["cpe"]),
                vendor=str(item["vendor"]),
                product=str(item["product"]),
                version_exact=str(item["version_exact"]),
                cvss=float(item["cvss"]),  # type: ignore[arg-type]
                description=str(item["description"]),
                recommendation=str(item["recommendation"]),
            )
        )
        inserted += 1

    record(
        db,
        "vulnerability_catalog.seed_kev",
        user_id=ctx.user.id,
        organization_id=ctx.organization_id,
        target_type="vulnerability_catalog",
        metadata={"inserted": inserted, "existing": skipped},
        ip_address=client_ip(request),
    )
    db.commit()
    evaluate_organization_risks(db, ctx.organization_id)
    total = len(db.scalars(select(VulnerabilityCatalog.id)).all())
    return KevSeedOut(inserted=inserted, existing=skipped, total_catalog=total)
