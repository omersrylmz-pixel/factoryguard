import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { DeviceHardwareChassisCard, DeviceHardwareThumb } from "../components/deviceVisuals";
import {
  ASSET_TYPE_LABEL,
  Badge,
  Button,
  Card,
  CriticalityBadge,
  Empty,
  ErrorBox,
  PageHeader,
  ProtocolBadge,
  SlideOverDrawer,
  StatCard,
  formatAuditAction,
  formatAuditTarget,
  formatDate,
} from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api, apiDownload } from "../services/api";
import type {
  Asset,
  AssetBulkVerifyResult,
  AssetDetail,
  AuditLog,
  BaselineApproveResult,
  CommunicationGraph,
  Page,
  RiskBulkStatusResult,
  RiskFinding,
  RiskPosture,
  Sensor,
  SensorUploadAnalyzeResult,
  Site,
  Zone,
} from "../types/api";

const CHART_PALETTE = ["#3B82F6", "#10B981", "#F59E0B", "#F43F5E", "#6366F1", "#06B6D4"];

type PurdueBucketKey = "L1" | "L2" | "L3" | "UNVERIFIED";

const PROTO_WAVEFORMS: Record<string, { ch1: string; ch2: string; fcLabel: string }> = {
  ALL: {
    ch1: "M 0 86 C 30 42, 55 95, 85 58 C 115 24, 145 84, 175 48 C 205 18, 235 76, 265 54 C 295 28, 325 88, 355 44 C 385 16, 415 72, 445 50 C 475 26, 505 82, 535 42 C 565 20, 595 74, 625 48 L 680 38",
    ch2: "M 0 112 Q 35 88 70 104 T 140 96 T 210 108 T 280 92 T 350 105 T 420 90 T 490 102 T 560 88 T 630 100 L 680 95",
    fcLabel: "MULTI-PROTOCOL L7 STREAM",
  },
  MODBUS: {
    ch1: "M 0 92 L 45 92 L 55 34 L 95 34 L 105 88 L 165 88 L 175 28 L 225 28 L 235 90 L 310 90 L 320 32 L 380 32 L 390 86 L 470 86 L 480 30 L 540 30 L 550 88 L 680 88",
    ch2: "M 0 115 Q 40 95 80 110 T 160 100 T 240 112 T 320 98 T 400 110 T 480 95 T 560 108 L 680 102",
    fcLabel: "MBAP · FC=0x03 Read Holding / FC=0x05 Write Coil",
  },
  S7COMM: {
    ch1: "M 0 78 C 40 20, 80 110, 120 42 C 160 15, 200 105, 240 38 C 280 18, 320 98, 360 36 C 400 14, 440 96, 480 40 C 520 22, 580 92, 680 35",
    ch2: "M 0 108 Q 50 82 100 104 T 200 94 T 300 106 T 400 90 T 500 102 T 600 92 L 680 96",
    fcLabel: "COTP + S7 PDU (0x32) · ROSCTR Job / Setup / SZL",
  },
  ENIP: {
    ch1: "M 0 84 Q 28 30 56 76 T 112 52 T 168 78 T 224 44 T 280 74 T 336 40 T 392 72 T 448 46 T 504 70 T 560 42 T 616 68 L 680 48",
    ch2: "M 0 110 Q 45 92 90 106 T 180 98 T 270 108 T 360 96 T 450 106 T 540 94 L 680 100",
    fcLabel: "EtherNet/IP CIP · Service 0x0063 ListIdentity / 0x4C ReadTag",
  },
  OPCUA: {
    ch1: "M 0 74 C 50 50, 90 64, 140 38 C 190 24, 240 62, 290 36 C 340 22, 390 58, 440 34 C 490 20, 560 54, 680 32",
    ch2: "M 0 104 Q 60 88 120 98 T 240 92 T 360 98 T 480 90 T 600 96 L 680 92",
    fcLabel: "OPC UA Binary · OpenSecureChannel / ReadRequest ns=2",
  },
  BACNET: {
    ch1: "M 0 90 L 70 62 L 140 86 L 210 54 L 280 84 L 350 50 L 420 82 L 490 52 L 560 80 L 630 48 L 680 66",
    ch2: "M 0 114 Q 55 98 110 110 T 220 102 T 330 112 T 440 100 T 550 110 L 680 104",
    fcLabel: "BACnet/IP BVLC=0x81 · Who-Is / I-Am / ReadProperty",
  },
  DNP3: {
    ch1: "M 0 88 L 35 88 L 45 26 L 60 96 L 75 40 L 90 88 L 195 88 L 205 24 L 220 94 L 235 38 L 250 88 L 375 88 L 385 26 L 400 94 L 415 40 L 430 88 L 680 88",
    ch2: "M 0 112 Q 45 94 90 108 T 180 98 T 270 110 T 360 96 T 450 108 L 680 100",
    fcLabel: "DNP3 0x0564 · App FC=0x01 Class 0/1/2/3 Integrity Poll",
  },
  PROFINET: {
    ch1: "M 0 64 Q 17 28 34 64 T 68 64 T 102 64 T 136 64 T 170 64 T 204 64 T 238 64 T 272 64 T 306 64 T 340 64 T 374 64 T 408 64 T 442 64 T 476 64 T 510 64 T 544 64 T 578 64 T 612 64 T 646 64 L 680 64",
    ch2: "M 0 98 Q 17 82 34 98 T 68 98 T 102 98 T 136 98 T 170 98 T 204 98 T 238 98 T 272 98 T 306 98 T 340 98 T 374 98 T 408 98 T 442 98 T 476 98 T 510 98 T 544 98 T 578 98 T 612 98 L 680 98",
    fcLabel: "PROFINET-IO Cyclic RT (1.0ms Isochronous) & DCP Identify",
  },
};

