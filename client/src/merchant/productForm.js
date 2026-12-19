/** Pure helpers for the product / draft editor. */

export const parseList = (s) =>
  String(s ?? "")
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

export const joinList = (arr) => (Array.isArray(arr) ? arr.join(", ") : String(arr ?? ""));

export function emptyVariant() {
  return { _key: Math.random().toString(36).slice(2), sku: "", size: "", color: "", price: "", stock: "" };
}

export function emptyForm() {
  return {
    name: "", brand: "", category: "", colors: "", pattern: "", fabric: "", description: "",
    tags: "", images: "", status: "draft", variants: [emptyVariant()],
  };
}

export function toForm(p = {}) {
  const variants = Array.isArray(p.variants) && p.variants.length
    ? p.variants.map((v) => ({
        ...emptyVariant(),
        _id: v._id ?? v.id,
        sku: v.sku ?? "",
        size: v.size ?? "",
        color: v.color ?? "",
        price: v.price === undefined || v.price === null ? "" : String(v.price),
        stock: v.stock === undefined || v.stock === null ? "" : String(v.stock),
      }))
    : [emptyVariant()];
  return {
    name: p.name ?? "",
    brand: p.brand ?? "",
    category: p.category ?? "",
    colors: joinList(p.colors),
    pattern: p.pattern ?? "",
    fabric: p.fabric ?? "",
    description: p.description ?? "",
    tags: joinList(p.tags),
    images: Array.isArray(p.images) ? p.images.join("\n") : "",
    status: p.status === "published" ? "published" : "draft",
    variants,
  };
}

const isBlankVariant = (v) => !v.sku.trim() && !v.size.trim() && !v.color.trim() && !String(v.price).trim() && !String(v.stock).trim();
const PRICE_RE = /^\d+(\.\d{1,2})?$/;
const STOCK_RE = /^\d+$/;

/**
 * @param {object} form
 * @param {{ publish?: boolean, requireAll?: boolean }} opts
 * `requireAll` (digitised drafts) additionally demands brand, fabric, size and stock.
 * @returns {{ [field]: string, variants?: { [index]: { [field]: string } } }}
 */
export function validateProduct(form, { publish = false, requireAll = false } = {}) {
  const errors = {};
  if (!form.name.trim()) errors.name = "Enter a product name.";
  if (!form.category.trim()) errors.category = "Enter a category, such as shirt or dress.";
  if (requireAll && !form.brand.trim()) errors.brand = "Confirm the brand.";
  if (requireAll && !form.fabric.trim()) errors.fabric = "Confirm the fabric.";

  const rows = form.variants.map((v, i) => [v, i]).filter(([v]) => !isBlankVariant(v));
  const vErr = {};
  const seen = new Map();
  for (const [v, i] of rows) {
    const e = {};
    const sku = v.sku.trim();
    if (!sku) e.sku = "SKU required.";
    else if (seen.has(sku.toLowerCase())) e.sku = "Duplicate SKU.";
    else seen.set(sku.toLowerCase(), i);
    if (!String(v.price).trim()) e.price = "Price required.";
    else if (!PRICE_RE.test(String(v.price).trim())) e.price = "Use a number like 1299.";
    if ((publish || requireAll) && !v.size.trim()) e.size = "Size required.";
    if (v.stock !== "" && v.stock !== undefined && !STOCK_RE.test(String(v.stock).trim())) e.stock = "Whole number.";
    if (requireAll && String(v.stock).trim() === "") e.stock = "Stock required.";
    if (Object.keys(e).length) vErr[i] = e;
  }
  if (Object.keys(vErr).length) errors.variants = vErr;
  if ((publish || requireAll) && rows.length === 0) errors.variantsEmpty = "Add at least one variant (SKU, size, price).";
  return errors;
}

export const hasErrors = (errors) => Object.keys(errors).length > 0;

/** Build the API body. Stock is not part of the product; see variantStocks(). */
export function toPayload(form, status) {
  return {
    name: form.name.trim(),
    brand: form.brand.trim(),
    category: form.category.trim(),
    colors: parseList(form.colors),
    pattern: form.pattern.trim(),
    fabric: form.fabric.trim(),
    description: form.description.trim(),
    tags: parseList(form.tags),
    images: parseList(form.images.replace(/\n/g, ",")),
    status: status ?? form.status,
    variants: form.variants
      .filter((v) => !isBlankVariant(v))
      .map((v) => ({
        ...(v._id ? { _id: v._id } : {}),
        sku: v.sku.trim(),
        size: v.size.trim(),
        color: v.color.trim(),
        price: Number(String(v.price).trim()),
      })),
  };
}

/** After saving: [{ sku, qty }] for variants with positive entered stock. */
export function variantStocks(form) {
  return form.variants
    .filter((v) => !isBlankVariant(v) && STOCK_RE.test(String(v.stock).trim()) && Number(v.stock) > 0)
    .map((v) => ({ sku: v.sku.trim(), qty: Number(v.stock) }));
}
