"""100 puanlık açıklanabilir OT risk puanlama modeli birim testleri."""
from __future__ import annotations

from app.modules.risk_engine.scoring import (
    DEFAULT_WEIGHTS,
    calculate_risk_score,
    score_to_severity,
)


def test_severity_thresholds():
    assert score_to_severity(0) == "low"
    assert score_to_severity(24) == "low"
    assert score_to_severity(25) == "medium"
    assert score_to_severity(49) == "medium"
    assert score_to_severity(50) == "high"
    assert score_to_severity(74) == "high"
    assert score_to_severity(75) == "critical"
    assert score_to_severity(100) == "critical"


def test_maximum_critical_score_and_breakdown_invariant():
    res = calculate_risk_score(
        asset_criticality="critical",
        network_exposure_ratio=1.0,
        verified_vuln_cvss=10.0,
        has_unexpected_behavior=True,
        has_inventory_gap=True,
    )
    assert res.score == 100
    assert res.severity == "critical"
    assert res.breakdown["production_criticality"] == DEFAULT_WEIGHTS.production_criticality_max
    assert res.breakdown["network_exposure"] == DEFAULT_WEIGHTS.network_exposure_max
    assert res.breakdown["verified_vulnerability"] == DEFAULT_WEIGHTS.verified_vulnerability_max
    assert res.breakdown["unexpected_behavior"] == DEFAULT_WEIGHTS.unexpected_behavior_max
    assert res.breakdown["inventory_gap"] == DEFAULT_WEIGHTS.inventory_gap_max
    component_sum = (
        res.breakdown["production_criticality"]
        + res.breakdown["network_exposure"]
        + res.breakdown["verified_vulnerability"]
        + res.breakdown["unexpected_behavior"]
        + res.breakdown["inventory_gap"]
    )
    assert component_sum == res.breakdown["total"] == res.score


def test_clamping_and_partial_cvss_scoring():
    res = calculate_risk_score(
        asset_criticality="low",
        network_exposure_ratio=2.5,  # >1.0 must clamp to 1.0
        verified_vuln_cvss=8.0,
        has_unexpected_behavior=False,
        has_inventory_gap=False,
    )
    assert res.breakdown["production_criticality"] == 8
    assert res.breakdown["network_exposure"] == 25
    assert res.breakdown["verified_vulnerability"] == 20
    assert res.score == 53
    assert res.severity == "high"


def test_negative_inputs_and_unknown_criticality_fallback():
    res = calculate_risk_score(
        asset_criticality="unrecognized",
        network_exposure_ratio=-0.4,
        verified_vuln_cvss=0.0,
    )
    assert res.breakdown["production_criticality"] == 15
    assert res.breakdown["network_exposure"] == 0
    assert res.breakdown["verified_vulnerability"] == 0
    assert res.score == 15
    assert res.severity == "low"
