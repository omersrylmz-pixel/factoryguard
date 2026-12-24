import { useQuery } from "@tanstack/react-query";
import { api } from "../../services/api";
import type { AssetPage, CommunicationGraph, EvidenceScope, Page, RiskFinding, Sensor, Site, Zone } from "../../types/api";

export function useDashboardOverview(organizationId: string | undefined, scope: EvidenceScope = "sensor") {
  const sitesQuery = useQuery({
    queryKey: ["sites", organizationId],
    queryFn: () => api<Site[]>("/sites"),
    enabled: !!organizationId,
  });

  const zonesQuery = useQuery({
    queryKey: ["zones", organizationId],
    queryFn: () => api<Zone[]>("/zones"),
    enabled: !!organizationId,
  });

  const sensorsQuery = useQuery({
    queryKey: ["sensors", organizationId],
    queryFn: () => api<Sensor[]>("/sensors"),
    refetchInterval: 15_000,
    enabled: !!organizationId,
  });

  const assetsQuery = useQuery({
    queryKey: ["assets", organizationId, "dashboard", scope],
    queryFn: () => api<AssetPage>(`/assets?limit=200&scope=${scope}`),
    enabled: !!organizationId,
  });

  const risksQuery = useQuery({
    queryKey: ["risks", organizationId, "dashboard", scope],
    queryFn: () => api<Page<RiskFinding>>(`/risks?status=active&limit=200&scope=${scope}`),
    enabled: !!organizationId,
  });

  const graphQuery = useQuery({
    queryKey: ["communications-graph", organizationId, "dashboard", scope],
    queryFn: () => api<CommunicationGraph>(`/communications/graph?scope=${scope}`),
    enabled: !!organizationId,
  });

  const priorityQuery = useQuery({
    queryKey: ["risks", organizationId, "dashboard-priority", scope],
    queryFn: () => Promise.all([
      api<Page<RiskFinding>>(`/risks?status=active&severity=high&limit=3&scope=${scope}`),
      api<Page<RiskFinding>>(`/risks?status=active&severity=critical&limit=3&scope=${scope}`),
    ]),
    enabled: !!organizationId,
  });
  return { scope, priorityQuery, sitesQuery, zonesQuery, sensorsQuery, assetsQuery, risksQuery, graphQuery };
}
