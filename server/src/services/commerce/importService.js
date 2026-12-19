const { E } = require("./errors");
const { parseCsv, toCsv } = require("./csv");
const { str, strArray } = require("./validate");
const { postMovement } = require("./inventoryService");
const { normalizeProductBody } = require("./productService");
const crypto_randomHex = () => require("crypto").randomBytes(4).toString("hex");

const REQUIRED = ["product_name", "sku", "price_inr"];
const SKU_RE = /^[A-Z0-9][A-Z0-9._-]*$/;
const MAX_ROWS = 2000;
const EXPORT_COLUMNS = ["product_name", "brand", "category", "colors", "pattern", "fabric", "description", "tags", "status", "sku", "size", "color", "price_inr", "image_url", "stock_on_hand"];

const splitList = (v) => (v ? v.split(/[|;]/).map((s) => s.trim()).filter(Boolean) : undefined);
const rupeesToPaise = (v) => {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(String(v).trim());
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] || "").padEnd(2, "0") || 0);
  return paise > 0 ? paise : null;
};

function parseRow(cells, cols, storesByName) {
  const get = (k) => (cols[k] === undefined ? "" : (cells[cols[k]] || "").trim());
  const errors = [];
  const guard = (fn) => {
    try {
      return fn();
    } catch (e) {
      errors.push(e.message);
      return undefined;
    }
  };
  const productFields = guard(() =>
    normalizeProductBody(
      {
        name: get("product_name"),
        brand: get("brand") || undefined,
        category: get("category") || undefined,
        colors: splitList(get("colors")),
        pattern: get("pattern") || undefined,
        fabric: get("fabric") || undefined,
        description: get("description") || undefined,
        tags: splitList(get("tags")),
        images: get("image_url") ? [get("image_url")] : undefined,
        status: get("status") ? get("status").toLowerCase() : undefined,
      },
      { creating: true },
    ),
  );
  const sku = guard(() => str(get("sku"), { name: "sku", max: 40, required: true, upper: true, pattern: SKU_RE }));
  const price = rupeesToPaise(get("price_inr"));
  if (price === null) errors.push("price_inr must be a positive amount in rupees, e.g. 1299 or 1299.50.");
  const size = guard(() => str(get("size"), { name: "size", max: 20 }));
  const color = guard(() => str(get("color"), { name: "color", max: 30, lower: true }));
  let quantity;
  let store;
  if (get("quantity") !== "") {
    if (!/^\d{1,7}$/.test(get("quantity"))) errors.push("quantity must be a whole number of 0 or more.");
    else quantity = Number(get("quantity"));
    if (quantity > 0) {
      store = storesByName.get(get("store").toLowerCase());
      if (!store) errors.push(get("store") ? `Unknown store "${get("store")}".` : "store is required when quantity is given.");
    }
  }
  return { errors, productFields, variant: { sku, size: size || "", color: color || "", price }, quantity, store };
}

/**
 * Import products and variants from CSV text. Rows are validated one by one;
 * bad rows are reported and skipped, good rows are saved. Existing SKUs are
 * skipped, so importing the same file twice never duplicates anything.
 */
