import { deviceTypeLabel } from "../assetTaxonomy";
import { posturePresentation, sensorCountNotes, sensorCounts, sensorSummary } from "../../utils/telemetryStatus";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { MultiSiteFleetCard } from "./MultiSiteFleetCard";
import { OnboardingWizard } from "./OnboardingWizard";
import { SpanTelemetryOscilloscope } from "./SpanTelemetryOscilloscope";
import { DeviceHardwareChassisCard, DeviceHardwareThumb, recordedDestinationPorts } from "../../components/deviceVisuals";
import type { useDashboardOverview } from "./useDashboardOverview";
import {
  Badge,
  Button,
  Card,
  CriticalityBadge,
  Empty,
  ErrorBox,
  ProtocolBadge,
  SlideOverDrawer,
  formatAuditAction,
  formatAuditTarget,
  formatDate,
} from "../../components/ui";
import { useAuth } from "../../hooks/useAuth";
import { useLang } from "../../i18n";
import { api } from "../../services/api";
import type {
  Asset,
  AssetBulkVerifyResult,
  AssetDetail,
  AuditLog,
  BaselineApproveResult,
  Page,
  RiskBulkStatusResult,
  RiskPosture,
  SensorUploadAnalyzeResult,
} from "../../types/api";

const CHART_PALETTE = ["var(--fg-accent)", "var(--fg-edge)", "var(--fg-muted)", "var(--fg-success)", "var(--fg-info)", "var(--fg-warning)"];

type PurdueBucketKey = "L1" | "L2" | "L3" | "UNVERIFIED";