export default function DashboardPage() {
  const { activeOrg, canAdmin, canEditAssets } = useAuth();
  const { t, theme } = useLang();
  const isDark = theme === "dark";
  const navigate = useNavigate();
  const qc = useQueryClient();

  // İnteraktif Grafik Seçim & İşlem Durumları
  const [selectedOscProto, setSelectedOscProto] = useState<string>("ALL");
  const [showCh1, setShowCh1] = useState(true);
  const [showCh2, setShowCh2] = useState(true);
  const [whatIfBonus, setWhatIfBonus] = useState<number>(0);
  const [whatIfLabel, setWhatIfLabel] = useState<string | null>(null);
  const [activePurdueTier, setActivePurdueTier] = useState<PurdueBucketKey | null>(null);
  const [activeVendorFilter, setActiveVendorFilter] = useState<string | null>(null);
  const [selectedDonutProto, setSelectedDonutProto] = useState<string | null>(null);
  const [drawerAssetId, setDrawerAssetId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const sitesQuery = useQuery({
    queryKey: ["sites", activeOrg?.id],
    queryFn: () => api<Site[]>("/sites"),
    enabled: !!activeOrg,
  });

  const zonesQuery = useQuery({
    queryKey: ["zones", activeOrg?.id],
    queryFn: () => api<Zone[]>("/zones"),
    enabled: !!activeOrg,
  });

  const sensorsQuery = useQuery({
    queryKey: ["sensors", activeOrg?.id],
    queryFn: () => api<Sensor[]>("/sensors"),
    enabled: !!activeOrg,
  });

  const assetsQuery = useQuery({
    queryKey: ["assets", activeOrg?.id, "dashboard"],
    queryFn: () => api<Page<Asset>>("/assets?limit=200"),
    enabled: !!activeOrg,
  });

  const drawerAssetQuery = useQuery({
    queryKey: ["asset", activeOrg?.id, drawerAssetId],
    queryFn: () => api<AssetDetail>(`/assets/${drawerAssetId}`),
    enabled: !!activeOrg && !!drawerAssetId,
  });

  const risksQuery = useQuery({
    queryKey: ["risks", activeOrg?.id, "open"],
    queryFn: () => api<Page<RiskFinding>>("/risks?status=open&limit=200"),
    enabled: !!activeOrg,
  });

  const postureQuery = useQuery({
    queryKey: ["risks", activeOrg?.id, "posture"],
    queryFn: () => api<RiskPosture>("/risks/posture"),
    enabled: !!activeOrg,
  });

  const graphQuery = useQuery({
    queryKey: ["communications-graph", activeOrg?.id, ""],
    queryFn: () => api<CommunicationGraph>("/communications/graph"),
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
      api<BaselineApproveResult>("/communications/approve-all-baseline", { method: "POST" }),
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `✓ ${res.approved_flows} iletişim akışı fabrika baseline'ına kilitlendi ve beklenmeyen iletişim bulguları kapatıldı.`,
          `✓ ${res.approved_flows} communication flows locked into plant baseline and unexpected flow findings resolved.`,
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

  // 4. Aksiyon Mutasyonu: Belirli Bir Kurala Ait Risk Bulgularını Toplu Çöz / İzole Et
  const remediateRuleMut = useMutation({
    mutationFn: (args: { ruleKey: string; note: string }) => {
      const ids = (risksQuery.data?.items ?? [])
        .filter((r) => r.rule_key === args.ruleKey)
        .map((r) => r.id);
      return api<RiskBulkStatusResult>("/risks/bulk-status", {
        method: "POST",
        body: {
          finding_ids: ids,
          status: "resolved",
          resolution_note: args.note,
        },
      });
    },
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `✓ ${res.updated_count} risk bulgusu çözüldü/izole edildi olarak işaretlendi ve güvenlik skoru güncellendi.`,
          `✓ ${res.updated_count} risk findings marked resolved/isolated and security posture updated.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  // 5. Aksiyon Mutasyonu: Osiloskop Üzerinden Canlı 7-Protokol DPI Taraması Tetikle
  const runLiveDpiMut = useMutation({
    mutationFn: (sensorId: string) =>
      api<SensorUploadAnalyzeResult>(`/sensors/${sensorId}/analyze-upload`, {
        method: "POST",
        body: { sample: "multi-ot-pcap" },
      }),
    onSuccess: async (res) => {
      setActionBanner(
        t(
          `⚡ 7-Protokollü DPI Taraması Tamamlandı: ${res.devices_discovered} cihaz ve +${res.communications_created}/${res.communications_updated} akış işlendi.`,
          `⚡ 7-Protocol DPI Scan Completed: ${res.devices_discovered} devices and +${res.communications_created}/${res.communications_updated} flows processed.`,
        ),
      );
      await refreshAllDashboardData();
    },
  });

  const assets = assetsQuery.data?.items ?? [];
  const totalAssets = assetsQuery.data?.total ?? assets.length;
  const risks = risksQuery.data?.items ?? [];
  const totalOpenRisks = risksQuery.data?.total ?? risks.length;
  const edges = graphQuery.data?.edges ?? [];
  const sensors = sensorsQuery.data ?? [];
  const sites = sitesQuery.data ?? [];
  const zones = zonesQuery.data ?? [];

  const verifiedCount = assets.filter((a) => a.is_verified).length;
  const unverifiedAssets = assets.filter((a) => !a.is_verified);
  const unverifiedCount = unverifiedAssets.length;
  const highCritRisks = risks.filter((r) => r.severity === "critical" || r.severity === "high").length;
  const connectedSensors = sensors.filter((s) => s.is_connected).length;
  const crossZoneCount = edges.filter((e) => e.cross_zone).length;
  const approvedFlowsCount = edges.filter((e) => e.is_baseline_approved).length;
  const unapprovedFlowsCount = edges.length - approvedFlowsCount;

  // Purdue / Cihaz Sınıfı kırılımları
  const plcAssets = assets.filter(
    (a) =>
      a.asset_type === "plc" ||
      (a.asset_type === "unknown_device" && (a.observed_protocols ?? []).includes("modbus")),
  );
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
    { flows: number; conns: number; approved: number; isHint: boolean }
  >();
  for (const e of edges) {
    const raw = (e.protocol || "unknown").toUpperCase();
    const isHint = e.protocol_confidence === "port_hint" || raw.endsWith("?");
    const clean = raw.replace(/\?+$/, "");
    const cur = protoStats.get(clean) ?? { flows: 0, conns: 0, approved: 0, isHint };
    cur.flows += 1;
    cur.conns += e.connection_count;
    if (e.is_baseline_approved) cur.approved += 1;
    cur.isHint = cur.isHint && isHint;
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

  const posture = postureQuery.data;
  const postureScore = posture?.health_score ?? 100;
  const simulatedScore = Math.min(100, postureScore + whatIfBonus);
  const displayedScore = whatIfBonus > 0 ? simulatedScore : postureScore;
  const postureGrade =
    displayedScore >= 85
      ? "A"
      : displayedScore >= 70
        ? "B"
        : displayedScore >= 55
          ? "C"
          : displayedScore >= 40
            ? "D"
            : "F";
  const postureTone = displayedScore >= 75 ? "emerald" : displayedScore >= 45 ? "amber" : "red";

  // Çok Boyutlu Risk & Duruş Alt Metrikleri
  const verifiedRatioPct = Math.round(
    (posture?.verified_asset_ratio ?? (totalAssets > 0 ? verifiedCount / totalAssets : 1)) * 100,
  );
  const baselineRatioPct =
    edges.length > 0 ? Math.round((approvedFlowsCount / edges.length) * 100) : 100;
  const openRemoteFindings = risks.filter((r) => r.rule_key === "UNAPPROVED_REMOTE_PATH");
  const openCveFindings = risks.filter((r) => r.rule_key === "KNOWN_VULNERABILITY");
  const remoteAffectedAssets = new Set(openRemoteFindings.map((r) => r.asset_id)).size;
  const cveAffectedAssets = new Set(openCveFindings.map((r) => r.asset_id)).size;
  const remoteAccessCleanPct =
    totalAssets > 0 ? Math.round(((totalAssets - remoteAffectedAssets) / totalAssets) * 100) : 0;
  const cveHygienePct =
    totalAssets > 0 ? Math.round(((totalAssets - cveAffectedAssets) / totalAssets) * 100) : 0;
  const targetBaselineThreshold = 85;

  // Radyal Kadran Geometrisi
  const gaugeRadius = 64;
  const gaugeArcLength = Math.PI * gaugeRadius;
  const gaugeFillOffset =
    gaugeArcLength * (1 - Math.min(100, Math.max(4, displayedScore)) / 100);
  const gaugeStrokeColor =
    whatIfBonus > 0
      ? "#38BDF8"
      : displayedScore >= 75
        ? "#10B981"
        : displayedScore >= 45
          ? "#F59E0B"
          : "#F43F5E";

  // Osiloskop seçili protokol verisi
  const currentWave = PROTO_WAVEFORMS[selectedOscProto] ?? PROTO_WAVEFORMS.ALL;
  const selectedOscEdges =
    selectedOscProto === "ALL"
      ? edges
      : edges.filter(
          (e) => e.protocol.replace(/\?+$/, "").toUpperCase() === selectedOscProto,
        );
  const selectedOscUnapproved = selectedOscEdges.filter((e) => !e.is_baseline_approved).length;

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
      <PageHeader
        title={t("Genel Bakış & OT Komuta Merkezi", "Overview & OT Command Center")}
        subtitle={t(
          `${activeOrg?.name ?? ""} · Grafiklerin üzerine tıklayarak doğrudan doğrulama, baseline kilitleme ve izolasyon işlemlerini yürütün`,
          `${activeOrg?.name ?? ""} · Click directly on charts to execute asset verification, baseline locking and isolation actions`,
        )}
        breadcrumb={t("Kontrol Paneli", "Dashboard")}
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void apiDownload("/reports/inventory?format=csv", "factoryguard-inventory.csv")}
            >
              {t("↓ Envanter CSV", "↓ Inventory CSV")}
            </Button>
            <Link to="/sensors">
              <Button variant="primary">{t("PCAP / Zeek Analiz Et", "Analyze PCAP / Zeek")}</Button>
            </Link>
          </>
        }
      />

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

      {/* 3 Adımlı Etkileşimli OT Güvenlik İş Akışı & Kurulum Rehberi */}
      <div className="grid grid-cols-1 gap-3 rounded-md border border-zinc-200 bg-white p-3.5 md:grid-cols-3 dark:border-white/[0.08] dark:bg-[#111113]">
        {[
          {
            step: "01",
            done: totalAssets > 0 && edges.length > 0,
            title: t("1. SPAN Portunu Bağla veya PCAP Yükle", "1. Connect SPAN Port or Upload PCAP"),
            desc: t(
              "7 endüstriyel protokolde pasif trafik yakala.",
              "Capture passive traffic across 7 OT protocols.",
            ),
            cta: t("7-Protokol DPI Çalıştır ⚡", "Run 7-Protocol DPI ⚡"),
            onClick: () => {
              if (sensors[0]) {
                runLiveDpiMut.mutate(sensors[0].id);
              } else {
                navigate("/sensors");
              }
            },
          },
          {
            step: "02",
            done: totalAssets > 0 && unverifiedCount === 0,
            title: t("2. Keşfedilen Cihazları Doğrula", "2. Verify Discovered OT Devices"),
            desc: t(
              `${verifiedCount}/${totalAssets} varlık doğrulandı (${unverifiedCount} bekliyor).`,
              `${verifiedCount}/${totalAssets} assets verified (${unverifiedCount} pending).`,
            ),
            cta:
              unverifiedCount > 0
                ? t(`✓ ${unverifiedCount} Cihazı Hemen Doğrula`, `✓ Verify ${unverifiedCount} Devices Now`)
                : t("Envanteri Gör →", "View Inventory →"),
            onClick: () => {
              if (unverifiedCount > 0 && canEditAssets) {
                bulkVerifyMut.mutate(undefined);
              } else {
                navigate("/assets");
              }
            },
          },
          {
            step: "03",
            done: edges.length > 0 && approvedFlowsCount === edges.length,
            title: t("3. Baseline Kilitle & Conduit Kuralı Üret", "3. Lock Baseline & Generate Conduit Rules"),
            desc: t(
              `${approvedFlowsCount}/${edges.length} akış baseline onaylı.`,
              `${approvedFlowsCount}/${edges.length} flows baseline approved.`,
            ),
            cta:
              unapprovedFlowsCount > 0
                ? t(`✓ ${unapprovedFlowsCount} Akışı Baseline Kilitle`, `✓ Lock ${unapprovedFlowsCount} Flows as Baseline`)
                : t("Topoloji & Conduit Kuralları →", "Topology & Conduit Rules →"),
            onClick: () => {
              if (unapprovedFlowsCount > 0 && canEditAssets) {
                approveAllBaselineMut.mutate();
              } else {
                navigate("/network");
              }
            },
          },
        ].map((item) => (
          <div
            key={item.step}
            className="flex flex-col justify-between rounded-md border border-zinc-200 bg-zinc-50 p-3 dark:border-white/[0.08] dark:bg-[#18181B]"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold tracking-wider text-sky-400 uppercase">
                  {t(`ADIM ${item.step}`, `STEP ${item.step}`)}
                </span>
                <Badge tone={item.done ? "emerald" : "amber"} dot>
                  {item.done ? t("Tamamlandı", "Completed") : t("Aksiyon Bekliyor", "Action Needed")}
                </Badge>
              </div>
              <div className="mt-1 text-xs font-bold text-[#1C2434]">{item.title}</div>
              <p className="mt-0.5 text-[11px] text-[#64748B]">{item.desc}</p>
            </div>
            <div className="mt-2.5">
              <Button
                size="sm"
                variant={item.done ? "secondary" : "outline"}
                className="w-full"
                onClick={item.onClick}
              >
                {item.cta}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* 1. Satır: 4 Sütunlu Endüstriyel Telemetri KPI Izgarası */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          to="/assets"
          tone="teal"
          label={t("Keşfedilen Toplam Cihaz", "Total Discovered Devices")}
          value={assetsQuery.isLoading ? "…" : totalAssets}
          badge={t(`${verifiedCount} Doğrulandı`, `${verifiedCount} Verified`)}
          badgeTone={unverifiedCount > 0 ? "amber" : "emerald"}
          subtext={t(`${unverifiedCount} doğrulama bekliyor`, `${unverifiedCount} pending verification`)}
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="4" width="20" height="6" rx="1.5" />
              <rect x="2" y="14" width="20" height="6" rx="1.5" />
              <circle cx="6" cy="7" r="1" fill="currentColor" />
              <circle cx="6" cy="17" r="1" fill="currentColor" />
            </svg>
          }
        />

        <StatCard
          to="/risks"
          tone={postureTone}
          label={t("Güvenlik Duruş Skoru", "Security Posture Score")}
          value={postureQuery.isLoading ? "…" : `${postureScore}/100`}
          badge={t(`Derece ${postureGrade}`, `Grade ${postureGrade}`)}
          badgeTone={postureTone}
          subtext={t(
            `Envanter doğrulama: %${verifiedRatioPct}`,
            `Verified inventory: ${verifiedRatioPct}%`,
          )}
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          }
        />

        <StatCard
          to="/risks"
          tone={highCritRisks > 0 ? "red" : "emerald"}
          label={t("Açık Risk Bulguları", "Open Risk Findings")}
          value={risksQuery.isLoading ? "…" : totalOpenRisks}
          badge={
            highCritRisks > 0
              ? t(`${highCritRisks} Yüksek / Kritik`, `${highCritRisks} High / Critical`)
              : t("Kritik Bulgu Yok", "No Critical Risks")
          }
          badgeTone={highCritRisks > 0 ? "red" : "emerald"}
          subtext={t("9 deterministik kural aktif", "9 deterministic rules active")}
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" />
              <line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          }
        />

        <StatCard
          to="/network"
          tone="navy"
          label={t("Gözlemlenen İletişim Akışı", "Observed Network Flows")}
          value={graphQuery.isLoading ? "…" : edges.length}
          badge={t(`${connectedSensors}/${sensors.length} Sensör Aktif`, `${connectedSensors}/${sensors.length} Sensors Online`)}
          badgeTone={crossZoneCount > 0 ? "amber" : "teal"}
          subtext={t(`${approvedFlowsCount} baseline onaylı`, `${approvedFlowsCount} baseline approved`)}
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
            </svg>
          }
        />
      </div>

      {/* 2. Satır: İNTERAKTİF SPAN Telemetri Osiloskopu & İNTERAKTİF Radyal Güvenlik Kadranı */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Sol 7 Sütun: Tıklanabilir & Aksiyon Alınabilir SPAN Osiloskopu ve 7 Protokol Spektrumu */}
        <Card
          className="lg:col-span-7"
          title={t(
            "İnteraktif SPAN Telemetri Osiloskopu & L7 Protokol Kumandası",
            "Interactive SPAN Telemetry Oscilloscope & L7 Protocol Controller",
          )}
          subtitle={t(
            "Bir protokole veya dalga noktasına tıklayarak o protokolün sinyalini izole edin, akışlarını baseline onaylayın veya topolojide açın",
            "Click any protocol box or waveform node to isolate its signal, approve its flows as baseline, or inspect in topology",
          )}
          actions={
            <div className="flex items-center gap-1.5">
              {selectedOscProto !== "ALL" && (
                <Button size="sm" variant="secondary" onClick={() => setSelectedOscProto("ALL")}>
                  {t("Tüm Spektrum", "All Spectrum")}
                </Button>
              )}
              {sensors[0] && canEditAssets && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runLiveDpiMut.isPending}
                  onClick={() => runLiveDpiMut.mutate(sensors[0].id)}
                >
                  {runLiveDpiMut.isPending
                    ? t("Taranıyor…", "Scanning…")
                    : t("⚡ Canlı 7-Protokol DPI Tara", "⚡ Scan 7-Protocol DPI")}
                </Button>
              )}
            </div>
          }
        >
          <div className="rounded-md border border-white/[0.08] bg-[#09090B] p-3.5 text-white">
            {/* Üst Osiloskop Kanal Kontrol Başlığı */}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCh1((v) => !v)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 transition ${
                    showCh1
                      ? "border-sky-500/40 bg-sky-500/10 text-sky-400"
                      : "border-white/[0.08] bg-[#18181B] text-zinc-500"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${showCh1 ? "bg-sky-400" : "bg-zinc-600"}`} />
                  CH1: {selectedOscProto} L7 PAYLOAD
                </button>
                <button
                  type="button"
                  onClick={() => setShowCh2((v) => !v)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2 py-0.5 transition ${
                    showCh2
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                      : "border-white/[0.08] bg-[#18181B] text-zinc-500"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${showCh2 ? "bg-emerald-400" : "bg-zinc-600"}`} />
                  CH2: BASELINE CONDUIT SYNC
                </button>
              </div>
              <span className="text-zinc-400">
                MODE: <strong className="text-sky-300">{currentWave.fcLabel}</strong>
              </span>
            </div>

            {/* Çift Kanallı İnteraktif SVG Osiloskop Dalga Ekranı */}
            <svg viewBox="0 0 680 145" className="h-36 w-full select-none">
              <defs>
                <linearGradient id="osc-sky-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id="osc-emerald-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10B981" stopOpacity="0.2" />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {[25, 55, 85, 115].map((y) => (
                <line
                  key={y}
                  x1="0"
                  y1={y}
                  x2="680"
                  y2={y}
                  stroke="#18181B"
                  strokeWidth="1"
                  strokeDasharray="3,3"
                />
              ))}
              {[68, 136, 204, 272, 340, 408, 476, 544, 612].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="140" stroke="#18181B" strokeWidth="1" />
              ))}

              {showCh2 && (
                <>
                  <path
                    d={`${currentWave.ch2} L 680 140 L 0 140 Z`}
                    fill="url(#osc-emerald-fill)"
                  />
                  <path d={currentWave.ch2} fill="none" stroke="#10B981" strokeWidth="1.8" />
                </>
              )}

              {showCh1 && (
                <>
                  <path
                    d={`${currentWave.ch1} L 680 140 L 0 140 Z`}
                    fill="url(#osc-sky-fill)"
                  />
                  <path d={currentWave.ch1} fill="none" stroke="#38BDF8" strokeWidth="2.4" />
                </>
              )}

              {/* Tıklanabilir Dalga Üzeri L7 Paket Yakalama Noktaları */}
              {[
                { x: 85, y: 58, proto: "MODBUS", label: "MODBUS FC=0x03" },
                { x: 175, y: 48, proto: "S7COMM", label: "S7COMM Setup" },
                { x: 355, y: 44, proto: "ENIP", label: "CIP 0x0063" },
                { x: 535, y: 42, proto: "OPCUA", label: "OPCUA OPN" },
              ].map((pt) => {
                const active = selectedOscProto === pt.proto;
                return (
                  <g
                    key={pt.label}
                    onClick={() =>
                      setSelectedOscProto((cur) => (cur === pt.proto ? "ALL" : pt.proto))
                    }
                    className="cursor-pointer"
                  >
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={active ? "6" : "4.2"}
                      fill={active ? "#38BDF8" : "#09090B"}
                      stroke="#38BDF8"
                      strokeWidth="2"
                    />
                    <rect
                      x={pt.x - 40}
                      y={pt.y - 24}
                      width="82"
                      height="15"
                      rx="3"
                      fill={active ? "#2563EB" : "#111113"}
                      stroke={active ? "#60A5FA" : "rgba(255,255,255,0.16)"}
                    />
                    <text
                      x={pt.x + 1}
                      y={pt.y - 14}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      className="font-mono text-[7.5px] font-bold"
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </svg>

            {/* Tıklanabilir 7 Endüstriyel Protokol Spektrum Butonları */}
            <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-white/[0.08] pt-3 sm:grid-cols-4 xl:grid-cols-7">
              {[
                { proto: "MODBUS", port: ":502" },
                { proto: "S7COMM", port: ":102" },
                { proto: "ENIP", port: ":44818" },
                { proto: "OPCUA", port: ":4840" },
                { proto: "BACNET", port: ":47808" },
                { proto: "DNP3", port: ":20000" },
                { proto: "PROFINET", port: "L2/RT" },
              ].map((item) => {
                const stat = protoStats.get(item.proto);
                const isSeen = Boolean(stat && stat.flows > 0);
                const isSelected = selectedOscProto === item.proto;
                return (
                  <button
                    key={item.proto}
                    type="button"
                    onClick={() =>
                      setSelectedOscProto((cur) => (cur === item.proto ? "ALL" : item.proto))
                    }
                    className={`cursor-pointer rounded-md border px-2.5 py-1.5 text-left font-mono text-[10px] transition ${
                      isSelected
                        ? "border-blue-500 bg-blue-600/20 text-white ring-1 ring-blue-500/40"
                        : isSeen
                          ? "border-emerald-500/25 bg-emerald-500/[0.07] text-zinc-200 hover:border-emerald-500/50"
                          : "border-white/[0.08] bg-[#111113] text-zinc-400 hover:border-white/[0.2]"
                    }`}
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span>{item.proto}</span>
                      <span className="text-[9px] opacity-75">{item.port}</span>
                    </div>
                    <div className="mt-0.5 text-[9px] text-emerald-400 tabular-nums">
                      {isSeen
                        ? `${stat!.flows}f · ${stat!.conns}s`
                        : t("Seç / İzle", "Select")}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Seçili Protokol İçin Doğrudan İşlem Çubuğu (Action Bar) */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#111113] px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                <span className="rounded border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                  {selectedOscProto}
                </span>
                <span className="text-zinc-300 tabular-nums">
                  {t(
                    `${selectedOscEdges.length} aktif akış · ${selectedOscUnapproved} baseline onayı bekliyor`,
                    `${selectedOscEdges.length} active flows · ${selectedOscUnapproved} pending baseline approval`,
                  )}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {canEditAssets && selectedOscUnapproved > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={approveProtoFlowsMut.isPending || approveAllBaselineMut.isPending}
                    onClick={() => {
                      if (selectedOscProto === "ALL") {
                        approveAllBaselineMut.mutate();
                      } else {
                        approveProtoFlowsMut.mutate(selectedOscProto);
                      }
                    }}
                  >
                    {t(
                      `✓ ${selectedOscProto === "ALL" ? "Tümünü" : selectedOscProto} Baseline Onayla (${selectedOscUnapproved})`,
                      `✓ Approve ${selectedOscProto} Baseline (${selectedOscUnapproved})`,
                    )}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    navigate(
                      selectedOscProto === "ALL"
                        ? "/network"
                        : `/network?protocol=${encodeURIComponent(selectedOscProto.toLowerCase())}`,
                    )
                  }
                >
                  {t("Topolojide Aç →", "Open in Topology →")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => navigate("/sensors")}
                >
                  {t("Canlı Log Tablosu →", "Live Log Table →")}
                </Button>
              </div>
            </div>
          </div>
        </Card>

        {/* Sağ 5 Sütun: İNTERAKTİF Radyal Güvenlik Duruş Kadranı, Tek Tıkla İyileştirme & What-If Simülatörü */}
        <Card
          className="lg:col-span-5"
          title={t(
            "İnteraktif OT Güvenlik Duruşu & Tek Tıkla İyileştirme",
            "Interactive OT Security Posture & 1-Click Remediation",
          )}
          subtitle={t(
            "Her eksenin yanındaki aksiyon butonuyla bulguları anında iyileştirin; üzerine gelerek tahmini skor artışını (What-If) görün",
            "Remediate findings directly via each pillar's action button; hover to preview projected score gain (What-If)",
          )}
          actions={
            <Badge tone={whatIfBonus > 0 ? "teal" : postureTone} dot>
              {whatIfBonus > 0
                ? t(`Simülasyon: +${whatIfBonus} Puan`, `What-If: +${whatIfBonus} Pts`)
                : t(`Derece ${postureGrade}`, `Grade ${postureGrade}`)}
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
                  stroke={gaugeStrokeColor}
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
                  {displayedScore}/100
                </text>
                <text
                  x="80"
                  y="92"
                  textAnchor="middle"
                  fill={gaugeStrokeColor}
                  className="font-mono text-[9.5px] font-bold uppercase"
                >
                  {whatIfBonus > 0
                    ? t(`TAHMİNİ DERECE ${postureGrade} (+${whatIfBonus})`, `PROJECTED GRADE ${postureGrade} (+${whatIfBonus})`)
                    : t(`DERECE ${postureGrade} · OT SKOR`, `GRADE ${postureGrade} · OT SCORE`)}
                </text>
              </svg>

              {whatIfLabel ? (
                <div className="mt-1 w-full rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-center font-mono text-[10px] text-sky-300">
                  {whatIfLabel}
                </div>
              ) : (
                <div className="mt-1 w-full rounded-md border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-center text-[11px] dark:border-white/[0.08] dark:bg-[#18181B]">
                  <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                    <span>{t("Hedef Duruş Eşiği (Politika)", "Target Posture Threshold")}</span>
                    <strong className="text-sky-400 tabular-nums">{targetBaselineThreshold}/100</strong>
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
                  color: "from-[#2563EB] to-[#38BDF8]",
                  bonus: unverifiedCount > 0 ? 28 : 0,
                  whatIfText: t("Tüm cihazları doğrulamak skoru +28 artırır", "Verifying all assets boosts score by +28"),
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
                  color: "from-[#6366F1] to-[#38BDF8]",
                  bonus: unapprovedFlowsCount > 0 ? 32 : 0,
                  whatIfText: t("Akışları baseline kilitlemek skoru +32 artırır", "Locking baseline flows boosts score by +32"),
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
                  label: t("3. ICS-CERT / Firmware Hijyeni", "3. ICS-CERT / Firmware Hygiene"),
                  pct: cveHygienePct,
                  color: "from-[#059669] to-[#34D399]",
                  bonus: openCveFindings.length > 0 ? 22 : 0,
                  whatIfText: t("CVE yamalarını uygulamak skoru +22 artırır", "Patching CVE findings boosts score by +22"),
                  actionLabel:
                    openCveFindings.length > 0
                      ? t(`✓ ${openCveFindings.length} CVE Çöz`, `✓ Patch ${openCveFindings.length} CVE`)
                      : t("Temiz", "Clean"),
                  disabled: openCveFindings.length === 0 || !canEditAssets || remediateRuleMut.isPending,
                  onAction: () =>
                    remediateRuleMut.mutate({
                      ruleKey: "KNOWN_VULNERABILITY",
                      note: t("Dashboard üzerinden firmware yaması doğrulandı", "Firmware patch verified via Dashboard"),
                    }),
                },
                {
                  key: "remote",
                  label: t("4. Uzaktan Erişim İzolasyonu", "4. Remote Access Isolation"),
                  pct: remoteAccessCleanPct,
                  color:
                    remoteAccessCleanPct >= 80
                      ? "from-[#059669] to-[#34D399]"
                      : "from-[#E11D48] to-[#FB7185]",
                  bonus: openRemoteFindings.length > 0 ? 18 : 0,
                  whatIfText: t("Onaysız RDP/SSH erişimini kapatmak +18 artırır", "Isolating unapproved RDP/SSH boosts +18"),
                  actionLabel:
                    openRemoteFindings.length > 0
                      ? t(`✓ ${openRemoteFindings.length} RDP İzole Et`, `✓ Isolate ${openRemoteFindings.length} RDP`)
                      : t("İzole", "Isolated"),
                  disabled:
                    openRemoteFindings.length === 0 || !canEditAssets || remediateRuleMut.isPending,
                  onAction: () =>
                    remediateRuleMut.mutate({
                      ruleKey: "UNAPPROVED_REMOTE_PATH",
                      note: t("Onaysız uzaktan erişim (RDP/SSH) güvenlik duvarında kapatıldı", "Unapproved remote path isolated at firewall"),
                    }),
                },
              ].map((pillar) => (
                <div
                  key={pillar.key}
                  onMouseEnter={() => {
                    if (pillar.bonus > 0) {
                      setWhatIfBonus(pillar.bonus);
                      setWhatIfLabel(pillar.whatIfText);
                    }
                  }}
                  onMouseLeave={() => {
                    setWhatIfBonus(0);
                    setWhatIfLabel(null);
                  }}
                  className="rounded-md border border-transparent p-1 transition hover:border-white/[0.08] hover:bg-[#18181B]/50"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#1C2434]">{pillar.label}</span>
                    <span className="shrink-0 font-mono font-bold text-[#1C2434] tabular-nums">
                      %{pillar.pct}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-[#18181B]">
                      <div
                        className={`h-full rounded-full bg-gradient-to-r ${pillar.color} transition-all duration-300`}
                        style={{ width: `${Math.max(6, pillar.pct)}%` }}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={pillar.disabled}
                      onClick={pillar.onAction}
                      className={`shrink-0 cursor-pointer rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition disabled:cursor-default disabled:opacity-50 ${
                        pillar.disabled
                          ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                          : "border-white/[0.14] bg-[#18181B] text-zinc-200 hover:border-blue-500 hover:bg-blue-600 hover:text-white"
                      }`}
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
              <Link to="/assets" className="text-xs font-semibold text-blue-500 hover:underline">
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
                border: "border-t-sky-500",
                textCol: "text-sky-500",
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
                      ? "border-blue-500 bg-blue-600/10 ring-1 ring-blue-500/40"
                      : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 dark:border-white/[0.08] dark:bg-[#18181B] dark:hover:border-white/[0.18]"
                  }`}
                >
                  <div className="flex w-full items-start justify-between gap-2">
                    <div>
                      <div className={`font-mono text-[10px] font-bold tracking-wider uppercase ${tier.textCol}`}>
                        {tier.code}
                      </div>
                      <div className="mt-1.5 font-mono text-2xl font-bold text-[#1C2434] tabular-nums">
                        {tier.count}
                      </div>
                    </div>
                    <DeviceHardwareThumb
                      assetType={tier.type}
                      vendor={tier.vendor}
                      isVerified={tier.verified}
                    />
                  </div>
                  <div className="mt-2 w-full border-t border-zinc-200 pt-2 dark:border-white/[0.08]">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#1C2434]">
                      <span>{tier.title}</span>
                      <span className="font-mono text-[10px] text-sky-400">
                        {isSelected ? "▴" : "▾"}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-[#64748B]">{tier.protoHint}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Seçili Purdue Katmanı veya Üretici İçin Satır İçi Cihaz İşlem Tezgahı (Inline Workbench) */}
          {(activePurdueTier || activeVendorFilter) && (
            <div className="mt-4 overflow-hidden rounded-md border border-blue-500/30 bg-[#09090B]">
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
                          assetType={a.asset_type}
                          vendor={a.vendor}
                          isVerified={a.is_verified}
                          criticality={a.criticality}
                        />
                        <div>
                          <div className="font-semibold text-zinc-100">
                            {a.name || a.model || a.hostname || a.ip_address || "OT Node"}
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400 tabular-nums">
                            {a.ip_address ?? "—"} · {ASSET_TYPE_LABEL[a.asset_type]} ·{" "}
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
              <span className="font-semibold text-[#1C2434]">
                {t(
                  "Donanım Üreticisi Dağılımı (Cihazları Açmak İçin Çubuğa Tıklayın)",
                  "Hardware Vendor Distribution (Click Any Bar to Inspect Devices)",
                )}
              </span>
              <span className="text-[#64748B]">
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
                          ? "border-blue-500/60 bg-blue-600/10"
                          : "border-transparent hover:border-white/[0.08] hover:bg-[#18181B]/60"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[#1C2434]">{vendorName}</span>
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
                          <span className="font-mono font-semibold text-[#1C2434] tabular-nums">
                            {t(`${meta.count} cihaz ▾`, `${meta.count} devices ▾`)}
                          </span>
                        </div>
                      </div>
                      <div className="mt-1.5 h-2 w-full rounded-full bg-zinc-200 dark:bg-[#18181B]">
                        <div
                          className={`h-2 rounded-full ${
                            meta.unverified
                              ? "bg-gradient-to-r from-amber-500 to-amber-400"
                              : "bg-gradient-to-r from-[#2563EB] to-[#06B6D4]"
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
                  <span className="font-mono text-xl font-bold text-[#1C2434] tabular-nums">
                    {activeDonutStat ? activeDonutStat.flows : totalProtoFlows}
                  </span>
                  <span className="font-mono text-[9.5px] font-bold tracking-wider text-sky-400 uppercase">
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
                        setSelectedOscProto(PROTO_WAVEFORMS[proto] ? proto : "ALL");
                      }}
                      className={`flex cursor-pointer items-center justify-between rounded px-2 py-2 transition ${
                        isRowSelected ? "bg-zinc-100 dark:bg-[#18181B]" : "hover:bg-zinc-50 dark:hover:bg-[#16161A]"
                      }`}
                    >
                      <span className="flex items-center gap-2 font-mono font-semibold text-[#1C2434]">
                        <span
                          className="h-2.5 w-2.5 rounded-xs"
                          style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                        />
                        <ProtocolBadge
                          protocol={proto}
                          confidence={stat.isHint ? "port_hint" : "observed"}
                        />
                      </span>
                      <span className="font-mono text-[#64748B] tabular-nums">
                        {t(
                          `${stat.flows} akış`,
                          `${stat.flows} ${stat.flows === 1 ? "flow" : "flows"}`,
                        )}{" "}
                        (<strong className="text-[#1C2434]">{pct}%</strong>)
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
            <Link to="/risks" className="text-xs font-semibold text-blue-500 hover:underline">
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
                <thead className="border-b border-[#E2E8F0] bg-[#F7F9FC] text-[11px] font-semibold text-[#64748B] uppercase">
                  <tr>
                    <th className="px-5 py-3">{t("Bulgu & Kural", "Finding & Rule")}</th>
                    <th className="px-4 py-3">{t("Etkilenen Cihaz", "Affected Device")}</th>
                    <th className="px-4 py-3">{t("Puan / Seviye", "Score / Severity")}</th>
                    <th className="px-5 py-3 text-right">{t("İşlem", "Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {risks.slice(0, 6).map((r) => (
                    <tr key={r.id} className="hover:bg-[#F8FAFC]">
                      <td className="px-5 py-3">
                        <div className="font-semibold text-[#1C2434]">{r.title}</div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#64748B]">
                          <span>{r.evidence.rule_id ?? r.rule_key}</span>
                          <span>·</span>
                          <span>
                            {t("Güven", "Confidence")}: %{Math.round(r.confidence * 100)}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDrawerAssetId(r.asset_id)}
                          className="cursor-pointer font-semibold text-sky-400 hover:underline"
                        >
                          {r.asset_ip ?? r.asset_name ?? "—"}
                        </button>
                        {r.asset_name && r.asset_name !== r.asset_ip && (
                          <div className="max-w-[160px] truncate font-sans text-[11px] text-[#64748B]" title={r.asset_name}>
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
                          <Link to="/risks">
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
              <Link to="/settings" className="text-xs font-semibold text-blue-500 hover:underline">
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
                          <div className="text-xs font-semibold text-[#1C2434]">{site.name}</div>
                          <div className="text-[11px] text-[#64748B]">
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
                              className="inline-flex items-center gap-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] text-[#1C2434] hover:border-blue-500/50"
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
                        <span className="truncate text-[11px] text-[#64748B]">
                          {formatAuditTarget(log.target_type)}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#64748B] tabular-nums">
                      {formatDate(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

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
            ? `${ASSET_TYPE_LABEL[drawerAssetQuery.data.asset_type]} · ${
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
              vendor={drawerAssetQuery.data.vendor}
              model={drawerAssetQuery.data.model}
              firmware={drawerAssetQuery.data.firmware_version}
              serial={drawerAssetQuery.data.serial_number}
              purdueLevel={drawerAssetQuery.data.purdue_level}
              isVerified={drawerAssetQuery.data.is_verified}
              criticality={drawerAssetQuery.data.criticality}
              protocols={drawerAssetQuery.data.observed_protocols ?? []}
              activePorts={drawerAssetQuery.data.communications
                .filter((c) => c.target_port !== null)
                .map((c) => ({
                  port: c.target_port!,
                  proto: c.protocol.replace(/\?+$/, "").toUpperCase(),
                  direction: c.direction,
                }))}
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
                      <span className="text-sky-400">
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
