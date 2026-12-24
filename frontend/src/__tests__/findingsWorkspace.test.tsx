import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import RisksPage from "../pages/RisksPage";
import type { RiskFinding } from "../types/api";
import { resolveEvidenceScope } from "../hooks/useEvidenceScope";
import { findingGuidance } from "../pages/findingGuidance";

const user = vi.hoisted(() => ({ org: "org-a", write: false }));
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ activeOrg: { id: user.org, name: "Organization" }, canEditAssets: user.write, canAdmin: user.write }),
}));
vi.mock("../i18n", async importOriginal => ({
  ...await importOriginal<typeof import("../i18n")>(),
  useLang: () => ({ t: (_tr: string, en: string) => en, locale: "en-US", lang: "en" }),
}));
const timestamp = "2026-01-07T10:00:00Z";
const single: RiskFinding = {
  id: "asset-only", organization_id: "org-a", asset_id: "target", observation_scope: "demo",
  asset_ip: "10.0.0.2", asset_name: "Test controller", site_id: null,
  rule_key: "NEW_ASSET", severity: "medium", title: "Inventory observation",
  description: "Stored observation", score: 24, confidence: 0.8, status: "open",
  first_seen_at: timestamp, last_seen_at: timestamp, resolved_at: null, recommendation: "",
  evidence: { rule_id: "FG-RULE-001" },
};
const flow: RiskFinding = {
  ...single, id: "flow-finding", rule_key: "UNEXPECTED_COMMUNICATION", score: 52, title: "Recorded flow",
  evidence: { rule_id: "FG-RULE-003", supporting_data: { communication_id: "exact-flow",
    source_ip: "10.0.0.1", target_ip: "10.0.0.2", target_port: 502,
    protocol: "modbus?", protocol_confidence: "port_hint", connection_count: 0 } },
};
function makeClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false } } });
  client.setQueryData(["risks", "org-a", "workspace", "scope=demo&status=active&limit=20&offset=0"], { items: [flow, single], total: 2 });
  client.setQueryData(["risks", "org-a", "detail", flow.id], flow);
  client.setQueryData(["risks", "org-a", "detail", single.id], single);
  return client;
}
function render(url: string, client = makeClient()) {
  return renderToStaticMarkup(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[url]}><RisksPage /></MemoryRouter>
  </QueryClientProvider>);
}

describe("findings investigation workspace", () => {
  it("filters existing scoped rows and carries expansion and filters to detail", () => {
    const client = makeClient();
    client.setQueryData(["risks", "org-a", "workspace", "scope=demo&status=active&protocol=modbus%3F&q=10.0.0.1&limit=20&offset=0"], { items: [flow], total: 1 });
    const list = render("/risks?scope=demo&protocol=modbus%3F&q=10.0.0.1&expanded=flow-finding", client);
    expect(list).toContain("Recorded flow");
    expect(list).not.toContain("Inventory observation");
    expect(list).toContain('aria-expanded="true" aria-controls="fg-quick-flow-finding"');
    expect(list).toContain("scope=demo&amp;protocol=modbus%3F&amp;q=10.0.0.1&amp;expanded=flow-finding&amp;org=org-a&amp;id=flow-finding");
    expect(list).toContain(">0</dd>");
    expect(list).toContain("52/100");
  });

  it("preserves the list URL when leaving an evidence deep link", () => {
    const detail = render("/risks?scope=demo&page=2&expanded=flow-finding&id=flow-finding&tab=evidence");
    expect(detail).toContain("/risks?scope=demo&amp;page=2&amp;expanded=flow-finding&amp;org=org-a");
    expect(detail).toContain("/network?relationship=exact-flow&amp;scope=demo");
    expect(detail).toContain("Port-based hint");
    expect(detail).toContain("Technical JSON");
    expect(detail).toContain("Original finding text");
    expect(detail).toContain("Stored observation");
  });

  it("shows a single Graphite asset and never adds another peer", () => {
    const client = makeClient();
    client.setQueryData(["asset", "org-a", "target"], { id: "target", organization_id: "org-a", asset_type: "plc" });
    const detail = render("/risks?id=asset-only", client);
    expect(detail).toContain("Related device");
    expect(detail.match(/<img /g)).toHaveLength(1);
    expect(detail).not.toContain("fg-finding-arrow");
    expect(detail).not.toContain("Decision actions");
  });

  it("shows missing identity and contributions without inventing a device or values", () => {
    const client = makeClient();
    client.setQueryData(["risks", "org-a", "detail", single.id], { ...single, asset_id: "", asset_ip: null, asset_name: null });
    const detail = render("/risks?id=asset-only&tab=scoring", client);
    expect(detail).toContain("Score components · —");
    expect(detail).toContain("24/100");
    expect(detail).not.toContain("<img ");
    expect(detail).not.toContain("fg-finding-arrow");
    expect(detail).not.toContain("Production criticality");
  });

  it("gates decisions and selections on the current organization's role", () => {
    user.write = true;
    try {
      expect(render("/risks?id=asset-only")).toContain("Decision actions");
      expect(render("/risks?scope=demo")).toContain("Select findings on this page");
    } finally {
      user.write = false;
    }
    expect(render("/risks?id=asset-only")).not.toContain("Decision actions");
  });

  it("discards stale links from another organization and restores the default scope", () => {
    user.org = "org-b";
    try {
      const list = render("/risks?org=org-a&scope=demo&id=flow-finding&expanded=flow-finding");
      expect(list).toContain("Operational sensor");
      expect(list).not.toContain("Recorded flow");
      expect(list).not.toContain("Back to findings");
    } finally {
      user.org = "org-a";
    }
  });

  it("separates pending, empty and failed finding queries", async () => {
    expect(render("/risks")).toContain("Loading findings");
    const client = makeClient();
    const key = ["risks", "org-a", "workspace", "scope=sensor&status=active&limit=20&offset=0"];
    client.setQueryData(key, { items: [], total: 0 });
    expect(render("/risks", client)).toContain("No operational sensor records in this scope");
    await client.fetchQuery({ queryKey: key, queryFn: async () => { throw new Error("Synthetic request failure"); } }).catch(() => {});
    expect(render("/risks", client)).toContain("Synthetic request failure");
    expect(render("/risks", client)).not.toContain("No operational sensor records in this scope");
  });

  it("keeps findings after page one available and preserves the selected page in links", () => {
    const client = makeClient();
    client.setQueryData(["risks", "org-a", "workspace", "scope=demo&status=active&limit=20&offset=20"],
      { items: [{ ...single, id: "20", title: "Observation 20" }], total: 21 });
    const list = render("/risks?scope=demo&page=2", client);
    expect(list).toContain("Observation 20");
    expect(list).not.toContain("Observation 19");
    expect(list).toContain("page=2&amp;org=org-a&amp;id=20");
  });
});

