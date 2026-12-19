const { E } = require("../commerce/errors");
const { CATEGORIES, PATTERNS, PATTERN_SOURCES, CATEGORY_SOURCES, OCCASIONS, SEASONS, LIMITS } = require("./constants");
const { normalizeHex, hexToLab, describeLab, round1 } = require("./colorMath");
const { cleanJpegBase64 } = require("./jpeg");

/** Strip control characters and angle brackets, collapse whitespace. */
function text(v, max) {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function isIsoDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const isoDay = (date) => date.toISOString().slice(0, 10);

function oneOf(v, list, field) {
  if (!list.includes(v)) throw E.badRequest(`${field} must be one of: ${list.join(", ")}.`);
  return v;
}

function listOf(v, allowed, field, max = allowed.length) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw E.badRequest(`${field} must be a list.`);
  const out = [];
  for (const x of v) {
    const s = String(x).toLowerCase().trim();
    if (!allowed.includes(s)) throw E.badRequest(`${field} contains an unknown value "${text(s, 24)}". Allowed: ${allowed.join(", ")}.`);
    if (!out.includes(s)) out.push(s);
  }
  return out.slice(0, max);
}

/** Colours arrive as hex only; names and CIELAB are always derived here. */
function cleanColors(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw E.badRequest("colors must be a list.");
  const out = [];
  for (const c of v.slice(0, 3)) {
    const hex = normalizeHex(typeof c === "string" ? c : c && c.hex);
    if (!hex) throw E.badRequest("Each colour must be a hex value like #1f2a44.");
    if (out.some((o) => o.hex === hex)) continue;
    const lab = hexToLab(hex);
    const entry = { hex, name: describeLab(lab).family, lab: lab.map(round1) };
    if (c && typeof c === "object" && Number.isFinite(c.share)) entry.share = Math.max(0, Math.min(1, Math.round(c.share * 100) / 100));
    out.push(entry);
  }
  return out;
}

function cleanCost(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > LIMITS.maxCost) throw E.badRequest(`Cost must be a number between 0 and ${LIMITS.maxCost} (INR).`);
  return Math.round(n * 100) / 100;
}

function defaultName(item) {
  const colour = item.colors && item.colors[0] ? item.colors[0].name : "";
  const pat = item.pattern && !["solid", "unknown"].includes(item.pattern) ? item.pattern : "";
  const kind = item.subtype || item.category;
  return [colour, pat, kind].filter(Boolean).join(" ").replace(/^./, (c) => c.toUpperCase());
}

/**
 * Validate client input for create (partial = false) or update (partial = true).
 * Only known fields are copied. Photos are validated, stripped of metadata and
 * re-encoded as base64 JPEG.
 */
function sanitizeItem(body, { partial = false, category: knownCategory } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw E.badRequest("A JSON object is required.");
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;
  const out = {};

  if (!partial || has("category")) {
    if (!has("category")) throw E.badRequest("category is required.");
    out.category = oneOf(String(body.category).toLowerCase(), Object.keys(CATEGORIES), "category");
  }
  const category = out.category || knownCategory;
  if (has("subtype")) {
    const sub = body.subtype === null || body.subtype === "" ? "" : String(body.subtype).toLowerCase();
    if (sub) {
      if (category && !CATEGORIES[category].includes(sub)) throw E.badRequest(`subtype "${text(sub, 24)}" is not valid for ${category}.`);
      if (!category && !Object.values(CATEGORIES).some((l) => l.includes(sub))) throw E.badRequest("Unknown subtype.");
    }
    out.subtype = sub;
  } else if (!partial) out.subtype = "";
  if (has("categorySource")) out.categorySource = oneOf(body.categorySource, CATEGORY_SOURCES, "categorySource");
  else if (!partial || has("category")) out.categorySource = "user";

  if (has("name")) out.name = text(body.name, LIMITS.name);
  if (has("colors")) out.colors = cleanColors(body.colors);
  else if (!partial) out.colors = [];

  if (has("pattern")) out.pattern = oneOf(body.pattern, PATTERNS, "pattern");
  else if (!partial) out.pattern = "unknown";
  if (has("patternSource")) out.patternSource = oneOf(body.patternSource, PATTERN_SOURCES, "patternSource");
  else if (!partial || has("pattern")) out.patternSource = out.pattern === "unknown" ? "unknown" : "user";
  if (out.pattern === "unknown") out.patternSource = "unknown";

  if (has("occasions")) out.occasions = listOf(body.occasions, OCCASIONS, "occasions");
  else if (!partial) out.occasions = [];
  if (has("seasons")) out.seasons = listOf(body.seasons, SEASONS, "seasons");
  else if (!partial) out.seasons = [];

  if (has("fabric")) out.fabric = text(body.fabric, LIMITS.fabric).toLowerCase() || "unknown";
  else if (!partial) out.fabric = "unknown";
  if (has("brand")) out.brand = text(body.brand, LIMITS.brand);
  else if (!partial) out.brand = "";
  if (has("costInr")) out.costInr = cleanCost(body.costInr);
  else if (!partial) out.costInr = null;
  if (has("favorite")) out.favorite = body.favorite === true;
  else if (!partial) out.favorite = false;
  if (has("notes")) out.notes = text(body.notes, LIMITS.notes);
  else if (!partial) out.notes = "";

  if (has("image") || has("thumb")) {
    if (body.image === null && body.thumb === null) {
      out.image = null;
      out.thumb = null;
      out.hasImage = false;
    } else {
      if (!has("image") || !has("thumb")) throw E.badRequest("Send both image and thumb together.");
      out.image = cleanJpegBase64(body.image, { maxBytes: LIMITS.image, maxEdge: 1024, label: "image" }).base64;
      out.thumb = cleanJpegBase64(body.thumb, { maxBytes: LIMITS.thumb, maxEdge: 320, label: "thumb" }).base64;
      out.hasImage = true;
    }
  } else if (!partial) {
    out.image = null;
    out.thumb = null;
    out.hasImage = false;
  }
  return out;
}

