import json
from datetime import UTC, datetime

from sqlalchemy import func, select

from app.cli import main, seed_demo
from app.models import Asset, AssetVulnerability, AuditLog, Organization, RiskFinding, Site, VulnerabilityCatalog
from app.modules.risk_engine.posture import calculate_posture
from app.modules.risk_engine.service import evaluate_organization_risks
from app.modules.vulnerabilities.integrity import DEMO_ENTRY, INVALIDATION_KEY, LEGACY_CVE_ID


def make_asset(db, org, *, origin="operational", vendor="Fixture Lab", model="Test Controller"):
    site = Site(organization_id=org.id, name=f"Fixture {origin}", timezone="UTC")
    db.add(site)
    db.flush()
    now = datetime.now(UTC)
    asset = Asset(
        organization_id=org.id, site_id=site.id, ip_address="192.0.2.10", evidence_origin=origin,
        asset_type="plc", device_type="plc", vendor=vendor, model=model, is_verified=True,
        first_seen_at=now, last_seen_at=now,
    )
    db.add(asset)
    db.commit()
    return asset


def known_findings(db, asset):
    return list(db.scalars(select(RiskFinding).where(
        RiskFinding.asset_id == asset.id, RiskFinding.rule_key == "KNOWN_VULNERABILITY",
    ).execution_options(populate_existing=True)))


def test_demo_seed_and_known_wrong_catalog_are_separate(client, db, login):
    email, password = "seed-07d2a@example.com", "Local-fixture-only-1234"
    info = seed_demo(email=email, password=password, org_name="07D2A seed fixture")
    org = db.scalar(select(Organization).where(Organization.name == info["organization"]))
    headers = login(email, password=password, org_id=org.id)
    plc = db.scalar(select(Asset).where(Asset.organization_id == org.id, Asset.ip_address == "10.0.0.9"))
    catalog = db.scalars(select(VulnerabilityCatalog)).all()
    assert [row.cve_id for row in catalog] == [DEMO_ENTRY["cve_id"]]
    assert plc.evidence_origin == "demo" and plc.is_verified
    assert plc.model == "SIMATIC S7-1500" and not known_findings(db, plc)
    active = client.get(f"/api/v1/risks?asset_id={plc.id}&status=open", headers=headers).json()["items"]
    maximum = max((finding["score"] for finding in active), default=None)
    print(f"07D2A demo PLC maximum current score: {maximum}; rules: {[f['rule_key'] for f in active]}")
    assert {(finding["rule_key"], finding["score"]) for finding in active} == {
        ("UNEXPECTED_COMMUNICATION", 52), ("UNKNOWN_OT_ASSET", 50),
    }

    # Deliberately reproduce the rejected local catalog tuple, without adding a real feed entry.
    for product in ("SIMATIC S7-1500", "SIMATIC HMI Comfort"):
        response = client.post("/api/v1/vulnerabilities/catalog", headers=headers, json={
            **DEMO_ENTRY, "cve_id": LEGACY_CVE_ID, "vendor": "Siemens", "product": product, "version_exact": "2.9.2",
        })
        assert response.status_code == 422


def test_match_requires_confirmed_identity_and_preserves_demo_origin(client, db, make_org, make_user, login):
    org = make_org("Field confirmation fixture")
    email = "fields-07d2a@example.com"
    make_user(email, org=org)
    headers = login(email, org_id=org.id)
    asset = make_asset(db, org)
    demo = make_asset(db, org, origin="demo", vendor=DEMO_ENTRY["vendor"], model=DEMO_ENTRY["product"])
    db.add(VulnerabilityCatalog(**{**DEMO_ENTRY, "cve_id": "FG-TEST-IDENTITY", "vendor": asset.vendor, "product": asset.model}))
    db.add(VulnerabilityCatalog(**DEMO_ENTRY))
    db.commit()

    def patch(device, body):
        response = client.patch(f"/api/v1/assets/{device.id}", headers=headers, json=body)
        assert response.status_code == 200, response.text
        return response.json()

    current = patch(asset, {"verify_fields": ["vendor"]})
    assert current["field_evidence"]["model"]["source"] == "legacy"
    assert current["field_evidence"]["model"]["status"] == "unverified"
    assert not known_findings(db, asset)
    current = patch(asset, {"firmware_version": "1.0.0", "verify_fields": ["firmware_version"]})
    assert current["is_verified"] and current["field_evidence"]["model"]["status"] == "unverified"
    assert current["field_evidence"]["device_type"]["status"] == "unverified"
    assert not known_findings(db, asset)
    assert db.scalar(select(func.count()).select_from(AssetVulnerability)) == 0
    patch(asset, {"verify_fields": ["model"]})
    match, = known_findings(db, asset)
    assert match.confidence == 0.75 and match.status == "open"
    assert match.evidence["supporting_data"]["field_evidence"]["model"]["source"] == "legacy"
    patch(asset, {"unverify_fields": ["model"]})
    assert known_findings(db, asset)[0].status == "resolved"
    patch(asset, {"verify_fields": ["model"]})
    match, = known_findings(db, asset)
    assert match.status == "open"
    timeline = client.get(f"/api/v1/risks/{match.id}/history", headers=headers).json()["items"]
    assert timeline[0]["metadata"]["reason"] == "new_identity_confirmation_after_resolution"

    current = patch(demo, {"is_verified": True, "verify_fields": ["vendor", "model"]})
    assert current["evidence_origin"] == "demo"
    assert current["field_evidence"]["model"]["source"] == "demo"
    assert not known_findings(db, demo)
    patch(demo, {"firmware_version": "1.0.0", "verify_fields": ["firmware_version"]})
    match, = known_findings(db, demo)
    assert match.evidence["supporting_data"]["catalog_origin"] == "synthetic"
    assert match.evidence["supporting_data"]["asset_origin"] == "demo"
    patch(asset, {"vendor": demo.vendor, "model": demo.model, "verify_fields": ["vendor", "model"]})
    assert all(f.status != "open" for f in known_findings(db, asset))


