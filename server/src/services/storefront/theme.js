const { E } = require("../commerce/errors");
const { isPlainObject } = require("../commerce/validate");

const HEX_RE = /^#([0-9a-f]{6})$/i;
const DEFAULT_THEME = { primary: "#4f46e5", background: "#ffffff", surface: "#f3f4f6", text: "#111827", accent: "#be185d" };

function expandHex(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  return HEX_RE.test(s) ? s.toLowerCase() : null;
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG 2.x contrast ratio between two #rrggbb colours, rounded to 2 decimals. */
function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** Whichever of white / near-black reads better on `bg`. */
function bestOn(bg) {
  const white = contrastRatio("#ffffff", bg);
  const dark = contrastRatio("#111111", bg);
  return white >= dark ? { color: "#ffffff", ratio: white } : { color: "#111111", ratio: dark };
}

function contrastReport(theme) {
  const onPrimary = bestOn(theme.primary);
  const onAccent = bestOn(theme.accent);
  return {
    textOnBackground: contrastRatio(theme.text, theme.background),
    textOnSurface: contrastRatio(theme.text, theme.surface),
    onPrimary,
    onAccent,
    primaryOnBackground: contrastRatio(theme.primary, theme.background),
  };
}

/**
 * Validate a theme and reject combinations that fail WCAG AA: body text
 * (4.5:1) on the background and surface, button text on the primary and accent
 * colours (4.5:1), and the primary colour against the page (3:1 for UI parts).
 */
function parseTheme(input, base = DEFAULT_THEME) {
  if (!isPlainObject(input)) throw E.badRequest("theme must be an object.");
  const theme = { ...base };
  for (const key of Object.keys(DEFAULT_THEME)) {
    if (input[key] === undefined) continue;
    const hex = expandHex(input[key]);
    if (!hex) throw E.badRequest(`theme.${key} must be a hex colour such as #1a2b3c.`);
    theme[key] = hex;
  }
  const report = contrastReport(theme);
  const problems = [];
  if (report.textOnBackground < 4.5) problems.push(`Text on background is ${report.textOnBackground}:1; it needs at least 4.5:1.`);
  if (report.textOnSurface < 4.5) problems.push(`Text on surface is ${report.textOnSurface}:1; it needs at least 4.5:1.`);
  if (report.onPrimary.ratio < 4.5) problems.push(`Button text on the primary colour is ${report.onPrimary.ratio}:1; it needs at least 4.5:1.`);
  if (report.onAccent.ratio < 4.5) problems.push(`Text on the accent colour is ${report.onAccent.ratio}:1; it needs at least 4.5:1.`);
  if (report.primaryOnBackground < 3) problems.push(`The primary colour against the background is ${report.primaryOnBackground}:1; it needs at least 3:1.`);
  if (problems.length) throw E.unprocessable("low_contrast", problems.join(" "), { problems, report });
  return { theme, report };
}

module.exports = { DEFAULT_THEME, contrastRatio, contrastReport, parseTheme, expandHex };
