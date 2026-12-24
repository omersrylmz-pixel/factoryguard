import type { CommunicationEdge, CommunicationGraph } from "../../types/api";
import { deviceIllustrationFor } from "./deviceAssets";

export type OverviewSelection = { kind: "device" | "edge"; id: string } | null;

export function activatePreviewEdge(event: { key: string; preventDefault: () => void }, select: () => void) {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  select();
}

export function previewTopology(graph: CommunicationGraph) {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const neighbors = new Map(graph.nodes.map(node => [node.id, new Set<string>()]));
  const incoming = new Map<string, number>();
  for (const edge of graph.edges) {
    const from = neighbors.get(edge.source_asset_id);
    const to = neighbors.get(edge.target_asset_id);
    if (!from || !to || from === to) continue;
    from.add(edge.target_asset_id);
    to.add(edge.source_asset_id);
    incoming.set(edge.target_asset_id, (incoming.get(edge.target_asset_id) ?? 0) + 1);
  }
  const degree = (id: string) => neighbors.get(id)!.size;
  const compare = (a: string, b: string) => degree(b) - degree(a)
    || Number(byId.get(a)!.asset_type === "unknown_device") - Number(byId.get(b)!.asset_type === "unknown_device")
    || byId.get(a)!.label.localeCompare(byId.get(b)!.label) || a.localeCompare(b);
  const ordered = [...byId.keys()].sort(compare);
  const visible = ordered.slice(0, 9);
  const rows: string[][] = [];
  if (visible.length <= 3) {
    if (visible.length) rows.push(visible);
  } else if (visible.length <= 6) {
    const hub = visible[0];
    const knownNeighbors = (id: string) => [...neighbors.get(id)!].filter(other => byId.get(other)!.asset_type !== "unknown_device").length;
    const peers = visible.slice(1).filter(id => neighbors.get(hub)!.has(id) && byId.get(id)!.asset_type !== "unknown_device");
    const peer = peers.sort((a, b) => knownNeighbors(b) - knownNeighbors(a) || compare(a, b))[0] ?? visible[1];
    const affinity = (id: string) => Number(neighbors.get(id)!.has(hub)) - Number(neighbors.get(id)!.has(peer));
    const bottom = visible.filter(id => id !== hub && id !== peer)
      .sort((a, b) => affinity(a) - affinity(b) || (incoming.get(a) ?? 0) - (incoming.get(b) ?? 0) || compare(a, b));
    if (bottom.length <= 3) rows.push([peer, hub], bottom);
    else rows.push([peer, hub, bottom.shift()!], bottom);
  } else {
    for (let index = 0; index < visible.length; index += 3) rows.push(visible.slice(index, index + 3));
  }
  const ids = new Set(visible);
  const edges = graph.edges.filter(edge => ids.has(edge.source_asset_id) && ids.has(edge.target_asset_id));
  return { rows: rows.map(row => row.map(id => byId.get(id)!)), edges, total: byId.size, visible: visible.length };
}

type Point = { x: number; y: number };

export function previewGeometry(topology: ReturnType<typeof previewTopology>, width: number, height: number) {
  const artWidth = Math.min(172, width * .225, height * .43);
  const points = new Map<string, Point>();
  const halfWidths = new Map<string, number>();
  for (const [row, nodes] of topology.rows.entries()) {
    for (const [column, node] of nodes.entries()) {
      const x = nodes.length === 3 ? [.165, .5, .835][column] : (column + 1) / (nodes.length + 1);
      const y = topology.rows.length === 2 ? [.205, .71][row] : (row + .5) / topology.rows.length;
      points.set(node.id, { x: width * x, y: height * y });
      const { aspect } = deviceIllustrationFor(node.asset_type, node.device_type, node.form_factor);
      halfWidths.set(node.id, .46 * Math.min(artWidth, artWidth * 75 / 108 * aspect) + 4);
    }
  }
  const groups = new Map<string, CommunicationEdge[]>();
  for (const edge of topology.edges) {
    const key = [edge.source_asset_id, edge.target_asset_id].sort().join("|");
    const group = groups.get(key);
    if (group) group.push(edge);
    else groups.set(key, [edge]);
  }
  const routes = [...groups.values()].flatMap(group => group.map((edge, index) => {
    const from = points.get(edge.source_asset_id)!;
    const to = points.get(edge.target_asset_id)!;
    const offset = Math.max(-19, Math.min(19, (index - (group.length - 1) / 2) * 11));
    // Art is contained in the upper part of the button. Keep routes outside the name and IP below it.
    const bounds = { top: artWidth * .347 + 4, bottom: artWidth * .347 + 43 };
    const sourceWidth = halfWidths.get(edge.source_asset_id)!;
    const targetWidth = halfWidths.get(edge.target_asset_id)!;
    if (from === to) {
      const direction = from.x > width / 2 ? -1 : 1;
      const side = from.x + direction * sourceWidth;
      return { edge, path: `M${side} ${from.y} c${34 * direction} -2 ${35 * direction} -48 ${3 * direction} -48 q${-29 * direction} 0 ${-29 * direction} 13`,
        label: { x: side + 27 * direction, y: from.y - 25 } };
    }
    if (from.y === to.y) {
      const direction = Math.sign(to.x - from.x);
      const start = from.x + direction * sourceWidth;
      const end = to.x - direction * targetWidth;
      const y = from.y + offset;
      const crossesNode = [...points.values()].some(point => point.y === from.y && (point.x - start) * (point.x - end) < 0);
      if (crossesNode) {
        const rail = Math.max(18, from.y - bounds.top - 16 + offset);
        return { edge, path: `M${start} ${y} Q${start + direction * 12} ${y} ${start + direction * 16} ${rail} H${end - direction * 16} Q${end - direction * 12} ${y} ${end} ${y}`,
          label: { x: (start + end) / 2, y: rail } };
      }
      return { edge, path: `M${start} ${y} H${end}`, label: { x: (start + end) / 2, y } };
    }
    const down = from.y < to.y;
    const startY = from.y + (down ? bounds.bottom : -bounds.top);
    const endY = to.y + (down ? -bounds.top : bounds.bottom);
    const midY = (startY + endY) / 2;
    // A long route uses the gutter between columns so it cannot cross an intermediate card.
    const long = Math.abs(topology.rows.length * (from.y - to.y) / height) > 1.5;
    const lane = 14 * Math.sign(to.x - from.x);
    const startX = from.x + lane + offset;
    const endX = to.x - lane + offset;
    if (long) {
      const gutter = width * (startX < width / 2 ? .332 : .668) + offset;
      const first = startY + 18 * (down ? 1 : -1);
      const last = endY - 18 * (down ? 1 : -1);
      return { edge, path: `M${startX} ${startY} C${startX} ${first} ${gutter} ${first} ${gutter} ${first + (down ? 8 : -8)} V${last - (down ? 8 : -8)} C${gutter} ${last} ${endX} ${last} ${endX} ${endY}`, label: { x: gutter, y: midY } };
    }
    return { edge, path: `M${startX} ${startY} C${startX} ${midY} ${endX} ${midY} ${endX} ${endY}`,
      label: { x: (startX + endX) / 2, y: midY } };
  }));
  return { artWidth, points, routes };
}
