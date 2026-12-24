import { useDemoPresence, useEvidenceScope } from "../hooks/useEvidenceScope";
import { OperationalEmpty } from "../components/OperationalEmpty";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Expand, Eye, EyeOff, ListFilter, Maximize, Minimize } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useSearchParams } from "react-router";
import { Dropdown, IconButton, Modal, Toast } from "../components/foundation";
import { findingCommunication } from "../components/dashboard/dashboardData";
import { NetworkCanvas } from "../components/network/NetworkCanvas";
import { ConnectionInspection, DeviceInspection, dismissesInspector } from "../components/network/NetworkInspection";
import { NetworkDeviceList, RelationshipHistory } from "../components/network/NetworkPanels";
import { filterNetwork, type NetworkLayout, type NetworkSelection } from "../components/network/networkLayout";
import { Button, ErrorBox, Select } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api } from "../services/api";
import type { AssetDetail, BaselineApproveResult, CommunicationGraph, EvidenceScope, Page, RiskFinding, Site, Zone } from "../types/api";
import { downloadJsonFile, downloadTextFile } from "../utils/download";
import { buildFirewallRules, hasPolicyEvidence, type FirewallVendor } from "../utils/firewallPolicy";
import { evidenceScopeLabel, evidenceScopes } from "../utils/telemetryStatus";
import "./network-workspace.css";

export { buildFirewallRules };

const emptyGraph: CommunicationGraph = { nodes: [], edges: [] };
const layoutPreference = "fg.networkLayout";
function preferredLayout(): NetworkLayout {
  try {
    const saved = localStorage.getItem(layoutPreference);
    if (saved === "purdue" || saved === "hub" || saved === "ring") return saved;
  } catch {
    // The map still works when storage is blocked.
  }
  return "free";
}

