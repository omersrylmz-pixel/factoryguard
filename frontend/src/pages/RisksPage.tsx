import { useDemoPresence, useEvidenceScope } from "../hooks/useEvidenceScope";
import { OperationalEmpty } from "../components/OperationalEmpty";
import { findingGuidance } from "./findingGuidance";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api } from "../services/api";
import { downloadJsonFile } from "../utils/download";
import { evidenceScopeLabel, evidenceScopes, explicitBaselineLabel } from "../utils/telemetryStatus";
import { Button, CRITICALITY_LABEL, Empty, ErrorBox } from "../components/ui";
import { IndustrialDevice } from "../components/dashboard/IndustrialDevice";
import { RiskFindingHistory } from "../components/RiskFindingHistory";
import type { Asset, EvidenceScope, Page, RiskBulkStatusResult, RiskFinding, RiskHistoryEvent, RiskRulesCatalog, RiskStatus } from "../types/api";
import { FindingTools } from "./FindingTools";
import { RISK_RULE_LABEL, RISK_STATUS_LABEL } from "./riskLabels";
import "./findings-workspace.css";
export { RISK_RULE_LABEL, RISK_STATUS_LABEL, ruleCatalogPresentation } from "./riskLabels";

const dash = "—";
const pageSize = 20;
const batchSize = 200;
type Tab = "general" | "evidence" | "scoring" | "history";
type Order = "score" | "severity" | "title" | "status" | "last";
const levels = ["critical", "high", "medium", "low"];
const statuses = Object.keys(RISK_STATUS_LABEL) as RiskStatus[];

