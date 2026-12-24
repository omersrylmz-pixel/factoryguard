import { INDUSTRIES } from "../components/assetTaxonomy";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Card,
  CopyButton,
  CRITICALITY_LABEL,
  CriticalityBadge,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  ROLE_LABEL,
  Select,
  StatCard,
  formatAuditAction,
  formatAuditTarget,
  formatDate,
} from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api } from "../services/api";
import { downloadCsvFile } from "../utils/download";
import type {
  AuditLog,
  Criticality,
  MaintenanceRunOut,
  Member,
  MfaSetupOut,
  Organization,
  Page,
  Site,
  Zone,
} from "../types/api";

export default function SettingsPage() {
  const { user, activeOrg, canAdmin, reloadMe } = useAuth();
  const { t } = useLang();
  const qc = useQueryClient();

  // RFC 6238 TOTP MFA Durumu
  const [mfaSetup, setMfaSetup] = useState<MfaSetupOut | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaDisableCode, setMfaDisableCode] = useState("");
  const [mfaMessage, setMfaMessage] = useState<string | null>(null);

  const ssoConfigQuery = useQuery({
    queryKey: ["sso-config"],
    queryFn: () =>
      api<{
        local_auth_enabled: boolean;
        totp_mfa_supported: boolean;
        ldap_enabled: boolean;
        ldap_server_url: string | null;
        oidc_enabled: boolean;
        oidc_provider_name: string | null;
      }>("/auth/sso-config"),
  });

  const mfaSetupMut = useMutation({
    mutationFn: () => api<MfaSetupOut>("/auth/mfa/setup", { method: "POST" }),
    onSuccess: (res) => {
      setMfaSetup(res);
      setMfaMessage(null);
    },
  });

  const mfaEnableMut = useMutation({
    mutationFn: (code: string) =>
      api<{ mfa_enabled: boolean }>("/auth/mfa/enable", {
        method: "POST",
        body: { code },
      }),
    onSuccess: async () => {
      setMfaSetup(null);
      setMfaCode("");
      setMfaMessage("TOTP iki aşamalı doğrulama etkinleştirildi.");
      await reloadMe();
    },
  });

  const mfaDisableMut = useMutation({
    mutationFn: (code: string) =>
      api<{ mfa_enabled: boolean }>("/auth/mfa/disable", {
        method: "POST",
        body: { code },
      }),
    onSuccess: async () => {
      setMfaDisableCode("");
      setMfaSetup(null);
      setMfaMessage("TOTP iki aşamalı doğrulama devre dışı bırakıldı.");
      await reloadMe();
    },
  });

  // Veri Saklama (Retention) & Zamanlanmış Risk Bakımı
  const [retentionDays, setRetentionDays] = useState("90");
  const [maintenanceResult, setMaintenanceResult] = useState<MaintenanceRunOut | null>(null);

  const maintenanceMut = useMutation({
    mutationFn: (days: number) =>
      api<MaintenanceRunOut>(
        `/organizations/${activeOrg!.id}/maintenance/run`,
        { method: "POST", body: { retention_days: days } },
      ),
    onSuccess: async (res) => {
      setMaintenanceResult(res);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["audit-logs", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["risks", activeOrg?.id] }),
      ]);
    },
  });

  const orgQuery = useQuery({
    queryKey: ["org", activeOrg?.id],
    queryFn: () => api<Organization>(`/organizations/${activeOrg!.id}`),
    enabled: !!activeOrg,
  });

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

  const membersQuery = useQuery({
    queryKey: ["members", activeOrg?.id],
    queryFn: () => api<Member[]>(`/organizations/${activeOrg!.id}/members`),
    enabled: !!activeOrg && canAdmin,
  });

  const auditQuery = useQuery({
    queryKey: ["audit-logs", activeOrg?.id, 25],
    queryFn: () => api<Page<AuditLog>>("/audit-logs?limit=25"),
    enabled: !!activeOrg && canAdmin,
  });

  // Organizasyon adı güncelleme
  const [orgName, setOrgName] = useState("");
  const updateOrgMut = useMutation({
    mutationFn: (name: string) =>
      api<Organization>(`/organizations/${activeOrg!.id}`, {
        method: "PATCH",
        body: { name },
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["org", activeOrg?.id] }),
        reloadMe(),
      ]);
      setOrgName("");
    },
  });

  // Yeni Fabrika (Site) — placeholder ile gösterilir, önceden doldurulmuş koyu değer kullanılmaz
  const [siteName, setSiteName] = useState("");
  const [siteIndustry, setSiteIndustry] = useState("");
  const [siteTimezone, setSiteTimezone] = useState("");
  const createSiteMut = useMutation({
    mutationFn: (body: { name: string; industry: string | null; timezone: string }) =>
      api<Site>("/sites", { method: "POST", body }),
    onSuccess: async () => {
      setSiteName("");
      setSiteIndustry("");
      setSiteTimezone("");
      await qc.invalidateQueries({ queryKey: ["sites", activeOrg?.id] });
    },
  });

  const deleteSiteMut = useMutation({
    mutationFn: (id: string) => api<void>(`/sites/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["sites", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["zones", activeOrg?.id] }),
      ]);
    },
  });

  // Yeni Bölge (Zone)
  const [zoneSiteId, setZoneSiteId] = useState("");
  const [zoneName, setZoneName] = useState("");
  const [zoneCrit, setZoneCrit] = useState<Criticality>("medium");
  const [zoneDesc, setZoneDesc] = useState("");
  const createZoneMut = useMutation({
    mutationFn: (body: {
      site_id: string;
      name: string;
      criticality: Criticality;
      description: string | null;
    }) => api<Zone>("/zones", { method: "POST", body }),
    onSuccess: async () => {
      setZoneName("");
      setZoneDesc("");
      await qc.invalidateQueries({ queryKey: ["zones", activeOrg?.id] });
    },
  });

  const deleteZoneMut = useMutation({
    mutationFn: (id: string) => api<void>(`/zones/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["zones", activeOrg?.id] });
    },
  });

  // Yeni Kullanıcı / Üye Ekleme (RBAC)
  const [memberName, setMemberName] = useState("");
  const [memberEmail, setMemberEmail] = useState("");
  const [memberPassword, setMemberPassword] = useState("");
  const [memberRole, setMemberRole] = useState<"admin" | "analyst" | "viewer">("analyst");

  const addMemberMut = useMutation({
    mutationFn: (body: {
      full_name: string;
      email: string;
      password: string;
      role: "admin" | "analyst" | "viewer";
    }) =>
      api<Member>(`/organizations/${activeOrg!.id}/members`, {
        method: "POST",
        body,
      }),
    onSuccess: async () => {
      setMemberName("");
      setMemberEmail("");
      setMemberPassword("");
      setMemberRole("analyst");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["members", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["audit-logs", activeOrg?.id] }),
      ]);
    },
  });

  const updateMemberMut = useMutation({
    mutationFn: (args: {
      user_id: string;
      role?: "admin" | "analyst" | "viewer";
      is_active?: boolean;
    }) =>
      api<Member>(`/organizations/${activeOrg!.id}/members/${args.user_id}`, {
        method: "PATCH",
        body: {
          ...(args.role ? { role: args.role } : {}),
          ...(args.is_active !== undefined ? { is_active: args.is_active } : {}),
        },
      }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["members", activeOrg?.id] }),
        qc.invalidateQueries({ queryKey: ["audit-logs", activeOrg?.id] }),
      ]);
    },
  });

  const sites = sitesQuery.data ?? [];
  const zones = zonesQuery.data ?? [];
  const effectiveSiteId = zoneSiteId || sites[0]?.id || "";
  const planUpper = (orgQuery.data?.plan ?? "starter").toUpperCase();

  function handleUpdateOrg(e: FormEvent) {
    e.preventDefault();
    if (!orgName.trim()) return;
    updateOrgMut.mutate(orgName.trim());
  }

  function handleCreateSite(e: FormEvent) {
    e.preventDefault();
    createSiteMut.mutate({
      name: siteName.trim(),
      industry: siteIndustry.trim() || null,
      timezone: siteTimezone.trim() || "Europe/Istanbul",
    });
  }

  function handleCreateZone(e: FormEvent) {
    e.preventDefault();
    if (!effectiveSiteId) return;
    createZoneMut.mutate({
      site_id: effectiveSiteId,
      name: zoneName.trim(),
      criticality: zoneCrit,
      description: zoneDesc.trim() || null,
    });
  }

  function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!memberName.trim() || !memberEmail.trim() || memberPassword.length < 8) return;
    addMemberMut.mutate({
      full_name: memberName.trim(),
      email: memberEmail.trim(),
      password: memberPassword,
      role: memberRole,
    });
  }

  function formatMetadataEntries(meta: Record<string, unknown>): { k: string; v: string; full: string }[] {
    return Object.entries(meta)
      .filter(([, val]) => val !== null && val !== undefined && val !== "")
      .slice(0, 4)
      .map(([k, val]) => {
        const str = typeof val === "object" ? JSON.stringify(val) : String(val);
        const short = str.length > 24 ? `${str.slice(0, 12)}…` : str;
        return { k, v: short, full: str };
      });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb={t("Ayarlar & Bölgeler", "Settings & Zones")}
        title={t("Organizasyon, Fabrika, Bölge & RBAC Ayarları", "Organization, Site, Zone & RBAC Settings")}
        subtitle={t(
          "Çok kiracılı fabrika hiyerarşisi, üretim hattı güvenlik bölgeleri, kullanıcı yetkileri ve denetim izleri",
          "Multi-tenant plant hierarchy, production line security zones, user roles and audit logs",
        )}
      />

      {/* 4 TailAdmin StatCard (Sayısal veya kısa metrik değerler, tek satır) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={t("Aktif Lisans Planı", "Active License Plan")}
          value={planUpper}
          hint={orgQuery.data?.name ?? activeOrg?.name ?? "—"}
          badge={{
            text: ROLE_LABEL[activeOrg?.role ?? "owner"],
            tone: "teal",
          }}
          tone="teal"
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          }
        />
        <StatCard
          label={t("Kayıtlı Fabrikalar", "Registered Sites")}
          value={sites.length}
          hint={t("Fiziksel üretim tesisleri", "Physical manufacturing plants")}
          tone="navy"
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 21h18M5 21V7l7-4 7 4v14" />
            </svg>
          }
        />
        <StatCard
          label={t("Üretim Bölgeleri", "Production Zones")}
          value={zones.length}
          hint={t("ISA/IEC 62443 güvenlik segmentleri", "ISA/IEC 62443 security segments")}
          tone="teal"
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
            </svg>
          }
        />
        <StatCard
          label={t("Yetkili Kullanıcılar", "Authorized Members")}
          value={membersQuery.data?.length ?? 1}
          hint={t(
            `${auditQuery.data?.total ?? 0} kayıtlı denetim izi`,
            `${auditQuery.data?.total ?? 0} recorded audit events`,
          )}
          tone="emerald"
          badge={{ text: t("RBAC Aktif", "RBAC Active"), tone: "emerald" }}
          icon={
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
            </svg>
          }
        />
      </div>

      {/* Organizasyon Bilgisi */}
      <Card
        title={t("Organizasyon Kimliği", "Organization Identity")}
        subtitle={t(
          "Kurumsal kiracı adı ve sistem tanımlayıcıları",
          "Enterprise tenant name and system identifiers",
        )}
        actions={
          orgQuery.data && (
            <div className="inline-flex items-center gap-1.5 rounded border border-zinc-200 bg-zinc-50 px-2.5 py-1 font-mono text-[11px] text-zinc-600 dark:border-white/[0.08] dark:bg-[#18181B] dark:text-zinc-300">
              <span className="text-zinc-400">TENANT:</span>
              <span>{orgQuery.data.id.slice(0, 8)}…</span>
              <CopyButton
                value={orgQuery.data.id}
                label={t("Organizasyon kimliğini kopyala", "Copy Organization ID")}
              />
            </div>
          )
        }
      >
        {orgQuery.data && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
              <div className="rounded-[4px] border border-fg-border bg-fg-elevated p-3">
                <div className="text-[11px] font-medium text-slate-400 uppercase">
                  {t("Organizasyon Adı", "Organization Name")}
                </div>
                <div className="mt-1 text-sm font-bold text-fg-text">{orgQuery.data.name}</div>
              </div>
              <div className="rounded-[4px] border border-fg-border bg-fg-elevated p-3">
                <div className="text-[11px] font-medium text-slate-400 uppercase">
                  {t("Lisans Planı & Rol", "License Plan & Role")}
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-fg-accent">
                  {planUpper} · {ROLE_LABEL[orgQuery.data.role]}
                </div>
              </div>
              <div className="rounded-[4px] border border-fg-border bg-fg-elevated p-3">
                <div className="text-[11px] font-medium text-slate-400 uppercase">
                  {t("Oluşturulma Tarihi", "Created At")}
                </div>
                <div className="mt-1 font-mono text-xs text-slate-700">
                  {formatDate(orgQuery.data.created_at)}
                </div>
              </div>
            </div>

            {canAdmin && (
              <form onSubmit={handleUpdateOrg} className="flex max-w-md items-end gap-2 pt-1">
                <div className="flex-1">
                  <Field label={t("Organizasyon Adını Güncelle", "Update Organization Name")}>
                    <Input
                      placeholder={orgQuery.data.name}
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                    />
                  </Field>
                </div>
                <Button type="submit" disabled={updateOrgMut.isPending || !orgName.trim()}>
                  {t("Kaydet", "Save")}
                </Button>
              </form>
            )}
            <ErrorBox error={updateOrgMut.error} />
          </div>
        )}
      </Card>

      {/* Fabrikalar (Sites) */}
      <Card
        title={t(`Fabrikalar / Tesisler (${sites.length})`, `Sites / Plants (${sites.length})`)}
        subtitle={t(
          "Pasif sensörlerin ve üretim bölgelerinin bağlı olduğu fiziksel lokasyonlar",
          "Physical locations hosting passive sensors and production zones",
        )}
      >
        <div className="space-y-4">
          {canAdmin && (
            <form
              onSubmit={handleCreateSite}
              className="grid grid-cols-1 gap-3 rounded-[4px] border border-fg-border bg-fg-elevated p-4 sm:grid-cols-4"
            >
              <Field label={t("Fabrika Adı *", "Site Name *")}>
                <Input
                  required
                  placeholder={t("Örn: Gebze Ana Üretim Tesisi", "e.g. Gebze Main Plant")}
                  value={siteName}
                  onChange={(e) => setSiteName(e.target.value)}
                />
              </Field>
              <Field label={t("Endüstri / Sektör", "Industry / Sector")}>
                <Input
                  list="site-industry-options"
                  placeholder={t("Belirtilmedi", "Unspecified")}
                  value={siteIndustry}
                  onChange={(e) => setSiteIndustry(e.target.value)}
                />
                <datalist id="site-industry-options">
                  {Object.entries(INDUSTRIES).map(([id, [tr, en]]) => <option key={id} value={id} label={t(tr, en)} />)}
                </datalist>
              </Field>
              <Field label={t("Zaman Dilimi", "Timezone")}>
                <Input
                  placeholder="Europe/Istanbul"
                  value={siteTimezone}
                  onChange={(e) => setSiteTimezone(e.target.value)}
                />
              </Field>
              <div className="flex items-end">
                <Button type="submit" className="w-full" disabled={createSiteMut.isPending}>
                  {t("+ Fabrika Ekle", "+ Add Site")}
                </Button>
              </div>
            </form>
          )}

          <ErrorBox error={createSiteMut.error || deleteSiteMut.error} />

          {sitesQuery.isLoading ? (
            <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
          ) : sites.length === 0 ? (
            <Empty>{t("Henüz fabrika tanımlanmadı.", "No sites defined yet.")}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">{t("Fabrika Adı", "Site Name")}</th>
                    <th className="px-4 py-3">{t("Sektör", "Industry")}</th>
                    <th className="px-4 py-3">{t("Zaman Dilimi", "Timezone")}</th>
                    <th className="px-4 py-3">{t("Oluşturulma", "Created At")}</th>
                    {canAdmin && <th className="px-4 py-3 text-right">{t("İşlem", "Action")}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {sites.map((s) => (
                    <tr key={s.id} className="hover:bg-fg-elevated">
                      <td className="px-4 py-3 font-semibold text-fg-text">{s.name}</td>
                      <td className="px-4 py-3 text-fg-secondary">{s.industry && Object.hasOwn(INDUSTRIES, s.industry)
                        ? t(INDUSTRIES[s.industry as keyof typeof INDUSTRIES][0], INDUSTRIES[s.industry as keyof typeof INDUSTRIES][1]) : s.industry ?? "—"}</td>
                      <td className="px-4 py-3 font-mono text-slate-600">{s.timezone}</td>
                      <td className="px-4 py-3 font-mono text-slate-500">
                        {formatDate(s.created_at)}
                      </td>
                      {canAdmin && (
                        <td className="px-4 py-3 text-right">
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={deleteSiteMut.isPending}
                            onClick={() => deleteSiteMut.mutate(s.id)}
                          >
                            {t("Sil", "Delete")}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      {/* Bölgeler (Zones) */}
      <Card
        title={t(
          `Üretim Güvenlik Bölgeleri / Hücreler (${zones.length})`,
          `Production Security Zones / Cells (${zones.length})`,
        )}
        subtitle={t(
          "Purdue ve ISA/IEC 62443 segmentasyonuna göre üretim hatları ve kritiklik seviyeleri",
          "Production lines and criticality levels segmented according to Purdue and ISA/IEC 62443",
        )}
      >
        <div className="space-y-4">
          {canAdmin && sites.length > 0 && (
            <form
              onSubmit={handleCreateZone}
              className="grid grid-cols-1 gap-3 rounded-[4px] border border-fg-border bg-fg-elevated p-4 sm:grid-cols-5"
            >
              <Field label={t("Fabrika *", "Site *")}>
                <Select value={effectiveSiteId} onChange={(e) => setZoneSiteId(e.target.value)}>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("Bölge / Hat Adı *", "Zone / Line Name *")}>
                <Input
                  required
                  placeholder={t("Örn: Gövde Kaynak Hattı", "e.g. Body Welding Line")}
                  value={zoneName}
                  onChange={(e) => setZoneName(e.target.value)}
                />
              </Field>
              <Field label={t("Üretim Kritikliği", "Production Criticality")}>
                <Select
                  value={zoneCrit}
                  onChange={(e) => setZoneCrit(e.target.value as Criticality)}
                >
                  {(["low", "medium", "high", "critical"] as Criticality[]).map((c) => (
                    <option key={c} value={c}>
                      {CRITICALITY_LABEL[c]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("Açıklama", "Description")}>
                <Input
                  placeholder={t("VLAN / Hücre bilgisi", "VLAN / Cell details")}
                  value={zoneDesc}
                  onChange={(e) => setZoneDesc(e.target.value)}
                />
              </Field>
              <div className="flex items-end">
                <Button type="submit" className="w-full" disabled={createZoneMut.isPending}>
                  {t("+ Bölge Ekle", "+ Add Zone")}
                </Button>
              </div>
            </form>
          )}

          <ErrorBox error={createZoneMut.error || deleteZoneMut.error} />

          {zonesQuery.isLoading ? (
            <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
          ) : zones.length === 0 ? (
            <Empty>{t("Henüz üretim bölgesi tanımlanmadı.", "No production zones defined yet.")}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3">{t("Bölge Adı", "Zone Name")}</th>
                    <th className="px-4 py-3">{t("Fabrika", "Site")}</th>
                    <th className="px-4 py-3">{t("Kritiklik", "Criticality")}</th>
                    <th className="px-4 py-3">{t("Açıklama", "Description")}</th>
                    {canAdmin && <th className="px-4 py-3 text-right">{t("İşlem", "Action")}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {zones.map((z) => {
                    const site = sites.find((s) => s.id === z.site_id);
                    return (
                      <tr key={z.id} className="hover:bg-fg-elevated">
                        <td className="px-4 py-3 font-semibold text-fg-text">{z.name}</td>
                        <td className="px-4 py-3 text-slate-600">{site?.name ?? "—"}</td>
                        <td className="px-4 py-3">
                          <CriticalityBadge value={z.criticality} />
                        </td>
                        <td className="px-4 py-3 text-slate-600">{z.description ?? "—"}</td>
                        {canAdmin && (
                          <td className="px-4 py-3 text-right">
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={deleteZoneMut.isPending}
                              onClick={() => deleteZoneMut.mutate(z.id)}
                            >
                              {t("Sil", "Delete")}
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      {/* Organizasyon Üyeleri (RBAC) */}
      {canAdmin && (
        <Card
          title={t("Organizasyon Üyeleri & Rol Tabanlı Erişim (RBAC)", "Organization Members & Role-Based Access (RBAC)")}
          subtitle={t(
            "Platforma erişim yetkisi olan kullanıcılar ve görev rolleri",
            "Users authorized to access the platform and their assigned roles",
          )}
        >
          <div className="space-y-4">
            <form
              onSubmit={handleAddMember}
              className="grid grid-cols-1 gap-3 rounded-[4px] border border-fg-border bg-fg-elevated p-4 sm:grid-cols-5"
            >
              <Field label={t("Ad Soyad *", "Full Name *")}>
                <Input
                  required
                  placeholder={t("Örn: Ahmet Yılmaz", "e.g. Jane Doe")}
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                />
              </Field>
              <Field label={t("Kurumsal E-posta *", "Corporate Email *")}>
                <Input
                  required
                  type="email"
                  placeholder="analist@factoryguard.com"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                />
              </Field>
              <Field label={t("Geçici Parola (En az 8 kr) *", "Temp Password (Min 8 chars) *")}>
                <Input
                  required
                  type="password"
                  minLength={8}
                  placeholder="••••••••••••"
                  value={memberPassword}
                  onChange={(e) => setMemberPassword(e.target.value)}
                />
              </Field>
              <Field label={t("Yetki Rolü *", "Access Role *")}>
                <Select
                  value={memberRole}
                  onChange={(e) => setMemberRole(e.target.value as "admin" | "analyst" | "viewer")}
                >
                  <option value="admin">{ROLE_LABEL.admin}</option>
                  <option value="analyst">{ROLE_LABEL.analyst}</option>
                  <option value="viewer">{ROLE_LABEL.viewer}</option>
                </Select>
              </Field>
              <div className="flex items-end">
                <Button type="submit" className="w-full" disabled={addMemberMut.isPending}>
                  {addMemberMut.isPending
                    ? t("Ekleniyor…", "Adding…")
                    : t("+ Kullanıcı Ekle", "+ Add Member")}
                </Button>
              </div>
            </form>

            <ErrorBox error={addMemberMut.error || updateMemberMut.error} />

            {membersQuery.isLoading ? (
              <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                    <tr>
                      <th className="px-4 py-3">{t("Ad Soyad", "Full Name")}</th>
                      <th className="px-4 py-3">{t("E-posta", "Email")}</th>
                      <th className="px-4 py-3">{t("Rol", "Role")}</th>
                      <th className="px-4 py-3">{t("Durum", "Status")}</th>
                      <th className="px-4 py-3 text-right">{t("Yetki Yönetimi", "Role Management")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {(membersQuery.data ?? []).map((m) => (
                      <tr key={m.user_id} className="hover:bg-fg-elevated">
                        <td className="px-4 py-3 font-semibold text-fg-text">{m.full_name}</td>
                        <td className="px-4 py-3 font-mono text-slate-600">{m.email}</td>
                        <td className="px-4 py-3">
                          <Badge tone="teal">{ROLE_LABEL[m.role]}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={m.is_active ? "emerald" : "slate"} dot>
                            {m.is_active ? t("Aktif", "Active") : t("Pasif", "Inactive")}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {m.role === "owner" ? (
                            <span className="text-[11px] text-slate-400">
                              {t("Organizasyon Sahibi", "Organization Owner")}
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-2">
                              <div className="w-44 text-left">
                                <Select
                                  value={m.role}
                                  disabled={updateMemberMut.isPending}
                                  onChange={(e) =>
                                    updateMemberMut.mutate({
                                      user_id: m.user_id,
                                      role: e.target.value as "admin" | "analyst" | "viewer",
                                    })
                                  }
                                >
                                  <option value="admin">{ROLE_LABEL.admin}</option>
                                  <option value="analyst">{ROLE_LABEL.analyst}</option>
                                  <option value="viewer">{ROLE_LABEL.viewer}</option>
                                </Select>
                              </div>
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={updateMemberMut.isPending}
                                onClick={() =>
                                  updateMemberMut.mutate({
                                    user_id: m.user_id,
                                    is_active: !m.is_active,
                                  })
                                }
                              >
                                {m.is_active ? t("Pasife Al", "Deactivate") : t("Aktifleştir", "Activate")}
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* Hesap Güvenliği (RFC 6238 TOTP MFA) & Veri Saklama / Zamanlanmış Bakım */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card
          title={t("İki Aşamalı Doğrulama (RFC 6238 TOTP MFA)", "Two-Factor Authentication (RFC 6238 TOTP MFA)")}
          subtitle={t(
            "Google Authenticator, Microsoft Authenticator veya FreeOTP ile 6 haneli zaman tabanlı doğrulama",
            "6-digit time-based verification with Google Authenticator, Microsoft Authenticator or FreeOTP",
          )}
          actions={
            <Badge tone={user?.mfa_enabled ? "emerald" : "slate"} dot>
              {user?.mfa_enabled ? t("MFA Etkin", "MFA Active") : t("MFA Kapalı", "MFA Disabled")}
            </Badge>
          }
        >
          {mfaMessage && (
            <div className="mb-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {mfaMessage}
            </div>
          )}
          {user?.mfa_enabled ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (mfaDisableCode.trim().length < 6) return;
                mfaDisableMut.mutate(mfaDisableCode.trim());
              }}
              className="space-y-3"
            >
              <Field label={t("MFA'yı Kapatmak İçin 6 Haneli Doğrulama Kodu *", "6-Digit Authenticator Code to Disable MFA *")}>
                <Input
                  inputMode="numeric"
                  maxLength={8}
                  required
                  value={mfaDisableCode}
                  onChange={(e) => setMfaDisableCode(e.target.value)}
                  placeholder="123456"
                  className="font-mono tracking-widest"
                />
              </Field>
              <Button type="submit" variant="secondary" disabled={mfaDisableMut.isPending}>
                {mfaDisableMut.isPending
                  ? t("İşleniyor…", "Disabling…")
                  : t("TOTP MFA'yı Devre Dışı Bırak", "Disable TOTP MFA")}
              </Button>
              <ErrorBox error={mfaDisableMut.error} />
            </form>
          ) : !mfaSetup ? (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                {t(
                  "OT kontrol konsolu oturumunu parolaya ek olarak çevrimdışı çalışan RFC 6238 TOTP anahtarıyla koruyun.",
                  "Protect OT console sign-in with an offline-capable RFC 6238 TOTP secret in addition to your password.",
                )}
              </p>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                <Badge tone="emerald">Argon2id</Badge>
                <Badge tone="teal">RFC 6238 TOTP</Badge>
                <Badge tone={ssoConfigQuery.data?.ldap_enabled ? "emerald" : "slate"}>
                  LDAP/AD: {ssoConfigQuery.data?.ldap_enabled ? t("Aktif", "Active") : t("Hazır", "Ready")}
                </Badge>
                <Badge tone={ssoConfigQuery.data?.oidc_enabled ? "emerald" : "slate"}>
                  OIDC SSO: {ssoConfigQuery.data?.oidc_enabled ? t("Aktif", "Active") : t("Hazır", "Ready")}
                </Badge>
              </div>
              <Button
                type="button"
                variant="primary"
                disabled={mfaSetupMut.isPending}
                onClick={() => mfaSetupMut.mutate()}
              >
                {mfaSetupMut.isPending
                  ? t("Üretiliyor…", "Generating…")
                  : t("+ TOTP Kurulum Anahtarı Üret", "+ Generate TOTP Secret")}
              </Button>
              <ErrorBox error={mfaSetupMut.error} />
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (mfaCode.trim().length < 6) return;
                mfaEnableMut.mutate(mfaCode.trim());
              }}
              className="space-y-3"
            >
              <div className="rounded-md border border-zinc-200 bg-zinc-50 p-3 font-mono text-xs dark:border-white/[0.08] dark:bg-[#18181B]">
                <div className="flex items-center justify-between text-[11px] text-zinc-500">
                  <span>{t("Base32 TOTP Anahtarı", "Base32 TOTP Secret")}</span>
                  <CopyButton value={mfaSetup.secret} label={t("Anahtarı kopyala", "Copy secret")} />
                </div>
                <div className="mt-1 font-bold tracking-wider text-zinc-900 select-all dark:text-zinc-100">
                  {mfaSetup.secret}
                </div>
                <div className="mt-2 truncate text-[10px] text-zinc-500 select-all" title={mfaSetup.otpauth_uri}>
                  {mfaSetup.otpauth_uri}
                </div>
              </div>
              <Field label={t("Uygulamadaki 6 Haneli Doğrulama Kodu *", "6-Digit Authenticator Code *")}>
                <Input
                  inputMode="numeric"
                  maxLength={8}
                  required
                  placeholder="123456"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="font-mono tracking-widest"
                />
              </Field>
              <div className="flex items-center gap-2">
                <Button type="submit" variant="primary" disabled={mfaEnableMut.isPending}>
                  {mfaEnableMut.isPending
                    ? t("Doğrulanıyor…", "Verifying…")
                    : t("Doğrula ve MFA'yı Etkinleştir", "Verify & Enable MFA")}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setMfaSetup(null)}>
                  {t("İptal", "Cancel")}
                </Button>
              </div>
              <ErrorBox error={mfaEnableMut.error} />
            </form>
          )}
        </Card>

        {canAdmin && (
          <Card
            title={t("Veri Saklama Politikası & Zamanlanmış Bakım", "Data Retention Policy & Scheduled Maintenance")}
            subtitle={t(
              "Süresi dolan ham gözlem ve denetim kayıtlarını temizler; tüm tesis için periyodik 9 kurallı risk değerlendirmesini çalıştırır",
              "Purges expired observation & audit records and executes periodic 9-rule risk evaluation across the organization",
            )}
            actions={<Badge tone="teal">PostgreSQL RLS</Badge>}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const days = Math.max(7, Math.min(3650, Number(retentionDays) || 90));
                maintenanceMut.mutate(days);
              }}
              className="space-y-3"
            >
              <Field label={t("Veri Saklama Süresi (Gün, 7 – 3650)", "Retention Window (Days, 7 – 3650)")}>
                <Input
                  type="number"
                  min={7}
                  max={3650}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(e.target.value)}
                  className="font-mono"
                />
              </Field>
              <Button type="submit" variant="secondary" disabled={maintenanceMut.isPending}>
                {maintenanceMut.isPending
                  ? t("Bakım Çalışıyor…", "Running Maintenance…")
                  : t("Şimdi Temizlik & Risk Değerlendirmesi Çalıştır", "Run Retention Purge & Risk Evaluation")}
              </Button>
              {maintenanceResult && (
                <div className="rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                  {t("Temizlenen Gözlem", "Purged Obs")}: {maintenanceResult.observations_purged} ·{" "}
                  {t("Temizlenen Denetim", "Purged Audit")}: {maintenanceResult.audit_logs_purged} ·{" "}
                  {t("Kesim", "Cutoff")}: {maintenanceResult.retention_days}d
                </div>
              )}
              <ErrorBox error={maintenanceMut.error} />
            </form>
          </Card>
        )}
      </div>

      {/* Denetim Kayıtları (Audit Logs) — Okunur metin ve kompakt özet rozetleri */}
      {canAdmin && (
        <Card
          title={t(
            `Güvenlik Denetim Kayıtları (Toplam: ${auditQuery.data?.total ?? 0})`,
            `Security Audit Logs (Total: ${auditQuery.data?.total ?? 0})`,
          )}
          subtitle={t(
            "Sistemde gerçekleştirilen kritik yapılandırma, doğrulama ve sensör işlemlerinin değiştirilemez kaydı",
            "Immutable record of critical configuration, verification and sensor operations",
          )}
          actions={
            <Button
              size="sm"
              variant="secondary"
              disabled={(auditQuery.data?.items.length ?? 0) === 0}
              onClick={() => {
                const items = auditQuery.data?.items ?? [];
                if (items.length === 0) return;
                downloadCsvFile(
                  "factoryguard-audit-logs.csv",
                  ["Timestamp", "Action", "Target Type", "Source IP", "Metadata"],
                  items.map((a) => [
                    a.created_at,
                    a.action,
                    a.target_type ?? "",
                    a.ip_address ?? "",
                    JSON.stringify(a.metadata ?? {}),
                  ]),
                );
              }}
            >
              {t("↓ Denetim Kaydı CSV", "↓ Export Audit CSV")}
            </Button>
          }
          noPadding
        >
          {auditQuery.isLoading ? (
            <div className="p-6">
              <Empty>{t("Yükleniyor…", "Loading…")}</Empty>
            </div>
          ) : (auditQuery.data?.items.length ?? 0) === 0 ? (
            <div className="p-6">
              <Empty>{t("Kayıt yok.", "No records.")}</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-fg-border bg-fg-elevated text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3">{t("Zaman", "Timestamp")}</th>
                    <th className="px-4 py-3">{t("İşlem", "Action")}</th>
                    <th className="px-4 py-3">{t("Hedef Türü", "Target Type")}</th>
                    <th className="px-4 py-3">{t("Kaynak IP", "Source IP")}</th>
                    <th className="px-5 py-3">{t("İşlem Özeti", "Operation Summary")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {auditQuery.data!.items.map((a) => {
                    const entries = formatMetadataEntries(a.metadata);
                    return (
                      <tr key={a.id} className="hover:bg-fg-elevated">
                        <td className="px-5 py-2.5 font-mono whitespace-nowrap text-slate-500">
                          {formatDate(a.created_at)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-semibold text-fg-text">
                            {formatAuditAction(a.action)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {formatAuditTarget(a.target_type)}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500">
                          <div className="flex items-center gap-1.5">
                            <span>{a.ip_address ?? "—"}</span>
                            <CopyButton
                              value={a.ip_address}
                              label={t("Kaynak IP adresini kopyala", "Copy source IP")}
                            />
                          </div>
                        </td>
                        <td className="px-5 py-2.5">
                          {entries.length === 0 ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {entries.map((item) => (
                                <span
                                  key={item.k}
                                  title={`${item.k}: ${item.full}`}
                                  className="inline-flex items-center gap-1 rounded-[3px] border border-fg-border bg-fg-elevated px-2 py-0.5 font-mono text-[11px] text-fg-text"
                                >
                                  <span className="text-slate-500">{item.k}:</span>
                                  <span>{item.v}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
