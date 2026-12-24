import { useDemoPresence, useEvidenceScope } from "../hooks/useEvidenceScope";
import { OperationalEmpty } from "../components/OperationalEmpty";
import type { AssetPage } from "../types/api";
import type { EvidenceScope } from "../types/api";
import { evidenceScopeLabel, evidenceScopes } from "../utils/telemetryStatus";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { DeviceTypeOptions } from "../components/DeviceTypeOptions";
import { deviceTypeLabel } from "../components/assetTaxonomy";
import { assetName, classificationReason, currentAssetFindings, deviceEvidenceScope, fieldStatus, inventoryApproval, localAssetMatch } from "../components/assetRecords";
import { AssetGeneral, PlainSeverity } from "../components/AssetDossier";
import { DeviceHardwareThumb } from "../components/deviceVisuals";
import { DataTable, LoadingSkeleton, Tabs } from "../components/foundation";
import {
  Button,
  Card,
  CopyButton,
  CRITICALITY_LABEL,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  SlideOverDrawer,
  formatDate,
} from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api, apiDownload } from "../services/api";
import { downloadJsonFile } from "../utils/download";
import "./assets-workspace.css";
import type {
  AssetBulkVerifyResult,
  AssetDetail,
  Criticality,
  CsvImportResult,
  Site,
  Zone,
} from "../types/api";

export default function AssetsPage() {
  const auth = useAuth();
  return <InventoryWorkspace key={auth.activeOrg?.id} auth={auth} />;
}