def test_maintenance_dry_run_apply_repeat_and_rollback(client, db, make_org, make_user, login, capsys):
    org = make_org("Correction fixture")
    other = make_org("Separate organization")
    email = "maintenance-07d2a@example.com"
    make_user(email, org=org)
    headers = login(email, org_id=org.id)
    assets = [make_asset(db, org), make_asset(db, org, origin="unknown"), make_asset(db, other)]
    catalog = VulnerabilityCatalog(
        cve_id=LEGACY_CVE_ID, vendor="Siemens", product="SIMATIC S7-1500", version_exact="2.9.2",
        cvss=9.1, description="Existing user-entered record retained for explicit review.",
    )
    originals = []
    for index, asset in enumerate(assets):
        evidence = {"resolution_note": "Preserve user note", "score_breakdown": {"total": 65}}
        if index != 1:
            evidence["supporting_data"] = {"matched_vendor": "Siemens", "matched_model": "SIMATIC S7-1500"}
        originals.append(RiskFinding(
            organization_id=asset.organization_id, asset_id=asset.id, rule_key="KNOWN_VULNERABILITY", dedup_key=LEGACY_CVE_ID,
            title="Legacy record", description="Original decision", severity="high", score=65, confidence=0.95,
            recommendation="Original recommendation", evidence=evidence,
            first_seen_at=asset.first_seen_at, last_seen_at=asset.last_seen_at,
        ))
    db.add_all([catalog, *originals])
    db.flush()
    db.add(AuditLog(action="vulnerability.catalog_add", organization_id=org.id, target_id=str(catalog.id)))
    db.commit()

    assert calculate_posture(db, org.id).total_open == 0
    assert client.get("/api/v1/reports/summary", headers=headers).json()["risks"]["open_total"] == 0
    assert client.get("/api/v1/risks?status=open", headers=headers).json()["total"] == 0
    history = client.get("/api/v1/risks", headers=headers).json()["items"]
    assert {record["evidence_status"] for record in history} == {"invalid_catalog", "legacy_unconfirmed"}
    assert client.get(f"/api/v1/risks/{originals[2].id}", headers=headers).status_code == 404

    def run(*options):
        assert main(["review-legacy-catalog", "--organization-id", str(org.id), *options]) == 0
        return json.loads(capsys.readouterr().out)

    assert run()["findings"] == [str(originals[0].id)]
    db.refresh(originals[0])
    assert INVALIDATION_KEY not in originals[0].evidence
    assert run("--apply")["changed"] == 1
    assert run("--apply")["changed"] == 0
    assert run("--rollback")["findings"] == [str(originals[0].id)]
    db.refresh(originals[0])
    assert originals[0].evidence["resolution_note"] == "Preserve user note"
    assert originals[0].score == 65 and originals[0].status == "open"
    assert INVALIDATION_KEY in originals[0].evidence
    for untouched in originals[1:]:
        db.refresh(untouched)
        assert INVALIDATION_KEY not in untouched.evidence
    assert run("--rollback", "--apply")["changed"] == 1
    assert run("--rollback", "--apply")["changed"] == 0
    db.refresh(catalog)
    assert catalog.description == "Existing user-entered record retained for explicit review."
    audit = {item.action for item in db.scalars(select(AuditLog))}
    assert {"vulnerability.catalog_add", "catalog.integrity.annotate", "catalog.integrity.rollback"} <= audit
    db.refresh(originals[0])
    assert INVALIDATION_KEY not in originals[0].evidence
    evaluate_organization_risks(db, org.id)
    assert all(f.evidence.get("vulnerability_verification") is None for f in known_findings(db, assets[0]))
