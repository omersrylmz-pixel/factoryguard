import { ChevronDown, ChevronRight, History, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { recentCommunications } from "../dashboard/dashboardData";
import { IndustrialDevice } from "../dashboard/IndustrialDevice";
import { IconButton, SearchInput } from "../foundation";
import { EmptyState } from "../ui";
import { useLang } from "../../i18n";
import type { CommunicationEdge, GraphNode } from "../../types/api";
import { provenanceLabel } from "../../utils/telemetryStatus";
import type { NetworkSelection } from "./networkLayout";

export function networkDeviceName(node: Pick<GraphNode, "label" | "ip_address">, unnamed: string) {
  return node.label?.trim() && node.label !== node.ip_address ? node.label : unnamed;
}

export function protocolText(edge: Pick<CommunicationEdge, "protocol" | "protocol_confidence">) {
  const protocol = edge.protocol?.trim();
  if (!protocol || protocol.toLowerCase() === "unknown") return "—";
  return `${protocol.toUpperCase()}${edge.protocol_confidence === "port_hint" && !protocol.endsWith("?") ? "?" : ""}`;
}

function reveal(container: HTMLElement | null, element: HTMLElement | null) {
  if (!container || !element || !container.clientHeight) return;
  const viewport = container.getBoundingClientRect();
  const target = element.getBoundingClientRect();
  if (target.top < viewport.top) container.scrollTop += target.top - viewport.top;
  else if (target.bottom > viewport.bottom) container.scrollTop += target.bottom - viewport.bottom;
}

type SelectRecord = (selection: NonNullable<NetworkSelection>) => void;

export function NetworkDeviceList({ nodes, search, onSearch, expanded, onToggle, selectedId, onSelect, unavailable }: {
  nodes: GraphNode[]; search: string; onSearch: (value: string) => void;
  expanded: boolean | undefined; onToggle: () => void; selectedId?: string; onSelect: SelectRecord; unavailable: boolean;
}) {
  const { t } = useLang();
  const viewport = useRef<HTMLUListElement>(null);
  const selection = useRef<HTMLButtonElement>(null);
  const ordered = useMemo(() => [...nodes].sort((a, b) => (a.label || "").localeCompare(b.label || "") || a.id.localeCompare(b.id)), [nodes]);
  useEffect(() => reveal(viewport.current, selection.current), [selectedId, expanded, ordered]);
  const title = t("Cihazlar", "Devices");
  const ariaExpanded = expanded ?? true;
  const searchLabel = t("Cihaz veya IP ara", "Search device or IP");
  return <aside className="fg-net-devices" aria-label={title} data-expanded={expanded ?? "auto"}>
    <header className="fg-net-panel-header">
      <h2>{title} <span className="font-mono text-xs text-fg-secondary">{unavailable ? "—" : nodes.length}</span></h2>
      <IconButton label={ariaExpanded ? t("Cihaz listesini daralt", "Collapse device list") : t("Cihaz listesini aç", "Expand device list")}
        aria-expanded={ariaExpanded} aria-controls="fg-net-devices-content" onClick={onToggle}>
        {ariaExpanded ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
      </IconButton>
    </header>
    <div className="fg-net-devices-content" id="fg-net-devices-content">
      <div className="border-b border-fg-border p-2">
        <SearchInput label={searchLabel} placeholder={searchLabel} value={search} onChange={event => onSearch(event.currentTarget.value)} />
      </div>
      <ul ref={viewport} className="fg-net-device-scroll">
        {ordered.map(node => {
          const selected = selectedId === node.id;
          const name = networkDeviceName(node, t("Adsız cihaz", "Unnamed device"));
          return <li key={node.id}>
            <button ref={selected ? selection : undefined} type="button" aria-pressed={selected}
              className="fg-net-device-row" title={name} onClick={() => onSelect({ kind: "device", id: node.id })}>
              <IndustrialDevice type={node.asset_type} deviceType={node.device_type} formFactor={node.form_factor} size="sm" decorative />
              <span className="min-w-0">
                <span className="block truncate font-medium">{name}</span>
                <span className="block truncate font-mono text-xs text-fg-secondary">{node.ip_address || "—"}</span>
              </span>
            </button>
          </li>;
        })}
      </ul>
      {!nodes.length && !unavailable && <EmptyState>{t("Cihaz bulunamadı.", "No devices found.")}</EmptyState>}
    </div>
  </aside>;
}

export function RelationshipHistory({ edges, selectedId, open, onToggle, onSelect, unavailable }: {
  edges: CommunicationEdge[]; selectedId?: string; open: boolean; onToggle: () => void;
  onSelect: SelectRecord; unavailable: boolean;
}) {
  const { t, locale } = useLang();
  const viewport = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLTableRowElement>(null);
  const ordered = useMemo(() => recentCommunications(edges, edges.length), [edges]);
  useEffect(() => reveal(viewport.current, selection.current), [selectedId, open, ordered]);
  const title = t("İletişim geçmişi", "Communication history");
  const label = (name: string, address: string | null) => name?.trim() || address || "—";
  return <section className="fg-net-history" aria-label={title}>
    <h2>
      <button type="button" aria-expanded={open} aria-controls="fg-net-history-records" onClick={onToggle}>
        <History size={16} aria-hidden="true" /> {title}
        <span className="font-mono text-xs text-fg-secondary">{unavailable ? "—" : edges.length}</span>
        {open ? <ChevronDown className="ml-auto" size={16} aria-hidden="true" /> : <ChevronRight className="ml-auto" size={16} aria-hidden="true" />}
      </button>
    </h2>
    <div id="fg-net-history-records" ref={viewport} role="region" aria-label={title} tabIndex={0} className="fg-net-history-scroll" hidden={!open}>
      {ordered.length ? <table className="w-full min-w-[680px] text-left">
        <thead><tr>{[t("Son gözlem", "Last observed"), t("Kaynak cihaz", "Source device"), t("Hedef cihaz", "Destination device"),
          t("Protokol", "Protocol"), t("Hedef port", "Destination port"), t("Veri kaynağı", "Data source")]
          .map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{ordered.map(edge => {
          const selected = selectedId === edge.id;
          const date = Date.parse(edge.last_seen_at);
          const source = label(edge.source_label, edge.source_ip);
          const target = label(edge.target_label, edge.target_ip);
          const protocol = protocolText(edge);
          const pick = () => onSelect({ kind: "connection", id: edge.id });
          return <tr key={edge.id} ref={selected ? selection : undefined} data-selected={selected} onClick={pick}>
            <td className="font-mono whitespace-nowrap">{Number.isFinite(date)
              ? <time dateTime={edge.last_seen_at}>{new Date(date).toLocaleString(locale)}</time> : "—"}</td>
            <td><button type="button" aria-pressed={selected} onClick={event => { event.stopPropagation(); pick(); }}
              aria-label={`${source} → ${target} · ${protocol}`}>{source}</button>
              {edge.source_ip && source !== edge.source_ip && <small className="block font-mono text-fg-secondary">{edge.source_ip}</small>}</td>
            <td>{target}{edge.target_ip && target !== edge.target_ip && <small className="block font-mono text-fg-secondary">{edge.target_ip}</small>}</td>
            <td>{protocol}</td>
            <td className="font-mono">{edge.target_port ?? "—"}</td>
            <td>{edge.provenance && edge.provenance !== "unknown" ? provenanceLabel(edge.provenance, t) : "—"}</td>
          </tr>;
        })}</tbody>
      </table> : <EmptyState>{unavailable ? "—" : t("Kayıtlı iletişim yok.", "No recorded communications.")}</EmptyState>}
    </div>
  </section>;
}
