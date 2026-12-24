import { bi } from "../i18n";
import type { RiskRuleKey, RiskRulesCatalog, RiskStatus } from "../types/api";

export const RISK_STATUS_LABEL: Record<RiskStatus, string> = bi({
  open: ["Açık", "Open"],
  investigating: ["İnceleniyor", "Investigating"],
  accepted: ["Kabul Edildi", "Accepted"],
  resolved: ["Çözüldü", "Resolved"],
  false_positive: ["Yanlış Alarm", "False Positive"],
});

export const RISK_RULE_LABEL: Record<RiskRuleKey, string> = bi({
  NEW_ASSET: ["NEW_ASSET · Envanter Onayı Bekleyen Cihaz", "NEW_ASSET · Device Pending Inventory Approval"],
  UNKNOWN_OT_ASSET: ["UNKNOWN_OT_ASSET · Doğrulanmamış Endüstriyel Cihaz", "UNKNOWN_OT_ASSET · Unverified Industrial Device"],
  UNEXPECTED_COMMUNICATION: ["UNEXPECTED_COMMUNICATION · İncelenecek OT İletişimi", "UNEXPECTED_COMMUNICATION · OT Communication to Review"],
  UNAPPROVED_REMOTE_PATH: ["UNAPPROVED_REMOTE_PATH · Genel IP veya Uzak Yönetim Portu", "UNAPPROVED_REMOTE_PATH · Public IP or Remote Management Port"],
  KNOWN_VULNERABILITY: ["KNOWN_VULNERABILITY · Bilinen Güvenlik Açığı", "KNOWN_VULNERABILITY · Known Vulnerability"],
  ASSET_NOT_SEEN: ["ASSET_NOT_SEEN · Pasif Sensör Gözlem Aralığı", "ASSET_NOT_SEEN · Passive Sensor Observation Gap"],
  PURDUE_VIOLATION: ["PURDUE_VIOLATION · Purdue Yerleşimi İncelemesi", "PURDUE_VIOLATION · Purdue Placement Review"],
  CLEARTEXT_OT_ADMIN: ["CLEARTEXT_OT_ADMIN · Düz Metin Protokolü veya Port İpucu", "CLEARTEXT_OT_ADMIN · Cleartext Protocol or Port Hint"],
  DANGEROUS_OT_COMMAND: ["DANGEROUS_OT_COMMAND · OT Kontrol İşlevi Gözlemi", "DANGEROUS_OT_COMMAND · OT Control Function Observation"],
});

export function ruleCatalogPresentation(
  query: { isLoading: boolean; isError: boolean; data?: RiskRulesCatalog },
  t: (tr: string, en: string) => string,
) {
  if (query.isLoading) return { value: "—", hint: t("Katalog yükleniyor…", "Loading rule catalog…"), rules: [] };
  if (query.isError) return { value: "—", hint: t("Katalog alınamadı.", "Rule catalog could not be loaded."), rules: [] };
  const rules = query.data?.rules;
  if (!rules) return { value: "—", hint: undefined, rules: [] };
  return { value: rules.length, hint: rules.length ? undefined : t("Katalog boş.", "The rule catalog is empty."), rules };
}

