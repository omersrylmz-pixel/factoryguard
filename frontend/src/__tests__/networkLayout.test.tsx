import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { ConnectionInspection, DeviceInspection, dismissesInspector } from "../components/network/NetworkInspection";
import { NetworkDeviceList, RelationshipHistory, protocolText } from "../components/network/NetworkPanels";
import { communicationPath } from "../components/network/PurdueFlowNodes";
import { deviceHeight, deviceWidth, filterNetwork, networkFocus, networkLayer, networkViewport, positionNetwork, relationHandles, relationOffsets, shouldFitNetwork, type NetworkLayout } from "../components/network/networkLayout";
import type { CommunicationEdge, GraphNode, RiskFinding } from "../types/api";
import NetworkPage from "../pages/NetworkPage";

const language = vi.hoisted(() => ({ english: true }));
const org = vi.hoisted(() => ({ id: "org-a" }));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ activeOrg: { id: org.id }, canEditAssets: false }),
}));
vi.mock("../i18n", async importOriginal => ({
  ...await importOriginal<typeof import("../i18n")>(),
  useLang: () => ({ t: (tr: string, en: string) => language.english ? en : tr, locale: "en-GB" }),
}));

function graph(count: number) {
  const kinds = ["plc", "hmi", "network_device", "unknown_device"] as const;
  const nodes: GraphNode[] = Array.from({ length: count }, (_, index) => ({
    id: `n-${index}`, site_id: "test", zone_id: null, label: `Device ${index}`, ip_address: `10.1.0.${index + 1}`,
    asset_type: kinds[index % kinds.length], classification_label: "", criticality: "low", is_verified: false,
  }));
  const edges: CommunicationEdge[] = nodes.slice(1).map((node, index) => ({
    id: `edge-${index}`, site_id: "test", source_asset_id: nodes[index].id, source_ip: nodes[index].ip_address,
    source_label: nodes[index].label, source_type: nodes[index].asset_type, target_asset_id: node.id,
    target_ip: node.ip_address, target_label: node.label, target_type: node.asset_type,
    source_port: null, target_port: 502, protocol: index % 2 ? "modbus?" : "modbus", connection_count: 4,
    first_seen_at: "2026-12-10T08:00:00Z", last_seen_at: "2026-12-10T08:20:00Z", provenance: "historical",
  }));
  return { nodes, edges };
}

