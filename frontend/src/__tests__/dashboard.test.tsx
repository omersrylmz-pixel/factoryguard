import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { DashboardNetworkPreview } from "../components/dashboard/DashboardNetworkPreview";
import { DashboardMetrics, PriorityFindings, RecentActivity } from "../components/dashboard/DashboardPanels";
import { deviceName, findingCommunication, illustrationKind, priorityFindings, priorityTotal, protocolDistribution, relatedCommunications, sensorMetric } from "../components/dashboard/dashboardData";
import { activatePreviewEdge, previewGeometry, previewTopology } from "../components/dashboard/dashboardLayout";
import { IndustrialDeviceSvg } from "../components/dashboard/IndustrialDevice";
import type { CommunicationEdge, GraphNode, RiskFinding, Sensor } from "../types/api";
import DashboardPage from "../pages/DashboardPage";
import { posturePresentation } from "../utils/telemetryStatus";

const lang = vi.hoisted(() => ({ english: true }));
const org = vi.hoisted(() => ({ id: "org" }));
vi.mock("../i18n", async importOriginal => ({
  ...await importOriginal<typeof import("../i18n")>(),
  useLang: () => ({ t: (tr: string, en: string) => lang.english ? en : tr, locale: lang.english ? "en-GB" : "tr-TR" }),
}));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ activeOrg: { id: org.id, name: "Fixture" }, canAdmin: false, canEditAssets: false }),
}));

const node = (id: string, asset_type: GraphNode["asset_type"] = "plc"): GraphNode => ({
  id, asset_type, label: id, site_id: "site", zone_id: null, ip_address: null,
  criticality: "low", classification_label: "", is_verified: false,
});

const edge = (id: string, protocol: string, overrides: Partial<CommunicationEdge> = {}): CommunicationEdge => ({
  id, protocol, site_id: "site", source_asset_id: "a", source_ip: null,
  source_label: "Source", source_type: "plc", target_asset_id: "b", target_ip: null,
  target_label: "Target", target_type: "hmi", source_port: null, target_port: null,
  connection_count: 10, first_seen_at: "2026-12-01T10:00:00Z", last_seen_at: "2026-12-01T10:00:00Z", ...overrides,
});

const finding = (id: string, severity: RiskFinding["severity"], score: number, overrides: Partial<RiskFinding> = {}) => ({
  id, severity, score, status: "open", last_seen_at: "2026-12-01T10:00:00Z", ...overrides,
} as RiskFinding);

