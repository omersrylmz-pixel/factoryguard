"""Catalog corrections and evidence requirements shared by matching and risk views."""

from sqlalchemy import func, or_

from app.models import RiskFinding

LEGACY_CVE_ID = "CVE-2023-28489"
LEGACY_WRONG_PRODUCTS = frozenset({"simatic s7-1500", "simatic hmi comfort"})
ADVISORY_URL = "https://cert-portal.siemens.com/productcert/html/ssa-472454.html"
DEMO_ID_PREFIX = "FG-DEMO-"
DEMO_ENTRY = {
    "cve_id": "FG-DEMO-001",
    "vendor": "FactoryGuard Demo Lab",
    "product": "Synthetic Controller",
    "version_exact": "1.0.0",
    "cvss": 5.0,
    "description": "Sentetik katalog örneği. Gerçek bir güvenlik açığı kaydı değildir.",
}
IDENTITY_MATCH_FIELDS = ("vendor", "model", "firmware_version")
VERIFIED_FIELDS = "verified_fields"
INVALIDATION_KEY = "catalog_invalidation"


def is_wrong_legacy_mapping(identifier: str, vendor: str, product: str) -> bool:
    return (
        identifier.strip().upper() == LEGACY_CVE_ID
        and vendor.strip().casefold() in {"siemens", "siemens ag"}
        and product.strip().casefold() in LEGACY_WRONG_PRODUCTS
    )


def has_wrong_legacy_evidence(finding: RiskFinding) -> bool:
    evidence = (finding.evidence or {}).get("supporting_data")
    return finding.rule_key == "KNOWN_VULNERABILITY" and isinstance(evidence, dict) and is_wrong_legacy_mapping(
        finding.dedup_key, str(evidence.get("matched_vendor") or ""), str(evidence.get("matched_model") or ""),
    )


def evidence_status(finding: RiskFinding) -> str:
    if finding.rule_key != "KNOWN_VULNERABILITY":
        return "current"
    evidence = finding.evidence or {}
    if INVALIDATION_KEY in evidence or has_wrong_legacy_evidence(finding):
        return "invalid_catalog"
    if evidence.get("vulnerability_verification") != VERIFIED_FIELDS:
        return "legacy_unconfirmed"
    return "current"


def current_finding_evidence():
    """Keep old evidence readable while excluding it from operational counts."""
    return or_(
        RiskFinding.rule_key != "KNOWN_VULNERABILITY",
        (
            (func.coalesce(RiskFinding.evidence["vulnerability_verification"].astext, "") == VERIFIED_FIELDS)
            & ~RiskFinding.evidence.has_key(INVALIDATION_KEY)
        ),
    )
