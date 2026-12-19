const { E, ApiError } = require("../commerce/errors");
const { str, int, oneOf, isPlainObject } = require("../commerce/validate");
const { newId, isId } = require("../commerce/util");
const { getStore } = require("./store");
const { getPlan } = require("./plans");
const { DEFAULT_THEME, parseTheme } = require("./theme");

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const RESERVED_SLUGS = new Set(["admin", "api", "plans", "www", "store", "stores", "static", "assets", "sandbox", "help", "support", "login", "styllo", "merchant", "shop"]);
const SECTION_TYPES = ["hero", "banner", "text", "featured", "categories"];
const CTA_TARGETS_RE = /^(products|cart|category:[a-z0-9-]{1,40})$/;
const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const LOGO_DATA_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO_CHARS = 200_000; // data URL length; ~150 KB image
const SEO_PAGES = ["home", "products", "cart"];

const planError = (feature, plan) =>
  new ApiError(403, "plan_feature_required", `Your ${plan.name} plan does not include ${feature}. Upgrade (sandbox) to use it.`, { feature, plan: plan.id });

function parseSlug(v) {
  const slug = str(v, { name: "slug", required: true, lower: true, max: 40 });
  if (!SLUG_RE.test(slug)) throw E.badRequest("slug must be 3-40 characters: lowercase letters, numbers and hyphens, not starting or ending with a hyphen.");
  if (RESERVED_SLUGS.has(slug)) throw E.conflict("slug_reserved", "That store address is reserved. Pick another.");
  return slug;
}

function parseLogo(v) {
  if (v === null || v === "") return "";
  const s = str(v, { name: "logo", max: MAX_LOGO_CHARS });
  if (s.startsWith("data:")) {
    if (!LOGO_DATA_RE.test(s)) throw E.badRequest("logo must be a PNG, JPEG or WebP image (SVG is not accepted).");
    return s;
  }
  if (!/^https:\/\/[^\s]{3,2000}$/.test(s)) throw E.badRequest("logo must be an https:// URL or a small embedded image.");
  return s;
}

function parseImageUrl(v, name) {
  if (v === null || v === "" || v === undefined) return "";
  const s = str(v, { name, max: 2048 });
  if (!/^(https:\/\/|\/)[^\s]+$/.test(s) || s.startsWith("//")) throw E.badRequest(`${name} must be an https:// URL or a site path starting with /.`);
  return s;
}

function parseCategories(v, plan) {
  if (!Array.isArray(v)) throw E.badRequest("categories must be an array.");
  if (v.length > plan.features.maxCategories) throw planError(`more than ${plan.features.maxCategories} categories`, plan);
  const seen = new Set();
  return v.map((c, i) => {
    if (!isPlainObject(c)) throw E.badRequest(`categories[${i}] must be an object.`);
    const label = str(c.label, { name: `categories[${i}].label`, required: true, max: 60 });
    const key = str(c.key === undefined ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : c.key, { name: `categories[${i}].key`, required: true, lower: true, max: 40, pattern: /^[a-z0-9-]+$/ });
    if (seen.has(key)) throw E.badRequest(`categories has the key "${key}" twice.`);
    seen.add(key);
    return { key, label, description: str(c.description, { name: `categories[${i}].description`, max: 300 }) || "" };
  });
}

function parseSections(v, plan, categories) {
  if (!Array.isArray(v)) throw E.badRequest("sections must be an array.");
  if (v.length > plan.features.maxSections) throw planError(`more than ${plan.features.maxSections} homepage sections`, plan);
  const keys = new Set((categories || []).map((c) => c.key));
  return v.map((s, i) => {
    if (!isPlainObject(s)) throw E.badRequest(`sections[${i}] must be an object.`);
    const label = `sections[${i}]`;
    const type = oneOf(s.type, SECTION_TYPES, { name: `${label}.type`, required: true });
    const out = { id: typeof s.id === "string" && /^[a-z0-9]{6,24}$/.test(s.id) ? s.id : newId().slice(0, 12), type };
    out.title = str(s.title, { name: `${label}.title`, max: 100 }) || "";
    out.text = str(s.text, { name: `${label}.text`, max: 600 }) || "";
    out.imageUrl = parseImageUrl(s.imageUrl, `${label}.imageUrl`);
    out.ctaLabel = str(s.ctaLabel, { name: `${label}.ctaLabel`, max: 40 }) || "";
    out.ctaTarget = str(s.ctaTarget, { name: `${label}.ctaTarget`, max: 60 }) || "products";
    if (!CTA_TARGETS_RE.test(out.ctaTarget)) throw E.badRequest(`${label}.ctaTarget must be products, cart or category:<key>.`);
    if (type === "featured") {
      const ids = Array.isArray(s.productIds) ? s.productIds : [];
      if (ids.length > 12) throw E.badRequest(`${label}.productIds can have at most 12 entries.`);
      if (ids.some((id) => !isId(id))) throw E.badRequest(`${label}.productIds has an invalid id.`);
      out.productIds = [...new Set(ids)];
      out.category = str(s.category, { name: `${label}.category`, max: 40, lower: true }) || "";
      if (out.category && keys.size && !keys.has(out.category)) throw E.badRequest(`${label}.category is not one of your categories.`);
    }
    if ((type === "hero" || type === "text" || type === "banner") && !out.title && !out.text) throw E.badRequest(`${label} needs a title or text.`);
    return out;
  });
}

