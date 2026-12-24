import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { useLang } from "../../i18n";
import type { CommunicationEdge } from "../../types/api";
import { Panel } from "../ui";
import { DashboardQueryState } from "./DashboardPanels";
import { deviceName } from "./dashboardData";
import { activatePreviewEdge, previewGeometry, type previewTopology, type OverviewSelection } from "./dashboardLayout";
import { IndustrialDevice } from "./IndustrialDevice";

type Topology = ReturnType<typeof previewTopology>;

export function DashboardNetworkPreview({ topology, loading, error, selection, onSelect, onDetails }: {
  topology: Topology; loading: boolean; error: unknown; selection: OverviewSelection;
  onSelect: (selection: NonNullable<OverviewSelection>) => void; onDetails: (id: string) => void;
}) {
  const { t } = useLang();
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1000, height: 410 });
  const marker = useId();
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const update = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [loading, error, topology.visible]);

  const { artWidth, points, routes } = previewGeometry(topology, size.width, size.height);
  const selectedNode = selection?.kind === "device" ? topology.rows.flat().find(node => node.id === selection.id) : undefined;
  const selectedEdge = selection?.kind === "edge" ? topology.edges.find(edge => edge.id === selection.id) : undefined;
  const highlighted = (edge: CommunicationEdge) => selectedEdge?.id === edge.id || Boolean(selectedNode
    && (edge.source_asset_id === selectedNode.id || edge.target_asset_id === selectedNode.id));
  const fallback = t("Adsız cihaz", "Unnamed device");
  const nodeName = (node: Parameters<typeof deviceName>[0]) => {
    const label = deviceName(node, fallback);
    return node.ip_address === label ? fallback : label;
  };
  const names = new Map(topology.rows.flat().map(node => [node.id, nodeName(node)]));
  const title = t("Mantıksal iletişim haritası", "Logical communications map");
  const pathLabel = (edge: CommunicationEdge) =>
    [names.get(edge.source_asset_id) ?? (edge.source_label || edge.source_ip || "—"),
      names.get(edge.target_asset_id) ?? (edge.target_label || edge.target_ip || "—")].join(" → ");
  const protocol = (edge: CommunicationEdge) => edge.protocol && edge.protocol.toLowerCase() !== "unknown"
    ? edge.protocol.toUpperCase() : t("Bilinmiyor", "Unknown");

  return (
    <Panel className="fg-overview-map" noPadding title={title}
      actions={<Link className="fg-overview-link" to="/network">{t("Tam harita →", "Full map →")}</Link>}>
      <DashboardQueryState loading={loading} error={error} empty={!topology.visible}
        emptyText={t("Haritada gösterilecek iletişim ucu yok.", "No communication endpoints to display.")}>
        <div className="overflow-x-auto" role="region" aria-label={title} tabIndex={0}>
          <div ref={frame} className="fg-overview-canvas" data-rows={topology.rows.length}>
            <svg className="absolute inset-0 h-full w-full" aria-label={t("Kayıtlı ilişkiler", "Recorded relationships")} role="group">
              <defs>
                <marker id={marker} markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto" markerUnits="userSpaceOnUse">
                  <path d="M0 0L9 4.5L0 9Z" fill="context-stroke" />
                </marker>
              </defs>
              {[...routes].sort((a, b) => Number(highlighted(a.edge)) - Number(highlighted(b.edge))).map(({ edge, path, label }) => {
                const active = highlighted(edge);
                const selected = selectedEdge?.id === edge.id;
                const visibleLabel = protocol(edge);
                const choose = () => onSelect({ kind: "edge", id: edge.id });
                const labelWidth = Math.max(44, visibleLabel.length * 8 + 14);
                return (
                  <g key={edge.id} className="fg-overview-edge" tabIndex={0} role="button" data-edge={edge.id}
                    aria-label={`${pathLabel(edge)} · ${visibleLabel}`} aria-pressed={selected} data-active={active}
                    onClick={choose} onKeyDown={event => activatePreviewEdge(event, choose)}>
                    <path d={path} fill="none" stroke="transparent" strokeWidth={15} />
                    <path className="fg-overview-edge-line" d={path} fill="none" markerEnd={`url(#${marker})`} />
                    {selected && <g pointerEvents="none" aria-hidden="true">
                      <rect x={label.x - labelWidth / 2} y={label.y - 11} width={labelWidth} height={22} rx={4}
                        fill="var(--fg-bg)" stroke="var(--fg-accent)" />
                      <text x={label.x} y={label.y} fill="var(--fg-accent)" textAnchor="middle" dominantBaseline="central"
                        fontSize={12} fontWeight={700}>{visibleLabel}</text>
                    </g>}
                  </g>
                );
              })}
            </svg>
            {topology.rows.flat().map(node => {
              const point = points.get(node.id)!;
              const name = names.get(node.id)!;
              const ip = node.ip_address || "—";
              const active = selectedNode?.id === node.id || selectedEdge?.source_asset_id === node.id || selectedEdge?.target_asset_id === node.id;
              return (
                <button key={node.id} type="button" aria-pressed={selectedNode?.id === node.id}
                  aria-label={node.ip_address && node.ip_address !== name ? `${name} · ${node.ip_address}` : name} title={name}
                  data-active={active} onClick={() => onSelect({ kind: "device", id: node.id })}
                  style={{ left: point.x, top: point.y - Math.round(75 * artWidth / 108) / 2 }}
                  className="fg-overview-device">
                  <IndustrialDevice type={node.asset_type} deviceType={node.device_type} formFactor={node.form_factor}
                    size="md" frameWidth={artWidth} decorative eager />
                  <span className="fg-overview-device-name">{name}</span>
                  {ip !== name && <span className="font-mono text-xs text-fg-secondary">{ip}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="fg-overview-map-footer">
          <span>{topology.visible < topology.total
            ? t(`${topology.visible}/${topology.total} cihaz gösteriliyor`, `${topology.visible}/${topology.total} devices shown`)
            : t("Mantıksal görünüm", "Logical view")}</span>
          {selectedNode && <button type="button" onClick={() => onDetails(selectedNode.id)} className="fg-overview-link">
            {t("Cihaz ayrıntısı →", "Device details →")}
          </button>}
          {selectedEdge && <span role="status" className="min-w-0 text-fg-text">
            {pathLabel(selectedEdge)} · {protocol(selectedEdge)}
            {selectedEdge.target_port != null && ` · :${selectedEdge.target_port}`}
          </span>}
        </div>
      </DashboardQueryState>
    </Panel>
  );
}
