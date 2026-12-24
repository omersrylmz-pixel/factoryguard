import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import SensorsPage, { QueueReport } from "../pages/SensorsPage";
import RisksPage, { ruleCatalogPresentation } from "../pages/RisksPage";
import { buildFleetCsvRows } from "../components/dashboard/MultiSiteFleetCard";
import type { CommunicationEdge, CommunicationGraph, RiskFinding, RiskHistoryEvent, RiskPosture, Sensor, SensorHealth } from "../types/api";
import { availabilityLabel, filterHistoricalFlows, observationLabel, posturePresentation, sensorCountNotes, sensorCounts, sensorSummary } from "../utils/telemetryStatus";
import { sensorMetric } from "../components/dashboard/dashboardData";

const i18n = vi.hoisted(() => ({ en: true }));
vi.mock("../i18n", async importOriginal => ({
  ...await importOriginal<typeof import("../i18n")>(),
  useLang: () => ({ t: (tr: string, en: string) => i18n.en ? en : tr, theme: "dark" }),
  tx: (tr: string, en: string) => i18n.en ? en : tr,
}));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ activeOrg: { id: "org", name: "Test org" }, canAdmin: false, canEditAssets: false }),
}));

const asEnglish = (_tr: string, en: string) => en;
const asTurkish = (tr: string, _en: string) => tr;
const time = "2026-12-15T10:00:00Z";

describe("risk rule catalog", () => {
  const data = { rules: [], scoring_weights: {
    production_criticality_max: 30, network_exposure_max: 25, verified_vulnerability_max: 25,
    unexpected_behavior_max: 10, inventory_gap_max: 10,
  } };

  it("separates pending, failed, empty and unrequested catalogs", () => {
    expect(ruleCatalogPresentation({ isLoading: true, isError: false }, asEnglish)).toMatchObject({
      value: "—", hint: "Loading rule catalog…",
    });
    expect(ruleCatalogPresentation({ isLoading: false, isError: true, data }, asTurkish)).toMatchObject({
      value: "—", hint: "Katalog alınamadı.",
    });
    expect(ruleCatalogPresentation({ isLoading: false, isError: false, data }, asEnglish)).toMatchObject({
      value: 0, hint: "The rule catalog is empty.",
    });
    expect(ruleCatalogPresentation({ isLoading: false, isError: false }, asEnglish).value).toBe("—");
  });

  it("renders the loading state in the actual risk page without the old count or rule range", () => {
    const queryClient = new QueryClient();
    const markup = renderToStaticMarkup(<QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/risks?tools=1"]}><RisksPage /></MemoryRouter>
    </QueryClientProvider>);
    expect(markup).toContain("Loading rule catalog");
    expect(markup).not.toContain("Deterministic Rule Catalog (6)");
    expect(markup).not.toContain("FG-RULE-001 .. FG-RULE-006");
  });
});

it("shows heuristic coefficients and recorded decisions without filling missing contributions", () => {
  const queryClient = new QueryClient();
  const finding: RiskFinding = {
    id: "risk-1", organization_id: "org", asset_id: "asset-1", asset_ip: null, asset_name: null,
    site_id: null, rule_key: "KNOWN_VULNERABILITY", title: "Synthetic catalog match", description: "Recorded catalog evidence",
    severity: "high", score: 52, confidence: 0.75, status: "open", recommendation: "",
    evidence_status: "current", observation_scope: "sensor", evidence: { observation_scope: "sensor" },
    first_seen_at: time, last_seen_at: time, resolved_at: null,
    score_explanation: { model_version: "factoryguard-heuristic-v1", evaluated_at: time,
      inputs: { asset_criticality: "high" }, contributions: { production_criticality: 23, total: 52 },
      missing_fields: ["observed_protocol"], evidence_reference: { asset_id: "asset-1" } },
  };
  const event: RiskHistoryEvent = {
    id: "history-1", occurred_at: time, action: "risk.lifecycle.reopened", user_id: null,
    metadata: { event: "reopened", actor: "system", reason: "newer_observation_after_resolution",
      old_status: "resolved", new_status: "open", old_score: 52, new_score: 52 },
  };
  queryClient.setQueryData(["risks", "org", "detail", "risk-1"], finding);
  queryClient.setQueryData(["risks", "org", "history", "risk-1", 0], { items: [event], total: 1 });
  const renderTab = (tab: string) => renderToStaticMarkup(<QueryClientProvider client={queryClient}>
    <MemoryRouter initialEntries={["/risks?id=risk-1&tab=" + tab]}><RisksPage /></MemoryRouter>
  </QueryClientProvider>);
  const markup = renderTab("scoring");
  expect(markup).toContain("Heuristic evidence coefficient");
  expect(markup).toContain("0.75");
  expect(markup).not.toContain("75%");
  expect(markup).not.toContain(">+0<");
  expect(markup).toContain("Passively observed protocol");
  expect(markup).toContain("factoryguard-heuristic-v1");
  expect(renderTab("history")).toContain("Reopened on new evidence");
  expect(markup).toContain(" UTC");
});

