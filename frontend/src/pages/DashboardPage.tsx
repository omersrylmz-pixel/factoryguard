import { useDemoPresence, useEvidenceScope } from "../hooks/useEvidenceScope";
import { OperationalEmpty } from "../components/OperationalEmpty";
import { Upload } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { DashboardNetworkPreview } from "../components/dashboard/DashboardNetworkPreview";
import { DashboardMetrics, PriorityFindings, ProtocolDistribution, RecentActivity } from "../components/dashboard/DashboardPanels";
import { DashboardSecondaryAnalysis } from "../components/dashboard/DashboardSecondaryAnalysis";
import { priorityTotal, sensorMetric } from "../components/dashboard/dashboardData";
import { previewTopology, type OverviewSelection } from "../components/dashboard/dashboardLayout";
import { useDashboardOverview } from "../components/dashboard/useDashboardOverview";
import { Button, ErrorState, Select } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { apiDownload } from "../services/api";
import type { EvidenceScope } from "../types/api";
import { evidenceScopeLabel, evidenceScopes } from "../utils/telemetryStatus";
import "./dashboard.css";

export default function DashboardPage() {
  const { activeOrg } = useAuth();
  return <DashboardOverview key={activeOrg?.id} organizationId={activeOrg?.id} />;
}

function DashboardOverview({ organizationId }: { organizationId: string | undefined }) {
  const { t } = useLang();
  const { scope, selectScope } = useEvidenceScope();
  const overview = useDashboardOverview(organizationId, scope);
  const { assetsQuery, graphQuery, risksQuery, sensorsQuery, priorityQuery } = overview;
  const empty = scope === "sensor" && assetsQuery.isSuccess && assetsQuery.data.total === 0;
  const hasDemo = useDemoPresence(organizationId, "assets", empty);
  const [drawerAssetId, setDrawerAssetId] = useState<string | null>(null);
  const [exportError, setExportError] = useState<unknown>(null);
  const [selection, setSelection] = useState<OverviewSelection>(null);
  const graph = graphQuery.isError ? undefined : graphQuery.data;
  const topology = useMemo(() => previewTopology(graph ?? { nodes: [], edges: [] }), [graph]);
  const drawableIds = useMemo(() => new Set(topology.edges.map(edge => edge.id)), [topology]);
  const active = selection?.kind === "edge" && !drawableIds.has(selection.id) ? null : selection;
  const onSelect = (next: NonNullable<OverviewSelection>) =>
    setSelection(prior => prior?.kind === next.kind && prior.id === next.id ? null : next);
  const relationshipControls = { drawableIds, selectedId: active?.kind === "edge" ? active.id : undefined,
    onSelect: (id: string) => onSelect({ kind: "edge", id }) };
  const edges = graph?.edges ?? [];
  const [high, critical] = priorityQuery.data ?? [];
  const findings = [...(risksQuery.data?.items ?? []), ...(high?.items ?? []), ...(critical?.items ?? [])];
  const graphState = { loading: graphQuery.isLoading, error: graphQuery.error };
  const metric = (value: number | null | undefined, loading: boolean, failed: boolean) =>
    failed ? "—" : loading ? "…" : value ?? "—";

  return (
    <div className="fg-overview" onKeyDown={event => {
      if (event.key === "Escape" && active && !event.defaultPrevented) setSelection(null);
    }}>
      <header className="fg-overview-header">
        <h1>{t("Genel Bakış", "Overview")}</h1>
        <div className="fg-overview-actions">
          <Select aria-label={t("Veri kapsamı", "Evidence scope")} value={scope} onChange={event => {
            selectScope(event.target.value as EvidenceScope);
            setSelection(null);
            setDrawerAssetId(null);
          }}>
            {evidenceScopes.map(value => <option key={value} value={value}>{evidenceScopeLabel(value, t)}</option>)}
          </Select>
          <Button variant="ghost" onClick={() => {
            setExportError(null);
            void apiDownload(`/reports/inventory?format=csv&include_intelligence=true&scope=${scope}`, "factoryguard-inventory.csv").catch(setExportError);
          }}>{t("Envanter CSV", "Inventory CSV")}</Button>
          <Link to="/sensors" className="inline-flex min-h-9 items-center gap-2 rounded-(--fg-radius) bg-fg-accent px-3 text-[13px] font-semibold text-fg-on-accent hover:bg-fg-accent-hover">
            <Upload size={16} aria-hidden="true" /> {t("PCAP yükle", "Upload PCAP")}
          </Link>
        </div>
      </header>
      <ErrorState error={exportError} />
      <DashboardMetrics
        scope={scope}
        devices={metric(assetsQuery.data?.counts?.total ?? assetsQuery.data?.total, assetsQuery.isLoading, assetsQuery.isError)}
        relationships={metric(graph?.edges.length, graphQuery.isLoading, graphQuery.isError)}
        findings={metric(risksQuery.data?.total, risksQuery.isLoading, risksQuery.isError)}
        priority={metric(priorityTotal(high, critical), priorityQuery.isLoading, priorityQuery.isError)}
        sensor={sensorMetric(sensorsQuery.data, sensorsQuery.isLoading, sensorsQuery.isError)}
      />
      <ErrorState error={assetsQuery.error} />
      {empty && <OperationalEmpty hasDemo={hasDemo} onDemo={() => { selectScope("demo"); setSelection(null); setDrawerAssetId(null); }} />}
      <div className="fg-overview-main">
        <DashboardNetworkPreview topology={topology} {...graphState} selection={active} onSelect={onSelect} onDetails={setDrawerAssetId} />
        <div className="fg-overview-side">
          <PriorityFindings scope={scope} findings={findings} loading={risksQuery.isLoading || priorityQuery.isLoading}
            error={risksQuery.error ?? priorityQuery.error} edges={edges} {...relationshipControls} />
          <ProtocolDistribution edges={edges} {...graphState} />
        </div>
      </div>
      <RecentActivity edges={edges} {...graphState} {...relationshipControls} />
      <DashboardSecondaryAnalysis overview={overview} drawerAssetId={drawerAssetId} setDrawerAssetId={setDrawerAssetId} />
    </div>
  );
}