function str(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}
function recorded(value: unknown): string {
  if (value === null || value === undefined || value === "") return dash;
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
function useUtc() {
  const { locale } = useLang();
  return (value: unknown) => {
    const date = typeof value === "string" ? new Date(value) : null;
    return date && Number.isFinite(+date) ? date.toLocaleString(locale, { timeZone: "UTC" }) + " UTC" : dash;
  };
}
function legacy(f: RiskFinding) {
  return !f.observation_scope && f.rule_key !== "KNOWN_VULNERABILITY";
}
function title(f: RiskFinding, lang?: "tr" | "en") {
  if (lang && f.short_title?.[lang]) return f.short_title[lang];
  return legacy(f) ? RISK_RULE_LABEL[f.rule_key] ?? f.rule_key : f.title || dash;
}
function ruleId(f: RiskFinding, catalog?: RiskRulesCatalog) {
  return f.evidence.rule_id || catalog?.rules.find(rule => rule.rule_key === f.rule_key)?.rule_id || dash;
}
function endpoints(f: RiskFinding) {
  const data = f.evidence.supporting_data ?? {};
  const id = str(data.communication_id) ?? str(f.score_explanation?.evidence_reference.communication_id);
  const source = { id: str(data.source_asset_id), ip: str(data.source_ip), name: str(data.source_name) ?? f.source_asset_name ?? null };
  const target = { id: str(data.target_asset_id), ip: str(data.target_ip), name: str(data.target_name) ?? f.target_asset_name ?? null };
  const single = { id: f.asset_id, ip: f.asset_ip, name: f.asset_name };
  return { data, id, source, target, single, directed: !!id && !!(source.id || source.ip) && !!(target.id || target.ip) };
}
type Endpoint = ReturnType<typeof endpoints>["source"];

function endpointText(endpoint: Endpoint, finding?: RiskFinding) {
  const name = endpoint.name ?? (finding && endpoint.id && endpoint.id === finding.asset_id ? finding.asset_name : null);
  return [name, endpoint.ip && (name ? "(" + endpoint.ip + ")" : endpoint.ip)].filter(Boolean).join(" ") || dash;
}
function affected(f: RiskFinding) {
  const flow = endpoints(f);
  return flow.directed ? endpointText(flow.source, f) + " → " + endpointText(flow.target, f) : endpointText(flow.single);
}
function scoreText(f: RiskFinding) {
  return Number.isFinite(f.score) ? f.score + "/100" : dash;
}
async function loadFindings(query: string, signal: AbortSignal) {
  const items = new Map<string, RiskFinding>();
  const params = new URLSearchParams(query);
  params.set("limit", String(batchSize));
  let offset = 0;
  while (true) {
    signal.throwIfAborted();
    params.set("offset", String(offset));
    const result = await api<Page<RiskFinding>>("/risks?" + params, { signal });
    signal.throwIfAborted();
    for (const item of result.items) items.set(item.id, item);
    offset += result.items.length;
    if (!result.items.length || offset >= result.total) return [...items.values()];
  }
}
function shell(element: HTMLElement | null) {
  return element?.closest<HTMLElement>(".fg-scroll-shell");
}
function Fields({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="fg-finding-fields">{rows.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value ?? dash}</dd></div>)}</dl>;
}
function Scores({ finding, compact = false }: { finding: RiskFinding; compact?: boolean }) {
  const { t } = useLang();
  const date = useUtc();
  const explanation = finding.score_explanation;
  const values = explanation?.contributions ?? finding.evidence.score_breakdown;
  const labels: Record<string, string> = {
    production_criticality: t("Üretim kritikliği", "Production criticality"),
    network_exposure: t("Kuralın maruziyet katkısı", "Rule exposure contribution"),
    verified_vulnerability: t("Katalog eşleşmesi", "Catalog match"),
    unexpected_behavior: t("Kuralın gözlem sinyali", "Rule observation signal"),
    inventory_gap: t("Envanter açığı", "Inventory gap"),
  };
  const entries = Object.entries(values ?? {}).filter(([key]) => key !== "total")
    .sort(([a], [b]) => Object.keys(labels).indexOf(a) - Object.keys(labels).indexOf(b));
  return <>
    {entries.length ? <div className="fg-finding-score-values">
      <Fields rows={entries.map(([key, value]) => [labels[key] ?? key, <span className="font-mono">{recorded(value)}</span>])} />
    </div> :
      <p className="fg-findings-muted">{t("Puan bileşenleri", "Score components")} · {dash}</p>}
    <p className="fg-finding-total">{t("Toplam puan", "Total score")} <strong className="font-mono">{scoreText(finding)}</strong></p>
    {!compact && <>
      <Fields rows={[
        [t("Model sürümü", "Model version"), explanation?.model_version],
        [t("Değerlendirme zamanı", "Assessment time"), date(explanation?.evaluated_at ?? finding.evidence.evaluated_at)],
        [t("Sezgisel kanıt katsayısı", "Heuristic evidence coefficient"),
          finding.evidence_status === "current" && Number.isFinite(finding.confidence) ? finding.confidence.toFixed(2) : dash],
      ]} />
      <p className="fg-findings-muted">{t("Puan inceleme önceliğini belirtir. Güven katsayısı doğruluk yüzdesi değildir.", "The score represents review priority. The evidence coefficient is not an accuracy percentage.")}</p>
    </>}
  </>;
}
function Missing({ finding }: { finding: RiskFinding }) {
  const { t } = useLang();
  const labels: Record<string, string> = {
    vendor: t("Üretici", "Manufacturer"), zone: t("Bölge", "Zone"), target_port: t("Hedef port", "Destination port"),
    observed_protocol: t("Pasif olarak gözlenen protokol", "Passively observed protocol"),
    policy_evaluation: t("Politika değerlendirmesi", "Policy assessment"),
    criticality: t("Kayıtlı kritiklik", "Recorded criticality"), observation_source: t("Gözlem kaynağı", "Observation source"),
    device_type_confirmation: t("Cihaz türü teyidi", "Device type confirmation"), vendor_confirmation: t("Üretici teyidi", "Manufacturer confirmation"),
  };
  return <section><h2>{t("Eksik veya değerlendirilemeyen alanlar", "Missing or unevaluated fields")}</h2>
    {finding.score_explanation?.missing_fields.length
      ? <ul>{finding.score_explanation.missing_fields.map(key => <li key={key}>{labels[key] ?? key}</li>)}</ul> : <p>{dash}</p>}
  </section>;
}
function Technical({ finding, catalog, compact = false }: { finding: RiskFinding; catalog?: RiskRulesCatalog; compact?: boolean }) {
  const { t } = useLang();
  const date = useUtc();
  const flow = endpoints(finding);
  const { data } = flow;
  const quality = data.protocol_confidence === "observed" ? t("Pasif gözlem", "Passive observation")
    : data.protocol_confidence === "port_hint" ? t("Port tabanlı tahmin", "Port-based hint") : dash;
  const fields: [string, ReactNode][] = flow.directed ? [
    [t("Kaynak cihaz", "Source device"), endpointText(flow.source, finding)],
    [t("Hedef cihaz", "Target device"), endpointText(flow.target, finding)],
  ] : [[t("Cihaz", "Device"), endpointText(flow.single)]];
  if (flow.directed || data.protocol != null || data.target_port != null) fields.push(
    [t("Protokol", "Protocol"), recorded(data.protocol)], [t("Hedef port", "Destination port"), recorded(data.target_port)],
    [t("Oturum sayısı", "Session count"), recorded(data.connection_count)],
  );
  if (!compact) fields.push(
    [t("Bulgu kuralı", "Finding rule"), ruleId(finding, catalog) + " · " + finding.rule_key],
    [t("Kanıt kaynağı", "Evidence source"), evidenceScopeLabel(finding.observation_scope ?? "unknown", t)],
    [t("Operasyonel kaynak kabulü", "Operational source admission"),
      finding.evidence.source_admission === "profile_v1"
        ? t("Kayıtlı profille uyumlu", "Matches registered profile")
        : finding.observation_scope === "unknown" ? t("Kaynak teyitsiz", "Source unconfirmed") : dash],
    [t("Kanıt zamanı", "Evidence timestamp"), date(data.protocol_last_observed_at ?? finding.score_explanation?.evidence_reference.observed_at ?? data.last_seen_at)],
    [t("Protokol kanıt düzeyi", "Protocol evidence level"), quality],
    [t("İletişim kaydı", "Communication record"), flow.id],
    [t("İlk iletişim gözlemi", "First communication observation"), date(data.first_seen_at)],
    [t("Son iletişim gözlemi", "Last communication observation"), date(data.last_seen_at)],
    [t("Değerlendirme anındaki baseline", "Baseline at evaluation"), typeof data.is_baseline_approved === "boolean" ? explicitBaselineLabel(data.is_baseline_approved, t) : dash],
    [t("Politika değerlendirmesi", "Policy assessment"), data.policy_evaluation === "not_evaluated" ? t("Değerlendirilmedi", "Not evaluated") : recorded(data.policy_evaluation)],
  );
  return <Fields rows={fields} />;
}

