import { Background, BackgroundVariant, MarkerType, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLang } from "../../i18n";
import type { CommunicationGraph } from "../../types/api";
import { IconButton } from "../foundation";
import { EmptyState, ErrorState } from "../ui";
import { NETWORK_EDGE_TYPES, PURDUE_NODE_TYPES } from "./PurdueFlowNodes";
import { protocolText } from "./NetworkPanels";
import { networkFocus, networkViewport, positionNetwork, relationHandles, relationOffsets, shouldFitNetwork, verticalHandle, type NetworkLayout, type NetworkSelection, type Point } from "./networkLayout";

export function NetworkCanvas({ graph, mode, scope, placementScope, selection, onSelect, labels, error, loading, toolbar, inspector, deviceList, listOpen, wide }: {
  graph: CommunicationGraph; mode: NetworkLayout; scope: string; placementScope: string; selection: NetworkSelection;
  onSelect: (selection: NetworkSelection) => void; labels: boolean; error: unknown;
  loading: boolean; toolbar: (controls: { fit: () => void; reset: () => void }) => ReactNode; inspector?: ReactNode;
  deviceList: ReactNode; listOpen: boolean; wide: boolean;
}) {
  const { t } = useLang();
  const stage = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const fitted = useRef<string | undefined>(undefined);
  const fittedSize = useRef<string | undefined>(undefined);
  const focused = useRef<string | undefined>(undefined);
  const manualViewport = useRef(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [stageWidth, setStageWidth] = useState(0);
  const [flow, setFlow] = useState<ReactFlowInstance | null>(null);
  const [zoom, setZoom] = useState(1);
  const [hovered, setHovered] = useState<string>();
  const [placements, setPlacements] = useState(() => new Map<string, Map<string, Point>>());
  const free = mode === "free";
  const maximumInitialZoom = free && graph.nodes.length > 1 && graph.nodes.length <= 8 ? 1.1 : 1;

  const layers = useMemo(() => ({
    L1: t("L1 · Saha kontrolü", "L1 · Field control"),
    L2: t("L2 · Denetim", "L2 · Supervisory"),
    L3: t("L3 · Tesis operasyonu", "L3 · Site operations"),
    unknown: t("Sınıflandırılmamış", "Unclassified"),
  }), [t]);

  useLayoutEffect(() => {
    if (!stage.current || !view.current) return;
    const stageElement = stage.current;
    const observer = new ResizeObserver(entries => {
      for (const { target, contentRect: { width, height } } of entries) {
        if (target === stageElement) setStageWidth(width);
        else setSize(current => current.width === width && current.height === height ? current : { width, height });
      }
    });
    observer.observe(stageElement);
    observer.observe(view.current);
    return () => observer.disconnect();
  }, []);

  const baseLayout = useMemo(() => positionNetwork(graph, mode, { width: stageWidth, height: size.height }), [graph, mode, stageWidth, size.height]);
  const manualPoints = free ? placements.get(placementScope) : undefined;
  const layout = useMemo(() => {
    if (!manualPoints?.size) return baseLayout;
    const points = new Map(baseLayout.points);
    for (const [id, position] of manualPoints) if (points.has(id)) points.set(id, position);
    return { ...baseLayout, points };
  }, [baseLayout, manualPoints]);
  const focus = useMemo(() => networkFocus(selection, graph.edges), [selection, graph.edges]);
  const nodes = useMemo<Node[]>(() => [
    ...layout.lanes.map(lane => ({
      id: `lane:${lane.layer}`, type: "purdueLane", position: { x: lane.x, y: lane.y },
      width: lane.width, height: lane.height, selectable: false, focusable: false, draggable: false, domAttributes: { "aria-hidden": true },
      data: { ...lane, title: layers[lane.layer] }, style: { pointerEvents: "none" as const }, zIndex: -2,
    })),
    ...graph.nodes.flatMap(node => {
      const position = layout.points.get(node.id);
      return position ? [{
        id: node.id, type: "industrialDevice", position, width: layout.width, height: layout.height, zIndex: 2,
        data: { node, free, compact: graph.nodes.length > 12, selected: selection?.kind === "device" && selection.id === node.id,
          dimmed: Boolean(selection && !focus.devices.has(node.id)), onSelect: (id: string) => onSelect({ kind: "device", id }) },
      }] : [];
    }),
  ], [layout, graph.nodes, layers, selection, focus, onSelect, free]);

  const pathOffsets = useMemo(() => relationOffsets(graph.edges), [graph.edges]);

  const edges = useMemo<Edge[]>(() => graph.edges.map(edge => {
    const inspectedEdge = selection?.kind === "connection" && selection.id === edge.id;
    const active = selection?.kind === "connection" ? inspectedEdge : focus.connections.has(edge.id) || hovered === edge.id;
    const color = active ? "var(--fg-accent)" : "var(--fg-edge)";
    const a = layout.points.get(edge.source_asset_id);
    const b = layout.points.get(edge.target_asset_id);
    const bend = pathOffsets.get(edge.id);
    const handles = a && b ? relationHandles(a, b, Boolean(bend)) : undefined;
    const route = edge.source_asset_id === edge.target_asset_id ? "loop" : handles?.direct ? "direct" : "curved";
    return {
      id: edge.id, type: "communication", source: edge.source_asset_id, target: edge.target_asset_id,
      sourceHandle: a && b ? verticalHandle(handles?.source, a.x, b.x) : undefined,
      targetHandle: a && b ? verticalHandle(handles?.target, b.x, a.x) : undefined,
      ariaRole: "button", ariaLabel: `${edge.source_label || edge.source_ip || "—"} → ${edge.target_label || edge.target_ip || "—"} · ${protocolText(edge)}`,
      domAttributes: {
        "aria-pressed": inspectedEdge,
        onKeyDown: event => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onSelect({ kind: "connection", id: edge.id });
        },
      },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 12, height: 12 },
      style: { stroke: color, strokeWidth: active ? 2.15 : 1.4, opacity: selection && !active ? .48 : .9 },
      data: { label: labels && (hovered === edge.id || inspectedEdge) ? protocolText(edge) : undefined,
        route, selected: inspectedEdge, bend },
      zIndex: active ? 1 : 0,
    };
  }), [focus, graph.edges, hovered, labels, layout.points, onSelect, selection, pathOffsets]);

  const fitScope = `${mode}:${scope}`;
  useEffect(() => {
    if (!flow || !stageWidth) return;
    const bySize = `${size.width}:${size.height}`;
    if (selection) {
      const key = `${fitScope}:${selection.kind}:${selection.id}:${bySize}`;
      if (focused.current === key) return;
      const points = layout.points.size <= 8 ? layout.points : new Map([...layout.points].filter(([id]) =>
        selection.kind === "device" ? id === selection.id : focus.devices.has(id)));
      const viewport = networkViewport({ ...layout, lanes: [], points }, size, .07, selection.kind === "device" ? 1.1 : 1);
      if (viewport) {
        focused.current = key;
        void flow.setViewport(viewport);
        return;
      }
    }
    const hadFocus = Boolean(focused.current);
    focused.current = undefined;
    if (!hadFocus && !shouldFitNetwork(fitScope, bySize, fitted.current, fittedSize.current, manualViewport.current)) return;
    const viewport = networkViewport(layout, size, .07, maximumInitialZoom);
    if (!viewport) return;
    fitted.current = fitScope;
    fittedSize.current = bySize;
    manualViewport.current = false;
    void flow.setViewport(viewport);
  }, [fitScope, flow, layout, size, stageWidth, maximumInitialZoom, selection, focus]);

  function fit() {
    const viewport = networkViewport(layout, size, .07);
    if (viewport && flow) {
      manualViewport.current = true;
      void flow.setViewport(viewport);
    }
  }

  function reset() {
    setPlacements(current => {
      const next = new Map(current);
      next.delete(placementScope);
      return next;
    });
    const viewport = networkViewport(baseLayout, size, .07, maximumInitialZoom);
    manualViewport.current = false;
    if (viewport) void flow?.setViewport(viewport);
  }

  return (
    <section aria-label={t("Mantıksal ağ haritası", "Logical network map")}
      className="fg-net-stage">
      {toolbar({ fit, reset })}
      <div ref={stage} className="fg-net-grid" data-list={listOpen} data-wide={wide} data-inspector={Boolean(inspector)}>
        {deviceList}
        <div className="fg-net-map">
          <div ref={view} className={`relative min-h-px flex-1 bg-fg-bg ${free && zoom < .5 ? "fg-network-overview" : ""}`}>
            {size.width > 0 && size.height > 0 && <ReactFlow nodes={nodes} edges={edges} nodeTypes={PURDUE_NODE_TYPES} edgeTypes={NETWORK_EDGE_TYPES}
              onInit={setFlow} onViewportChange={viewport => setZoom(viewport.zoom)}
              onMoveEnd={event => { if (event) manualViewport.current = true; }}
              nodesDraggable={free} nodesConnectable={false} nodesFocusable={false} minZoom={.07} maxZoom={2.4}
              onNodesChange={changes => {
                if (!free) return;
                const moved = new Map<string, Point>();
                for (const change of changes) if (change.type === "position" && change.position) moved.set(change.id, change.position);
                if (!moved.size) return;
                setPlacements(current => new Map(current).set(placementScope, new Map([...(current.get(placementScope) ?? []), ...moved])));
              }}
              onEdgeClick={(_, edge) => onSelect({ kind: "connection", id: edge.id })}
              onEdgeMouseEnter={(_, edge) => setHovered(edge.id)} onEdgeMouseLeave={() => setHovered(undefined)}
              onPaneClick={() => onSelect(null)} className="fg-network-graph !bg-fg-bg [--xy-background-color:var(--fg-bg)] [--xy-attribution-background-color:var(--fg-surface)]">
              <Background variant={BackgroundVariant.Dots} color="var(--fg-grid)" gap={22} size={1} />
            </ReactFlow>}
            {(error || loading || !graph.nodes.length) && <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
              <div className="max-w-md">{error ? <ErrorState error={error} /> : loading
                ? <p role="status" className="p-4 text-fg-secondary">{t("Harita yükleniyor…", "Loading map…")}</p>
                : <EmptyState>{t("Bu kapsamda görüntülenecek cihaz yok.", "No devices to display in this scope.")}</EmptyState>}</div>
            </div>}
          </div>
          <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-fg-border bg-fg-sidebar px-3 text-xs text-fg-secondary sm:px-5">
            <div className="flex items-center gap-1">
              <IconButton label={t("Uzaklaştır", "Zoom out")} onClick={() => { manualViewport.current = true; void flow?.zoomOut(); }}><Minus size={16} /></IconButton>
              <span className="min-w-10 text-center font-mono tabular-nums">{Math.round(zoom * 100)}%</span>
              <IconButton label={t("Yakınlaştır", "Zoom in")} onClick={() => { manualViewport.current = true; void flow?.zoomIn(); }}><Plus size={16} /></IconButton>
              <span aria-hidden="true" className="mx-1 h-5 w-px bg-fg-border" />
              <IconButton label={t("Haritayı sığdır", "Fit map")} onClick={fit}><Maximize size={15} /></IconButton>
            </div>
            <span className="font-mono">{t("Mantıksal görünüm", "Logical view")}</span>
          </div>
        </div>
        {inspector}
      </div>
    </section>
  );
}
