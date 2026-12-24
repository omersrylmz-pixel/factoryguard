import csv
import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from alembic import command
from sqlalchemy import select

from app.asset_taxonomy import DEVICE_TYPES, hostname_device_type
from app.models import Asset, Sensor
from app.models.asset import ASSET_TYPES
from app.modules.ingestion.schemas import DeviceInfo, ObservationIn
from app.modules.ingestion.service import ingest_bundle
from tests.conftest import _alembic_cfg, live_payload


@pytest.fixture
def catalog_scene(client, make_org, make_user, login):
    org = make_org("Taxonomy fixture")
    other = make_org("Outside taxonomy fixture")
    make_user("owner@taxonomy-fixture.com", org, role="owner")
    make_user("viewer@taxonomy-fixture.com", org, role="viewer")
    make_user("owner@outside-fixture.com", other, role="owner")
    owner = login("owner@taxonomy-fixture.com", org_id=org.id)
    viewer = login("viewer@taxonomy-fixture.com", org_id=org.id)
    outsider = login("owner@outside-fixture.com", org_id=other.id)
    sites = []
    for industry in ("textile", "water_wastewater"):
        result = client.post("/api/v1/sites", headers=owner, json={"name": f"Synthetic {industry}", "industry": industry})
        assert result.status_code == 201, result.text
        sites.append(result.json())
    return owner, viewer, outsider, sites


def load_csv(client, owner, site, csv_body):
    response = client.post("/api/v1/assets/import", headers=owner, json={"site_id": site["id"], "csv_content": csv_body})
    assert response.status_code == 200, response.text
    return response.json()


def list_assets(client, owner, **params):
    response = client.get("/api/v1/assets", headers=owner, params=params)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_catalog_storage_filters_and_report_keep_legacy_projection(client, catalog_scene):
    owner, viewer, _, (site, _) = catalog_scene
    taxonomy = client.get("/api/v1/assets/taxonomy", headers=viewer).json()
    assert len(taxonomy["types"]) == 23
    assert {row["legacy_type"] for row in taxonomy["types"]} == set(ASSET_TYPES)
    data = "name,ip,device_type\n" + "".join(f"{kind},10.10.1.{i},{kind}\n" for i, kind in enumerate(DEVICE_TYPES, 1))
    assert load_csv(client, owner, site, data)["created"] == len(DEVICE_TYPES)
    rows = {row["device_type"]: row for row in list_assets(client, owner, site_id=site["id"])}
    assert {key: row["asset_type"] for key, row in rows.items()} == {key: kind.legacy_type for key, kind in DEVICE_TYPES.items()}
    assert rows["rtu"]["is_verified"] is False
    assert rows["rtu"]["purdue_level"].startswith("Belirsiz")
    assert rows["rtu"]["field_evidence"]["device_type"]["source"] == "csv"
    assert [row["device_type"] for row in list_assets(client, owner, device_type="historian")] == ["historian"]
    assert {row["device_type"] for row in list_assets(client, owner, asset_type="server")} == {"server", "historian"}
    summary = client.get("/api/v1/reports/summary", headers=owner).json()["assets"]
    assert summary["by_type"]["server"] == 2
    assert summary["by_device_type"]["historian"] == 1
    old_csv = client.get("/api/v1/reports/inventory", headers=owner).text.lstrip("\ufeff")
    assert "device_type" not in next(csv.reader(io.StringIO(old_csv)))
    new_csv = client.get("/api/v1/reports/inventory?include_intelligence=true&device_type=historian", headers=owner).text.lstrip("\ufeff")
    exported = list(csv.DictReader(io.StringIO(new_csv)))
    assert [(row["asset_type"], row["device_type"], row["device_type_source"]) for row in exported] == [("server", "historian", "csv")]