describe("Network map", () => {
  it("leaves unknown devices unclassified and omits empty layers", () => {
    expect(networkLayer("unknown_device")).toBe("unknown");
    const sample = graph(4);
    expect(positionNetwork({ nodes: [sample.nodes[3]], edges: [] }, "purdue", { width: 944, height: 700 }).lanes.map(lane => lane.layer)).toEqual(["unknown"]);
    expect(positionNetwork(graph(0), "purdue", { width: 944, height: 700 }).points.size).toBe(0);
  });

  it.each([1, 5, 20, 50, 100])("keeps all %i cards collision-free across layouts and widths", count => {
    const sample = graph(count);
    for (const mode of ["purdue", "ring", "hub"] as const satisfies readonly NetworkLayout[]) {
      for (const width of [944, 1024, 1366, 1536, 1920, 2560]) {
        const points = [...positionNetwork(sample, mode, { width, height: 620 }).points.values()];
        expect(points).toHaveLength(count);
        for (const [index, a] of points.entries()) {
          expect(points.slice(index + 1).some(b => Math.abs(a.x - b.x) < deviceWidth && Math.abs(a.y - b.y) < deviceHeight)).toBe(false);
        }
      }
    }
  });

  it("keeps positions stable after changes to order and non-geometric data", () => {
    const sample = graph(20);
    const size = { width: 944, height: 600 };
    for (const mode of ["purdue", "ring", "hub"] as const) {
      const refreshed = { nodes: sample.nodes.map(node => ({ ...node, criticality: "high" as const })).reverse(),
        edges: sample.edges.map(edge => ({ ...edge, connection_count: 100 })).reverse() };
      expect(positionNetwork(refreshed, mode, size)).toEqual(positionNetwork(sample, mode, size));
    }
  });

  it("centers small networks and keeps large networks readable at first open", () => {
    const size = { width: 944, height: 510 };
    const small = positionNetwork(graph(1), "purdue", size);
    const initial = networkViewport(small, size, .62)!;
    const card = small.points.get("n-0")!;
    expect(initial.x + (card.x + deviceWidth / 2) * initial.zoom).toBeCloseTo(size.width / 2);
    const large = positionNetwork(graph(100), "purdue", size);
    expect(networkViewport(large, size, .62)?.zoom).toBe(.62);
    expect(networkViewport(large, size, .07)?.zoom).toBeLessThan(.62);
  });

  it("preserves precise protocol variants, device search and unresolved endpoint evidence", () => {
    const sample = graph(4);
    const unavailable = { ...sample.edges[0], id: "missing", target_asset_id: "absent" };
    expect(filterNetwork(sample, "modbus?", "").edges.map(edge => edge.id)).toEqual(["edge-1"]);
    expect(filterNetwork(sample, "", "10.1.0.1").nodes.map(node => node.id)).toEqual(["n-0", "n-1"]);
    const result = filterNetwork({ ...sample, edges: [...sample.edges, unavailable] }, "", "");
    expect(result.edges.some(edge => edge.id === "missing")).toBe(true);
    expect(result.drawableEdges.some(edge => edge.id === "missing")).toBe(false);
    expect(filterNetwork(sample, "", "no match").nodes).toEqual([]);
  });

  it("identifies the selected device's neighbors and the selected connection's distinct endpoints", () => {
    const { edges } = graph(4);
    expect([...networkFocus({ kind: "device", id: "n-1" }, edges).connections]).toEqual(["edge-0", "edge-1"]);
    expect([...networkFocus({ kind: "connection", id: "edge-2" }, edges).devices]).toEqual(["n-2", "n-3"]);
    expect(networkFocus(null, edges).devices.size).toBe(0);
  });

  it("renders known device data and explicit placeholders for unavailable metadata in both languages", () => {
    const { nodes } = graph(1);
    const render = () => renderToStaticMarkup(<MemoryRouter><DeviceInspection node={nodes[0]} relationships={[]} error={null}
      loading={false} onClose={() => {}} onConnection={() => {}} /></MemoryRouter>);
    expect(render()).toContain("Manufacturer");
    expect(render()).toContain(">—<");
    language.english = false;
    expect(render()).toContain("Üretici");
    language.english = true;
  });

  it("renders direction, historical provenance and null baseline without inventing an approval", () => {
    const { edges } = graph(2);
    const markup = renderToStaticMarkup(<MemoryRouter><ConnectionInspection edge={edges[0]} canApprove={false}
      approving={false} onApprove={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(markup).toContain("Device 0 → Device 1");
    expect(markup).toContain("Historical analysis");
    expect(markup).not.toContain("Pending approval");
    expect(markup).not.toContain("Approve baseline");
  });

  it("keeps the device list and history tied to record IDs even for parallel labels", () => {
    const { nodes, edges } = graph(3);
    const parallel = { ...edges[0], id: "parallel", protocol: "rdp", provenance: "sensor" as const };
    const topology = [...edges, parallel];
    expect([...networkFocus({ kind: "connection", id: parallel.id }, topology).connections]).toEqual(["parallel"]);
    const markup = renderToStaticMarkup(<MemoryRouter>
      <NetworkDeviceList nodes={nodes} selectedId="n-1" expanded onToggle={() => {}} search="" onSearch={() => {}} onSelect={() => {}} unavailable={false} />
      <RelationshipHistory edges={topology} selectedId={parallel.id} open onToggle={() => {}} onSelect={() => {}} unavailable={false} />
    </MemoryRouter>);
    expect(markup.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(markup).toMatch(/data-selected="true"[^]*Device 0 → Device 1 · RDP/);
    expect(markup).toContain("Sensor observation");
    expect(markup).toContain("Historical analysis");
    expect(markup).toContain("/devices/graphite/plc-modular-128.webp");
  });

  it("renders empty and incomplete records without inventing a port, session count, or data source", () => {
    const { edges } = graph(2);
    const incomplete = { ...edges[0], target_ip: null, target_label: "", target_asset_id: "", target_port: null, protocol: "",
      first_seen_at: "", last_seen_at: "", connection_count: undefined, provenance: "unknown" } as unknown as CommunicationEdge;
    expect(protocolText(incomplete)).toBe("—");
    expect(protocolText({ protocol: "rdp", protocol_confidence: "port_hint" })).toBe("RDP?");
    const markup = renderToStaticMarkup(<MemoryRouter><>
      <RelationshipHistory edges={[]} open onToggle={() => {}} unavailable={false} onSelect={() => {}} />
      <ConnectionInspection edge={incomplete} approving={false} canApprove={false} onApprove={() => {}} onClose={() => {}}
        findings={[{ id: "matched", title: "Matched record", severity: "high" } as RiskFinding]} />
    </></MemoryRouter>);
    expect(markup).toContain("No recorded communications.");
    expect(markup.match(/>—</g)?.length).toBeGreaterThan(4);
    expect(markup).not.toContain('href="/assets/"');
    expect(markup).toContain("/risks?id=matched");
  });

  it("remounts the workspace and its selection when the active organization changes", () => {
    expect(NetworkPage().key).toBe("org-a");
    try {
      org.id = "org-b";
      expect(NetworkPage().key).toBe("org-b");
    } finally {
      org.id = "org-a";
    }
  });
});

describe("Graphite free view", () => {
  it.each([1, 5, 20, 50, 100])("reserves disjoint hardware and label bounds for %i devices", count => {
    for (const width of [944, 1024, 1366, 1536, 1920, 2560]) {
      const layout = positionNetwork(graph(count), "free", { width, height: 680 });
      const nodes = [...layout.points.values()];
      expect(nodes).toHaveLength(count);
      expect(layout.lanes).toEqual([]);
      for (const [index, a] of nodes.entries()) {
        expect(nodes.slice(index + 1).every(b => Math.abs(a.x - b.x) >= layout.width || Math.abs(a.y - b.y) >= layout.height)).toBe(true);
      }
    }
  });

  it("keeps connected devices near each other and ignores record order and counts", () => {
    const original = graph(5);
    const size = { width: 1280, height: 710 };
    const layout = positionNetwork(original, "free", size);
    const updated = { nodes: [...original.nodes].reverse(), edges: original.edges.map(edge => ({ ...edge, connection_count: 99 })).reverse() };
    expect(positionNetwork(updated, "free", size)).toEqual(layout);
    const length = (points: typeof layout.points) => original.edges.reduce((distance, edge) => {
      const a = points.get(edge.source_asset_id)!;
      const b = points.get(edge.target_asset_id)!;
      return distance + Math.hypot(a.x - b.x, a.y - b.y);
    }, 0);
    expect(length(layout.points)).toBeLessThanOrEqual(length(positionNetwork({ ...original, edges: [] }, "free", size).points));
  });

  it("uses facing handles and a direct path for aligned devices", () => {
    expect(relationHandles({ x: 0, y: 0 }, { x: 350, y: 5 })).toEqual({ source: "right", target: "left", direct: true });
    expect(relationHandles({ x: 25, y: 320 }, { x: 5, y: 0 })).toEqual({ source: "top", target: "bottom", direct: true });
    expect(relationHandles({ x: 0, y: 0 }, { x: 350, y: 5 }, true).direct).toBe(false);
    expect(relationHandles({ x: 0, y: 0 }, { x: 0, y: 0 })).toEqual({ source: "right", target: "top", direct: false });
    const path = { sourceX: 20, sourceY: 10, targetX: 220, targetY: 10 };
    expect(communicationPath(path, "direct")).toEqual(["M 20,10L 220,10", 120, 10, 100, 0]);
    expect(communicationPath(path, "curved", 40)[0]).toContain("Q 120,50 220,10");
  });

  it("uses distinct lanes for parallel and reverse records regardless of input order", () => {
    const original = graph(2).edges[0];
    const forward = { ...original, id: "forward-parallel", target_port: 102 };
    const reverse = { ...original, id: "reverse", source_asset_id: original.target_asset_id, target_asset_id: original.source_asset_id };
    const edges = [original, forward, reverse];
    const offsets = relationOffsets(edges);
    expect(relationOffsets([...edges].reverse())).toEqual(offsets);
    const lanes = new Set(edges.map(edge => offsets.get(edge.id)! * (edge === reverse ? -1 : 1)));
    expect(lanes.size).toBe(3);
  });

  it("retains the user's camera across refresh and dock resizing, with a fresh fit after scope changes", () => {
    expect(shouldFitNetwork("free:site", "1200:800", "free:site", "1200:800", false)).toBe(false);
    expect(shouldFitNetwork("free:site", "850:800", "free:site", "1200:800", true)).toBe(false);
    expect(shouldFitNetwork("free:site", "850:800", "free:site", "1200:800", false)).toBe(true);
    expect(shouldFitNetwork("purdue:site", "850:800", "free:site", "850:800", true)).toBe(true);
  });

  it("keeps an empty scope empty and fits every point in a dense overview", () => {
    const size = { width: 944, height: 612 };
    expect(networkViewport(positionNetwork(graph(0), "free", size), size, .07)).toBeNull();
    const layout = positionNetwork(graph(100), "free", size);
    const view = networkViewport(layout, size, .07)!;
    for (const point of layout.points.values()) {
      expect(point.y * view.zoom + view.y).toBeGreaterThanOrEqual(0);
      expect((point.y + layout.height) * view.zoom + view.y).toBeLessThanOrEqual(size.height);
      expect((point.x + layout.width) * view.zoom + view.x).toBeLessThanOrEqual(size.width);
    }
  });

  it("provides the selected record and respects the active modal when handling Escape", () => {
    const sample = graph(3);
    const markup = renderToStaticMarkup(<MemoryRouter><ConnectionInspection edge={sample.edges[1]} canApprove={false}
      approving={false} onApprove={() => {}} onClose={() => {}} /></MemoryRouter>);
    expect(markup).toContain("Connection details");
    expect(markup).toContain("aria-label=\"Close inspector\"");
    expect(markup).toContain("/sensors?flow=edge-1");
    expect(markup).toContain("Device 1 → Device 2");
    expect(dismissesInspector({ key: "Escape", defaultPrevented: false }, false)).toBe(true);
    expect(dismissesInspector({ key: "Escape", defaultPrevented: false }, true)).toBe(false);
    expect(dismissesInspector({ key: "Escape", defaultPrevented: true }, false)).toBe(false);
    expect(dismissesInspector({ key: "Enter", defaultPrevented: false }, false)).toBe(false);
  });
});
