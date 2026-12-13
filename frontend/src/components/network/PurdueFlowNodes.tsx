import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { GraphNode } from "../../types/api";
import { DeviceHardwareThumb, vendorAccentColor } from "../deviceVisuals";
import { ASSET_TYPE_LABEL } from "../ui";

export type PurdueTier = "L3" | "L2" | "L1";

export function inferPurdueTier(node: GraphNode): PurdueTier {
  if (["server", "network_device", "computer"].includes(node.asset_type)) {
    return "L3";
  }
  if (
    ["scada_server", "hmi", "engineering_workstation", "industrial_pc"].includes(
      node.asset_type,
    )
  ) {
    return "L2";
  }
  return "L1";
}

export interface PurdueLaneData extends Record<string, unknown> {
  code: string;
  title: string;
  subtitle: string;
  width: number;
  height: number;
  borderCol: string;
  bgCol: string;
  badgeBg: string;
  countLabel: string;
}

export function PurdueLaneNode({ data }: NodeProps<Node<PurdueLaneData>>) {
  return (
    <div
      style={{
        width: data.width,
        height: data.height,
        borderColor: data.borderCol,
        backgroundColor: data.bgCol,
      }}
      className="pointer-events-none relative rounded-[10px] border border-dashed px-4 py-3 transition-colors"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span
            style={{ backgroundColor: data.badgeBg }}
            className="rounded-[4px] px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white uppercase shadow-xs"
          >
            {data.code}
          </span>
          <span className="text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9]">
            {data.title}
          </span>
          <span className="hidden text-[11px] text-[#64748B] sm:inline dark:text-[#94A3B8]">
            · {data.subtitle}
          </span>
        </div>
        <span className="rounded-[4px] border border-[#CBD5E1] bg-white/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#64748B] dark:border-[#1E293B] dark:bg-[#0F172A]/80 dark:text-sky-300">
          {data.countLabel}
        </span>
      </div>
    </div>
  );
}

export interface IndustrialDeviceNodeData extends Record<string, unknown> {
  node: GraphNode;
  tier: PurdueTier;
  protocols: string[];
  flowCount: number;
  crossZoneCount: number;
  isSelected: boolean;
  isBlastNeighbor: boolean;
  dimmed: boolean;
}

export function IndustrialDeviceNode({ data }: NodeProps<Node<IndustrialDeviceNodeData>>) {
  const { node, tier, protocols, flowCount, crossZoneCount, isSelected, isBlastNeighbor, dimmed } =
    data;
  const vStyle = vendorAccentColor(node.vendor ?? node.classification_label);

  const statusColor =
    node.criticality === "critical" || node.criticality === "high"
      ? "#EF4444"
      : node.is_verified
        ? "#10B981"
        : "#F59E0B";

  const borderClass = isSelected
    ? "border-[#38BDF8] ring-2 ring-[#38BDF8]/40 shadow-[0_0_24px_rgba(56,189,248,0.35)]"
    : isBlastNeighbor
      ? "border-amber-400/80 shadow-[0_0_16px_rgba(245,158,11,0.22)]"
      : node.criticality === "critical" || node.criticality === "high"
        ? "border-rose-500/60"
        : node.is_verified
          ? "border-emerald-500/45"
          : "border-amber-500/50";

  return (
    <div
      style={{ opacity: dimmed ? 0.18 : 1 }}
      className={`group relative w-[206px] cursor-pointer rounded-[8px] border bg-white p-2.5 text-left transition-all duration-200 hover:-translate-y-0.5 dark:bg-[#0F172A] ${borderClass}`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!h-2 !w-2 !border-none !bg-sky-400"
      />

      <div className="mb-2 h-1 w-full rounded-full" style={{ backgroundColor: statusColor }} />

      <div className="mb-1.5 flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <span
            style={{ backgroundColor: vStyle.bg, color: vStyle.text }}
            className="rounded-[3px] px-1.5 py-0.5 font-mono text-[8.5px] font-bold tracking-wider"
          >
            {vStyle.brand.slice(0, 12)}
          </span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[8.5px] font-bold text-[#64748B] dark:bg-[#1E293B] dark:text-sky-300">
            {tier}
          </span>
        </div>

        <span className="inline-flex items-center gap-1 font-mono text-[9px] font-bold">
          <span
            className="h-2 w-2 rounded-full shadow-[0_0_6px_currentColor]"
            style={{ backgroundColor: statusColor, color: statusColor }}
          />
          <span className="text-[#64748B] dark:text-[#94A3B8]">{flowCount}f</span>
        </span>
      </div>

      <div className="flex items-center gap-2.5">
        <DeviceHardwareThumb
          assetType={node.asset_type}
          vendor={node.vendor}
          isVerified={node.is_verified}
          criticality={node.criticality}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-xs font-bold text-[#0F172A] tabular-nums dark:text-white">
            {node.ip_address || node.label}
          </div>
          <div
            className="truncate text-[10.5px] font-semibold text-[#64748B] dark:text-[#CBD5E1]"
            title={node.label}
          >
            {node.label !== node.ip_address ? node.label : ASSET_TYPE_LABEL[node.asset_type]}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-[#E2E8F0] pt-1.5 dark:border-[#1E293B]">
        <div className="flex flex-wrap gap-1">
          {protocols.slice(0, 2).map((p) => (
            <span
              key={p}
              className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.2 font-mono text-[8.5px] font-bold text-sky-700 dark:text-sky-300"
            >
              {p}
            </span>
          ))}
        </div>
        {crossZoneCount > 0 && (
          <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.2 font-mono text-[8.5px] font-bold text-rose-600 dark:text-rose-300">
            ! {crossZoneCount} X-ZONE
          </span>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2 !w-2 !border-none !bg-sky-400"
      />
    </div>
  );
}

export const PURDUE_NODE_TYPES = {
  purdueLane: PurdueLaneNode,
  industrialDevice: IndustrialDeviceNode,
};
