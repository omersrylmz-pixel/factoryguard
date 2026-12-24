import { BaseEdge, EdgeLabelRenderer, Handle, Position, getBezierPath, getSmoothStepPath, getStraightPath, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import { useLang } from "../../i18n";
import type { GraphNode } from "../../types/api";
import { IndustrialDevice } from "../dashboard/IndustrialDevice";
import { deviceIllustrationFor, deviceSizes } from "../dashboard/deviceAssets";
import { networkDeviceName } from "./NetworkPanels";
import { CRITICALITY_LABEL } from "../ui";

export interface LaneData extends Record<string, unknown> {
  title: string; count: number; width: number; height: number;
}

export function PurdueLaneNode({ data }: NodeProps<Node<LaneData>>) {
  return (
    <div style={{ width: data.width, height: data.height }}
      className="pointer-events-none flex items-start justify-between gap-2 rounded-xl border border-fg-border/65 bg-fg-surface/38 px-4 py-2.5 text-xs font-semibold text-fg-secondary">
      <span>{data.title}</span><span className="font-mono tabular-nums">{data.count}</span>
    </div>
  );
}

export interface IndustrialDeviceNodeData extends Record<string, unknown> {
  node: GraphNode; selected: boolean; dimmed: boolean; onSelect: (id: string) => void;
  free?: boolean; compact?: boolean;
}

const handles = [
  { id: "top", position: Position.Top }, { id: "top-left", position: Position.Top, offset: -13 },
  { id: "top-right", position: Position.Top, offset: 13 }, { id: "right", position: Position.Right },
  { id: "bottom", position: Position.Bottom }, { id: "bottom-left", position: Position.Bottom, offset: -13 },
  { id: "bottom-right", position: Position.Bottom, offset: 13 }, { id: "left", position: Position.Left },
];

export function IndustrialDeviceNode({ data }: NodeProps<Node<IndustrialDeviceNodeData>>) {
  const { t } = useLang();
  const { node, selected, dimmed, onSelect, free, compact } = data;
  const name = networkDeviceName(node, t("Adsız cihaz", "Unnamed device"));
  const criticality = CRITICALITY_LABEL[node.criticality];
  const label = [name, node.ip_address, `${t("Cihaz kritikliği", "Device criticality")} ${criticality}`].filter(Boolean).join(" · ");
  const size = free && !compact ? "lg" : "md";
  const artWidth = free ? compact ? 108 : 190 : 88;
  const artHeight = Math.round(artWidth * deviceSizes[size].height / deviceSizes[size].width);
  const { aspect } = deviceIllustrationFor(node.asset_type, node.device_type, node.form_factor);
  const hardwareHalf = .46 * Math.min(artWidth, artHeight * aspect);
  const bodyWidth = free ? compact ? 198 : 250 : 240;
  const inset = (bodyWidth / 2) - hardwareHalf - 4;
  return <div className="relative h-full w-full">
    {handles.flatMap(({ id, position, offset }) => (["source", "target"] as const).map(type => <Handle key={`${type}-${id}`}
      id={id} type={type} isConnectable={false} position={position}
      className="pointer-events-none !size-px !min-h-0 !min-w-0 !border-0 !opacity-0"
      style={position === Position.Left ? { top: artHeight / 2, left: inset }
        : position === Position.Right ? { top: artHeight / 2, right: inset }
          : offset ? { left: bodyWidth / 2 + offset } : undefined} />))}
    <button type="button" onClick={() => onSelect(node.id)} aria-pressed={selected} aria-label={label} title={name}
      className={`group relative mx-auto flex w-fit max-w-full flex-col items-center rounded text-center ${free ? "cursor-grab active:cursor-grabbing" : "nodrag cursor-pointer"} ${dimmed ? "opacity-70 hover:opacity-100 focus-visible:opacity-100" : ""}`}>
      <span className="relative grid place-items-center">
        <IndustrialDevice type={node.asset_type} deviceType={node.device_type} formFactor={node.form_factor}
          size={size} frameWidth={artWidth} decorative />
      </span>
      <span className={`mt-0.5 max-w-full rounded-sm border-b-2 px-2 pb-0.5 leading-tight font-semibold [overflow-wrap:anywhere] ${free && !compact ? "line-clamp-2 text-[18px]" : "line-clamp-1 text-[15px]"} ${selected ? "border-fg-accent text-fg-accent" : "border-transparent text-fg-text group-hover:border-fg-muted"}`}>{name}</span>
      <span className="fg-network-ip max-w-full truncate px-2 font-mono text-[13px] leading-tight text-fg-secondary">{node.ip_address || "—"}</span>
    </button>
  </div>;
}

export interface CommunicationData extends Record<string, unknown> {
  label?: string; route?: "direct" | "curved" | "loop"; selected?: boolean; bend?: number;
}

export function communicationPath(points: Parameters<typeof getSmoothStepPath>[0], route: CommunicationData["route"], bend = 0) {
  const { sourceX, sourceY, targetX, targetY } = points;
  if (route === "loop") return [`M ${sourceX},${sourceY} C ${sourceX + 100},${sourceY} ${targetX},${targetY - 88} ${targetX},${targetY}`, sourceX + 24, targetY - 13] as const;
  if (bend) {
    const mx = (sourceX + targetX) / 2;
    const my = (sourceY + targetY) / 2;
    const length = Math.hypot(targetX - sourceX, targetY - sourceY) || 1;
    const cx = mx - (targetY - sourceY) * bend / length;
    const cy = my + (targetX - sourceX) * bend / length;
    return [`M ${sourceX},${sourceY} Q ${cx},${cy} ${targetX},${targetY}`, (mx + cx) / 2, (my + cy) / 2] as const;
  }
  if (route === "direct") return getStraightPath(points);
  if (route === "curved") return getBezierPath({ ...points, curvature: .18 });
  return getSmoothStepPath(points);
}

export function CommunicationPath({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd, style }: EdgeProps<Edge<CommunicationData>>) {
  const [path, labelX, labelY] = communicationPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 12, offset: 12 }, data?.route, data?.bend);
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={18} />
      {/* An axis-aligned SVG path has zero height or width in its focus bounds. */}
      {data?.route === "direct" && <rect x={labelX - 4} y={labelY - 4} width={8} height={8} fill="transparent" aria-hidden="true" pointerEvents="none" />}
      {data?.label && <EdgeLabelRenderer>
        <span className={`pointer-events-none absolute rounded-sm px-2 py-1 text-xs font-semibold ${data.selected ? "bg-fg-brand text-[#111111]" : "border border-fg-border bg-fg-surface text-fg-text"}`}
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)` }}>{data.label}</span>
      </EdgeLabelRenderer>}
    </>
  );
}

export const PURDUE_NODE_TYPES = { purdueLane: PurdueLaneNode, industrialDevice: IndustrialDeviceNode };
export const NETWORK_EDGE_TYPES = { communication: CommunicationPath };
