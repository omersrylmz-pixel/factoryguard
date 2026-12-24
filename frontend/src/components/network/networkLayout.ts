import type { CommunicationEdge, CommunicationGraph, GraphNode } from "../../types/api";

export type NetworkLayout = "free" | "purdue" | "hub" | "ring";
export type NetworkLayer = "L3" | "L2" | "L1" | "unknown";
export type NetworkSelection = { kind: "device" | "connection"; id: string } | null;
export const deviceWidth = 240;
export const deviceHeight = 108;

const layerOrder: NetworkLayer[] = ["L3", "L2", "L1", "unknown"];

export function networkLayer(type: GraphNode["asset_type"], evidence?: string | null): NetworkLayer {
  if (evidence) {
    if (evidence.startsWith("L1 ·")) return "L1";
    if (evidence.startsWith("L2 ·")) return "L2";
    if (evidence.startsWith("L3 ·")) return "L3";
    return "unknown";
  }
  if (type === "plc") return "L1";
  if (type === "scada_server" || type === "hmi" || type === "engineering_workstation" || type === "industrial_pc") return "L2";
  if (type === "server" || type === "network_device" || type === "computer") return "L3";
  return "unknown";
}

export function filterNetwork(graph: CommunicationGraph, protocol: string, search: string) {
  const term = search.trim().toLowerCase();
  const matches = (value: string | null) => value?.toLowerCase().includes(term);
  const edges = graph.edges.filter(edge =>
    (!protocol || edge.protocol === protocol) &&
    (!term || [edge.source_ip, edge.source_label, edge.target_ip, edge.target_label, edge.protocol].some(matches)),
  );
  const visible = new Set(edges.flatMap(edge => [edge.source_asset_id, edge.target_asset_id]));
  const nodes = protocol || term
    ? graph.nodes.filter(node => visible.has(node.id) || (!protocol && [node.ip_address, node.label].some(matches)))
    : graph.nodes;
  const known = new Set(nodes.map(node => node.id));
  return { nodes, edges, drawableEdges: edges.filter(edge => known.has(edge.source_asset_id) && known.has(edge.target_asset_id)) };
}

export function networkFocus(selection: NetworkSelection, edges: readonly CommunicationEdge[]) {
  const connections = new Set<string>();
  const devices = new Set<string>();
  if (selection?.kind === "device") devices.add(selection.id);
  for (const edge of edges) {
    if (selection?.kind === "connection" ? edge.id === selection.id
      : selection?.kind === "device" && (edge.source_asset_id === selection.id || edge.target_asset_id === selection.id)) {
      connections.add(edge.id);
      devices.add(edge.source_asset_id);
      devices.add(edge.target_asset_id);
    }
  }
  return { devices, connections };
}

export function relationOffsets(edges: readonly CommunicationEdge[]) {
  const pairs = new Map<string, CommunicationEdge[]>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.source_asset_id, edge.target_asset_id].sort());
    const group = pairs.get(key);
    if (group) group.push(edge);
    else pairs.set(key, [edge]);
  }
  const offsets = new Map<string, number>();
  for (const group of pairs.values()) {
    if (group.length < 2) continue;
    const spacing = Math.min(44, 144 / group.length);
    group.sort((a, b) => a.id.localeCompare(b.id)).forEach((edge, index) => {
      const direction = edge.source_asset_id <= edge.target_asset_id ? 1 : -1;
      offsets.set(edge.id, direction * (index - (group.length - 1) / 2) * spacing);
    });
  }
  return offsets;
}

export function verticalHandle(side: string | undefined, x: number, peerX: number) {
  if (side !== "top" && side !== "bottom" || Math.abs(peerX - x) < 30) return side;
  return `${side}-${peerX < x ? "left" : "right"}`;
}

export interface Point { x: number; y: number }
interface Lane extends Point { layer: NetworkLayer; width: number; height: number; count: number }
interface NetworkLayoutResult { points: Map<string, Point>; lanes: Lane[]; width: number; height: number }

export function freeNodeSize(count: number) {
  return count <= 12 ? { width: 250, height: 200 } : { width: 198, height: 146 };
}

