import {
  cloneElement,
  isValidElement,
  useId,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { Link } from "react-router";
import { bi, tx } from "../i18n";
import { ApiError } from "../services/api";
import type { AssetType, Criticality, RiskStatus, Role } from "../types/api";
import { CloseButton, MetricItem, Modal } from "./foundation";
import { MetricValue } from "./reactBits";

/* ============================================================================
 * FactoryGuard — Endüstriyel OT Siber Güvenlik & Komuta Tasarım Sistemi
 * ============================================================================ */

export function Panel({
  title,
  subtitle,
  actions,
  children,
  className = "",
  noPadding = false,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  noPadding?: boolean;
}) {
  return (
    <section
      className={`min-w-0 rounded-(--fg-radius-panel) border border-fg-border bg-fg-surface shadow-(--fg-shadow-panel) ${className}`}
    >
      {(title || subtitle || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-fg-border px-(--fg-space-5) py-(--fg-space-3)">
          <div className="min-w-0">
            {title && (
              <h2 className="text-(length:--fg-text-section) font-semibold tracking-tight text-fg-text">
                {title}
              </h2>
            )}
            {subtitle && <p className="mt-0.5 text-(length:--fg-text-small) text-fg-secondary">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={noPadding ? "min-w-0" : "min-w-0 p-(--fg-space-5)"}>{children}</div>
    </section>
  );
}

export const Card = Panel;

export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumb,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: string;
}) {
  return (
    <div className="mb-5 py-1">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          {breadcrumb && (
            <div className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-fg-muted">
              <span>{tx("Genel Bakış", "Overview")}</span>
              <span>/</span>
              <span className="text-fg-secondary">{breadcrumb}</span>
            </div>
          )}
          <h1 className="text-(length:--fg-text-page) leading-tight font-semibold tracking-tight text-fg-text">
            {title}
          </h1>
          {subtitle && <p className="mt-0.5 text-(length:--fg-text-small) text-fg-secondary">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export type Tone =
  | "teal"
  | "navy"
  | "amber"
  | "red"
  | "emerald"
  | "slate"
  | "mono"
  | "default"
  | "success"
  | "warning"
  | "danger";

const toneColor: Record<Tone, string> = {
  teal: "text-fg-accent",
  navy: "text-fg-info",
  amber: "text-fg-warning",
  warning: "text-fg-warning",
  red: "text-fg-critical",
  danger: "text-fg-danger",
  emerald: "text-fg-success",
  success: "text-fg-success",
  slate: "text-fg-secondary",
  default: "text-fg-secondary",
  mono: "font-mono text-fg-secondary",
};

export function StatCard({
  label,
  value,
  animateValue = true,
  subtext,
  hint,
  icon,
  badge,
  badgeTone,
  tone,
  to,
}: {
  label: string;
  value: ReactNode;
  animateValue?: boolean;
  subtext?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode | { text: ReactNode; tone?: Tone };
  badgeTone?: Tone;
  tone?: Tone;
  to?: string;
}) {
  const isBadgeObj =
    badge !== null && typeof badge === "object" && "text" in (badge as Record<string, unknown>);
  const resolvedBadgeText = isBadgeObj
    ? (badge as { text: ReactNode; tone?: Tone }).text
    : (badge as ReactNode);
  const effectiveBadgeTone: Tone =
    (isBadgeObj ? (badge as { text: ReactNode; tone?: Tone }).tone : undefined) ??
    badgeTone ??
    tone ??
    "teal";
  const resolvedSubtext = subtext ?? hint;

  const animatedValue =
    animateValue && (typeof value === "number" ||
    (typeof value === "string" && /^\d+(\.\d+)?(\/100|%|\s*ms)?$/.test(value.trim()))) ? (
      <MetricValue value={value} />
    ) : (
      value
    );

  const inner = (
    <div data-fg-metric className="flex h-full min-w-0 flex-col gap-2 rounded-(--fg-radius-panel) border border-fg-border bg-fg-surface p-(--fg-space-4)">
      <div className="flex min-w-0 items-start gap-3">
        {icon && <span aria-hidden="true" className="mt-1 shrink-0 text-fg-secondary">{icon}</span>}
        <MetricItem value={animatedValue} label={label} />
        {to && <span aria-hidden="true" className="ml-auto shrink-0 text-fg-muted">→</span>}
      </div>
      {resolvedBadgeText && <div><Badge tone={effectiveBadgeTone}>{resolvedBadgeText}</Badge></div>}
      {resolvedSubtext && <p className="text-[12px] text-fg-secondary">{resolvedSubtext}</p>}
    </div>
  );

  return to ? (
    <Link to={to} className="group block h-full min-w-0 rounded-(--fg-radius-panel) focus-visible:-outline-offset-2 [&:hover>[data-fg-metric]]:bg-fg-hover">
      {inner}
    </Link>
  ) : inner;
}

const BTN_VARIANTS = {
  primary: "border border-transparent bg-fg-accent text-fg-on-accent hover:bg-fg-accent-hover",
  secondary: "border border-fg-border bg-fg-surface text-fg-text hover:bg-fg-hover",
  outline: "border border-fg-border bg-transparent text-fg-text hover:bg-fg-hover",
  dark: "border border-fg-border bg-fg-elevated text-fg-text hover:bg-fg-hover",
  danger: "border border-fg-danger/30 bg-fg-danger/10 text-fg-danger hover:bg-fg-danger/20",
  ghost: "border border-transparent text-fg-secondary hover:bg-fg-hover hover:text-fg-text",
};

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BTN_VARIANTS;
  size?: "sm" | "md" | "lg";
}) {
  const sz =
    size === "sm"
      ? "min-h-7 px-2.5 py-1 text-xs"
      : size === "lg"
        ? "min-h-10 px-4 py-2 text-sm"
        : "min-h-9 px-3 py-1.5 text-[13px]";
  return (
    <button
      className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-(--fg-radius) font-semibold transition-colors duration-(--fg-motion) disabled:cursor-not-allowed disabled:opacity-50 ${BTN_VARIANTS[variant]} ${sz} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  className = "",
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  const el = (
    <input
      className={`h-9 w-full min-w-0 rounded-(--fg-radius) border border-fg-border bg-fg-elevated px-3 py-1.5 text-[13px] text-fg-text placeholder:text-fg-muted focus:border-fg-accent disabled:opacity-50 ${className}`}
      {...rest}
    />
  );
  if (!label) return el;
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium text-fg-secondary">{label}</span>
      {el}
    </label>
  );
}

export function Select({
  label, className = "", children, "aria-label": ariaLabel, ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  const select = (
    <select {...props} aria-label={ariaLabel ?? label}
      className={`h-9 w-full min-w-0 cursor-pointer rounded-(--fg-radius) border border-fg-border bg-fg-elevated px-2.5 text-[13px] text-fg-text focus:border-fg-accent disabled:cursor-not-allowed disabled:opacity-50 ${className}`}>
      {children}
    </select>
  );
  return label ? <label className="block"><span className="mb-1 block text-[13px] font-medium text-fg-secondary">{label}</span>{select}</label> : select;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const labelId = useId();
  const control = isValidElement<{ "aria-labelledby"?: string }>(children)
    ? cloneElement(children, { "aria-labelledby": children.props["aria-labelledby"] ?? labelId })
    : children;
  return (
    <div className="block">
      <span id={labelId} className="mb-1 block text-[13px] font-medium text-fg-secondary">{label}</span>
      {control}
    </div>
  );
}

export function Badge({
  children,
  variant,
  tone,
  dot = false,
  className = "",
}: {
  children: ReactNode;
  variant?: Tone;
  tone?: Tone;
  dot?: boolean;
  className?: string;
}) {
  const effectiveTone: Tone = tone ?? variant ?? "slate";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-(--fg-radius-sm) border border-current/20 bg-fg-elevated px-2 py-0.5 text-xs font-medium ${toneColor[effectiveTone]} ${className}`}
    >
      {dot && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function ProtocolBadge({
  protocol,
  confidence,
}: {
  protocol: string;
  confidence?: "observed" | "port_hint" | "unknown" | "none";
}) {
  const clean = protocol.replace(/\?+$/, "").toUpperCase();
  const isHint = confidence === "port_hint" || protocol.endsWith("?");
  const isObserved = !isHint && confidence === "observed";
  return (
    <span
      title={
        isHint
          ? tx(
              `${clean} — Port numarasına dayalı olası protokol tahmini`,
              `${clean} — Port-based protocol inference`,
            )
          : isObserved ? tx(`${clean} — Protokol gözlemlendi`, `${clean} — Protocol observed`)
            : tx(`${clean} — Protokol kanıtı yok`, `${clean} — Protocol evidence unavailable`)
      }
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] font-medium ${
        isHint
          ? "border border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-400"
          : isObserved ? "border border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
            : "border border-slate-500/20 bg-slate-500/10 text-slate-600 dark:text-slate-300"
      }`}
    >
      <span>{clean}</span>
      {isHint && (
        <span className="font-sans text-[10px] font-normal text-amber-700 dark:text-amber-400">
          {tx("(port tahmini)", "(port hint)")}
        </span>
      )}
    </span>
  );
}

export const CRITICALITY_LABEL: Record<Criticality, string> = bi({
  low: ["Düşük", "Low"],
  medium: ["Orta", "Medium"],
  high: ["Yüksek", "High"],
  critical: ["Kritik", "Critical"],
});

export function CriticalityBadge({ value }: { value: Criticality }) {
  const map: Record<Criticality, Tone> = {
    low: "slate",
    medium: "amber",
    high: "amber",
    critical: "red",
  };
  return (
    <Badge variant={map[value]} dot>
      {CRITICALITY_LABEL[value] ?? value}
    </Badge>
  );
}

export const STATUS_LABEL: Record<RiskStatus, string> = bi({
  open: ["Açık", "Open"],
  investigating: ["İnceleniyor", "Investigating"],
  accepted: ["Risk Kabul Edildi", "Risk Accepted"],
  resolved: ["Çözüldü", "Resolved"],
  false_positive: ["Yanlış Pozitif", "False Positive"],
});

export function StatusBadge({ value }: { value: RiskStatus }) {
  const map: Record<RiskStatus, Tone> = {
    open: "red",
    investigating: "amber",
    accepted: "slate",
    resolved: "emerald",
    false_positive: "slate",
  };
  return (
    <Badge variant={map[value]} dot>
      {STATUS_LABEL[value] ?? value}
    </Badge>
  );
}

export const ASSET_TYPE_LABEL: Record<AssetType, string> = bi({
  plc: ["PLC Kontrolcü", "PLC Controller"],
  hmi: ["Operatör Paneli (HMI)", "Operator Panel (HMI)"],
  scada_server: ["SCADA Sunucusu", "SCADA Server"],
  engineering_workstation: ["Mühendislik İstasyonu", "Engineering Workstation"],
  industrial_pc: ["Endüstriyel PC", "Industrial PC"],
  network_device: ["Endüstriyel Ağ Cihazı", "Industrial Network Device"],
  server: ["Endüstriyel Sunucu", "Industrial Server"],
  computer: ["İstemci / İş İstasyonu", "Client / Workstation"],
  unknown_device: ["Sınıflandırılmamış Cihaz", "Unclassified Device"],
});

export const ROLE_LABEL: Record<Role, string> = bi({
  owner: ["Sahip", "Owner"],
  admin: ["Yönetici", "Administrator"],
  analyst: ["OT Güvenlik Analisti", "OT Security Analyst"],
  viewer: ["Gözlemci", "Viewer"],
});

const AUDIT_ACTION_LABEL: Record<string, string> = bi({
  "sensor.enrolled": ["Sensör Kaydedildi", "Sensor Enrolled"],
  "sensor.ingest": ["Pasif Keşif Paketi Alındı", "Passive Discovery Ingested"],
  "sensor.upload_analyzed": ["PCAP / Zeek Dosyası Analiz Edildi", "PCAP / Zeek File Analyzed"],
  "site.created": ["Fabrika Oluşturuldu", "Site Created"],
  "zone.created": ["Ağ Bölgesi Oluşturuldu", "Network Zone Created"],
  "asset.updated": ["Cihaz Kaydı Güncellendi", "Asset Record Updated"],
  "asset.bulk_updated": ["Toplu Cihaz Doğrulaması", "Bulk Asset Verification"],
  "communication.baseline_approved": ["İletişim Baseline Onaylandı", "Flow Baseline Approved"],
  "communication.baseline_approved_all": ["Tüm İletişim Baseline Onaylandı", "All Flows Baseline Approved"],
  "risk.status_changed": ["Risk Durumu Değiştirildi", "Risk Status Changed"],
  "risk.bulk_status_changed": ["Toplu Risk Durumu Güncellendi", "Bulk Risk Status Updated"],
  "organization.created": ["Organizasyon Oluşturuldu", "Organization Created"],
  "organization.member_added": ["Yeni Üye Eklendi", "New Member Added"],
  "organization.member_updated": ["Üye Yetkisi Güncellendi", "Member Role Updated"],
});

const AUDIT_TARGET_LABEL: Record<string, string> = bi({
  sensor: ["Sensör", "Sensor"],
  discovery_run: ["Keşif Çalışması", "Discovery Run"],
  site: ["Fabrika", "Site"],
  zone: ["Ağ Bölgesi", "Network Zone"],
  asset: ["Cihaz", "Asset"],
  communication: ["İletişim Akışı", "Communication Flow"],
  risk_finding: ["Risk Bulgusu", "Risk Finding"],
  organization: ["Organizasyon", "Organization"],
  user: ["Kullanıcı", "User"],
});

export function formatAuditAction(action: string): string {
  return AUDIT_ACTION_LABEL[action] ?? action;
}

export function formatAuditTarget(targetType: string | null): string {
  if (!targetType) return "—";
  return AUDIT_TARGET_LABEL[targetType] ?? targetType;
}

export function ErrorState({ error }: { error: unknown }) {
  if (!error) return null;
  const msg =
    error instanceof ApiError && error.status > 0
      ? `${error.message} (HTTP ${error.status})`
      : error instanceof Error
        ? error.message
        : String(error);
  return (
    <div role="alert" className="rounded-(--fg-radius) border border-fg-danger/30 bg-fg-danger/10 px-3.5 py-2.5 text-[13px] text-fg-danger">
      {msg}
    </div>
  );
}

export const ErrorBox = ErrorState;

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-(--fg-radius) border border-dashed border-fg-border bg-fg-elevated p-(--fg-space-5) text-center text-[13px] text-fg-secondary">
      {children}
    </div>
  );
}