const posture: RiskPosture = {
  health_score: 0, grade: "F", status_label: "critical", evidence_status: "ready",
  evidence_reason: "fresh_sensor_observation", calculated_at: time,
  last_observation_at: time, last_sensor_observation_at: time,
  open_critical: 6, open_high: 0, open_medium: 0, open_low: 0, total_open: 6,
  verified_asset_ratio: 1, projections: {}, affected_assets: {},
};

const sensor: Sensor = {
  id: "sensor", organization_id: "org", site_id: "site", name: "Sensor fixture", version: "0.2.0",
  status: "active", connectivity_status: "active", is_connected: true, credential_fingerprint: "fixture",
  last_seen_at: time, last_contact_at: time, last_heartbeat_at: time, created_at: time,
  last_ingested_at: null, last_observation_at: null, last_sensor_observation_at: null,
  last_historical_observation_at: null, last_ingestion_source: null, observation_status: "no_observations",
  offline_threshold_seconds: 180, observation_freshness_seconds: 900,
};

const authoritativeHealth: SensorHealth = {
  overall_status: "insufficient_data", connection_status: "online", observation_status: "no_observations",
  delivery_status: "unknown", queue: { status: "unknown", bytes_pct: null, batches_pct: null },
  storage_status: "unknown", data_quality_status: "unknown", coverage_status: "unknown",
  measurement_freshness: "stale", active_reasons: [{ code: "queue_measurement_stale", level: "information" }],
  missing_measurements: ["nic_health", "packet_loss"], requires_attention: false,
  evaluated_at: time, reported_at: time, last_authenticated_contact: time,
  last_operational_observation: null, last_successful_delivery: null, last_failed_delivery_attempt: null,
  last_sensor_admission_at: null,
};

function edge(id: string, at: string, provenance?: CommunicationEdge["provenance"]): CommunicationEdge {
  return {
    id, site_id: "site", source_asset_id: id, source_ip: "10.0.0.1", source_label: id, source_type: "plc",
    target_asset_id: "target", target_ip: "10.0.0.2", target_label: "Target", target_type: "hmi",
    protocol: "modbus?", protocol_confidence: "port_hint", provenance,
    source_port: 1234, target_port: 502, connection_count: 1, first_seen_at: at, last_seen_at: at,
  };
}

function renderSensors(edges: CommunicationEdge[], sensorData = sensor) {
  const client = new QueryClient();
  client.setQueryData<Sensor[]>(["sensors", "org"], [sensorData]);
  client.setQueryData<CommunicationGraph>(["communications-graph", "org", ""], { edges, nodes: [] });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter><SensorsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => { i18n.en = true; vi.useRealTimers(); });

describe("posture evidence", () => {
  it("shows a calculated zero and the authoritative grade without recalculating it", () => {
    expect(posturePresentation(posture, false, asEnglish)).toMatchObject({ value: "0/100", label: "Grade F" });
    expect(posturePresentation({ ...posture, health_score: 89, grade: "B" }, false, asEnglish).label).toBe("Grade B");
  });

  it("hides a cached score on API error and distinguishes missing or stale observations", () => {
    expect(posturePresentation(posture, true, asEnglish)).toMatchObject({ value: "—", label: "Posture request failed", score: null });
    expect(posturePresentation(posture, true, asTurkish).label).toBe("Duruş verisi alınamadı");
    expect(posturePresentation({ ...posture, evidence_status: "stale" }, false, asEnglish)).toMatchObject({ score: null, label: "Stale observations" });
    expect(posturePresentation(undefined, false, asEnglish).value).toBe("—");
  });

  it("exports an unavailable fleet grade, score and verification ratio as blank fields", () => {
    const rows = buildFleetCsvRows([{
      site_id: "site", site_name: "Empty", industry: null, timezone: "UTC", grade: null, health_score: null,
      verified_assets: 0, total_assets: 0, verified_pct: null, sensors_online: 0, sensors_total: 0,
      open_critical: 0, open_high: 0, open_total: 0,
    }]);
    expect(rows[0].slice(3, 8)).toEqual(["", "", 0, 0, ""]);
  });
});

