import { useDemoPresence, useEvidenceScope } from "../hooks/useEvidenceScope";
import { OperationalEmpty } from "../components/OperationalEmpty";
import { deviceTypeLabel } from "../components/assetTaxonomy";
import { DeviceTypeOptions } from "../components/DeviceTypeOptions";
import type { EvidenceScope } from "../types/api";
import { evidenceScopeLabel, evidenceScopes } from "../utils/telemetryStatus";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  CRITICALITY_LABEL,
  CriticalityBadge,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  StatCard,
  formatDate,
} from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { bi, useLang } from "../i18n";
import { api, apiDownload } from "../services/api";
import { downloadCsvFile } from "../utils/download";
import type {
  Criticality,
  ReportSummary,
  RiskRuleKey,
  RiskStatus,
  SiemPushOut,
  Site,
  Zone,
} from "../types/api";

const RULE_LABELS: Record<RiskRuleKey, string> = bi({
  NEW_ASSET: ["Yeni / Doğrulanmamış Cihaz", "New / Unverified Device"],
  UNKNOWN_OT_ASSET: ["Doğrulanmamış OT Cihazı", "Unverified OT Device"],
  UNEXPECTED_COMMUNICATION: ["Beklenmeyen İletişim", "Unexpected Communication"],
  UNAPPROVED_REMOTE_PATH: ["Onaysız Uzaktan Erişim", "Unapproved Remote Access"],
  KNOWN_VULNERABILITY: ["Doğrulanmış Zafiyet (CVE)", "Verified Vulnerability (CVE)"],
  ASSET_NOT_SEEN: ["Uzun Süredir Gözlemlenmeyen Cihaz", "Device Not Seen Recently"],
  PURDUE_VIOLATION: ["Purdue Katman Atlama İhlali (L3→L1)", "Purdue Layer Bypass (L3→L1)"],
  CLEARTEXT_OT_ADMIN: ["Şifresiz OT Yönetim Protokolü", "Cleartext OT Admin Protocol"],
  DANGEROUS_OT_COMMAND: ["Kritik OT Yazma/Durdurma Komutu", "Dangerous OT Write/Stop Command"],
});

const STATUS_LABELS: Record<RiskStatus, string> = bi({
  open: ["Açık", "Open"],
  investigating: ["İnceleniyor", "Investigating"],
  accepted: ["Kabul Edildi", "Accepted"],
  resolved: ["Çözüldü", "Resolved"],
  false_positive: ["Yanlış Alarm", "False Positive"],
});

