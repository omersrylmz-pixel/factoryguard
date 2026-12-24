import type { CaptureProvenance, CommunicationEdge, FlowContribution, ObservationStatus, RiskPosture, Sensor, SensorConnection, SensorHealth, SensorHealthSummary } from "../types/api";

type Translate = (tr: string, en: string) => string;

export function posturePresentation(posture: RiskPosture | undefined, isError: boolean, t: Translate) {
  const score = !isError && posture?.evidence_status === "ready" ? posture.health_score : null;
  const tone = score == null ? "slate" : score >= 75 ? "emerald" : score >= 40 ? "amber" : "red";
  const label = isError
    ? t("Duruş verisi alınamadı", "Posture request failed")
    : score != null && posture?.grade
      ? t(`Derece ${posture.grade}`, `Grade ${posture.grade}`)
      : posture?.evidence_status === "stale"
        ? t("Gözlem verisi eski", "Stale observations")
        : posture?.evidence_reason === "no_assets"
          ? t("Operasyonel varlık yok", "No operational assets")
          : posture
            ? t("Yeterli gözlem yok", "Insufficient observations")
            : t("Duruş verisi bekleniyor", "Awaiting posture data");
  return { score, value: score == null ? "—" : `${score}/100`, label, tone } as const;
}

export function observationLabel(status: ObservationStatus, t: Translate): string {
  const labels = {
    fresh: t("Güncel gözlem", "Fresh observations"),
    stale: t("Gözlemler eski", "Stale observations"),
    historical: t("Geçmiş kayıt analizi", "Historical analysis"),
    demo: t("Demo verisi", "Demo data"),
    unknown: t("Gözlem kaynağı bilinmiyor", "Unknown observation source"),
    no_observations: t("Gözlem yok", "No observations"),
  };
  return labels[status];
}

export function sensorConnection(sensor: Sensor): SensorConnection {
  if (sensor.health) return sensor.health.connection_status;
  if (sensor.connectivity_status === "revoked") return "disabled";
  if (sensor.is_connected === true) return "online";
  return sensor.is_connected === false ? "offline" : "unknown";
}

export function availabilityLabel(status: Sensor["connectivity_status"] | SensorConnection, t: Translate): string {
  switch (status) {
    case "revoked": case "disabled": return t("Devre dışı", "Disabled");
    case "active": case "online": return t("Çevrimiçi", "Online");
    case "offline": return t("Çevrimdışı", "Offline");
    case "awaiting_first_contact": return t("İlk temas bekleniyor", "Awaiting first contact");
    default: return t("Bağlantı bilinmiyor", "Connection unknown");
  }
}

export function sensorCounts(sensors: readonly Sensor[]): SensorHealthSummary {
  const counts = { total: sensors.length, online: 0, offline: 0, awaiting_first_contact: 0, disabled: 0, unknown: 0, requires_attention: 0 };
  for (const sensor of sensors) {
    counts[sensorConnection(sensor)] += 1;
    counts.requires_attention += Number(sensor.health?.requires_attention === true);
  }
  return counts;
}

export function sensorCountNotes(counts: SensorHealthSummary, t: Translate) {
  return [
    counts.offline ? t(`${counts.offline} çevrimdışı`, `${counts.offline} offline`) : null,
    counts.awaiting_first_contact ? t(`${counts.awaiting_first_contact} ilk teması bekliyor`, `${counts.awaiting_first_contact} awaiting first contact`) : null,
    counts.requires_attention ? t(`${counts.requires_attention} inceleme gerekli`, `${counts.requires_attention} need attention`) : null,
    counts.disabled ? t(`${counts.disabled} devre dışı`, `${counts.disabled} disabled`) : null,
    counts.unknown ? t(`${counts.unknown} bağlantı bilinmiyor`, `${counts.unknown} connection unknown`) : null,
  ].filter(Boolean).join(" · ");
}

export function operationalObservationLabel(status: SensorHealth["observation_status"], t: Translate) {
  return {
    current: t("Güncel operasyonel gözlem", "Current operational observation"),
    delayed: t("Gecikmiş operasyonel gözlem", "Delayed operational observation"),
    no_observations: t("Henüz operasyonel gözlem yok", "No operational observation yet"),
    unmeasurable: t("Operasyonel gözlem ölçülemiyor", "Operational observation unknown"),
    not_applicable: t("Arşiv profili", "Archive profile"),
  }[status];
}

