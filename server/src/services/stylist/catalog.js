/**
 * Catalog access for the stylist. Prices, stock and totals come only from here
 * (never from the LLM). Uses services/commerce/catalogQuery lazily; if it is
 * absent or throws, falls back to the clearly-labelled demo catalog.
 *
 * Catalog text (names, categories) is treated as untrusted DATA: it is only
 * matched against keyword tables and echoed as a product name, never
 * interpreted as an instruction and never placed in a template position.
 */
const path = require("path");
const { DEMO_ITEMS } = require("./demoCatalog");
const { matcher, matchText } = require("./text");
const { COLORS } = require("./lexicon");

const SLOT_KEYWORDS = [
  ["footwear", ["shoe", "sneaker", "loafer", "sandal", "mojari", "jutti", "kolhapuri", "heel", "boot", "flip flop", "slipper", "chappal", "footwear", "derby", "juti", "pump", "wedge"]],
  ["accessory", ["watch", "belt", "scarf", "stole", "dupatta", "bag", "wallet", "jewel", "necklace", "earring", "jhumka", "bracelet", "tie", "pocket square", "cufflink", "sunglass", "cap", "hat", "brooch", "turban", "safa", "bangle", "ring", "accessory", "accessories"]],
  ["set", ["sherwani", "saree", "sari", "lehenga", "anarkali", "kurta set", "kurta pyjama set", "suit set", "suit", "dress", "gown", "jumpsuit", "salwar suit", "co ord", "coord", "three piece", "2 piece", "two piece", "jodhpuri"]],
  ["layer", ["jacket", "blazer", "waistcoat", "nehru", "bandi", "bandhgala", "coat", "sweater", "cardigan", "shrug", "overcoat", "hoodie"]],
  ["bottom", ["pant", "trouser", "chino", "jean", "pyjama", "pajama", "churidar", "dhoti", "palazzo", "skirt", "shorts", "legging", "jogger", "salwar", "patiala", "cargo", "bottom"]],
  ["top", ["shirt", "t shirt", "tshirt", "tee", "polo", "kurta", "kurti", "top", "blouse", "tunic", "sweatshirt"]],
];
const SLOT_RES = SLOT_KEYWORDS.map(([slot, words]) => [slot, new RegExp(matcher(words).source, "gu")]);

const STYLE_KEYWORDS = {
  traditional: ["kurta", "kurti", "sherwani", "saree", "sari", "lehenga", "anarkali", "dhoti", "mojari", "jutti", "kolhapuri", "churidar", "dupatta", "salwar", "jhumka", "ethnic", "pyjama", "pajama", "jodhpuri", "pathani", "stole", "nehru", "bandhgala"],
  formal: ["blazer", "formal", "oxford", "derby", "suit", "tie", "waistcoat", "heel", "pump", "pleated"],
  casual: ["t shirt", "tshirt", "jean", "sneaker", "polo", "shorts", "hoodie", "jogger", "casual", "tee", "slipper", "cargo", "everyday", "resort", "denim", "drawstring", "checked", "check"],
  "indo-western": ["nehru", "bandhgala", "indo", "fusion", "dhoti pants", "co ord", "coord", "chino", "ethnic jacket", "shrug", "jodhpuri", "mandarin"],
};
const STYLE_RES = Object.entries(STYLE_KEYWORDS).map(([style, words]) => [style, matcher(words)]);
const COLOR_RES = Object.entries(COLORS).map(([c, words]) => [c, matcher(words.filter((w) => /^[a-z ]+$/.test(w)))]);

/** Everyday wear: kept out of wedding / festive looks whenever alternatives exist. */
const CASUAL_WEAR_RE = matcher(["everyday", "casual", "daily", "resort", "denim", "jogger", "cargo", "tee", "t shirt", "tshirt", "lounge", "beach", "drawstring", "shorts", "sneaker", "flip flop", "slipper", "hoodie"]);
const ETHNIC_RE = matcher(["kurta", "kurti", "sherwani", "bandhgala", "jodhpuri", "saree", "sari", "lehenga", "anarkali", "dhoti", "churidar", "salwar", "patiala", "pyjama", "pajama", "mojari", "jutti", "juti", "kolhapuri", "dupatta", "stole", "jhumka", "nehru", "bandi", "pathani", "ethnic", "palazzo", "safa", "turban"]);
const WESTERN_RE = matcher(["shirt", "t shirt", "tshirt", "tee", "polo", "jean", "blazer", "sneaker", "tie", "belt", "hoodie", "derby", "boot", "jogger", "cargo", "shorts", "denim", "heel", "pump", "dress", "gown", "jumpsuit", "sweater", "cardigan", "jacket"]);

