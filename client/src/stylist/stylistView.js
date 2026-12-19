/**
 * Display helpers for the stylist screen (pure, no React): money, version badges,
 * the before/after comparison panel and the preference-proposal card.
 */

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
export const money = (n) => `₹${inr.format(Math.round(n))}`;

export const fill = (template, values) => String(template ?? "").replace(/\{(\w+)\}/g, (_, k) => (values[k] != null ? String(values[k]) : ""));

/** "v2" badge when a look has been revised; null for single-version (or legacy) looks. */
export function versionBadge(outfit, ui) {
  const n = Number(outfit?.versions);
  if (!Number.isFinite(n) || n <= 1) return null;
  const v = Number.isFinite(Number(outfit.version)) && Number(outfit.version) > 0 ? Number(outfit.version) : n;
  return { text: `v${v}`, label: fill(ui.versionLabel, { v, n }) };
}

/** Text-only before/after panel data. priceDelta is whole rupees; negative = cheaper. */
export function comparisonView(cmp, ui) {
  if (!cmp) return null;
  const side = (s) => ({ version: s.version, total: s.total != null ? money(s.total) : ui.nothingToBuy, items: s.items });
  let delta = null;
  if (cmp.priceDelta != null) {
    if (cmp.priceDelta === 0) delta = { text: ui.priceSame, direction: "same" };
    else delta = { text: `${cmp.priceDelta > 0 ? "+" : "−"}${money(Math.abs(cmp.priceDelta))}`, direction: cmp.priceDelta > 0 ? "up" : "down" };
  }
  return {
    title: fill(ui.comparisonTitleVersions, { from: cmp.from.version ?? "?", to: cmp.to.version ?? "?" }),
    from: side(cmp.from),
    to: side(cmp.to),
    added: cmp.added,
    removed: cmp.removed,
    delta,
  };
}

/**
 * Card for a preference proposal. Words are the shopper's own (raw), never the normalised search value.
 * Heading by what is being proposed: remember / avoid / forget.
 */
export function proposalView(p, ui) {
  const words = p.values.map((v) => v.raw).filter(Boolean);
  const list = words.join(", ");
  const forgetting = p.op === "remove" || p.op === "clear";
  let title;
  if (!words.length) title = ui.proposalGeneric;
  else if (forgetting) title = fill(ui.forgetTitle, { words: list });
  else if (p.field === "avoid_color") title = fill(ui.avoidTitle, { words: list });
  else title = fill(ui.rememberTitle, { words: list });
  return { id: p.id, title, words, status: p.status };
}

/** One-line status for a proposal that is no longer waiting for an answer (null while still proposed). */
export function proposalStatusText(p, ui) {
  const list = p.values.map((v) => v.raw).filter(Boolean).join(", ");
  if (p.status === "applied_session") return fill(ui.proposalApplied, { words: list || "…" });
  if (p.status === "dismissed") return fill(ui.proposalDismissed, { words: list || "…" });
  return null;
}
