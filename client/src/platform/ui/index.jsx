import { Children, cloneElement, isValidElement, useEffect, useId, useRef } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, X } from "lucide-react";
import { MirrorButton } from "../../mirror/ui.jsx";

/* Platform UI pieces that extend the Mirror kit (MirrorButton, PanelCard,
   Notice). Same dark/glass language, keyboard operable and labelled. */

export { MirrorButton as Button, PanelCard, Notice } from "../../mirror/ui.jsx";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300";

/* ---------- loading ---------- */

export function Skeleton({ className = "" }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-white/[0.06] motion-reduce:animate-none ${className}`} />;
}

export function SkeletonCards({ count = 8, label = "Loading" }) {
  return (
    <div role="status" aria-live="polite" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="glass rounded-2xl p-3">
          <Skeleton className="aspect-[4/5] w-full" />
          <Skeleton className="mt-3 h-4 w-3/4" />
          <Skeleton className="mt-2 h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonRows({ rows = 5, label = "Loading" }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-2">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

/* ---------- states ---------- */

export function EmptyState({ icon: Icon = Inbox, title, description, action }) {
  return (
    <div className="glass flex flex-col items-center gap-3 rounded-2xl px-6 py-10 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.05]">
        <Icon className="h-5 w-5 text-zinc-400" aria-hidden="true" />
      </span>
      <h3 className="font-display text-lg font-semibold text-white">{title}</h3>
      {description && <p className="max-w-md text-sm text-zinc-400">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "Something went wrong" }) {
  const message = error?.message || "Please try again.";
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-red-500/25 bg-red-500/[0.07] px-6 py-8 text-center">
      <AlertTriangle className="h-6 w-6 text-red-300" aria-hidden="true" />
      <h3 className="font-display text-lg font-semibold text-white">{title}</h3>
      <p className="max-w-md text-sm text-red-100/80">{message}</p>
      {onRetry && (
        <MirrorButton variant="secondary" onClick={onRetry}>
          Try again
        </MirrorButton>
      )}
    </div>
  );
}

/* ---------- badges ---------- */

const BADGE_TONES = {
  neutral: "border-white/10 bg-white/[0.05] text-zinc-300",
  success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-100",
  danger: "border-red-500/30 bg-red-500/10 text-red-200",
  info: "border-primary-400/30 bg-primary-600/15 text-primary-200",
};

export function Badge({ tone = "neutral", children, className = "" }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4 ${BADGE_TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function DemoBadge({ className = "" }) {
  return (
    <Badge tone="warning" className={className}>
      Demo data
    </Badge>
  );
}

export function SuggestedBadge() {
  return (
    <Badge tone="info" className="gap-1">
      Suggested
    </Badge>
  );
}

/* ---------- forms ---------- */

export const INPUT_CLASS =
  "w-full min-h-11 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition focus:border-primary-400/60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-300 disabled:opacity-50 aria-[invalid=true]:border-red-400/60";

/** Wires label, hint and error to the single input child via ids. */
export function FormField({ label, hint, error, required, suggested, children, className = "" }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(" ") || undefined;
  const child = Children.only(children);
  const control = isValidElement(child)
    ? cloneElement(child, {
        id,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
        required: required || child.props.required,
      })
    : child;
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="flex flex-wrap items-center gap-2 text-xs font-semibold text-zinc-300">
        {label}
        {required && <span className="text-rose-400" aria-hidden="true">*</span>}
        {suggested && <SuggestedBadge />}
      </label>
      {control}
      {hint && (
        <p id={hintId} className="text-xs text-zinc-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errId} role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextInput({ className = "", ...props }) {
  return <input className={`${INPUT_CLASS} ${className}`} {...props} />;
}
export function TextArea({ className = "", rows = 3, ...props }) {
  return <textarea rows={rows} className={`${INPUT_CLASS} ${className}`} {...props} />;
}
export function SelectInput({ className = "", children, ...props }) {
  return (
    <select className={`${INPUT_CLASS} ${className}`} {...props}>
      {children}
    </select>
  );
}

/* ---------- dialogs ---------- */

/** Native <dialog>: focus trap, Escape and inert background come for free. */
export function Modal({ open, onClose, title, children, footer, size = "md" }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);
  const widths = { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-3xl" };
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
      className={`m-auto w-[calc(100%-1.5rem)] ${widths[size]} max-h-[90dvh] overflow-hidden rounded-2xl border border-white/10 bg-surface-800 p-0 text-zinc-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm`}
    >
      {open && (
        <div className="flex max-h-[90dvh] flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
            <h2 id={titleId} className="font-display text-lg font-bold text-white">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close dialog"
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-zinc-400 hover:bg-white/[0.06] hover:text-white ${FOCUS}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = "Confirm", danger, busy, onConfirm, onCancel }) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <MirrorButton variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </MirrorButton>
          <MirrorButton variant={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : confirmLabel}
          </MirrorButton>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-zinc-300">{message}</p>
    </Modal>
  );
}

/* ---------- pagination & table ---------- */

export function Pagination({ page, pageSize, total, onChange }) {
  const pages = Math.max(1, Math.ceil((total || 0) / (pageSize || 1)));
  if (!total || pages <= 1) return null;
  const btn = `inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl text-zinc-200 hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-30 ${FOCUS}`;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-center gap-3 pt-2">
      <button type="button" className={btn} disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="Previous page">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="text-sm text-zinc-400" aria-live="polite">
        Page {page} of {pages} <span className="text-zinc-600">· {total} total</span>
      </span>
      <button type="button" className={btn} disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="Next page">
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </nav>
  );
}

/**
 * columns: [{ key, header, render?(row), className?, align? }]
 * The scroll wrapper is focusable so keyboard users can scroll wide tables.
 */
export function DataTable({ caption, columns, rows, rowKey = (r) => r._id ?? r.id, loading, empty, onRowClick }) {
  if (loading) return <SkeletonRows rows={5} label={`Loading ${caption || "table"}`} />;
  if (!rows?.length) return empty || null;
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={caption}
      className={`glass overflow-x-auto rounded-2xl ${FOCUS}`}
    >
      <table className="w-full min-w-max border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-zinc-500">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`px-4 py-3 font-semibold ${c.align === "right" ? "text-right" : ""} ${c.className || ""}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={rowKey(row) ?? i}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={`border-b border-white/[0.05] last:border-0 ${onRowClick ? "cursor-pointer hover:bg-white/[0.03]" : ""}`}
            >
              {columns.map((c) => (
                <td key={c.key} className={`px-4 py-3 align-middle text-zinc-200 ${c.align === "right" ? "text-right tabular-nums" : ""} ${c.className || ""}`}>
                  {c.render ? c.render(row) : row[c.key] ?? "—"}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-[11px] font-bold uppercase tracking-[0.14em] text-primary-300">{eyebrow}</p>}
        <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-zinc-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function formatMoney(value, currency = "INR") {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: value % 1 ? 2 : 0 }).format(value);
  } catch {
    return String(value);
  }
}