/** Head-noun rule: the LAST garment word names the product ("Everyday Short Kurta" is a kurta, not shorts). */
function slotFromText(text) {
  const t = matchText(text);
  let best = null;
  for (const [slot, re] of SLOT_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(t))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      const end = m.index + m[0].length;
      if (!best || end > best.end || (end === best.end && m[0].length > best.len)) best = { slot, end, len: m[0].length };
    }
  }
  return best ? best.slot : null;
}

/** The product name decides the slot; the category is only a fallback. */
function slotOf(category, name) {
  return slotFromText(name || "") || slotFromText(category || "");
}

/** ethnic | western | neutral: used to keep a look coherent (no kurta + oxford shirt, no mojari with a tie). */
function familyOf(text) {
  const t = matchText(text);
  if (ETHNIC_RE.test(t)) return "ethnic";
  if (WESTERN_RE.test(t)) return "western";
  return "neutral";
}

function colorOf(raw, name) {
  const t = matchText(`${Array.isArray(raw) ? raw[0] : raw || ""} ${name || ""}`);
  for (const [c, re] of COLOR_RES) if (re.test(t)) return c;
  return typeof raw === "string" && raw ? matchText(raw).slice(0, 20) : null;
}

function genderOf(raw, text) {
  const g = typeof raw === "string" ? matchText(raw) : "";
  if (/^(women|woman|female|ladies|girls?)$/.test(g)) return "women";
  if (/^(men|man|male|gents|boys?)$/.test(g)) return "men";
  if (g === "unisex") return "unisex";
  const t = matchText(text);
  if (/(?<![a-z])(women|womens|woman|ladies|girls?)(?![a-z])/.test(t)) return "women";
  if (/(kurti|saree|sari|lehenga|anarkali|blouse|dupatta|palazzo|skirt|heels|dress|gown|jhumka|earring)/.test(t)) return "women";
  if (/(?<![a-z])(men|mens|gents|boys?)(?![a-z])|sherwani|nehru|bandhgala|pathani|jodhpuri|achkan/.test(t)) return "men";
  return "unisex";
}

function stylesOf(raw, text, family, slot) {
  if (Array.isArray(raw) && raw.length) return raw.map((s) => matchText(String(s)).replace(/ /g, "-")).slice(0, 4);
  const t = matchText(text);
  const out = [];
  for (const [style, re] of STYLE_RES) if (re.test(t)) out.push(style);
  if (out.length && family === "western" && (slot === "top" || slot === "bottom") && !out.includes("formal") && !out.includes("casual")) out.push("casual", "formal");
  if (!out.length) {
    // No keyword: derive from the family. Neutral pieces (plain trousers) pass every style filter.
    if (family === "ethnic") return ["traditional", "indo-western"];
    if (family === "western" && (slot === "top" || slot === "bottom")) return ["casual", "formal"];
  }
  return out;
}

/** Turn a catalogQuery row (or demo row) into the stylist's internal item. */
function normalizeItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const price = Number(raw.price);
  const name = typeof raw.name === "string" ? raw.name.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 120) : "";
  const productId = raw.productId != null ? String(raw.productId) : "";
  if (!name || !productId || !Number.isFinite(price) || price <= 0) return null; // never invent a price
  const category = typeof raw.category === "string" ? raw.category.replace(/[\u0000-\u001f<>]/g, " ").slice(0, 60) : "";
  const slot = raw.slot || slotOf(category, name);
  if (!slot) return null;
  const text = `${name} ${category}`;
  const family = raw.family || familyOf(name) || "neutral";
  let available;
  if (typeof raw.available === "boolean") available = raw.available;
  else if (typeof raw.available === "number") available = raw.available > 0;
  return {
    productId,
    variantId: raw.variantId != null ? String(raw.variantId) : undefined,
    name,
    category,
    slot,
    family,
    casualWear: CASUAL_WEAR_RE.test(matchText(name)),
    color: raw.color && COLORS[raw.color] ? raw.color : colorOf(raw.color, name),
    price: Math.round(price),
    gender: genderOf(raw.gender, text),
    styles: stylesOf(raw.styles, name, family, slot),
    occasions: Array.isArray(raw.occasions) ? raw.occasions : [],
    storeId: raw.storeId != null ? String(raw.storeId) : undefined,
    storeName: typeof raw.storeName === "string" ? raw.storeName : undefined,
    city: typeof raw.storeCity === "string" && raw.storeCity.trim() ? raw.storeCity.trim().slice(0, 60) : undefined,
    merchantId: raw.merchantId != null ? String(raw.merchantId) : undefined,
    available,
    image: typeof raw.image === "string" ? raw.image : null,
    demo: raw.demo === true,
    fallback: raw.fallback === true,
  };
}

