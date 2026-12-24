from datetime import UTC, datetime, timedelta

import pytest

from tests.conftest import live_payload
from app.models import Asset, Site
from app.modules.risk_engine.posture import grade_for_score
from app.modules.sensors import telemetry
from tests.test_phase12_fleet_async_and_sso import _build_modbus_read_pcap

START = datetime(2026, 12, 15, 10, tzinfo=UTC)


@pytest.fixture
def scene(client, db, make_org, make_user, login, monkeypatch):
    clock = [START]
    monkeypatch.setattr(telemetry, "utc_now", lambda: clock[0])
    org = make_org("Task 01")
    make_user("task01@example.com", org=org, role="owner")
    headers = login("task01@example.com", org_id=org.id)
    site = Site(name="Scope A", organization_id=org.id)
    empty = Site(name="Scope B", organization_id=org.id)
    db.add_all([site, empty])
    db.commit()
    return org, site, empty, headers, clock


def request_json(client, method, path, headers, *, expected=200, **kwargs):
    response = client.request(method, f"/api/v1/{path}", headers=headers, **kwargs)
    assert response.status_code == expected, response.text
    return response.json()


def enroll(client, site, headers):
    return request_json(client, "POST", "sensors/enroll", headers, expected=201,
                        json={"site_id": str(site.id), "name": "Test sensor", "source_profile": "live_zeek"})


@pytest.mark.parametrize(("score", "grade"), [(100,"A"),(90,"A"),(89,"B"),(75,"B"),(74,"C"),
                                             (60,"C"),(59,"D"),(40,"D"),(39,"F"),(0,"F")])
def test_grade_boundaries(score, grade):
    assert grade_for_score(score) == grade


def test_empty_scopes_and_heartbeat_without_observation(client, scene):
    org, site, empty, headers, clock = scene
    assert request_json(client, "GET", "sensors", headers) == []
    for suffix in ("", f"?site_id={empty.id}"):
        empty_posture = request_json(client, "GET", f"risks/posture{suffix}", headers)
        assert empty_posture["evidence_status"] == "insufficient_data"
        assert empty_posture["evidence_reason"] == "no_assets"
        assert empty_posture["health_score"] is empty_posture["verified_asset_ratio"] is empty_posture["grade"] is None
        assert empty_posture["projections"] == {}

    sensor = enroll(client, site, headers)
    assert sensor["is_connected"] is False
    assert sensor["observation_status"] == "no_observations"
    sensor_headers = {"X-Sensor-Token": sensor["sensor_token"]}
    heartbeat = request_json(client, "POST", "sensors/heartbeat", sensor_headers)
    assert heartbeat["is_connected"] is True
    assert heartbeat["last_heartbeat_at"] == heartbeat["last_contact_at"]
    assert heartbeat["last_observation_at"] is heartbeat["last_ingested_at"] is None
    assert heartbeat["observation_status"] == "no_observations"

    clock[0] += timedelta(seconds=heartbeat["offline_threshold_seconds"] + 1)
    offline = request_json(client, "GET", f"sensors/{sensor['id']}/health", headers)
    assert offline["connectivity_status"] == "offline"
    fleet = request_json(client, "GET", f"organizations/{org.id}/fleet-overview", headers)
    assert fleet["average_health_score"] is None
    assert all(s["grade"] is s["verified_pct"] is None for s in fleet["sites"])


