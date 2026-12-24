import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IndustrialDevice } from "../components/dashboard/IndustrialDevice";
import { deviceIllustrationFor, deviceImageUrl } from "../components/dashboard/deviceAssets";
import { DEVICE_TYPES } from "../components/assetTaxonomy";
import graphite from "../components/dashboard/graphiteDeviceAssets.json";
import { DeviceHardwareChassisCard, recordedDestinationPorts } from "../components/deviceVisuals";

const fixture = vi.hoisted(() => ({ missing: false }));
vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => react.useState(fixture.missing && initial === "loading" ? "fallback" : initial),
  };
});
vi.mock("../i18n", async importOriginal => ({
  ...await importOriginal<typeof import("../i18n")>(),
  useLang: () => ({ t: (_tr: string, en: string) => en }),
}));

beforeEach(() => { fixture.missing = false; });

describe("Industrial device asset library", () => {
  it("covers all 23 stored types with 24 unique illustrations and the two PLC variants", () => {
    const types = Object.keys(DEVICE_TYPES);
    expect(types).toHaveLength(23);
    expect(Object.values(graphite)).toHaveLength(24);
    const slugs = types.map(type => deviceIllustrationFor("unknown_device", type).asset);
    slugs.push(deviceIllustrationFor("unknown_device", "plc", "compact").asset);
    expect(new Set(slugs)).toEqual(new Set(Object.values(graphite).map(item => item.asset)));
    expect(new Set(slugs).size).toBe(24);
    expect(deviceIllustrationFor("plc", "rtu", "compact").asset).toBe("rtu");
    expect(deviceIllustrationFor("server", "historian").asset).toBe("historian");
    expect(deviceIllustrationFor("network_device", "industrial_gateway").asset).toBe("industrial-gateway");
    expect(deviceIllustrationFor("network_device", "industrial_switch").asset).toBe("switch");
  });

  it("keeps legacy records compatible and gives an unknown detailed type a neutral illustration", () => {
    expect(deviceIllustrationFor("server", null).asset).toBe("server");
    expect(deviceIllustrationFor("network_device", "").asset).toBe("network-device");
    expect(deviceIllustrationFor("engineering_workstation").asset).toBe("engineering-workstation");
    expect(deviceIllustrationFor("plc", "unrecognized").asset).toBe("unknown-device");
    expect(deviceIllustrationFor("unknown_device").asset).toBe("unknown-device");
    expect(renderToStaticMarkup(<IndustrialDevice type="unknown_device" />)).toContain("/devices/graphite/unknown-device-256.webp");
  });

  it("chooses the PLC artwork from the form factor while using a generic label for missing or unknown form", () => {
    expect(deviceIllustrationFor("plc", null, "compact").asset).toBe("plc-compact");
    expect(deviceIllustrationFor("plc", "plc", "modular").asset).toBe("plc-modular");
    const unknown = renderToStaticMarkup(<IndustrialDevice type="plc" formFactor="rack" />);
    expect(unknown).toContain("plc-modular-256.webp");
    expect(unknown).toContain('alt="PLC illustration"');
    expect(renderToStaticMarkup(<IndustrialDevice type="plc" />)).toContain('alt="PLC illustration"');
  });

  it("selects identical hardware for the same identity in different industries", () => {
    const fixtures = [
      { asset_type: "plc" as const, device_type: "plc", form_factor: "compact", industry: "textile", model: "PX-20", role: "Loom speed" },
      { asset_type: "plc" as const, device_type: "plc", form_factor: "compact", industry: "water_wastewater", model: "PX-20", role: "Pump sequencing" },
    ];
    const views = fixtures.map(({ asset_type, device_type, form_factor }) =>
      renderToStaticMarkup(<IndustrialDevice type={asset_type} deviceType={device_type} formFactor={form_factor} />));
    expect(views[0]).toEqual(views[1]);
    expect(views[0]).toContain("plc-compact-256.webp");
  });

  it("requests the appropriate optimized image for each configured size", () => {
    expect(deviceImageUrl("plc-modular", "sm")).toMatch(/plc-modular-128\.webp$/);
    expect(deviceImageUrl("plc-modular", "md")).toMatch(/plc-modular-256\.webp$/);
    expect(deviceImageUrl("plc-modular", "lg")).toMatch(/plc-modular-512\.webp$/);
    expect(deviceImageUrl("plc-modular", "detail")).toMatch(/plc-modular-1024\.webp$/);
  });

  it("provides a category description and suppresses redundant decorative names", () => {
    expect(renderToStaticMarkup(<IndustrialDevice type="hmi" />)).toContain('alt="Operator panel (HMI) illustration"');
    expect(renderToStaticMarkup(<IndustrialDevice type="hmi" description="Control room panel" />)).toContain('alt="Control room panel"');
    expect(renderToStaticMarkup(<IndustrialDevice type="hmi" decorative />)).toContain('alt=""');
  });

  it("renders the accessible SVG fallback after a missing image", () => {
    fixture.missing = true;
    const html = renderToStaticMarkup(<IndustrialDevice type="hmi" description="Panel illustration" />);
    expect(html).toContain('data-image-state="fallback"');
    expect(html).toContain('role="img" aria-label="Panel illustration"');
    expect(html).toContain("<svg");
    expect(html).not.toContain(".webp");
  });

  it("falls back to a local neutral SVG when the explicit artwork has no matching legacy silhouette", () => {
    fixture.missing = true;
    const html = renderToStaticMarkup(<IndustrialDevice type="network_device" deviceType="router" />);
    expect(html).toContain('aria-label="Router illustration"');
    expect(html).toContain('data-image-state="fallback"');
    expect(html).toContain("<svg");
    expect(html).not.toContain(".webp");
  });

  it("shows recorded protocols without manufacturing ports or hardware status", () => {
    expect(recordedDestinationPorts([
      { target_port: null, protocol: "modbus", direction: "inbound" },
      { target_port: 502, protocol: "modbus", protocol_confidence: "port_hint", direction: "outbound" },
    ])).toEqual([{ port: 502, proto: "MODBUS?", direction: "outbound" }]);
    const html = renderToStaticMarkup(<DeviceHardwareChassisCard name="Demo PLC" assetType="plc" ip={null} mac={null}
      vendor="Siemens" model={null} firmware={null} serial={null} isVerified={false} criticality="low"
      protocols={["modbus"]} activePorts={[]} />);
    expect(html).toContain("MODBUS");
    expect(html).toContain("No destination ports recorded.");
    for (const fabricated of [":502", "LINK UP", "24VDC / RUN", "v2.9.4", "1000BASE-TX"]) {
      expect(html).not.toContain(fabricated);
    }
  });
});