def test_independent_verification_and_permissions(client, catalog_scene):
    owner, viewer, outsider, (site, sibling) = catalog_scene
    assert load_csv(client, owner, site, "name,ip,is_verified\nUnidentified,10.1.2.3,false\n")["created"] == 1
    row, = list_assets(client, owner, site_id=site["id"])
    assert row["device_type"] is None and row["asset_type"] == "unknown_device"
    path = f"/api/v1/assets/{row['id']}"
    edit = {"device_type": "plc", "form_factor": "compact", "vendor": "Fixture Vendor", "model_family": "Fixture series", "verify_fields": ["device_type"]}
    assert client.patch(path, headers=viewer, json=edit).status_code == 403
    assert client.patch(path, headers=outsider, json=edit).status_code == 404
    assert list_assets(client, owner, site_id=sibling["id"], device_type="plc") == []
    assert client.patch(path, headers=owner, json={"device_type": "blower"}).status_code == 422
    assert client.patch(path, headers=owner, json={"form_factor": "green"}).status_code == 422
    result = client.patch(path, headers=owner, json=edit)
    assert result.status_code == 200, result.text
    asset = result.json()
    assert asset["is_verified"] is False and asset["firmware_version"] is None
    assert asset["field_evidence"]["device_type"]["status"] == "verified"
    assert asset["field_evidence"]["vendor"]["status"] == "unverified"
    assert client.patch(path, headers=owner, json={"verify_fields": ["firmware_version"]}).status_code == 422
    assert client.patch(path, headers=owner, json={"asset_type": "hmi"}).status_code == 409
    blocker = load_csv(client, owner, site, "ip,device_type\n10.1.2.3,hmi\n")
    assert blocker["updated"] == 0 and blocker["errors"][0]["row"] == 2
    result = client.patch(path, headers=owner, json={"device_type": "rtu"}).json()
    assert result["field_evidence"]["device_type"]["status"] == "unverified"
    assert result["field_evidence"]["device_type"]["source"] == "manual"


def test_hostname_hints_and_conflicts_preserve_confirmed_identity(client, catalog_scene, monkeypatch):
    owner, _, _, (site, _) = catalog_scene
    sensor = client.post("/api/v1/sensors/enroll", headers=owner, json={"site_id": site["id"], "name": "fixture-sensor", "source_profile": "live_zeek"}).json()
    headers = {"X-Sensor-Token": sensor["sensor_token"]}
    now = datetime.now(UTC)

    def observe(records, at):
        from app.modules.sensors import telemetry
        monkeypatch.setattr(telemetry, 'utc_now', lambda: at)
        response = client.post("/api/v1/ingest/batches", headers=headers, json=live_payload({"observations": [
            {"observed_at": at.isoformat(), "device": {"ip": ip, "hostname": name}, "evidence": {"observed_protocols": ["modbus"]}}
            for ip, name in records
        ]}))
        assert response.status_code == 200, response.text

    observe([(f"10.2.1.{i}", name) for i, name in enumerate((
        "rtu-cell", "historian-line", "gw-line", "gateway-line", "router-line", "firewall-line", "panel-office", "scada-historian-line"
    ), 1)], now)
    rows = {row["hostname"]: row for row in list_assets(client, owner, site_id=site["id"])}
    assert [rows[name]["device_type"] for name in ("rtu-cell", "historian-line", "gw-line", "gateway-line", "router-line", "firewall-line")] == [
        "rtu", "historian", "industrial_gateway", "industrial_gateway", "router", "firewall",
    ]
    assert all(rows[name]["device_type"] is None for name in ("panel-office", "scada-historian-line"))
    assert hostname_device_type("fw03-stage") == "firewall"
    assert rows["rtu-cell"]["vendor"] is None and rows["rtu-cell"]["asset_type"] == "unknown_device"
    endpoint = f"/api/v1/assets/{rows['rtu-cell']['id']}"
    edit = client.patch(endpoint, headers=owner, json={"vendor": "Fixture", "verify_fields": ["device_type", "vendor"]})
    assert edit.status_code == 200, edit.text
    observe([("10.2.1.1", "plc-conflicting-02")], now + timedelta(seconds=1))
    observe([("10.2.1.1", "plc-conflicting-02")], now + timedelta(seconds=2))
    result = client.get(endpoint, headers=owner).json()
    assert result["device_type"] == "rtu" and result["vendor"] == "Fixture"
    assert result["field_evidence"]["device_type"]["status"] == "verified"
    assert result["field_evidence"]["device_type"]["source"] == "sensor"
    assert [item["candidate"] for item in result["classification_conflicts"]] == ["plc"]
    assert result["functional_role"] is None


