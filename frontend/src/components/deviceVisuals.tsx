import { useLang } from "../i18n";
import type { AssetCommunication, AssetType, Criticality } from "../types/api";
import { IndustrialDevice } from "./dashboard/IndustrialDevice";
import { deviceTypeLabel } from "./assetTaxonomy";
import { ASSET_TYPE_LABEL, Badge, CriticalityBadge, Panel } from "./ui";

export function vendorAccentColor(vendor?: string | null): {
  brand: string;
  series: string;
  bg: string;
  text: string;
  accent: string;
  chassisTop: string;
  chassisBottom: string;
} {
  const v = (vendor || "").toLowerCase();
  if (v.includes("siemens")) {
    return {
      brand: "SIEMENS",
      series: "SIMATIC S7 / TIA",
      bg: "#008080",
      text: "#FFFFFF",
      accent: "#00D4D4",
      chassisTop: "#27364B",
      chassisBottom: "#151E2D",
    };
  }
  if (v.includes("rockwell") || v.includes("allen-bradley")) {
    return {
      brand: "ALLEN-BRADLEY",
      series: "Logix5000 / CIP",
      bg: "#C8102E",
      text: "#FFFFFF",
      accent: "#F43F5E",
      chassisTop: "#2E323C",
      chassisBottom: "#181B22",
    };
  }
  if (v.includes("schneider") || v.includes("modicon")) {
    return {
      brand: "SCHNEIDER",
      series: "Modicon M580",
      bg: "#15803D",
      text: "#FFFFFF",
      accent: "#22C55E",
      chassisTop: "#24342F",
      chassisBottom: "#131D1A",
    };
  }
  if (v.includes("wonderware") || v.includes("aveva")) {
    return {
      brand: "AVEVA",
      series: "InTouch SCADA",
      bg: "#1D4ED8",
      text: "#FFFFFF",
      accent: "#38BDF8",
      chassisTop: "#1E293B",
      chassisBottom: "#0F172A",
    };
  }
  if (v.includes("omron")) {
    return {
      brand: "OMRON",
      series: "Sysmac NX/NJ",
      bg: "#1E40AF",
      text: "#FFFFFF",
      accent: "#60A5FA",
      chassisTop: "#1F2A40",
      chassisBottom: "#101726",
    };
  }
  if (v.includes("moxa") || v.includes("hirschmann") || v.includes("phoenix") || v.includes("cisco")) {
    return {
      brand: vendor!.toUpperCase(),
      series: "Industrial TSN/L2",
      bg: "#0369A1",
      text: "#FFFFFF",
      accent: "#38BDF8",
      chassisTop: "#1E293B",
      chassisBottom: "#0F172A",
    };
  }
  return {
    brand: vendor ? vendor.toUpperCase() : "INDUSTRIAL OT",
    series: "IEC-61131 Field Unit",
    bg: "#1E293B",
    text: "#E2E8F0",
    accent: "#38BDF8",
    chassisTop: "#263248",
    chassisBottom: "#111827",
  };
}

export function DeviceHardwareThumb({ assetType, deviceType, formFactor }: {
  assetType: AssetType; deviceType?: string | null; formFactor?: string | null;
}) {
  return <IndustrialDevice type={assetType} deviceType={deviceType} formFactor={formFactor} size="sm" decorative />;
}

export function recordedDestinationPorts(communications: readonly Pick<AssetCommunication, "target_port" | "protocol" | "protocol_confidence" | "direction">[]) {
  return communications.flatMap(({ target_port, protocol, protocol_confidence, direction }) => {
    if (target_port === null) return [];
    const inferred = protocol_confidence === "port_hint" || protocol.endsWith("?");
    const proto = protocol.replace(/\?+$/, "").toUpperCase() + (inferred ? "?" : "");
    return [{ port: target_port, proto, direction }];
  });
}

export function DeviceHardwareChassisCard({
  name, ip, mac, assetType, deviceType, formFactor, vendor, model, firmware, serial, purdueLevel, isVerified, criticality, protocols, activePorts,
}: {
  name: string;
  ip: string | null;
  mac: string | null;
  assetType: AssetType;
  deviceType?: string | null;
  formFactor?: string | null;
  vendor: string | null;
  model: string | null;
  firmware: string | null;
  serial: string | null;
  purdueLevel?: string;
  isVerified: boolean;
  criticality: Criticality;
  protocols: string[];
  activePorts: { port: number; proto: string; direction: string }[];
}) {
  const { t } = useLang();
  const facts = [
    [t("Cihaz türü", "Device type"), deviceType ? deviceTypeLabel(deviceType, t) : ASSET_TYPE_LABEL[assetType]],
    ["IP", ip],
    ["MAC", mac],
    [t("Üretici", "Vendor"), vendor],
    [t("Model", "Model"), model],
    ["Firmware", firmware],
    [t("Seri numarası", "Serial number"), serial],
    [t("Purdue katmanı", "Purdue level"), purdueLevel],
  ];
  const ports = [...new Map(activePorts.map(port => [`${port.direction}:${port.proto}:${port.port}`, port])).values()];
  return (
    <Panel title={name} actions={<>
      <CriticalityBadge value={criticality} />
      <Badge tone={isVerified ? "success" : "slate"}>{isVerified ? t("Doğrulandı", "Verified") : t("Doğrulama bekliyor", "Verification pending")}</Badge>
    </>}>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <figure className="grid justify-items-center gap-2 rounded-(--fg-radius-panel) border border-fg-border bg-fg-bg px-3 py-2">
          <IndustrialDevice type={assetType} deviceType={deviceType} formFactor={formFactor} size="detail" />
          <figcaption className="text-center text-xs text-fg-secondary">{t("Cihaz kategorisini temsil eden illüstrasyon", "Illustration of the device category")}</figcaption>
        </figure>
        <div className="min-w-0 space-y-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
            {facts.map(([label, value]) => <div key={label} className="min-w-0">
              <dt className="text-xs text-fg-secondary">{label}</dt>
              <dd className="break-words font-medium text-fg-text">{value || "—"}</dd>
            </div>)}
          </dl>
          <section className="space-y-2 border-t border-fg-border pt-3">
            <h3 className="text-sm font-semibold">{t("Kayıtlı protokoller ve hedef portlar", "Recorded protocols and destination ports")}</h3>
            {protocols.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label={t("Protokoller", "Protocols")}>
              {protocols.map(protocol => <li key={protocol}><Badge tone="navy">{protocol.toUpperCase()}</Badge></li>)}
            </ul>}
            {ports.length === 0
              ? <p className="text-xs text-fg-secondary">{t("Kayıtlı hedef port yok.", "No destination ports recorded.")}</p>
              : <ul className="flex flex-wrap gap-2">
                  {ports.slice(0, 6).map(({ port, proto, direction }) => <li key={`${direction}:${proto}:${port}`}>
                    <Badge tone="mono">:{port} · {proto} · {direction === "inbound" ? t("gelen", "inbound") : t("giden", "outbound")}</Badge>
                  </li>)}
                </ul>}
            {ports.length > 6 && <p className="text-xs text-fg-secondary">{t(`İlk 6 / ${ports.length} kayıt`, `First 6 of ${ports.length} records`)}</p>}
          </section>
        </div>
      </div>
    </Panel>
  );
}