def test_historical_demo_and_fresh_observation_do_not_share_a_clock(client, scene):
    org, site, empty, headers, clock = scene
    sensor = enroll(client, site, headers)
    sensor_headers = {"X-Sensor-Token": sensor["sensor_token"]}
    capture = _build_modbus_read_pcap("10.20.1.10", "10.20.1.50")

    request_json(client, "POST", f"sensors/{sensor['id']}/analyze-stream?filename=history.pcap", headers,
                 content=capture)
    historical = request_json(client, "GET", f"sensors/{sensor['id']}", headers)
    assert historical["observation_status"] == "historical"
    assert historical["last_ingestion_source"] == "historical"
    assert datetime.fromisoformat(historical["last_ingested_at"]) == START
    assert datetime.fromisoformat(historical["last_observation_at"]) < START - timedelta(days=1)
    assert historical["last_heartbeat_at"] is historical["last_contact_at"] is None
    assert historical["is_connected"] is False
    assert {row["provenance"] for row in request_json(client, "GET", "communications/graph", headers)["edges"]} == {"historical"}
    old_posture = request_json(client, "GET", "risks/posture", headers)
    assert old_posture["evidence_reason"] == "no_assets"
    assert old_posture["scope_asset_count"] == 0
    assert old_posture["health_score"] is None

    demo = enroll(client, empty, headers)
    request_json(client, "POST", f"sensors/{demo['id']}/analyze-upload", headers, json={"sample": "lab-basic"})
    demo_detail = request_json(client, "GET", f"sensors/{demo['id']}", headers)
    assert demo_detail["observation_status"] == "demo"
    assert demo_detail["last_observation_at"] is None
    graph = request_json(client, "GET", f"communications/graph?site_id={empty.id}", headers)
    assert {row["provenance"] for row in graph["edges"]} == {"demo"}

    fresh = {"observed_at": START.isoformat(), "device": {"ip": "10.20.1.10"}}
    request_json(client, "POST", "ingest/observations", sensor_headers, json={"observations": [fresh]})
    detail = request_json(client, "GET", f"sensors/{sensor['id']}", headers)
    assert detail["last_ingestion_source"] == "unknown"
    assert detail["last_sensor_observation_at"] is None
    assert request_json(client, "GET", "risks/posture", headers)["health_score"] is None
    clock[0] += timedelta(seconds=1)
    fresh["observed_at"] = clock[0].isoformat()
    request_json(client, "POST", "ingest/batches", sensor_headers, json=live_payload({"observations": [fresh]}))
    site_posture = request_json(client, "GET", f"risks/posture?site_id={site.id}", headers)
    assert site_posture["evidence_status"] == "ready"
    assert site_posture["health_score"] is not None and site_posture["grade"] == grade_for_score(site_posture["health_score"])
    penalties = site_posture["penalty_breakdown"]
    assert site_posture["health_score"] == max(0, 100 - sum(penalties.values()))
    assert site_posture["projections"]["verify"]["health_score"] == max(0, 100 - sum(penalties.values()) + penalties["unverified_inventory_penalty"])

    fleet = request_json(client, "GET", f"organizations/{org.id}/fleet-overview", headers)
    dashboard_posture = request_json(client, "GET", "risks/posture", headers)
    assert dashboard_posture == fleet["posture"]
    matching_site = next(item for item in fleet["sites"] if item["site_id"] == str(site.id))
    assert {key: matching_site[key] for key in site_posture} == site_posture
    assert fleet["scored_sites"] == 1

    fresh_status = request_json(client, "GET", f"sensors/{sensor['id']}", headers)
    assert fresh_status["observation_status"] == "fresh" and fresh_status["is_connected"] is True
    clock[0] += timedelta(seconds=fresh_status["observation_freshness_seconds"] + 1)
    request_json(client, "POST", "sensors/heartbeat", sensor_headers)
    stale_status = request_json(client, "GET", f"sensors/{sensor['id']}", headers)
    assert stale_status["observation_status"] == "stale" and stale_status["is_connected"] is True
    stale = request_json(client, "GET", "risks/posture", headers)
    assert stale["evidence_status"] == "stale" and stale["health_score"] is stale["grade"] is None


def test_inventory_totals_do_not_depend_on_page_and_respect_scope(client, db, make_org, scene):
    org, site, second, headers, _ = scene
    other_org = make_org("Other tenant")
    other_site = Site(name="Other tenant site", organization_id=other_org.id)
    db.add(other_site)
    db.flush()
    for index in range(240):
        db.add(Asset(organization_id=org.id, site_id=site.id, ip_address=f"10.0.0.{index + 1}",
                     name="Bench", asset_type="plc" if index < 40 else "computer",
                     is_verified=index % 2 == 0, first_seen_at=START, last_seen_at=START))
    for tenant, asset_site in ((org, second), (other_org, other_site)):
        db.add(Asset(organization_id=tenant.id, site_id=asset_site.id, ip_address="10.1.1.1", name="Other",
                     first_seen_at=START, last_seen_at=START))
    db.commit()

    first = request_json(client, "GET", f"assets?site_id={site.id}&limit=200", headers)
    last = request_json(client, "GET", f"assets?site_id={site.id}&limit=200&offset=200", headers)
    assert (len(first["items"]), len(last["items"])) == (200, 40)
    assert first["counts"] == last["counts"] == {"total": 240, "verified": 120, "unverified": 120, "industrial": 40}
    filtered = request_json(client, "GET", "assets?asset_type=plc&is_verified=false&q=Bench&limit=3", headers)
    assert filtered["counts"] == {"total": 20, "verified": 0, "unverified": 20, "industrial": 20}
    summary = request_json(client, "GET", f"reports/summary?site_id={site.id}", headers)["assets"]
    assert {key: summary[key] for key in first["counts"]} == first["counts"]
    assert request_json(client, "GET", "assets?limit=1", headers)["total"] == 241
    assert request_json(client, "GET", f"assets?site_id={second.id}", headers)["total"] == 1
    assert request_json(client, "GET", f"assets?site_id={other_site.id}", headers)["total"] == 0
    assert request_json(client, "GET", f"risks/posture?site_id={other_site.id}", headers)["evidence_reason"] == "no_assets"
