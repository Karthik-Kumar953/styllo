/* WCAG contrast helpers. The server runs the same checks on save; this copy gives live feedback. */
export const DEFAULT_THEME = { primary: "#4f46e5", background: "#ffffff", surface: "#f3f4f6", text: "#111827", accent: "#be185d" };

export function normalizeHex(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : null;
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** White or near-black, whichever reads better on `bg`. */
export function bestOn(bg) {
  const white = contrastRatio("#ffffff", bg);
  const dark = contrastRatio("#111111", bg);
  return white >= dark ? { color: "#ffffff", ratio: white } : { color: "#111111", ratio: dark };
}

/** Same rules as the server: returns the list of checks and whether all pass. */
export function checkTheme(theme) {
  const t = { ...DEFAULT_THEME, ...theme };
  const hexes = Object.values(t).map(normalizeHex);
  if (hexes.some((h) => !h)) return { ok: false, checks: [], invalid: true };
  const onPrimary = bestOn(t.primary);
  const onAccent = bestOn(t.accent);
  const checks = [
    { id: "text", label: "Text on background", ratio: contrastRatio(t.text, t.background), min: 4.5 },
    { id: "textSurface", label: "Text on surface", ratio: contrastRatio(t.text, t.surface), min: 4.5 },
    { id: "onPrimary", label: "Button text on primary", ratio: onPrimary.ratio, min: 4.5 },
    { id: "onAccent", label: "Text on accent", ratio: onAccent.ratio, min: 4.5 },
    { id: "primary", label: "Primary against background", ratio: contrastRatio(t.primary, t.background), min: 3 },
  ].map((c) => ({ ...c, pass: c.ratio >= c.min }));
  return { ok: checks.every((c) => c.pass), checks, invalid: false };
}