function parseSeo(v, plan) {
  if (!isPlainObject(v)) throw E.badRequest("seo must be an object.");
  const out = {};
  for (const page of Object.keys(v)) {
    if (!SEO_PAGES.includes(page)) throw E.badRequest(`seo.${page} is not a page. Use: ${SEO_PAGES.join(", ")}.`);
    if (page !== "home" && !plan.features.seoPerPage) throw planError("custom SEO for pages other than the home page", plan);
    const p = v[page];
    if (!isPlainObject(p)) throw E.badRequest(`seo.${page} must be an object.`);
    out[page] = { title: str(p.title, { name: `seo.${page}.title`, max: 70 }) || "", description: str(p.description, { name: `seo.${page}.description`, max: 200 }) || "" };
  }
  return out;
}

function parseTax(v) {
  if (!isPlainObject(v)) throw E.badRequest("tax must be an object.");
  const out = {};
  if (v.gstin !== undefined) {
    out.gstin = str(v.gstin, { name: "tax.gstin", max: 15, upper: true }) || "";
    if (out.gstin && !GSTIN_RE.test(out.gstin)) throw E.badRequest("tax.gstin is not a valid GSTIN format.");
  }
  if (v.ratePercent !== undefined) out.ratePercent = int(v.ratePercent, { name: "tax.ratePercent", min: 0, max: 28, required: true });
  if (v.state !== undefined) out.state = str(v.state, { name: "tax.state", max: 60 }) || "";
  return out;
}

function parseBusiness(v) {
  if (!isPlainObject(v)) throw E.badRequest("business must be an object.");
  const out = {};
  for (const [k, max] of [["legalName", 120], ["line1", 200], ["city", 80], ["state", 60], ["pincode", 12], ["phone", 30], ["email", 254]]) {
    if (v[k] !== undefined) out[k] = str(v[k], { name: `business.${k}`, max }) || "";
  }
  return out;
}

function parseShipping(v) {
  if (!isPlainObject(v)) throw E.badRequest("shipping must be an object.");
  const out = {};
  if (v.flatPaise !== undefined) out.flatPaise = int(v.flatPaise, { name: "shipping.flatPaise", min: 0, max: 1_000_000, required: true });
  if (v.freeAbovePaise !== undefined) out.freeAbovePaise = int(v.freeAbovePaise, { name: "shipping.freeAbovePaise", min: 0, max: 100_000_000, required: true });
  return out;
}

const bool = (v, name) => {
  if (typeof v !== "boolean") throw E.badRequest(`${name} must be true or false.`);
  return v;
};

/** Validate the editable fields of a storefront config body against the current plan. */
function parseConfigPatch(body, { plan, current }) {
  const patch = {};
  if (body.name !== undefined) patch.name = str(body.name, { name: "name", required: true, min: 2, max: 80 });
  if (body.tagline !== undefined) patch.tagline = str(body.tagline, { name: "tagline", max: 140 }) || "";
  if (body.logo !== undefined) patch.logo = parseLogo(body.logo);
  let themeReport;
  if (body.theme !== undefined) {
    const r = parseTheme(body.theme, { ...DEFAULT_THEME, ...((current && current.theme) || {}) });
    patch.theme = r.theme;
    themeReport = r.report;
  }
  if (body.categories !== undefined) patch.categories = parseCategories(body.categories, plan);
  if (body.sections !== undefined) patch.sections = parseSections(body.sections, plan, patch.categories || (current && current.categories));
  if (body.seo !== undefined) patch.seo = { ...((current && current.seo) || {}), ...parseSeo(body.seo, plan) };
  if (body.tax !== undefined) patch.tax = { ...((current && current.tax) || {}), ...parseTax(body.tax) };
  if (body.business !== undefined) patch.business = { ...((current && current.business) || {}), ...parseBusiness(body.business) };
  if (body.shipping !== undefined) patch.shipping = { ...((current && current.shipping) || {}), ...parseShipping(body.shipping) };
  if (body.published !== undefined) patch.published = bool(body.published, "published");
  return { patch, themeReport };
}