it("applies the same URL precedence and organization reset on supported pages", () => {
  expect(resolveEvidenceScope(null, "demo")).toBe("demo");
  expect(resolveEvidenceScope("historical", "demo")).toBe("historical");
  expect(resolveEvidenceScope("demo", "historical", true)).toBe("sensor");
  expect(resolveEvidenceScope("unsupported", "unknown")).toBe("unknown");
});

it("renders an existing unnamed endpoint and preserves missing IP and ports", () => {
  const client = makeClient();
  client.setQueryData(["asset", "org-a", "source"], { id: "source", organization_id: "org-a", asset_type: "hmi" });
  client.setQueryData(["risks", "org-a", "detail", flow.id], {
    ...flow, short_title: { en: "A concise record", tr: "Kısa kayıt" },
    evidence: { supporting_data: { communication_id: "exact-flow", source_asset_id: "source", target_ip: "10.0.0.2" } },
  });
  const detail = render("/risks?id=flow-finding&tab=evidence", client);
  expect(detail).toContain("Unnamed device");
  expect(detail).toContain("A concise record");
  expect(detail).toContain("Original finding text");
  expect(detail).toContain("<dd>—</dd>");
  expect(detail).toContain("Recorded flow");
});

it("generates bilingual guidance from evidence without filling missing values", () => {
  const en = (_tr: string, value: string) => value;
  const tr = (value: string, _en: string) => value;
  expect(findingGuidance(flow, en).observed).toContain("Port hint MODBUS?");
  expect(findingGuidance(flow, en).observed).toContain("0 recorded sessions");
  expect(findingGuidance(flow, tr).observed).toContain("Hedef port 502");
  expect(findingGuidance(flow, tr).synthetic).toBe(true);
  const missing = { ...flow, evidence: {} };
  expect(findingGuidance(missing, en).observed).toMatch(/insufficient/);
  expect(findingGuidance(missing, tr).observed).toMatch(/kanıt yetersiz/);
  for (const rule_key of ["NEW_ASSET", "UNKNOWN_OT_ASSET", "UNEXPECTED_COMMUNICATION", "UNAPPROVED_REMOTE_PATH",
    "KNOWN_VULNERABILITY", "ASSET_NOT_SEEN", "PURDUE_VIOLATION", "CLEARTEXT_OT_ADMIN", "DANGEROUS_OT_COMMAND"] as const) {
    expect(findingGuidance({ ...missing, rule_key }, en).checks.length).toBeGreaterThan(0);
    expect(findingGuidance({ ...missing, rule_key }, tr).why).not.toBe(findingGuidance({ ...missing, rule_key }, en).why);
  }
});
