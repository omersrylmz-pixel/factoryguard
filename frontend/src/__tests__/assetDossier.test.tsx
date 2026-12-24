import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { AssetEvidence, AssetGeneral, AssetHistory, AssetCommunications } from "../components/AssetDossier";
import { assetName, fieldStatus, localAssetMatch, macVendorHint, nextAssetTab } from "../components/assetRecords";
import AssetDetailPage from "../pages/AssetDetailPage";
import AssetsPage from "../pages/AssetsPage";
import type { AssetDetail, AssetPage } from "../types/api";

const context = vi.hoisted(() => ({ org: "north", english: true }));
vi.mock("../hooks/useAuth", () => ({ useAuth: () => ({ activeOrg: { id: context.org }, canEditAssets: false, canAdmin: false }) }));
vi.mock("../i18n", async load => ({
  ...await load<typeof import("../i18n")>(),
  useLang: () => ({ t: (tr: string, en: string) => context.english ? en : tr, locale: context.english ? "en-GB" : "tr-TR" }),
}));
const asset = {
  id: "plc", organization_id: "north", site_id: "site", asset_type: "plc", device_type: "plc",
  name: "Fixture PLC", model: "PX-20", model_family: "PX", ip_address: "192.0.2.8",
  mac_address: null, hostname: null, criticality: "high", is_verified: true,
  evidence_origin: "demo", observed_protocols: ["modbus"], field_evidence: {
    device_type: { source: "demo", status: "inferred" },
    model: { source: "legacy", status: "unverified" },
  },
  classification_reasons: ["Pasif MAC OUI donanım ipucu: Vendor (Fixture) (Doğrulanmadı)", "Kullanıcı tarafından manuel olarak doğrulandı"],
  communications: [], observations: [], identifiers: [], risk_findings: [],
} as unknown as AssetDetail;
const en = (_tr: string, english: string) => english;
const render = (element: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>);

describe("07C inventory and evidence", () => {
  it("filters complete results by exact observed protocol and independent field status", () => {
    expect(localAssetMatch(asset, { model: "px", protocol: "MODBUS", typeStatus: "inferred" })).toBe(true);
    expect(localAssetMatch(asset, { model: "", protocol: "mod", typeStatus: "" })).toBe(false);
    expect(localAssetMatch(asset, { model: "", protocol: "", typeStatus: "verified" })).toBe(false);
    expect(localAssetMatch({ ...asset, field_evidence: undefined }, { model: "", protocol: "", typeStatus: "unknown" })).toBe(true);
  });

  it("does not equate inventory approval with field confirmation", () => {
    const html = render(<AssetGeneral asset={asset} communications={0} sessions={null} open={0} score={null} onEvidence={() => {}} />);
    expect(html).toContain("The inventory record is approved.");
    expect(html).toContain("The PLC type is unconfirmed.");
    expect(html).toContain("—");
    expect(html).not.toContain("0/100");
    expect(fieldStatus(undefined, en)).toBe("—");
  });

  it("preserves demo and legacy sources and reads only the stored OUI hint", () => {
    expect(macVendorHint(asset)?.value).toBe("Vendor (Fixture)");
    expect(macVendorHint({ classification_reasons: ["Manufacturer: Vendor"] })).toBeUndefined();
    const html = render(<AssetEvidence asset={asset} />);
    expect(html).toContain("Record origin: Demo");
    expect(html).toContain("Legacy record");
    expect(html).toContain("Inferred");
    expect(html).toContain("MAC OUI");
    expect(html).toContain("The inventory record was manually approved.");
    expect(html).not.toContain("%");
  });

  it("uses neutral unknown hardware and no fake history", () => {
    const unknown = { ...asset, asset_type: "unknown_device" as const, device_type: null, name: null, model: null, field_evidence: {} };
    expect(assetName(unknown, en)).toBe("Unnamed device");
    expect(render(<AssetGeneral asset={unknown} communications={0} sessions={null} open={0} score={null} onEvidence={() => {}} />))
      .toContain("/devices/graphite/unknown-device-1024.webp");
    expect(render(<AssetHistory asset={unknown} canReadAudit={false} audit={[]} auditLoading={false} auditError={null} limited={false} />))
      .toContain("No timestamped history recorded.");
  });

  it("deep-links to the exact communication record and keeps historical provenance", () => {
    const communication = { id: "comm-77", direction: "inbound", protocol: "modbus", target_port: 502,
      peer_name: "Remote PLC", provenance: "historical", connection_count: 6 } as const;
    const html = render(<AssetCommunications asset={{ ...asset, communications: [communication as unknown as AssetDetail["communications"][number]] }} />);
    expect(html).toContain("/network?relationship=comm-77");
    expect(html).toContain("Historical analysis");
    expect(html).toContain("502");
  });

  it("supports keyboard tab order and localized evidence labels", () => {
    expect(nextAssetTab("overview", "ArrowLeft")).toBe("history");
    expect(nextAssetTab("history", "ArrowRight")).toBe("overview");
    expect(nextAssetTab("findings", "Home")).toBe("overview");
    expect(nextAssetTab("overview", "End")).toBe("history");
    expect(nextAssetTab("overview", "Escape")).toBeUndefined();
    context.english = false;
    try { expect(render(<AssetEvidence asset={asset} />)).toContain("Kayıt kökeni: Demo"); }
    finally { context.english = true; }
  });

  it("describes audit changes only from stored field transitions", () => {
    const html = render(<AssetHistory asset={asset} canReadAudit auditLoading={false} auditError={null} limited={false}
      audit={[{ id: "edit", user_id: null, target_id: asset.id, target_type: "asset", action: "asset.update",
        ip_address: null, created_at: "2026-12-18T12:00:00Z", metadata: { changes: {
          device_type: { old: "plc", new: "rtu" },
          field_evidence: { old: { device_type: { status: "verified" } }, new: { device_type: { status: "unverified" } } },
        } } }]} />);
    expect(html).toContain("Classification changed");
    expect(html).toContain("Field confirmation removed");
    expect(html).not.toContain("Field confirmed");
  });

  it("scopes inventory results and hides bulk, import and edit controls for a viewer", () => {
    const client = new QueryClient();
    client.setQueryData(["assets", "north", "page", "scope=sensor&limit=15&offset=0"], { total: 1, items: [asset],
      counts: { total: 1, verified: 1, unverified: 0, industrial: 1 } } satisfies AssetPage);
    client.setQueryData(["asset", "north", "plc"], asset);
    const page = (path: string) => renderToStaticMarkup(<QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Routes>
        <Route path="/assets" element={<AssetsPage />} /><Route path="/assets/:id" element={<AssetDetailPage />} />
      </Routes></MemoryRouter></QueryClientProvider>);
    try {
      const list = page("/assets");
      expect(list).toContain("Fixture PLC");
      expect(list).not.toContain("Import CSV Inventory");
      expect(list).not.toContain("Verify all organization assets");
      const detail = page("/assets/plc?tab=evidence");
      expect(detail).toContain('role="tab"');
      expect(detail).toContain("Classification basis");
      expect(detail).not.toContain("Edit details");
      client.getQueryCache().find({ queryKey: ["assets", "north", "page", "scope=sensor&limit=15&offset=0"] })!
        .setState({ status: "error", error: new Error("Inventory unavailable") });
      expect(page("/assets")).toContain("Inventory unavailable");
      expect(page("/assets")).not.toContain("Fixture PLC");
      context.org = "south";
      expect(page("/assets")).not.toContain("Fixture PLC");
      expect(page("/assets/plc")).not.toContain("Fixture PLC");
    } finally { context.org = "north"; client.clear(); }
  });
});