function Device({ endpoint, finding, orgId, role }: { endpoint: Endpoint; finding: RiskFinding; orgId: string; role?: string }) {
  const { t } = useLang();
  const asset = useQuery({
    queryKey: ["asset", orgId, endpoint.id],
    queryFn: () => api<Asset>("/assets/" + encodeURIComponent(endpoint.id!)),
    enabled: !!endpoint.id,
  });
  const value = asset.data?.organization_id === orgId ? asset.data : undefined;
  const name = endpoint.name || (endpoint.id === finding.asset_id ? finding.asset_name : null) || value?.name || value?.hostname || (value ? t("Adsız cihaz", "Unnamed device") : dash);
  return <div className="fg-finding-device">
    {value && <IndustrialDevice type={value.asset_type} deviceType={value.device_type} formFactor={value.form_factor} size="detail" frameWidth={290} eager />}
    {role && <span className="fg-findings-muted">{role}</span>}
    {value ? <Link to={"/assets/" + encodeURIComponent(value.id)}>{name}</Link> : <strong>{name}</strong>}
    <span className="font-mono">{endpoint.ip ?? (role ? null : value?.ip_address) ?? dash}</span>
    {asset.isLoading && <span role="status" className="fg-findings-muted">{t("Cihaz yükleniyor…", "Loading device…")}</span>}
  </div>;
}
function Visual({ finding, orgId }: { finding: RiskFinding; orgId: string }) {
  const { t } = useLang();
  const flow = endpoints(finding);
  if (flow.directed) {
    const protocol = [str(flow.data.protocol)?.toUpperCase(), flow.data.target_port != null ? recorded(flow.data.target_port) : null].filter(Boolean).join(" · ") || dash;
    const params = new URLSearchParams({ relationship: flow.id!, scope: finding.observation_scope ?? "unknown" });
    return <section className="fg-finding-visual" aria-label={t("Kayıtlı iletişim", "Recorded communication")}>
      <Device endpoint={flow.source} finding={finding} orgId={orgId} role={t("Kaynak", "Source")} />
      <div className="fg-finding-direction">
        <span className="font-mono">{protocol}</span><span className="fg-finding-arrow" aria-hidden="true" />
        <Link to={"/network?" + params}>{t("Ağ haritasında görüntüle", "View on network map")} ↗</Link>
      </div>
      <Device endpoint={flow.target} finding={finding} orgId={orgId} role={t("Hedef", "Destination")} />
    </section>;
  }
  if (!flow.single.id && !flow.single.name && !flow.single.ip) return null;
  return <section className="fg-finding-visual fg-finding-visual-single" aria-label={t("İlgili cihaz", "Related device")}>
    <Device endpoint={flow.single} finding={finding} orgId={orgId} />
    <div><h2>{t("Gözlem özeti", "Observation summary")}</h2>
      <p>{legacy(finding) ? dash : finding.evidence.what_observed || finding.description || dash}</p>
    </div>
  </section>;
}
function Detail({ finding, catalog, orgId, tab, setTab }: {
  finding: RiskFinding; catalog?: RiskRulesCatalog; orgId: string; tab: Tab; setTab: (tab: Tab) => void;
}) {
  const { canEditAssets } = useAuth();
  const { t, lang } = useLang();
  const date = useUtc();
  const client = useQueryClient();
  const [note, setNote] = useState("");
  const [nextStatus, setNextStatus] = useState<RiskStatus>(finding.status);
  const change = useMutation({
    mutationFn: () => api<RiskFinding>("/risks/" + encodeURIComponent(finding.id) + "/status", {
      method: "PATCH", body: { status: nextStatus, resolution_note: note.trim() || null },
    }),
    onSuccess: async (updated) => {
      client.setQueryData(["risks", orgId, "detail", finding.id], updated);
      setNote("");
      await client.invalidateQueries({ queryKey: ["risks", orgId] });
    },
  });
  const scope = evidenceScopeLabel(finding.observation_scope ?? "unknown", t);
  const flow = endpoints(finding);
  const guidance = findingGuidance(finding, t);
  const tabs: [Tab, string][] = [
    ["general", t("Genel", "General")], ["evidence", t("Teknik kanıt", "Technical evidence")],
    ["scoring", t("Puanlama", "Scoring")], ["history", t("Karar geçmişi", "Decision history")],
  ];
  const notice = finding.evidence_status === "invalid_catalog"
    ? t("Geçersiz katalog eşleşmesi · geçmiş kayıt", "Invalid catalog match · historical record")
    : finding.evidence_status === "legacy_unconfirmed" ? t("Alan teyidi bulunmayan geçmiş kayıt", "Historical record without field confirmation")
      : legacy(finding) ? t("Önceki değerlendirmede gözlem kökeni ayrıştırılmamış.", "The prior assessment did not separate observation sources.") : null;

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : event.key === "ArrowLeft"
      ? (index + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    setTab(tabs[next][0]);
    document.getElementById("fg-finding-tab-" + tabs[next][0])?.focus();
  }

  return <>
    <header className="fg-finding-detail-header">
      <div><h1>{title(finding, lang)}</h1>
        <div className="fg-finding-meta">
          <span className="font-mono">{ruleId(finding, catalog)}</span>
          <span>{RISK_STATUS_LABEL[finding.status] ?? dash}</span><span>{scope}</span>
          <span>{t("Son gözlem", "Last observed")} <time className="font-mono">{date(finding.last_seen_at)}</time></span>
        </div>
        {flow.directed && <div className="fg-finding-flow-meta">
          <span>{t("Kaynak", "Source")} <code>{flow.source.ip ?? dash}</code></span>
          <span>{t("Hedef", "Destination")} <code>{flow.target.ip ?? dash}</code></span>
          <span>{t("Protokol", "Protocol")} <code>{str(flow.data.protocol)?.toUpperCase() ?? dash}</code></span>
          <span>{t("Port", "Port")} <code>{recorded(flow.data.target_port)}</code></span>
          <span>{t("Oturum", "Sessions")} <code>{recorded(flow.data.connection_count)}</code></span>
        </div>}
        {notice && <p className="fg-findings-muted">{notice}</p>}
        {guidance.synthetic && <p className="fg-findings-muted">{t("Sentetik demo kaydı", "Synthetic demo record")}</p>}
      </div>
      <div className="fg-finding-heading-right">
      <div className="fg-finding-headscore"><span>{t("Puan", "Score")}</span> <strong className="font-mono">{scoreText(finding)}</strong>
        <span className={"fg-finding-severity fg-finding-severity-" + finding.severity}>{CRITICALITY_LABEL[finding.severity] ?? dash}</span>
      </div>
      {canEditAssets && <details className="fg-finding-decisions">
      <summary>{t("Karar işlemleri", "Decision actions")}</summary>
      <form className="fg-findings-actions" onSubmit={event => { event.preventDefault(); change.mutate(); }}>
        <label>{t("Durum", "Status")} <select value={nextStatus} onChange={event => setNextStatus(event.target.value as RiskStatus)}>
          {statuses.map(status => <option key={status} value={status}>{RISK_STATUS_LABEL[status]}</option>)}
        </select></label>
        <label>{t("İnceleme notu", "Review note")} <input value={note} onChange={event => setNote(event.target.value)} /></label>
        <Button type="submit" variant="secondary" disabled={change.isPending || (nextStatus === finding.status && !note.trim())}>
          {nextStatus === finding.status ? t("Notu kaydet", "Save note") : t("Kararı kaydet", "Save decision")}
        </Button>
      </form>
      {change.isError && <ErrorBox error={change.error} />}
      {change.isSuccess && <p role="status">{t("Karar kaydedildi.", "Decision saved.")}</p>}
    </details>}
      </div>
    </header>
    <Visual finding={finding} orgId={orgId} />
    <div className="fg-finding-tabs" role="tablist" aria-label={t("Bulgu ayrıntıları", "Finding details")}>
      {tabs.map(([key, label], index) => <button type="button" role="tab" id={"fg-finding-tab-" + key} aria-controls="fg-finding-tabpanel"
        aria-selected={key === tab} tabIndex={key === tab ? 0 : -1} key={key} onClick={() => setTab(key)} onKeyDown={event => moveTab(event, index)}>{label}</button>)}
    </div>
    <div id="fg-finding-tabpanel" role="tabpanel" aria-labelledby={"fg-finding-tab-" + tab} tabIndex={0} className="fg-finding-tabpanel">
      {tab === "general" && <div className="fg-finding-detail-grid">
        <section className="fg-analyst-guidance">
          <h2>{t("Ne gözlemlendi?", "What was observed?")}</h2><p>{guidance.observed}</p>
          <h2>{t("Neden önemli?", "Why does it matter?")}</h2><p>{guidance.why}</p>
          <h2>{t("Ne kontrol edilmeli?", "What should you check?")}</h2>
          {guidance.checks.length ? <ul>{guidance.checks.map(check => <li key={check}>{check}</li>)}</ul> : <p>{dash}</p>}
        </section>
        <section><h2>{t("Puanlama kırılımı", "Score breakdown")}</h2><Scores finding={finding} compact /></section>
      </div>}
      {tab === "evidence" && <>
        <div className="fg-finding-detail-grid">
          <section><h2>{t("Kayıtlı teknik kanıt", "Recorded technical evidence")}</h2><Technical finding={finding} catalog={catalog} />
            <h2>{t("Orijinal bulgu metni", "Original finding text")}</h2><Fields rows={[
              [t("Başlık", "Title"), finding.title || dash], [t("Açıklama", "Description"), finding.description || dash],
              [t("İlk gözlem", "First observation"), date(finding.first_seen_at)],
              [t("Son gözlem", "Last observation"), date(finding.last_seen_at)],
              [t("Kayıtlı gerekçe", "Recorded rationale"), finding.evidence.why_important || dash],
              [t("Kayıtlı öneri", "Recorded recommendation"), finding.recommendation || dash],
            ]} /></section>
          <Missing finding={finding} />
        </div>
        <details className="fg-finding-json"><summary>{t("Teknik JSON", "Technical JSON")}</summary>
          <pre>{JSON.stringify(finding.evidence, null, 2)}</pre></details>
      </>}
      {tab === "scoring" && <div className="fg-finding-detail-grid">
        <section><h2>{t("Puanlama kırılımı", "Score breakdown")}</h2><Scores finding={finding} /></section>
        <div><h2>{t("Hesaplamada kullanılan veriler", "Scoring inputs")}</h2>
          {Object.keys(finding.score_explanation?.inputs ?? {}).length
            ? <Fields rows={Object.entries(finding.score_explanation!.inputs).map(([key, value]) => [key, recorded(value)])} /> : <p>{dash}</p>}
          <Missing finding={finding} />
        </div>
      </div>}
      {tab === "history" && <RiskFindingHistory organizationId={orgId} findingId={finding.id} statusLabels={RISK_STATUS_LABEL} />}
    </div>
  </>;
}

