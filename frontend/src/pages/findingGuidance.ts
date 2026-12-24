import type { RiskFinding, RiskRuleKey } from "../types/api";

type Translate = (tr: string, en: string) => string;
type Text = [string, string];
const gap: Text = ["Bu ayrıntıyı açıklamak için saklanan kanıt yetersiz.", "The stored evidence is insufficient for this detail."];
const rules: Record<RiskRuleKey, { why: Text; checks: Text[] }> = {
  NEW_ASSET: {
    why: ["Envanter onayı cihazın sahipliğini ve beklenen kullanımını incelemeye yardımcı olur.", "Inventory review helps establish the device owner and expected use."],
    checks: [["Sorumlu ekibi ve envanter kaydını kontrol edin.", "Check the responsible team and inventory record."], ["Cihaz kimliğini yetkili envanter kaynağıyla karşılaştırın.", "Compare the device identity with an authorized inventory source."]],
  },
  UNKNOWN_OT_ASSET: {
    why: ["Tür ve üretici teyidi, üretim etkisini ve ilgili katalog kayıtlarını değerlendirmek için ayrı ayrı gerekir.", "Separate type and vendor confirmation supports production impact and catalog review."],
    checks: [["Cihaz türü ve üreticiyi yetkili bir kaynaktan ayrı ayrı teyit edin.", "Confirm the device type and vendor independently from an authorized source."], ["Model ve firmware bilgisini bakım kayıtlarıyla karşılaştırın.", "Compare model and firmware with maintenance records."]],
  },
  UNEXPECTED_COMMUNICATION: {
    why: ["Baseline durumu ve pasif işlev etiketleri inceleme bağlamı sağlar. Yetki ve işlem sonucu ayrı kanıt gerektirir.", "Baseline status and passive function labels provide review context. Authorization and outcome require separate evidence."],
    checks: [["Akışın işletme amacı ve kayıtlı baseline kararını kontrol edin.", "Check the purpose of the flow and its recorded baseline decision."], ["Onaylı süreç ve bakım kayıtlarıyla karşılaştırın.", "Compare against approved process and maintenance records."]],
  },
  UNAPPROVED_REMOTE_PATH: {
    why: ["Yönetim portları ve genel IP içeren yollar erişim politikası açısından incelenebilir. Gözlem tek başına erişim yetkisini belirleyemez.", "Management ports and paths involving a public IP warrant access-policy review. The observation alone cannot establish authorization."],
    checks: [["Kaynağın kimliğini ve sorumlu ekibi kontrol edin.", "Check the source identity and responsible team."], ["Planlı bakım ve yetkilendirilmiş erişim kayıtlarını inceleyin.", "Review scheduled maintenance and authorized access records."], ["Akışı mevcut erişim politikasıyla karşılaştırın.", "Compare the flow against the current access policy."]],
  },
  KNOWN_VULNERABILITY: {
    why: ["Yerel katalog eşleşmesi, ürün ve sürüm koşullarının incelenmesini gerektirir. Sömürü için ayrı kanıt gerekir.", "A local catalog match warrants review of the product and version criteria. Exploitation requires separate evidence."],
    checks: [["Katalog kaynağını ve etkilenen ürün kapsamını kontrol edin.", "Check the catalog source and affected product scope."], ["Üretici, model ve firmware teyitlerini ve ilgili bakım kaydını inceleyin.", "Review the vendor, model and firmware confirmations and relevant maintenance record."]],
  },
  ASSET_NOT_SEEN: {
    why: ["Pasif görünürlük boşluğu sensör kapsamı veya işletme döngüsüyle ilişkili olabilir. Cihaz durumu ayrı doğrulanır.", "A passive visibility gap may relate to sensor coverage or operating cycles. Device state requires separate confirmation."],
    checks: [["Sensörün kapsamasını, erişilebilirliğini ve gözlem saatini kontrol edin.", "Check sensor coverage, reachability and observation time."], ["Beklenen cihaz çalışma aralığını ve bakım takvimini karşılaştırın.", "Compare expected device operating periods and the maintenance schedule."]],
  },
  PURDUE_VIOLATION: {
    why: ["Gözlenen yolun kayıtlı segment tasarımıyla karşılaştırılması incelemeye yön verir. Politika değerlendirmesi ayrı bir adımdır.", "Comparing the observed path with the recorded segment design guides the review. Policy assessment is a separate step."],
    checks: [["İki ucun kayıtlı bölgesini ve Purdue katmanını kontrol edin.", "Check the recorded zone and Purdue layer for both endpoints."], ["Onaylı iletişim yolları ve güncel segment tasarımıyla karşılaştırın.", "Compare approved paths with the current segment design."]],
  },
  CLEARTEXT_OT_ADMIN: {
    why: ["Protokol veya port ipucu, iletişim korumasının gözden geçirilmesine yardımcı olur. Port bilgisi gerçek servisi tek başına doğrulamaz.", "A protocol or port hint helps prioritize transport protection review. A port alone does not verify the service."],
    checks: [["Gerçek servisi ve iletişim korumasını yetkili kayıtlarla kontrol edin.", "Check the actual service and transport protection against authorized records."], ["Akışın beklenen yönetim gereksinimleriyle uyumunu inceleyin.", "Review the flow against expected management requirements."]],
  },
  DANGEROUS_OT_COMMAND: {
    why: ["Pasif işlev etiketi, kontrol işlevinin incelenmesine yardımcı olur. Yetki, başarı ve üretim etkisi ayrı kanıt gerektirir.", "A passive function label helps identify a control operation for review. Authorization, success and production impact require separate evidence."],
    checks: [["Saklanan etiket, cihaz, yön ve zaman bilgisini karşılaştırın.", "Compare the stored label, device, direction and timestamp."], ["Operatör ve bakım kayıtlarında ilgili işlemi kontrol edin.", "Check operator and maintenance records for the corresponding operation."]],
  },
};

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function labels(value: unknown) {
  return Array.isArray(value) ? value.flatMap(item => text(item) ?? []).join(", ") : "";
}
const validCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const identifier = (name: unknown, ip: unknown) => [text(name), text(ip)].filter(Boolean).join(" · ");