export function sensorOverallLabel(status: SensorHealth["overall_status"], t: Translate) {
  return {
    normal: t("Bildirilen göstergeler normal", "Reported indicators normal"),
    setup_pending: t("Kurulum bekliyor", "Setup pending"),
    review: t("İnceleme gerekli", "Review needed"),
    delayed: t("Gecikme", "Delayed"),
    critical: t("Kritik sorun", "Critical issue"),
    disconnected: t("Bağlantı kesildi", "Disconnected"),
    disabled: t("Devre dışı", "Disabled"),
    insufficient_data: t("Yetersiz veri", "Insufficient data"),
  }[status];
}

export function sensorDeliveryLabel(status: SensorHealth["delivery_status"], t: Translate) {
  return {
    no_delivery: t("Henüz teslim yok", "No delivery yet"),
    successful: t("Son teslim başarılı", "Last delivery successful"),
    pending: t("Teslim bekliyor", "Pending delivery"),
    retrying: t("Yeniden deniyor", "Retrying"),
    delayed: t("Teslim gecikmiş", "Delivery delayed"),
    identity_issue: t("Kimlik sorunu", "Identity issue"),
    quarantined: t("Kalıcı ret veya karantina", "Permanent rejection or quarantine"),
    unknown: t("Teslim durumu bilinmiyor", "Delivery status unknown"),
  }[status];
}

export function sensorSummary(sensors: readonly Sensor[] | undefined, isError: boolean, t: Translate) {
  if (isError) return { availability: t("Sensör durumu alınamadı", "Sensor status request failed"), observations: "" };
  if (!sensors) return { availability: t("Sensör durumu bekleniyor", "Awaiting sensor status"), observations: "" };
  if (sensors.length === 0) {
    return { availability: t("Sensör yok", "No sensor"), observations: observationLabel("no_observations", t) };
  }

  const counts = sensorCounts(sensors);
  const availability = t(`${counts.online}/${counts.total} çevrimiçi`, `${counts.online}/${counts.total} online`);
  if (sensors.some(sensor => sensor.health)) {
    const labels = new Map<string, number>();
    for (const sensor of sensors) {
      const label = operationalObservationLabel(sensor.health?.observation_status ?? "unmeasurable", t);
      labels.set(label, (labels.get(label) ?? 0) + 1);
    }
    return { availability, observations: Array.from(labels, ([label, count]) => `${count} · ${label}`).join(" / ") };
  }
  const statuses: ObservationStatus[] = ["fresh", "stale", "historical", "unknown", "demo", "no_observations"];
  const observation = statuses.find(status => sensors.some(sensor => sensor.observation_status === status));
  return {
    availability,
    observations: observationLabel(observation ?? "no_observations", t),
  };
}

export function provenanceLabel(source: CaptureProvenance | undefined | null, t: Translate): string {
  if (source === "sensor") return t("Sensör gözlemi", "Sensor observation");
  if (source === "historical") return t("Geçmiş kayıt analizi", "Historical analysis");
  if (source === "demo") return t("Demo verisi", "Demo data");
  if (source === "mixed") return t("Birden fazla kaynak", "Mixed sources");
  return t("Kaynak bilinmiyor", "Unknown source");
}

export function flowContributionSummary(contributions: FlowContribution[], t: Translate) {
  return contributions.map(row => `${provenanceLabel(row.provenance, t)} (${row.input_format}) · ${row.connection_count}`).join(" / ");
}

export function filterHistoricalFlows(edges: readonly CommunicationEdge[], protocol: string, search: string) {
  const query = search.trim().toLowerCase();
  return edges.filter(edge => {
    const detected = edge.protocol.replace(/\?+$/, "").toUpperCase();
    const endpoints = `${edge.source_ip ?? ""} ${edge.source_label} ${edge.target_ip ?? ""} ${edge.target_label}`;
    return (protocol === "ALL" || protocol === detected)
      && `${endpoints} ${detected} ${edge.target_port ?? ""}`.toLowerCase().includes(query);
  }).sort((a, b) => Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at) || a.id.localeCompare(b.id));
}
export const evidenceScopes = ["sensor", "historical", "demo", "unknown", "all"] as const;

export function evidenceScopeLabel(scope: typeof evidenceScopes[number], t: (tr: string, en: string) => string) {
  if (scope === "sensor") return t("Operasyonel sensör", "Operational sensor");
  if (scope === "historical") return t("Geçmiş analiz", "Historical analysis");
  if (scope === "demo") return "Demo";
  if (scope === "unknown") return t("Kaynağı belirsiz", "Unknown source");
  return t("Tüm kaynaklar", "All sources");
}

export function explicitBaselineLabel(approved: boolean | null | undefined, t: (tr: string, en: string) => string) {
  if (approved == null) return "—";
  return approved ? t("Kalıcı onay var", "Explicitly approved") : t("Kalıcı onay yok", "No explicit approval");
}
