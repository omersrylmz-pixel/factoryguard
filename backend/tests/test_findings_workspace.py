from datetime import UTC, datetime, timedelta
from statistics import median
from time import perf_counter
from uuid import uuid4

from app.models import Asset, AssetObservation, RiskFinding, Sensor, Site


def test_scoped_filters_search_stable_pages_and_performance(client, db, make_org, make_user, login):
    org = make_org("Review fixtures")
    other = make_org("Other fixtures")
    make_user("viewer@sample.example", org, role="viewer")
    make_user("other@sample.example", other)
    viewer = login("viewer@sample.example")
    stranger = login("other@sample.example")
    when = datetime(2026, 1, 10, 12, tzinfo=UTC)

    def asset(name, ip, source="operational", organization=org):
        site = Site(organization_id=organization.id, name=f"Site {name}")
        db.add(site)
        db.flush()
        item = Asset(organization_id=organization.id, site_id=site.id, name=name, ip_address=ip,
                     asset_type="computer", evidence_origin=source, first_seen_at=when, last_seen_at=when)
        db.add(item)
        db.flush()
        observer = Sensor(organization_id=organization.id, site_id=site.id, name="Fixture observer", credential_fingerprint=uuid4().hex)
        db.add(observer)
        db.flush()
        db.add(AssetObservation(organization_id=organization.id, asset_id=item.id, sensor_id=observer.id,
                                provenance="sensor", source_integrity={"decision": "accepted_operational"}, observed_at=when, dedup_hash=uuid4().hex))
        return item

    src = asset("Test source", "192.0.2.1")
    dst = asset("Test destination", "192.0.2.2")
    demo = asset("Demo only", "192.0.2.3", "demo")
    foreign = asset("Test source", "192.0.2.4", organization=other)

    def finding(target, index, scope="sensor", evidence=None, when_seen=when):
        supporting_data = {
            "source_asset_id": str(src.id), "ip_address": src.ip_address, "source_ip": src.ip_address,
            "target_asset_id": str(dst.id), "target_ip": dst.ip_address,
            "communication_id": str(uuid4()), "target_port": 3389 if index % 2 == 0 else 502,
            "protocol": "rdp?" if index % 2 == 0 else "modbus", "protocol_confidence": "port_hint",
            "connection_count": 6, "is_baseline_approved": False,
            **({"remote_admin_service": "RDP"} if index % 2 == 0 else {}),
        } if evidence is None else evidence
        return RiskFinding(organization_id=target.organization_id, asset_id=target.id, dedup_key=str(index),
                           rule_key="UNAPPROVED_REMOTE_PATH", title="Stored observation 192.0.2.1 → 192.0.2.2",
                           description="Original technical text", recommendation="Review entry", severity="high",
                           score=52, confidence=0.6, status="open", first_seen_at=when_seen, last_seen_at=when_seen,
                           evidence={"observation_scope": scope, "source_admission": "profile_v1", "rule_id": "FG-RULE-004", "supporting_data": supporting_data})

    db.add_all([finding(dst, index) for index in range(1_000)])
    db.add_all([finding(demo, 1_001, "demo", {}), finding(demo, 1_002, "sensor", {}),
                finding(foreign, 1_003, "sensor", {}), finding(dst, 1_004, "historical", {}),
                finding(dst, 1_005, "unknown", {})])
    db.commit()
    endpoint = "/api/v1/risks"

    def search(query, headers=viewer):
        response = client.get(endpoint, params=query, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    baseline = search({"scope": "sensor", "limit": 20})
    assert baseline["total"] == 1_000 and len(baseline["items"]) == 20
    base_ids = [row["id"] for row in baseline["items"]]
    assert base_ids == sorted(base_ids)
    next_ids = [row["id"] for row in search({"scope": "sensor", "limit": 20, "offset": 20})["items"]]
    assert set(base_ids).isdisjoint(next_ids) and max(base_ids) < min(next_ids)
    assert search({"scope": "sensor"}, stranger)["total"] == 1
    assert search({"scope": "historical"})["total"] == search({"scope": "unknown"})["total"] == 1
    unconfirmed, = search({"scope": "demo"})["items"]
    assert unconfirmed["short_title"]["en"] == "Communication path review"
    assert unconfirmed["evidence"]["supporting_data"] == {}
    assert client.patch(f"{endpoint}/{base_ids[0]}/status", headers=viewer, json={"status": "resolved"}).status_code == 403

    filters = {"scope": "sensor", "status": "active", "protocol": "RDP?", "q": "remote management port",
               "device": str(src.id), "sort": "title", "language": "en", "direction": "asc", "limit": 20,
               "since": when.isoformat(), "before": (when + timedelta(days=1)).isoformat()}
    filtered = search(filters)
    assert filtered["total"] == 500 and len(filtered["items"]) == 20
    example = filtered["items"][0]
    assert example["title"] == "Stored observation 192.0.2.1 → 192.0.2.2"
    assert example["short_title"]["tr"] == "Uzak yönetim portu gözlemlendi"
    assert example["evidence"]["supporting_data"]["protocol_confidence"] == "port_hint"
    assert example["source_asset_name"] == "Test source"
    assert search({**filters, "q": "test source"})["total"] == 500
    assert search({**filters, "q": "%_"})["total"] == 0
    assert search({**filters, "before": when.isoformat()})["total"] == 0
    assert search({**filters, "device": "192.0.2.1"})["total"] == 500
    batches = [search({**filters, "limit": 200, "offset": offset})["items"] for offset in (0, 200, 400)]
    assert [len(batch) for batch in batches] == [200, 200, 100]
    assert len({row["id"] for batch in batches for row in batch}) == 500
    facets = client.get(endpoint + "/filters", params={"scope": "sensor"}, headers=viewer).json()
    assert facets["protocols"] == ["modbus", "rdp?"]
    assert {item["name"] for item in facets["devices"]} == {"Test source", "Test destination"}

    # Warm HTTP/DB timings on the same dataset, including authorization and response serialization.
    for label, query in (("list", {"scope": "sensor", "limit": 20}), ("combined filters", filters)):
        timings = []
        for _ in range(12):
            start = perf_counter()
            search(query)
            timings.append((perf_counter() - start) * 1000)
        print(f"07D4 {label}: n={len(timings)} median={median(timings):.1f}ms max={max(timings):.1f}ms")
