import { Bell, ChevronDown, Search, X } from "lucide-react";
import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type ComponentPropsWithRef, type InputHTMLAttributes, type ReactNode, type TableHTMLAttributes,
} from "react";

export function IconButton({
  label, children, className = "", ...props
}: ComponentPropsWithRef<"button"> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...props}
      className={`inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-(--fg-radius) text-fg-secondary transition-colors duration-(--fg-motion) hover:bg-fg-hover hover:text-fg-text disabled:cursor-not-allowed disabled:opacity-50 ${className}`}>
      {children}
    </button>
  );
}

export function SearchInput({
  label, action, className = "", ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; action?: ReactNode }) {
  return (
    <div className={`flex min-w-0 items-center gap-2 rounded-(--fg-radius) border border-fg-border bg-fg-elevated px-2.5 text-fg-muted focus-within:border-fg-accent ${className}`}>
      <Search aria-hidden="true" size={16} className="shrink-0" />
      <input {...props} type="search" aria-label={label}
        className="h-8 min-w-0 flex-1 bg-transparent text-[13px] text-fg-text placeholder:text-fg-muted" />
      {action}
    </div>
  );
}

export type StatusTone = "neutral" | "success" | "warning" | "danger" | "critical" | "info";

export function StatusIndicator({ tone = "neutral", children }: { tone?: StatusTone; children: ReactNode }) {
  const tones: Record<StatusTone, string> = {
    neutral: "text-fg-secondary", success: "text-fg-success", warning: "text-fg-warning",
    danger: "text-fg-danger", critical: "text-fg-critical", info: "text-fg-info",
  };
  return (
    <span className={`inline-flex min-w-0 items-center gap-2 text-[12px] font-medium ${tones[tone]}`}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      <span>{children}</span>
    </span>
  );
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group/tooltip relative flex min-w-0 flex-1">
      {children}
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-[calc(100%+8px)] z-50 hidden -translate-y-1/2 whitespace-nowrap rounded-(--fg-radius) border border-fg-border bg-fg-elevated px-3 py-1.5 text-xs text-fg-text shadow-(--fg-shadow-overlay) group-hover/tooltip:block group-focus-within/tooltip:block">
        {label}
      </span>
    </span>
  );
}

export function Dropdown({
  label, trigger, children, className = "", triggerClassName = "", panelClassName = "right-0 mt-2", iconOnly = false,
}: {
  label: string; trigger?: ReactNode; children: (close: () => void) => ReactNode;
  className?: string; triggerClassName?: string; panelClassName?: string; iconOnly?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  function dismiss(returnFocus = false) {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  const triggerProps = {
    ref: button, "aria-controls": open ? id : undefined, "aria-expanded": open,
    onClick: () => setOpen(!open),
  };
  return (
    <div ref={root} className={`relative ${className}`} onKeyDown={(event) => {
      if (open && event.key === "Escape") {
        event.stopPropagation();
        dismiss(true);
      }
    }}>
      {iconOnly ? (
        <IconButton {...triggerProps} className={triggerClassName} label={label}>
          {trigger ?? <Bell aria-hidden="true" size={17} />}
        </IconButton>
      ) : (
        <button type="button" {...triggerProps} aria-label={label} title={label}
          className={`flex min-h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-(--fg-radius) px-2 text-left text-fg-text hover:bg-fg-hover ${triggerClassName}`}>
          {trigger}
          <ChevronDown size={14} aria-hidden="true" className="ml-auto shrink-0 text-fg-muted" />
        </button>
      )}
      {open && (
        <div id={id} className={`absolute z-50 w-max max-w-[calc(100vw-2rem)] rounded-(--fg-radius-panel) border border-fg-border bg-fg-surface shadow-(--fg-shadow-overlay) ${panelClassName}`}>
          {children(() => dismiss(true))}
        </div>
      )}
    </div>
  );
}

export function MetricItem({ value, label, children }: { value: ReactNode; label: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="break-words text-(length:--fg-text-metric) leading-none font-semibold tracking-tight text-fg-text tabular-nums">{value}</div>
      <div className="mt-1 text-(length:--fg-text-small) font-medium text-fg-secondary">{label}</div>
      {children}
    </div>
  );
}

export function MetricStrip({ children, columns = 4 }: { children: ReactNode; columns?: 4 | 5 }) {
  return (
    <div className={`grid min-w-0 grid-cols-1 gap-px overflow-hidden rounded-(--fg-radius-panel) border border-fg-border bg-fg-border sm:grid-cols-2 ${columns === 5 ? "xl:grid-cols-5" : "xl:grid-cols-4"} [&_[data-fg-metric]]:rounded-none [&_[data-fg-metric]]:border-0`}>
      {children}
    </div>
  );
}

export function DataTable({
  label, children, className = "", ...props
}: TableHTMLAttributes<HTMLTableElement> & { label: string }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="max-w-full overflow-x-auto">
      <table {...props} className={`w-full text-left text-(length:--fg-text-small) ${className}`}>{children}</table>
    </div>
  );
}

export function Tabs<T extends string>({
  label, value, options, onChange,
}: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-(--fg-radius) bg-fg-elevated p-1">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="cursor-pointer rounded-(--fg-radius-sm) px-3 py-1.5 text-[13px] font-medium text-fg-secondary hover:bg-fg-hover aria-pressed:bg-fg-accent-soft aria-pressed:text-fg-accent">
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function LoadingSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="grid gap-3 rounded-(--fg-radius-panel) border border-fg-border bg-fg-surface p-4">
      <span className="text-[13px] text-fg-secondary">{label}</span>
      <span aria-hidden="true" className="h-3 w-2/3 rounded-(--fg-radius-sm) bg-fg-elevated" />
      <span aria-hidden="true" className="h-3 w-1/2 rounded-(--fg-radius-sm) bg-fg-elevated" />
    </div>
  );
}

export function Toast({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div role={error ? "alert" : "status"} className={`border-b border-fg-border bg-fg-elevated px-4 py-2 text-[13px] ${error ? "text-fg-danger" : "text-fg-info"}`}>
      {children}
    </div>
  );
}

const dialogPositions = {
  center: "m-auto w-[calc(100%-2rem)] max-w-lg rounded-(--fg-radius-panel)",
  command: "mx-auto mt-[9dvh] w-[calc(100%-2rem)] max-w-2xl rounded-(--fg-radius-panel)",
  right: "my-0 mr-0 ml-auto h-dvh max-h-none w-full",
  left: "my-0 mr-auto ml-0 h-dvh max-h-none w-(--fg-sidebar-expanded)",
};

export function Modal({
  open, onClose, label, children, position = "center", className = "",
}: {
  open: boolean; onClose: () => void; label: string; children: ReactNode;
  position?: keyof typeof dialogPositions; className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      queueMicrotask(() => {
        if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body
            && !document.querySelector("dialog[open]")) {
          opener.focus({ preventScroll: true });
        }
      });
    };
  }, [open]);

  if (!open) return null;

  return (
    <dialog ref={dialog} aria-label={label} onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
      }}
      className={`fg-dialog overflow-auto border border-fg-border bg-fg-surface text-fg-text shadow-(--fg-shadow-overlay) ${dialogPositions[position]} ${className}`}>
      {children}
    </dialog>
  );
}

export function CloseButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <IconButton label={label} onClick={onClick}><X aria-hidden="true" size={17} /></IconButton>;
}