function InventoryWorkspace({ auth }: { auth: ReturnType<typeof useAuth> }) {
  const { activeOrg, canEditAssets } = auth;
  const { t } = useLang();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { key: navigationKey, state: navigationState } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedQuery = searchParams.get("q") ?? "";

  const [activeTab, setActiveTab] = useState<"inventory" | "zones">("inventory");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [drawerAssetId, setDrawerAssetId] = useState<string | null>(null);
  const [rowsPerPage, setRowsPerPage] = useState(15);
  const [pageIdx, setPageIdx] = useState(1);

  // Filtreler
  const [siteFilterId, setSiteFilterId] = useState(searchParams.get("site_id") ?? "");
  const { scope, selectScope } = useEvidenceScope();
  const [q, setQ] = useState(linkedQuery);
  const [ip, setIp] = useState("");
  const [mac, setMac] = useState("");
  const [assetType, setAssetType] = useState(searchParams.get("device_type") ?? searchParams.get("asset_type") ?? "");
  const [legacyTypeFilter, setLegacyTypeFilter] = useState(searchParams.has("asset_type") && !searchParams.has("device_type"));
  const [vendor, setVendor] = useState(searchParams.get("vendor") ?? "");
  const [modelFilter, setModelFilter] = useState("");
  const [protocolFilter, setProtocolFilter] = useState("");
  const [typeStatus, setTypeStatus] = useState("");
  const [zoneId, setZoneId] = useState(searchParams.get("zone_id") ?? "");
  const [criticality, setCriticality] = useState("");
  const [verified, setVerified] = useState(searchParams.get("verified") ?? "");
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => {
    if (!navigationState?.globalSearch) return;
    setQ(linkedQuery);
    setSelectedIds([]);
    setPageIdx(1);
    setActiveTab("inventory");
  }, [navigationKey, navigationState, linkedQuery]);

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

  const serverOffset = Math.max(0, (pageIdx - 1) * rowsPerPage);
  const params = new URLSearchParams();
  if (siteFilterId) params.set("site_id", siteFilterId);
  if (q.trim()) params.set("q", q.trim());
  if (ip.trim()) params.set("ip", ip.trim());
  if (mac.trim()) params.set("mac", mac.trim());
  if (assetType) params.set(legacyTypeFilter ? "asset_type" : "device_type", assetType);
  if (vendor.trim()) params.set("vendor", vendor.trim());
  if (zoneId) params.set("zone_id", zoneId);
  if (criticality) params.set("criticality", criticality);
  if (verified !== "") params.set("is_verified", verified);
  const clientFilters = { model: modelFilter, protocol: protocolFilter, typeStatus };
  const localFiltering = Boolean(modelFilter.trim() || protocolFilter.trim() || typeStatus);
  const filteredInventory = Boolean(params.size || localFiltering);
  if (scope !== "all") params.set("scope", scope);
  const scopedParams = params.toString();
  params.set("limit", String(rowsPerPage));
  params.set("offset", String(serverOffset));

  const assetsQuery = useQuery({
    queryKey: ["assets", activeOrg?.id, localFiltering ? "complete-inventory" : "page", localFiltering ? scopedParams : params.toString()],
    queryFn: async ({ signal }) => {
      if (!localFiltering) return api<AssetPage>(`/assets?${params.toString()}`);
      const batch = new URLSearchParams(scopedParams);
      batch.set("limit", "200");
      const first = await api<AssetPage>(`/assets?${batch}`);
      const items = [...first.items];
      for (let offset = 200; offset < first.total; offset += 200) {
        signal.throwIfAborted();
        batch.set("offset", String(offset));
        items.push(...(await api<AssetPage>(`/assets?${batch}`)).items);
      }
      return { ...first, items: [...new Map(items.map(item => [item.id, item])).values()] };
    },
    enabled: !!activeOrg,
  });
  const organizationCount = useQuery({
    queryKey: ["assets", activeOrg?.id, "inventory-count", scope],
    queryFn: () => api<AssetPage>(`/assets?limit=1&scope=${scope}`),
    enabled: !!activeOrg && filteredInventory,
  });

  useEffect(() => {
    setSelectedIds([]);
    setPageIdx(1);
  }, [scopedParams, modelFilter, protocolFilter, typeStatus]);

  const drawerAssetQuery = useQuery({
    queryKey: ["asset", activeOrg?.id, drawerAssetId],
    queryFn: () => api<AssetDetail>(`/assets/${drawerAssetId}`),
    enabled: !!activeOrg && !!drawerAssetId,
  });
  const drawerScope = scope === "all" && drawerAssetQuery.data ? deviceEvidenceScope(drawerAssetQuery.data) : scope;
  const drawerFindings = currentAssetFindings(drawerAssetQuery.data?.risk_findings ?? [], drawerScope);

  // CSV İçe Aktarma
  const [showImport, setShowImport] = useState(false);
  const [importSiteId, setImportSiteId] = useState("");
  const [csvContent, setCsvContent] = useState("");
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null);
  const [bulkVerifyNotice, setBulkVerifyNotice] = useState<string | null>(null);

  const importMut = useMutation({
    mutationFn: (body: { site_id: string; csv_content: string }) =>
      api<CsvImportResult>("/assets/import", { method: "POST", body }),
    onSuccess: async (res) => {
      setImportResult(res);
      await qc.invalidateQueries({ queryKey: ["assets", activeOrg?.id] });
    },
  });

  const bulkVerifyMut = useMutation({
    mutationFn: (ids?: string[]) =>
      api<AssetBulkVerifyResult>("/assets/bulk-verify", {
        method: "POST",
        body: {
          ...(ids ? { asset_ids: ids } : {}),
          ...(zoneId ? { zone_id: zoneId } : {}),
          ...(siteFilterId ? { site_id: siteFilterId } : {}),
        },
      }),
    onSuccess: async (res) => {
      setBulkVerifyNotice(
        t(
          `${res.verified_count} cihaz doğrulandı ve ilgili yeni cihaz risk bulguları otomatik çözüldü.`,
          `${res.verified_count} devices verified and related new-asset risk findings resolved automatically.`,
        ),
      );
      setSelectedIds([]);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["assets", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
      ]);
    },
  });

  const sites = sitesQuery.data ?? [];
  const zones = zonesQuery.data ?? [];
  const matching = (assetsQuery.isError ? [] : assetsQuery.data?.items ?? []).filter(asset => !localFiltering || localAssetMatch(asset, clientFilters));
  const assets = localFiltering ? matching.slice(serverOffset, serverOffset + rowsPerPage) : matching;
  const total = localFiltering ? matching.length : assetsQuery.data?.total ?? 0;
  const effectiveSiteId = importSiteId || sites[0]?.id || "";

  const counts = assetsQuery.isError ? undefined : assetsQuery.data?.counts;
  const unfilteredInventory = filteredInventory ? organizationCount : assetsQuery;
  const operationalEmpty = scope === "sensor" && unfilteredInventory.isSuccess && unfilteredInventory.data.total === 0;
  const hasDemo = useDemoPresence(activeOrg?.id, "assets", operationalEmpty);
  const totalInventory = filteredInventory ? organizationCount.data?.total : counts?.total;
  const filteredPageIds = assets.filter(asset => !asset.is_verified).map(asset => asset.id);

  // Sunucu Taraflı SQL Sayfalama (Server-Side Pagination)
  const totalPages = Math.max(1, Math.ceil(total / rowsPerPage));
  const safePage = Math.min(pageIdx, totalPages);
  const startOffset = (safePage - 1) * rowsPerPage;
  const pagedAssets = assets;

  // Aktif filtre rozetleri
  const activeFilterChips: { key: string; label: string; clear: () => void }[] = [];
  if (siteFilterId) {
    const sName = sites.find((s) => s.id === siteFilterId)?.name ?? siteFilterId;
    activeFilterChips.push({
      key: "site",
      label: `${t("Fabrika", "Site")}: ${sName}`,
      clear: () => {
        setSiteFilterId("");
        setPageIdx(1);
        setSearchParams({});
      },
    });
  }
  if (q.trim()) {
    activeFilterChips.push({
      key: "q",
      label: `${t("Arama", "Search")}: "${q.trim()}"`,
      clear: () => {
        setQ("");
        setSearchParams({});
      },
    });
  }
  if (assetType) {
    activeFilterChips.push({
      key: "type",
      label: `${t("Tür", "Type")}: ${deviceTypeLabel(assetType, t)}`,
      clear: () => setAssetType(""),
    });
  }
  if (vendor.trim()) {
    activeFilterChips.push({
      key: "vendor",
      label: `${t("Üretici", "Vendor")}: ${vendor.trim()}`,
      clear: () => setVendor(""),
    });
  }
  if (zoneId) {
    const zName = zones.find((z) => z.id === zoneId)?.name ?? zoneId;
    activeFilterChips.push({
      key: "zone",
      label: `${t("Bölge", "Zone")}: ${zName}`,
      clear: () => setZoneId(""),
    });
  }
  if (criticality) {
    activeFilterChips.push({
      key: "crit",
      label: `${t("Kritiklik", "Criticality")}: ${CRITICALITY_LABEL[criticality as Criticality]}`,
      clear: () => setCriticality(""),
    });
  }
  if (verified !== "") {
    activeFilterChips.push({
      key: "ver",
      label: `${t("Doğrulama", "Verification")}: ${
        verified === "true" ? t("Doğrulanmış", "Verified") : t("Doğrulanmamış", "Unverified")
      }`,
      clear: () => setVerified(""),
    });
  }

  for (const [key, value, label, clear] of [
    ["ip", ip, "IP", () => setIp("")], ["mac", mac, "MAC", () => setMac("")],
    ["model", modelFilter, t("Model", "Model"), () => setModelFilter("")],
    ["protocol", protocolFilter, t("Protokol", "Protocol"), () => setProtocolFilter("")],
    ["typeStatus", typeStatus, t("Tür teyidi", "Type confirmation"), () => setTypeStatus("")],
  ] as const) {
    if (value.trim()) activeFilterChips.push({ key, label: `${label} · ${key === "typeStatus"
      ? value === "unknown" ? t("Kayıt yok", "No record") : fieldStatus(value as "verified" | "unverified" | "inferred", t) : value}`, clear });
  }

  function handleImport(e: FormEvent) {
    e.preventDefault();
    if (!effectiveSiteId || !csvContent.trim()) return;
    importMut.mutate({ site_id: effectiveSiteId, csv_content: csvContent });
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function handleExportFilteredJson() {
    if (assets.length === 0) return;
    const payload = {
      exported_at: new Date().toISOString(),
      organization: activeOrg?.name ?? null,
      total_filtered: total,
      exported_page_items: assets.length,
      assets: assets.map((a) => ({
        id: a.id,
        name: a.name,
        hostname: a.hostname,
        ip_address: a.ip_address,
        mac_address: a.mac_address,
        asset_type: a.asset_type,
        device_type: a.device_type,
        form_factor: a.form_factor,
        field_evidence: a.field_evidence,
        purdue_level: a.purdue_level,
        vendor: a.vendor,
        model: a.model,
        firmware_version: a.firmware_version,
        criticality: a.criticality,
        is_verified: a.is_verified,
        is_external: a.is_external,
        observed_protocols: a.observed_protocols ?? [],
        last_seen_at: a.last_seen_at,
      })),
    };
    downloadJsonFile("factoryguard-assets-filtered.json", payload);
  }

  return (
    <div className="fg-asset-workspace fg-asset-inventory space-y-4">
      <PageHeader
        title={t("Cihaz envanteri", "Device inventory")}
        subtitle={totalInventory == null || assetsQuery.isError ? "—" :
          t(`${assets.length} görüntülenen / ${totalInventory} toplam cihaz`, `${assets.length} displayed / ${totalInventory} total devices`)}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={assets.length === 0}
              onClick={handleExportFilteredJson}
            >
              {t("↓ Bu Sayfa JSON", "↓ Export Page JSON")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => void apiDownload("/reports/inventory?format=csv&include_intelligence=true", "factoryguard-inventory.csv")}
            >
              {t("↓ Tüm Envanter CSV", "↓ All Inventory CSV")}
            </Button>
            {canEditAssets && (
              <Button variant="primary" onClick={() => setShowImport((v) => !v)}>
                {showImport
                  ? t("İçe Aktarmayı Kapat", "Close Import")
                  : t("+ CSV Envanter İçe Aktar", "+ Import CSV Inventory")}
              </Button>
            )}
          </>
        }
      />

      {showImport && canEditAssets && (
        <Card
          title={t("CSV ile Envanter İçe Aktar", "Import Inventory via CSV")}
          subtitle={t("Mevcut fabrika varlık listesini toplu olarak içe aktarın", "Bulk import your existing plant asset list")}
        >
          <form onSubmit={handleImport} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label={t("Hedef Fabrika *", "Target Site *")}>
                <Select value={effectiveSiteId} onChange={(e) => setImportSiteId(e.target.value)}>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("CSV Dosyası Seç", "Select CSV File")}>
                <label className="flex h-9 cursor-pointer items-center justify-between rounded-[4px] border border-dashed border-fg-border bg-fg-elevated px-3 text-xs text-fg-text hover:border-fg-accent">
                  <span className="truncate">
                    {csvContent
                      ? t("CSV içeriği yüklendi", "CSV content loaded")
                      : t("CSV dosyası seçin…", "Choose a CSV file…")}
                  </span>
                  <span className="ml-2 rounded bg-[#1C2434] px-2 py-0.5 text-[11px] font-medium text-white">
                    {t("Gözat", "Browse")}
                  </span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) file.text().then((txt) => setCsvContent(txt));
                    }}
                  />
                </label>
              </Field>
            </div>
            <Field label={t("CSV İçeriği", "CSV Content")}>
              <textarea
                rows={4}
                className="w-full rounded-[6px] border border-fg-border bg-white p-2.5 font-mono text-xs text-fg-text focus:border-fg-accent focus:outline-none dark:border-[#2A364F] dark:bg-fg-elevated dark:text-fg-text dark:focus:border-fg-accent"
                placeholder={
                  "name,ip_address,mac_address,hostname,asset_type,vendor,model,firmware_version,zone,criticality,is_verified\nPLC-01,192.168.10.20,00:11:22:33:44:20,plc01,plc,Siemens,S7-1500,V2.9,Line-1,high,true"
                }
                value={csvContent}
                onChange={(e) => setCsvContent(e.target.value)}
              />
            </Field>
            <ErrorBox error={importMut.error} />
            {importResult && (
              <div className="rounded-[4px] border border-fg-border bg-fg-elevated p-3 text-xs">
                <div className="font-semibold text-fg-text">
                  {t(
                    `İşlenen: ${importResult.processed_rows} · Yeni: ${importResult.created} · Güncellenen: ${importResult.updated} · Hatalı: ${importResult.errors.length}`,
                    `Processed: ${importResult.processed_rows} · Created: ${importResult.created} · Updated: ${importResult.updated} · Errors: ${importResult.errors.length}`,
                  )}
                </div>
              </div>
            )}
            <Button type="submit" disabled={importMut.isPending || !csvContent.trim()}>
              {importMut.isPending ? t("İçe Aktarılıyor…", "Importing…") : t("CSV'yi İçe Aktar", "Import CSV")}
            </Button>
          </form>
        </Card>
      )}


      <section className="fg-asset-inventory-body">
        {/* Üst Sekme ve Filtre Araç Çubuğu */}
        <div className="fg-asset-inventory-tools flex flex-wrap items-center justify-between gap-3 border-b border-fg-border py-3">
          <Tabs label={t("Envanter görünümü", "Inventory view")} value={activeTab} onChange={setActiveTab}
            options={[
              { value: "inventory", label: t(`Cihaz Listesi (${total})`, `Device List (${total})`) },
              { value: "zones", label: t(`Bölgeler ve Purdue (${zones.length})`, `Zones & Purdue (${zones.length})`) },
            ]} />

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-44 max-w-full">
              <Select aria-label={t("Veri kapsamı", "Evidence scope")} value={scope} onChange={event => selectScope(event.target.value as EvidenceScope, ["id"])}>
                {evidenceScopes.map(value => <option key={value} value={value}>{evidenceScopeLabel(value, t)}</option>)}
              </Select>
            </div>
            <div className="w-60">
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPageIdx(1);
                }}
                aria-label={t("Envanterde ara", "Search inventory")}
                placeholder={t("Cihaz adı, IP, MAC veya model ara…", "Search name, IP, MAC or model…")}
              />
            </div>
            <Button
              variant={showFilters ? "outline" : "secondary"}
              aria-expanded={showFilters} aria-controls="fg-inventory-filters" onClick={() => setShowFilters((v) => !v)}
            >
              {t(`Filtreler (${activeFilterChips.length}) ▾`, `Filters (${activeFilterChips.length}) ▾`)}
            </Button>
            {canEditAssets && (
              <Button
                variant="secondary"
                disabled={bulkVerifyMut.isPending || !counts || counts.unverified === 0
                  || (selectedIds.length === 0 && filteredInventory && filteredPageIds.length === 0)}
                onClick={() => bulkVerifyMut.mutate(selectedIds.length > 0 ? selectedIds
                  : filteredInventory ? filteredPageIds : undefined)}
              >
                {bulkVerifyMut.isPending
                  ? t("Doğrulanıyor…", "Verifying…")
                  : selectedIds.length > 0
                    ? t(`Seçili ${selectedIds.length} Cihazı Doğrula`, `Verify ${selectedIds.length} Selected`)
                    : filteredInventory
                      ? t("Bu sayfadaki filtreli varlıkları doğrula", "Verify filtered assets on this page")
                      : t("Organizasyondaki varlıkları doğrula", "Verify all organization assets")}
              </Button>
            )}
          </div>
        </div>

        {/* Açılır Detaylı Filtre Çekmecesi */}
        {showFilters && (
          <div id="fg-inventory-filters" className="fg-asset-filter-grid">
            <Field label={t("IP Adresi", "IP Address")}>
              <Input placeholder="192.168.10..." value={ip} onChange={(e) => setIp(e.target.value)} />
            </Field>
            <Field label={t("MAC Adresi", "MAC Address")}>
              <Input placeholder="00:1b:1b..." value={mac} onChange={(e) => setMac(e.target.value)} />
            </Field>
            <Field label={t("Cihaz Türü", "Device Type")}>
              <Select value={assetType} onChange={(e) => { setLegacyTypeFilter(false); setAssetType(e.target.value); }}>
                <option value="">{t("Tümü", "All")}</option>
                <DeviceTypeOptions />
              </Select>
            </Field>
            <Field label={t("Üretici", "Vendor")}>
              <Input placeholder="Siemens, Omron…" value={vendor} onChange={(e) => setVendor(e.target.value)} />
            </Field>
            <Field label={t("Bölge", "Zone")}>
              <Select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                {zones.filter(zone => !siteFilterId || zone.site_id === siteFilterId).map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Envanter onayı", "Inventory approval")}>
              <Select value={verified} onChange={(e) => setVerified(e.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                <option value="true">{t("Doğrulanmış", "Verified")}</option>
                <option value="false">{t("Doğrulanmamış", "Unverified")}</option>
              </Select>
            </Field>
            <Field label={t("Tesis", "Site")}>
              <Select value={siteFilterId} onChange={event => { setSiteFilterId(event.target.value); setZoneId(""); }}>
                <option value="">{t("Tümü", "All")}</option>
                {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
              </Select>
            </Field>
            <Field label={t("Kritiklik", "Criticality")}>
              <Select value={criticality} onChange={event => setCriticality(event.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                {(Object.keys(CRITICALITY_LABEL) as Criticality[]).map(value => <option key={value} value={value}>{CRITICALITY_LABEL[value]}</option>)}
              </Select>
            </Field>
            <Field label={t("Model veya model ailesi", "Model or model family")}>
              <Input value={modelFilter} onChange={event => setModelFilter(event.target.value)} />
            </Field>
            <Field label={t("Gözlemlenen protokol", "Observed protocol")}>
              <Input value={protocolFilter} onChange={event => setProtocolFilter(event.target.value)} />
            </Field>
            <Field label={t("Tür teyidi", "Type confirmation")}>
              <Select value={typeStatus} onChange={event => setTypeStatus(event.target.value)}>
                <option value="">{t("Tümü", "All")}</option>
                {(["verified", "unverified", "inferred"] as const).map(status => <option key={status} value={status}>{fieldStatus(status, t)}</option>)}
                <option value="unknown">{t("Teyit kaydı yok", "No confirmation record")}</option>
              </Select>
            </Field>
          </div>
        )}

        {activeFilterChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-fg-border px-5 py-2.5">
            {activeFilterChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1.5 rounded-[3px] border border-fg-border bg-fg-elevated px-2.5 py-0.5 text-xs font-medium text-fg-text"
              >
                <span>{chip.label}</span>
                <button
                  type="button"
                  aria-label={t(`${chip.label} filtresini kaldır`, `Remove ${chip.label} filter`)} onClick={chip.clear}
                  className="text-fg-secondary hover:text-fg-text"
                >
                  ×
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => {
                setQ("");
                setIp("");
                setMac("");
                setAssetType("");
                setVendor("");
                setZoneId("");
                setCriticality("");
                setVerified("");
                setSiteFilterId(""); setModelFilter(""); setProtocolFilter(""); setTypeStatus("");
                setSearchParams({});
              }}
              className="text-xs font-semibold text-fg-accent hover:underline"
            >
              {t("Filtreleri Temizle", "Clear Filters")}
            </button>
          </div>
        )}

        {bulkVerifyNotice && (
          <div role="status" className="border-b border-fg-border px-3 py-2 text-sm">
            {bulkVerifyNotice}
          </div>
        )}

        <div className="px-5">
          <ErrorBox error={assetsQuery.error || bulkVerifyMut.error} />
        </div>

        {activeTab === "zones" ? (
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {zones.map((z) => {
              const zAssets = assets.filter((a) => a.zone_id === z.id);
              return (
                <div
                  key={z.id}
                  className="flex min-w-0 flex-col justify-between border-b border-fg-border py-3"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-fg-text">{z.name}</span>
                      <PlainSeverity value={z.criticality} />
                    </div>
                    <p className="mt-1 text-xs text-fg-secondary">
                      {z.description || t("Endüstriyel üretim bölgesi", "Industrial production zone")}
                    </p>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-fg-border pt-3 text-xs">
                    <span className="font-mono font-semibold text-fg-text">
                      {t(`${zAssets.length} cihaz`, `${zAssets.length} devices`)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setZoneId(z.id);
                        setActiveTab("inventory");
                      }}
                      className="font-semibold text-fg-accent hover:underline"
                    >
                      {t("Bölgedeki Cihazları Gör →", "View Devices in Zone →")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : assetsQuery.isLoading ? (
          <div className="p-5"><LoadingSkeleton label={t("Cihazlar yükleniyor…", "Loading devices…")} /></div>
        ) : assets.length === 0 ? (
          assetsQuery.isSuccess && (
            operationalEmpty ? <OperationalEmpty hasDemo={hasDemo} onDemo={() => selectScope("demo", ["id"])} /> : <Empty>{t("Filtrelere uygun cihaz bulunamadı.", "No devices match the current filters.")}</Empty>
          )
        ) : (
          <div>
            <DataTable label={t("Cihaz envanteri tablosu", "Device inventory table")} className="fg-asset-table fg-asset-inventory-table">
              <thead><tr>
                {canEditAssets && <th scope="col"><input type="checkbox" aria-label={t("Bu sayfadaki cihazları seç", "Select devices on this page")}
                  checked={pagedAssets.length > 0 && pagedAssets.every(a => selectedIds.includes(a.id))}
                  onChange={event => setSelectedIds(event.target.checked ? pagedAssets.map(a => a.id) : [])} /></th>}
                {[t("Cihaz", "Device"), t("IP adresi", "IP address"), t("Tür", "Type"), t("Tür teyidi", "Type confirmation"),
                  t("Envanter kaydı", "Inventory record"), t("Protokoller", "Protocols"), t("Son gözlem", "Last observed"),
                  t("İşlem", "Action")].map(title => <th scope="col" key={title}>{title}</th>)}
              </tr></thead>
              <tbody>{pagedAssets.map(a => {
                const primaryName = assetName(a, t);
                const status = a.field_evidence?.device_type?.status;
                const detail = `/assets/${encodeURIComponent(a.id)}`;
                return <tr key={a.id} data-selected={selectedIds.includes(a.id) || drawerAssetId === a.id}>
                  {canEditAssets && <td><input type="checkbox" checked={selectedIds.includes(a.id)}
                    aria-label={t(`${primaryName} seç`, `Select ${primaryName}`)} onChange={() => toggleSelect(a.id)} /></td>}
                  <td><Link to={detail} className="fg-asset-device-name">
                    <DeviceHardwareThumb assetType={a.asset_type} deviceType={a.device_type} formFactor={a.form_factor} />
                    <span><strong>{primaryName}</strong>{a.hostname && a.hostname !== primaryName && <small className="block font-mono text-fg-secondary">{a.hostname}</small>}</span>
                  </Link></td>
                  <td className="font-mono whitespace-nowrap">{a.ip_address || "—"}<CopyButton value={a.ip_address} label={t("IP adresini kopyala", "Copy IP address")} />
                    {a.is_external && <small className="block text-fg-secondary">{t("Dış ağ", "External")}</small>}
                    {a.mac_address && <small className="block text-fg-secondary">{a.mac_address}<CopyButton value={a.mac_address} label={t("MAC adresini kopyala", "Copy MAC address")} /></small>}</td>
                  <td>{deviceTypeLabel(a.device_type ?? a.asset_type, t)}</td>
                  <td className={status === "inferred" ? "text-fg-warning" : status === "verified" ? "" : "text-fg-secondary"}>{fieldStatus(status, t)}</td>
                  <td className={a.is_verified ? "" : "text-fg-secondary"}>{inventoryApproval(a.is_verified, t)}</td>
                  <td className="max-w-34 font-mono text-xs">{a.observed_protocols?.map(protocol => protocol.toUpperCase()).join(", ") || "—"}</td>
                  <td className="font-mono whitespace-nowrap text-xs">{formatDate(scope === "all" ? a.last_seen_at : a.scoped_last_observed_at)}</td>
                  <td className="whitespace-nowrap text-xs">
                    <Link className="fg-asset-link" to={detail}>{t("Ayrıntı", "Details")} ↗</Link>
                    <button type="button" className="fg-asset-link ml-2" onClick={() => setDrawerAssetId(a.id)}>{t("Hızlı incele", "Quick view")}</button>
                    {canEditAssets && !a.is_verified && <button type="button" className="fg-asset-link ml-2" disabled={bulkVerifyMut.isPending}
                      onClick={() => bulkVerifyMut.mutate([a.id])}>{t("Onayla", "Approve")}</button>}
                  </td>
                </tr>;
              })}</tbody>
            </DataTable>

            {/* Sayfalama Alt Çubuğu */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-fg-border px-5 py-3 text-xs text-fg-secondary">
              <div className="flex items-center gap-2">
                <span>{t("Sayfa başına satır:", "Rows per page:")}</span>
                <div className="w-20">
                  <Select
                    aria-label={t("Sayfa başına satır", "Rows per page")}
                    value={String(rowsPerPage)}
                    onChange={(e) => {
                      setRowsPerPage(Number(e.target.value));
                      setPageIdx(1);
                    }}
                  >
                    <option value="10">10</option>
                    <option value="15">15</option>
                    <option value="50">50</option>
                    <option value="100">100</option>
                    <option value="250">250</option>
                  </Select>
                </div>
              </div>

              <div>
                {t(
                  `Toplam ${total} kayıttan ${total === 0 ? 0 : startOffset + 1}–${Math.min(
                    startOffset + rowsPerPage,
                    total,
                  )} arası gösteriliyor`,
                  `Showing ${total === 0 ? 0 : startOffset + 1}–${Math.min(
                    startOffset + rowsPerPage,
                    total,
                  )} of ${total} records`,
                )}
              </div>

              <div className="flex items-center gap-1">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage <= 1}
                  onClick={() => setPageIdx((p) => Math.max(1, p - 1))}
                >
                  {t("‹ Önceki", "‹ Previous")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={safePage >= totalPages}
                  onClick={() => setPageIdx((p) => Math.min(totalPages, p + 1))}
                >
                  {t("Sonraki ›", "Next ›")}
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Sağdan Kayarak Açılan Cihaz & Dijital İkiz İnceleme Çekmecesi (SlideOverDrawer) */}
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
            <PlainSeverity value={drawerAssetQuery.data.criticality} />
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
                    {t("Cihazı Doğrula", "Verify Asset")}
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
        ) : drawerAssetQuery.isError ? (
          <ErrorBox error={drawerAssetQuery.error} />
        ) : !drawerAssetQuery.data ? (
          <Empty>{t("Cihaz bulunamadı.", "Device not found.")}</Empty>
        ) : (
          <div className="fg-asset-workspace fg-asset-quick space-y-4 text-xs">
            <AssetGeneral asset={drawerAssetQuery.data} findingScope={drawerScope}
              site={sites.find(site => site.id === drawerAssetQuery.data?.site_id)?.name}
              zone={zones.find(zone => zone.id === drawerAssetQuery.data?.zone_id)?.name}
              communications={drawerAssetQuery.data.communications.length}
              sessions={drawerAssetQuery.data.communications.length ? drawerAssetQuery.data.communications.reduce((sum, item) => sum + item.connection_count, 0) : null}
              open={drawerFindings.length}
              score={drawerFindings.length ? Math.max(...drawerFindings.map(item => item.score)) : null}
              onEvidence={() => navigate(`/assets/${encodeURIComponent(drawerAssetQuery.data!.id)}?tab=evidence`)} />

            {/* Sınıflandırma Kanıtları */}
            <div className="border-t border-fg-border py-3">
              <div className="font-bold text-fg-text">
                {t("Kanıta Dayalı Sınıflandırma & Protokoller", "Evidence-Based Classification & Protocols")}
              </div>
              <div className="mt-1 text-fg-secondary">{deviceTypeLabel(drawerAssetQuery.data.device_type ?? drawerAssetQuery.data.asset_type, t)} · {fieldStatus(drawerAssetQuery.data.field_evidence?.device_type?.status, t)}</div>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-fg-secondary">
                {drawerAssetQuery.data.classification_reasons.map((r, idx) => (
                  <li key={idx}>{classificationReason(r, t)}</li>
                ))}
              </ul>
            </div>

            {/* Açık Risk Bulguları Özeti */}
            <div className="border-t border-fg-border">
              <div className="flex items-center justify-between border-b border-fg-border px-4 py-2.5 font-bold text-fg-text dark:border-fg-border">
                <span>
                  {t(
                    `Cihazın Açık Risk Bulguları (${drawerFindings.length})`,
                    `Open Device Risk Findings (${drawerFindings.length})`,
                  )}
                </span>
                <Link to="/risks" className="text-fg-accent hover:underline">
                  {t("Risk Merkezinde Gör →", "View in Risk Center →")}
                </Link>
              </div>
              {drawerFindings.length === 0 ? (
                <div className="p-4 text-fg-secondary">
                  {t("Bu cihaz için açık risk bulgusu yok.", "No open risk findings for this device.")}
                </div>
              ) : (
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                  {drawerFindings.slice(0, 5).map((rf) => (
                    <div key={rf.id} className="px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-fg-text">{rf.title}</span>
                        <div className="flex items-center gap-1.5">
                          <PlainSeverity value={rf.severity} />
                          <span className="font-mono font-bold text-fg-text tabular-nums">
                            {rf.score}/100
                          </span>
                        </div>
                      </div>
                      <p className="mt-1 text-[11px] text-fg-secondary">{rf.recommendation}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
