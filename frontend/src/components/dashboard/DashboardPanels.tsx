import { Cable, CircuitBoard, Radio, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { useLang } from "../../i18n";
import type { CommunicationEdge, EvidenceScope, RiskFinding } from "../../types/api";
import { provenanceLabel, sensorCountNotes } from "../../utils/telemetryStatus";
import { DataTable, LoadingSkeleton } from "../foundation";
import { Badge, CriticalityBadge, EmptyState, ErrorState, Panel } from "../ui";
import { findingCommunication, priorityFindings, protocolDistribution, recentCommunications, type sensorMetric } from "./dashboardData";

export function DashboardQueryState({ loading, error, empty, emptyText, children }: {
  loading: boolean; error: unknown; empty: boolean; emptyText: string; children: ReactNode;
}) {
  const { t } = useLang();
  if (error) return <ErrorState error={error} />;
  if (loading) return <LoadingSkeleton label={t("Yükleniyor…", "Loading…")} />;
  return empty ? <EmptyState>{emptyText}</EmptyState> : children;
}

export function DashboardMetrics({ devices, relationships, findings, priority, sensor, scope = "sensor" }: {
  devices: number | string; relationships: number | string; findings: number | string;
  priority: number | string; sensor: ReturnType<typeof sensorMetric>;
  scope?: EvidenceScope;
}) {
  const { t } = useLang();
  const sensorLabel = {
    online: t("Sensör", "Sensors"),
    offline: t("Sensör çevrimdışı", "Sensors offline"),
    empty: t("Sensör yok", "No sensors"),
    loading: t("Sensör durumu yükleniyor", "Loading sensor status"),
    failed: t("Sensör durumu alınamadı", "Sensor status request failed"),
    unknown: t("Sensör durumu bilinmiyor", "Sensor status unknown"),
    setup: t("İlk temas bekleniyor", "Awaiting first contact"),
    disabled: t("Sensörler devre dışı", "Sensors disabled"),
  }[sensor.state];
  const sensorNotes = sensor.counts ? sensorCountNotes(sensor.counts, t) : "";
  const metrics = [
    { label: t("Cihaz", "Devices"), value: devices, to: `/assets?scope=${scope}`, icon: CircuitBoard },
    { label: t("İletişim ilişkisi", "Communication relationships"), value: relationships, to: `/network?scope=${scope}`, icon: Cable },
    { label: t("Açık veya incelenen bulgu", "Open or investigating findings"), value: findings, to: `/risks?status=active&scope=${scope}`, icon: TriangleAlert },
    { label: t("Yüksek ve kritik", "High and critical"), value: priority, to: `/risks?status=active&scope=${scope}`, icon: TriangleAlert, tone: "text-fg-warning" },
    { label: sensorLabel, value: sensor.value, to: "/sensors", icon: Radio,
      tone: sensor.state === "offline" || sensor.counts?.requires_attention ? "text-fg-warning" : undefined,
      unit: sensor.state === "online" || sensor.state === "offline" ? t("çevrimiçi", "online") : undefined },
  ];
  return (
    <div className="fg-overview-metrics" role="group" aria-label={t("Genel Bakış sayaçları", "Overview counts")}>
      {metrics.map(({ label, value, to, icon: Icon, tone, unit }) => (
        <Link key={to + label} to={to} className="fg-overview-metric">
          <Icon aria-hidden="true" size={22} className={tone ?? "text-fg-secondary"} />
          <strong className="tabular-nums">{value}</strong>
          <span>{unit && <span className="block">{unit}</span>}{(unit == null || sensor.state === "offline") && <span className={unit ? "block text-xs text-fg-secondary" : ""}>{label}</span>}
            {unit && sensor.state === "online" && <span className="sr-only">{label}</span>}
            {to === "/sensors" && sensorNotes && <span className="block text-xs text-fg-secondary">{sensorNotes}</span>}</span>
        </Link>
      ))}
    </div>
  );
}

function ObservationTime({ value }: { value: string }) {
  const { locale } = useLang();
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return <span>—</span>;
  return <time dateTime={value} className="font-mono whitespace-nowrap tabular-nums">
    {date.toLocaleString(locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
  </time>;
}

type RelationshipControls = {
  drawableIds?: ReadonlySet<string>;
  selectedId?: string;
  onSelect?: (id: string) => void;
};

export function PriorityFindings({ findings, loading, error, edges = [], drawableIds, selectedId, onSelect, scope = "sensor" }: RelationshipControls & {
  findings: RiskFinding[]; loading: boolean; error: unknown; edges?: readonly CommunicationEdge[];
  scope?: EvidenceScope;
}) {
  const { t } = useLang();
  const visible = priorityFindings(findings);
  return (
    <Panel className="fg-overview-findings" noPadding title={t("Öncelikli bulgular", "Priority findings")}
      actions={<Link className="fg-overview-link" to={`/risks?status=active&scope=${scope}`}>{t("Tüm bulgular →", "All findings →")}</Link>}>
      <DashboardQueryState loading={loading} error={error} empty={!visible.length} emptyText={t("Açık bulgu yok.", "No open findings.")}>
        <ul className="fg-overview-finding-list">
          {visible.map(finding => {
            const edge = findingCommunication(finding, edges);
            const href = `/risks?status=active&scope=${scope}&id=${encodeURIComponent(finding.id)}`;
            const severityTone = finding.severity === "critical" ? "text-fg-danger" : finding.severity === "high" ? "text-fg-warning" : "text-fg-secondary";
            const content = <>
              <TriangleAlert className={severityTone} size={22} aria-hidden="true" />
              <div className="min-w-0">
                <p title={finding.title} className="line-clamp-2 text-sm leading-tight font-semibold">{finding.title}</p>
                <p className="truncate text-xs text-fg-secondary" title={edge ? `${edge.source_label} → ${edge.target_label}` : undefined}>
                  {edge ? `${edge.source_label || edge.source_ip || "—"} → ${edge.target_label || edge.target_ip || "—"}`
                    : finding.asset_name || finding.asset_ip || t("Cihaz bilgisi yok", "Device unavailable")}
                </p>
              </div>
              <CriticalityBadge value={finding.severity} />
            </>;
            return <li key={finding.id}>
              {edge && drawableIds?.has(edge.id) && onSelect
                ? <><button type="button" className="fg-overview-finding" aria-pressed={selectedId === edge.id}
                  onClick={() => onSelect(edge.id)}>{content}</button>
                  {selectedId === edge.id && <Link className="fg-overview-link ml-9 mb-2 inline-block" to={href}>{t("Bulgu ayrıntısı →", "Finding details →")}</Link>}</>
                : <Link className="fg-overview-finding" to={href}>{content}</Link>}
            </li>;
          })}
        </ul>
      </DashboardQueryState>
    </Panel>
  );
}

export function ProtocolDistribution({ edges, loading, error }: { edges: CommunicationEdge[]; loading: boolean; error: unknown }) {
  const { t, locale } = useLang();
  const stats = protocolDistribution(edges);
  return (
    <Panel className="fg-overview-protocols" noPadding title={t("Protokol dağılımı", "Protocol distribution")}>
      <DashboardQueryState loading={loading} error={error} empty={!stats.length} emptyText={t("Protokol kaydı yok.", "No recorded protocols.")}>
        <ul className="fg-overview-protocol-list" aria-label={t("Kayıtlı iletişim ilişkilerine göre", "Share of recorded communication relationships")}>
          {stats.map(({ protocol, filter, inferred, count, percentage }) => {
            const name = protocol === "unknown" ? t("Bilinmiyor", "Unknown") : protocol.toUpperCase() || t("Diğer", "Other");
            const label = inferred ? `${name} · ${t("tahmin", "inferred")}` : name;
            const share = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(percentage / 100);
            return <li key={`${protocol}-${inferred}`} className="min-w-0" title={share}>
              <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                {filter ? <Link to={`/network?protocol=${encodeURIComponent(filter)}`} className="break-words hover:text-fg-accent hover:underline">{label}</Link> : <span>{label}</span>}
                <span className="tabular-nums">{count}</span>
              </div>
              <div aria-hidden="true" className="fg-overview-protocol-track"><span style={{ width: `${percentage}%` }} /></div>
            </li>;
          })}
        </ul>
      </DashboardQueryState>
    </Panel>
  );
}

function Endpoint({ id, label, ip }: { id: string; label: string; ip: string | null }) {
  if (!label && !ip) return <span>—</span>;
  const content = <>{ip && <span className="font-mono whitespace-nowrap">{ip}</span>}{label && label !== ip &&
    <span className="text-fg-secondary">{ip ? ` (${label})` : label}</span>}</>;
  return id ? <Link to={`/assets/${encodeURIComponent(id)}`} className="hover:underline">{content}</Link> : content;
}

export function RecentActivity({ edges, loading, error, drawableIds, selectedId, onSelect }: RelationshipControls & {
  edges: CommunicationEdge[]; loading: boolean; error: unknown;
}) {
  const { t } = useLang();
  const title = t("Son gözlenen iletişimler", "Recently observed communications");
  const recent = recentCommunications(edges);
  return (
    <Panel className="fg-overview-recent" noPadding title={title}
      actions={<Link className="fg-overview-link" to="/sensors">{t("Akış geçmişi →", "Flow history →")}</Link>}>
      <DashboardQueryState loading={loading} error={error} empty={!recent.length}
        emptyText={t("İletişim kaydı yok.", "No communications recorded.")}>
        <DataTable label={title} className="min-w-[700px]">
          <thead><tr>{[t("Son gözlem", "Last observed"), t("Kaynak cihaz", "Source device"), t("Hedef cihaz", "Target device"),
            t("Protokol", "Protocol"), t("Hedef port", "Destination port"), t("Veri kaynağı", "Data source")]
            .map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>
            {recent.map(edge => {
              const protocol = edge.protocol?.trim();
              const label = !protocol ? "—" : protocol.toLowerCase() === "unknown" ? t("Bilinmiyor", "Unknown") : protocol.toUpperCase();
              const active = selectedId === edge.id;
              return <tr key={edge.id} data-selected={active}>
                <td><ObservationTime value={edge.last_seen_at} /></td>
                <td><Endpoint id={edge.source_asset_id} label={edge.source_label} ip={edge.source_ip} /></td>
                <td><Endpoint id={edge.target_asset_id} label={edge.target_label} ip={edge.target_ip} /></td>
                <td>{drawableIds?.has(edge.id) && onSelect
                  ? <button type="button" className="fg-overview-link" aria-pressed={active}
                    aria-label={t(`${label} ilişkisini haritada göster · ${edge.source_label || edge.source_ip || "—"} → ${edge.target_label || edge.target_ip || "—"}`,
                      `Show ${label} relationship on map · ${edge.source_label || edge.source_ip || "—"} → ${edge.target_label || edge.target_ip || "—"}`)}
                    onClick={() => onSelect(edge.id)}>{label}</button>
                  : label}</td>
                <td className="font-mono">{edge.target_port ?? "—"}</td>
                <td>{edge.provenance && edge.provenance !== "unknown" ? <Badge tone="slate">{provenanceLabel(edge.provenance, t)}</Badge> : "—"}</td>
              </tr>;
            })}
          </tbody>
        </DataTable>
      </DashboardQueryState>
    </Panel>
  );
}
