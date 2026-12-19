const nf = new Intl.NumberFormat("en-IN");

export const fmtInt = (n) => (typeof n === "number" && Number.isFinite(n) ? nf.format(n) : "—");

export function fmtMs(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  return ms >= 10_000 ? `${(ms / 1000).toFixed(1)} s` : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

export function fmtInr(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);
}

/** "42.5%" or null when there is no ratio. */
export function fmtPct(ratio) {
  return typeof ratio === "number" && Number.isFinite(ratio) ? `${(ratio * 100).toFixed(1)}%` : null;
}

/** Counts are always shown; the ratio only when the server says there is enough data. */
export function describeConversion(c) {
  if (!c) return { counts: "—", ratio: "No data", insufficient: true };
  const counts = `${fmtInt(c.numerator)} of ${fmtInt(c.denominator)}`;
  if (c.status !== "ok") return { counts, ratio: `Insufficient data (needs ${c.minEvents ?? 10}+ events)`, insufficient: true };
  return { counts, ratio: fmtPct(c.ratio), insufficient: false };
}

export function shortDate(iso) {
  if (typeof iso !== "string" || iso.length < 10) return iso ?? "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
}
