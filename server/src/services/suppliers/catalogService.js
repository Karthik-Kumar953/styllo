const { E } = require("../commerce/errors");
const { isId, tokenize } = require("../commerce/util");
const { MATERIAL_KINDS, MATERIAL_UNITS, GARMENT_UNIT } = require("./constants");
const V = require("./validators");

/**
 * Two deliberately separate catalogs:
 *   garments  - finished garments a manufacturer / tailoring unit makes  (collection "garments")
 *   materials - fabrics, trims and raw materials                         (collection "materials")
 * A supplier can only use the catalog that matches its account type.
 */
const COLL = { garment: "garments", material: "materials" };

function assertKind(profile, kind) {
  if (profile.kind !== kind) {
    throw E.forbidden(`This is a ${profile.kind} supplier account; the ${kind} catalog is not available to it.`);
  }
}

function parseGarment(b, { partial = false } = {}) {
  const out = {};
  const set = (k, v) => v !== undefined && (out[k] = v);
  set("name", V.str(b.name, { name: "name", min: 2, max: 140, required: !partial }));
  set("category", V.str(b.category, { name: "category", max: 60, lower: true, required: !partial }));
  set("fabric", V.str(b.fabric, { name: "fabric", max: 100 }));
  set("description", V.str(b.description, { name: "description", max: 800 }));
  set("sizes", V.strArray(b.sizes, { name: "sizes", maxItems: 20, maxLen: 12, lower: false }));
  set("colors", V.strArray(b.colors, { name: "colors", maxItems: 20, maxLen: 30 }));
  set("moq", V.int(b.moq, { name: "moq", min: 1, max: V.MAX_QTY, required: !partial }));
  set("leadTimeDays", V.int(b.leadTimeDays, { name: "leadTimeDays", min: 0, max: 365, required: !partial }));
  set("unitPricePaise", V.rupeesToPaise(b.unitPrice, { name: "unitPrice", required: false }));
  if (b.status !== undefined) set("status", V.oneOf(b.status, ["draft", "published"], { name: "status" }));
  out.unit = GARMENT_UNIT;
  return out;
}

function parseMaterial(b, { partial = false } = {}) {
  const out = {};
  const set = (k, v) => v !== undefined && (out[k] = v);
  set("name", V.str(b.name, { name: "name", min: 2, max: 140, required: !partial }));
  set("materialKind", V.oneOf(b.materialKind, MATERIAL_KINDS, { name: "materialKind", required: !partial }));
  set("composition", V.str(b.composition, { name: "composition", max: 140 }));
  set("widthCm", V.num(b.widthCm, { name: "widthCm", min: 1, max: 1000 }));
  set("gsm", V.num(b.gsm, { name: "gsm", min: 1, max: 2000 }));
  set("colors", V.strArray(b.colors, { name: "colors", maxItems: 30, maxLen: 30 }));
  set("description", V.str(b.description, { name: "description", max: 800 }));
  set("unit", V.oneOf(b.unit, MATERIAL_UNITS, { name: "unit", required: !partial }));
  set("moq", V.int(b.moq, { name: "moq (in the selling unit)", min: 1, max: V.MAX_QTY, required: !partial }));
  set("leadTimeDays", V.int(b.leadTimeDays, { name: "leadTimeDays", min: 0, max: 365, required: !partial }));
  set("unitPricePaise", V.rupeesToPaise(b.unitPrice, { name: "unitPrice (per unit)", required: false }));
  if (b.status !== undefined) set("status", V.oneOf(b.status, ["draft", "published"], { name: "status" }));
  return out;
}

const parsers = { garment: parseGarment, material: parseMaterial };

async function create(sx, profile, kind, input) {
  assertKind(profile, kind);
  const fields = parsers[kind](V.body(input), {});
  return sx.repo.insert(COLL[kind], { colors: [], status: "published", ...fields, supplierId: profile._id, demo: Boolean(profile.demo) });
}

async function loadOwn(sx, profile, kind, id) {
  assertKind(profile, kind);
  const row = isId(id) ? await sx.repo.get(COLL[kind], id) : null;
  if (!row || row.supplierId !== profile._id) throw E.notFound("Catalog item");
  return row;
}

async function update(sx, profile, kind, id, input) {
  const row = await loadOwn(sx, profile, kind, id);
  const patch = parsers[kind](V.body(input), { partial: true });
  return sx.repo.update(COLL[kind], row._id, patch);
}

async function remove(sx, profile, kind, id) {
  const row = await loadOwn(sx, profile, kind, id);
  await sx.repo.remove(COLL[kind], row._id);
  return { deleted: true };
}

async function listOwn(sx, profile, kind, { skip = 0, limit = 50 } = {}) {
  assertKind(profile, kind);
  return sx.repo.find(COLL[kind], { supplierId: profile._id }, { sort: { name: 1 }, skip, limit });
}

/** Merchant browse: published items of one supplier, or across suppliers with a text query. */
async function browse(sx, kind, { supplierId, q, skip = 0, limit = 20 } = {}) {
  const filter = { status: "published" };
  if (supplierId) {
    if (!isId(supplierId)) throw E.notFound("Supplier");
    filter.supplierId = supplierId;
  }
  const { items } = await sx.repo.find(COLL[kind], filter, { sort: { name: 1 }, limit: 5000 });
  const tokens = tokenize(q);
  const rows = tokens.length ? items.filter((i) => tokens.every((t) => [i.name, i.category, i.fabric, i.composition, i.materialKind, ...(i.colors || [])].join(" ").toLowerCase().includes(t))) : items;
  const suppliers = new Map();
  for (const id of new Set(rows.slice(skip, skip + limit).map((r) => r.supplierId))) {
    const p = await sx.repo.get("profiles", id);
    if (p) suppliers.set(id, p);
  }
  const page = rows
    .slice(skip, skip + limit)
    .filter((r) => suppliers.get(r.supplierId) && suppliers.get(r.supplierId).active !== false && suppliers.get(r.supplierId).listed !== false)
    .map((r) => ({ ...r, supplierName: suppliers.get(r.supplierId).name }));
  return { items: page, total: rows.length };
}

module.exports = { create, update, remove, listOwn, browse, COLL };
