/** Pure helpers for the wardrobe screens (no DOM, no React). */

/** Longest edge capped at maxEdge; never upscales. */
export function fitWithin(w, h, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

const pad = (n) => String(n).padStart(2, "0");

/** Local calendar day as YYYY-MM-DD (not UTC: users in UTC+5:30 would be a day behind after midnight). */
export function todayIso(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing the ISO date. */
export function mondayOf(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return addDays(iso, -((d.getUTCDay() + 6) % 7));
}

export const weekDates = (monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));

export function dayLabel(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function inr(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: value % 1 ? 2 : 0 }).format(value);
}

/** Cost per wear, in words. No ratio at zero wears, none without a cost. */
export function costPerWearText(item) {
  if (typeof item.costInr !== "number") return "No cost entered";
  if (!item.wears) return "Log a wear to see cost per wear";
  return `${inr(item.costPerWear ?? Math.round((item.costInr / item.wears) * 100) / 100)} per wear · ${item.wears} ${item.wears === 1 ? "wear" : "wears"}`;
}

export const toggleIn = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/* ---------- item form <-> API payload ---------- */

export function emptyForm() {
  return {
    name: "",
    category: "",
    subtype: "",
    categorySource: "user",
    colors: [],
    pattern: "unknown",
    patternSource: "unknown",
    occasions: [],
    seasons: [],
    fabric: "",
    brand: "",
    costInr: "",
    notes: "",
    favorite: false,
  };
}

export function formFromItem(item) {
  return {
    name: item.name || "",
    category: item.category,
    subtype: item.subtype || "",
    categorySource: item.categorySource || "user",
    colors: (item.colors || []).map((c) => c.hex),
    pattern: item.pattern || "unknown",
    patternSource: item.patternSource || "unknown",
    occasions: [...(item.occasions || [])],
    seasons: [...(item.seasons || [])],
    fabric: item.fabric && item.fabric !== "unknown" ? item.fabric : "",
    brand: item.brand || "",
    costInr: typeof item.costInr === "number" ? String(item.costInr) : "",
    notes: item.notes || "",
    favorite: Boolean(item.favorite),
  };
}

/** @returns {Record<string,string>} field -> message; empty when valid. */
export function validateForm(form) {
  const errors = {};
  if (!form.category) errors.category = "Choose a category.";
  if (form.costInr !== "" && form.costInr !== null) {
    const n = Number(form.costInr);
    if (!Number.isFinite(n) || n < 0) errors.costInr = "Enter a cost of 0 or more, or leave it empty.";
  }
  if (form.colors.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) errors.colors = "Colours must look like #1f2a44.";
  return errors;
}

export function buildItemPayload(form, photo) {
  const body = {
    name: form.name.trim(),
    category: form.category,
    subtype: form.subtype || "",
    categorySource: form.categorySource,
    colors: form.colors.slice(0, 3),
    pattern: form.pattern,
    patternSource: form.pattern === "unknown" ? "unknown" : form.patternSource,
    occasions: form.occasions,
    seasons: form.seasons,
    fabric: form.fabric.trim() || "unknown",
    brand: form.brand.trim(),
    costInr: form.costInr === "" || form.costInr === null ? null : Number(form.costInr),
    notes: form.notes.trim(),
    favorite: Boolean(form.favorite),
  };
  if (photo) {
    body.image = photo.image;
    body.thumb = photo.thumb;
  }
  return body;
}

/** Group items by what they are used for (for pickers). */
export function groupByCategory(items) {
  const out = {};
  for (const i of items) (out[i.category] ||= []).push(i);
  return out;
}

export function exportFileName(date = new Date()) {
  return `styllo-wardrobe-${todayIso(date)}.json`;
}
