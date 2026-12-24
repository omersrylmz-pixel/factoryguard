import type { AssetType, CommunicationEdge, GraphNode, Page, RiskFinding, Sensor, SensorHealthSummary } from "../../types/api";
import { sensorCounts } from "../../utils/telemetryStatus";

const severityRank = { critical: 0, high: 1, medium: 2, low: 3 };

export function priorityFindings(findings: readonly RiskFinding[], limit = 3) {
  return [...new Map(findings.filter(item => item.status === "open").map(item => [item.id, item])).values()]
    .sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || b.score - a.score
      || Date.parse(b.last_seen_at) - Date.parse(a.last_seen_at) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export function priorityTotal(high: Page<RiskFinding> | undefined, critical: Page<RiskFinding> | undefined) {
  return high && critical ? high.total + critical.total : null;
}

export function protocolDistribution(edges: readonly CommunicationEdge[]) {
  const groups = new Map<string, { protocol: string; filter: string | null; inferred: boolean; count: number }>();
  for (const edge of edges) {
    const raw = edge.protocol?.trim() ?? "";
    const protocol = raw.replace(/\?+$/, "").toLowerCase() || "unknown";
    const inferred = protocol !== "unknown" && (edge.protocol_confidence === "port_hint" || raw.endsWith("?"));
    const key = inferred ? protocol + "?" : protocol;
    const group = groups.get(key);
    if (!group) groups.set(key, { protocol, filter: raw || null, inferred, count: 1 });
    else {
      group.count++;
      if (group.filter !== raw) group.filter = null;
    }
  }
  const sorted = [...groups.values()].sort((a, b) => b.count - a.count || a.protocol.localeCompare(b.protocol) || Number(a.inferred) - Number(b.inferred));
  const visible = sorted.length > 5
    ? [...sorted.slice(0, 4), { protocol: "", filter: null, inferred: false, count: sorted.slice(4).reduce((sum, group) => sum + group.count, 0) }]
    : sorted;
  return visible.map(group => ({ ...group, percentage: group.count / edges.length * 100 }));
}

export function recentCommunications(edges: readonly CommunicationEdge[], limit = 5) {
  const timestamp = (edge: CommunicationEdge) => {
    const time = Date.parse(edge.last_seen_at);
    return Number.isFinite(time) ? time : -Infinity;
  };
  return [...edges].sort((a, b) => timestamp(b) - timestamp(a) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export function deviceName(node: Pick<GraphNode, "label" | "ip_address">, fallback: string) {
  return node.label.trim() || node.ip_address || fallback;
}

const protocolKey = (value: string) => value.trim().toLowerCase();

export function findingCommunication(finding: RiskFinding, edges: readonly CommunicationEdge[]) {
  const data = finding.evidence?.supporting_data;
  const explicitId = data?.communication_id ?? finding.evidence?.communication_id;
  const scoped = edges.filter(edge => !finding.site_id || edge.site_id === finding.site_id);
  if (typeof explicitId === "string" && explicitId) return scoped.find(edge => edge.id === explicitId);
  if (!data || !["UNEXPECTED_COMMUNICATION", "UNAPPROVED_REMOTE_PATH", "PURDUE_VIOLATION"].includes(finding.rule_key)) return;
  const { source_asset_id, target_asset_id, source_ip, target_ip, protocol, target_port } = data;
  const hasIds = typeof source_asset_id === "string" && source_asset_id.length > 0
    && typeof target_asset_id === "string" && target_asset_id.length > 0;
  const hasIps = typeof source_ip === "string" && source_ip.length > 0 && typeof target_ip === "string" && target_ip.length > 0;
  if ((!hasIds && !hasIps) || typeof protocol !== "string" || !protocolKey(protocol)
    || !(target_port === null || typeof target_port === "number")) return;
  const matches = scoped.filter(edge =>
    (edge.source_asset_id === finding.asset_id || edge.target_asset_id === finding.asset_id)
    && (hasIds ? edge.source_asset_id === source_asset_id && edge.target_asset_id === target_asset_id
      : edge.source_ip === source_ip && edge.target_ip === target_ip)
    && protocolKey(edge.protocol ?? "") === protocolKey(protocol) && edge.target_port === target_port);
  return matches.length === 1 ? matches[0] : undefined;
}

export function sensorMetric(sensors: readonly Sensor[] | undefined, loading: boolean, failed: boolean): {
  state: "failed" | "loading" | "unknown" | "empty" | "online" | "offline" | "setup" | "disabled";
  value: string;
  counts?: SensorHealthSummary;
} {
  if (failed) return { state: "failed", value: "—" } as const;
  if (loading) return { state: "loading", value: "…" } as const;
  if (!sensors || sensors.some(sensor => !sensor.health && typeof sensor.is_connected !== "boolean")) return { state: "unknown", value: "—" };
  if (!sensors.length) return { state: "empty", value: "0/0" } as const;
  const counts = sensorCounts(sensors);
  const state = counts.online ? "online" : counts.offline ? "offline"
    : counts.awaiting_first_contact ? "setup" : counts.unknown ? "unknown" : "disabled";
  return { state, value: `${counts.online}/${counts.total}`, ...(sensors.some(sensor => sensor.health) ? { counts } : {}) };
}

export function relatedCommunications(edges: readonly CommunicationEdge[], assetId: string) {
  return edges.filter(edge => edge.source_asset_id === assetId || edge.target_asset_id === assetId);
}

export function illustrationKind(type: AssetType | "rtu") {
  switch (type) {
    case "plc": case "hmi": case "rtu": return type;
    case "scada_server": case "server": return "scada";
    case "network_device": return "switch";
    case "industrial_pc": case "engineering_workstation": case "computer": return "workstation";
    default: return "unknown";
  }
}