def test_industry_never_changes_device_identity(client, catalog_scene):
    owner, _, _, (textile, water) = catalog_scene
    header = "name,ip,device_type,model,vendor,form_factor,functional_role,production_line,process_description,installation_location\n"
    for site, ip, role in ((textile, "10.3.1.1", "Loom speed"), (water, "10.3.2.1", "Pump sequencing")):
        assert load_csv(client, owner, site, header + f"PLC,{ip},plc,PX-20,Fixture,modular,{role},Line A,Batch process,Cabinet 2\n")["created"] == 1
    a, = list_assets(client, owner, site_id=textile["id"])
    b, = list_assets(client, owner, site_id=water["id"])
    assert textile["industry"] != water["industry"]
    assert all(a[key] == b[key] for key in ("device_type", "asset_type", "model", "vendor", "form_factor"))
    assert a["functional_role"] != b["functional_role"]


def test_demo_keeps_its_field_source_after_operational_evidence(client, db, catalog_scene):
    owner, _, _, (site, _) = catalog_scene
    sensor_out = client.post("/api/v1/sensors/enroll", headers=owner, json={"site_id": site["id"], "name": "fixture-demo", "source_profile": "live_zeek"}).json()
    sensor = db.scalar(select(Sensor).where(Sensor.id == uuid.UUID(sensor_out["id"])))
    now = datetime.now(UTC)
    ip = "10.4.1.7"
    ingest_bundle(db, sensor, [ObservationIn(observed_at=now, device=DeviceInfo(ip=ip, hostname="rtu-demo"))], [], source="demo")
    db.commit()
    row, = list_assets(client, owner, site_id=site["id"])
    assert row["evidence_origin"] == "demo"
    assert row["field_evidence"]["device_type"]["source"] == "demo"
    assert client.patch(f"/api/v1/assets/{row['id']}", headers=owner, json={"verify_fields": ["device_type"]}).status_code == 200
    db.expire_all()
    ingest_bundle(db, sensor, [ObservationIn(observed_at=now - timedelta(days=8), device=DeviceInfo(ip=ip, hostname="plc-from-file"))], [], source="historical")
    db.commit()
    historical, = list_assets(client, owner, site_id=site["id"])
    assert historical["evidence_origin"] == "demo" and historical["field_evidence"]["device_type"]["source"] == "demo"
    db.expire_all()
    ingest_bundle(db, sensor, [ObservationIn(observed_at=datetime.now(UTC), device=DeviceInfo(ip=ip, hostname="plc-operational"))], [], source="sensor",
                  authenticated_sensor=True, input_method="zeek_watch", batch_id="operational-demo-fixture",
                  capture_id="operational-demo-fixture")
    db.commit()
    row, = list_assets(client, owner, site_id=site["id"])
    assert row["evidence_origin"] == "operational" and row["device_type"] == "rtu"
    assert row["field_evidence"]["device_type"]["source"] == "demo"
    result = load_csv(client, owner, site, f"ip,device_type,evidence_origin\n{ip},hmi,demo\n")
    assert result["updated"] == 0 and result["errors"]


def test_populated_legacy_migration_preserves_values_without_confirming_new_fields(client, db, catalog_scene):
    owner, _, _, (site, _) = catalog_scene
    result = load_csv(client, owner, site, "name,ip,asset_type,vendor,model,firmware,is_verified\nLegacy,10.5.1.1,plc,Fixture,Old device,1.2,true\n")
    assert result["created"] == 1
    cfg = _alembic_cfg()
    db.close()
    command.downgrade(cfg, "b723f480cd19")
    command.upgrade(cfg, "head")
    row, = list_assets(client, owner, site_id=site["id"])
    assert (row["asset_type"], row["is_verified"], row["model"], row["firmware_version"]) == ("plc", True, "Old device", "1.2")
    assert row["device_type"] is None and row["form_factor"] is None
    assert row["field_evidence"]["firmware_version"] == {"source": "legacy", "status": "unverified", "recorded_at": None,
                                                          "recorded_by": None, "evidence_key": None, "verified_at": None, "verified_by": None}