export function DashboardSecondaryAnalysis({ overview, drawerAssetId, setDrawerAssetId }: {
  overview: ReturnType<typeof useDashboardOverview>;
  drawerAssetId: string | null;
  setDrawerAssetId: (id: string | null) => void;
}) {
  const { activeOrg, canAdmin, canEditAssets } = useAuth();
  const { t, theme } = useLang();
  const isDark = theme === "dark";
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Grafik seçimi ve işlem durumları
  const [projectionKey, setProjectionKey] = useState<string | null>(null);
  const [activePurdueTier, setActivePurdueTier] = useState<PurdueBucketKey | null>(null);
  const [activeVendorFilter, setActiveVendorFilter] = useState<string | null>(null);
  const [selectedDonutProto, setSelectedDonutProto] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const { scope, sitesQuery, zonesQuery, sensorsQuery, assetsQuery, risksQuery, graphQuery } = overview;

  const drawerAssetQuery = useQuery({
    queryKey: ["asset", activeOrg?.id, drawerAssetId],
    queryFn: () => api<AssetDetail>(`/assets/${drawerAssetId}`),
    enabled: !!activeOrg && !!drawerAssetId,
  });

  const postureQuery = useQuery({
    queryKey: ["risks", activeOrg?.id, "posture"],
    queryFn: () => api<RiskPosture>("/risks/posture"),
    refetchInterval: 15_000,
    enabled: !!activeOrg,
  });

  const auditQuery = useQuery({
    queryKey: ["audit-logs", activeOrg?.id, 8],
    queryFn: () => api<Page<AuditLog>>("/audit-logs?limit=8"),
    enabled: !!activeOrg && canAdmin,
  });

  async function refreshAllDashboardData() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["assets", activeOrg?.id] }),
      qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
      qc.invalidateQueries({ queryKey: ["communications-graph", activeOrg?.id] }),
      qc.invalidateQueries({ queryKey: ["sensors", activeOrg?.id] }),
      qc.invalidateQueries({ queryKey: ["audit-logs", activeOrg?.id] }),
      qc.invalidateQueries({ queryKey: ["report-summary", activeOrg?.id] }),
      qc.invalidateQueries({ queryKey: ["fleet-overview", activeOrg?.id] }),
    ]);
  }

  // 1. Aksiyon Mutasyonu: Cihazları Doğrula (Tekil, Katman veya Tümü)
  const bulkVerifyMut = useMutation({
    mutationFn: (assetIds?: string[]) =>
      api<AssetBulkVerifyResult>("/assets/bulk-verify", {
        method: "POST",
        body: assetIds && assetIds.length > 0 ? { asset_ids: assetIds } : {},
      }),
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `✓ ${res.verified_count} cihaz envanterde doğrulandı ve ilgili NEW_ASSET risk bulguları otomatik kapatıldı.`,
          `✓ ${res.verified_count} devices verified in inventory and related NEW_ASSET findings resolved.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  // 2. Aksiyon Mutasyonu: Tüm Akışları veya Tek Bir Akışı Baseline Onayla
  const approveAllBaselineMut = useMutation({
    mutationFn: () =>
      api<BaselineApproveResult>(`/communications/approve-all-baseline?scope=${scope}`, { method: "POST" }),
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `${res.approved_flows} akış için baseline onayı kaydedildi. İlişkili ${res.risks_accepted} bulgu kabul edildi.`,
          `Baseline approval recorded for ${res.approved_flows} flows. ${res.risks_accepted} linked findings were accepted.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  const approveSingleFlowMut = useMutation({
    mutationFn: (commId: string) =>
      api<BaselineApproveResult>(`/communications/${commId}/approve-baseline`, { method: "POST" }),
    onSuccess: async () => {
      setActionBanner(
        t(
          "✓ Seçili iletişim akışı onaylı fabrika baseline listesine eklendi.",
          "✓ Selected communication flow added to the approved plant baseline.",
        ),
      );
      await refreshAllDashboardData();
    },
  });

  // 3. Aksiyon Mutasyonu: Seçili Protokolün Tüm Akışlarını Baseline Onayla
  const approveProtoFlowsMut = useMutation({
    mutationFn: async (proto: string) => {
      const targetFlows = (graphQuery.data?.edges ?? []).filter(
        (e) =>
          !e.is_baseline_approved &&
          e.protocol.replace(/\?+$/, "").toUpperCase() === proto.toUpperCase(),
      );
      for (const f of targetFlows) {
        await api<BaselineApproveResult>(`/communications/${f.id}/approve-baseline`, {
          method: "POST",
        });
      }
      return { proto, count: targetFlows.length };
    },
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `✓ ${res.proto} protokolüne ait ${res.count} iletişim akışı baseline olarak onaylandı.`,
          `✓ Approved ${res.count} communication flows for protocol ${res.proto}.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  // 4. Aksiyon Mutasyonu: Belirli bir kurala ait bulguları incelemeye al
  const acknowledgeRuleMut = useMutation({
    mutationFn: (args: { ruleKey: string; note: string }) => {
      const ids = (risksQuery.data?.items ?? [])
        .filter((r) => r.rule_key === args.ruleKey)
        .map((r) => r.id);
      return api<RiskBulkStatusResult>("/risks/bulk-status", {
        method: "POST",
        body: {
          finding_ids: ids,
          status: "investigating",
          resolution_note: args.note,
        },
      });
    },
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `✓ ${res.updated_count} risk bulgusu incelemeye alındı.`,
          `✓ ${res.updated_count} findings marked as investigating.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  // 5. Aksiyon Mutasyonu: Demo yakalama analizi
  const runSampleAnalysisMut = useMutation({
    mutationFn: (sensorId: string) =>
      api<SensorUploadAnalyzeResult>(`/sensors/${sensorId}/analyze-upload`, {
        method: "POST",
        body: { sample: "multi-ot-pcap" },
      }),
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `⚡ Demo dosyası analizi tamamlandı: ${res.devices_discovered} cihaz ve +${res.communications_created}/${res.communications_updated} akış işlendi.`,
          `⚡ Demo capture analysis completed: ${res.devices_discovered} devices and +${res.communications_created}/${res.communications_updated} flows processed.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  const assets = assetsQuery.data?.items ?? [];
  const counts = assetsQuery.isError ? undefined : assetsQuery.data?.counts;
  const totalAssets = counts?.total ?? 0;
  const risks = risksQuery.data?.items ?? [];
  const totalOpenRisks = risksQuery.data?.total ?? risks.length;
  const edges = graphQuery.data?.edges ?? [];
  const sensors = sensorsQuery.data ?? [];
  const sites = sitesQuery.data ?? [];
  const zones = zonesQuery.data ?? [];

  const verifiedCount = counts?.verified ?? 0;
  const unverifiedAssets = assets.filter((a) => !a.is_verified);
  const unverifiedCount = counts?.unverified ?? 0;
  const approvedFlowsCount = edges.filter((e) => e.is_baseline_approved).length;
  const unapprovedFlowsCount = edges.length - approvedFlowsCount;

  // Purdue / Cihaz Sınıfı kırılımları
  const plcAssets = assets.filter(a => a.asset_type === "plc");
  const hmiScadaAssets = assets.filter((a) =>
    ["hmi", "scada_server", "industrial_pc", "engineering_workstation"].includes(a.asset_type),
  );
  const infraAssets = assets.filter((a) =>
    ["server", "network_device", "computer"].includes(a.asset_type),
  );

  // Üretici dağılımı (gerçek veritabanı verisinden)
  const unverifiedVendorLabel = t(
    "Üretici Doğrulanmadı (Pasif Gözlem)",
    "Unverified Vendor (Passive Observation)",
  );
  const vendorCounts = new Map<string, { count: number; unverified: boolean; assets: Asset[] }>();
  for (const a of assets) {
    const isUnv = !a.vendor || a.vendor_status_label === "Üretici bilgisi doğrulanmadı";
    const label = isUnv ? unverifiedVendorLabel : a.vendor!;
    const prev = vendorCounts.get(label);
    vendorCounts.set(label, {
      count: (prev?.count ?? 0) + 1,
      unverified: isUnv,
      assets: [...(prev?.assets ?? []), a],
    });
  }
  const vendorRanking = Array.from(vendorCounts.entries()).sort((a, b) => b[1].count - a[1].count);
  const maxVendorCount = Math.max(1, vendorRanking[0]?.[1].count ?? 1);

  // Gözlemlenen protokol dağılımı
  const protoStats = new Map<
    string,
    { flows: number; conns: number; approved: number; confidence: "observed" | "none" | "port_hint" }
  >();
  for (const e of edges) {
    const raw = (e.protocol || "unknown").toUpperCase();
    const confidence = raw.endsWith("?") ? "port_hint" : e.protocol_confidence ?? "none";
    const clean = raw.replace(/\?+$/, "");
    const cur = protoStats.get(clean) ?? { flows: 0, conns: 0, approved: 0, confidence };
    cur.flows += 1;
    cur.conns += e.connection_count;
    if (e.is_baseline_approved) cur.approved += 1;
    if (cur.confidence !== confidence) cur.confidence = "none";
    protoStats.set(clean, cur);
  }
  const protoList = Array.from(protoStats.entries()).sort((a, b) => b[1].flows - a[1].flows);
  const totalProtoFlows = Math.max(
    1,
    protoList.reduce((acc, [, v]) => acc + v.flows, 0),
  );

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  const posture = postureQuery.isError ? undefined : postureQuery.data;
  const presentation = posturePresentation(posture, postureQuery.isError, t);
  const projection = presentation.score != null && projectionKey ? posture?.projections[projectionKey] : undefined;
  const displayedScore = projection?.health_score ?? presentation.score;
  const sensorAvailability = sensorSummary(sensorsQuery.data, sensorsQuery.isError, t).availability;
  const sensorNotes = sensorsQuery.isError ? "" : sensorCountNotes(sensorCounts(sensors), t);

  const verifiedRatioPct = totalAssets > 0 ? Math.round(verifiedCount / totalAssets * 100) : null;
  const baselineRatioPct = graphQuery.isSuccess && edges.length
    ? Math.round(approvedFlowsCount / edges.length * 100) : null;
  const affected = posture?.affected_assets;
  const postureAssetCount = posture?.scope_asset_count ?? totalAssets;
  const remoteAffectedAssets = affected?.remote ?? 0;
  const cveAffectedAssets = affected?.cve ?? 0;
  const canReviewCve = !risksQuery.isError && risks.some(finding => finding.rule_key === "KNOWN_VULNERABILITY");
  const canReviewRemote = !risksQuery.isError && risks.some(finding => finding.rule_key === "UNAPPROVED_REMOTE_PATH");
  const remoteAccessCleanPct = affected && postureAssetCount ? Math.round((postureAssetCount - remoteAffectedAssets) / postureAssetCount * 100) : null;
  const cveHygienePct = affected && postureAssetCount ? Math.round((postureAssetCount - cveAffectedAssets) / postureAssetCount * 100) : null;
  const targetBaselineThreshold = 85;

  const gaugeArcLength = Math.PI * 64;
  const gaugeFillOffset = gaugeArcLength * (1 - (displayedScore ?? 0) / 100);
  const gaugeStrokeColor = projection ? "var(--fg-accent)"
    : { slate: "#94A3B8", emerald: "#10B981", amber: "#F59E0B", red: "#F43F5E" }[presentation.tone];

  // Purdue / Üretici Seçili Cihaz Tezgahı (Workbench)
  const workbenchAssets: Asset[] = activeVendorFilter
    ? vendorCounts.get(activeVendorFilter)?.assets ?? []
    : activePurdueTier === "L1"
      ? plcAssets
      : activePurdueTier === "L2"
        ? hmiScadaAssets
        : activePurdueTier === "L3"
          ? infraAssets
          : activePurdueTier === "UNVERIFIED"
            ? unverifiedAssets
            : [];

  const activeDonutProto = selectedDonutProto ?? protoList[0]?.[0] ?? null;
  const activeDonutStat = activeDonutProto ? protoStats.get(activeDonutProto) : null;

  return (
    <div className="space-y-5">
      <details className="rounded-(--fg-radius-panel) border border-fg-border bg-fg-surface">
        <summary className="cursor-pointer px-4 py-3 font-semibold">{t("Ayrıntılı analiz ve işlemler", "Secondary analysis and actions")}</summary>
        <div className="space-y-5 px-4 pb-4">
      {actionBanner && (
        <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300">
          <span>{actionBanner}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="cursor-pointer font-mono text-xs text-emerald-300 hover:underline"
          >
            {t("Kapat", "Dismiss")}
          </button>
        </div>
      )}

      {(sitesQuery.error || zonesQuery.error) && <ErrorBox error={sitesQuery.error ?? zonesQuery.error} />}

      <details className="rounded-(--fg-radius-panel) border border-fg-border bg-fg-surface px-4">
        <summary className="cursor-pointer py-3 text-sm font-semibold">{t("Devreye alma", "Commissioning")}</summary>
        <div className="pb-4">
      <OnboardingWizard
        sitesCount={sites.length}
        sensorsCount={sensors.length}
        totalAssets={totalAssets}
        verifiedCount={verifiedCount}
        totalFlows={edges.length}
        approvedFlowsCount={approvedFlowsCount}
        canEditAssets={canEditAssets}
        isBusy={
          runSampleAnalysisMut.isPending ||
          bulkVerifyMut.isPending ||
          approveAllBaselineMut.isPending
        }
        onOpenSettings={() => navigate("/settings")}
        onStep1Capture={() => {
          if (sensors[0]) {
            runSampleAnalysisMut.mutate(sensors[0].id);
          } else {
            navigate("/sensors");
          }
        }}
        onStep2Verify={() => {
          if (unverifiedCount > 0 && canEditAssets) {
            bulkVerifyMut.mutate(undefined);
          } else {
            navigate("/assets");
          }
        }}
        onStep3Baseline={() => {
          if (unapprovedFlowsCount > 0 && canEditAssets) {
            approveAllBaselineMut.mutate();
          } else {
            navigate("/network");
          }
        }}
      />

        </div>
      </details>


      {/* 2. Satır: Veri Güdümlü SPAN Osiloskopu & İnteraktif Radyal Güvenlik Kadranı */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <SpanTelemetryOscilloscope
          edges={edges}
          protoStats={protoStats}
          sensorAvailability={sensorAvailability}
          sensorNotes={sensorNotes}
          canEditAssets={canEditAssets}
          hasPrimarySensor={Boolean(sensors[0])}
          isScanningDpi={runSampleAnalysisMut.isPending}
          isApprovingBaseline={approveProtoFlowsMut.isPending || approveAllBaselineMut.isPending}
          onScanDpi={() => {
            if (sensors[0]) runSampleAnalysisMut.mutate(sensors[0].id);
          }}
          onApproveProtocolBaseline={(proto) => {
            if (proto === "ALL") {
              approveAllBaselineMut.mutate();
            } else {
              approveProtoFlowsMut.mutate(proto);
            }
          }}
          onOpenTopology={(proto) =>
            navigate(
              proto === "ALL"
                ? "/network"
                : `/network?protocol=${encodeURIComponent(proto.toLowerCase())}`,
            )
          }
          onOpenFlowHistory={() => navigate("/sensors")}
        />

        {/* Sağ 5 Sütun: İNTERAKTİF Radyal Güvenlik Duruş Kadranı, Tek Tıkla İyileştirme & What-If Simülatörü */}
        <Card
          className="lg:col-span-5"
          title={t(
            "Operasyonel OT güvenlik duruşu ve simülasyon",
            "Operational OT security posture and simulation",
          )}
          subtitle={t(
            "Eksene odaklanarak varsayımsal puanı görüntüleyin.",
            "Focus a metric to preview a hypothetical posture score.",
          )}
          actions={
            <Badge tone={projection ? "teal" : presentation.tone} dot>
              {projection ? t("Simülasyon", "Simulation") : presentation.label}
            </Badge>
          }
        >
          <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
            {/* Sol: Yarım Daire Radyal Kadran (What-If Simülasyon Destekli) */}
            <div className="flex flex-col items-center justify-center sm:col-span-5">
              <svg viewBox="0 0 160 110" className="h-32 w-44 select-none">
                <path
                  d="M 16 90 A 64 64 0 0 1 144 90"
                  fill="none"
                  stroke={isDark ? "#18181B" : "#E2E8F0"}
                  strokeWidth="14"
                  strokeLinecap="round"
                />
                <path
                  d="M 16 90 A 64 64 0 0 1 144 90"
                  fill="none"
                  stroke={displayedScore == null ? "none" : gaugeStrokeColor}
                  strokeWidth="14"
                  strokeLinecap="round"
                  strokeDasharray={gaugeArcLength}
                  strokeDashoffset={gaugeFillOffset}
                  className="transition-all duration-300"
                />
                <text
                  x="80"
                  y="72"
                  textAnchor="middle"
                  fill={isDark ? "#FAFAFA" : "#09090B"}
                  className="font-mono text-2xl font-bold tabular-nums"
                >
                  {displayedScore == null ? "—" : `${displayedScore}/100`}
                </text>
                <text
                  x="80"
                  y="92"
                  textAnchor="middle"
                  fill={gaugeStrokeColor}
                  className="font-mono text-[9.5px] font-bold uppercase"
                >
                  {projection ? t(`TAHMİNİ DERECE ${projection.grade}`, `PROJECTED GRADE ${projection.grade}`)
                    : presentation.score != null && posture?.grade ? t(`DERECE ${posture.grade}`, `GRADE ${posture.grade}`) : null}
                </text>
              </svg>

              {projection ? (
                <div className="mt-1 w-full rounded-md border border-fg-border bg-fg-accent-soft px-2.5 py-1.5 text-center font-mono text-[10px] text-fg-info">
                  {t("Bu senaryodaki ceza kaldırılırsa", "If the penalty in this scenario is removed")}
                </div>
              ) : (
                <div className="mt-1 w-full rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-center text-[11px] dark:border-white/[0.08] dark:bg-[#18181B]">
                  <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                    <span>{t("Hedef Duruş Eşiği (Politika)", "Target Posture Threshold")}</span>
                    <strong className="text-fg-accent tabular-nums">{targetBaselineThreshold}/100</strong>
                  </div>
                </div>
              )}
            </div>

            {/* Sağ: 4 Aksiyon Alınabilir Güvenlik Ekseni */}
            <div className="space-y-3 sm:col-span-7">
              {[
                {
                  key: "verify",
                  label: t("1. Envanter Doğrulama Oranı", "1. Asset Verification Ratio"),
                  pct: verifiedRatioPct,
                  color: "bg-fg-accent",
                  actionLabel:
                    unverifiedCount > 0
                      ? t(`✓ ${unverifiedCount} Cihazı Doğrula`, `✓ Verify ${unverifiedCount}`)
                      : t("Tamamlandı", "Verified"),
                  disabled: unverifiedCount === 0 || !canEditAssets || bulkVerifyMut.isPending,
                  onAction: () => bulkVerifyMut.mutate(undefined),
                },
                {
                  key: "baseline",
                  label: t("2. Purdue Baseline & Conduit", "2. Purdue Baseline & Conduits"),
                  pct: baselineRatioPct,
                  color: "bg-fg-muted",
                  actionLabel:
                    unapprovedFlowsCount > 0
                      ? t(`✓ ${unapprovedFlowsCount} Akışı Kilitle`, `✓ Lock ${unapprovedFlowsCount} Flows`)
                      : t("Kilitli", "Locked"),
                  disabled:
                    unapprovedFlowsCount === 0 || !canEditAssets || approveAllBaselineMut.isPending,
                  onAction: () => approveAllBaselineMut.mutate(),
                },
                {
                  key: "cve",
                  label: t("3. ICS-CERT / Firmware Bulguları", "3. ICS-CERT / Firmware Findings"),
                  pct: cveHygienePct,
                  color: "bg-fg-success",
                  actionLabel:
                    canReviewCve
                      ? t("Listelenen CVE bulgularını incelemeye al", "Review listed CVE findings")
                      : t("Listede açık CVE bulgusu yok", "No open CVE findings in list"),
                  disabled: !canReviewCve || !canEditAssets || acknowledgeRuleMut.isPending,
                  onAction: () =>
                    acknowledgeRuleMut.mutate({
                      ruleKey: "KNOWN_VULNERABILITY",
                      note: t("Firmware bulgusu incelemeye alındı", "Firmware finding marked as investigating"),
                    }),
                },
                {
                  key: "remote",
                  label: t("4. Uzaktan Erişim Bulguları", "4. Remote Access Findings"),
                  pct: remoteAccessCleanPct,
                  color:
                    (remoteAccessCleanPct ?? 0) >= 80
                      ? "from-[#059669] to-[#34D399]"
                      : "from-[#E11D48] to-[#FB7185]",
                  actionLabel:
                    canReviewRemote
                      ? t("Listelenen erişim bulgularını incelemeye al", "Review listed access findings")
                      : t("Listede açık erişim bulgusu yok", "No open access findings in list"),
                  disabled:
                    !canReviewRemote || !canEditAssets || acknowledgeRuleMut.isPending,
                  onAction: () =>
                    acknowledgeRuleMut.mutate({
                      ruleKey: "UNAPPROVED_REMOTE_PATH",
                      note: t("Uzaktan erişim bulgusu incelemeye alındı", "Remote access finding marked as investigating"),
                    }),
                },
              ].map((pillar) => (
                <div
                  key={pillar.key}
                  onMouseEnter={() => presentation.score != null && setProjectionKey(pillar.key)}
                  onMouseLeave={() => setProjectionKey(null)}
                  onFocus={() => presentation.score != null && setProjectionKey(pillar.key)}
                  onBlur={() => setProjectionKey(null)}
                  className="rounded-md border border-transparent p-1 transition hover:border-white/[0.08] hover:bg-[#18181B]/50"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-fg-text">{pillar.label}</span>
                    <span className="shrink-0 font-mono font-bold text-fg-text tabular-nums">
                      {pillar.pct == null ? "—" : t(`%${pillar.pct}`, `${pillar.pct}%`)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <div className="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-[#18181B]">
                      <div
                        className={`h-full rounded-full ${pillar.color} transition-all duration-300`}
                        style={{ width: `${pillar.pct ?? 0}%` }}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={pillar.disabled}
                      onClick={pillar.onAction}
                      className="max-w-full cursor-pointer rounded-(--fg-radius-sm) border border-fg-border bg-fg-elevated px-2 py-0.5 text-left text-[11px] font-medium text-fg-secondary transition-colors hover:bg-fg-hover hover:text-fg-text disabled:cursor-default disabled:opacity-70"
                    >
                      {pillar.actionLabel}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* 3. Satır: İNTERAKTİF ISA-95 / Purdue Katmanları & Üreticiler (8 Sütun) + İNTERAKTİF Protokol Donut (4 Sütun) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Sol 8 Sütun: Tıklanabilir Purdue Katmanları + Satır İçi Cihaz Tezgahı + Tıklanabilir Üretici Çubukları */}
        <Card
          className="lg:col-span-8"
          title={t(
            "ISA-95 / Purdue Mimari Katmanları & Donanım Üreticileri",
            "ISA-95 / Purdue Architectural Stack & Hardware Vendors",
          )}
          subtitle={t(
            "Bir Purdue katmanına veya üretici çubuğuna tıklayarak içindeki cihazları burada açın ve tek tıkla doğrulayın",
            "Click any Purdue layer card or vendor bar to open its devices inline and verify or inspect them with one click",
          )}
          actions={
            <div className="flex items-center gap-2">
              {(activePurdueTier || activeVendorFilter) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setActivePurdueTier(null);
                    setActiveVendorFilter(null);
                  }}
                >
                  {t("Seçimi Kapat", "Close Workbench")}
                </Button>
              )}
              <Link to="/assets" className="text-xs font-semibold text-fg-accent hover:underline">
                {t("Tam Envanter →", "Full Inventory →")}
              </Link>
            </div>
          }
        >
          {/* 4 Tıklanabilir Purdue Katman Kartı */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                key: "L1" as PurdueBucketKey,
                code: t("PURDUE L1/L0 · SAHA", "PURDUE L1/L0 · FIELD"),
                title: t("PLC & Saha Kontrolcü", "PLC & Field Controllers"),
                count: plcAssets.length,
                type: "plc" as const,
                vendor: "Siemens",
                verified: true,
                border: "border-t-fg-accent",
                textCol: "text-fg-accent",
                protoHint: "Modbus · S7comm · PROFINET",
              },
              {
                key: "L2" as PurdueBucketKey,
                code: t("PURDUE L2 · SÜPERVİZÖR", "PURDUE L2 · SUPERVISORY"),
                title: t("HMI, SCADA & Mühendislik", "HMI, SCADA & Engineering"),
                count: hmiScadaAssets.length,
                type: "hmi" as const,
                vendor: "Wonderware",
                verified: true,
                border: "border-t-indigo-500",
                textCol: "text-indigo-400",
                protoHint: "OPC UA · S7comm · ENIP",
              },
              {
                key: "L3" as PurdueBucketKey,
                code: t("PURDUE L3 · OPERASYON", "PURDUE L3 · OPERATIONS"),
                title: t("Sunucu, Switch & Historian", "Servers, Switches & Historian"),
                count: infraAssets.length,
                type: "scada_server" as const,
                vendor: "Cisco",
                verified: true,
                border: "border-t-emerald-500",
                textCol: "text-emerald-400",
                protoHint: "OPC UA · HTTPS · DNS",
              },
              {
                key: "UNVERIFIED" as PurdueBucketKey,
                code: t("DOĞRULANMAMIŞ HAVUZ", "UNVERIFIED POOL"),
                title: t("Doğrulama Bekleyen", "Pending Verification"),
                count: unverifiedCount,
                type: "unknown_device" as const,
                vendor: null,
                verified: false,
                border: "border-t-amber-500",
                textCol: "text-amber-400",
                protoHint: t("Tıkla & Hemen Doğrula", "Click to Verify Now"),
              },
            ].map((tier) => {
              const isSelected = activePurdueTier === tier.key && !activeVendorFilter;
              return (
                <button
                  key={tier.key}
                  type="button"
                  onClick={() => {
                    setActiveVendorFilter(null);
                    setActivePurdueTier((cur) => (cur === tier.key ? null : tier.key));
                  }}
                  className={`group flex cursor-pointer flex-col justify-between rounded-md border border-t-2 text-left ${tier.border} p-3.5 transition ${
                    isSelected
                      ? "border-fg-accent bg-fg-accent-soft"
                      : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#18181B] dark:hover:border-white/[0.18]"
                  }`}
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <div>
                      <div className={`font-mono text-[10px] font-bold tracking-wider uppercase ${tier.textCol}`}>
                        {tier.code}
                      </div>
                      <div className="mt-1.5 font-mono text-2xl font-bold text-fg-text tabular-nums">
                        {tier.count}
                      </div>
                    </div>
                    <DeviceHardwareThumb
                      assetType={tier.type}
                    />
                  </div>
                  <div className="mt-2 w-full border-t border-zinc-200 pt-2 dark:border-white/[0.08]">
                    <div className="flex items-center justify-between text-xs font-semibold text-fg-text">
                      <span>{tier.title}</span>
                      <span className="font-mono text-[10px] text-fg-accent">
                        {isSelected ? "▴" : "▾"}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-fg-secondary">{tier.protoHint}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Seçili Purdue Katmanı veya Üretici İçin Satır İçi Cihaz İşlem Tezgahı (Inline Workbench) */}
          {(activePurdueTier || activeVendorFilter) && (
            <div className="mt-4 overflow-hidden rounded-md border border-fg-border bg-fg-bg">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#18181B] px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <Badge tone="teal" dot>
                    {activeVendorFilter
                      ? `${t("Üretici", "Vendor")}: ${activeVendorFilter}`
                      : `Purdue ${activePurdueTier}`}
                  </Badge>
                  <span className="font-mono text-[11px] text-zinc-300 tabular-nums">
                    {workbenchAssets.length} {t("cihaz listeleniyor", "devices listed")}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {canEditAssets && workbenchAssets.some((a) => !a.is_verified) && (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={bulkVerifyMut.isPending}
                      onClick={() =>
                        bulkVerifyMut.mutate(
                          workbenchAssets.filter((a) => !a.is_verified).map((a) => a.id),
                        )
                      }
                    >
                      {t(
                        `✓ Bu Gruptaki ${workbenchAssets.filter((a) => !a.is_verified).length} Cihazı Doğrula`,
                        `✓ Verify ${workbenchAssets.filter((a) => !a.is_verified).length} Devices in Group`,
                      )}
                    </Button>
                  )}
                </div>
              </div>

              {workbenchAssets.length === 0 ? (
                <div className="p-4 text-center text-xs text-zinc-400">
                  {t("Bu katmanda henüz keşfedilen cihaz yok.", "No discovered devices in this layer yet.")}
                </div>
              ) : (
                <div className="max-h-60 divide-y divide-white/[0.06] overflow-y-auto">
                  {workbenchAssets.map((a) => (
                    <div
                      key={a.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-[#141418]"
                    >
                      <div className="flex items-center gap-2.5">
                        <DeviceHardwareThumb
                          assetType={a.asset_type} deviceType={a.device_type} formFactor={a.form_factor}

                        />
                        <div>
                          <div className="font-semibold text-zinc-100">
                            {a.name || a.model || a.hostname || a.ip_address || "OT Node"}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400 tabular-nums">
                            {a.ip_address ?? "—"} · {deviceTypeLabel(a.device_type ?? a.asset_type, t)} ·{" "}
                            {a.vendor || t("Doğrulanmadı", "Unverified")}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {canEditAssets && !a.is_verified ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={bulkVerifyMut.isPending}
                            onClick={() => bulkVerifyMut.mutate([a.id])}
                          >
                            {t("✓ Doğrula", "✓ Verify")}
                          </Button>
                        ) : (
                          <Badge tone="emerald">{t("✓ Doğrulandı", "✓ Verified")}</Badge>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setDrawerAssetId(a.id)}
                        >
                          {t("Hızlı İncele", "Quick Sheet")}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tıklanabilir Üretici Yatay Çubuk Grafiği */}
          <div className="mt-5 border-t border-zinc-200 pt-4 dark:border-white/[0.08]">
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="font-semibold text-fg-text">
                {t(
                  "Donanım Üreticisi Dağılımı (Cihazları Açmak İçin Çubuğa Tıklayın)",
                  "Hardware Vendor Distribution (Click Any Bar to Inspect Devices)",
                )}
              </span>
              <span className="text-fg-secondary">
                {t(`${vendorRanking.length} üretici / grup`, `${vendorRanking.length} vendors / groups`)}
              </span>
            </div>
            {vendorRanking.length === 0 ? (
              <Empty>{t("Henüz cihaz kaydı bulunmuyor.", "No device records found yet.")}</Empty>
            ) : (
              <div className="space-y-2">
                {vendorRanking.slice(0, 6).map(([vendorName, meta]) => {
                  const pct = Math.max(6, Math.round((meta.count / maxVendorCount) * 100));
                  const isVendorActive = activeVendorFilter === vendorName;
                  const unvInVendor = meta.assets.filter((a) => !a.is_verified).length;
                  return (
                    <div
                      key={vendorName}
                      onClick={() => {
                        setActivePurdueTier(null);
                        setActiveVendorFilter((cur) => (cur === vendorName ? null : vendorName));
                      }}
                      className={`cursor-pointer rounded-md border p-2 transition ${
                        isVendorActive
                          ? "border-fg-accent bg-fg-accent-soft"
                          : "border-transparent hover:border-white/[0.08] hover:bg-[#18181B]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-fg-text">{vendorName}</span>
                        <div className="flex items-center gap-2">
                          {canEditAssets && unvInVendor > 0 && (
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                bulkVerifyMut.mutate(
                                  meta.assets.filter((a) => !a.is_verified).map((a) => a.id),
                                );
                              }}
                              className="cursor-pointer rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-400 hover:bg-amber-500/20"
                            >
                              {t(`✓ ${unvInVendor} Doğrula`, `✓ Verify ${unvInVendor}`)}
                            </button>
                          )}
                          <span className="font-mono font-semibold text-fg-text tabular-nums">
                            {t(`${meta.count} cihaz ▾`, `${meta.count} devices ▾`)}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1.5 h-2 w-full rounded-full bg-zinc-200 dark:bg-[#18181B]">
                        <div
                          className={`h-2 rounded-full ${
                            meta.unverified
                              ? "bg-fg-warning"
                              : "bg-fg-accent"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        {/* Sağ 4 Sütun: İNTERAKTİF Gözlemlenen Ağ Protokolleri Donut Grafiği */}
        <Card
          className="lg:col-span-4"
          title={t("Gözlemlenen Ağ Protokolleri", "Observed Network Protocols")}
          subtitle={t(
            "Bir dilime veya satıra tıklayarak protokolü baseline onaylayın veya haritada filtreleyin",
            "Click any slice or row to approve protocol baseline or filter in topology map",
          )}
          actions={<Badge variant="teal">{t(`${protoList.length} Protokol`, `${protoList.length} Protocols`)}</Badge>}
        >
          {protoList.length === 0 ? (
            <Empty>{t("Henüz protokol trafiği gözlenmedi.", "No protocol traffic observed yet.")}</Empty>
          ) : (
            <div className="flex flex-col items-center">
              <div className="relative my-2 flex h-40 w-40 items-center justify-center">
                <svg viewBox="0 0 140 140" className="h-40 w-40 -rotate-90">
                  <circle
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={isDark ? "#18181B" : "#F1F5F9"}
                    strokeWidth="16"
                  />
                  {protoList.slice(0, 6).map(([proto, stat], idx) => {
                    const frac = stat.flows / totalProtoFlows;
                    const dash = frac * circumference;
                    const offset = cumulativeOffset;
                    cumulativeOffset += dash;
                    const isActiveSlice = activeDonutProto === proto;
                    return (
                      <circle
                        key={proto}
                        cx="70"
                        cy="70"
                        r={radius}
                        fill="none"
                        stroke={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        strokeWidth={isActiveSlice ? "20" : "15"}
                        strokeDasharray={`${dash} ${circumference - dash}`}
                        strokeDashoffset={-offset}
                        onClick={() => setSelectedDonutProto(proto)}
                        className="cursor-pointer transition-all duration-150"
                      />
                    );
                  })}
                </svg>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono text-xl font-bold text-fg-text tabular-nums">
                    {activeDonutStat ? activeDonutStat.flows : totalProtoFlows}
                  </span>
                  <span className="font-mono text-[9.5px] font-bold tracking-wider text-fg-accent uppercase">
                    {activeDonutProto ?? t("AKTİF AKIŞ", "ACTIVE FLOWS")}
                  </span>
                </div>
              </div>

              {/* Seçili Donut Protokolü Hızlı İşlem Kutusu */}
              {activeDonutProto && activeDonutStat && (
                <div className="mb-2 flex w-full items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#18181B] px-3 py-2 text-xs">
                  <div className="font-mono text-[11px] text-zinc-300 tabular-nums">
                    <strong>{activeDonutProto}</strong>: {activeDonutStat.approved}/{activeDonutStat.flows}{" "}
                    {t("onaylı", "approved")}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canEditAssets && activeDonutStat.approved < activeDonutStat.flows && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={approveProtoFlowsMut.isPending}
                        onClick={() => approveProtoFlowsMut.mutate(activeDonutProto)}
                      >
                        {t("✓ Onayla", "✓ Approve")}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        navigate(`/network?protocol=${encodeURIComponent(activeDonutProto.toLowerCase())}`)
                      }
                    >
                      {t("Harita →", "Map →")}
                    </Button>
                  </div>
                </div>
              )}

              <div className="mt-1 w-full divide-y divide-zinc-200 text-xs dark:divide-white/[0.07]">
                {protoList.slice(0, 6).map(([proto, stat], idx) => {
                  const pct = Math.round((stat.flows / totalProtoFlows) * 100);
                  const isRowSelected = activeDonutProto === proto;
                  return (
                    <div
                      key={proto}
                      onClick={() => {
                        setSelectedDonutProto(proto);
                      }}
                      className={`flex cursor-pointer items-center justify-between rounded px-2 py-2 transition ${
                        isRowSelected ? "bg-zinc-100 dark:bg-[#18181B]" : "hover:bg-zinc-50 dark:hover:bg-[#16161A]"
                      }`}
                    >
                      <span className="flex items-center gap-2 font-mono font-semibold text-fg-text">
                        <span
                          className="h-2.5 w-2.5 rounded-xs"
                          style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                        />
                        <ProtocolBadge
                          protocol={proto}
                          confidence={stat.confidence}
                        />
                      </span>
                      <span className="font-mono text-fg-secondary tabular-nums">
                        {t(
                          `${stat.flows} akış`,
                          `${stat.flows} ${stat.flows === 1 ? "flow" : "flows"}`,
                        )}{" "}
                        (<strong className="text-fg-text">{pct}%</strong>)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* 4. Satır: Öncelikli Risk Bulguları (7 Sütun) + Tesisler/Bölgeler ve Denetim Kayıtları (5 Sütun) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card
          className="lg:col-span-7"
          noPadding
          title={t("Öncelikli Açık Risk Bulguları", "Priority Open Risk Findings")}
          subtitle={t("Açıklanabilir kural motoru tarafından işaretlenen bulgular", "Findings flagged by the explainable rule engine")}
          actions={
            <Link to="/risks" className="text-xs font-semibold text-fg-accent hover:underline">
              {t(`Tüm Bulgular (${totalOpenRisks}) →`, `All Findings (${totalOpenRisks}) →`)}
            </Link>
          }
        >
          {risksQuery.isLoading ? (
            <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
          ) : risks.length === 0 ? (
            <Empty>{t("Açık risk bulgusu bulunmuyor.", "No open risk findings.")}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold text-fg-secondary uppercase">
                  <tr>
                    <th className="px-5 py-3">{t("Bulgu & Kural", "Finding & Rule")}</th>
                    <th className="px-4 py-3">{t("Etkilenen Cihaz", "Affected Device")}</th>
                    <th className="px-4 py-3">{t("Puan / Seviye", "Score / Severity")}</th>
                    <th className="px-5 py-3 text-right">{t("İşlem", "Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {risks.slice(0, 6).map((r) => (
                    <tr key={r.id} className="hover:bg-fg-elevated">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-fg-text">{r.title}</div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-fg-secondary">
                          <span>{r.evidence.rule_id ?? r.rule_key}</span>
                          <span>·</span>
                          <span>
                            {t("Sezgisel kanıt katsayısı", "Heuristic evidence coefficient")} · {r.confidence.toFixed(2)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDrawerAssetId(r.asset_id)}
                          className="cursor-pointer font-semibold text-fg-accent hover:underline"
                        >
                          {r.asset_ip ?? r.asset_name ?? "—"}
                        </button>
                        {r.asset_name && r.asset_name !== r.asset_ip && (
                          <div className="max-w-[160px] truncate font-sans text-[11px] text-fg-secondary" title={r.asset_name}>
                            {r.asset_name}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[#18181B] px-2 py-0.5 font-mono text-[11px] font-bold text-white tabular-nums">
                            {r.score}/100
                          </span>
                          <CriticalityBadge value={r.severity} />
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {canEditAssets && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                api(`/risks/${r.id}/status`, {
                                  method: "PATCH",
                                  body: {
                                    status: "resolved",
                                    resolution_note: t("Dashboard üzerinden hızlı çözüldü", "Quick resolved via Dashboard"),
                                  },
                                }).then(() => refreshAllDashboardData())
                              }
                            >
                              {t("✓ Çöz", "✓ Resolve")}
                            </Button>
                          )}
                          <Link to={`/risks?id=${encodeURIComponent(r.id)}`}>
                            <Button variant="secondary" size="sm">
                              {t("Detay", "Detail")}
                            </Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-5 lg:col-span-5">
          <Card
            title={t("Fabrikalar ve Ağ Bölgeleri", "Sites & Network Zones")}
            subtitle={t("Kayıtlı üretim tesisleri ve segmentasyon bölgeleri", "Registered production sites and segmentation zones")}
            actions={
              <Link to="/settings" className="text-xs font-semibold text-fg-accent hover:underline">
                {t("Yönet →", "Manage →")}
              </Link>
            }
          >
            {sitesQuery.isLoading ? (
              <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
            ) : sites.length === 0 ? (
              <Empty>{t("Henüz fabrika kaydı yok.", "No sites registered yet.")}</Empty>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {sites.map((site) => {
                  const siteZones = zones.filter((z) => z.site_id === site.id);
                  return (
                    <div key={site.id} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold text-fg-text">{site.name}</div>
                          <div className="text-[11px] text-fg-secondary">
                            {site.industry || t("Endüstriyel Üretim", "Industrial Manufacturing")} · {site.timezone}
                          </div>
                        </div>
                        <Badge variant="mono">
                          {t(`${siteZones.length} Bölge`, `${siteZones.length} Zones`)}
                        </Badge>
                      </div>
                      {siteZones.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {siteZones.map((z) => (
                            <Link
                              key={z.id}
                              to={`/assets?zone_id=${z.id}`}
                              className="inline-flex items-center gap-1.5 rounded border border-fg-border bg-fg-elevated px-2 py-0.5 text-[11px] text-fg-text hover:border-fg-accent"
                            >
                              <span>{z.name}</span>
                              <CriticalityBadge value={z.criticality} />
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card
            title={t("Son Denetim Kayıtları", "Recent Audit Logs")}
            subtitle={t("Kritik yapılandırma ve analiz işlemleri", "Critical configuration and analysis actions")}
          >
            {!canAdmin ? (
              <Empty>
                {t(
                  "Denetim kayıtlarını görüntülemek için yönetici yetkisi gerekir.",
                  "Administrator permission is required to view audit logs.",
                )}
              </Empty>
            ) : auditQuery.isLoading ? (
              <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
            ) : (auditQuery.data?.items.length ?? 0) === 0 ? (
              <Empty>{t("Henüz denetim kaydı yok.", "No audit logs yet.")}</Empty>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {auditQuery.data!.items.slice(0, 5).map((log) => (
                  <div key={log.id} className="flex items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge variant="teal">{formatAuditAction(log.action)}</Badge>
                      {log.target_type && (
                        <span className="truncate text-[11px] text-fg-secondary">
                          {formatAuditTarget(log.target_type)}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-fg-secondary tabular-nums">
                      {formatDate(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Çok Tesisli (Multi-Site) Fabrika Filo Konsolu */}
      <MultiSiteFleetCard orgId={activeOrg?.id} />

        </div>
      </details>

      {/* Sağdan Kayarak Açılan Cihaz & Dijital İkiz Hızlı İnceleme Çekmecesi */}
      <SlideOverDrawer
        open={Boolean(drawerAssetId)}
        onClose={() => setDrawerAssetId(null)}
        widthClass="max-w-3xl"
        title={
          drawerAssetQuery.data
            ? drawerAssetQuery.data.name ||
              drawerAssetQuery.data.model ||
              drawerAssetQuery.data.ip_address ||
              t("Cihaz İnceleme", "Asset Inspection")
            : t("Cihaz Yükleniyor…", "Loading Asset…")
        }
        subtitle={
          drawerAssetQuery.data
            ? `${deviceTypeLabel(drawerAssetQuery.data.device_type ?? drawerAssetQuery.data.asset_type, t)} · ${
                drawerAssetQuery.data.vendor || t("Doğrulanmamış Üretici", "Unverified Vendor")
              } · ${drawerAssetQuery.data.ip_address ?? "—"}`
            : undefined
        }
        badge={
          drawerAssetQuery.data ? (
            <CriticalityBadge value={drawerAssetQuery.data.criticality} />
          ) : undefined
        }
        footer={
          drawerAssetQuery.data && (
            <>
              <div className="flex items-center gap-2">
                {canEditAssets && !drawerAssetQuery.data.is_verified && (
                  <Button
                    variant="outline"
                    disabled={bulkVerifyMut.isPending}
                    onClick={() => bulkVerifyMut.mutate([drawerAssetQuery.data!.id])}
                  >
                    {t("✓ Cihazı Doğrula", "✓ Verify Asset")}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setDrawerAssetId(null)}>
                  {t("Kapat", "Close")}
                </Button>
              </div>
              <Button
                variant="primary"
                onClick={() => navigate(`/assets/${drawerAssetQuery.data!.id}`)}
              >
                {t("Tam Cihaz Detay Konsolunu Aç →", "Open Full Asset Console →")}
              </Button>
            </>
          )
        }
      >
        {drawerAssetQuery.isLoading ? (
          <Empty>{t("Cihaz telemetrisi yükleniyor…", "Loading device telemetry…")}</Empty>
        ) : !drawerAssetQuery.data ? (
          <Empty>{t("Cihaz bulunamadı.", "Device not found.")}</Empty>
        ) : (
          <div className="space-y-4 text-xs">
            <DeviceHardwareChassisCard
              name={
                drawerAssetQuery.data.name ||
                drawerAssetQuery.data.model ||
                drawerAssetQuery.data.ip_address ||
                "OT Node"
              }
              ip={drawerAssetQuery.data.ip_address}
              mac={drawerAssetQuery.data.mac_address}
              assetType={drawerAssetQuery.data.asset_type}
              deviceType={drawerAssetQuery.data.device_type} formFactor={drawerAssetQuery.data.form_factor}

              vendor={drawerAssetQuery.data.vendor}
              model={drawerAssetQuery.data.model}
              firmware={drawerAssetQuery.data.firmware_version}
              serial={drawerAssetQuery.data.serial_number}
              purdueLevel={drawerAssetQuery.data.purdue_level}
              isVerified={drawerAssetQuery.data.is_verified}
              criticality={drawerAssetQuery.data.criticality}
              protocols={drawerAssetQuery.data.observed_protocols ?? []}
              activePorts={recordedDestinationPorts(drawerAssetQuery.data.communications)}
            />

            <div className="rounded-md border border-white/[0.08] bg-[#18181B] p-4">
              <div className="font-bold text-zinc-100">
                {t("Bağlı İletişim Akışları", "Connected Communication Flows")} (
                {drawerAssetQuery.data.communications.length})
              </div>
              <div className="mt-2 divide-y divide-white/[0.06]">
                {drawerAssetQuery.data.communications.slice(0, 6).map((c) => (
                  <div key={c.id} className="flex items-center justify-between py-2">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-fg-accent">
                        {c.direction === "outbound" ? "→" : "←"}
                      </span>
                      <span className="text-zinc-200">{c.peer_ip ?? c.peer_name}</span>
                      <ProtocolBadge protocol={c.protocol} confidence={c.protocol_confidence} />
                    </div>
                    {c.is_baseline_approved ? (
                      <Badge tone="emerald">{t("Onaylı", "Approved")}</Badge>
                    ) : canEditAssets ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => approveSingleFlowMut.mutate(c.id)}
                      >
                        {t("✓ Baseline Onayla", "✓ Approve Baseline")}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
