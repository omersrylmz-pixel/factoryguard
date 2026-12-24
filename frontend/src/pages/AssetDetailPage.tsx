import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { DeviceTypeOptions } from "../components/DeviceTypeOptions";
import { FORM_FACTORS, IDENTITY_FIELDS, type IdentityField, deviceTypeLabel, intelligenceSourceLabel } from "../components/assetTaxonomy";
import { AssetCommunications, AssetEvidence, AssetFindings, AssetGeneral, AssetHistory } from "../components/AssetDossier";
import { assetName, assetTabs, currentAssetFindings, deviceEvidenceScope, fieldStatus, nextAssetTab, type AssetTab } from "../components/assetRecords";
import { recordedDestinationPorts } from "../components/deviceVisuals";
import { Button, CRITICALITY_LABEL, ErrorBox, Field, Input, Select } from "../components/ui";
import { LoadingSkeleton } from "../components/foundation";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api } from "../services/api";
import { downloadJsonFile } from "../utils/download";
import type { AssetDetail, AuditLog, Criticality, Page, Sensor, Site, Zone } from "../types/api";
import "./assets-workspace.css";

const contextLabels = {
  functional_role: ["İşlevsel rol", "Functional role"],
  production_line: ["Üretim hattı", "Production line"],
  process_description: ["Süreç açıklaması", "Process description"],
  installation_location: ["Kurulum konumu", "Installation location"],
} as const;
type ContextField = keyof typeof contextLabels;

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const auth = useAuth();
  return <AssetDetailWorkspace key={`${auth.activeOrg?.id ?? ""}:${id ?? ""}`} id={id} auth={auth} />;
}