function Quick({ finding, orgId, to, remember }: { finding: RiskFinding; orgId: string; to: string; remember: () => void }) {
  const { t } = useLang();
  const date = useUtc();
  const history = useQuery({
    queryKey: ["risks", orgId, "last-decision", finding.id],
    queryFn: async ({ signal }) => {
      let offset = 0;
      const limit = 15;
      while (true) {
        signal.throwIfAborted();
        const result = await api<Page<RiskHistoryEvent>>("/risks/" + encodeURIComponent(finding.id) + "/history?limit=" + limit + "&offset=" + offset);
        const decision = result.items.find(event => event.user_id || event.metadata.actor === "user");
        offset += result.items.length;
        if (decision || !result.items.length || offset >= result.total) return decision ?? null;
      }
    },
  });
  const decision = history.data;
  return <div className="fg-finding-quick">
    <section><h2>{t("Teknik bilgiler", "Technical details")}</h2><Technical finding={finding} compact /></section>
    <section><h2>{t("Puan detayı", "Score details")}</h2><Scores finding={finding} compact /></section>
    <section><h2>{t("Karar", "Decision")}</h2><Fields rows={[
      [t("Durum", "Status"), RISK_STATUS_LABEL[finding.status]],
      [t("Son karar", "Last decision"), history.isLoading ? t("Yükleniyor…", "Loading…") : history.isError
        ? t("Alınamadı", "Unavailable") : decision ? [decision.metadata.new_status && RISK_STATUS_LABEL[decision.metadata.new_status], date(decision.occurred_at)].filter(Boolean).join(" · ") : dash],
    ]} /><Link to={to} onClick={remember}>{t("Ayrıntılı incele", "Investigate finding")} ↗</Link></section>
  </div>;
}