export function relationHandles(source: Point, target: Point, parallel = false) {
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  if (!dx && !dy) return { source: "right", target: "top", direct: false } as const;
  if (Math.abs(dx) >= Math.abs(dy)) return {
    source: dx > 0 ? "right" : "left", target: dx > 0 ? "left" : "right", direct: !parallel && Math.abs(dy) < 24,
  } as const;
  return { source: dy > 0 ? "bottom" : "top", target: dy > 0 ? "top" : "bottom", direct: !parallel && Math.abs(dx) < 24 } as const;
}

function placeFree(graph: CommunicationGraph, ids: string[], size: Point, bounds: { width: number; height: number }): Map<string, Point> {
  const adjacent = new Map(ids.map(id => [id, new Set<string>()]));
  for (const edge of graph.edges) {
    const from = adjacent.get(edge.source_asset_id);
    const to = adjacent.get(edge.target_asset_id);
    if (!from || !to || from === to) continue;
    from.add(edge.target_asset_id);
    to.add(edge.source_asset_id);
  }

  const compare = (a: string, b: string) => adjacent.get(b)!.size - adjacent.get(a)!.size || a.localeCompare(b);
  const queue: string[] = [];
  const seen = new Set<string>();
  for (const id of [...ids].sort(compare)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const start = queue.push(id) - 1;
    for (let i = start; i < queue.length; i++) {
      for (const other of [...adjacent.get(queue[i])!].sort(compare)) {
        if (seen.has(other)) continue;
        seen.add(other);
        queue.push(other);
      }
    }
  }

  const minimumGap = ids.length <= 12 ? 60 : 46;
  const gapY = ids.length <= 12 ? Math.max(100, Math.min(190, bounds.height * .21)) : 58;
  const aspect = Math.min(2, Math.max(.75, bounds.width / Math.max(bounds.height, 1)));
  const byCount = Math.ceil(Math.sqrt(ids.length * aspect));
  const available = Math.max(1, Math.floor((bounds.width + minimumGap - 48) / (size.x + minimumGap)));
  const columns = Math.min(ids.length, 10, byCount, available);
  const rows = Math.ceil(ids.length / columns);
  const rowWidth = Math.ceil(ids.length / rows);
  const gapX = ids.length <= 12 && rowWidth > 1
    ? Math.max(minimumGap, Math.min(204, bounds.width * .105, (bounds.width - 56 - size.x * rowWidth) / (rowWidth - 1)))
    : minimumGap;
  const cells: Point[] = [];
  const cellWidth = size.x + gapX;
  const cellHeight = size.y + gapY;
  for (let row = 0; row < rows; row++) {
    const count = Math.floor(ids.length / rows) + Number(row >= rows - ids.length % rows);
    for (let col = 0; col < count; col++) {
      const index = row % 2 ? count - 1 - col : col;
      cells.push({ x: (columns - count) * cellWidth / 2 + index * cellWidth, y: row * cellHeight });
    }
  }

  const points = new Map(queue.map((id, index) => [id, cells[index]]));
  // Local swaps reduce distance around the seed while preserving distinct label cells.
  if (queue.length <= 20) {
    const score = (id: string) => {
      const point = points.get(id)!;
      return [...adjacent.get(id)!].reduce((sum, neighbor) => {
        const other = points.get(neighbor)!;
        return sum + Math.hypot(point.x - other.x, point.y - other.y);
      }, 0);
    };
    for (const [index, a] of queue.entries()) {
      for (const b of queue.slice(index + 1)) {
        const original = score(a) + score(b);
        const first = points.get(a)!;
        const second = points.get(b)!;
        points.set(a, second);
        points.set(b, first);
        if (score(a) + score(b) < original - 1) continue;
        points.set(a, first);
        points.set(b, second);
      }
    }
  }
  return points;
}