const DEFAULTS = {
  tagline: "",
  logo: "",
  theme: DEFAULT_THEME,
  categories: [],
  sections: [
    { id: "hero000001", type: "hero", title: "Welcome", text: "Browse our latest collection.", imageUrl: "", ctaLabel: "Shop now", ctaTarget: "products" },
    { id: "feat000001", type: "featured", title: "Featured", text: "", imageUrl: "", ctaLabel: "", ctaTarget: "products", productIds: [], category: "" },
  ],
  seo: {},
  tax: { gstin: "", ratePercent: 5, state: "" },
  business: {},
  shipping: { flatPaise: 0, freeAbovePaise: 0 },
  published: false,
};

async function getMerchantConfig(ctx, merchantId) {
  return getStore(ctx).findOne("configs", { merchantId: String(merchantId) });
}

async function createConfig(ctx, merchantId, body, plan) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const store = getStore(ctx);
  if (await getMerchantConfig(ctx, merchantId)) throw E.conflict("storefront_exists", "This merchant already has a storefront. Update it instead.");
  const merchant = await ctx.repo.getMerchant(merchantId);
  if (!merchant) throw E.notFound("Merchant");
  const slug = parseSlug(body.slug);
  const { patch } = parseConfigPatch({ ...body, name: body.name === undefined ? merchant.name : body.name }, { plan, current: DEFAULTS });
  const doc = { ...DEFAULTS, ...patch, _id: undefined, merchantId: String(merchantId), slug, published: patch.published === true };
  delete doc._id;
  try {
    return await store.insert("configs", doc);
  } catch (err) {
    if (err.code === "duplicate") {
      if (await getMerchantConfig(ctx, merchantId)) throw E.conflict("storefront_exists", "This merchant already has a storefront. Update it instead.");
      throw E.conflict("slug_taken", "That store address is already taken.");
    }
    throw err;
  }
}

async function updateConfig(ctx, merchantId, body, plan) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  if (body.slug !== undefined) throw E.badRequest("The store address cannot be changed after it is created.");
  const current = await getMerchantConfig(ctx, merchantId);
  if (!current) throw E.notFound("Storefront");
  const { patch, themeReport } = parseConfigPatch(body, { plan, current });
  const updated = Object.keys(patch).length
    ? await getStore(ctx).update("configs", { _id: current._id, merchantId: String(merchantId) }, { set: patch })
    : current;
  if (!updated) throw E.notFound("Storefront");
  return { config: updated, themeReport };
}

/** Public lookup: unknown slug, unpublished storefront and inactive merchant all look the same (404). */
async function loadPublicConfig(ctx, slug) {
  const s = typeof slug === "string" ? slug.toLowerCase() : "";
  const config = SLUG_RE.test(s) ? await getStore(ctx).findOne("configs", { slug: s }) : null;
  if (!config || !config.published) throw E.notFound("Store");
  const merchant = await ctx.repo.getMerchant(config.merchantId);
  if (!merchant || merchant.active === false) throw E.notFound("Store");
  return config;
}

/** What the browser may see. No merchantId, domain token or internal fields. */
function publicView(config, plan) {
  return {
    slug: config.slug,
    name: config.name,
    tagline: config.tagline || "",
    logo: config.logo || "",
    theme: config.theme || DEFAULT_THEME,
    sections: config.sections || [],
    categories: config.categories || [],
    seo: config.seo || {},
    shipping: { flatPaise: (config.shipping || {}).flatPaise || 0, freeAbovePaise: (config.shipping || {}).freeAbovePaise || 0 },
    tax: { ratePercent: (config.tax && config.tax.ratePercent) ?? 5, inclusive: true },
    showBranding: !getPlan(plan && plan.id).features.removeBranding,
    sandbox: true,
    sandboxNotice: "Sandbox — no real payments",
  };
}

function adminView(config, plan) {
  const { domainName, ...rest } = config;
  return { ...rest, plan: plan ? { id: plan.id, name: plan.name, features: plan.features } : undefined, sandbox: true };
}

module.exports = {
  SLUG_RE,
  RESERVED_SLUGS,
  planError,
  parseSlug,
  createConfig,
  updateConfig,
  getMerchantConfig,
  loadPublicConfig,
  publicView,
  adminView,
};