export default function RisksPage() {
  const { activeOrg } = useAuth();
  return activeOrg ? <Workspace key={activeOrg.id} orgId={activeOrg.id} orgName={activeOrg.name} /> : null;
}
function Workspace({ orgId, orgName }: { orgId: string; orgName: string }) {
  const { canEditAssets } = useAuth();
  const { t, lang, locale } = useLang();
  const date = useUtc();
  const client = useQueryClient();
  const [url, setUrl] = useSearchParams();
  const root = useRef<HTMLDivElement>(null);
  const restored = useRef<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<RiskStatus>("investigating");
  const [bulkNote, setBulkNote] = useState("");
  const [exportError, setExportError] = useState<unknown>(null);
  const [exportPending, setExportPending] = useState(false);
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => () => exportRequest.current?.abort(), []);
  const { scope, selectScope } = useEvidenceScope(orgId);
  const mismatch = url.has("org") && url.get("org") !== orgId;
  const params = mismatch ? new URLSearchParams() : url;
  const id = params.get("id");
  const tab = (["general", "evidence", "scoring", "history"] as const).find(value => value === params.get("tab")) ?? "general";
  const toolsOpen = params.get("tools") === "1";
  const status = (params.get("status") ?? "active") || "all";
  const severity = params.get("severity") ?? "";
  const rule = params.get("rule") ?? "";
  const device = params.get("device") ?? "";
  const protocol = params.get("protocol") ?? "";
  const search = params.get("q") ?? "";
  const since = params.get("since") ?? "";
  const until = params.get("until") ?? "";
  const expanded = params.get("expanded");
  const order = (["score", "severity", "title", "status", "last"] as const).find(key => key === params.get("sort")) ?? "score";
  const ascending = params.get("direction") === "asc";
  const givenPage = Number(params.get("page") ?? "1");
  const requestedPage = Number.isSafeInteger(givenPage * pageSize) && Number.isInteger(givenPage) && givenPage > 0 ? givenPage : 1;
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search), 200);
    return () => window.clearTimeout(timeout);
  }, [search]);
  const listParams = new URLSearchParams(params);
  listParams.delete("id");
  listParams.delete("tab");
  if (!listParams.has("scope")) listParams.set("scope", scope);
  listParams.set("org", orgId);
  const listPath = "/risks?" + listParams;

  useEffect(() => {
    if (url.get("org") === orgId) return;
    const next = new URLSearchParams(mismatch ? "" : url);
    next.set("org", orgId);
    setUrl(next, { replace: true });
  }, [mismatch, orgId, setUrl, url]);

  function update(values: Record<string, string>, reset = false) {
    const next = new URLSearchParams(params);
    next.set("org", orgId);
    if (reset) {
      next.delete("page");
      next.delete("expanded");
      setChecked([]);
    }
    Object.entries(values).forEach(([name, value]) => value ? next.set(name, value) : next.delete(name));
    setUrl(next, { replace: true, preventScrollReset: true });
  }

  const filterParams = new URLSearchParams({ scope });
  if (status !== "all") filterParams.set("status", status);
  const facetParams = filterParams.toString();
  if (severity) filterParams.set("severity", severity);
  if (rule) filterParams.set("rule_key", rule);
  if (device) filterParams.set("device", device);
  if (protocol) filterParams.set("protocol", protocol);
  if (debouncedSearch.trim()) filterParams.set("q", debouncedSearch.trim());
  if (/^\d{4}-\d{2}-\d{2}$/.test(since)) filterParams.set("since", since + "T00:00:00Z");
  const untilUtc = Date.parse(until + "T00:00:00Z");
  if (until && Number.isFinite(untilUtc)) filterParams.set("before", new Date(untilUtc + 86400000).toISOString());
  if (order !== "score" || ascending) {
    filterParams.set("sort", order);
    filterParams.set("direction", ascending ? "asc" : "desc");
    if (order === "title") filterParams.set("language", lang ?? "tr");
  }
  const server = new URLSearchParams(filterParams);
  server.set("limit", String(pageSize));
  server.set("offset", String((requestedPage - 1) * pageSize));
  const risks = useQuery({
    queryKey: ["risks", orgId, "workspace", server.toString()],
    queryFn: ({ signal }) => api<Page<RiskFinding>>("/risks?" + server, { signal }),
    enabled: !id,
  });
  const facets = useQuery({
    queryKey: ["risks", orgId, "filters", facetParams],
    queryFn: ({ signal }) => api<{ devices: { value: string; name: string | null; ip: string | null }[]; protocols: string[] }>(
      "/risks/filters?" + facetParams, { signal }),
    enabled: !id,
    staleTime: 30_000,
  });
  const noFilters = status === "active" && !severity && !rule && !device && !protocol && !search && !since && !until;
  const operationalEmpty = !id && scope === "sensor" && noFilters && risks.isSuccess && risks.data.total === 0;
  const hasDemo = useDemoPresence(orgId, "risks", operationalEmpty);
  useEffect(() => {
    if (!id && risks.data && requestedPage > 1 && requestedPage > Math.max(1, Math.ceil(risks.data.total / pageSize))) {
      const next = new URLSearchParams(url);
      next.delete("page");
      next.delete("expanded");
      setUrl(next, { replace: true, preventScrollReset: true });
    }
  }, [id, requestedPage, risks.data, setUrl, url]);
  const detail = useQuery({
    queryKey: ["risks", orgId, "detail", id],
    queryFn: ({signal}) => api<RiskFinding>("/risks/" + encodeURIComponent(id!), { signal }),
    enabled: !!id,
  });
  const catalog = useQuery({
    queryKey: ["risks", orgId, "rules-catalog"],
    queryFn: () => api<RiskRulesCatalog>("/risks/rules"),
  });
  const bulk = useMutation({
    mutationFn: (ids: string[]) => api<RiskBulkStatusResult>("/risks/bulk-status", {
      method: "POST", body: { finding_ids: ids, status: bulkStatus, resolution_note: bulkNote.trim() || t("Toplu durum güncellemesi", "Bulk status update") },
    }),
    onSuccess: async () => {
      setChecked([]);
      setBulkNote("");
      await client.invalidateQueries({ queryKey: ["risks", orgId] });
    },
  });
  const scrollKey = "fg.findings.scroll." + orgId;
  useEffect(() => {
    const area = shell(root.current);
    if (!area || (id ? detail.isPending : risks.isPending) || restored.current === (id ?? "")) return;
    restored.current = id ?? "";
    if (id) area.scrollTop = 0;
    else {
      const previous = sessionStorage.getItem(scrollKey);
      if (previous !== null) {
        const [outer, inner] = previous.split(":").map(Number);
        area.scrollTop = outer;
        const table = root.current?.querySelector(".fg-finding-table-wrap");
        if (table && Number.isFinite(inner)) table.scrollTop = inner;
        sessionStorage.removeItem(scrollKey);
        if (expanded) document.getElementById("fg-finding-expand-" + expanded)?.focus({ preventScroll: true });
      }
    }
  }, [detail.isPending, expanded, id, risks.isPending, scrollKey]);
  function remember() {
    const table = root.current?.querySelector(".fg-finding-table-wrap");
    sessionStorage.setItem(scrollKey, [shell(root.current)?.scrollTop ?? 0, table?.scrollTop ?? 0].join(":"));
  }

  if (id) return <div ref={root} className="fg-findings">
    <Link className="fg-finding-back" to={listPath}>← {t("Bulgulara dön", "Back to findings")}</Link>
    {detail.isPending && <p role="status">{t("Bulgu yükleniyor…", "Loading finding…")}</p>}
    {detail.isError && <ErrorBox error={detail.error} />}
    {detail.data?.organization_id === orgId && <Detail key={id} finding={detail.data} catalog={catalog.data} orgId={orgId} tab={tab} setTab={value => update({ tab: value === "general" ? "" : value })} />}
  </div>;

  const visible = risks.data?.items.filter(finding => finding.organization_id === orgId) ?? [];
  const total = risks.data?.total ?? 0;
  const devices = new Map((facets.data?.devices ?? []).map(item => [item.value, endpointText({ id: item.value, name: item.name, ip: item.ip })]));
  const protocols = new Set(facets.data?.protocols ?? []);
  if (device && !devices.has(device)) devices.set(device, device);
  if (protocol) protocols.add(protocol);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, requestedPage);
  const selected = checked;

  function sort(key: Order) {
    update({ sort: key, direction: order === key && !ascending ? "asc" : "desc" }, true);
  }
  async function exportJson() {
    const controller = new AbortController();
    exportRequest.current = controller;
    setExportPending(true);
    setExportError(null);
    try {
      const findings = await loadFindings(filterParams.toString(), controller.signal);
      downloadJsonFile("factoryguard-risks-filtered.json", {
        exported_at: new Date().toISOString(), organization: orgName,
        filters: { scope, status, severity: severity || "all", rule_key: rule || "all", device, protocol, search: debouncedSearch, since, until },
        total_findings: findings.length, findings,
      });
    } catch (error) {
      if (!controller.signal.aborted) setExportError(error);
    } finally {
      if (!controller.signal.aborted) setExportPending(false);
    }
  }
  function option(value: string, label: string) {
    return <option key={value} value={value}>{label}</option>;
  }

  return <div ref={root} className="fg-findings" onKeyDown={event => {
    if (event.key === "Escape" && expanded) {
      update({ expanded: "" });
      document.getElementById("fg-finding-expand-" + expanded)?.focus();
    }
  }}>
    <header className="fg-findings-heading">
      <div><h1>{t("Bulgular", "Findings")}</h1>
        <p>{evidenceScopeLabel(scope, t)} · {risks.isSuccess ? total : dash} {t("bulgu", "findings")}</p></div>
      <div className="fg-findings-actions">
        <Button variant="secondary" onClick={() => update({ tools: toolsOpen ? "" : "1" })} aria-expanded={toolsOpen}>{t("Gelişmiş işlemler", "Advanced actions")}</Button>
        <Button variant="secondary" onClick={exportJson} disabled={!total || exportPending || debouncedSearch !== search}>{exportPending ? t("Dışa aktarılıyor…", "Exporting…") : t("JSON dışa aktar", "Export JSON")}</Button>
      </div>
    </header>
    <ErrorBox error={exportError} />
    {toolsOpen && <FindingTools ruleFilter={rule} setRuleFilter={key => update({ rule: key }, true)} />}
    <div className="fg-findings-filters">
      <label>{t("Veri kapsamı", "Evidence scope")} <select value={scope} onChange={event => { setChecked([]); selectScope(event.target.value as EvidenceScope, ["page", "expanded", "device", "protocol"]); }}>
        {evidenceScopes.map(value => option(value, evidenceScopeLabel(value, t)))}
      </select></label>
      <label>{t("Durum", "Status")} <select value={status} onChange={event => update({ status: event.target.value }, true)}>
        {option("active", t("Aktif", "Active"))}{option("all", t("Tümü", "All"))}{statuses.map(value => option(value, RISK_STATUS_LABEL[value]))}
      </select></label>
      <label>{t("Önem", "Severity")} <select value={severity} onChange={event => update({ severity: event.target.value }, true)}>
        {option("", t("Tümü", "All"))}{levels.map(value => option(value, CRITICALITY_LABEL[value as RiskFinding["severity"]]))}
      </select></label>
      <label>{t("Kural", "Rule")} <select value={rule} onChange={event => update({ rule: event.target.value }, true)}>
        {option("", t("Tümü", "All"))}{Object.entries(RISK_RULE_LABEL).map(([key, label]) => {
          const entry = catalog.data?.rules.find(value => value.rule_key === key);
          return option(key, entry ? entry.rule_id + " · " + (label.split(" · ")[1] ?? label) : label);
        })}
      </select></label>
      <label>{t("Cihaz", "Device")} <select value={device} onChange={event => update({ device: event.target.value }, true)}>
        {option("", t("Tümü", "All"))}{[...devices].sort((a, b) => a[1].localeCompare(b[1], locale)).map(([key, label]) => option(key, label))}
      </select></label>
      <label>{t("Protokol", "Protocol")} <select value={protocol} onChange={event => update({ protocol: event.target.value }, true)}>
        {option("", t("Tümü", "All"))}{[...protocols].sort().map(value => option(value, value.toUpperCase()))}
      </select></label>
      <label className="fg-finding-search">{t("Ara", "Search")} <input type="search" maxLength={255} value={search}
        placeholder={t("Bulgu, IP, cihaz, kural…", "Finding, IP, device, rule…")} onChange={event => update({ q: event.target.value }, true)} /></label>
      <details className="fg-finding-date"><summary>{t("Son gözlem aralığı · UTC", "Last observation range · UTC")}{(since || until) && " · " + (since || dash) + " / " + (until || dash)}</summary>
        <div className="fg-findings-actions">
          <label>{t("Başlangıç", "From")} <input type="date" value={since} onChange={event => update({ since: event.target.value }, true)} /></label>
          <label>{t("Bitiş", "To")} <input type="date" value={until} onChange={event => update({ until: event.target.value }, true)} /></label>
        </div>
      </details>
      {(!noFilters) &&
        <button type="button" className="fg-finding-text-button" onClick={() => update({ status: "", severity: "", rule: "", device: "", protocol: "", q: "", since: "", until: "" }, true)}>
          {t("Filtreleri temizle", "Clear filters")}</button>}
    </div>
    {canEditAssets && selected.length > 0 && <form className="fg-finding-bulk fg-findings-actions" onSubmit={event => {
      event.preventDefault();
      if (window.confirm(t(selected.length + " bulgu için kararı kaydet?", "Save the decision for " + selected.length + " findings?"))) bulk.mutate(selected);
    }}>
      <span>{selected.length} {t("seçili", "selected")}</span>
      <label>{t("Toplu durum", "Bulk status")} <select value={bulkStatus} onChange={event => setBulkStatus(event.target.value as RiskStatus)}>
        {statuses.map(value => option(value, RISK_STATUS_LABEL[value]))}
      </select></label>
      <label>{t("Toplu inceleme notu", "Bulk review note")} <input value={bulkNote} onChange={event => setBulkNote(event.target.value)} /></label>
      <Button variant="secondary" type="submit" disabled={bulk.isPending}>{t("Toplu kararı kaydet", "Save bulk decision")}</Button>
      {bulk.isError && <ErrorBox error={bulk.error} />}
    </form>}
    {bulk.isSuccess && <p role="status">{t("Toplu karar işlendi.", "Bulk decision processed.")}</p>}
    {risks.isPending && <p className="fg-findings-feedback" role="status">{t("Bulgular yükleniyor…", "Loading findings…")}</p>}
    {risks.isError && <div className="fg-findings-feedback"><ErrorBox error={risks.error} />
      <Button variant="secondary" onClick={() => risks.refetch()}>{t("Tekrar dene", "Retry")}</Button></div>}
    {facets.isError && <p className="fg-findings-muted" role="status">{t("Cihaz ve protokol filtreleri alınamadı.", "Device and protocol filter options could not be loaded.")}</p>}
    {risks.isSuccess && !visible.length && (operationalEmpty
      ? <OperationalEmpty hasDemo={hasDemo} onDemo={() => selectScope("demo", ["page", "expanded"])} />
      : <Empty>{t("Bu kapsam ve filtreler için bulgu yok.", "No findings for this scope and filters.")}</Empty>)}
    {risks.isSuccess && visible.length > 0 && <>
      <div className="fg-finding-table-wrap" role="region" aria-label={t("Bulgu listesi", "Findings list")} tabIndex={0}>
        <table className="fg-finding-table">
          <thead><tr>
            {canEditAssets && <th scope="col"><input type="checkbox" aria-label={t("Sayfadaki bulguları seç", "Select findings on this page")}
              checked={visible.every(finding => checked.includes(finding.id))}
              onChange={event => {
                const ids = visible.map(finding => finding.id);
                const all = event.target.checked;
                setChecked(old => all ? [...new Set([...old, ...ids])] : old.filter(value => !ids.includes(value)));
              }} /></th>}
            {([
              ["severity", t("Önem", "Severity")], ["title", t("Bulgu", "Finding")], [null, t("Cihaz / İletişim", "Device / Communication")],
              [null, t("Kural", "Rule")], ["score", t("Puan", "Score")], ["status", t("Durum", "Status")],
              ["last", t("Son gözlem", "Last observed")], [null, t("İşlem", "Action")],
            ] as [Order | null, string][]).map(([key, label]) => <th key={label} scope="col"
              aria-sort={key && order === key ? ascending ? "ascending" : "descending" : undefined}>
              {key ? <button type="button" onClick={() => sort(key)}>{label}{order === key && <span aria-hidden="true">{ascending ? " ↑" : " ↓"}</span>}</button> : label}
            </th>)}
          </tr></thead>
          {visible.map(finding => {
            const open = finding.id === expanded;
            const detailParams = new URLSearchParams(listParams);
            detailParams.set("id", finding.id);
            const target = "/risks?" + detailParams;
            function toggle() { update({ expanded: open ? "" : finding.id }); }
            return <tbody key={finding.id}>
              <tr className={open ? "fg-finding-selected" : ""} onClick={toggle}>
                {canEditAssets && <td onClick={event => event.stopPropagation()}><input type="checkbox"
                  aria-label={t("Seç", "Select") + " · " + title(finding, lang)} checked={checked.includes(finding.id)}
                  onChange={event => {
                    const isChecked = event.target.checked;
                    setChecked(old => isChecked ? [...old, finding.id] : old.filter(value => value !== finding.id));
                  }} /></td>}
                <td className={"fg-finding-severity fg-finding-severity-" + finding.severity}>{CRITICALITY_LABEL[finding.severity] ?? dash}</td>
                <td><button id={"fg-finding-expand-" + finding.id} type="button" aria-expanded={open} aria-controls={open ? "fg-quick-" + finding.id : undefined}
                  onClick={event => { event.stopPropagation(); toggle(); }}>{title(finding, lang)}</button></td>
                <td className="fg-finding-endpoints">{affected(finding)}</td>
                <td className="font-mono">{ruleId(finding, catalog.data)}</td>
                <td className="font-mono">{scoreText(finding)}</td>
                <td>{RISK_STATUS_LABEL[finding.status] ?? dash}</td>
                <td className="fg-finding-time font-mono">{date(finding.last_seen_at)}</td>
                <td onClick={event => event.stopPropagation()}><Link className="fg-finding-open" to={target} onClick={remember}
                  aria-label={t("Ayrıntılı incele", "Investigate finding") + " · " + title(finding, lang)}>{t("İncele", "Review")}</Link></td>
              </tr>
              {open && <tr id={"fg-quick-" + finding.id}><td colSpan={canEditAssets ? 9 : 8}>
                <Quick finding={finding} orgId={orgId} to={target} remember={remember} />
              </td></tr>}
            </tbody>;
          })}
        </table>
      </div>
      <div className="fg-finding-pagination">
        <span>{(page - 1) * pageSize + 1}–{Math.min(total, page * pageSize)} / {total}</span>
        <div className="fg-findings-actions">
          <Button variant="secondary" size="sm" disabled={page === 1} onClick={() => update({ page: String(page - 1), expanded: "" })}>{t("Önceki", "Previous")}</Button>
          <span>{page} / {pages}</span>
          <Button variant="secondary" size="sm" disabled={page === pages} onClick={() => update({ page: String(page + 1), expanded: "" })}>{t("Sonraki", "Next")}</Button>
        </div>
      </div>
    </>}
  </div>;
}