const firewallFormats = { fortigate: "conf", paloalto: "txt", cisco: "cfg", nftables: "nft" } as const;
const wideQuery = "(min-width: 75rem)";
function watchWide(notify: () => void) {
  const media = window.matchMedia(wideQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

async function relationshipFindings(edge: CommunicationGraph["edges"][number], scope: EvidenceScope) {
  const ids = [...new Set([edge.source_asset_id, edge.target_asset_id].filter(Boolean))];
  const groups = await Promise.all(ids.map(async id => {
    const url = `/risks?asset_id=${encodeURIComponent(id)}&site_id=${encodeURIComponent(edge.site_id)}&limit=200&scope=${scope}`;
    const first = await api<Page<RiskFinding>>(url);
    const rest = await Promise.all(Array.from({ length: Math.ceil(first.total / 200) - 1 }, (_, index) =>
      api<Page<RiskFinding>>(`${url}&offset=${(index + 1) * 200}`)));
    return [first, ...rest].flatMap(page => page.items);
  }));
  return [...new Map(groups.flat().map(finding => [finding.id, finding])).values()];
}

export default function NetworkPage() {
  const { activeOrg, canEditAssets } = useAuth();
  return <NetworkWorkspace key={activeOrg?.id} activeOrg={activeOrg} canEditAssets={canEditAssets} />;
}

function NetworkWorkspace({ activeOrg, canEditAssets }: Pick<ReturnType<typeof useAuth>, "activeOrg" | "canEditAssets">) {
  const { t } = useLang();
  const client = useQueryClient();
  const [parameters] = useSearchParams();
  const { scope, selectScope } = useEvidenceScope();
  const navigationKey = useLocation().key;
  const urlProtocol = parameters.get("protocol") ?? "";
  const linkedRelationship = parameters.get("relationship");
  const handledRelationship = useRef<string | null>(null);
  const [siteId, setSiteId] = useState("");
  const [protocol, setProtocol] = useState(urlProtocol);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<NetworkLayout>(preferredLayout);
  const [labels, setLabels] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [selection, setSelection] = useState<NetworkSelection>(null);
  const [notice, setNotice] = useState<string>();
  const wide = useSyncExternalStore(watchWide, () => window.matchMedia(wideQuery).matches, () => true);
  const [listPreference, setListPreference] = useState<boolean>();
  const listOpen = listPreference ?? wide;
  const [historyOpen, setHistoryOpen] = useState(true);
  const [firewallOpen, setFirewallOpen] = useState(false);
  const [vendor, setVendor] = useState<FirewallVendor>("fortigate");
  const [copied, setCopied] = useState(false);
  const clearInspection = useCallback(() => setSelection(null), []);
  const select = useCallback((value: NetworkSelection) => {
    setSelection(value);
    if (value?.kind === "connection") setHistoryOpen(true);
  }, []);

  useEffect(() => { setProtocol(urlProtocol); clearInspection(); }, [urlProtocol, scope, clearInspection]);
  useEffect(() => {
    function exit(event: KeyboardEvent) {
      if (!dismissesInspector(event, Boolean(document.querySelector("dialog[open]")))) return;
      if (selection) clearInspection();
      else if (fullscreen) setFullscreen(false);
    }
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [fullscreen, selection, clearInspection]);

  const sites = useQuery({ queryKey: ["sites", activeOrg?.id], queryFn: () => api<Site[]>("/sites"), enabled: !!activeOrg });
  const zones = useQuery({ queryKey: ["zones", activeOrg?.id], queryFn: () => api<Zone[]>("/zones"), enabled: !!activeOrg });
  const graphQuery = useQuery({
    queryKey: ["communications-graph", activeOrg?.id, siteId, scope],
    queryFn: () => api<CommunicationGraph>(`/communications/graph?scope=${scope}${siteId ? `&site_id=${encodeURIComponent(siteId)}` : ""}`),
    enabled: !!activeOrg,
  });
  const operationalEmpty = scope === "sensor" && graphQuery.isSuccess && graphQuery.data.edges.length === 0;
  const hasDemo = useDemoPresence(activeOrg?.id, "network", operationalEmpty, siteId);
  const full = graphQuery.isError ? emptyGraph : graphQuery.data ?? emptyGraph;
  const protocols = useMemo(() => Array.from(new Set(full.edges.map(edge => edge.protocol).filter(Boolean))).sort(), [full]);
  const { nodes, edges, drawableEdges } = useMemo(() => filterNetwork(full, protocol, search), [full, protocol, search]);
  useEffect(() => {
    if (!linkedRelationship || handledRelationship.current === navigationKey || !graphQuery.isSuccess) return;
    const edge = edges.find(item => item.id === linkedRelationship);
    if (!edge) return;
    handledRelationship.current = navigationKey;
    select({ kind: "connection", id: edge.id });
  }, [edges, graphQuery.isSuccess, linkedRelationship, navigationKey, select]);
  const graph = useMemo(() => ({ nodes, edges: drawableEdges }), [nodes, drawableEdges]);
  const approvedCount = edges.filter(edge => edge.is_baseline_approved).length;
  const crossZoneCount = edges.filter(edge => edge.cross_zone).length;
  const selectedNode = selection?.kind === "device" ? nodes.find(node => node.id === selection.id) : undefined;
  const selectedEdge = selection?.kind === "connection" ? edges.find(edge => edge.id === selection.id) : undefined;
  const currentSelection = selectedNode || selectedEdge ? selection : null;
  const related = selectedNode ? edges.filter(edge => edge.source_asset_id === selectedNode.id || edge.target_asset_id === selectedNode.id) : [];

  const details = useQuery({
    queryKey: ["asset", activeOrg?.id, selectedNode?.id],
    queryFn: () => api<AssetDetail>(`/assets/${encodeURIComponent(selectedNode!.id)}`),
    enabled: !!activeOrg && !!selectedNode,
  });
  const connectionRisks = useQuery({
    queryKey: ["risks", activeOrg?.id, "relationship", scope, selectedEdge?.id],
    queryFn: () => relationshipFindings(selectedEdge!, scope),
    enabled: !!activeOrg && !!selectedEdge,
  });
  const matchedFindings = connectionRisks.data?.filter(finding => (scope === "all" || finding.observation_scope === scope)
    && findingCommunication(finding, full.edges)?.id === selectedEdge?.id);

  const approval = useMutation({
    mutationFn: (id?: string) => api<BaselineApproveResult>(id
      ? `/communications/${encodeURIComponent(id)}/approve-baseline?scope=${scope}`
      : `/communications/approve-all-baseline?scope=${scope}${siteId ? `&site_id=${encodeURIComponent(siteId)}` : ""}`, { method: "POST" }),
    onSuccess: async (_, id) => {
      setNotice(id ? t("İlişki baseline olarak onaylandı.", "Relationship approved as baseline.")
        : t("Kapsamdaki ilişkiler baseline olarak onaylandı.", "Relationships in scope approved as baseline."));
      await Promise.all([
        client.invalidateQueries({ queryKey: ["communications-graph", activeOrg?.id] }),
        client.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
        client.invalidateQueries({ queryKey: ["asset", activeOrg?.id] }),
        client.invalidateQueries({ queryKey: ["report-summary", activeOrg?.id] }),
      ]);
    },
  });
  const policyGraph = useQuery({
    queryKey: ["communications-graph", activeOrg?.id, siteId, "sensor"],
    queryFn: () => api<CommunicationGraph>(`/communications/graph?scope=sensor${siteId ? `&site_id=${encodeURIComponent(siteId)}` : ""}`),
    enabled: !!activeOrg && firewallOpen && (scope === "all" || scope === "sensor"),
  });
  const visibleIds = new Set(edges.map(edge => edge.id));
  const previewEdges = (scope === "all" || scope === "sensor") && !policyGraph.isError
    ? (policyGraph.data?.edges ?? []).filter(edge => visibleIds.has(edge.id)) : [];
  const policyCount = previewEdges.filter(hasPolicyEvidence).length;
  const policy = firewallOpen ? buildFirewallRules(previewEdges, vendor) : "";
  const filterCount = Number(Boolean(siteId)) + Number(Boolean(protocol)) + Number(scope !== "sensor");
  const filterLabel = t("Filtreler", "Filters");
  const firewallTitle = t("Conduit güvenlik duvarı kuralları", "Conduit firewall rules");

  function exportTopology() {
    downloadJsonFile("factoryguard-topology-snapshot.json", {
      exported_at: new Date().toISOString(), organization: activeOrg?.name ?? null, layout_mode: mode,
      blast_radius_node_id: selection?.kind === "device" ? selection.id : null,
      summary: { nodes: nodes.length, edges: edges.length, approved_baseline: approvedCount, cross_zone: crossZoneCount },
      nodes, edges,
    });
  }

  const inspector = currentSelection ? <>
    <DeviceInspection node={selectedNode} details={details.data} scope={scope}
      zone={zones.data?.find(zone => zone.id === selectedNode?.zone_id)?.name} relationships={related}
      error={details.error} loading={details.isLoading} onClose={clearInspection}
      onConnection={id => select({ kind: "connection", id })} />
    <ConnectionInspection edge={selectedEdge} onClose={clearInspection} canApprove={canEditAssets}
      approving={approval.isPending} onApprove={id => approval.mutate(id)}
      findings={matchedFindings} findingsError={connectionRisks.error} findingsLoading={connectionRisks.isLoading}
      error={approval.variables === selectedEdge?.id ? approval.error : undefined} />
  </> : undefined;

  return <div className="fg-net-workspace" data-fullscreen={fullscreen}>
    <NetworkCanvas graph={graph} mode={mode} scope={`${activeOrg?.id}:${siteId}:${scope}:${protocol}:${search}`}
      placementScope={`${activeOrg?.id}:${siteId}`} selection={currentSelection} inspector={inspector}
      deviceList={<NetworkDeviceList nodes={nodes} search={search} expanded={listOpen} onToggle={() => setListPreference(!listOpen)}
        onSearch={value => { setSearch(value); clearInspection(); }}
        onSelect={select} selectedId={selectedNode?.id} unavailable={!graphQuery.isSuccess} />}
      listOpen={listOpen} wide={wide}
      onSelect={select} labels={labels} error={graphQuery.error} loading={graphQuery.isLoading}
      toolbar={({ fit, reset }) => <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-b border-fg-border px-3 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5">
          <h1 className="text-(length:--fg-text-page) leading-tight font-semibold tracking-tight">{t("Ağ haritası", "Network map")}</h1>
          <p className="font-mono text-xs text-fg-secondary">
            {evidenceScopeLabel(scope, t)} · {graphQuery.isSuccess ? t(`${nodes.length} cihaz / ${edges.length} ilişki`, `${nodes.length} devices / ${edges.length} relationships`) : "—"}
          </p>
          {operationalEmpty && <OperationalEmpty hasDemo={hasDemo} onDemo={() => selectScope("demo", ["relationship"])} />}
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          <div className="w-39 shrink-0">
            <Select aria-label={t("Yerleşim", "Layout")} value={mode} onChange={event => {
                const next = event.currentTarget.value as NetworkLayout;
                setMode(next);
                try { localStorage.setItem(layoutPreference, next); } catch { /* Preference remains in this window. */ }
              }}>
              <option value="free">{t("Serbest görünüm", "Free view")}</option>
              <option value="purdue">{t("Purdue katmanları", "Purdue layers")}</option>
              <option value="hub">{t("Merkez düğüm", "Center hub")}</option>
              <option value="ring">{t("Halka", "Ring")}</option>
            </Select>
          </div>
          <Dropdown label={`${filterLabel}${filterCount ? ` (${filterCount})` : ""}`} panelClassName="right-0 mt-2"
            trigger={<span className={`flex items-center gap-1.5 text-[13px] ${filterCount ? "text-fg-accent" : ""}`}>
              <ListFilter size={16} aria-hidden="true" /> {filterLabel}{filterCount > 0 && <span>{filterCount}</span>}
            </span>}>
            {close => <div className="grid w-60 gap-3 p-3">
              <Select label={t("Tesis", "Site")} value={siteId} onChange={event => { setSiteId(event.currentTarget.value); clearInspection(); }}>
                <option value="">{t("Tüm tesisler", "All sites")}</option>
                {sites.data?.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
              </Select>
              <Select label={t("Protokol", "Protocol")} value={protocol} onChange={event => { setProtocol(event.currentTarget.value); clearInspection(); }}>
                <option value="">{t("Tüm protokoller", "All protocols")}</option>
                {protocol && !protocols.includes(protocol) && <option value={protocol}>{protocol.toUpperCase()}</option>}
                {protocols.map(item => <option key={item} value={item}>{item.toUpperCase()}</option>)}
              </Select>
              <ErrorBox error={sites.error} />
              <Select label={t("Veri kapsamı", "Evidence scope")} value={scope} onChange={event => selectScope(event.currentTarget.value as EvidenceScope, ["relationship"])}>
                {evidenceScopes.map(value => <option key={value} value={value}>{evidenceScopeLabel(value, t)}</option>)}
              </Select>
              <div className="flex justify-between gap-1">
                <Button size="sm" variant="ghost" onClick={() => { setProtocol(""); setSiteId(""); clearInspection(); }}>{t("Temizle", "Clear")}</Button>
                <Button size="sm" onClick={close}>{t("Tamam", "Done")}</Button>
              </div>
            </div>}
          </Dropdown>
          <div className="flex shrink-0 items-center">
            <IconButton label={t("Protokol etiketleri", "Protocol labels")} aria-pressed={labels} onClick={() => setLabels(value => !value)}
              className={labels ? "bg-fg-accent-soft text-fg-accent" : ""}>{labels ? <Eye size={16} /> : <EyeOff size={16} />}</IconButton>
            <IconButton label={t("Görünüme sığdır", "Fit to view")} onClick={fit}><Maximize size={16} /></IconButton>
            <IconButton label={fullscreen ? t("Tam ekrandan çık", "Exit fullscreen") : t("Tam ekran", "Fullscreen")}
              onClick={() => setFullscreen(value => !value)}>{fullscreen ? <Minimize size={16} /> : <Expand size={16} />}</IconButton>
          </div>
          <Dropdown label={t("İşlemler", "Actions")}
            trigger={<span className="text-[13px]">{t("İşlemler", "Actions")}</span>}>
            {close => <div className="grid w-64 justify-stretch gap-1 p-2">
              <p className="px-2 py-1 text-xs text-fg-secondary">{t(`${approvedCount} baseline onaylı · ${crossZoneCount} bölgeler arası`, `${approvedCount} baseline approved · ${crossZoneCount} cross-zone`)}</p>
              <Button variant="ghost" onClick={() => { close(); reset(); }}>{t("Yerleşimi sıfırla", "Reset layout")}</Button>
              <Button variant="ghost" onClick={() => { close(); void graphQuery.refetch(); }}>{t("Yenile", "Refresh")}</Button>
              <Button variant="ghost" onClick={() => { close(); setHistoryOpen(true); }}>{t("İletişim geçmişi", "Communication history")}</Button>
              <Button variant="ghost" disabled={!nodes.length && !edges.length} onClick={() => { close(); exportTopology(); }}>{t("Topoloji JSON indir", "Export topology JSON")}</Button>
              <Button variant="ghost" onClick={() => { close(); setFirewallOpen(true); setCopied(false); }}>{firewallTitle}</Button>
              {canEditAssets && <Button variant="ghost" disabled={!edges.length || approval.isPending}
                onClick={() => { close(); approval.mutate(undefined); }}>{siteId
                  ? t("Tesis baseline’ını onayla", "Approve site baseline") : t("Kuruluş baseline’ını onayla", "Approve organization baseline")}</Button>}
            </div>}
          </Dropdown>
        </div>
      </header>} />
    <RelationshipHistory edges={edges} selectedId={selectedEdge?.id} open={historyOpen} onToggle={() => setHistoryOpen(value => !value)}
      onSelect={select} unavailable={!graphQuery.isSuccess} />
    {!selectedEdge && <ErrorBox error={approval.error} />}
    {notice && <Toast><button className="cursor-pointer text-left" type="button" onClick={() => setNotice(undefined)}>{notice} ×</button></Toast>}

    <Modal open={firewallOpen} onClose={() => setFirewallOpen(false)} label={firewallTitle} className="max-w-3xl">
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">{firewallTitle}</h2><Button variant="ghost" onClick={() => setFirewallOpen(false)}>{t("Kapat", "Close")}</Button></div>
        <Select label={t("Biçim", "Format")} value={vendor} onChange={event => { setVendor(event.currentTarget.value as FirewallVendor); setCopied(false); }}>
          <option value="fortigate">FortiGate / FortiOS</option><option value="paloalto">Palo Alto PAN-OS</option><option value="cisco">Cisco Industrial ACL</option><option value="nftables">Linux nftables</option>
        </Select>
        <p className="text-xs text-fg-secondary">{t("Önizleme için kalıcı onay, sensör kaynağı ve doğrulanabilir TCP uç bilgisi gerekir.", "Preview requires explicit approval, sensor provenance and recorded TCP endpoint evidence.")}</p>
        <ErrorBox error={policyGraph.error} />
        <pre className="max-h-[45dvh] overflow-auto rounded bg-fg-bg p-3 font-mono text-xs">{policyGraph.isLoading ? "…" : policy}</pre>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!policyCount} onClick={() => { void navigator.clipboard.writeText(policy).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? t("Kopyalandı", "Copied") : t("Kopyala", "Copy")}</Button>
          <Button variant="secondary" disabled={!policyCount} onClick={() => downloadTextFile(`factoryguard-conduit-${vendor}.${firewallFormats[vendor]}`, policy)}>{t("İndir", "Download")}</Button>
        </div>
      </div>
    </Modal>
  </div>;
}