export function positionNetwork(graph: CommunicationGraph, mode: NetworkLayout, size: { width: number; height: number }): NetworkLayoutResult {
  const ordered = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id));
  const points = new Map<string, Point>();
  const lanes: Lane[] = [];
  const dimensions = mode === "free" ? freeNodeSize(ordered.length) : { width: deviceWidth, height: deviceHeight };
  if (!ordered.length) return { points, lanes, ...dimensions };
  if (mode === "free") return {
    points: placeFree(graph, ordered.map(node => node.id), { x: dimensions.width, y: dimensions.height }, size), lanes, ...dimensions,
  };

  if (mode !== "purdue") {
    const center = { x: Math.max(0, size.width / 2 - deviceWidth / 2), y: Math.max(0, size.height / 2 - deviceHeight / 2) };
    if (mode === "hub" || ordered.length === 1) {
      const degree = new Map<string, number>();
      for (const edge of graph.edges) {
        degree.set(edge.source_asset_id, (degree.get(edge.source_asset_id) ?? 0) + 1);
        degree.set(edge.target_asset_id, (degree.get(edge.target_asset_id) ?? 0) + 1);
      }
      ordered.sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id));
      points.set(ordered.shift()!.id, center);
    }
    // The chord and the radial separation both exceed the card diagonal.
    const spacing = Math.ceil(Math.hypot(deviceWidth, deviceHeight)) + 32;
    let offset = 0;
    for (let radius = Math.max(spacing, Math.min(size.width, size.height) * .30); offset < ordered.length; radius += spacing) {
      const capacity = Math.max(2, Math.floor(Math.PI / Math.asin(spacing / (2 * radius))));
      const count = Math.min(capacity, ordered.length - offset);
      for (let index = 0; index < count; index++) {
        const angle = index * 2 * Math.PI / count - Math.PI / 2;
        points.set(ordered[offset + index].id, { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
      }
      offset += count;
    }
    return { points, lanes, ...dimensions };
  }

  const groups = layerOrder.map(layer => ({ layer, devices: ordered.filter(node => networkLayer(node.asset_type, node.purdue_level) === layer) }))
    .filter(group => group.devices.length);
  const gutter = 52;
  const pitch = deviceWidth + gutter;
  const mostDevices = Math.max(...groups.map(group => group.devices.length));
  const columns = Math.min(mostDevices, 8, Math.max(1, Math.floor((size.width - 52) / pitch), Math.ceil(Math.sqrt(mostDevices) / 2)));
  const width = Math.max(columns * pitch + 64, Math.min(size.width - 48, 980));
  const rowGap = 68;
  const bandGap = 22;
  const baseHeight = groups.reduce((sum, group) => sum + Math.ceil(group.devices.length / columns) * (deviceHeight + rowGap) + 24, 0)
    + (groups.length - 1) * bandGap;
  let y = Math.max(10, (size.height - baseHeight) / 2);
  for (const { layer, devices } of groups) {
    const height = Math.ceil(devices.length / columns) * (deviceHeight + rowGap) + 24;
    lanes.push({ layer, x: 10, y, width, height, count: devices.length });
    for (let index = 0; index < devices.length; index++) {
      const row = Math.floor(index / columns);
      const count = Math.min(columns, devices.length - row * columns);
      const rowWidth = count * deviceWidth + (count - 1) * gutter;
      points.set(devices[index].id, { x: 10 + (width - rowWidth) / 2 + index % columns * pitch, y: y + 50 + row * (deviceHeight + rowGap) });
    }
    y += height + bandGap;
  }
  return { points, lanes, ...dimensions };
}

export function networkViewport(layout: ReturnType<typeof positionNetwork>, size: { width: number; height: number }, minZoom: number, maxZoom = 1) {
  const points = [...layout.points.values()];
  if (!points.length || !size.width || !size.height) return null;
  const left = Math.min(...points.map(point => point.x), ...layout.lanes.map(lane => lane.x));
  const right = Math.max(...points.map(point => point.x + layout.width), ...layout.lanes.map(lane => lane.x + lane.width));
  const top = Math.min(...points.map(point => point.y), ...layout.lanes.map(lane => lane.y));
  const bottom = Math.max(...points.map(point => point.y + layout.height), ...layout.lanes.map(lane => lane.y + lane.height));
  const ratio = Math.min((size.width - 42) / (right - left), (size.height - 32) / (bottom - top));
  const zoom = Math.max(minZoom, Math.min(maxZoom, ratio));
  return {
    zoom, x: (right - left) * zoom > size.width - 42 ? 18 - left * zoom : (size.width - (right + left) * zoom) / 2,
    y: ratio < minZoom ? 18 - top * zoom : (size.height - (top + bottom) * zoom) / 2,
  };
}

export function shouldFitNetwork(scope: string, size: string, fittedScope: string | undefined, fittedSize: string | undefined, manual: boolean) {
  return fittedScope !== scope || (!manual && fittedSize !== size);
}