describe("Dashboard data and rendering", () => {
  it("uses severity, score and time in that order and deduplicates open findings", () => {
    const high = finding("high", "high", 95);
    const critical = finding("critical", "critical", 75);
    const later = finding("later", "high", 95, { last_seen_at: "2026-12-02T10:00:00Z" });
    expect(priorityFindings([high, critical, high, later, finding("resolved", "critical", 99, { status: "resolved" })]).map(r => r.id))
      .toEqual(["critical", "later", "high"]);
  });

  it("uses API totals rather than the length of severity pages", () => {
    expect(priorityTotal({ items: [], total: 380 }, { items: [], total: 49 })).toBe(429);
    expect(priorityTotal({ items: [], total: 380 }, undefined)).toBeNull();
  });

  it("counts relationships and distinguishes inferred and unknown protocols", () => {
    const stats = protocolDistribution([
      edge("a", "modbus", { connection_count: 500 }),
      edge("b", "modbus?", { connection_count: 1 }),
      edge("c", "unknown"), edge("d", "modbus"),
    ]);
    expect(stats.map(x => [x.protocol, x.inferred, x.count, x.percentage]))
      .toEqual([["modbus", false, 2, 50], ["modbus", true, 1, 25], ["unknown", false, 1, 25]]);
    expect(protocolDistribution([])).toEqual([]);
  });

  it("keeps the full denominator when grouping minor protocols", () => {
    const stats = protocolDistribution(Array.from({ length: 8 }, (_, index) => edge(String(index), `p${index}`)));
    expect(stats.at(-1)).toMatchObject({ protocol: "", count: 4, percentage: 50 });
  });

  it("keeps positioning stable and bounds large topologies", () => {
    const nodes = Array.from({ length: 31 }, (_, index) => node(`plc-${index}`)).concat(node("unknown", "unknown_device"));
    const preview = previewTopology({ nodes, edges: [] });
    expect(previewTopology({ nodes: [...nodes].reverse(), edges: [] })).toEqual(preview);
    expect(preview.rows.flat()).toHaveLength(9);
    expect(preview.total).toBe(32);
    expect(preview.rows).toHaveLength(3);
  });

  it("has a neutral name and illustration for missing classifications", () => {
    expect(deviceName({ label: " ", ip_address: null }, "Unnamed device")).toBe("Unnamed device");
    expect(illustrationKind("unknown_device")).toBe("unknown");
    expect(illustrationKind("rtu")).toBe("rtu");
  });

  it("targets real endpoints for device selections and renders accessible controls", () => {
    const edges = [edge("connected", "modbus"), edge("other", "s7", { source_asset_id: "c" })];
    expect(relatedCommunications(edges, "a").map(item => item.id)).toEqual(["connected"]);
    const topology = previewTopology({ nodes: [node("a"), node("b")], edges });
    const html = renderToStaticMarkup(<MemoryRouter><DashboardNetworkPreview topology={topology}
      selection={null} loading={false} error={null} onSelect={vi.fn()} onDetails={vi.fn()} /></MemoryRouter>);
    expect(html).toContain('aria-label="a"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Logical communications");
    expect(html).not.toContain('data-edge="other"');
    expect(html).not.toContain('data-active="true"');
    expect(previewGeometry(topology, 900, 350).routes.map(route => route.edge.id)).toEqual(["connected"]);
  });

  it("selects only the uniquely evidenced directional relation in the finding site", () => {
    const expected = edge("expected", "rdp", { source_ip: "10.0.0.2", target_ip: "10.0.0.1", target_port: 3389 });
    const unrelated = edge("unrelated", "modbus", { target_port: 502 });
    const reversed = edge("reverse", "rdp", { source_asset_id: "b", target_asset_id: "a",
      source_ip: expected.target_ip, target_ip: expected.source_ip, target_port: 3389 });
    const validated = finding("risk", "critical", 80, { asset_id: "b", site_id: "site", rule_key: "UNAPPROVED_REMOTE_PATH",
      evidence: { supporting_data: { source_ip: expected.source_ip, target_ip: expected.target_ip, protocol: "rdp", target_port: 3389 } } });
    expect(findingCommunication(validated, [unrelated, reversed, expected])).toBe(expected);
    expect(findingCommunication(validated, [expected, { ...expected, id: "same-addresses" }])).toBeUndefined();
    expect(findingCommunication(validated, [unrelated, reversed])).toBeUndefined();
    expect(findingCommunication({ ...validated, site_id: "another" }, [expected])).toBeUndefined();
    expect(findingCommunication({ ...validated, evidence: { supporting_data: { communication_id: "missing" } } }, [expected])).toBeUndefined();
    expect(findingCommunication({ ...validated, evidence: { supporting_data: { communication_id: "expected" } } }, [expected])).toBe(expected);
    const fallback = renderToStaticMarkup(<MemoryRouter><PriorityFindings findings={[validated]} edges={[unrelated]}
      drawableIds={new Set(["unrelated"])} loading={false} error={null} onSelect={vi.fn()} /></MemoryRouter>);
    expect(fallback).toContain('href="/risks?status=active&amp;scope=sensor&amp;id=risk"');
    expect(fallback).not.toContain("aria-pressed");
  });

  it("supports Enter and Space for SVG relationships and presents only the selected route", () => {
    const preventDefault = vi.fn();
    const choose = vi.fn();
    activatePreviewEdge({ key: "Tab", preventDefault }, choose);
    expect(choose).not.toHaveBeenCalled();
    for (const key of ["Enter", " "]) activatePreviewEdge({ key, preventDefault }, choose);
    expect(choose).toHaveBeenCalledTimes(2);
    expect(preventDefault).toHaveBeenCalledTimes(2);
    const topology = previewTopology({ nodes: [node("a"), node("b")], edges: [edge("chosen", "rdp", { target_port: 3389 }), edge("other", "s7")] });
    const html = renderToStaticMarkup(<MemoryRouter><DashboardNetworkPreview topology={topology}
      selection={{ kind: "edge", id: "chosen" }} loading={false} error={null} onSelect={choose} onDetails={vi.fn()} /></MemoryRouter>);
    expect(html).toContain('data-edge="chosen"');
    expect(html).toMatch(/data-edge="chosen"[^>]+aria-pressed="true" data-active="true"/);
    expect(html).toMatch(/data-edge="other"[^>]+aria-pressed="false" data-active="false"/);
    expect(html).toContain("3389");
  });

  it("renders empty and failed data as distinct states", () => {
    const render = (error: unknown) => renderToStaticMarkup(<MemoryRouter><PriorityFindings findings={[]} loading={false} error={error} /></MemoryRouter>);
    expect(render(null)).toContain("No open findings.");
    expect(render(new Error("Unavailable"))).toContain('role="alert"');
    expect(render(new Error("Unavailable"))).not.toContain("No open findings.");
    expect(renderToStaticMarkup(<MemoryRouter><PriorityFindings findings={[]} loading error={null} /></MemoryRouter>)).toContain("Loading");
  });

  it("preserves nullable posture for incomplete evidence", () => {
    expect(posturePresentation(undefined, false, (tr) => tr).score).toBeNull();
    expect(posturePresentation(undefined, true, (tr) => tr).value).toBe("—");
  });

  it("preserves event-time order and historical and demo provenance in the table", () => {
    const html = renderToStaticMarkup(<MemoryRouter><RecentActivity edges={[
      edge("old", "modbus", { provenance: "demo" }),
      edge("new", "modbus", { provenance: "historical", last_seen_at: "2026-12-02T10:00:00Z" }),
      edge("live", "rdp", { target_port: 3389, provenance: "sensor", last_seen_at: "2026-12-03T10:00:00Z" }),
      edge("missing", "", { last_seen_at: "", source_asset_id: "", target_asset_id: "", source_label: "", target_label: "" }),
    ]} loading={false} error={null} /></MemoryRouter>);
    expect(html).toContain("Last observed");
    expect(html.indexOf("Historical analysis")).toBeGreaterThan(-1);
    expect(html.indexOf("Historical analysis")).toBeLessThan(html.indexOf("Demo data"));
    expect(html.indexOf("Sensor observation")).toBeLessThan(html.indexOf("Historical analysis"));
    expect(html).toContain("3389");
    expect(html).toContain(">—<");
    expect(html).not.toContain('href="/assets/"');
  });

  it("renders real metrics and both interface languages", () => {
    const render = () => renderToStaticMarkup(<MemoryRouter><DashboardMetrics devices={307} relationships={9} findings={15}
      priority={3} sensor={sensorMetric([{ is_connected: false } as Sensor], false, false)} /></MemoryRouter>);
    expect(render()).toContain("Devices");
    expect(render()).toContain(">307<");
    expect(render()).toContain("Sensors offline");
    lang.english = false;
    expect(render()).toContain("Sensör çevrimdışı");
    lang.english = true;
  });

  it("separates failed, loading, unknown, empty, offline and online sensor states", () => {
    const offline = { is_connected: false } as Sensor;
    const online = { is_connected: true } as Sensor;
    expect(sensorMetric([], false, true)).toEqual({ value: "—", state: "failed" });
    expect(sensorMetric(undefined, true, false)).toEqual({ value: "…", state: "loading" });
    expect(sensorMetric(undefined, false, false)).toEqual({ value: "—", state: "unknown" });
    expect(sensorMetric([], false, false)).toEqual({ value: "0/0", state: "empty" });
    expect(sensorMetric([offline], false, false)).toEqual({ value: "0/1", state: "offline" });
    expect(sensorMetric([online, offline], false, false)).toEqual({ value: "1/2", state: "online" });
  });

  it("uses one scoped graph for counts, protocol groups and the table, and remounts on organization changes", () => {
    const client = new QueryClient();
    const render = () => renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={client}><DashboardPage /></QueryClientProvider></MemoryRouter>);
    try {
      client.setQueryData(["communications-graph", "org", "dashboard", "sensor"], { nodes: [node("a"), node("b")], edges: [
        edge("only-a", "rdp", { source_label: "Only Organization A", connection_count: 823, target_port: 3389 }),
      ] });
      expect(DashboardPage().key).toBe("org");
      expect(render()).toContain("Only Organization A");
      expect(render()).toContain(">1</strong>");
      client.setQueryData(["communications-graph", "org", "dashboard", "historical"], { nodes: [node("a"), node("b")], edges: [
        edge("history", "modbus", { source_label: "Historical only" }),
      ] });
      expect(render()).not.toContain("Historical only");
      expect(render()).not.toContain(">823<");
      org.id = "org-b";
      expect(DashboardPage().key).toBe("org-b");
      expect(render()).not.toContain("Only Organization A");
    } finally {
      org.id = "org";
      client.clear();
    }
  });

  it("generates different SVG definition IDs for each device instance", () => {
    const html = renderToStaticMarkup(<><IndustrialDeviceSvg type="plc" /><IndustrialDeviceSvg type="plc" /></>);
    const ids = Array.from(html.matchAll(/ id="([^"]+)"/g), match => match[1]);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps secondary commissioning, posture and fleet analysis reachable from the dashboard", () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(<MemoryRouter><QueryClientProvider client={client}><DashboardPage /></QueryClientProvider></MemoryRouter>);
    expect(html).toContain("Secondary analysis and actions");
    expect(html).toContain("Commissioning");
    expect(html).toContain("Operational OT security posture and simulation");
    expect(html).toContain("Inventory CSV");
    expect(html).toContain("Upload PCAP");
  });
});
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
