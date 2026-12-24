import type { Asset, AssetDetail, EvidenceScope, FieldEvidence, RiskFinding } from "../types/api";

export type Translate = (tr: string, en: string) => string;
export const inventoryApproval = (verified: boolean, t: Translate) =>
  verified ? t("Onaylı", "Approved") : t("Beklemede", "Pending");

export function deviceEvidenceScope(asset: AssetDetail): Exclude<EvidenceScope, "all"> {
  if (asset.observation_times?.sensor) return "sensor";
  if (asset.evidence_origin === "demo") return "demo";
  if (asset.observation_times?.historical) return "historical";
  return "unknown";
}

export function currentAssetFindings(findings: RiskFinding[], scope: EvidenceScope = "all") {
  return findings.filter(finding => (!finding.evidence_status || finding.evidence_status === "current")
    && (scope === "all" || (finding.observation_scope ?? "unknown") === scope)
    && (finding.status === "open" || finding.status === "investigating"));
}

export function fieldStatus(status: FieldEvidence["status"] | undefined, t: Translate) {
  if (status === "verified") return t("Teyit edildi", "Confirmed");
  if (status === "inferred") return t("Tahmin", "Inferred");
  if (status === "unverified") return t("Teyit edilmedi", "Unconfirmed");
  return "—";
}

export function assetName(asset: Pick<Asset, "name" | "hostname" | "model">, t: Translate) {
  return asset.name || asset.hostname || asset.model || t("Adsız cihaz", "Unnamed device");
}

export function localAssetMatch(asset: Asset, filters: { model: string; protocol: string; typeStatus: string }) {
  const model = filters.model.trim().toLowerCase();
  const protocol = filters.protocol.trim().toLowerCase();
  return (!model || [asset.model, asset.model_family].some(value => value?.toLowerCase().includes(model)))
    && (!protocol || asset.observed_protocols?.some(value => value.toLowerCase() === protocol))
    && (!filters.typeStatus || (asset.field_evidence?.device_type?.status ?? "unknown") === filters.typeStatus);
}

export function macVendorHint(asset: Pick<AssetDetail, "classification_reasons">) {
  return asset.classification_reasons.flatMap(reason => {
    const match = /^Pasif MAC OUI donanım ipucu: (.+) \(Doğrulanmadı\)$/.exec(reason);
    return match ? [{ value: match[1], reason }] : [];
  })[0];
}

export function classificationReason(reason: string, t: Translate) {
  if (reason === "Cihaz türü alan bazında teyit edildi")
    return t("Cihaz türü alan bazında teyit edildi.", "The device type field was confirmed.");
  if (reason === "Kullanıcı tarafından manuel olarak doğrulandı")
    return t("Envanter kaydı elle onaylandı.", "The inventory record was manually approved.");
  const prefix = "Gözlemlenen endüstriyel protokol: ";
  if (reason.startsWith(prefix)) {
    const protocols = reason.slice(prefix.length).toUpperCase();
    return t(`Gözlemlenen endüstriyel protokol: ${protocols}`, `Observed industrial protocol: ${protocols}`);
  }
  return reason;
}

export const assetTabs = ["overview", "evidence", "communications", "findings", "history"] as const;
export type AssetTab = typeof assetTabs[number];

export function nextAssetTab(tab: AssetTab, key: string) {
  const index = assetTabs.indexOf(tab);
  if (key === "Home") return assetTabs[0];
  if (key === "End") return assetTabs[assetTabs.length - 1];
  if (key === "ArrowRight" || key === "ArrowLeft") {
    return assetTabs[(index + (key === "ArrowRight" ? 1 : -1) + assetTabs.length) % assetTabs.length];
  }
  return undefined;
}