describe("sensor availability and flow evidence", () => {
  it("keeps heartbeat, availability, and observation freshness distinct in both languages", () => {
    expect(sensorSummary([sensor], false, asEnglish)).toEqual({ availability: "1/1 online", observations: "No observations" });
    expect(sensorSummary([], false, asTurkish)).toEqual({ availability: "Sensör yok", observations: "Gözlem yok" });
    expect(availabilityLabel("offline", asTurkish)).toBe("Çevrimdışı");
    expect(availabilityLabel("offline", asEnglish)).toBe("Offline");
    expect(observationLabel("historical", asEnglish)).toBe("Historical analysis");
    expect(observationLabel("stale", asTurkish)).toBe("Gözlemler eski");
  });

  it("sorts by observation time with a stable tie break and does not rotate with the clock", () => {
    vi.useFakeTimers();
    const edges = [edge("b", time), edge("older", "2026-12-15T09:00:00Z"), edge("a", time)];
    expect(filterHistoricalFlows(edges, "MODBUS", "502").map(row => row.id)).toEqual(["a", "b", "older"]);
    vi.advanceTimersByTime(12_000);
    expect(filterHistoricalFlows(edges, "ALL", "").map(row => row.id)).toEqual(["a", "b", "older"]);
    expect(edges.map(row => row.id)).toEqual(["b", "older", "a"]);
  });

  it("renders separate reference content and labels demo, unknown source and port inference", () => {
    const edges = [edge("example", time, "demo"), edge("legacy", "2026-12-15T09:00:00Z")];
    const english = renderSensors(edges);
    const flowSection = english.slice(english.indexOf("Recorded Flow Summary"), english.indexOf("Educational Protocol Reference"));
    expect(flowSection).toContain("Demo data");
    expect(flowSection).toContain("Unknown source");
    expect(flowSection).toContain("port hint");
    expect(flowSection).not.toContain("Modbus reference hex template");
    expect(english).toContain("Modbus reference hex template");
    expect(english).not.toContain("SPAN · LIVE");
    i18n.en = false;
    const turkish = renderSensors(edges);
    expect(turkish).toContain("Kayıtlı Akış Özeti");
    expect(turkish).toContain("Kaynak bilinmiyor");
    expect(turkish).toContain("Eğitim ve Protokol Referansı");
  });
});

it("keeps a delayed admitted record distinct from the operational observation and filters profile actions by role", () => {
  const html = renderSensors([], {
    ...sensor, source_profile: "live_zeek", last_operational_observation_at: time,
    last_ingested_at: time, last_ingestion_source: "sensor",
    last_ingest_integrity: { groups: [{scope: "sensor", decision: "accepted_operational", time_quality: "delayed", stored: 1}] },
  });
  expect(html).toContain("Last operational observation");
  expect(html).toContain("Matches registered profile");
  expect(html).toContain("Delayed record");
  expect(html).not.toContain("Save profile");
});

it("labels expired sensor queue reports and preserves unmeasured values in both languages", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  const fixture: Sensor = {
    ...sensor, queue_health_status: "reported", last_queue_health_at: "2026-12-15T11:50:00Z",
    last_queue_health: { pending_batches: 7, pending_records: null, coverage_gap_count: null },
    health: authoritativeHealth,
  };
  const english = renderToStaticMarkup(<QueueReport sensor={fixture} />);
  expect(english).toContain("Stale reading · Current queue unknown");
  expect(english).toContain("7 / —");
  expect(english).not.toContain("7 / 0");
  i18n.en = false;
  expect(renderToStaticMarkup(<QueueReport sensor={fixture} />)).toContain("Eski ölçüm · Güncel kuyruk bilinmiyor");
});

it("keeps a disconnected sensor, an initial setup and an online issue visible in mixed fleet counts", () => {
  const sensors = [
    { ...sensor, health: { ...authoritativeHealth, overall_status: "normal" as const, observation_status: "current" as const } },
    { ...sensor, health: { ...authoritativeHealth, connection_status: "offline" as const, requires_attention: true } },
    { ...sensor, health: { ...authoritativeHealth, connection_status: "awaiting_first_contact" as const } },
    { ...sensor, health: { ...authoritativeHealth, overall_status: "critical" as const, requires_attention: true } },
  ];
  expect(sensorMetric(sensors, false, false)).toMatchObject({
    value: "2/4", counts: { online: 2, offline: 1, awaiting_first_contact: 1, requires_attention: 2 },
  });
  expect(sensorCountNotes(sensorCounts(sensors), asEnglish)).toContain("1 awaiting first contact");
  expect(sensorCountNotes(sensorCounts(sensors), asTurkish)).toContain("2 inceleme gerekli");
  expect(sensorSummary(sensors, false, asEnglish).observations).toContain("No operational observation yet");
});
