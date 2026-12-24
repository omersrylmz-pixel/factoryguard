import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";
import { api, apiDownload } from "../services/api";
import type {
  Asset,
  Page,
  RiskFinding,
  Sensor,
  SensorUploadAnalyzeResult,
} from "../types/api";
import { Badge, ErrorBox } from "./ui";
import { deviceTypeLabel } from "./assetTaxonomy";
import { CloseButton, Modal, SearchInput, Toast } from "./foundation";

interface CmdItem {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  monoMeta?: string;
  badgeTone?: "teal" | "emerald" | "amber" | "red" | "navy";
  badgeText?: string;
  action: () => void | Promise<void>;
}

/**
 * Ctrl+K / Cmd+K Hızlı Komut & Arama Paleti (cmdk Stili Endüstriyel SOC Hızlı Erişim)
 * - IP, MAC, cihaz adı, üretici veya protokol ile doğrudan cihaza atlama
 * - CVE veya risk kuralı ile olay merkezine atlama
 * - Tek tuşla "7 Protokollü Karma OT PCAP Analiz Et (DPI)", "Envanter CSV İndir", "Koyu/Açık Mod" tetikleme
 */
export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { activeOrg } = useAuth();
  const { lang, setLang, theme, toggleTheme, t } = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const assetsQuery = useQuery({
    queryKey: ["assets", activeOrg?.id, "cmdk"],
    queryFn: () => api<Page<Asset>>("/assets?limit=200"),
    enabled: !!activeOrg && open,
  });

  const risksQuery = useQuery({
    queryKey: ["risks", activeOrg?.id, "open"],
    queryFn: () => api<Page<RiskFinding>>("/risks?status=active&limit=200&scope=sensor"),
    enabled: !!activeOrg && open,
  });

  const sensorsQuery = useQuery({
    queryKey: ["sensors", activeOrg?.id],
    queryFn: () => api<Sensor[]>("/sensors"),
    enabled: !!activeOrg && open,
  });

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setStatusMsg(null);
    }
  }, [open]);

  const items = useMemo<CmdItem[]>(() => {
    const assets = assetsQuery.data?.items ?? [];
    const risks = risksQuery.data?.items ?? [];
    const primarySensor = sensorsQuery.data?.[0];

    const quickCommands: CmdItem[] = [
      {
        id: "cmd-pcap-dpi",
        group: t("Hızlı OT Komutları", "Quick OT Commands"),
        title: t(
          "⚡ Demo OT PCAP Analiz Et",
          "Analyze Demo OT PCAP",
        ),
        subtitle: t(
          "Modbus, S7comm, ENIP, OPC UA, BACnet, DNP3 ve PROFINET paketlerini sensör hattından geçir",
          "Run Modbus, S7comm, ENIP, OPC UA, BACnet, DNP3 & PROFINET frames through the sensor pipeline",
        ),
        monoMeta: "SPAN-DPI",
        badgeTone: "teal",
        badgeText: t("Tek Tıkla Çalıştır", "Run Now"),
        action: async () => {
          if (!primarySensor) {
            onClose();
            navigate("/sensors");
            return;
          }
          setStatusMsg(
            t("Demo PCAP analiz ediliyor…", "Analyzing demo OT PCAP…"),
          );
          await api<SensorUploadAnalyzeResult>(
            `/sensors/${primarySensor.id}/analyze-upload`,
            {
              method: "POST",
              body: { sample: "multi-ot-pcap" },
            },
          );
          await qc.invalidateQueries();
          onClose();
          navigate("/sensors");
        },
      },
      {
        id: "cmd-export-csv",
        group: t("Hızlı OT Komutları", "Quick OT Commands"),
        title: t("↓ OT Cihaz Envanterini CSV Olarak İndir", "↓ Download OT Device Inventory CSV"),
        subtitle: t(
          "Tüm keşfedilen varlıkları Purdue katmanı ve doğrulama durumuyla dışa aktar",
          "Export all discovered assets with Purdue level and verification status",
        ),
        monoMeta: "CSV",
        badgeTone: "emerald",
        badgeText: "ISO/IEC 62443",
        action: async () => {
          await apiDownload("/reports/inventory?format=csv", "factoryguard-inventory.csv");
          onClose();
        },
      },
      {
        id: "cmd-toggle-theme",
        group: t("Hızlı OT Komutları", "Quick OT Commands"),
        title:
          theme === "dark"
            ? t("☀️ Açık Mühendislik Moduna Geç", "☀️ Switch to Light Engineering Mode")
            : t("🌙 Koyu SOC Komuta Moduna Geç", "🌙 Switch to Dark SOC Command Mode"),
        subtitle: t("Arayüz renk şemasını anında değiştir", "Toggle interface color scheme"),
        monoMeta: theme.toUpperCase(),
        action: () => {
          toggleTheme();
          onClose();
        },
      },
      {
        id: "cmd-toggle-lang",
        group: t("Hızlı OT Komutları", "Quick OT Commands"),
        title:
          lang === "tr"
            ? "🌐 Switch Interface Language to English (EN)"
            : "🌐 Arayüz Dilini Türkçeye Çevir (TR)",
        subtitle: t("Çift dilli terminoloji dönüşümü", "Bilingual terminology switch"),
        monoMeta: lang === "tr" ? "TR → EN" : "EN → TR",
        action: () => {
          setLang(lang === "tr" ? "en" : "tr");
          onClose();
        },
      },
    ];

    const navItems: CmdItem[] = [
      {
        id: "nav-dashboard",
        group: t("Ekranlar & Modüller", "Screens & Modules"),
        title: t("Genel Bakış & OT Komuta Merkezi", "Overview & OT Command Center"),
        subtitle: t("Kayıtlı akış özeti, güvenlik kadranı ve Purdue özeti", "Recorded flow summary, posture gauge & Purdue summary"),
        monoMeta: "/",
        action: () => {
          onClose();
          navigate("/");
        },
      },
      {
        id: "nav-topology",
        group: t("Ekranlar & Modüller", "Screens & Modules"),
        title: t("İnteraktif Ağ Topolojisi (React Flow & Blast Radius)", "Interactive Network Topology (React Flow & Blast Radius)"),
        subtitle: t("Purdue L1–L3 akış haritası, etki alanı analizi ve Conduit firewall üretici", "Purdue L1–L3 flow map, blast radius focus & Conduit firewall generator"),
        monoMeta: "/network",
        action: () => {
          onClose();
          navigate("/network");
        },
      },
      {
        id: "nav-assets",
        group: t("Ekranlar & Modüller", "Screens & Modules"),
        title: t("Cihaz Envanteri & CAD Dijital İkizler", "Device Inventory & CAD Digital Twins"),
        subtitle: t("PLC, HMI, SCADA ve Switch varlık listesi ve sağdan açılan inceleme çekmecesi", "PLC, HMI, SCADA & Switch asset inventory with slide-over drawer"),
        monoMeta: "/assets",
        action: () => {
          onClose();
          navigate("/assets");
        },
      },
      {
        id: "nav-risks",
        group: t("Ekranlar & Modüller", "Screens & Modules"),
        title: t("Olaylar, MITRE ATT&CK® ICS & CVE Kataloğu", "Events, MITRE ATT&CK® ICS & CVE Catalog"),
        subtitle: t("Deterministik risk kuralları ve ICS-CERT firmware zafiyet eşleştirme", "Deterministic risk rules and ICS-CERT firmware CVE matching"),
        monoMeta: "/risks",
        action: () => {
          onClose();
          navigate("/risks");
        },
      },
      {
        id: "nav-sensors",
        group: t("Ekranlar & Modüller", "Screens & Modules"),
        title: t("Pasif Sensörler, Geçmiş Akışlar ve Protokol Referansı", "Passive Sensors, Historical Flows and Protocol Reference"),
        subtitle: t("PCAP analizi ve eğitim amaçlı protokol şablonları", "PCAP analysis and educational protocol templates"),
        monoMeta: "/sensors",
        action: () => {
          onClose();
          navigate("/sensors");
        },
      },
      {
        id: "nav-reports",
        group: t("Ekranlar & Modüller", "Screens & Modules"),
        title: t("IEC 62443-3-3 Uyumluluk Matrisi & SIEM Raporları", "IEC 62443-3-3 Compliance Matrix & SIEM Reports"),
        subtitle: t("FR1–FR7 uyumluluk karnesi, PDF/CSV ve ArcSight CEF dışa aktarım", "FR1–FR7 compliance scorecard, PDF/CSV and ArcSight CEF export"),
        monoMeta: "/reports",
        action: () => {
          onClose();
          navigate("/reports");
        },
      },
    ];

    const assetItems: CmdItem[] = assets.map((a) => ({
      id: `asset-${a.id}`,
      group: t("Keşfedilen OT Cihazları (PLC / HMI / SCADA)", "Discovered OT Devices (PLC / HMI / SCADA)"),
      title: `${a.name || a.model || a.hostname || a.ip_address || "OT Node"} (${deviceTypeLabel(a.device_type ?? a.asset_type, t)})`,
      subtitle: `${a.vendor || t("Doğrulanmamış Üretici", "Unverified Vendor")} · ${(a.observed_protocols ?? []).join(", ").toUpperCase() || "PASİF"}`,
      monoMeta: `${a.ip_address ?? "—"} · ${a.mac_address ?? ""}`,
      badgeTone: a.is_verified ? "emerald" : "amber",
      badgeText: a.is_verified ? t("Envanter onaylı", "Inventory approved") : t("Envanter onay bekliyor", "Inventory pending"),
      action: () => {
        onClose();
        navigate(`/assets/${a.id}`);
      },
    }));

    const riskItems: CmdItem[] = risks.slice(0, 25).map((r) => ({
      id: `risk-${r.id}`,
      group: t("Açık Risk Bulguları & CVE'ler", "Open Risk Findings & CVEs"),
      title: r.title,
      subtitle: `${r.rule_key} · ${r.asset_name ?? r.asset_ip ?? ""}`,
      monoMeta: `${r.score}/100 · ${r.asset_ip ?? ""}`,
      badgeTone: r.severity === "critical" || r.severity === "high" ? "red" : "amber",
      badgeText: r.severity.toUpperCase(),
      action: () => {
        onClose();
        navigate(`/risks?id=${encodeURIComponent(r.id)}`);
      },
    }));

    const all = [...quickCommands, ...navItems, ...assetItems, ...riskItems];
    const q = query.trim().toLowerCase();
    if (!q) {
      return [...quickCommands, ...navItems, ...assetItems.slice(0, 6), ...riskItems.slice(0, 4)];
    }
    return all.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        (item.monoMeta ?? "").toLowerCase().includes(q),
    );
  }, [
    assetsQuery.data,
    risksQuery.data,
    sensorsQuery.data,
    query,
    theme,
    lang,
    t,
    navigate,
    onClose,
    qc,
    setLang,
    toggleTheme,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const offset = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => items.length ? (index + offset + items.length) % items.length : 0);
    } else if (event.key === "Enter" && items[activeIndex]) {
      event.preventDefault();
      void items[activeIndex].action();
    }
  }

  useEffect(() => {
    resultsRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (!open) return null;

  // Gruplara göre sıralı liste
  const grouped = new Map<string, { item: CmdItem; globalIdx: number }[]>();
  items.forEach((item, idx) => {
    const list = grouped.get(item.group) ?? [];
    list.push({ item, globalIdx: idx });
    grouped.set(item.group, list);
  });

  return (
    <Modal open={open} onClose={onClose} label={t("Komut paleti", "Command palette")} position="command">
      <div className="flex items-center gap-2 border-b border-fg-border px-4 py-3">
        <SearchInput label={t("Komut, cihaz veya bulgu ara", "Search commands, devices or findings")}
          placeholder={t("Komut, cihaz veya bulgu ara", "Search commands, devices or findings")}
          value={query} onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={onSearchKeyDown} className="flex-1" />
        <CloseButton label={t("Paleti kapat", "Close palette")} onClick={onClose} />
      </div>

      {statusMsg && <Toast>{statusMsg}</Toast>}
      {(assetsQuery.isError || risksQuery.isError || sensorsQuery.isError) && (
        <div className="p-2"><ErrorBox error={assetsQuery.error || risksQuery.error || sensorsQuery.error} /></div>
      )}

      <div ref={resultsRef} className="max-h-[62dvh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-fg-secondary">
              {t("Eşleşen cihaz, risk veya komut bulunamadı.", "No matching devices, risks or commands found.")}
            </div>
          ) : (
            Array.from(grouped.entries()).map(([groupTitle, entries]) => (
              <div key={groupTitle} className="mb-3 last:mb-0">
                <div className="px-2.5 py-1 text-xs font-semibold text-fg-muted">
                  {groupTitle}
                </div>
                <div className="space-y-0.5">
                  {entries.map(({ item, globalIdx }) => {
                    const active = globalIdx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-active={active}
                        onFocus={() => setActiveIndex(globalIdx)}
                        onMouseEnter={() => setActiveIndex(globalIdx)}
                        onClick={() => void item.action()}
                        className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-(--fg-radius) px-3 py-2 text-left text-[13px] transition-colors duration-(--fg-motion) ${
                          active
                            ? "bg-fg-accent-soft text-fg-text"
                            : "text-fg-text hover:bg-fg-hover"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{item.title}</div>
                          <div className="mt-0.5 truncate text-xs text-fg-secondary">
                            {item.subtitle}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.badgeText && (
                            <Badge tone={item.badgeTone ?? "teal"}>{item.badgeText}</Badge>
                          )}
                          {item.monoMeta && (
                            <span className="hidden rounded bg-fg-elevated px-2 py-0.5 font-mono text-[11px] text-fg-secondary tabular-nums sm:inline">
                              {item.monoMeta}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

      <div className="flex flex-wrap gap-3 border-t border-fg-border bg-fg-elevated px-4 py-2 text-xs text-fg-secondary">
        <span>↑↓ {t("Seç", "Navigate")}</span>
        <span>↵ {t("Aç", "Open")}</span>
        <span>Esc {t("Kapat", "Close")}</span>
      </div>
    </Modal>
  );
}
