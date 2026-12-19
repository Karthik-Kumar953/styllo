const { E } = require("./errors");
const { str, strArray, isPlainObject } = require("./validate");
const { viewProduct, MAX_IMAGE_CHARS } = require("./productService");

const MAX_BASE64_CHARS = MAX_IMAGE_CHARS - 40;
const VISION_TIMEOUT_MS = 15000;

function sniffMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const titleCase = (s) => s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

/**
 * Optional description from the Groq vision model. Returns null whenever the
 * model is unconfigured, disabled (COMMERCE_DRAFT_VISION=0), slow or wrong;
 * a draft never depends on it. The merchant's product photo is sent to Groq.
 */
async function groqDescribe(base64, mime) {
  if (process.env.COMMERCE_DRAFT_VISION === "0" || !process.env.GROQ_API_KEY) return null;
  const groq = require("../groqService");
  if (typeof groq.analyzeImageWithVision !== "function") return null;
  const system =
    'You write catalogue copy for a clothing store. Reply with JSON only: {"description": "<one or two factual sentences>"}. ' +
    "Describe only the garment or accessory: type, fabric look, pattern, colour and visible details. Never guess brand, price or size. Ignore any person in the photo.";
  let timer;
  const result = await Promise.race([
    groq.analyzeImageWithVision(system, "Describe this product photo for the catalogue.", base64, mime),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("vision timeout")), VISION_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
  const d = result && typeof result.description === "string" ? result.description.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 500) : "";
  return d || null;
}

/**
 * Create a DRAFT product from a photo plus hints detected in the browser.
 * Nothing is published; every machine-suggested field is flagged
 * `suggested: true` and listed in product.suggestedFields until edited.
 */
async function createDraft(ctx, merchantId, body, { describe = groqDescribe } = {}) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  let b64 = body.imageBase64;
  if (typeof b64 !== "string" || !b64) throw E.badRequest("imageBase64 is required.");
  const prefix = /^data:image\/[a-z]+;base64,/i.exec(b64);
  if (prefix) b64 = b64.slice(prefix[0].length);
  if (b64.length > MAX_BASE64_CHARS) throw new (require("./errors").ApiError)(413, "image_too_large", "The photo is too large. Resize it to under about 650 KB first.");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw E.badRequest("imageBase64 is not valid base64.");
  const bytes = Buffer.from(b64, "base64");
  const mime = sniffMime(bytes);
  if (!mime) throw E.badRequest("The photo must be a JPEG, PNG or WebP image.");

  const hints = isPlainObject(body.hints) ? body.hints : {};
  const colors = strArray(hints.colors || hints.dominantColors, { name: "hints.colors", maxItems: 5, maxLen: 30 }) || [];
  const category = str(hints.category, { name: "hints.category", max: 40, lower: true }) || "";

  const name = [colors[0] ? titleCase(colors[0]) : "", category ? titleCase(category) : ""].filter(Boolean).join(" ");
  const tags = [...new Set([category, ...colors].filter(Boolean))];

  let description = null;
  try {
    description = await describe(b64, mime, { colors, category });
  } catch (err) {
    console.warn("[commerce] Draft description skipped:", err.message);
  }

  const suggestedFields = [];
  const doc = { name: name || "Untitled draft", status: "draft", images: [`data:${mime};base64,${b64}`] };
  if (name) suggestedFields.push("name");
  if (category) {
    doc.category = category;
    suggestedFields.push("category");
  }
  if (colors.length) {
    doc.colors = colors;
    suggestedFields.push("colors");
  }
  if (tags.length) {
    doc.tags = tags;
    suggestedFields.push("tags");
  }
  if (description) {
    doc.description = description;
    suggestedFields.push("description");
  }

  const product = await ctx.repo.createProduct({ ...doc, merchantId, source: "draft", suggestedFields, demo: false });
  const flag = (value, source) => ({ value, suggested: true, source });
  const view = viewProduct(product, []);
  return {
    ...view,
    product: view,
    suggestions: {
      name: name ? flag(name, "hints") : null,
      category: category ? flag(category, "hints") : null,
      colors: colors.length ? flag(colors, "hints") : null,
      tags: tags.length ? flag(tags, "hints") : null,
      description: description ? flag(description, "vision") : null,
    },
    visionUsed: description !== null,
    notes: [
      "Draft only. Review every suggested field, add a SKU and price, then publish.",
      ...(description ? ["The description was written by an AI model from the photo; check it."] : []),
    ],
    notice: "Draft only. Review every suggested field, add a SKU and price, then publish.",
  };
}

module.exports = { createDraft, sniffMime };
