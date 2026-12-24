import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../services/api";
import type { EvidenceScope, Page } from "../types/api";
import { evidenceScopes } from "../utils/telemetryStatus";

const ScopePreference = createContext<{
  orgId: string;
  scope: EvidenceScope;
  remember: (scope: EvidenceScope) => void;
} | null>(null);

export function EvidenceScopeProvider({ orgId, children }: { orgId: string; children: ReactNode }) {
  const [scope, remember] = useState<EvidenceScope>("sensor");
  return <ScopePreference.Provider value={{ orgId, scope, remember }}>{children}</ScopePreference.Provider>;
}

export function resolveEvidenceScope(explicit: string | null, remembered: EvidenceScope, foreign = false) {
  if (foreign) return "sensor";
  return evidenceScopes.find(scope => scope === explicit) ?? remembered;
}

export function useEvidenceScope(organizationId?: string) {
  const preference = useContext(ScopePreference);
  const [params, setParams] = useSearchParams();
  const orgId = preference?.orgId ?? organizationId;
  const foreign = !!orgId && params.has("org") && params.get("org") !== orgId;
  const explicit = params.get("scope");
  const scope = resolveEvidenceScope(explicit, preference?.scope ?? "sensor", foreign);
  const remember = preference?.remember;

  useEffect(() => {
    if (foreign) {
      setParams({}, { replace: true });
      return;
    }
    const explicitValid = evidenceScopes.some(value => value === explicit);
    if (explicitValid) remember?.(scope);
    if (orgId && (explicitValid || scope !== "sensor") && (params.get("org") !== orgId || explicit !== scope)) {
      const next = new URLSearchParams(params);
      next.set("org", orgId);
      next.set("scope", scope);
      setParams(next, { replace: true, preventScrollReset: true });
    }
  }, [explicit, foreign, orgId, params, remember, scope, setParams]);

  function selectScope(nextScope: EvidenceScope, remove: string[] = []) {
    const next = new URLSearchParams(params);
    next.set("scope", nextScope);
    if (orgId) next.set("org", orgId);
    for (const key of remove) next.delete(key);
    remember?.(nextScope);
    setParams(next, { replace: true, preventScrollReset: true });
  }

  return { scope, selectScope };
}

export function useDemoPresence(orgId: string | undefined, resource: "assets" | "risks" | "network", enabled: boolean, siteId?: string) {
  const query = useQuery({
    queryKey: ["evidence-demo-available", orgId, resource, siteId],
    queryFn: async () => {
      const site = siteId ? "&site_id=" + encodeURIComponent(siteId) : "";
      if (resource === "network") {
        const graph = await api<{ edges: unknown[] }>("/communications/graph?scope=demo" + site);
        return graph.edges.length > 0;
      }
      const result = await api<Page<unknown>>(`/${resource}?scope=demo&limit=1${resource === "risks" ? "&status=active" : ""}${site}`);
      return result.total > 0;
    },
    enabled: !!orgId && enabled,
    staleTime: 30_000,
  });
  return enabled && query.isSuccess && query.data;
}