export const Empty = EmptyState;

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("tr-TR", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

/* ============================================================================
 * Sağdan Kayarak Açılan İnceleme Çekmecesi (shadcn Sheet / Slide-Over Drawer)
 * Tablo veya topoloji bağlamını kaybetmeden cihaz/risk detayını sağ panelde açar.
 * ============================================================================ */
export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  footer,
  children,
  widthClass = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  widthClass?: string;
}) {
  const dialogLabel = typeof title === "string" ? title : tx("Ayrıntılar", "Details");
  return (
    <Modal open={open} onClose={onClose} label={dialogLabel} position="right" className={widthClass}>
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-fg-border bg-fg-elevated px-5 py-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-words text-(length:--fg-text-section) font-semibold">{title}</h2>
              {badge}
            </div>
            {subtitle && <p className="mt-0.5 text-[13px] text-fg-secondary">{subtitle}</p>}
          </div>
          <CloseButton label={tx("Çekmeceyi kapat", "Close drawer")} onClick={onClose} />
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-(--fg-space-5)">{children}</div>
        {footer && <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-fg-border px-5 py-3">{footer}</footer>}
      </div>
    </Modal>
  );
}

/**
 * SOC Operatörleri için Tek Tıkla Panoya Kopyalama Düğmesi (IP, MAC, Seri No, CVE)
 */
export function CopyButton({
  value,
  label,
  className = "",
}: {
  value: string | null | undefined;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  if (!value) return null;

  async function handleCopy(e: React.MouseEvent) {
    e.stopPropagation();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API izin verilmezse sessizce geç
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? tx("Kopyalandı", "Copied") : label ?? tx("Panoya kopyala", "Copy to clipboard")}
      aria-label={label ?? tx("Panoya kopyala", "Copy to clipboard")}
      className={`inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded border transition-colors ${
        copied
          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-500"
          : "border-transparent text-zinc-400 hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-500 dark:hover:border-white/[0.1] dark:hover:bg-white/[0.06] dark:hover:text-zinc-200"
      } ${className}`}
    >
      {copied ? (
        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      ) : (
        <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
        </svg>
      )}
    </button>
  );
}


