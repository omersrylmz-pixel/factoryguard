import { EvidenceScopeProvider } from "../hooks/useEvidenceScope";
import { useQuery } from "@tanstack/react-query";
import {
  Bell, ChartNoAxesColumnIncreasing, Factory, LayoutGrid, LogOut, Menu, Monitor, Moon,
  Network, PanelLeftClose, PanelLeftOpen, Radio, Search, Settings, Sun, TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { FactoryGuardBrand } from "../components/FactoryGuardBrand";
import { CommandPalette } from "../components/CommandPalette";
import { CloseButton, Dropdown, IconButton, Modal, SearchInput, StatusIndicator, Tooltip } from "../components/foundation";
import { CriticalityBadge, Empty, ErrorBox, ROLE_LABEL, formatDate } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api } from "../services/api";
import type { Page, RiskFinding, Sensor } from "../types/api";
import { sensorCountNotes, sensorCounts, sensorSummary } from "../utils/telemetryStatus";

const sidebarPreference = "fg.sidebarCollapsed";
const navigation = [
  { to: "/", tr: "Genel Bakış", en: "Overview", icon: LayoutGrid },
  { to: "/assets", tr: "Cihazlar", en: "Devices", icon: Monitor },
  { to: "/network", tr: "Ağ Haritası", en: "Network Map", icon: Network },
  { to: "/risks", tr: "Bulgular", en: "Findings", icon: TriangleAlert },
  { to: "/sensors", tr: "Sensörler", en: "Sensors", icon: Radio },
  { to: "/reports", tr: "Raporlar", en: "Reports", icon: ChartNoAxesColumnIncreasing },
  { to: "/settings", tr: "Ayarlar", en: "Settings", icon: Settings },
] as const;

function readSidebarPreference() {
  try {
    return localStorage.getItem(sidebarPreference) !== "false";
  } catch {
    return true;
  }
}

function AccountMenu() {
  const { user, activeOrg, logout } = useAuth();
  const { t } = useLang();
  const name = user?.full_name?.replace(/\s*\(.*\)\s*$/, "").trim() || t("Kullanıcı", "User");
  const initials = name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
  const role = activeOrg ? ROLE_LABEL[activeOrg.role] : "";
  return <Dropdown label={t("Hesap", "Account")} iconOnly trigger={
    <span aria-hidden="true" className="grid size-7 place-items-center rounded border border-fg-border bg-fg-elevated text-[11px] font-semibold text-fg-text">{initials}</span>
  }>
    {close => <div className="w-48 p-2">
      <div className="break-words px-2 py-1 text-[13px] font-semibold">{name}</div>
      {role && <div className="px-2 pb-2 text-xs text-fg-secondary">{role}</div>}
      <button type="button" onClick={() => { close(); void logout(); }}
        className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-(--fg-radius) px-2 text-[13px] hover:bg-fg-hover">
        <LogOut size={16} aria-hidden="true" /> {t("Çıkış yap", "Sign out")}
      </button>
    </div>}
  </Dropdown>;
}

function Sidebar({ collapsed, onNavigate, onClose, availability, sensorTone }: {
  collapsed: boolean; onNavigate?: () => void; onClose?: () => void; availability: string;
  sensorTone: "neutral" | "success" | "warning";
}) {
  const { t } = useLang();
  return <div className="flex h-full min-h-0 flex-col bg-fg-sidebar">
    {onClose && <div className="flex h-14 shrink-0 items-center justify-between border-b border-fg-border px-3">
      <FactoryGuardBrand /><CloseButton label={t("Menüyü kapat", "Close menu")} onClick={onClose} />
    </div>}
    <nav aria-label={t("Ana gezinme", "Main navigation")} className={`fg-sidebar-nav min-h-0 flex-1 py-2 ${onClose ? "overflow-y-auto" : ""}`}>
      <ul className="grid gap-0.5">
        {navigation.map(({ to, tr, en, icon: Icon }) => {
          const label = t(tr, en);
          const link = <NavLink to={to} end={to === "/"} aria-label={label} onClick={onNavigate}
            className={({ isActive }) => `flex min-h-12 w-full items-center gap-3 border-l-2 text-sm transition-colors ${collapsed ? "justify-center pr-0.5" : "px-4"} ${isActive ? "border-fg-accent bg-fg-accent-soft text-fg-accent" : "border-transparent text-fg-secondary hover:bg-fg-hover hover:text-fg-text"}`}>
            <Icon aria-hidden="true" className="shrink-0" size={19} strokeWidth={1.7} />
            {!collapsed && label}
          </NavLink>;
          return <li key={to} className="flex">{collapsed ? <Tooltip label={label}>{link}</Tooltip> : link}</li>;
        })}
      </ul>
    </nav>
    <div className="shrink-0 border-t border-fg-border">
      {collapsed
        ? <Tooltip label={availability}><Link to="/sensors" aria-label={availability} className="flex min-h-12 w-full items-center justify-center">
            <Radio aria-hidden="true" size={17} className={sensorTone === "success" ? "text-fg-success" : sensorTone === "warning" ? "text-fg-warning" : "text-fg-muted"} />
          </Link></Tooltip>
        : <Link to="/sensors" onClick={onNavigate} className="block px-4 py-3"><StatusIndicator tone={sensorTone}>{availability}</StatusIndicator></Link>}
    </div>
  </div>;
}