function sanitizeCollection(body, { partial = false } = {}) {
  if (!body || typeof body !== "object") throw E.badRequest("A JSON object is required.");
  const out = {};
  if (!partial || body.name !== undefined) {
    out.name = text(body.name, 60);
    if (!out.name) throw E.badRequest("A collection needs a name.");
  }
  if (body.description !== undefined) out.description = text(body.description, 200);
  else if (!partial) out.description = "";
  if (body.itemIds !== undefined) out.itemIds = idList(body.itemIds, LIMITS.collectionItems, "itemIds");
  else if (!partial) out.itemIds = [];
  return out;
}

function idList(v, max, field) {
  if (!Array.isArray(v)) throw E.badRequest(`${field} must be a list.`);
  const out = [];
  for (const x of v) {
    if (typeof x !== "string" || !/^[a-f0-9]{24}$/.test(x)) throw E.badRequest(`${field} contains an invalid id.`);
    if (!out.includes(x)) out.push(x);
  }
  if (out.length > max) throw E.badRequest(`${field} may hold at most ${max} items.`);
  return out;
}

function sanitizeOutfit(body, { partial = false } = {}) {
  if (!body || typeof body !== "object") throw E.badRequest("A JSON object is required.");
  const out = {};
  if (!partial || body.name !== undefined) {
    out.name = text(body.name, 60);
    if (!out.name) throw E.badRequest("An outfit needs a name.");
  }
  if (!partial || body.itemIds !== undefined) {
    out.itemIds = idList(body.itemIds, LIMITS.outfitItems, "itemIds");
    if (out.itemIds.length < 1) throw E.badRequest("An outfit needs at least one item.");
  }
  if (body.occasion !== undefined) out.occasion = body.occasion ? oneOf(String(body.occasion).toLowerCase(), OCCASIONS, "occasion") : "";
  else if (!partial) out.occasion = "";
  if (body.notes !== undefined) out.notes = text(body.notes, LIMITS.notes);
  else if (!partial) out.notes = "";
  return out;
}

/** Wear dates must be real calendar days and not in the future (1 day of timezone slack). */
function cleanWearDate(v, now) {
  const today = isoDay(now);
  const date = v === undefined || v === null || v === "" ? today : v;
  if (!isIsoDate(date)) throw E.badRequest("date must be YYYY-MM-DD.");
  const limit = isoDay(new Date(now.getTime() + 24 * 3600 * 1000));
  if (date > limit) throw E.badRequest("You can't log a wear in the future.");
  if (date < "2000-01-01") throw E.badRequest("That date is too far in the past.");
  return date;
}

module.exports = { text, isIsoDate, isoDay, sanitizeItem, sanitizeCollection, sanitizeOutfit, cleanWearDate, idList, defaultName, cleanColors, listOf, oneOf };
