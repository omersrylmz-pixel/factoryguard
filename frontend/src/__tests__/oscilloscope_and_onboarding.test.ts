import { describe, expect, it } from "vitest";
import { buildFleetCsvRows } from "../components/dashboard/MultiSiteFleetCard";
import { computeOnboardingProgress } from "../components/dashboard/OnboardingWizard";
import type { CommunicationEdge } from "../types/api";
import { buildTelemetryWaveform } from "../utils/telemetryWaveform";

function makeFlow(overrides: Partial<CommunicationEdge> = {}): CommunicationEdge {
  return {
    id: "flow-1",
    site_id: "site-1",
    source_asset_id: "src-1",
    source_ip: "10.0.0.8",
    source_label: "HMI-01",
    source_type: "hmi",
    target_asset_id: "dst-1",
    target_ip: "10.0.0.9",
    target_label: "PLC-01",
    target_type: "plc",
    protocol: "modbus",
    protocol_confidence: "observed",
    source_port: 50000,
    target_port: 502,
    connection_count: 120,
    first_seen_at: "2026-12-13T00:00:00Z",
    last_seen_at: "2026-12-13T00:05:00Z",
    cross_zone: false,
    is_baseline_approved: false,
    ...overrides,
  };
}

describe("Data-Driven SPAN Telemetry Waveform (telemetryWaveform.ts)", () => {
  it("renders a flat zero-signal baseline when no flows are observed", () => {
    const wave = buildTelemetryWaveform([], "ALL");
    expect(wave.totalFlows).toBe(0);
    expect(wave.totalSessions).toBe(0);
    expect(wave.markers).toHaveLength(0);
    expect(wave.ch1Path).toBe("M 0 124 L 680 124");
    expect(wave.ch2Path).toBe("M 0 124 L 680 124");
    expect(wave.modeLabel).toBe("0 SESSIONS OBSERVED");
  });

  it("plots real session volumes and baseline approval ratios from observed flows", () => {
    const flows = [
      makeFlow({ id: "f1", protocol: "modbus", connection_count: 200, is_baseline_approved: true }),
      makeFlow({
        id: "f2",
        protocol: "s7comm",
        connection_count: 100,
        is_baseline_approved: false,
        first_seen_at: "2026-12-13T00:02:00Z",
      }),
    ];
    const allWave = buildTelemetryWaveform(flows, "ALL");
    expect(allWave.totalFlows).toBe(2);
    expect(allWave.totalSessions).toBe(300);
    expect(allWave.approvedSessions).toBe(200);
    expect(allWave.approvalPct).toBe(67);
    expect(allWave.markers.length).toBeGreaterThan(0);

    const s7Wave = buildTelemetryWaveform(flows, "S7COMM");
    expect(s7Wave.totalFlows).toBe(1);
    expect(s7Wave.totalSessions).toBe(100);
    expect(s7Wave.approvalPct).toBe(0);
  });
});

describe("3-Step First-Run Onboarding Wizard Progress", () => {
  it("detects fresh empty database and tracks step completion accurately", () => {
    const empty = computeOnboardingProgress({
      sitesCount: 0,
      sensorsCount: 0,
      totalAssets: 0,
      verifiedCount: 0,
      totalFlows: 0,
      approvedFlowsCount: 0,
    });
    expect(empty.isFreshEmptyDb).toBe(true);
    expect(empty.completedSteps).toBe(0);
    expect(empty.allComplete).toBe(false);

    const ready = computeOnboardingProgress({
      sitesCount: 1,
      sensorsCount: 1,
      totalAssets: 12,
      verifiedCount: 12,
      totalFlows: 18,
      approvedFlowsCount: 18,
    });
    expect(ready.isFreshEmptyDb).toBe(false);
    expect(ready.completedSteps).toBe(3);
    expect(ready.progressPct).toBe(100);
    expect(ready.allComplete).toBe(true);
  });
});

describe("Multi-Site Fleet CSV Row Formatter", () => {
  it("formats site fleet posture metrics into ordered tabular CSV rows", () => {
    const rows = buildFleetCsvRows([
      {
        site_id: "s-1",
        site_name: "Gebze Rafineri DCS",
        industry: "Petrokimya",
        timezone: "Europe/Istanbul",
        total_assets: 48,
        verified_assets: 44,
        verified_pct: 92,
        sensors_total: 2,
        sensors_online: 2,
        open_critical: 0,
        open_high: 1,
        open_total: 3,
        health_score: 88,
        grade: "A",
      },
    ]);
    expect(rows).toEqual([
      [
        "Gebze Rafineri DCS",
        "Petrokimya",
        "Europe/Istanbul",
        "A",
        88,
        44,
        48,
        92,
        2,
        2,
        0,
        1,
        3,
      ],
    ]);
  });
});
