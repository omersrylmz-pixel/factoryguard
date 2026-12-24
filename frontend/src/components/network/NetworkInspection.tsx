import { Link } from "react-router";
import { ArrowDown, ArrowUpRight, Network, X } from "lucide-react";
import { useEffect, useId, type ReactNode } from "react";
import { useLang } from "../../i18n";
import type { AssetDetail, CommunicationEdge, EvidenceScope, GraphNode, RiskFinding } from "../../types/api";
import { explicitBaselineLabel, provenanceLabel } from "../../utils/telemetryStatus";
import { IndustrialDevice } from "../dashboard/IndustrialDevice";
import { deviceTypeLabel, intelligenceSourceLabel } from "../assetTaxonomy";
import { currentAssetFindings, deviceEvidenceScope, fieldStatus, inventoryApproval } from "../assetRecords";
import { IconButton, LoadingSkeleton } from "../foundation";
import { Button, CriticalityBadge, ErrorState } from "../ui";

import { networkDeviceName, protocolText } from "./NetworkPanels";

export function dismissesInspector(event: Pick<KeyboardEvent, "key" | "defaultPrevented">, modalOpen: boolean) {
  return event.key === "Escape" && !event.defaultPrevented && !modalOpen;
}

function Inspector({ title, subtitle, badge, footer, onClose, children }: {
  title: string; subtitle?: string; badge?: ReactNode; footer: ReactNode; onClose: () => void; children: ReactNode;
}) {
  const { t } = useLang();
  const heading = useId();
  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      queueMicrotask(() => {
        if ((previous instanceof HTMLElement || previous instanceof SVGElement) && previous.isConnected && document.activeElement === document.body) {
          previous.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  const body = <div className="flex h-full min-h-0 flex-col">
    <header className="flex items-start justify-between gap-2 border-b border-fg-border px-4 py-2.5 sm:px-5">
      <div className="min-w-0 pt-1">
        <h2 id={heading} className="break-words text-[22px] leading-tight font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="mt-1 break-words font-mono text-xs text-fg-secondary">{subtitle}</p>}
        {badge && <div className="mt-2">{badge}</div>}
      </div>
      <IconButton label={t("İncelemeyi kapat", "Close inspector")} onClick={onClose}><X size={18} aria-hidden="true" /></IconButton>
    </header>
    <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3 sm:px-5">{children}</div>
    <footer className="grid gap-1.5 border-t border-fg-border px-4 py-2.5 sm:px-5">{footer}</footer>
  </div>;

  return <aside aria-labelledby={heading} className="fg-net-inspector">{body}</aside>;
}

function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="text-[13px]">
    {items.map(([key, value]) => (
      <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b border-fg-border py-1.5">
        <dt className="text-fg-secondary">{key}</dt><dd className="min-w-0 break-words text-fg-text">{value === "" ? "—" : value ?? "—"}</dd>
      </div>
    ))}
  </dl>;
}

export function DeviceInspection({ node, details, zone, relationships, error, loading, onClose, onConnection, scope = "all" }: {
  node?: GraphNode; details?: AssetDetail; zone?: string; relationships: CommunicationEdge[];
  error: unknown; loading: boolean; onClose: () => void; onConnection: (id: string) => void;
  scope?: EvidenceScope;
}) {
  const { t, locale } = useLang();
  if (!node) return null;
  const deviceScope = scope === "all" && details ? deviceEvidenceScope(details) : scope;
  const observedAt = deviceScope !== "all" ? details?.observation_times?.[deviceScope] : undefined;
  const openFindings = details && currentAssetFindings(details.risk_findings, deviceScope);
  const vendor = details?.vendor ?? node.vendor;
  const name = networkDeviceName(node, t("Adsız cihaz", "Unnamed device"));
  return <Inspector onClose={onClose}
    title={name} subtitle={node.ip_address ?? undefined}
    badge={<p className="text-sm">{t("Envanter kaydı", "Inventory record")} · <span className={node.is_verified ? "" : "text-fg-secondary"}>{inventoryApproval(node.is_verified, t)}</span></p>}
    footer={<Link className="flex min-h-10 items-center justify-center gap-2 rounded border border-fg-border px-2 text-sm font-medium hover:bg-fg-hover" to={`/assets/${encodeURIComponent(node.id)}`}>{t("Cihazın tam ayrıntısı", "Open full device details")} <ArrowUpRight size={15} aria-hidden="true" /></Link>}>
    <div className="flex justify-center border-b border-fg-border pb-4">
      <IndustrialDevice type={node.asset_type} deviceType={node.device_type} formFactor={node.form_factor}
        size="lg" frameWidth={185} eager />
    </div>
    <ErrorState error={error} />
    {loading && <LoadingSkeleton label={t("Cihaz bilgileri yükleniyor…", "Loading device details…")} />}
    <Facts items={[
      ["IP", node.ip_address && <span className="font-mono">{node.ip_address}</span>],
      ["MAC", details?.mac_address && <span className="font-mono">{details.mac_address}</span>],
      [t("Cihaz türü", "Device type"), deviceTypeLabel(node.device_type ?? node.asset_type, t)],
      [t("Tür teyidi", "Type confirmation"), <span className={details?.field_evidence?.device_type?.status === "inferred" ? "text-fg-warning" : ""}>{fieldStatus(details?.field_evidence?.device_type?.status, t)}</span>],
      [t("Tür kaynağı", "Type source"), details?.field_evidence?.device_type ? intelligenceSourceLabel(details.field_evidence.device_type.source, t) : null],
      [t("Üretici", "Manufacturer"), vendor && <>{vendor} · {fieldStatus(details?.field_evidence?.vendor?.status, t)}</>],
      [t("Model", "Model"), details?.model && <>{details.model} · {fieldStatus(details.field_evidence?.model?.status, t)}</>],
      [t("Bölge", "Zone"), zone],
      [t("Purdue düzeyi", "Purdue level"), details?.purdue_level ?? node.purdue_level],
      [t("Cihaz kritikliği", "Device criticality"), <CriticalityBadge value={node.criticality} />],
      [t("Görünen ilişkiler", "Visible relationships"), relationships.length],
      [t("Açık veya incelenen bulgular", "Open or investigating findings"), openFindings?.length],
      [t("Son gözlem", "Last observation"), observedAt ? new Date(observedAt).toLocaleString(locale) : null],
      [t("Gözlem kaynağı", "Observation source"), observedAt && deviceScope !== "all" ? provenanceLabel(deviceScope, t) : null],
    ]} />
    {!!relationships.length && <section>
      <h3 className="mb-2 text-sm font-semibold">{t("İlgili iletişimler", "Related communications")}</h3>
      <ul className="divide-y divide-fg-border">
        {relationships.map(edge => <li key={edge.id}><button type="button" onClick={() => onConnection(edge.id)}
          className="block w-full cursor-pointer rounded px-2 py-2 text-left text-[13px] hover:bg-fg-hover">
          <span className="block break-words">{edge.source_label} → {edge.target_label}</span>
          <span className="text-xs text-fg-secondary">{protocolText(edge)}</span>
        </button></li>)}
      </ul>
    </section>}
    {!!openFindings?.length && <section>
      <h3 className="mb-2 text-sm font-semibold">{t("İlgili bulgular", "Associated findings")}</h3>
      <ul className="space-y-1 text-[13px]">{openFindings.slice(0, 5).map(finding => <li key={finding.id}>
        <Link to={`/risks?id=${encodeURIComponent(finding.id)}`} className="text-fg-accent hover:underline">{finding.title}</Link>
      </li>)}</ul>
    </section>}
  </Inspector>;
}

export function ConnectionInspection({ edge, onClose, canApprove, approving, onApprove, error, findings, findingsError, findingsLoading }: {
  edge?: CommunicationEdge; onClose: () => void; canApprove: boolean; approving: boolean; onApprove: (id: string) => void; error?: unknown;
  findings?: RiskFinding[]; findingsError?: unknown; findingsLoading?: boolean;
}) {
  const { t, locale } = useLang();
  if (!edge) return null;
  const date = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString(locale) : "—";
  const confidence = edge.protocol_confidence === "observed" ? t("Pasif gözlemde tanımlandı", "Identified in passive observation")
    : edge.protocol_confidence === "port_hint" || edge.protocol?.endsWith("?") ? t("Port ipucu", "Port hint") : "—";
  return <Inspector onClose={onClose} title={t("Bağlantı ayrıntıları", "Connection details")}
    footer={<>
      <Link to={`/sensors?flow=${encodeURIComponent(edge.id)}`} className="flex min-h-10 items-center justify-center gap-2 rounded border border-fg-border px-2 text-sm font-medium hover:bg-fg-hover">
        {t("Akışı incele", "Inspect flow")} <ArrowUpRight size={15} aria-hidden="true" />
      </Link>
      {canApprove && edge.is_baseline_approved !== true && <Button variant="secondary" disabled={approving} onClick={() => onApprove(edge.id)}>{t("Baseline onayla", "Approve baseline")}</Button>}
    </>}>
    <ErrorState error={error} />
    <div className="border-b border-fg-border pb-2.5">
      <p className="mb-1 text-xs text-fg-secondary">{t("Protokol", "Protocol")}</p>
      <p className="flex items-center gap-3 text-2xl font-semibold"><Network size={23} aria-hidden="true" className="text-fg-accent" />{protocolText(edge)}</p>
    </div>
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-3 border-b border-fg-border pb-2.5">
      <div aria-hidden="true" className="mt-1.5 flex h-[calc(100%-1rem)] flex-col items-center text-fg-accent">
        <span className="size-2.5 shrink-0 rounded-full bg-current" /><span className="w-px flex-1 bg-current" /><ArrowDown size={15} className="shrink-0" />
      </div>
      <div className="space-y-3" aria-label={`${edge.source_label} → ${edge.target_label}`}>
        {([[t("Kaynak", "Source"), edge.source_label, edge.source_ip, edge.source_asset_id],
          [t("Hedef", "Destination"), edge.target_label, edge.target_ip, edge.target_asset_id]] as const).map(([side, label, ip, id]) => <div key={side}>
          <p className="text-xs text-fg-secondary">{side}</p>
          {id ? <Link className={`break-words text-base font-semibold hover:text-fg-accent hover:underline ${!label || label === ip ? "font-mono" : ""}`} to={`/assets/${encodeURIComponent(id)}`}>{label || ip || "—"}</Link>
            : <p className="text-base font-semibold">{label || ip || "—"}</p>}
          {label && label !== ip && <p className="font-mono text-[13px] text-fg-secondary">{ip || "—"}</p>}
        </div>)}
      </div>
    </div>
    <Facts items={[
      [t("Hedef port", "Destination port"), edge.target_port == null ? null : <span className="font-mono">{edge.target_port}</span>],
      [t("Oturum", "Sessions"), Number.isFinite(edge.connection_count) ? <span className="font-mono">{edge.connection_count}</span> : null],
      [t("İlk gözlem", "First observed"), date(edge.first_seen_at)],
      [t("Son gözlem", "Last observed"), date(edge.last_seen_at)],
      [t("Protokol kanıtı", "Protocol confidence"), confidence],
      [t("Veri kaynağı", "Provenance"), edge.provenance && edge.provenance !== "unknown" ? provenanceLabel(edge.provenance, t) : null],
      [t("Baseline", "Baseline"), explicitBaselineLabel(edge.is_baseline_approved, t)],
      [t("Politika değerlendirmesi", "Policy assessment"), t("Değerlendirilmedi", "Not evaluated")],
    ]} />
    <section>
      <h3 className="mb-2 text-sm font-semibold">{t("Eşleşen bulgular", "Matched findings")}</h3>
      <ErrorState error={findingsError} />
      {findingsLoading ? <LoadingSkeleton label={t("Bulgular yükleniyor…", "Loading findings…")} />
        : !findingsError && (findings?.length ? <ul className="space-y-2 text-[13px]">{findings.map(finding => <li key={finding.id}>
          <Link className="hover:underline" to={`/risks?id=${encodeURIComponent(finding.id)}`}>{finding.title}</Link>{" "}
          <CriticalityBadge value={finding.severity} />
        </li>)}</ul> : <p className="text-xs text-fg-secondary">{findings
          ? t("Bu ilişkiyle güvenilir şekilde eşleşen bulgu yok.", "No reliably matched finding for this relationship.") : "—"}</p>)}
    </section>
  </Inspector>;
}