export default function ReportsPage() {
  const { activeOrg, canAdmin } = useAuth();
  const { t } = useLang();
  const [siteId, setSiteId] = useState("");
  const { scope, selectScope } = useEvidenceScope();

  // Canlı SIEM Syslog / Webhook iletimi
  const [siemMode, setSiemMode] = useState<"udp_syslog" | "webhook">("udp_syslog");
  const [syslogHost, setSyslogHost] = useState("127.0.0.1");
  const [syslogPort, setSyslogPort] = useState("514");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [siemPushResult, setSiemPushResult] = useState<SiemPushOut | null>(null);

  const pushSiemMut = useMutation({
    mutationFn: () =>
      api<SiemPushOut>("/reports/push-siem", {
        method: "POST",
        body:
          siemMode === "udp_syslog"
            ? { mode: "udp_syslog", syslog_host: syslogHost.trim(), syslog_port: Number(syslogPort) || 514 }
            : { mode: "webhook", webhook_url: webhookUrl.trim() },
      }),
    onSuccess: (res) => setSiemPushResult(res),
  });

  // Cihaz Envanteri raporu filtreleri
  const [invZoneId, setInvZoneId] = useState("");
  const [invCriticality, setInvCriticality] = useState("");
  const [invVerified, setInvVerified] = useState("");
  const [invDeviceType, setInvDeviceType] = useState("");

  // Risk raporu filtreleri
  const [riskStatus, setRiskStatus] = useState("");
  const [riskSeverity, setRiskSeverity] = useState("");
  const [riskRuleKey, setRiskRuleKey] = useState("");

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [downloadErr, setDownloadErr] = useState<unknown>(null);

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

  const summaryQuery = useQuery({
    queryKey: ["report-summary", activeOrg?.id, siteId, scope],
    queryFn: () =>
      api<ReportSummary>(`/reports/summary?scope=${scope}${siteId ? `&site_id=${encodeURIComponent(siteId)}` : ""}`),
    enabled: !!activeOrg,
  });

  const operationalEmpty = scope === "sensor" && summaryQuery.isSuccess && summaryQuery.data.assets.total === 0
    && summaryQuery.data.risks.total === 0 && summaryQuery.data.communications.total_flows === 0;
  const hasDemo = useDemoPresence(activeOrg?.id, "assets", operationalEmpty, siteId);
  const sites = sitesQuery.data ?? [];
  const allZones = zonesQuery.data ?? [];
  const filteredZones = siteId ? allZones.filter((z) => z.site_id === siteId) : allZones;
  const s = summaryQuery.data;

  function buildInventoryQuery(format: "csv" | "pdf"): string {
    const p = new URLSearchParams();
    p.set("format", format);
    p.set("scope", scope);
    p.set("include_intelligence", "true");
    if (invDeviceType) p.set("device_type", invDeviceType);
    if (siteId) p.set("site_id", siteId);
    if (invZoneId) p.set("zone_id", invZoneId);
    if (invCriticality) p.set("criticality", invCriticality);
    if (invVerified === "true") p.set("is_verified", "true");
    if (invVerified === "false") p.set("is_verified", "false");
    const qs = p.toString();
    return qs ? `?${qs}` : "";
  }

  function buildRisksQuery(): string {
    const p = new URLSearchParams();
    p.set("scope", scope);
    if (siteId) p.set("site_id", siteId);
    if (riskStatus) p.set("status", riskStatus);
    if (riskSeverity) p.set("severity", riskSeverity);
    if (riskRuleKey) p.set("rule_key", riskRuleKey);
    const qs = p.toString();
    return qs ? `?${qs}` : "";
  }

  async function handleDownload(key: string, path: string, fallbackFilename: string) {
    setBusyKey(key);
    setDownloadErr(null);
    try {
      await apiDownload(path, fallbackFilename);
    } catch (err) {
      setDownloadErr(err);
    } finally {
      setBusyKey(null);
    }
  }

  const complianceRows = (s?.iec62443?.requirements ?? []).map((fr) => ({
    code: fr.code,
    title: t(fr.title_tr, fr.title_en),
    score: fr.score,
    formula: fr.formula,
    detail: t(fr.evidence_tr, fr.evidence_en),
  }));

  function handleExportComplianceCsv() {
    if (!s || complianceRows.length === 0) return;
    downloadCsvFile(
      "factoryguard-iec62443-matrix.csv",
      [
        "Requirement",
        "Control Domain",
        "Readiness (%)",
        "Indicator",
        "Formula",
        "Evidence Summary",
        "Site Scope",
        "Generated At",
      ],
      complianceRows.map((fr) => [
        fr.code,
        fr.title,
        fr.score ?? "",
        fr.score == null ? "UNAVAILABLE" : fr.score >= 80 ? "STRONG_READINESS" : fr.score >= 50 ? "PARTIAL_READINESS" : "GAP_DETECTED",
        fr.formula,
        fr.detail,
        s.site_name ?? "All Sites",
        s.generated_at,
      ]),
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={t("Raporlar & SIEM", "Reports & SIEM")}
        title={t("Kurumsal Denetim Raporları & SIEM Dışa Aktarım", "Enterprise Audit Reports & SIEM Export")}
        subtitle={t(
          "ISO/IEC 62443 denetimleri için PDF/CSV envanter raporları, açıklanabilir risk çıktıları ve SIEM CEF akışı",
          "PDF/CSV inventory reports, explainable risk exports and SIEM CEF feeds for ISO/IEC 62443 audits",
        )}
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="outline"
              onClick={() => window.print()}
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              <span>{t("Yönetici & IEC 62443 Özetini Yazdır", "Print Executive & IEC 62443 Brief")}</span>
            </Button>
            <Select aria-label={t("Veri kapsamı", "Evidence scope")} value={scope} onChange={e => selectScope(e.target.value as EvidenceScope)}>
              {evidenceScopes.map(value => <option key={value} value={value}>{evidenceScopeLabel(value, t)}</option>)}
            </Select>
            <div className="w-56">
              <Select
                aria-label={t("Fabrika kapsamı", "Site scope")}
                value={siteId}
                onChange={(e) => {
                  setSiteId(e.target.value);
                  setInvZoneId("");
                }}
              >
                <option value="">{t("Tüm Fabrikalar", "All Sites")}</option>
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        }
      />

      <ErrorBox error={downloadErr || summaryQuery.error} />
      {summaryQuery.isLoading && <p role="status">{t("Rapor yükleniyor…", "Loading report…")}</p>}
      {operationalEmpty && <OperationalEmpty hasDemo={hasDemo} onDemo={() => selectScope("demo")} />}

      {/* 4 TailAdmin StatCard — Canlı Yönetici Özeti */}
      {s && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={t("Rapor Kapsamındaki Varlık", "Assets in Report Scope")}
            animateValue={false}
            value={s.assets.total}
            hint={t(
              `Doğrulanan: ${s.assets.verified} · Bekleyen: ${s.assets.unverified} · Endüstriyel: ${s.assets.industrial}`,
              `Verified: ${s.assets.verified} · Pending: ${s.assets.unverified} · Industrial: ${s.assets.industrial}`,
            )}
            tone="teal"
            badge={{
              text: s.site_name ?? t("Tüm Tesisler", "All Sites"),
              tone: "teal",
            }}
            icon={
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <rect x="2" y="4" width="20" height="6" rx="1.5" />
                <rect x="2" y="14" width="20" height="6" rx="1.5" />
              </svg>
            }
          />

          <StatCard
            label={t("Kritik / Yüksek Riskler", "Critical / High Risks")}
            value={
              (s.risks.by_severity.critical ?? 0) + (s.risks.by_severity.high ?? 0)
            }
            hint={t(
              `Kritik: ${s.risks.by_severity.critical ?? 0} · Yüksek: ${s.risks.by_severity.high ?? 0}`,
              `Critical: ${s.risks.by_severity.critical ?? 0} · High: ${s.risks.by_severity.high ?? 0}`,
            )}
            tone={
              (s.risks.by_severity.critical ?? 0) + (s.risks.by_severity.high ?? 0) > 0
                ? "red"
                : "emerald"
            }
            icon={
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              </svg>
            }
          />

          <StatCard
            label={t("Açık Risk Bulgusu", "Open Risk Findings")}
            value={s.risks.open_total}
            hint={t(
              `Toplam kayıt: ${s.risks.total} · Maks puan: ${s.risks.max_score}`,
              `Total findings: ${s.risks.total} · Max score: ${s.risks.max_score}`,
            )}
            tone="amber"
            icon={
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
              </svg>
            }
          />

          <StatCard
            label={t("Kayıtlı İletişim Akışları", "Recorded Network Flows")}
            value={s.communications.total_flows}
            hint={t(
              `${s.sensors.active}/${s.sensors.total} aktif sensör`,
              `${s.sensors.active}/${s.sensors.total} active sensors`,
            )}
            tone="navy"
            badge={{ text: t("SIEM CEF Hazır", "SIEM CEF Ready"), tone: "teal" }}
            icon={
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="6" cy="6" r="3" />
                <circle cx="18" cy="6" r="3" />
                <circle cx="12" cy="18" r="3" />
              </svg>
            }
          />
        </div>
      )}

      {/* Rapor İndirme Kartları */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card
          title={t("1. OT Cihaz Envanteri Raporu (CSV / PDF)", "1. OT Device Inventory Report (CSV / PDF)")}
          subtitle={t(
            "Keşfedilen varlıkları bölge, Purdue katmanı, üretici, protokol ve doğrulama durumuyla dışa aktarın",
            "Export discovered assets with zone, Purdue level, vendor, protocol and verification status",
          )}
          actions={<Badge tone="teal">{t("ISO/IEC 62443 Envanter", "ISO/IEC 62443 Inventory")}</Badge>}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t("Bölge", "Zone")}>
              <Select value={invZoneId} onChange={(e) => setInvZoneId(e.target.value)}>
                <option value="">{t("Tüm Bölgeler", "All Zones")}</option>
                {filteredZones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Kritiklik", "Criticality")}>
              <Select
                value={invCriticality}
                onChange={(e) => setInvCriticality(e.target.value)}
              >
                <option value="">{t("Tümü", "All")}</option>
                <option value="critical">{CRITICALITY_LABEL.critical}</option>
                <option value="high">{CRITICALITY_LABEL.high}</option>
                <option value="medium">{CRITICALITY_LABEL.medium}</option>
                <option value="low">{CRITICALITY_LABEL.low}</option>
              </Select>
            </Field>
            <Field label={t("Doğrulama", "Verification")}>
              <Select value={invVerified} onChange={(e) => setInvVerified(e.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                <option value="true">{t("Doğrulanmış", "Verified")}</option>
                <option value="false">{t("Doğrulanmamış", "Unverified")}</option>
              </Select>
            </Field>
            <Field label={t("Cihaz türü", "Device type")}>
              <Select value={invDeviceType} onChange={e => setInvDeviceType(e.target.value)}>
                <option value="">{t("Tüm türler", "All types")}</option>
                <DeviceTypeOptions />
              </Select>
            </Field>
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5 border-t border-fg-border pt-4">
            <Button
              variant="primary"
              disabled={busyKey !== null}
              onClick={() =>
                handleDownload(
                  "inv-pdf",
                  `/reports/inventory${buildInventoryQuery("pdf")}`,
                  "factoryguard-inventory.pdf",
                )
              }
            >
              {busyKey === "inv-pdf"
                ? t("Hazırlanıyor…", "Generating…")
                : t("Envanter PDF İndir", "Download Inventory PDF")}
            </Button>
            <Button
              variant="secondary"
              disabled={busyKey !== null}
              onClick={() =>
                handleDownload(
                  "inv-csv",
                  `/reports/inventory${buildInventoryQuery("csv")}`,
                  "factoryguard-inventory.csv",
                )
              }
            >
              {busyKey === "inv-csv"
                ? t("Hazırlanıyor…", "Generating…")
                : t("Envanter CSV İndir", "Download Inventory CSV")}
            </Button>
          </div>
        </Card>

        <Card
          title={t("2. Açıklanabilir Risk & SIEM Raporu (PDF / CSV / CEF)", "2. Explainable Risk & SIEM Report (PDF / CSV / CEF)")}
          subtitle={t(
            "Yönetici özeti, bulgu kanıtları, çözüm önerileri ve kurumsal SIEM sistemleri için CEF çıktısı",
            "Executive summary, finding evidence, remediation steps and CEF export for enterprise SIEMs",
          )}
          actions={<Badge tone="navy">{t("SIEM & Denetim", "SIEM & Audit")}</Badge>}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t("Durum", "Status")}>
              <Select value={riskStatus} onChange={(e) => setRiskStatus(e.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                {(Object.keys(STATUS_LABELS) as RiskStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABELS[st]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Önem Derecesi", "Severity")}>
              <Select value={riskSeverity} onChange={(e) => setRiskSeverity(e.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                <option value="critical">{CRITICALITY_LABEL.critical}</option>
                <option value="high">{CRITICALITY_LABEL.high}</option>
                <option value="medium">{CRITICALITY_LABEL.medium}</option>
                <option value="low">{CRITICALITY_LABEL.low}</option>
              </Select>
            </Field>
            <Field label={t("Kural", "Rule")}>
              <Select value={riskRuleKey} onChange={(e) => setRiskRuleKey(e.target.value)}>
                <option value="">{t("Tüm Kurallar", "All Rules")}</option>
                {(Object.keys(RULE_LABELS) as RiskRuleKey[]).map((rk) => (
                  <option key={rk} value={rk}>
                    {RULE_LABELS[rk]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <div className="mt-5 flex flex-wrap gap-2.5 border-t border-fg-border pt-4">
            <Button
              variant="primary"
              disabled={busyKey !== null}
              onClick={() =>
                handleDownload(
                  "risk-pdf",
                  `/reports/risks.pdf${buildRisksQuery()}`,
                  "factoryguard-risks.pdf",
                )
              }
            >
              {busyKey === "risk-pdf"
                ? t("Hazırlanıyor…", "Generating…")
                : t("Risk Raporu PDF İndir", "Download Risk PDF")}
            </Button>
            <Button
              variant="secondary"
              disabled={busyKey !== null}
              onClick={() =>
                handleDownload(
                  "risk-csv",
                  `/reports/risks.csv${buildRisksQuery()}`,
                  "factoryguard-risks.csv",
                )
              }
            >
              {busyKey === "risk-csv"
                ? t("Hazırlanıyor…", "Generating…")
                : t("Risk Bulguları CSV İndir", "Download Risk CSV")}
            </Button>
            <Button
              variant="outline"
              disabled={busyKey !== null}
              onClick={() =>
                handleDownload(
                  "risk-cef",
                  `/reports/risks.cef${buildRisksQuery()}`,
                  "factoryguard-risks.cef",
                )
              }
            >
              {busyKey === "risk-cef"
                ? t("Hazırlanıyor…", "Generating…")
                : t("SIEM (CEF) Dışa Aktar", "Export SIEM (CEF)")}
            </Button>
          </div>

          {canAdmin && (
            <div className="mt-4 rounded-md border border-zinc-200 bg-zinc-50/70 p-3 dark:border-white/[0.08] dark:bg-[#18181B]">
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                <span>
                  {t(
                    "Canlı SIEM İletimi (RFC 5424 UDP Syslog + CEF / JSON Webhook)",
                    "Live SIEM Push (RFC 5424 UDP Syslog + CEF / JSON Webhook)",
                  )}
                </span>
                <Badge tone="teal">RFC 5424 · CEF:0</Badge>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <Select
                  aria-label="SIEM Transport"
                  value={siemMode}
                  onChange={(e) => setSiemMode(e.target.value as "udp_syslog" | "webhook")}
                >
                  <option value="udp_syslog">UDP Syslog (CEF)</option>
                  <option value="webhook">HTTPS Webhook (JSON)</option>
                </Select>
                {siemMode === "udp_syslog" ? (
                  <>
                    <Input
                      placeholder="127.0.0.1"
                      value={syslogHost}
                      onChange={(e) => setSyslogHost(e.target.value)}
                      className="font-mono"
                    />
                    <Input
                      placeholder="514"
                      value={syslogPort}
                      onChange={(e) => setSyslogPort(e.target.value)}
                      className="font-mono"
                    />
                  </>
                ) : (
                  <div className="sm:col-span-2">
                    <Input
                      placeholder="https://siem.fabrika.local/api/ot-cef"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  disabled={pushSiemMut.isPending}
                  onClick={() => pushSiemMut.mutate()}
                >
                  {pushSiemMut.isPending
                    ? t("İletiliyor…", "Pushing…")
                    : t("SIEM'e Canlı Gönder", "Push Live to SIEM")}
                </Button>
              </div>
              {siemPushResult && (
                <div className="mt-2 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                  ✓ {siemPushResult.events_pushed} CEF {t("olayı iletildi →", "events pushed →")}{" "}
                  {siemPushResult.target}
                </div>
              )}
              <ErrorBox error={pushSiemMut.error} />
            </div>
          )}
        </Card>
      </div>

      {/* IEC 62443-3-3 & NIST SP 800-82 Endüstriyel Uyumluluk Matrisi (FR1–FR7) */}
      {s && (
        <Card
          title={t(
            "IEC 62443-3-3 ve NIST SP 800-82 bağlamında pasif hazırlık göstergeleri",
            "Passive readiness indicators with IEC 62443-3-3 and NIST SP 800-82 context",
          )}
          subtitle={t(
            "Canlı fabrika envanteri, ağ segmentasyonu ve açık risk bulgularına göre 7 Temel Gereksinim (Foundational Requirements) değerlendirmesi",
            "Live assessment of the 7 Foundational Requirements based on plant inventory, network segmentation and open risk findings",
          )}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                tone={s.iec62443?.overall_readiness_pct == null ? "slate"
                  : s.iec62443.overall_readiness_pct >= 80 ? "emerald" : "amber"}
                dot
              >
                {s.iec62443?.overall_readiness_pct == null
                  ? t("Hazırlık puanı hesaplanamadı", "Readiness score unavailable")
                  : t(
                      `Pasif Hazırlık Göstergesi: %${s.iec62443.overall_readiness_pct} (FR1–FR7 Ort.)`,
                      `Passive Readiness Indicator: ${s.iec62443.overall_readiness_pct}% (FR1–FR7 Avg)`,
                    )}
              </Badge>
              <Button size="sm" variant="secondary" onClick={handleExportComplianceCsv}>
                {t("↓ Matrisi CSV İndir", "↓ Export Matrix CSV")}
              </Button>
            </div>
          }
        >
          {s.iec62443 && (
            <div className="mb-3 rounded-[6px] border border-zinc-200 bg-zinc-50 px-3 py-2 text-[11px] text-zinc-600 dark:border-white/[0.08] dark:bg-[#18181B] dark:text-zinc-400">
              {t(s.iec62443.disclaimer_tr, s.iec62443.disclaimer_en)}
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {complianceRows.map((fr) => {
              const toneColor =
                fr.score == null ? "border-t-slate-400 text-slate-500" : fr.score >= 80
                  ? "border-t-emerald-500 text-emerald-600 dark:text-emerald-400"
                  : fr.score >= 50
                    ? "border-t-amber-500 text-amber-600 dark:text-amber-400"
                    : "border-t-rose-500 text-rose-600 dark:text-rose-400";
              return (
                <div
                  key={fr.code}
                  title={fr.formula}
                  className={`rounded-[6px] border border-fg-border border-t-2 bg-fg-elevated p-4 dark:border-fg-border dark:bg-fg-elevated ${toneColor}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-bold uppercase">{fr.code}</span>
                    <span className="font-mono text-sm font-bold">{fr.score == null ? "—" : t(`%${fr.score}`, `${fr.score}%`)}</span>
                  </div>
                  <div className="mt-1 text-xs font-bold text-fg-text">{fr.title}</div>
                  <p className="mt-1 text-[11px] leading-relaxed text-fg-secondary">{fr.detail}</p>
                  <div className="mt-1.5 font-mono text-[9.5px] text-zinc-400">{fr.formula}</div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Canlı Yönetici Özeti Dağılım Kartları */}
      {s && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card
            title={t("Cihaz Türü Dağılımı", "Device Type Distribution")}
            subtitle={t("Envanterdeki endüstriyel rol kırılımı", "Industrial role breakdown across inventory")}
          >
            <div className="space-y-2 text-xs">
              {Object.entries(s.assets.by_device_type ?? s.assets.by_type).map(([type, count]) => (
                <div
                  key={type}
                  className="flex items-center justify-between border-b border-fg-border pb-2"
                >
                  <span className="font-medium text-slate-700">
                    {deviceTypeLabel(type, t)}
                  </span>
                  <span className="font-mono font-bold text-fg-text">{count}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card
            title={t("Risk Önem Derecesi Dağılımı", "Risk Severity Distribution")}
            subtitle={t("Tüm bulguların kritiklik özeti", "Severity summary across all findings")}
          >
            <div className="space-y-2.5 text-xs">
              {(["critical", "high", "medium", "low"] as Criticality[]).map((sev) => (
                <div
                  key={sev}
                  className="flex items-center justify-between border-b border-fg-border pb-2"
                >
                  <CriticalityBadge value={sev} />
                  <span className="font-mono font-bold text-fg-text">
                    {s.risks.by_severity[sev] ?? 0}
                  </span>
                </div>
              ))}
              <div className="pt-1 text-[11px] text-slate-500">
                {t("Durum özeti", "Status summary")}:{" "}
                {(Object.keys(STATUS_LABELS) as RiskStatus[])
                  .map((st) => `${STATUS_LABELS[st]}: ${s.risks.by_status[st] ?? 0}`)
                  .join(" · ")}
              </div>
            </div>
          </Card>

          <Card
            title={t("Tetiklenen Kural Özeti", "Triggered Rule Summary")}
            subtitle={t("Deterministik kurallara göre bulgular", "Findings grouped by deterministic rule")}
          >
            <div className="space-y-2 text-xs">
              {(Object.keys(RULE_LABELS) as RiskRuleKey[]).map((rk) => (
                <div
                  key={rk}
                  className="flex items-center justify-between border-b border-fg-border pb-2"
                >
                  <span className="text-slate-700">{RULE_LABELS[rk]}</span>
                  <span className="font-mono font-bold text-fg-text">
                    {s.risks.by_rule[rk] ?? 0}
                  </span>
                </div>
              ))}
              <div className="pt-1 text-[11px] text-slate-500">
                {t("Son hesaplama", "Last generated")}: {formatDate(s.generated_at)} ·{" "}
                {s.site_name ?? t("Tüm Fabrikalar", "All Sites")}
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