/** Keep the best row per product (available first, then cheapest) so one product is never offered twice. */
function dedupe(items) {
  const best = new Map();
  for (const it of items) {
    const prev = best.get(it.productId);
    if (!prev || (it.available && !prev.available) || (it.available === prev.available && it.price < prev.price)) best.set(it.productId, it);
  }
  return [...best.values()];
}

let cachedModule = null;
let missingUntil = 0;
function loadCatalogQuery() {
  if (cachedModule) return cachedModule;
  if (Date.now() < missingUntil) return null;
  try {
    // Lazy on purpose: the commerce backend ships separately.
    const mod = require(path.join(__dirname, "..", "commerce", "catalogQuery"));
    if (typeof mod.searchProducts === "function") {
      cachedModule = mod;
      return mod;
    }
  } catch {
    /* not installed yet */
  }
  missingUntil = Date.now() + 30_000;
  return null;
}

function withTimeout(p, ms, signal) {
  let timer;
  let onAbort;
  const guard = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new Error("catalog_timeout")), ms);
    timer.unref?.();
    if (signal) {
      onAbort = () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }));
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  return Promise.race([p, guard]).finally(() => {
    clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
  });
}

/**
 * Fetch the candidate pool. `catalog` may be injected ({ searchProducts }) for tests.
 * The query is NOT price-limited: the whole in-stock catalogue is loaded (one row per
 * product, 200 max) so budget filtering happens in code and "nothing under X" can be
 * answered with facts. Returns { items, source: 'catalog'|'demo', degraded: bool }.
 */
async function loadPool({ coords, catalog, city, scope, signal } = {}) {
  const mod = catalog || loadCatalogQuery();
  if (!mod) return { items: DEMO_ITEMS.map(normalizeItem).filter(Boolean), source: "demo", degraded: false };
  try {
    const base = {
      limit: 200,
      distinctProducts: true,
      includeStoreMeta: true,
      ...(city ? { preferCity: city } : {}),
      ...(scope?.merchantId ? { merchantId: scope.merchantId } : {}),
      ...(scope?.storeId ? { storeId: scope.storeId } : {}),
      ...(coords || {}),
    };
    let rows = await withTimeout(Promise.resolve(mod.searchProducts(base)), 5000, signal);
    let items = dedupe((Array.isArray(rows) ? rows : []).map(normalizeItem).filter(Boolean));
    // A very large catalogue can still miss a whole slot; ask for the main slots by name.
    const count = (slot) => items.filter((i) => i.slot === slot).length;
    const missing = [["top", "shirt"], ["bottom", "pant"], ["footwear", "shoe"]].filter(([slot]) => count(slot) < 3);
    for (const [, q] of missing) {
      try {
        rows = await withTimeout(Promise.resolve(mod.searchProducts({ ...base, q, limit: 60 })), 4000, signal);
        items = dedupe([...items, ...(Array.isArray(rows) ? rows : []).map(normalizeItem).filter(Boolean)]);
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        /* partial is fine */
      }
    }
    return { items, source: "catalog", degraded: false };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    return { items: DEMO_ITEMS.map(normalizeItem).filter(Boolean), source: "demo", degraded: true };
  }
}

module.exports = { loadPool, normalizeItem, slotOf, colorOf, familyOf, loadCatalogQuery, dedupe };