function dataSource(sensors: Sensor[]) {
  const observed = new Set<"sensor" | "demo" | "historical" | "unknown">();
  for (const { observation_status: status } of sensors) {
    if (status === "no_observations") continue;
    observed.add(status === "fresh" || status === "stale" ? "sensor" : status);
  }
  if (observed.size > 1) return "mixed";
  return [...observed][0];
}

export default function AppLayout() {
  const { organizations, activeOrg, setActiveOrg } = useAuth();
  const { lang, setLang, theme, toggleTheme, t } = useLang();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const scrollArea = useRef<HTMLDivElement>(null);
  const [globalSearch, setGlobalSearch] = useState("");
  const [collapsed, setCollapsed] = useState(readSidebarPreference);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const closePalette = useCallback(() => setCmdkOpen(false), []);
  const closeNavigation = useCallback(() => setMobileMenuOpen(false), []);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) closeNavigation();
    }
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        closeNavigation();
        setCmdkOpen((value) => !value);
      }
    }
    desktop.addEventListener("change", closeOnDesktop);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeNavigation]);

  useEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
  }, [pathname]);

  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(sidebarPreference, String(next));
    } catch {
      // The current window can still collapse if storage is unavailable.
    }
  }

  const sensorsQuery = useQuery({
    queryKey: ["sensors", activeOrg?.id],
    queryFn: () => api<Sensor[]>("/sensors"),
    refetchInterval: 15_000,
    enabled: !!activeOrg,
  });
  const openRisksQuery = useQuery({
    queryKey: ["risks", activeOrg?.id, "notifications", "sensor"],
    queryFn: () => api<Page<RiskFinding>>("/risks?status=active&limit=6&scope=sensor"),
    enabled: !!activeOrg,
  });
  const openRiskCount = openRisksQuery.data?.total ?? 0;
  const topOpenRisks = [...(openRisksQuery.data?.items ?? [])].sort((a, b) => b.score - a.score).slice(0, 6);
  const sensorStatus = sensorSummary(sensorsQuery.data, sensorsQuery.isError, t);
  const sensors = sensorsQuery.data ?? [];
  const counts = sensorCounts(sensorsQuery.isError ? [] : sensors);
  const sensorNotes = sensorCountNotes(counts, t);
  const sensorTone = sensorsQuery.isError || counts.offline || counts.requires_attention ? "warning"
    : counts.online === counts.total && counts.online > 0 ? "success" : "neutral";
  const source = sensorsQuery.isError ? undefined : dataSource(sensors);
  const sourceLabels = {
    demo: t("Demo verisi", "Demo data"),
    historical: t("Geçmiş kayıt", "Historical data"),
    sensor: t("Sensör gözlemi", "Sensor observations"),
    mixed: t("Birden fazla kaynak", "Mixed sources"),
    unknown: t("Kaynak bilinmiyor", "Unknown source"),
  };

  function handleSearchSubmit(event: FormEvent) {
    event.preventDefault();
    const query = globalSearch.trim();
    navigate(query ? `/assets?q=${encodeURIComponent(query)}` : "/assets", { state: { globalSearch: true } });
  }

  const sidebarProps = { availability: [sensorStatus.availability, sensorNotes].filter(Boolean).join(" · "), sensorTone } as const;
  const menuLabel = t("Menüyü aç", "Open menu");
  const searchLabel = t("Cihaz, IP, MAC veya protokol ara", "Search for devices, IP, MAC or protocol");
  const paletteLabel = t("Komut paletini aç (Ctrl+K)", "Open command palette (Ctrl+K)");
  const notificationLabel = openRisksQuery.isSuccess
    ? t(`${openRiskCount} açık operasyonel bulgu`, `${openRiskCount} open operational findings`)
    : t("Bildirimler", "Notifications");
  const themeLabel = theme === "dark" ? t("Açık temaya geç", "Switch to light theme") : t("Koyu temaya geç", "Switch to dark theme");

  return (
    <div className="fg-app-shell flex h-dvh max-w-full flex-col bg-fg-bg text-fg-text">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-fg-surface focus:p-2">
        {t("Ana içeriğe geç", "Skip to content")}
      </a>
      <header className="relative z-30 flex min-h-(--fg-topbar) shrink-0 items-center gap-2 border-b border-fg-border bg-fg-sidebar px-2.5 sm:gap-3 sm:px-(--fg-space-5) print:hidden">
        <div className="lg:hidden">
          <IconButton label={menuLabel} aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(true)}><Menu aria-hidden="true" size={20} /></IconButton>
        </div>
        <Link to="/" aria-label="FactoryGuard" className="mr-1 inline-flex shrink-0 items-center">
          <FactoryGuardBrand className="[&>span]:hidden sm:[&>span]:inline" />
        </Link>
        <div className="hidden lg:block">
          <IconButton label={collapsed ? t("Kenar çubuğunu genişlet", "Expand sidebar") : t("Kenar çubuğunu daralt", "Collapse sidebar")}
            aria-expanded={!collapsed} aria-controls="desktop-navigation" onClick={toggleSidebar}>
            {collapsed ? <PanelLeftOpen aria-hidden="true" size={18} /> : <PanelLeftClose aria-hidden="true" size={18} />}
          </IconButton>
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Factory aria-hidden="true" size={17} className="hidden shrink-0 text-fg-secondary sm:block" />
          {organizations.length > 1 ? (
            <select aria-label={t("Organizasyon", "Organization")} value={activeOrg?.id ?? ""}
              onChange={(event) => { setGlobalSearch(""); navigate(pathname.startsWith("/assets/") ? "/assets" : pathname, { replace: true }); setActiveOrg(event.currentTarget.value); }}
              className="h-8 min-w-0 max-w-full truncate rounded-(--fg-radius) border border-fg-border bg-fg-elevated px-2 text-[13px] font-medium text-fg-text sm:max-w-56">
              {organizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          ) : activeOrg && (
            <span title={activeOrg.name} className="truncate text-[13px] font-semibold sm:text-sm">{activeOrg.name}</span>
          )}
        </div>

        {source && <div className="hidden shrink-0 md:block"><StatusIndicator>{t("Kuruluş", "Organization")} · {sourceLabels[source]}</StatusIndicator></div>}
        <Link to="/sensors" className="hidden shrink-0 xl:block" title={sidebarProps.availability}
          aria-label={t("Sensörler", "Sensors") + " · " + sidebarProps.availability}>
          <StatusIndicator tone={sensorTone}>{sensorStatus.availability}</StatusIndicator>
        </Link>
        <form role="search" onSubmit={handleSearchSubmit} className="hidden w-[min(27vw,19rem)] shrink-0 md:block">
          <SearchInput label={searchLabel} placeholder={t("Ara", "Search")} value={globalSearch}
            onChange={(event) => setGlobalSearch(event.currentTarget.value)}
            action={<button type="button" aria-label={paletteLabel} onClick={() => setCmdkOpen(true)}
              className="shrink-0 cursor-pointer rounded-(--fg-radius-sm) border border-fg-border bg-fg-surface px-1.5 py-0.5 text-[11px] text-fg-secondary hover:bg-fg-hover">
              <kbd>Ctrl K</kbd>
            </button>} />
        </form>
        <div className="md:hidden">
          <IconButton label={paletteLabel} onClick={() => setCmdkOpen(true)}><Search aria-hidden="true" size={18} /></IconButton>
        </div>
        <IconButton label={themeLabel} onClick={toggleTheme}>
          {theme === "dark" ? <Sun aria-hidden="true" size={18} /> : <Moon aria-hidden="true" size={18} />}
        </IconButton>
        <Dropdown label={notificationLabel} iconOnly
          trigger={<><Bell size={17} aria-hidden="true" />{openRiskCount > 0 && !openRisksQuery.isError && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-fg-danger" />}</>}
          triggerClassName="relative">
          {(close) => (
            <section className="w-[min(22rem,calc(100vw-5rem))]">
              <h2 className="border-b border-fg-border px-4 py-3 text-[15px] font-semibold">{t("Operasyonel bildirimler", "Operational notifications")}</h2>
              {openRisksQuery.isError ? <div className="p-3"><ErrorBox error={openRisksQuery.error} /></div>
                : openRisksQuery.isFetching && !openRisksQuery.data ? <p role="status" className="p-3 text-[13px] text-fg-secondary">{t("Yükleniyor…", "Loading…")}</p>
                : topOpenRisks.length ? (
                  <ul className="max-h-76 divide-y divide-fg-border overflow-y-auto">
                    {topOpenRisks.map((risk) => (
                      <li key={risk.id}>
                        <Link to={`/risks?id=${encodeURIComponent(risk.id)}&scope=sensor`} onClick={close} className="block px-4 py-2.5 hover:bg-fg-hover">
                          <span className="flex flex-wrap items-center justify-between gap-1 text-xs text-fg-secondary">
                            <CriticalityBadge value={risk.severity} />
                            <time dateTime={risk.last_seen_at}>{formatDate(risk.last_seen_at)}</time>
                          </span>
                          <span className="mt-1 block text-[13px] font-medium">{risk.title}</span>
                          <span className="text-xs text-fg-secondary">{[risk.rule_key, risk.asset_ip].filter(Boolean).join(" · ")}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <div className="p-3"><Empty>{t("Açık bulgu yok.", "No open findings.")}</Empty></div>}
              <div className="flex flex-wrap justify-between gap-2 border-t border-fg-border px-4 py-2.5 text-[13px]">
                <Link to="/network" onClick={close} className="text-fg-secondary hover:underline">{t("Ağ haritası", "Network map")}</Link>
                <Link to="/risks" onClick={close} className="font-medium text-fg-accent hover:underline">{t("Tüm bulgular", "All findings")}</Link>
              </div>
            </section>
          )}
        </Dropdown>
        <select aria-label={t("Arayüz dili", "Interface language")} value={lang}
          onChange={(event) => setLang(event.currentTarget.value === "en" ? "en" : "tr")}
          className="h-8 shrink-0 rounded-(--fg-radius) border border-fg-border bg-fg-elevated px-1 text-xs font-medium text-fg-text sm:px-2">
          <option value="tr" lang="tr">TR</option>
          <option value="en" lang="en">EN</option>
        </select>
        <AccountMenu />
      </header>
      <div className="flex min-h-0 flex-1">
        <aside id="desktop-navigation" className={`relative z-40 hidden shrink-0 border-r border-fg-border transition-[width] duration-(--fg-motion) ease-out lg:block print:hidden ${collapsed ? "w-(--fg-sidebar-collapsed)" : "w-(--fg-sidebar-expanded)"}`}>
          <Sidebar collapsed={collapsed} {...sidebarProps} />
        </aside>
        <Modal open={mobileMenuOpen} onClose={closeNavigation} label={t("Ana gezinme", "Main navigation")} position="left">
          <Sidebar collapsed={false} onClose={closeNavigation} onNavigate={closeNavigation} {...sidebarProps} />
        </Modal>
        <div ref={scrollArea} className="fg-scroll-shell min-h-0 flex-1 overflow-auto">
          <main id="main-content" tabIndex={-1} className={pathname === "/network" ? "h-full min-w-0" : "mx-auto w-full max-w-[112rem] px-(--fg-space-page) py-(--fg-space-5)"}>
            {activeOrg ? <EvidenceScopeProvider key={activeOrg.id} orgId={activeOrg.id}><Outlet /></EvidenceScopeProvider> : <Empty>{t("Bir organizasyona üye değilsiniz. Yöneticinizden davet isteyin.", "You are not a member of an organization. Ask your administrator for an invite.")}</Empty>}
          </main>
        </div>
      </div>
      <CommandPalette open={cmdkOpen} onClose={closePalette} />
    </div>
  );
}