function observation(finding: RiskFinding, t: Translate) {
  const data = finding.evidence.supporting_data ?? {};
  const src = identifier(data.source_name ?? finding.source_asset_name, data.source_ip);
  const dst = identifier(data.target_name ?? finding.target_asset_name, data.target_ip);
  const item = identifier(finding.asset_name, data.ip_address ?? finding.asset_ip);
  const port = validCount(data.target_port) ? data.target_port : null;
  const channels: string[] = [];
  const protocol = text(data.protocol)?.toUpperCase();
  if (src) channels.push(t("Kaynak " + src, "Source " + src));
  if (dst) channels.push(t("Hedef " + dst, "Destination " + dst));
  if (port !== null) channels.push(t("Hedef port " + port, "Destination port " + port));
  if (validCount(data.connection_count)) channels.push(t(data.connection_count + " kayıtlı oturum", data.connection_count + " recorded sessions"));
  if (protocol && protocol !== "UNKNOWN" && !protocol.endsWith("?") && data.protocol_confidence === "observed") channels.push(t("Pasif olarak gözlenen " + protocol, "Passively observed " + protocol));
  else if (protocol && data.protocol_confidence === "port_hint") channels.push(t("Port ipucu " + protocol, "Port hint " + protocol));
  else if (protocol) channels.push(t("Kanıt düzeyi belirsiz protokol etiketi " + protocol, "Protocol label of unknown evidence level " + protocol));

  switch (finding.rule_key) {
    case "NEW_ASSET":
      if (item || text(data.mac_address) || text(data.hostname)) return t(
        "Envanter onayı bekleyen cihaz kaydı " + (item || text(data.hostname) || text(data.mac_address)),
        "Device record pending inventory approval " + (item || text(data.hostname) || text(data.mac_address)),
      );
      break;
    case "UNKNOWN_OT_ASSET": {
      const protocols = labels(data.observed_protocols);
      const missing = [data.device_type_confirmed === false && t("tür", "type"), data.vendor_confirmed === false && t("üretici", "vendor")].filter(Boolean).join(", ");
      if (protocols || missing) return [item, protocols && t("Gözlenen protokoller " + protocols.toUpperCase(), "Observed protocols " + protocols.toUpperCase()),
        missing && t("Teyit bulunmayan alanlar " + missing, "Fields without confirmation " + missing)].filter(Boolean).join(". ");
      break;
    }
    case "UNEXPECTED_COMMUNICATION": {
      const functions = labels(data.modbus_write_functions);
      if (functions) return t("Pasif ayrıştırıcının kaydettiği Modbus işlev etiketleri " + functions, "Modbus function labels recorded by the passive parser " + functions);
      if (data.is_baseline_approved === false && text(data.communication_id)) channels.push(t("Değerlendirmede baseline onayı kaydedilmemiş", "No baseline approval recorded at assessment"));
      break;
    }
    case "UNAPPROVED_REMOTE_PATH":
      if (data.external_ip_involved === true) channels.push(t("Genel IP katılımı kaydedildi", "Public IP involvement recorded"));
      if (text(data.remote_admin_service)?.toUpperCase() !== protocol && text(data.remote_admin_service)) channels.push(t("Uzak yönetimle ilişkilendirilen port etiketi " + data.remote_admin_service, "Port label associated with remote management " + data.remote_admin_service));
      break;
    case "KNOWN_VULNERABILITY": {
      const entry = text(data.cve_id);
      if (finding.evidence_status === "invalid_catalog") return t("Geçersiz geçmiş katalog eşleşmesi kaydedilmiş.", "A historical catalog match was recorded and marked invalid.");
      if (entry && finding.evidence.vulnerability_verification === "verified_fields") return t("Kayıtlı alan teyitleriyle yerel katalog eşleşmesi " + entry, "Local catalog match with recorded field confirmations " + entry);
      if (entry) return t("Alan teyidi eksik katalog kaydı " + entry, "Catalog record without sufficient field confirmation " + entry);
      break;
    }
    case "ASSET_NOT_SEEN":
      if (validCount(data.days_unseen) && text(data.last_seen_at) && text(data.sensor_last_observation_at)) return t(
        "Cihaz ve sensörün kayıtlı gözlem zamanları arasında " + data.days_unseen + " gün var.",
        "The recorded device and sensor observation times are " + data.days_unseen + " days apart.",
      );
      break;
    case "CLEARTEXT_OT_ADMIN":
      if (text(data.cleartext_service)) channels.push(t("Kayıtlı servis etiketi " + data.cleartext_service, "Recorded service label " + data.cleartext_service));
      break;
    case "DANGEROUS_OT_COMMAND": {
      const commands = labels(data.ot_write_commands);
      if (commands) return t("Pasif ayrıştırıcının kaydettiği işlev etiketleri " + commands, "Function labels recorded by the passive parser " + commands);
      break;
    }
  }
  return channels.join(" · ") || t(...gap);
}

export function findingGuidance(finding: RiskFinding, t: Translate) {
  const rule = rules[finding.rule_key];
  const languageFallback: Text = ["Bu kural için inceleme açıklaması yok.", "Review guidance is unavailable for this rule."];
  return {
    observed: observation(finding, t),
    why: t(...(rule?.why ?? languageFallback)),
    checks: rule?.checks.map(check => t(...check)) ?? [],
    synthetic: finding.observation_scope === "demo" || finding.evidence.supporting_data?.catalog_origin === "synthetic",
  };
}