async function importCsv(ctx, merchantId, actorId, text) {
  if (typeof text !== "string" || !text.trim()) throw E.badRequest("Send the CSV as text/csv or as JSON { \"csv\": \"...\" }.");
  let rows;
  try {
    rows = parseCsv(text, { maxRows: MAX_ROWS + 1 });
  } catch (e) {
    throw E.unprocessable("invalid_csv", e.message === "too_many_rows" ? `At most ${MAX_ROWS} rows per import.` : "The CSV has an unterminated quoted field.");
  }
  if (rows.length < 2) throw E.unprocessable("invalid_csv", "The CSV needs a header row and at least one data row.");
  if (rows.length - 1 > MAX_ROWS) throw E.unprocessable("invalid_csv", `At most ${MAX_ROWS} rows per import.`);
  const cols = {};
  rows[0].forEach((h, i) => {
    const key = h.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (key && cols[key] === undefined) cols[key] = i;
  });
  const missing = REQUIRED.filter((c) => cols[c] === undefined);
  if (missing.length) throw E.unprocessable("invalid_csv", `Missing required column(s): ${missing.join(", ")}.`, { missing });

  const stores = await ctx.repo.listStores({ merchantId });
  const storesByName = new Map(stores.map((s) => [s.name.toLowerCase(), s]));
  const importId = crypto_randomHex();
  const result = { totalRows: rows.length - 1, imported: 0, productsCreated: 0, variantsAddedToExisting: 0, stockPosted: 0, skipped: [], errors: [] };
  const seenSkus = new Set();
  const productCache = new Map();

  for (let i = 1; i < rows.length; i++) {
    const rowNo = i + 1;
    const parsed = parseRow(rows[i], cols, storesByName);
    const sku = parsed.variant.sku;
    if (sku && seenSkus.has(sku)) parsed.errors.push(`SKU ${sku} appears more than once in this file.`);
    if (parsed.errors.length) {
      result.errors.push({ row: rowNo, sku: sku || null, errors: parsed.errors });
      continue;
    }
    seenSkus.add(sku);
    if (await ctx.repo.getVariantBySku(merchantId, sku)) {
      result.skipped.push({ row: rowNo, sku, reason: "SKU already exists" });
      continue;
    }

    const key = `${parsed.productFields.name.toLowerCase()}|${(parsed.productFields.brand || "").toLowerCase()}`;
    let product = productCache.get(key);
    let createdProduct = false;
    if (!product) {
      const found = await ctx.repo.findProducts({ merchantId, name: parsed.productFields.name, brand: parsed.productFields.brand || "" }, { limit: 1 });
      product = found.items[0];
      if (!product) {
        product = await ctx.repo.createProduct({ ...parsed.productFields, status: parsed.productFields.status || "draft", merchantId, source: "csv", demo: false });
        createdProduct = true;
        result.productsCreated += 1;
      }
      productCache.set(key, product);
    }
    let variant;
    try {
      variant = await ctx.repo.createVariant({ ...parsed.variant, merchantId, productId: product._id });
    } catch (err) {
      if (err.code === "duplicate") {
        result.skipped.push({ row: rowNo, sku, reason: "SKU already exists" });
        continue;
      }
      throw err;
    }
    result.imported += 1;
    if (!createdProduct) result.variantsAddedToExisting += 1;

    if (parsed.quantity > 0) {
      try {
        const r = await postMovement(ctx, {
          merchantId,
          variantId: variant._id,
          storeId: parsed.store._id,
          delta: parsed.quantity,
          reason: "stock_in",
          note: "CSV import",
          actorId,
          idempotencyKey: `csv-import:${importId}:${sku}`,
        });
        if (!r.duplicate) result.stockPosted += 1;
      } catch (err) {
        result.errors.push({ row: rowNo, sku, errors: [`Variant saved but stock was not recorded: ${err.message}`] });
      }
    }
  }
  return result;
}

async function exportCsv(ctx, merchantId) {
  const { items: products } = await ctx.repo.findProducts({ merchantId }, { limit: 20000 });
  const variants = await ctx.repo.listVariants({ merchantId });
  const inv = await ctx.repo.listInventory({ merchantId });
  const onHand = new Map();
  for (const r of inv) onHand.set(r.variantId, (onHand.get(r.variantId) || 0) + r.onHand);
  const byProduct = new Map();
  for (const v of variants) (byProduct.get(v.productId) || byProduct.set(v.productId, []).get(v.productId)).push(v);
  const lines = [];
  for (const p of [...products].sort((a, b) => a.name.localeCompare(b.name))) {
    for (const v of byProduct.get(p._id) || []) {
      lines.push({
        product_name: p.name,
        brand: p.brand,
        category: p.category,
        colors: (p.colors || []).join("|"),
        pattern: p.pattern,
        fabric: p.fabric,
        description: p.description,
        tags: (p.tags || []).join("|"),
        status: p.status,
        sku: v.sku,
        size: v.size,
        color: v.color,
        price_inr: (v.price / 100).toFixed(2),
        image_url: ((p.images || []).find((i) => !i.startsWith("data:"))) || "",
        stock_on_hand: onHand.get(v._id) || 0,
      });
    }
  }
  return toCsv(EXPORT_COLUMNS, lines, ["price_inr", "stock_on_hand"]);
}

module.exports = { importCsv, exportCsv, EXPORT_COLUMNS };
