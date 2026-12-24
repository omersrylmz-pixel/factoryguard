import type { AssetType } from "../../types/api";
import { deviceTypeLabel, type FormFactor } from "../assetTaxonomy";
import graphite from "./graphiteDeviceAssets.json";

export type DeviceType = AssetType | "rtu";
export type DeviceSize = keyof typeof deviceSizes;

export const deviceSizes = {
  sm: { width: 58, height: 42, image: 128 },
  md: { width: 108, height: 75, image: 256 },
  lg: { width: 164, height: 114, image: 512 },
  detail: { width: 320, height: 212, image: 1024 },
} as const;

const plcFormFactors = ["compact", "modular"] as const satisfies readonly FormFactor[];
type Translate = Parameters<typeof deviceTypeLabel>[1];

const svgFallback: Partial<Record<string, DeviceType>> = {
  plc: "plc", rtu: "rtu", hmi: "hmi", scada_server: "scada_server",
  engineering_workstation: "engineering_workstation", industrial_switch: "network_device",
};

export function deviceIllustrationFor(assetType: string, deviceType?: string | null, formFactor?: string | null) {
  const requested = deviceType?.trim() || assetType;
  const [compact, modular] = plcFormFactors;
  const requestedKey = requested === "plc" ? `plc:${formFactor === compact ? compact : modular}` : requested;
  const available = Object.hasOwn(graphite, requestedKey);
  const key = available ? requestedKey as keyof typeof graphite : "unknown_device";
  const type = available ? requested : "unknown_device";
  return { ...graphite[key], type, svgType: svgFallback[type] ?? "unknown_device" as DeviceType };
}

export function illustrationLabel(type: string, formFactor: string | null | undefined, t: Translate) {
  const [compact, modular] = plcFormFactors;
  if (type === "plc" && formFactor === compact) return t("Kompakt PLC temsili", "Compact PLC illustration");
  if (type === "plc" && formFactor === modular) return t("Modüler PLC temsili", "Modular PLC illustration");
  const label = deviceTypeLabel(type, t);
  return t(`${label} temsili`, `${label} illustration`);
}

export function deviceImageUrl(asset: string, size: DeviceSize) {
  return `${import.meta.env.BASE_URL}devices/graphite/${asset}-${deviceSizes[size].image}.webp`;
}
