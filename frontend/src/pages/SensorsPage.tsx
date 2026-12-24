import { ProtocolReference } from "../components/sensors/ProtocolReference";
import { availabilityLabel, evidenceScopeLabel, filterHistoricalFlows, flowContributionSummary, observationLabel, operationalObservationLabel, provenanceLabel, sensorConnection, sensorCountNotes, sensorCounts, sensorDeliveryLabel, sensorOverallLabel, sensorSummary } from "../utils/telemetryStatus";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { Link, useSearchParams } from "react-router";
import { TechnicalValue } from "../components/reactBits";
import {
  Badge,
  Button,
  Card,
  CopyButton,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  ProtocolBadge,
  Select,
  StatCard,
  formatDate,
} from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api, apiBinaryUpload } from "../services/api";
import { downloadJsonFile } from "../utils/download";
import type {
  CommunicationGraph,
  Sensor,
  SensorDetail,
  SensorPairingCode,
  SensorUploadAnalyzeResult,
  Site,
} from "../types/api";

type SourceProfile = NonNullable<Sensor["source_profile"]>;

export function QueueReport({ sensor }: { sensor: Sensor }) {
  const { t } = useLang();
  const health = sensor.health;
  const queue = sensor.last_queue_health;
  const date = (value?: string | null) => value ? formatDate(value) : "—";
  const stale = health ? health.measurement_freshness === "stale" : sensor.queue_health_status === "stale";
  const percent = (value?: number | null) => value == null ? "—" : t(`%${value}`, `${value}%`);
  const quantity = (value: number | null | undefined, unit: string) => value == null ? "—" : `${value} ${unit}`;
  const storageLabels: Record<string, string> = {
    available: t("Uygun", "Available"),
    queue_capacity: t("Kuyruk sınırında", "Queue limit reached"),
    disk_reserve: t("Disk rezervi sınırında", "Disk reserve reached"),
    disk_full: t("Disk dolu", "Disk full"),
    sqlite_write_error: t("SQLite yazma hatası", "SQLite write error"),
    source_unavailable: t("Kaynak kullanılamıyor", "Source unavailable"),
    source_io_error: t("Kaynak okuma hatası", "Source read error"),
    source_record_invalid: t("Kaynak kaydı geçersiz", "Invalid source record"),
  };
  const reasonLabels: Record<string, string> = {
    ...storageLabels,
    delivery_identity: t("Teslim kimliği reddedildi", "Delivery identity rejected"),
    delivery_quarantine: t("Reddedilen parti saklanıyor", "Rejected batch retained"),
    delivery_retry: t("Teslim yeniden deneniyor", "Delivery is being retried"),
    delivery_failed: t("Son teslim denemesi başarısız", "Last delivery attempt failed"),
    queue_aged: t("Kuyruk yaş sınırında", "Queue reached its age threshold"),
    queue_backlog: t("Bekleyen teslimler var", "Deliveries pending"),
    coverage_gaps_detected: t("Kapsama boşluğu tespit edildi", "Coverage gap detected"),
    event_time_future: t("Gelecek zamanlı olay kaydedildi", "Future-dated event recorded"),
    source_evidence_incomplete: t("Kaynak kanıtı yetersiz", "Source evidence incomplete"),
    delayed_source_events: t("Gecikmiş operasyonel kayıt alındı", "Delayed operational record received"),
    queue_measurement_stale: t("Kuyruk ölçümü eski", "Queue report stale"),
    last_contact_expired: t("Son temas bağlantı eşiğini aştı", "Last contact exceeded the connectivity threshold"),
    first_contact_pending: t("İlk temas bekleniyor", "Awaiting first contact"),
    sensor_disabled: t("Sensör devre dışı", "Sensor disabled"),
    operational_observation_delayed: t("Son operasyonel gözlem eski", "Last operational observation is stale"),
    operational_observation_missing: t("Henüz operasyonel gözlem yok", "No operational observation yet"),
  };
  const missingLabels: Record<string, string> = {
    physical_capture: t("fiziksel yakalama", "physical capture"),
    zeek_process: t("Zeek süreci", "Zeek process"),
    nic_health: t("ağ arayüzü", "network interface"),
    packet_loss: t("paket kaybı", "packet loss"),
    clock_offset: t("saat sapması", "clock offset"),
    authenticated_contact: t("doğrulanmış temas", "authenticated contact"),
    operational_observation: t("operasyonel gözlem", "operational observation"),
    delivery: t("teslim", "delivery"),
    queue: t("kuyruk", "queue"),
    queue_capacity: t("kuyruk kapasitesi", "queue capacity"),
    storage: t("depolama", "storage"),
    coverage: t("kapsama", "coverage"),
    current_queue_report: t("güncel kuyruk bildirimi", "current queue report"),
    data_quality: t("veri kalitesi", "data quality"),
  };
  const storageStopped = queue?.storage_status && ["queue_capacity", "disk_reserve", "disk_full", "sqlite_write_error"].includes(queue.storage_status);
  const queueLabels = {
    empty: t("Boş", "Empty"), backlog: t("Birikmiş", "Backlog"), aged: t("Yaş sınırında", "Aged"),
    capacity: t("Kapasite sınırında", "At capacity"), unknown: t("Bilinmiyor", "Unknown"),
  };
  const coverageLabels = {
    gaps_detected: t("Boşluk tespit edildi", "Gap detected"),
    no_detected_gaps: t("Tespit edilen boşluk yok", "No detected gaps"),
    unknown: t("Bilinmiyor", "Unknown"),
  };
  const qualityLabels = {
    accepted: t("Son kaynak kanıtı kabul edildi", "Latest source evidence accepted"),
    delayed: t("Gecikmiş kayıt", "Delayed record"), attention: t("İnceleme gerekli", "Review needed"),
    unknown: t("Bilinmiyor", "Unknown"),
  };
  const fields = [
    ...(health ? [
      [t("Güncel kuyruk / depolama", "Current queue / storage"), `${queueLabels[health.queue.status]} / ${storageLabels[health.storage_status] ?? "—"}`],
      [t("Veri kalitesi / kapsama", "Data quality / coverage"), `${qualityLabels[health.data_quality_status]} / ${coverageLabels[health.coverage_status]}`],
    ] : []),
    [t("Bekleyen parti / kayıt", "Pending batches / records"), `${queue?.pending_batches ?? "—"} / ${queue?.pending_records ?? "—"}`],
    [t("Kuyruk boyutu / yaşı", "Queue size / age"), `${quantity(queue?.queue_bytes, "B")} / ${quantity(queue?.queue_age_seconds, "s")}`],
    [t("En eski bekleyen olay / parti", "Oldest pending event / batch"), `${date(queue?.oldest_event_at)} / ${date(queue?.oldest_pending_at)}`],
    [t("Bayt sınırı / kullanım", "Byte limit / usage"), `${quantity(queue?.max_queue_bytes, "B")} / ${percent(health?.queue.bytes_pct)}`],
    [t("Parti sınırı / kullanım", "Batch limit / usage"), `${queue?.max_pending_batches ?? "—"} / ${percent(health?.queue.batches_pct)}`],
    [t("Karantinadaki parti", "Quarantined batches"), queue?.quarantined_batches ?? "—"],
    [t("Tespit edilen kapsama boşluğu", "Detected coverage gaps"), queue?.coverage_gap_count ?? "—"],
    [t("Son bildirilen depolama durumu", "Last reported storage status"), storageLabels[queue?.storage_status ?? ""] ?? "—"],
    [t("Tekrar durumu / sonraki deneme", "Retry status / next attempt"), `${queue?.retry_state ?? "—"} / ${date(queue?.next_attempt_at)}`],
    [t("Son başarılı gönderim", "Last successful send"), date(health?.last_successful_delivery ?? queue?.last_successful_send_at)],
    [t("Son gönderim hatası", "Last send failure"), `${date(health?.last_failed_delivery_attempt ?? queue?.last_failed_send_at)} · ${queue?.last_error_category ?? "—"}`],
  ];
  return <section className="border-b border-fg-border p-4 text-xs">
    <h3 className="font-semibold">{health ? sensorOverallLabel(health.overall_status, t) : t("Sensör kuyruk raporu", "Sensor queue report")}</h3>
    {health && <p className="mt-1">{availabilityLabel(health.connection_status, t)} · {operationalObservationLabel(health.observation_status, t)} · {sensorDeliveryLabel(health.delivery_status, t)}</p>}
    {!!health?.active_reasons.length && <ul className="mt-2 list-inside list-disc">
      {health.active_reasons.map(reason => <li key={reason.code}>{reasonLabels[reason.code] ?? reason.code}</li>)}
    </ul>}
    {!!health?.missing_measurements.length && <p className="mt-1 text-fg-muted">
      {t("Ölçülmeyen veya yetersiz kanıt", "Unmeasured or insufficient evidence")} · {health.missing_measurements.map(key => missingLabels[key] ?? key).join(", ")}
    </p>}
    <p className="mt-1 text-fg-muted">
      {stale ? t("Eski ölçüm · Güncel kuyruk bilinmiyor", "Stale reading · Current queue unknown")
        : t("Son bildirilen ölçüm", "Last reported reading")} · {date(sensor.last_queue_health_at)}
    </p>
    {queue?.age_warning && <p>{t("Bildirilen kuyruk yaşı uyarı sınırında", "Reported queue age reached the warning threshold")}</p>}
    {storageStopped && <p>{t("Son ölçümde yeni okuma durmuştu. Kaynak loglar erken silinirse kapsama boşluğu oluşabilir.",
      "New collection was paused in the last report. Early source log removal can leave a coverage gap.")}</p>}
    <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3">
      {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="break-words font-mono">{value}</dd></div>)}
    </dl>
  </section>;
}

