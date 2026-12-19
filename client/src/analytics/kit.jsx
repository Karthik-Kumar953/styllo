import { useId } from "react";
import { Download } from "lucide-react";
import { DataTable, EmptyState } from "../platform/ui/index.jsx";
import { MirrorButton } from "../mirror/ui.jsx";
import { downloadCsv, toCsv } from "./csv.js";

export const COLORS = ["#a855f7", "#ec4899", "#06b6d4", "#f59e0b", "#10b981", "#6366f1", "#f43f5e", "#14b8a6"];
export const AXIS = { stroke: "#71717a", fontSize: 11 };
export const GRID = "rgba(255,255,255,0.06)";
/** Charts do not animate: honours reduced-motion and keeps screenshots stable. */
export const NO_ANIMATION = { isAnimationActive: false };

export function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-white/10 bg-surface-900/95 px-3 py-2 shadow-xl backdrop-blur-md">
      <p className="mb-1 text-xs font-medium text-zinc-300">{label}</p>
      {payload.map((p) => (
        <p key={p.dataKey ?? p.name} className="text-xs" style={{ color: p.color || p.fill }}>
          {p.name}: <span className="font-bold">{p.value ?? "—"}</span>
        </p>
      ))}
    </div>
  );
}

/** A single headline number with a plain-language definition. `value` null shows `fallback`. */
export function StatCard({ label, value, hint, fallback = "No data yet", tone }) {
  return (
    <div className="glass rounded-2xl p-4">
      <dt className="text-xs font-bold uppercase tracking-wider text-zinc-500">{label}</dt>
      <dd className={`mt-2 font-display text-3xl font-bold tabular-nums ${tone === "muted" ? "text-zinc-400" : "text-white"}`}>
        {value === null || value === undefined ? <span className="text-base font-medium text-zinc-500">{fallback}</span> : value}
      </dd>
      {hint && <p className="mt-2 text-xs leading-relaxed text-zinc-500">{hint}</p>}
    </div>
  );
}

export function ExportButton({ filename, columns, rows, label = "Export CSV" }) {
  const disabled = !rows?.length;
  return (
    <MirrorButton
      variant="secondary"
      disabled={disabled}
      onClick={() => downloadCsv(filename, toCsv(columns, rows))}
      aria-label={`${label}: ${filename}`}
      title={disabled ? "Nothing to export yet" : undefined}
    >
      <Download className="h-4 w-4" aria-hidden="true" /> {label}
    </MirrorButton>
  );
}

/**
 * A section with an optional chart, an accessible table of the same data
 * (always present, so no one needs the chart to read the numbers) and a CSV
 * export of that table. The chart itself is hidden from screen readers.
 */
export function ChartTableCard({
  title,
  description,
  chart,
  chartLabel,
  columns,
  rows,
  csvName,
  emptyTitle = "No data yet",
  emptyText,
  collapsible = false,
  children,
}) {
  const id = useId();
  const hasRows = rows && rows.length > 0;
  const table = (
    <DataTable
      caption={title}
      columns={columns}
      rows={rows || []}
      rowKey={(r) => r._key ?? r.productId ?? r.storeId ?? r.date ?? r.name ?? r.sku ?? JSON.stringify(r)}
      empty={null}
    />
  );
  return (
    <section aria-labelledby={`${id}-h`} className="glass flex min-w-0 flex-col gap-4 rounded-2xl p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${id}-h`} className="font-display text-lg font-semibold text-white">
            {title}
          </h2>
          {description && <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-500">{description}</p>}
        </div>
        {csvName && <ExportButton filename={csvName} columns={columns} rows={rows} />}
      </header>
      {!hasRows ? (
        <EmptyState title={emptyTitle} description={emptyText} />
      ) : (
        <>
          {chart && (
            <div role="img" aria-label={chartLabel || `${title} chart. The same numbers are in the table below.`} className="h-64 w-full min-w-0">
              {chart}
            </div>
          )}
          {collapsible ? (
            <details className="group">
              <summary className="cursor-pointer select-none rounded-lg text-sm font-semibold text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300">
                Show data table ({rows.length} rows)
              </summary>
              <div className="mt-3">{table}</div>
            </details>
          ) : (
            table
          )}
        </>
      )}
      {children}
    </section>
  );
}

export function DaysSelect({ value, onChange, options = [7, 30, 90], label = "Period" }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-xs font-semibold text-zinc-400">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="min-h-11 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm text-zinc-100 outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary-300"
      >
        {options.map((d) => (
          <option key={d} value={d} className="bg-surface-900">
            Last {d} days
          </option>
        ))}
      </select>
    </div>
  );
}
