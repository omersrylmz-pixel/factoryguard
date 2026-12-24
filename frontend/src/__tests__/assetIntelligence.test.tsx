import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DeviceTypeOptions } from "../components/DeviceTypeOptions";
import { deviceTypeLabel, identityStatusLabel, intelligenceSourceLabel } from "../components/assetTaxonomy";
import { deviceIllustrationFor } from "../components/dashboard/deviceAssets";
import { networkLayer } from "../components/network/networkLayout";

const language = vi.hoisted(() => ({ en: false }));
vi.mock("../i18n", () => ({ useLang: () => ({ t: (tr: string, en: string) => language.en ? en : tr }) }));

describe("Asset intelligence UI", () => {
  it("lists all device types in localized groups", () => {
    const render = () => renderToStaticMarkup(<select><DeviceTypeOptions /></select>);
    const turkish = render();
    expect(turkish.match(/<option /g)).toHaveLength(23);
    expect(turkish).toContain('label="Denetim sistemleri"');
    expect(turkish).toContain("Uzak terminal birimi (RTU)");
    language.en = true;
    expect(render()).toContain("Remote terminal unit (RTU)");
    expect(render()).toContain('label="Network infrastructure"');
    language.en = false;
  });

  it("keeps source, verification and localized type independent", () => {
    const tr = (first: string) => first;
    const en = (_first: string, second: string) => second;
    expect(deviceTypeLabel("historian", en)).toBe("Process historian");
    expect(identityStatusLabel("inferred", tr)).toBe("Tahmin");
    expect(identityStatusLabel("verified", en)).toBe("Field verified");
    expect(intelligenceSourceLabel("demo", en)).toBe("Demo");
    expect(identityStatusLabel(undefined, en)).toBe("Unknown");
  });

  it("uses structured form factors and neutral images for unsupported equipment", () => {
    expect(deviceIllustrationFor("unknown_device", "plc", "compact").asset).toBe("plc-compact");
    expect(deviceIllustrationFor("unknown_device", "plc", "modular").asset).toBe("plc-modular");
    expect(deviceIllustrationFor("plc", "rtu").asset).toBe("rtu");
    expect(deviceIllustrationFor("scada_server", "historian").asset).toBe("historian");
    expect(deviceIllustrationFor("network_device", "industrial_gateway").asset).toBe("industrial-gateway");
    expect(deviceIllustrationFor("network_device", "router").asset).toBe("router");
    expect(deviceIllustrationFor("unknown_device", "remote_io").asset).toBe("remote-io");
    expect(deviceIllustrationFor("server").asset).toBe("server");
    expect(deviceIllustrationFor("network_device", "unknown_future_type").asset).toBe("unknown-device");
  });

  it("preserves unclassified Purdue assignments despite the legacy type", () => {
    expect(networkLayer("server", "Belirsiz · Sınıflandırılmadı")).toBe("unknown");
    expect(networkLayer("unknown_device", "L1/L2 · Muhtemel OT Kontrol")).toBe("unknown");
    expect(networkLayer("plc", "L1 · Saha Kontrol")).toBe("L1");
  });
});