const SUPPORTED_PROTOCOLS = [
  "MODBUS",
  "S7COMM",
  "ENIP",
  "OPCUA",
  "BACNET",
  "DNP3",
  "PROFINET",
  "IEC104",
  "MMS",
  "MQTT",
  "ETHERCAT",
  "HARTIP",
  "FINS",
  "MELSEC",
  "SRTP",
  "FOX",
  "ADS",
  "CODESYS",
  "DELTAV",
  "VNETIP",
];

export default function SensorsPage() {
  const { activeOrg, canAdmin, canEditAssets } = useAuth();
  const { t } = useLang();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const linkedFlow = params.get("flow");
  const flowDetail = useRef<HTMLElement>(null);

  const sitesQuery = useQuery({
    queryKey: ["sites", activeOrg?.id],
    queryFn: () => api<Site[]>("/sites"),
    enabled: !!activeOrg,
  });

  const sensorsQuery = useQuery({
    queryKey: ["sensors", activeOrg?.id],
    queryFn: () => api<Sensor[]>("/sensors"),
    enabled: !!activeOrg,
  });

  const graphQuery = useQuery({
    queryKey: ["communications-graph", activeOrg?.id, ""],
    queryFn: () => api<CommunicationGraph>("/communications/graph"),
    enabled: !!activeOrg,
  });

  const [selectedSensorId, setSelectedSensorId] = useState<string | null>(null);
  const detailQuery = useQuery({
    queryKey: ["sensor", activeOrg?.id, selectedSensorId],
    queryFn: () => api<SensorDetail>(`/sensors/${selectedSensorId}`),
    enabled: !!activeOrg && !!selectedSensorId,
    refetchInterval: 15_000,
  });

  const [siteId, setSiteId] = useState("");
  const [name, setName] = useState("");
  const [version, setVersion] = useState("0.1.0");
  const [enrollProfile, setEnrollProfile] = useState<SourceProfile>("archive");
  const [profileDraft, setProfileDraft] = useState<SourceProfile | null>(null);
  const [pairingCode, setPairingCode] = useState<(SensorPairingCode & { organizationId: string }) | null>(null);
  const orgRef = useRef(activeOrg?.id);
  orgRef.current = activeOrg?.id;
  const visibleCode = canAdmin && pairingCode?.organizationId === activeOrg?.id ? pairingCode : null;
  useEffect(() => { setPairingCode(null); }, [activeOrg?.id, canAdmin]);
  useEffect(() => {
    if (!visibleCode) return;
    const timeout = window.setTimeout(() => setPairingCode(null), Math.max(0, Date.parse(visibleCode.expires_at) - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [visibleCode]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // PCAP / Zeek log yükleme durumu
  const [uploadSensorId, setUploadSensorId] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadResult, setUploadResult] = useState<SensorUploadAnalyzeResult | null>(null);
  const [inspectedEdgeId, setInspectedEdgeId] = useState<string | null>(linkedFlow);
  useEffect(() => { if (linkedFlow) setInspectedEdgeId(linkedFlow); }, [linkedFlow]);
  const [visibleFlowCount, setVisibleFlowCount] = useState(10);

  // Örnek Senaryolar Açılır Menüsü (Örnek Yakalama Yükle ▾)
  const [sampleMenuOpen, setSampleMenuOpen] = useState(false);
  const sampleMenuRef = useRef<HTMLDivElement>(null);

  // Geçmiş akış tablosu filtreleri
  const [streamProtoFilter, setStreamProtoFilter] = useState<string>("ALL");
  const [streamSearch, setStreamSearch] = useState("");

  useEffect(() => {
    if (!sampleMenuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (sampleMenuRef.current && !sampleMenuRef.current.contains(e.target as Node)) {
        setSampleMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [sampleMenuOpen]);

  const enrollMut = useMutation({
    mutationFn: (body: { site_id: string; name: string; version: string; source_profile: SourceProfile }) =>
      api<Sensor>("/sensors/register", { method: "POST", body }),
    onSuccess: async (res) => {
      setName("");
      setSelectedSensorId(res.id);
      setUploadSensorId(res.id);
      await qc.invalidateQueries({ queryKey: ["sensors", activeOrg?.id] });
    },
  });

  const pairingMut = useMutation({
    mutationFn: async ({ id, action, organizationId }: { id: string; action: "issue" | "cancel" | "revoke"; organizationId: string }) => {
      if (action === "issue") {
        const code = await api<SensorPairingCode>(`/sensors/${id}/pairing`, { method: "POST" });
        if (orgRef.current === organizationId) setPairingCode({ ...code, organizationId });
      } else {
        await api(`/sensors/${id}/${action === "revoke" ? "revoke" : "pairing"}`, { method: action === "revoke" ? "POST" : "DELETE" });
        setPairingCode(previous => previous?.sensor_id === id ? null : previous);
      }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["sensors", organizationId] }),
        qc.invalidateQueries({ queryKey: ["sensor", organizationId, id] }),
      ]);
    },
  });

  function managePairing(id: string, action: "issue" | "cancel" | "revoke") {
    if (!activeOrg) return;
    if (action === "revoke" && !window.confirm(t("Sensör erişimi kalıcı olarak iptal edilsin mi?", "Permanently revoke this sensor's access?"))) return;
    if (action === "issue") setPairingCode(null);
    pairingMut.mutate({ id, action, organizationId: activeOrg.id });
  }

  const profileMut = useMutation({
    mutationFn: ({ id, profile }: { id: string; profile: SourceProfile }) =>
      api<Sensor>(`/sensors/${id}/source-profile`, { method: "PATCH", body: { source_profile: profile } }),
    onSuccess: async () => {
      setProfileDraft(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["sensors", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["sensor", activeOrg?.id, selectedSensorId] }),
      ]);
    },
  });

  function profileLabel(profile: SourceProfile) {
    return profile === "live_zeek" ? t("Canlı Zeek izleme", "Live Zeek watch") : t("Arşiv ve geçmiş aktarım", "Archive and historical import");
  }

  function sourceDecision(value: string) {
    const labels: Record<string, string> = {
      accepted_operational: t("Kayıtlı profille uyumlu", "Matches registered profile"),
      historical: t("Geçmiş kaynak", "Historical source"),
      demo: t("Demo kaynağı", "Demo source"),
      profile_mismatch: t("Profil veya yöntem uyuşmadı", "Profile or method mismatch"),
      future_event: t("Olay zamanı gelecekte", "Future event timestamp"),
      event_timezone_missing: t("Olay saat dilimi eksik", "Event timezone missing"),
      legacy_unconfirmed: t("Eski istemci · kaynak teyitsiz", "Legacy client · source unconfirmed"),
      unknown_source: t("Kaynağı belirsiz", "Unknown source"),
    };
    return labels[value] ?? t("Kaynağı belirsiz", "Unknown source");
  }

  const analyzeUploadMut = useMutation({
    mutationFn: (args: {
      sensorId: string;
      file?: File;
      body?: { sample?: string };
    }) =>
      args.file
        ? apiBinaryUpload<SensorUploadAnalyzeResult>(
            `/sensors/${args.sensorId}/analyze-stream`,
            args.file,
          )
        : api<SensorUploadAnalyzeResult>(`/sensors/${args.sensorId}/analyze-upload`, {
            method: "POST",
            body: args.body ?? {},
          }),
    onSuccess: async (res) => {
      setUploadResult(res);
      setSelectedFile(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["sensors", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["sensor", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["assets", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["communications-graph", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["report-summary", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["fleet-overview", activeOrg?.id] }),
      ]);
    },
  });

  const sites = sitesQuery.data ?? [];
  const sensors = sensorsQuery.data ?? [];
  const edges = graphQuery.data?.edges ?? [];
  const effectiveSiteId = siteId || sites[0]?.id || "";
  const effectiveUploadSensorId = uploadSensorId || sensors[0]?.id || "";
  const sensorStatus = sensorSummary(sensorsQuery.data, sensorsQuery.isError, t);
  const counts = sensorCounts(sensorsQuery.isError ? [] : sensors);
  const healthNotes = sensorCountNotes(counts, t);
  const historicalFlows = filterHistoricalFlows(edges, streamProtoFilter, streamSearch);
  const inspected = historicalFlows.find(edge => edge.id === inspectedEdgeId);
  useEffect(() => {
    if (!linkedFlow || inspected?.id !== linkedFlow) return;
    const frame = requestAnimationFrame(() => flowDetail.current?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [linkedFlow, inspected?.id]);
  const totalPacketsOrConns = edges.reduce((acc, e) => acc + e.connection_count, 0);

  // En Çok İletişim Kuran IP'ler ve Protokoller
  const ipStats = new Map<string, { id: string; ip: string; name: string; flows: number; conns: number }>();
  const protoStats = new Map<string, { proto: string; flows: number; conns: number }>();
  for (const e of edges) {
    for (const [aid, ip, label] of [
      [e.source_asset_id, e.source_ip ?? "—", e.source_label],
      [e.target_asset_id, e.target_ip ?? "—", e.target_label],
    ] as const) {
      const cur = ipStats.get(aid) ?? { id: aid, ip, name: label, flows: 0, conns: 0 };
      cur.flows += 1;
      cur.conns += e.connection_count;
      ipStats.set(aid, cur);
    }
    const pUp = (e.protocol || "unknown").toUpperCase();
    const pCur = protoStats.get(pUp) ?? { proto: pUp, flows: 0, conns: 0 };
    pCur.flows += 1;
    pCur.conns += e.connection_count;
    protoStats.set(pUp, pCur);
  }
  const topIps = Array.from(ipStats.values()).sort((a, b) => b.conns - a.conns).slice(0, 6);
  const topProtos = Array.from(protoStats.values()).sort((a, b) => b.conns - a.conns).slice(0, 6);

  function handleEnroll(e: FormEvent) {
    e.preventDefault();
    if (!effectiveSiteId) return;
    enrollMut.mutate({
      site_id: effectiveSiteId,
      name: name.trim(),
      version: version.trim() || "0.1.0",
      source_profile: enrollProfile,
    });
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setUploadResult(null);
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0] ?? null;
    if (file) {
      setSelectedFile(file);
      setUploadResult(null);
    }
  }

  function handleFileUpload(e: FormEvent) {
    e.preventDefault();
    if (!effectiveUploadSensorId) return;
    if (!selectedFile) {
      // Dosya seçilmemişse demo dosyasını analiz et
      handleSampleAnalyze("multi-ot-pcap");
      return;
    }
    analyzeUploadMut.mutate({
      sensorId: effectiveUploadSensorId,
      file: selectedFile,
    });
  }

  function handleSampleAnalyze(sampleKey: "real-modbus-pcap" | "synthetic-zeek" | "multi-ot-pcap") {
    if (!effectiveUploadSensorId) return;
    setSampleMenuOpen(false);
    setUploadResult(null);
    analyzeUploadMut.mutate({
      sensorId: effectiveUploadSensorId,
      body: { sample: sampleKey },
    });
  }

  function handleCopyFingerprint(sensorId: string, fp: string) {
    void navigator.clipboard?.writeText(fp);
    setCopiedId(sensorId);
    setTimeout(() => setCopiedId((cur) => (cur === sensorId ? null : cur)), 2000);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        breadcrumb={t("Sensörler & PCAP", "Sensors & PCAP")}
        title={t(
          "Pasif Sensör Yönetimi & Derin PCAP Analizi",
          "Passive Sensor Management & Deep PCAP Analysis",
        )}
      />

      {/* 1. Kompakt Tek Satırlık PCAP / Zeek Kontrol Paneli (Toolbar) */}
      {canEditAssets && sensors.length > 0 && (
        <div className="rounded-md border border-zinc-200 bg-white p-3 dark:border-white/[0.08] dark:bg-fg-surface">
          <form
            onSubmit={(e) => void handleFileUpload(e)}
            className="flex flex-col items-stretch gap-2.5 lg:flex-row lg:items-center"
          >
            {/* Sol: Dosya Sürükle-Bırak Alanı (İnce kesikli çizgili, kompakt yükseklik h-11) */}
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              className="flex h-11 flex-1 cursor-pointer items-center justify-between gap-3 rounded-md border border-dashed border-zinc-300 bg-zinc-50/70 px-3.5 text-xs text-zinc-700 transition hover:border-zinc-400 dark:border-white/[0.14] dark:bg-[#18181B]/60 dark:text-zinc-300 dark:hover:border-white/[0.25]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <svg
                  className="h-4 w-4 shrink-0 text-zinc-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="17 8 12 3 7 8" />
                  <line x1="12" y1="3" x2="12" y2="15" />
                </svg>
                <span className="truncate font-medium">
                  {selectedFile
                    ? selectedFile.name
                    : t(
                        ".pcap, .pcapng, .log dosyasını sürükleyin veya seçin",
                        "Drop .pcap, .pcapng, .log file here or browse",
                      )}
                </span>
              </div>
              <span className="shrink-0 rounded border border-zinc-300 bg-white px-2 py-1 font-mono text-[11px] font-medium text-zinc-700 dark:border-white/[0.1] dark:bg-fg-surface dark:text-zinc-300">
                {t("Dosya Seç", "Browse")}
              </span>
              <input
                type="file"
                accept=".pcap,.pcapng,.cap,.log,.json,.tsv"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            {/* Orta: Hedef Sensör Seçici + Tek Mavi Ana Aksiyon Butonu (Upload & Analyze / Analiz Et) */}
            <div className="flex items-center gap-2">
              <div className="w-48">
                <Select
                  aria-label={t("Hedef Sensör", "Target Sensor")}
                  value={effectiveUploadSensorId}
                  onChange={(e) => setUploadSensorId(e.target.value)}
                >
                  {sensors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>

              <Button
                type="submit"
                variant="primary"
                className="h-9 px-4 whitespace-nowrap"
                disabled={analyzeUploadMut.isPending}
              >
                {analyzeUploadMut.isPending
                  ? t("Analiz Ediliyor…", "Analyzing…")
                  : t("Analiz Et", "Upload & Analyze")}
              </Button>
            </div>

            {/* Sağ: Örnek Senaryolar Açılır Menüsü (Örnek Yakalama Yükle ▾) */}
            <div ref={sampleMenuRef} className="relative">
              <button
                type="button"
                disabled={analyzeUploadMut.isPending}
                onClick={() => setSampleMenuOpen((v) => !v)}
                className="inline-flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-zinc-300 bg-zinc-100/80 px-3 text-xs font-medium whitespace-nowrap text-zinc-800 transition hover:bg-zinc-200/70 disabled:opacity-50 lg:w-auto dark:border-white/[0.08] dark:bg-[#18181B] dark:text-zinc-200 dark:hover:border-white/[0.16] dark:hover:bg-[#222226]"
              >
                <svg
                  className="h-3.5 w-3.5 text-zinc-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                <span>{t("Örnek Yakalama Yükle", "Load Sample Capture")}</span>
                <span className="text-[10px] text-zinc-400">▾</span>
              </button>

              {sampleMenuOpen && (
                <div className="absolute right-0 z-40 mt-1.5 w-72 rounded-md border border-zinc-200 bg-white p-1 shadow-xl dark:border-white/[0.1] dark:bg-fg-surface">
                  <button
                    type="button"
                    onClick={() => handleSampleAnalyze("multi-ot-pcap")}
                    className="flex w-full cursor-pointer items-center justify-between rounded px-2.5 py-2 text-left text-xs text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-[#18181B]"
                  >
                    <div>
                      <div className="font-semibold">
                        {t("Demo: Karma OT PCAP", "Demo: Multi-Protocol OT PCAP")}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400">
                        Modbus · S7 · ENIP · OPCUA · DNP3 · BACnet · PN
                      </div>
                    </div>
                    <span className="rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
                      L7
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSampleAnalyze("real-modbus-pcap")}
                    className="flex w-full cursor-pointer items-center justify-between rounded px-2.5 py-2 text-left text-xs text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-[#18181B]"
                  >
                    <div>
                      <div className="font-semibold">
                        {t("Gerçek Modbus PCAP (Zeek 9.0.1)", "Real Modbus PCAP (Zeek 9.0.1)")}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400">
                        MBAP FC=0x03 / FC=0x05 · TCP:502
                      </div>
                    </div>
                    <span className="rounded border border-white/[0.08] bg-[#18181B] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                      PCAP
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSampleAnalyze("synthetic-zeek")}
                    className="flex w-full cursor-pointer items-center justify-between rounded px-2.5 py-2 text-left text-xs text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-[#18181B]"
                  >
                    <div>
                      <div className="font-semibold">
                        {t("Örnek Fabrika Senaryosu", "Sample Plant Scenario")}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400">
                        conn.log · modbus.log · s7comm.log
                      </div>
                    </div>
                    <span className="rounded border border-white/[0.08] bg-[#18181B] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                      ZEEK
                    </span>
                  </button>
                </div>
              )}
            </div>
          </form>

          {analyzeUploadMut.isPending && (
            <div className="mt-2.5 flex items-center justify-between rounded-md border border-white/[0.08] bg-[#18181B] px-3 py-2 font-mono text-[11px] text-zinc-300">
              <span className="inline-flex items-center gap-2">
                <span className="h-2 w-2 animate-ping rounded-full bg-fg-muted" />
                {t(
                  "L7 DPI Hattı Çalışıyor: Çerçeve Çözümleme → Protokol Sınıflandırması → Risk Motoru…",
                  "L7 DPI Pipeline Running: Frame Decode → Protocol Classification → Risk Engine…",
                )}
              </span>
            </div>
          )}

          {analyzeUploadMut.error != null && (
            <div className="mt-2.5">
              <ErrorBox error={analyzeUploadMut.error} />
            </div>
          )}

          {uploadResult && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold text-emerald-400">
                  ✓ {uploadResult.filename}
                </span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {t("Cihaz", "Devices")}: <strong>{uploadResult.devices_discovered}</strong>
                </span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {t("Varlık", "Assets")}:{" "}
                  <strong className="text-emerald-400">
                    +{uploadResult.assets_created}/{uploadResult.assets_updated}
                  </strong>
                </span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {t("Akış", "Flows")}:{" "}
                  <strong>
                    +{uploadResult.communications_created}/{uploadResult.communications_updated}
                  </strong>
                </span>
                <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                  {t("Açık veya incelenen bulgu", "Open or investigating findings")} · {evidenceScopeLabel(uploadResult.observation_scope ?? "historical", t)}{" "}
                  <strong className="text-rose-400">{uploadResult.open_risks_total}</strong>
                </span>
              </div>
              <div className="flex items-center gap-3 font-medium text-zinc-300">
                <Link to={`/assets?scope=${uploadResult.observation_scope ?? "historical"}`} className="hover:text-white hover:underline">
                  {t("Envanter →", "Inventory →")}
                </Link>
                <Link to="/network" className="hover:text-white hover:underline">
                  {t("Topoloji →", "Topology →")}
                </Link>
                <Link to="/risks" className="hover:text-white hover:underline">
                  {t("Riskler →", "Risks →")}
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      <Card
        title={t("Kayıtlı Akış Özeti", "Recorded Flow Summary")}
        subtitle={t("Tüm kaynaklar · Son gözlem zamanına göre", "All sources · Ordered by last observation")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input type="search" value={streamSearch}
              onChange={(event) => { setStreamSearch(event.target.value); setVisibleFlowCount(10); }}
              placeholder={t("IP / Port filtrele…", "Filter IP / Port…")}
              aria-label={t("Geçmiş akışları filtrele", "Filter historical flows")} />
            <Select aria-label={t("Akış protokolü", "Flow protocol")} value={streamProtoFilter}
              onChange={(event) => { setStreamProtoFilter(event.target.value); setVisibleFlowCount(10); }}>
              <option value="ALL">{t("Tüm protokoller", "All protocols")}</option>
              {SUPPORTED_PROTOCOLS.map(proto => <option key={proto}>{proto}</option>)}
            </Select>
            <Button size="sm" variant="secondary" disabled={graphQuery.isError || historicalFlows.length === 0}
              onClick={() => downloadJsonFile("factoryguard-recorded-flows.json", {
                exported_at: new Date().toISOString(),
                scope: "all",
                filter_protocol: streamProtoFilter,
                filter_query: streamSearch || null,
                total_flows: historicalFlows.length,
                flows: historicalFlows.map((edge) => ({ ...edge, provenance: edge.provenance ?? "unknown" })),
              })}>
              {t("↓ Akış JSON", "↓ Export Flow JSON")}
            </Button>
          </div>
        }
        noPadding
      >
        {graphQuery.isError ? <div className="p-4"><ErrorBox error={graphQuery.error} /></div> : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-zinc-200 bg-zinc-50/50 text-[10.5px] font-semibold uppercase text-zinc-500 dark:border-zinc-800 dark:bg-fg-surface dark:text-zinc-400">
                  <tr>
                    <th className="px-3 py-2">{t("Son operasyonel gözlem", "Last operational observation")}</th>
                    <th className="px-3 py-2">{t("Oturum", "Sessions")}</th>
                    <th className="px-3 py-2">{t("Protokol", "Protocol")}</th>
                    <th className="px-3 py-2">{t("Kaynak → Hedef", "Source → Destination")}</th>
                    <th className="px-3 py-2">{t("Veri kaynağı", "Data source")}</th>
                    <th className="px-3 py-2">{t("İnceleme", "Inspection")}</th>
                  </tr>
                </thead>
                <tbody>
                  {historicalFlows.slice(0, visibleFlowCount).map(edge => (
                    <tr key={edge.id} className="border-b border-zinc-200/70 dark:border-zinc-800/60">
                      <td className="whitespace-nowrap px-3 py-1.5">{formatDate(edge.last_seen_at)}</td>
                      <td className="px-3 py-1.5">{edge.connection_count}</td>
                      <td className="px-3 py-1.5"><ProtocolBadge protocol={edge.protocol} confidence={edge.protocol_confidence ?? "none"} /></td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        {edge.source_ip ?? edge.source_label} → {edge.target_ip ?? edge.target_label}
                        {edge.target_port == null ? "" : `:${edge.target_port}`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">{provenanceLabel(edge.provenance, t)}</td>
                      <td className="px-3 py-1.5">
                        <Button size="sm" variant="secondary" aria-expanded={inspected?.id === edge.id}
                          onClick={() => setInspectedEdgeId(inspected?.id === edge.id ? null : edge.id)}>
                          {inspected?.id === edge.id ? t("Gizle", "Hide") : t("İncele", "Inspect")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {historicalFlows.length === 0 && (
              <div className="p-4"><Empty>{graphQuery.isLoading ? t("Yükleniyor…", "Loading…") : t("Bu kapsamda kayıtlı akış yok.", "No recorded flows in this scope.")}</Empty></div>
            )}
            {historicalFlows.length > visibleFlowCount && (
              <div className="p-3">
                <Button size="sm" variant="secondary" onClick={() => setVisibleFlowCount(count => count + 10)}>
                  {t(`Daha fazla göster (${historicalFlows.length} akış)`, `Show more (${historicalFlows.length} flows)`)}
                </Button>
              </div>
            )}
            {inspected && (
              <section ref={flowDetail} aria-label={t("Kayıtlı akış ayrıntısı", "Recorded flow detail")} className="space-y-2 border-t border-zinc-200 p-4 text-xs dark:border-zinc-800">
                <h3 className="font-semibold">{inspected.source_label} → {inspected.target_label}</h3>
                <p><ProtocolBadge protocol={inspected.protocol} confidence={inspected.protocol_confidence ?? "none"} /> · {provenanceLabel(inspected.provenance, t)}</p>
                <p>{t("İlk ve son gözlem", "First and last observation")} · {formatDate(inspected.first_seen_at)} → {formatDate(inspected.last_seen_at)}</p>
                <p>{t("Oturum sayısı", "Session count")} · {inspected.connection_count}</p>
                {inspected.contributions?.length ? <p>{flowContributionSummary(inspected.contributions, t)}</p> : null}
                <p>{t("Paket içeriği saklanmaz.", "Packet contents are unavailable.")}</p>
              </section>
            )}
          </>
        )}
      </Card>

      <ProtocolReference protocols={SUPPORTED_PROTOCOLS} />

      {/* 3. Kompakt KPI Özeti */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t("Kayıtlı Pasif Sensör", "Registered Passive Sensors")}
          animateValue={false}
          value={sensorsQuery.isSuccess ? sensors.length : "—"}
          hint={[healthNotes, sensorStatus.observations].filter(Boolean).join(" · ")}
          tone="teal"
          badge={{
            text: sensorStatus.availability,
            tone: counts.requires_attention || counts.offline ? "amber" : counts.online && counts.online === counts.total ? "emerald" : "slate",
          }}
        />
        <StatCard
          label={t("Yakalanan İletişim Akışı", "Captured Network Flows")}
          value={edges.length}
          hint={t(`Toplam ${totalPacketsOrConns} oturum`, `${totalPacketsOrConns} total sessions`)}
          tone="navy"
        />
        <StatCard
          label={t("Desteklenen OT Protokolü", "Supported OT Protocols")}
          value={SUPPORTED_PROTOCOLS.length}
          hint="Modbus · S7comm · ENIP · OPC UA · DNP3"
          tone="teal"
          badge={{ text: "L7 DPI", tone: "teal" }}
        />
        <StatCard
          label={t("Gönderilen Aktif Tarama Paketi", "Active Probe Packets Sent")}
          value={0}
          hint={t("Üretim ağına sıfır paket enjeksiyonu", "Zero packet injection into OT network")}
          tone="emerald"
          badge={{ text: t("Yalnızca Pasif", "Passive Only"), tone: "emerald" }}
        />
      </div>

      {visibleCode && (
        <div className="space-y-2.5 rounded-md border border-fg-border p-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-semibold">
              {t("Tek kullanımlık eşleştirme kodu", "One-time pairing code")}
            </span>
            <button
              type="button"
              className="text-xs font-medium text-amber-300 hover:underline"
              onClick={() => setPairingCode(null)}
            >
              {t("Kapat", "Dismiss")}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-md border border-white/[0.08] bg-fg-bg px-3 py-2 font-mono text-xs text-zinc-100 select-all">
            {visibleCode.pairing_code}
          </pre>
          <p>{t("Kodu sensörün pair komutundaki gizli isteme girin. Son geçerlilik", "Enter the code at the sensor's hidden pair prompt. Expires")} · {formatDate(visibleCode.expires_at)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all">{visibleCode.sensor_id}</code>
            <CopyButton value={visibleCode.sensor_id} label={t("Sensör kimliğini kopyala", "Copy sensor ID")} />
          </div>
        </div>
      )}

      {/* Kayıtlı Sensörler Tablosu */}
      <Card
        title={t(`Kayıtlı Pasif Sensörler (${sensors.length})`, `Registered Passive Sensors (${sensors.length})`)}
        noPadding
      >
        {sensorsQuery.isError ? <div className="p-5"><ErrorBox error={sensorsQuery.error} /></div> : sensorsQuery.isLoading ? (
          <div className="p-5">
            <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
          </div>
        ) : sensors.length === 0 ? (
          <div className="p-5">
            <Empty>{t("Henüz kayıtlı sensör bulunmuyor.", "No sensors registered yet.")}</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5">{t("Sensör Adı", "Sensor Name")}</th>
                  <th className="px-4 py-2.5">{t("Fabrika", "Site")}</th>
                  <th className="px-4 py-2.5">{t("Durum", "Status")}</th>
                  <th className="px-4 py-2.5">{t("Sürüm", "Version")}</th>
                  <th className="px-4 py-2.5">{t("Son temas / heartbeat", "Last contact / heartbeat")}</th>
                  <th className="px-4 py-2.5">{t("Son başarılı alım", "Last successful ingestion")}</th>
                  <th className="px-4 py-2.5">{t("Son gözlem", "Last observation")}</th>
                  <th className="px-4 py-2.5">{t("SHA-256 Parmak İzi", "SHA-256 Fingerprint")}</th>
                  <th className="px-4 py-2.5 text-right">{t("İşlemler", "Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {sensors.map((s) => {
                  const site = sites.find((st) => st.id === s.site_id);
                  return (
                    <tr key={s.id} className="hover:bg-fg-elevated">
                      <td className="px-4 py-2.5 font-semibold text-fg-text">{s.name}</td>
                      <td className="px-4 py-2.5 text-slate-600">{site?.name ?? "—"}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={s.health?.requires_attention ? "amber" : sensorConnection(s) === "online" ? "emerald" : "slate"} dot>
                          {availabilityLabel(sensorConnection(s), t)}
                        </Badge>
                        {s.health && <div>{sensorOverallLabel(s.health.overall_status, t)}</div>}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">v{s.version}</td>
                      <td className="px-4 py-2.5 font-mono whitespace-nowrap text-slate-500">
                        {s.last_contact_at ? formatDate(s.last_contact_at) : "—"}
                        <div>{s.last_heartbeat_at ? formatDate(s.last_heartbeat_at) : "—"}</div>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {s.last_ingested_at ? formatDate(s.last_ingested_at) : "—"}
                        {s.last_ingestion_source && <div>{provenanceLabel(s.last_ingestion_source, t)}</div>}
                        {s.source_profile && <div>{profileLabel(s.source_profile)}</div>}
                        {s.last_ingest_integrity?.groups?.filter(group => group.stored > 0).map(group =>
                          <div key={group.decision + group.time_quality}>{sourceDecision(group.decision)}
                            {group.time_quality === "delayed" && group.scope === "sensor" ? " · " + t("Gecikmiş kayıt", "Delayed record") : ""}
                            {group.time_quality === "future" && group.decision !== "future_event" ? " · " + t("Olay zamanı gelecekte", "Future event timestamp") : ""}
                          </div>)}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        {s.last_operational_observation_at ? formatDate(s.last_operational_observation_at) : "—"}
                        <div>{s.health ? operationalObservationLabel(s.health.observation_status, t) : observationLabel(s.observation_status, t)}</div>
                        {s.last_historical_observation_at && (
                          <div>{t("Son geçmiş kayıt", "Latest historical capture")} · {formatDate(s.last_historical_observation_at)}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">
                        <div className="inline-flex items-center gap-1.5" title={s.credential_fingerprint}>
                          <TechnicalValue text={`${s.credential_fingerprint.slice(0, 14)}…`} />
                          <button
                            type="button"
                            onClick={() => handleCopyFingerprint(s.id, s.credential_fingerprint)}
                            className="cursor-pointer rounded border border-fg-border bg-white px-1.5 py-0.5 font-sans text-[10px] font-medium text-fg-text hover:border-white/[0.2]"
                          >
                            {copiedId === s.id ? t("Kopyalandı", "Copied") : t("Kopyala", "Copy")}
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setProfileDraft(null);
                            setSelectedSensorId(selectedSensorId === s.id ? null : s.id);
                          }}
                        >
                          {selectedSensorId === s.id
                            ? t("Gizle", "Hide")
                            : t("Keşif Geçmişi", "Discovery Runs")}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selectedSensorId && detailQuery.data && (
        <Card
          title={t(
            `Son Keşif Çalışmaları — ${detailQuery.data.name}`,
            `Recent Discovery Runs — ${detailQuery.data.name}`,
          )}
          noPadding
        >
          {detailQuery.isError
            ? <div className="border-b border-fg-border p-4"><ErrorBox error={detailQuery.error} /></div>
            : <QueueReport sensor={detailQuery.data} />}
          {detailQuery.data.installation && <div className="border-b border-fg-border p-4 text-xs">
            {{
              legacy: t("Eski kimlik", "Legacy credential"),
              registered: t("Kayıt oluşturuldu", "Registration created"),
              awaiting_pairing: t("Eşleştirme bekleniyor", "Awaiting pairing"),
              paired: t("Eşleştirildi", "Paired"),
              revoked: t("Erişim iptal edildi", "Access revoked"),
            }[detailQuery.data.installation.pairing_status]} · {detailQuery.data.installation.delivery_status === "received"
              ? t("İlk teslim gerçekleşti", "First delivery received")
              : t("İlk teslim bekleniyor", "Awaiting first delivery")}
            {detailQuery.data.installation.observation_status !== "not_applicable" && <> · {detailQuery.data.installation.observation_status === "accepted"
              ? t("Operasyonel gözlem kabul edildi", "Operational observation accepted")
              : t("Operasyonel gözlem bekleniyor", "Awaiting operational observation")}</>}
          </div>}
          {canAdmin && detailQuery.data.status !== "revoked" && <div className="flex flex-wrap gap-2 border-b border-fg-border p-4">
            <Button variant="secondary" disabled={pairingMut.isPending} onClick={() => managePairing(selectedSensorId, "issue")}>
              {detailQuery.data.installation?.pairing_status === "paired" || detailQuery.data.installation?.pairing_status === "legacy"
                ? t("Yenileme kodu oluştur", "Issue rotation code") : t("Eşleştirme kodu oluştur", "Issue pairing code")}
            </Button>
            <Button variant="secondary" disabled={pairingMut.isPending} onClick={() => managePairing(selectedSensorId, "cancel")}>
              {t("Kodu iptal et", "Cancel pairing code")}
            </Button>
            <Button variant="secondary" disabled={pairingMut.isPending} onClick={() => managePairing(selectedSensorId, "revoke")}>
              {t("Sensör erişimini iptal et", "Revoke sensor access")}
            </Button>
            <ErrorBox error={pairingMut.error} />
          </div>}
          {canAdmin && detailQuery.data.status !== "revoked" && detailQuery.data.source_profile && <form className="flex flex-wrap items-end gap-3 border-b border-fg-border p-4"
            onSubmit={event => {
              event.preventDefault();
              if (profileDraft && selectedSensorId) profileMut.mutate({ id: selectedSensorId, profile: profileDraft });
            }}>
            <Field label={t("Kayıtlı kaynak profili", "Registered source profile")}>
              <Select value={profileDraft ?? detailQuery.data.source_profile} onChange={event => setProfileDraft(event.target.value as SourceProfile)}>
                {(["archive", "live_zeek"] as const).map(profile => <option key={profile} value={profile}>{profileLabel(profile)}</option>)}
              </Select>
            </Field>
            <Button type="submit" variant="secondary" disabled={!profileDraft || profileDraft === detailQuery.data.source_profile || profileMut.isPending}>
              {t("Profili kaydet", "Save profile")}
            </Button>
            <ErrorBox error={profileMut.error} />
          </form>}
          {detailQuery.data.recent_runs.length === 0 ? (
            <div className="p-5">
              <Empty>
                {t(
                  "Bu sensör henüz keşif verisi göndermedi.",
                  "This sensor has not submitted any discovery data yet.",
                )}
              </Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">{t("Başlangıç Zamanı", "Start Time")}</th>
                    <th className="px-4 py-2.5">{t("Tamamlanma Zamanı", "End Time")}</th>
                    <th className="px-4 py-2.5">{t("Durum", "Status")}</th>
                    <th className="px-4 py-2.5 text-right">{t("Görülen Cihaz Sayısı", "Devices Seen")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {detailQuery.data.recent_runs.map((r) => (
                    <tr key={r.id} className="hover:bg-fg-elevated">
                      <td className="px-4 py-2 font-mono text-slate-600">
                        {formatDate(r.started_at)}
                      </td>
                      <td className="px-4 py-2 font-mono text-slate-600">
                        {r.ended_at ? formatDate(r.ended_at) : t("Devam ediyor", "In progress")}
                      </td>
                      <td className="px-4 py-2">
                        <Badge tone="emerald" dot>
                          {r.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-bold text-fg-text">
                        {r.devices_seen}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 2 Sütunlu Trafik Özeti: En Aktif IP'ler & Protokol Dağılımı */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card
          title={t("En Aktif IP Adresleri", "Top Communicating IP Addresses")}
          noPadding
        >
          {topIps.length === 0 ? (
            <div className="p-5">
              <Empty>{t("Henüz trafik verisi yok.", "No traffic data yet.")}</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">{t("IP & Cihaz Adı", "IP & Device Name")}</th>
                    <th className="px-4 py-2.5 text-right">{t("Aktif Akış", "Active Flows")}</th>
                    <th className="px-4 py-2.5 text-right">{t("Toplam Oturum", "Total Sessions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {topIps.map((item) => (
                    <tr key={item.id} className="hover:bg-fg-elevated">
                      <td className="px-4 py-2">
                        <Link
                          to={`/assets/${item.id}`}
                          className="font-mono font-bold text-fg-text hover:underline"
                        >
                          {item.ip}
                        </Link>
                        {item.name !== item.ip && (
                          <span className="ml-2 text-[11px] text-slate-500">{item.name}</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700">
                        {item.flows}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-bold text-fg-text">
                        {item.conns}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card
          title={t("Gözlemlenen Protokoller", "Observed Protocols")}
          noPadding
        >
          {topProtos.length === 0 ? (
            <div className="p-5">
              <Empty>{t("Henüz protokol verisi yok.", "No protocol data yet.")}</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">{t("Protokol", "Protocol")}</th>
                    <th className="px-4 py-2.5 text-right">{t("Akış Sayısı", "Flow Count")}</th>
                    <th className="px-4 py-2.5 text-right">{t("Toplam Oturum", "Total Sessions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {topProtos.map((p) => (
                    <tr key={p.proto} className="hover:bg-fg-elevated">
                      <td className="px-4 py-2">
                        <ProtocolBadge protocol={p.proto} />
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-700">
                        {p.flows}
                      </td>
                      <td className="px-4 py-2 text-right font-mono font-bold text-fg-text">
                        {p.conns}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Yeni Sensör Kaydet (Enroll) */}
      {canAdmin && (
        <Card title={t("Yeni Pasif Sensör Kaydet", "Enroll New Passive Sensor")}>
          {sites.length === 0 ? (
            <Empty>
              {t(
                "Sensör kaydetmek için önce Ayarlar sayfasından bir fabrika oluşturun.",
                "Create a site in Settings first before enrolling a sensor.",
              )}
            </Empty>
          ) : (
            <form onSubmit={handleEnroll} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <Field label={t("Fabrika *", "Site *")}>
                <Select value={effectiveSiteId} onChange={(e) => setSiteId(e.target.value)}>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("Sensör Adı *", "Sensor Name *")}>
                <Input
                  required
                  placeholder={t("Örn: zeek-span-montaj-02", "e.g. zeek-span-assembly-02")}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
              <Field label={t("Sürüm", "Version")}>
                <Input
                  placeholder="0.1.0"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                />
              </Field>
              <Field label={t("Kayıtlı kaynak profili", "Registered source profile")}>
                <Select value={enrollProfile} onChange={event => setEnrollProfile(event.target.value as SourceProfile)}>
                  {(["archive", "live_zeek"] as const).map(profile => <option key={profile} value={profile}>{profileLabel(profile)}</option>)}
                </Select>
              </Field>
              <div className="flex items-end">
                <Button
                  type="submit"
                  variant="secondary"
                  className="w-full"
                  disabled={enrollMut.isPending}
                >
                  {enrollMut.isPending
                    ? t("Kaydediliyor…", "Enrolling…")
                    : t("+ Sensör Anahtarı Üret", "+ Generate Sensor Token")}
                </Button>
              </div>
            </form>
          )}
          <ErrorBox error={enrollMut.error} />
        </Card>
      )}
    </div>
  );
}
