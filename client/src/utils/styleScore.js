/**
 * The style score is an opinion produced by the language model. Return an
 * integer 0-100 only when one was actually provided; never invent a fallback.
 */
export function normalizeStyleScore(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}
