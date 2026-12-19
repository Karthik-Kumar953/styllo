const { E } = require("../commerce/errors");
const { CATEGORIES, PATTERNS, OCCASIONS, SEASONS, LIMITS } = require("./constants");
const V = require("./validate");
const A = require("./analysis");
const { roleOf } = require("./harmony");

const dataUrl = (b64) => (b64 ? `data:image/jpeg;base64,${b64}` : null);
const sid = (v) => String(v);

/** Monday (YYYY-MM-DD) of the week containing the given ISO date. */
function mondayOf(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon = 0
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** What the API returns for an item. Images only on request; thumb only when present. */
function presentItem(doc, { image = false, thumb = true, collectionIds = [] } = {}) {
  const wearLog = doc.wearLog || [];
  const out = {
    id: sid(doc._id),
    name: A.displayName(doc),
    category: doc.category,
    subtype: doc.subtype || "",
    categorySource: doc.categorySource || "user",
    colors: doc.colors || [],
    pattern: doc.pattern || "unknown",
    patternSource: doc.patternSource || "unknown",
    occasions: doc.occasions || [],
    seasons: doc.seasons || [],
    fabric: doc.fabric || "unknown",
    brand: doc.brand || "",
    costInr: typeof doc.costInr === "number" ? doc.costInr : null,
    favorite: Boolean(doc.favorite),
    notes: doc.notes || "",
    wearLog,
    wears: wearLog.length,
    lastWorn: A.lastWorn(doc),
    costPerWear: A.costPerWear(doc),
    collectionIds,
    hasImage: doc.hasImage !== undefined ? Boolean(doc.hasImage) : Boolean(doc.image || doc.thumb),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
  if (thumb && doc.thumb !== undefined) out.thumb = dataUrl(doc.thumb);
  if (image && doc.image !== undefined) out.image = dataUrl(doc.image);
  return out;
}

/** Stylist-friendly item list: no images, fields the stylist context accepts. */
function presentCompact(doc) {
  const names = (doc.colors || []).map((c) => c.name);
  return {
    id: sid(doc._id),
    name: A.displayName(doc),
    category: doc.subtype || doc.category,
    wardrobeCategory: doc.category,
    subtype: doc.subtype || "",
    color: names[0] || null,
    colors: names,
    hex: doc.colors && doc.colors[0] ? doc.colors[0].hex : null,
    pattern: doc.pattern || "unknown",
    occasions: doc.occasions || [],
    seasons: doc.seasons || [],
    tags: [...(doc.occasions || []), ...(doc.seasons || [])],
    fabric: doc.fabric || "unknown",
    brand: doc.brand || "",
    favorite: Boolean(doc.favorite),
    wears: (doc.wearLog || []).length,
  };
}

function presentCollection(c) {
  return { id: sid(c._id), name: c.name, description: c.description || "", itemIds: (c.itemIds || []).map(sid), count: (c.itemIds || []).length, createdAt: c.createdAt, updatedAt: c.updatedAt };
}

function presentOutfit(o, existing) {
  const ids = (o.itemIds || []).map(sid);
  return {
    id: sid(o._id),
    name: o.name,
    itemIds: ids,
    missingItemIds: existing ? ids.filter((i) => !existing.has(i)) : [],
    occasion: o.occasion || "",
    notes: o.notes || "",
    wornDates: o.wornDates || [],
    timesWorn: (o.wornDates || []).length,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

const num = (v, field, { min, max, int = false, fallback }) => {
  if (v === undefined || v === null || v === "") return fallback;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw E.badRequest(`${field} must be ${int ? "a whole number" : "a number"} from ${min} to ${max}.`);
  return n;
};

function createWardrobeService({ repo, now = () => new Date() }) {
  const today = () => V.isoDay(now());

  async function allItems(userId, fields = "meta") {
    return repo.list("items", userId, { fields });
  }
  async function ownedSet(userId) {
    return new Set((await allItems(userId)).map((i) => sid(i._id)));
  }
  async function requireOwned(userId, ids, field = "itemIds") {
    const owned = await ownedSet(userId);
    const missing = ids.filter((i) => !owned.has(i));
    if (missing.length) throw E.badRequest(`${field} contains items that aren't in your wardrobe.`, { missing });
  }
  async function collectionMap(userId) {
    const map = new Map();
    for (const c of await repo.list("collections", userId)) for (const id of c.itemIds || []) (map.get(sid(id)) || map.set(sid(id), []).get(sid(id))).push(sid(c._id));
    return map;
  }

  /* ---------- items ---------- */

  function matchQuery(item, q) {
    const hay = [item.name, item.brand, item.category, item.subtype, item.fabric, item.pattern, item.notes, ...(item.colors || []).map((c) => c.name), ...(item.occasions || []), ...(item.seasons || [])]
      .join(" ")
      .toLowerCase();
    return q.every((t) => hay.includes(t));
  }

  const SORTS = {
    newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt) || sid(b._id).localeCompare(sid(a._id)),
    oldest: (a, b) => new Date(a.createdAt) - new Date(b.createdAt) || sid(a._id).localeCompare(sid(b._id)),
    name: (a, b) => A.displayName(a).localeCompare(A.displayName(b)) || sid(a._id).localeCompare(sid(b._id)),
    "most-worn": (a, b) => A.wearCount(b) - A.wearCount(a) || sid(a._id).localeCompare(sid(b._id)),
    "least-worn": (a, b) => A.wearCount(a) - A.wearCount(b) || sid(a._id).localeCompare(sid(b._id)),
  };

  async function listItems(userId, query = {}) {
    const compact = query.compact === "1" || query.compact === "true" || query.compact === 1 || query.compact === true;
    const docs = await allItems(userId, compact ? "meta" : "thumb");
    const cols = await collectionMap(userId);
    let rows = docs;
    const eq = (v) => (v === undefined || v === "" ? null : String(v).toLowerCase());
    const category = eq(query.category);
    if (category) rows = rows.filter((i) => i.category === category);
    const subtype = eq(query.subtype);
    if (subtype) rows = rows.filter((i) => i.subtype === subtype);
    const color = eq(query.color);
    if (color) rows = rows.filter((i) => (i.colors || []).some((c) => c.name === color || c.hex === color));
    const pattern = eq(query.pattern);
    if (pattern) rows = rows.filter((i) => i.pattern === pattern);
    const occasion = eq(query.occasion);
    if (occasion) rows = rows.filter((i) => (i.occasions || []).includes(occasion));
    const season = eq(query.season);
    if (season) rows = rows.filter((i) => (i.seasons || []).includes(season));
    const brand = eq(query.brand);
    if (brand) rows = rows.filter((i) => (i.brand || "").toLowerCase() === brand);
    if (query.favorite === "1" || query.favorite === "true") rows = rows.filter((i) => i.favorite);
    if (query.unworn === "1" || query.unworn === "true") rows = rows.filter((i) => A.wearCount(i) === 0);
    if (query.collection) rows = rows.filter((i) => (cols.get(sid(i._id)) || []).includes(String(query.collection)));
    const tokens = String(query.q || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 6);
    if (tokens.length) rows = rows.filter((i) => matchQuery(i, tokens));
    rows = [...rows].sort(SORTS[query.sort] || SORTS.newest);
    const total = rows.length;

    if (compact) return { items: rows.map(presentCompact), page: 1, pageSize: total, total };
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize, 10) || 60));
    const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
    const slice = rows.slice((page - 1) * pageSize, page * pageSize);
    return { items: slice.map((i) => presentItem(i, { collectionIds: cols.get(sid(i._id)) || [] })), page, pageSize, total };
  }

  async function getItem(userId, id) {
    const doc = await repo.get("items", userId, id, { fields: "full" });
    if (!doc) throw E.notFound("Item");
    const cols = await collectionMap(userId);
    return presentItem(doc, { image: true, collectionIds: cols.get(sid(doc._id)) || [] });
  }

  async function createItem(userId, body) {
    const clean = V.sanitizeItem(body);
    if ((await repo.count("items", userId)) >= LIMITS.items) throw E.conflict("limit_reached", `A wardrobe can hold up to ${LIMITS.items} items.`);
    if (!clean.name) clean.name = V.defaultName(clean);
    clean.wearLog = [];
    const doc = await repo.insert("items", userId, clean);
    const out = presentItem(doc, { image: false });
    const others = (await allItems(userId)).filter((i) => sid(i._id) !== sid(doc._id));
    const dismissed = new Set(await repo.getDismissed(userId));
    const dups = A.findDuplicates([...others, doc], dismissed).filter((p) => p.a.id === out.id || p.b.id === out.id);
    if (dups.length) out.possibleDuplicates = dups;
    return out;
  }

  async function updateItem(userId, id, body) {
    const existing = await repo.get("items", userId, id, { fields: "meta" });
    if (!existing) throw E.notFound("Item");
    const clean = V.sanitizeItem(body, { partial: true, category: existing.category });
    if (clean.category && clean.category !== existing.category && clean.subtype === undefined && existing.subtype && !CATEGORIES[clean.category].includes(existing.subtype)) clean.subtype = "";
    if (clean.name === "") {
      clean.name = V.defaultName({ ...existing, ...clean });
    }
    if (Object.keys(clean).length === 0) throw E.badRequest("Nothing to update.");
    const doc = await repo.update("items", userId, id, clean);
    if (!doc) throw E.notFound("Item");
    const cols = await collectionMap(userId);
    return presentItem(doc, { image: false, collectionIds: cols.get(sid(doc._id)) || [] });
  }

  async function deleteItem(userId, id) {
    const ok = await repo.remove("items", userId, id);
    if (!ok) throw E.notFound("Item");
    await repo.pullItem(userId, id);
    return { deleted: true, id: sid(id) };
  }

  async function logWear(userId, id, date) {
    const d = V.cleanWearDate(date, now());
    const touched = await repo.addWear(userId, [id], d);
    if (!touched.length) throw E.notFound("Item");
    return presentItem(await repo.get("items", userId, id, { fields: "meta" }));
  }
  async function unlogWear(userId, id, date) {
    if (!V.isIsoDate(date)) throw E.badRequest("date must be YYYY-MM-DD.");
    if (!(await repo.get("items", userId, id, { fields: "meta" }))) throw E.notFound("Item");
    await repo.removeWear(userId, [id], date);
    return presentItem(await repo.get("items", userId, id, { fields: "meta" }));
  }

  /* ---------- collections ---------- */

  async function listCollections(userId) {
    return (await repo.list("collections", userId)).map(presentCollection);
  }
  async function createCollection(userId, body) {
    const clean = V.sanitizeCollection(body);
    if ((await repo.count("collections", userId)) >= LIMITS.collections) throw E.conflict("limit_reached", `You can keep up to ${LIMITS.collections} collections.`);
    await requireOwned(userId, clean.itemIds);
    return presentCollection(await repo.insert("collections", userId, clean));
  }
  async function updateCollection(userId, id, body) {
    const clean = V.sanitizeCollection(body, { partial: true });
    if (clean.itemIds) await requireOwned(userId, clean.itemIds);
    if (!Object.keys(clean).length) throw E.badRequest("Nothing to update.");
    const doc = await repo.update("collections", userId, id, clean);
    if (!doc) throw E.notFound("Collection");
    return presentCollection(doc);
  }
  async function deleteCollection(userId, id) {
    if (!(await repo.remove("collections", userId, id))) throw E.notFound("Collection");
    return { deleted: true, id: sid(id) };
  }

  /* ---------- outfits ---------- */

  async function listOutfits(userId) {
    const owned = await ownedSet(userId);
    return (await repo.list("outfits", userId)).map((o) => presentOutfit(o, owned)).reverse();
  }
  async function createOutfit(userId, body) {
    const clean = V.sanitizeOutfit(body);
    if ((await repo.count("outfits", userId)) >= LIMITS.outfits) throw E.conflict("limit_reached", `You can keep up to ${LIMITS.outfits} saved outfits.`);
    await requireOwned(userId, clean.itemIds);
    clean.wornDates = [];
    return presentOutfit(await repo.insert("outfits", userId, clean), await ownedSet(userId));
  }
  async function updateOutfit(userId, id, body) {
    const clean = V.sanitizeOutfit(body, { partial: true });
    if (clean.itemIds) await requireOwned(userId, clean.itemIds);
    if (!Object.keys(clean).length) throw E.badRequest("Nothing to update.");
    const doc = await repo.update("outfits", userId, id, clean);
    if (!doc) throw E.notFound("Outfit");
    return presentOutfit(doc, await ownedSet(userId));
  }
  async function deleteOutfit(userId, id) {
    if (!(await repo.remove("outfits", userId, id))) throw E.notFound("Outfit");
    return { deleted: true, id: sid(id) };
  }
  /** Log an outfit as worn: records the date on the outfit and on every item still owned. */
  async function wearOutfit(userId, id, date) {
    const d = V.cleanWearDate(date, now());
    const outfit = await repo.get("outfits", userId, id);
    if (!outfit) throw E.notFound("Outfit");
    const logged = await repo.addWear(userId, (outfit.itemIds || []).map(sid), d);
    const updated = await repo.addOutfitWorn(userId, id, d);
    return { outfit: presentOutfit(updated, await ownedSet(userId)), itemsLogged: logged, date: d };
  }
  async function unwearOutfit(userId, id, date) {
    if (!V.isIsoDate(date)) throw E.badRequest("date must be YYYY-MM-DD.");
    const outfit = await repo.get("outfits", userId, id);
    if (!outfit) throw E.notFound("Outfit");
    await repo.removeWear(userId, (outfit.itemIds || []).map(sid), date);
    const updated = await repo.removeOutfitWorn(userId, id, date);
    return { outfit: presentOutfit(updated, await ownedSet(userId)), date };
  }
  async function outfitHistory(userId, { limit = 60 } = {}) {
    const rows = [];
    for (const o of await repo.list("outfits", userId)) for (const d of o.wornDates || []) rows.push({ date: d, outfitId: sid(o._id), name: o.name, itemIds: (o.itemIds || []).map(sid) });
    rows.sort((a, b) => b.date.localeCompare(a.date) || a.outfitId.localeCompare(b.outfitId));
    return { items: rows.slice(0, Math.max(1, Math.min(500, limit))), total: rows.length };
  }

  /* ---------- weekly planner ---------- */

  function weekOf(week) {
    if (week === undefined || week === null || week === "") return mondayOf(today());
    if (!V.isIsoDate(week)) throw E.badRequest("week must be a YYYY-MM-DD date.");
    return mondayOf(week);
  }
  async function getPlanner(userId, week) {
    const monday = weekOf(week);
    const plan = await repo.getPlan(userId, monday);
    const owned = await ownedSet(userId);
    const outfits = new Map((await repo.list("outfits", userId)).map((o) => [sid(o._id), o]));
    const dates = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const days = {};
    for (const d of dates) {
      const e = plan && plan.days ? plan.days[d] : null;
      if (!e) {
        days[d] = null;
        continue;
      }
      days[d] = {
        outfitId: e.outfitId && outfits.has(e.outfitId) ? e.outfitId : null,
        itemIds: (e.itemIds || []).filter((i) => owned.has(i)),
        note: e.note || "",
      };
    }
    return { week: monday, dates, days };
  }
  async function putPlanner(userId, body) {
    if (!body || typeof body !== "object") throw E.badRequest("A JSON object is required.");
    const monday = weekOf(body.week);
    const input = body.days && typeof body.days === "object" && !Array.isArray(body.days) ? body.days : {};
    const dates = new Set(Array.from({ length: 7 }, (_, i) => addDays(monday, i)));
    const owned = await ownedSet(userId);
    const outfits = new Set((await repo.list("outfits", userId)).map((o) => sid(o._id)));
    const days = {};
    for (const [d, e] of Object.entries(input)) {
      if (!dates.has(d)) throw E.badRequest(`${V.text(d, 12)} is not inside the week starting ${monday}.`);
      if (e === null) continue;
      if (typeof e !== "object") throw E.badRequest("Each planned day must be an object or null.");
      const entry = { outfitId: null, itemIds: [], note: V.text(e.note, 200) };
      if (e.outfitId) {
        if (!outfits.has(String(e.outfitId))) throw E.badRequest("outfitId isn't one of your saved outfits.");
        entry.outfitId = String(e.outfitId);
      }
      if (e.itemIds !== undefined) {
        entry.itemIds = V.idList(e.itemIds, LIMITS.outfitItems, "itemIds");
        const missing = entry.itemIds.filter((i) => !owned.has(i));
        if (missing.length) throw E.badRequest("itemIds contains items that aren't in your wardrobe.", { missing });
      }
      if (!entry.outfitId && !entry.itemIds.length && !entry.note) continue;
      days[d] = entry;
    }
    await repo.putPlan(userId, monday, days);
    return getPlanner(userId, monday);
  }

  /* ---------- insights ---------- */

  async function insightItems(userId) {
    return allItems(userId, "meta");
  }

  async function summary(userId) {
    const items = await insightItems(userId);
    const byCategory = {};
    for (const i of items) byCategory[i.category] = (byCategory[i.category] || 0) + 1;
    const cost = A.costSummary(items);
    return {
      totalItems: items.length,
      byCategory,
      favorites: items.filter((i) => i.favorite).length,
      withPhoto: items.filter((i) => i.hasImage).length,
      cost: { itemsWithCost: cost.itemsWithCost, itemsWithoutCost: cost.itemsWithoutCost, totalSpendInr: cost.totalSpendInr, rows: cost.rows.slice(0, 50) },
      sustainability: A.sustainability(items, now()),
      limits: { items: LIMITS.items },
    };
  }
  async function duplicates(userId) {
    const items = await insightItems(userId);
    return { pairs: A.findDuplicates(items, new Set(await repo.getDismissed(userId))), threshold: 5, basis: "Same category, same pattern, and primary colours within a CIEDE2000 difference of 5." };
  }
  async function dismissDuplicate(userId, body) {
    const a = body && body.a;
    const b = body && body.b;
    if (typeof a !== "string" || typeof b !== "string" || a === b) throw E.badRequest("Send the two item ids as a and b.");
    const owned = await ownedSet(userId);
    if (!owned.has(a) || !owned.has(b)) throw E.notFound("Item");
    const key = A.pairKey(a, b);
    await repo.addDismissed(userId, key);
    return { dismissed: key };
  }
  async function combinations(userId) {
    return A.combinations(await insightItems(userId));
  }
  async function essentials(userId) {
    return A.missingEssentials(await insightItems(userId));
  }
  async function compatibility(userId, body) {
    if (!body || typeof body !== "object") throw E.badRequest("A JSON object is required.");
    const items = await insightItems(userId);
    let subject;
    if (body.itemId) {
      subject = items.find((i) => sid(i._id) === String(body.itemId));
      if (!subject) throw E.notFound("Item");
    } else {
      const clean = V.sanitizeItem({ category: body.category, subtype: body.subtype, colors: body.colors, pattern: body.pattern, occasions: body.occasions, seasons: body.seasons });
      subject = { ...clean, name: "New garment" };
    }
    const res = A.compatibility(items, subject);
    return { subject: subject._id ? { id: sid(subject._id), name: A.displayName(subject), owned: true } : { name: "New garment", owned: false, category: subject.category, colors: subject.colors }, ...res };
  }
  async function capsule(userId, body = {}) {
    const items = await insightItems(userId);
    const occasion = body.occasion ? V.oneOf(String(body.occasion).toLowerCase(), OCCASIONS, "occasion") : undefined;
    const season = body.season ? V.oneOf(String(body.season).toLowerCase(), SEASONS, "season") : undefined;
    return A.capsule(items, { maxItems: num(body.maxItems, "maxItems", { min: 2, max: 40, int: true, fallback: 12 }), occasion, season });
  }
  async function packing(userId, body = {}) {
    const items = await insightItems(userId);
    return A.packingPlan(items, {
      days: num(body.days, "days", { min: 1, max: 30, int: true, fallback: 3 }),
      maxItems: num(body.maxItems, "maxItems", { min: 1, max: 40, int: true, fallback: 10 }),
      laundry: body.laundry === true,
      occasions: V.listOf(body.occasions, OCCASIONS, "occasions"),
      tempC: num(body.tempC, "tempC", { min: -40, max: 60, fallback: undefined }),
      rain: body.rain === true,
    });
  }
  async function weather(userId, body = {}) {
    const items = await insightItems(userId);
    const conditions = V.listOf(body.conditions, A.CONDITIONS, "conditions");
    return A.weatherTips(items, { tempC: num(body.tempC, "tempC", { min: -40, max: 60, fallback: undefined }), conditions });
  }

  /* ---------- export / delete ---------- */

  async function exportAll(userId) {
    const items = await repo.list("items", userId, { fields: "full" });
    const cols = await collectionMap(userId);
    return {
      format: "styllo-wardrobe-v1",
      exportedAt: now().toISOString(),
      items: items.map((i) => ({ ...presentItem(i, { image: true, collectionIds: cols.get(sid(i._id)) || [] }), thumb: dataUrl(i.thumb) })),
      collections: (await repo.list("collections", userId)).map(presentCollection),
      outfits: (await repo.list("outfits", userId)).map((o) => presentOutfit(o)),
      plans: await repo.listPlans(userId),
      dismissedDuplicates: await repo.getDismissed(userId),
    };
  }
  async function deleteAll(userId) {
    return { deleted: await repo.purgeUser(userId) };
  }

  function options() {
    return { categories: CATEGORIES, patterns: PATTERNS, occasions: OCCASIONS, seasons: SEASONS, limits: LIMITS, essentialsRules: A.ESSENTIALS.map((e) => ({ id: e.id, label: e.label })), roles: Object.fromEntries(Object.entries(CATEGORIES).map(([c, subs]) => [c, subs.map((s) => ({ subtype: s, role: roleOf({ category: c, subtype: s }) }))])) };
  }

  return {
    options,
    listItems, getItem, createItem, updateItem, deleteItem, logWear, unlogWear,
    listCollections, createCollection, updateCollection, deleteCollection,
    listOutfits, createOutfit, updateOutfit, deleteOutfit, wearOutfit, unwearOutfit, outfitHistory,
    getPlanner, putPlanner,
    summary, duplicates, dismissDuplicate, combinations, essentials, compatibility, capsule, packing, weather,
    exportAll, deleteAll,
  };
}

module.exports = { createWardrobeService, presentItem, presentCompact, mondayOf, addDays };
