import { describe, expect, it } from "vitest";
import type { CommunicationEdge } from "../types/api";
import { buildCsvContent, escapeCsvCell } from "../utils/download";
import { buildFirewallRules } from "../utils/firewallPolicy";

function makeEdge(overrides: Partial<CommunicationEdge> = {}): CommunicationEdge {
  return {
    id: "edge-1",
    site_id: "site-1",
    source_asset_id: "asset-hmi",
    source_ip: "10.10.2.10",
    source_label: "HMI-SCADA-01",
    source_type: "scada_server",
    target_asset_id: "asset-plc",
    target_ip: "10.10.1.20",
    target_label: "PLC-S7-1500",
    target_type: "plc",
    protocol: "s7comm",
    protocol_confidence: "observed",
    provenance: "sensor",
    transport: "tcp",
    source_port: 51234,
    target_port: 102,
    connection_count: 42,
    first_seen_at: "2026-12-12T08:00:00Z",
    last_seen_at: "2026-12-12T08:05:00Z",
    cross_zone: false,
    is_baseline_approved: false,
    ...overrides,
  };
}

describe("Zero-Trust IEC 62443 Firewall Rule Generator", () => {
  it("blocks policy generation when no flows exist", () => {
    const out = buildFirewallRules([], "fortigate");
    expect(out.startsWith("# BLOCKED:")).toBe(true);
  });

  it("enforces Zero-Trust Safety Lock when flows exist but 0 are baseline-approved", () => {
    const unapproved = [
      makeEdge({ is_baseline_approved: false }),
      makeEdge({
        id: "edge-rogue",
        source_ip: "192.168.99.77",
        source_label: "ROGUE-LAPTOP",
        protocol: "modbus",
        target_port: 502,
        is_baseline_approved: false,
      }),
    ];

    for (const vendor of ["fortigate", "paloalto", "cisco", "nftables"] as const) {
      const out = buildFirewallRules(unapproved, vendor);
      expect(out.startsWith("# BLOCKED (ZERO-TRUST SAFETY LOCK)")).toBe(true);
      expect(out).not.toContain("192.168.99.77");
      expect(out).not.toContain("action accept");
      expect(out).not.toContain("permit tcp");
    }
  });

  it("emits allowlist rules ONLY for baseline-approved flows and drops unapproved rogue flows", () => {
    const edges = [
      makeEdge({
        id: "approved-s7",
        source_ip: "10.10.2.10",
        target_ip: "10.10.1.20",
        protocol: "s7comm",
        target_port: 102,
        is_baseline_approved: true,
      }),
      makeEdge({
        id: "unapproved-rdp",
        source_ip: "172.16.88.9",
        target_ip: "10.10.1.20",
        protocol: "rdp",
        target_port: 3389,
        is_baseline_approved: false,
      }),
    ];

    const fg = buildFirewallRules(edges, "fortigate");
    expect(fg).toContain("config firewall policy");
    expect(fg).toContain('set srcaddr "10.10.2.10"');
    expect(fg).toContain('set service "S7COMM_TCP_102"');
    expect(fg).toContain("OT_DEFAULT_DENY_UNAPPROVED");
    expect(fg).not.toContain("172.16.88.9");
    expect(fg).not.toContain("3389");

    const pan = buildFirewallRules(edges, "paloalto");
    expect(pan).toContain("application s7comm service service-tcp-102 action allow");
    expect(pan).not.toContain("172.16.88.9");

    const cisco = buildFirewallRules(edges, "cisco");
    expect(cisco).toContain("permit tcp host 10.10.2.10 host 10.10.1.20 eq 102");
    expect(cisco).toContain("deny ip any any log");
    expect(cisco).not.toContain("172.16.88.9");

    const nft = buildFirewallRules(edges, "nftables");
    expect(nft).toContain("ip saddr 10.10.2.10 ip daddr 10.10.1.20 tcp dport 102 accept");
    expect(nft).not.toContain("172.16.88.9");
  });

  it("leaves approved flows with missing evidence or a historical source out of preview", () => {
    const approved = { is_baseline_approved: true };
    const edges = [makeEdge({ ...approved, target_port: null }), makeEdge({ ...approved, provenance: "historical" }),
      makeEdge({ ...approved, transport: null }), makeEdge({ ...approved, protocol_confidence: "port_hint" })];
    expect(buildFirewallRules(edges, "cisco")).toContain("# BLOCKED:");
    expect(buildFirewallRules(edges, "cisco")).not.toContain("permit tcp");
  });
});

describe("CSV Export Utility (download.ts)", () => {
  it("escapes double quotes and prepends UTF-8 BOM for Excel Turkish compatibility", () => {
    expect(escapeCsvCell('PLC "Montaj" #1')).toBe('"PLC ""Montaj"" #1"');
    const csv = buildCsvContent(
      ["Cihaz", "IP"],
      [
        ['Siemens "S7-1500"', "10.10.1.20"],
        [null, "10.10.1.21"],
      ],
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Cihaz","IP"\r\n"Siemens ""S7-1500""","10.10.1.20"\r\n"","10.10.1.21"');
  });
});