function AssetDetailWorkspace({ id, auth }: { id?: string; auth: ReturnType<typeof useAuth> }) {
  const { activeOrg, canEditAssets, canAdmin } = auth;
  const { t } = useLang();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [activeTab, setActiveTab] = useState<AssetTab>(params.get("tab") === "evidence" ? "evidence" : "overview");
  const [editing, setEditing] = useState(false);
  const tabId = useId();
  const assetQuery = useQuery({
    queryKey: ["asset", activeOrg?.id, id],
    queryFn: () => api<AssetDetail>(`/assets/${encodeURIComponent(id ?? "")}`),
    enabled: !!activeOrg && !!id,
  });
  const sitesQuery = useQuery({ queryKey: ["sites", activeOrg?.id], queryFn: () => api<Site[]>("/sites"), enabled: !!activeOrg });
  const zonesQuery = useQuery({ queryKey: ["zones", activeOrg?.id], queryFn: () => api<Zone[]>("/zones"), enabled: !!activeOrg });
  const sensorsQuery = useQuery({ queryKey: ["sensors", activeOrg?.id], queryFn: () => api<Sensor[]>("/sensors"), enabled: !!activeOrg });
  const audit = useQuery({
    queryKey: ["audit-logs", activeOrg?.id, "asset.update", 200],
    queryFn: () => api<Page<AuditLog>>("/audit-logs?action=asset.update&limit=200"),
    enabled: Boolean(activeOrg && canAdmin && activeTab === "history" && !editing),
  });

  const asset = assetQuery.data;
  const [name, setName] = useState("");
  const [deviceType, setDeviceType] = useState("");
  const [formFactor, setFormFactor] = useState("");
  const [modelFamily, setModelFamily] = useState("");
  const [context, setContext] = useState<Partial<Record<ContextField, string>>>({});
  const [verification, setVerification] = useState<Partial<Record<IdentityField, "verify" | "unverify">>>({});
  const [vendor, setVendor] = useState("");
  const [model, setModel] = useState("");
  const [serial, setSerial] = useState("");
  const [firmware, setFirmware] = useState("");
  const [zoneId, setZoneId] = useState("");
  const [criticality, setCriticality] = useState<Criticality>("medium");
  const [isVerified, setIsVerified] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!asset) return;
    setName(asset.name ?? "");
    setDeviceType(asset.device_type ?? "");
    setFormFactor(asset.form_factor ?? "");
    setModelFamily(asset.model_family ?? "");
    setContext(Object.fromEntries(Object.keys(contextLabels).map(key => [key, asset[key as ContextField] ?? ""])));
    setVerification({});
    setVendor(asset.vendor ?? "");
    setModel(asset.model ?? "");
    setSerial(asset.serial_number ?? "");
    setFirmware(asset.firmware_version ?? "");
    setZoneId(asset.zone_id ?? "");
    setCriticality(asset.criticality);
    setIsVerified(asset.is_verified);
  }, [asset]);

  const updateMut = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/assets/${encodeURIComponent(id ?? "")}`, { method: "PATCH", body }),
    onSuccess: async () => {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
      await qc.invalidateQueries({ queryKey: ["asset", activeOrg?.id, id] });
      await Promise.all(["assets", "communications-graph", "report-summary", "risks", "audit-logs"].map(key =>
        qc.invalidateQueries({ queryKey: [key, activeOrg?.id] })));
    },
  });

  if (assetQuery.isLoading) return <LoadingSkeleton label={t("Cihaz bilgileri yükleniyor…", "Loading device details…")} />;
  if (assetQuery.error || !asset)
    return <ErrorBox error={assetQuery.error ?? t("Cihaz bulunamadı", "Device not found")} />;

  const site = sitesQuery.data?.find(s => s.id === asset.site_id);
  const siteZones = (zonesQuery.data ?? []).filter(z => z.site_id === asset.site_id);
  const currentZone = zonesQuery.data?.find(z => z.id === asset.zone_id);
  const captureSensor = sensorsQuery.data?.find(s => s.id === asset.last_sensor_id);
  const outboundFlows = asset.communications.filter(c => c.direction === "outbound");
  const inboundFlows = asset.communications.filter(c => c.direction === "inbound");
  const totalConnections = asset.communications.reduce((sum, c) => sum + (c.connection_count ?? 0), 0);
  const activePorts = recordedDestinationPorts(asset.communications);
  const findingScope = deviceEvidenceScope(asset);
  const openFindings = currentAssetFindings(asset.risk_findings, findingScope);
  const topFinding = [...openFindings].sort((a, b) => b.score - a.score)[0];
  const maxRiskScore = topFinding?.score ?? null;
  const breakdown = topFinding?.evidence?.score_breakdown ?? {};
  const riskBreakdownSegments = [
    {key: "production_criticality", label: t("Üretim kritikliği", "Production criticality")},
    {key: "network_exposure", label: t("Ağ maruziyeti", "Network exposure")},
    {key: "verified_vulnerability", label: t("Zafiyet kaydı eşleşmesi", "Vulnerability record match")},
    {key: "unexpected_behavior", label: t("Beklenmeyen iletişim", "Unexpected communication")},
    {key: "inventory_gap", label: t("Envanter eksikliği", "Inventory gap")},
  ];

  const draft: Record<IdentityField, string> = {
    device_type: deviceType === "unknown_device" ? "" : deviceType,
    form_factor: formFactor, vendor: vendor.trim(), model_family: modelFamily.trim(), model: model.trim(),
    firmware_version: firmware.trim(),
  };

  function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canEditAssets || !asset || !id) return;
    updateMut.mutate({
      name: name.trim() || null,
      device_type: deviceType || null,
      form_factor: formFactor || null,
      model_family: modelFamily.trim() || null,
      ...Object.fromEntries(Object.keys(contextLabels).map(key => [key, context[key as ContextField]?.trim() || null])),
      verify_fields: Object.entries(verification).filter(([field, action]) => action === "verify" && draft[field as IdentityField]).map(([field]) => field),
      unverify_fields: Object.entries(verification).filter(([, action]) => action === "unverify").map(([field]) => field),
      vendor: draft.vendor || null, model: draft.model || null, serial_number: serial.trim() || null,
      firmware_version: draft.firmware_version || null, zone_id: zoneId || null, criticality, is_verified: isVerified,
    });
  }

  function handleExportAssetDossier() {
    if (!asset) return;
    const { communications, observations, identifiers, risk_findings, ...core } = asset;
    const hourlyActivity = Array.from({ length: 24 }, (_, hour) =>
      observations.filter(o => new Date(o.observed_at).getUTCHours() === hour).length
      + communications.filter(c => new Date(c.last_seen_at).getUTCHours() === hour).reduce((sum, c) => sum + c.connection_count, 0));
    const slug = (asset.ip_address || asset.hostname || asset.id).replace(/[^a-zA-Z0-9._-]+/g, "_");
    downloadJsonFile(`factoryguard-asset-${slug}.json`, {
      exported_at: new Date().toISOString(), organization: activeOrg?.name ?? null, format: "factoryguard.asset_dossier.v1", asset: core,
      context: {
        site: site ? { id: site.id, name: site.name } : null,
        zone: currentZone ? { id: currentZone.id, name: currentZone.name } : null,
        capture_sensor: captureSensor ? { id: captureSensor.id, name: captureSensor.name } : null,
      },
      summary: {
        total_connections: totalConnections, inbound_flows: inboundFlows.length, outbound_flows: outboundFlows.length,
        active_ports: activePorts, open_findings: openFindings.length, max_risk_score: maxRiskScore, hourly_activity_utc: hourlyActivity,
      },
      identifiers, communications, observations, risk_findings,
    });
  }

  const labels: Record<AssetTab, string> = {
    overview: t("Genel", "General"), evidence: t("Kanıtlar", "Evidence"),
    communications: t("İletişim", "Communications"), findings: t("Bulgular", "Findings"), history: t("Geçmiş", "History"),
  };
  const panelId = `${tabId}-panel`;
  const showEvidence = () => {
    setActiveTab("evidence");
    document.getElementById(`${tabId}-evidence`)?.focus();
  };
  return <div className="fg-asset-workspace">
    <header className="fg-asset-header">
      <div>
        <Link className="fg-asset-link" to="/assets">{t("← Envantere dön", "← Back to inventory")}</Link>
        <h1>{assetName(asset, t)}</h1>
        <p className="font-mono text-fg-secondary">{asset.ip_address || "—"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={handleExportAssetDossier}>{t("Cihaz dosyası JSON", "Device dossier JSON")}</Button>
        {canEditAssets && <Button onClick={() => setEditing(value => !value)} aria-expanded={editing}>
          {editing ? t("Düzenlemeyi kapat", "Close edit form") : t("Bilgileri düzenle", "Edit details")}
        </Button>}
      </div>
    </header>
    <div role="tablist" aria-label={t("Cihaz dosyası", "Device dossier")} className="fg-asset-tabs">
      {assetTabs.map(tab => <button key={tab} id={`${tabId}-${tab}`} type="button" role="tab"
        aria-controls={panelId} aria-selected={!editing && activeTab === tab} tabIndex={activeTab === tab ? 0 : -1}
        onClick={() => { setEditing(false); setActiveTab(tab); }}
        onKeyDown={event => {
          const next = nextAssetTab(tab, event.key);
          if (!next) return;
          event.preventDefault();
          setEditing(false);
          setActiveTab(next);
          document.getElementById(`${tabId}-${next}`)?.focus();
        }}>{labels[tab]}</button>)}
    </div>
    {editing && canEditAssets ? <section className="fg-asset-section">
      <h2>{t("Envanter bilgilerini düzenle", "Edit inventory details")}</h2>
<form onSubmit={handleSave} className="fg-asset-edit space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label={t("Cihaz Adı", "Device Name")}>
                  <Input
                    disabled={!canEditAssets}
                    placeholder={t("Örn: Paketleme Ana PLC", "e.g. Packaging Main PLC")}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </Field>
                <Field label={t("Cihaz Türü", "Device Type")}>
                  <Select
                    disabled={!canEditAssets}
                    value={deviceType}
                    onChange={(e) => setDeviceType(e.target.value)}
                  >
                    <option value="">{t("Ayrıntılı tür belirtilmedi", "No detailed type")} · {deviceTypeLabel(asset.asset_type, t)}</option>
                    <DeviceTypeOptions />
                  </Select>
                </Field>
                <Field label={t("Üretici", "Vendor")}>
                  <Input
                    disabled={!canEditAssets}
                    placeholder="Siemens, Rockwell, Schneider…"
                    value={vendor}
                    onChange={(e) => setVendor(e.target.value)}
                  />
                </Field>
                <Field label={t("Model", "Model")}>
                  <Input
                    disabled={!canEditAssets}
                    placeholder="S7-1515-2 PN"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </Field>
                <Field label={t("Form faktörü", "Form factor")}>
                  <Select disabled={!canEditAssets} value={formFactor} onChange={e => setFormFactor(e.target.value)}>
                    <option value="">{t("Belirtilmedi", "Unspecified")}</option>
                    {Object.entries(FORM_FACTORS).map(([code, [tr, en]]) => <option key={code} value={code}>{t(tr, en)}</option>)}
                  </Select>
                </Field>
                <Field label={t("Model ailesi", "Model family")}>
                  <Input disabled={!canEditAssets} maxLength={200} value={modelFamily} onChange={e => setModelFamily(e.target.value)} />
                </Field>
                <Field label={t("Seri Numarası", "Serial Number")}>
                  <Input
                    disabled={!canEditAssets}
                    value={serial}
                    onChange={(e) => setSerial(e.target.value)}
                  />
                </Field>
                <Field label={t("Firmware Sürümü", "Firmware Version")}>
                  <Input
                    disabled={!canEditAssets}
                    placeholder="V2.9.4"
                    value={firmware}
                    onChange={(e) => setFirmware(e.target.value)}
                  />
                </Field>
                <Field label={t("Üretim Hattı / Bölge", "Production Line / Zone")}>
                  <Select disabled={!canEditAssets} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                    <option value="">{t("Atanmadı", "Unassigned")}</option>
                    {siteZones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t("Kritiklik", "Criticality")}>
                  <Select
                    disabled={!canEditAssets}
                    value={criticality}
                    onChange={(e) => setCriticality(e.target.value as Criticality)}
                  >
                    {(Object.keys(CRITICALITY_LABEL) as Criticality[]).map((c) => (
                      <option key={c} value={c}>
                        {CRITICALITY_LABEL[c]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {(Object.keys(contextLabels) as ContextField[]).map(field => <Field key={field} label={t(contextLabels[field][0], contextLabels[field][1])}>
                  <Input disabled={!canEditAssets} maxLength={field === "process_description" ? 500 : 200}
                    value={context[field] ?? ""} onChange={e => setContext(previous => ({ ...previous, [field]: e.target.value }))} />
                </Field>)}
              </div>
              <fieldset className="grid gap-3 border border-fg-border px-3 pb-3 sm:grid-cols-2">
                <legend className="px-2 text-sm font-medium">{t("Kimlik alanlarının ayrı doğrulaması", "Independent identity verification")}</legend>
                {(Object.keys(IDENTITY_FIELDS) as IdentityField[]).map(field => {
                  const evidence = asset.field_evidence?.[field];
                  const matchesSaved = draft[field] === (asset[field] ?? "");
                  const confirmed = evidence?.status === "verified" && matchesSaved;
                  const action = confirmed ? "unverify" : "verify";
                  return <div key={field} className="text-xs">
                    <div className="mb-1 text-fg-secondary">{t(IDENTITY_FIELDS[field][0], IDENTITY_FIELDS[field][1])} · {fieldStatus(evidence?.status, t)}
                      {evidence && ` · ${intelligenceSourceLabel(evidence.source, t)}`}
                    </div>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" disabled={!canEditAssets || !draft[field]} checked={verification[field] === action}
                        aria-label={`${t(IDENTITY_FIELDS[field][0], IDENTITY_FIELDS[field][1])} · ${confirmed ? t("Teyidi geri al", "Revoke confirmation") : t("Alanı doğrula", "Verify field")}`}
                        onChange={e => setVerification(previous => ({ ...previous, [field]: e.target.checked ? action : undefined }))} />
                      {confirmed ? t("Kaydederken teyidi geri al", "Revoke confirmation on save")
                        : t("Kaydederken bu alanı doğrula", "Verify this field on save")}
                    </label>
                  </div>;
                })}
              </fieldset>
              <label className="flex items-center gap-2 pt-1 text-xs font-medium text-fg-text">
                <input
                  type="checkbox"
                  disabled={!canEditAssets}
                  checked={isVerified}
                  onChange={(e) => setIsVerified(e.target.checked)}
                />
                {t(
                  "Bu kaydı envanterde doğrulanmış olarak işaretle",
                  "Mark this device record as verified in the inventory",
                )}
              </label>

              <ErrorBox error={updateMut.error} />
              {savedNotice && (
                <div role="status" className="border-b border-fg-border py-2 text-sm">
                  {t(
                    "Değişiklikler kaydedildi ve denetim kaydına işlendi.",
                    "Changes saved and recorded in the audit log.",
                  )}
                </div>
              )}

              {canEditAssets && (
                <Button type="submit" disabled={updateMut.isPending}>
                  {updateMut.isPending
                    ? t("Kaydediliyor…", "Saving…")
                    : t("Değişiklikleri Kaydet", "Save Changes")}
                </Button>
              )}
            </form>
    </section> : <div role="tabpanel" tabIndex={0} id={panelId} aria-labelledby={`${tabId}-${activeTab}`}>
      {activeTab === "overview" && <AssetGeneral asset={asset} site={site?.name} zone={currentZone?.name} sensor={captureSensor?.name} findingScope={findingScope}
        communications={asset.communications.length} sessions={asset.communications.length ? totalConnections : null}
        open={openFindings.length} score={maxRiskScore} onEvidence={showEvidence} />}
      {activeTab === "evidence" && <AssetEvidence asset={asset} />}
      {activeTab === "communications" && <AssetCommunications asset={asset} />}
      {activeTab === "findings" && <>
        <AssetFindings asset={asset} />
        {riskBreakdownSegments.some(segment => typeof breakdown[segment.key] === "number") && <section className="fg-asset-section">
          <h2>{t("En yüksek bulgunun puan bileşenleri", "Highest finding score breakdown")}</h2>
          <ul className="fg-asset-summary">{riskBreakdownSegments.filter(segment => typeof breakdown[segment.key] === "number")
            .map(segment => <li key={segment.key}>{segment.label} <strong className="font-mono">{breakdown[segment.key]}</strong></li>)}</ul>
        </section>}
      </>}
      {activeTab === "history" && <AssetHistory asset={asset} canReadAudit={canAdmin} auditLoading={audit.isLoading} auditError={audit.error}
        audit={audit.data?.items.filter(item => item.target_type === "asset" && item.target_id === asset.id) ?? []}
        limited={Boolean(audit.data && audit.data.total > audit.data.items.length)} />}
    </div>}
  </div>;
}
