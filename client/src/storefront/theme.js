import { bestOn, DEFAULT_THEME, normalizeHex } from "./contrast.js";

/** CSS variables for one tenant. Everything on the storefront reads colours from these. */
export function themeVars(theme) {
  const t = { ...DEFAULT_THEME };
  for (const k of Object.keys(DEFAULT_THEME)) t[k] = normalizeHex(theme?.[k]) || DEFAULT_THEME[k];
  return {
    "--sf-primary": t.primary,
    "--sf-bg": t.background,
    "--sf-surface": t.surface,
    "--sf-text": t.text,
    "--sf-accent": t.accent,
    "--sf-on-primary": bestOn(t.primary).color,
    "--sf-on-accent": bestOn(t.accent).color,
    background: t.background,
    color: t.text,
  };
}
