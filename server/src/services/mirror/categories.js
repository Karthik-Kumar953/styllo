/**
 * Garment categories for Mirror generation: roles, support level, request
 * validation and the request-key fingerprint.
 *
 * Image slots: image 0 is always the person; the other images are the garment
 * references in the order the category lists its roles. Providers accept at
 * most MAX_IMAGES images (FLUX.2 on Workers AI: input_image_0..3).
 *
 * A request without `category`, `extraReferences` and `options` is the
 * original shirt request, unchanged.
 */
const crypto = require("crypto");
const { MirrorError, parseReference } = require("./imageInput");
const { OCCASIONS, buildPrompt } = require("./prompts");

const MAX_IMAGES = 4; // person + up to 3 references
const DEFAULT_CATEGORY = "shirt";

const role = (id, label, required = false) => ({ role: id, label, required });

/** `garment` is the legacy top-level `garment` field; other roles ride in `extraReferences`. */
const CATEGORIES = {
  shirt: { label: "Shirt", support: "supported", roles: [role("garment", "Shirt", true)] },
  tshirt: { label: "T-shirt", support: "supported", roles: [role("garment", "T-shirt", true)] },
  trousers: { label: "Trousers", support: "experimental", roles: [role("garment", "Trousers", true)] },
  jacket: { label: "Jacket", support: "experimental", roles: [role("garment", "Jacket", true)] },
  kurta: {
    label: "Kurta",
    support: "experimental",
    roles: [role("garment", "Kurta", true), role("bottom", "Bottom (optional)")],
  },
  sherwani: {
    label: "Sherwani",
    support: "experimental",
    roles: [role("garment", "Sherwani", true), role("bottom", "Bottom (optional)")],
  },
  full_outfit: {
    label: "Full outfit (top + bottom)",
    support: "experimental",
    roles: [role("garment", "Top", true), role("bottom", "Bottom", true)],
  },
  saree: {
    label: "Saree",
    support: "experimental",
    roles: [
      role("garment", "Saree body fabric", true),
      role("border", "Border", true),
      role("pallu", "Pallu", true),
      role("blouse", "Blouse (optional)"),
    ],
  },
  lehenga: {
    label: "Lehenga",
    support: "experimental",
    roles: [role("garment", "Lehenga", true), role("dupatta", "Dupatta (optional)"), role("blouse", "Blouse (optional)")],
  },
  salwar: {
    label: "Salwar kameez",
    support: "experimental",
    roles: [role("garment", "Kameez (top)", true), role("bottom", "Salwar (bottom, optional)"), role("dupatta", "Dupatta (optional)")],
  },
  color_variation: {
    label: "Colour variation",
    support: "experimental",
    options: ["targetColor"],
    roles: [role("garment", "Garment to recolour", true)],
  },
  text_to_wear: {
    label: "Text to wear (concept)",
    support: "experimental",
    conceptual: true,
    options: ["description"],
    roles: [],
  },
};

const COLOR_RE = /^[\p{L}0-9 #\-,.()%/']{2,40}$/u;

function strip(text) {
  return String(text)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Public, secret-free description of one category. */
function describeCategory(id, def, providerSupports) {
  return {
    id,
    label: def.label,
    support: def.support,
    conceptual: Boolean(def.conceptual),
    roles: def.roles.map((r) => ({ ...r })),
    maxReferences: Math.min(MAX_IMAGES - 1, def.roles.length),
    extraReferenceRoles: def.roles.filter((r) => r.role !== "garment").map((r) => r.role),
    requiredOptions: def.options || [],
    mayNeedDropChoice: def.roles.length + 1 > MAX_IMAGES,
    providerSupported: providerSupports ? providerSupports(id) : true,
  };
}

function capabilities(provider) {
  return {
    maxImages: MAX_IMAGES,
    occasions: OCCASIONS.slice(),
    categories: Object.entries(CATEGORIES).map(([id, def]) =>
      describeCategory(id, def, provider ? (c) => provider.supports(c) : null),
    ),
  };
}

function normalizeOptions(def, raw) {
  if (raw === undefined || raw === null) raw = {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new MirrorError("invalid_input", "Options must be an object.");
  const out = {};
  const allowed = def.options || [];

  if (raw.occasion !== undefined && raw.occasion !== null && raw.occasion !== "") {
    if (!OCCASIONS.includes(raw.occasion)) {
      throw new MirrorError("invalid_input", `Occasion must be one of: ${OCCASIONS.join(", ")}.`);
    }
    out.occasion = raw.occasion;
  }

  if (allowed.includes("targetColor")) {
    const c = typeof raw.targetColor === "string" ? strip(raw.targetColor) : "";
    if (!c) throw new MirrorError("invalid_input", "Choose a target colour (for example “deep green” or #2f6f4f).");
    if (!COLOR_RE.test(c)) throw new MirrorError("invalid_input", "The target colour can use letters, numbers and # - , . ( ) only, up to 40 characters.");
    out.targetColor = c;
  }
  if (allowed.includes("description")) {
    const d = typeof raw.description === "string" ? strip(raw.description) : "";
    if (d.length < 3) throw new MirrorError("invalid_input", "Describe the outfit you want to see (at least a few words).");
    if (d.length > 300) throw new MirrorError("invalid_input", "The outfit description is limited to 300 characters.");
    out.description = d;
  }
  if (typeof raw.dropReference === "string" && /^[a-z_]{1,20}$/.test(raw.dropReference)) {
    out.dropReference = raw.dropReference;
  } else if (raw.dropReference !== undefined && raw.dropReference !== null && raw.dropReference !== "") {
    throw new MirrorError("invalid_input", "dropReference must name one of the references.");
  }
  return out;
}

/**
 * Validate a generate request body (everything except consent and the request
 * key, which the route owns) and decide exactly what goes to the provider.
 */
function resolveGeneration(body, config) {
  const categoryId = body.category === undefined || body.category === null ? DEFAULT_CATEGORY : body.category;
  if (typeof categoryId !== "string" || !Object.prototype.hasOwnProperty.call(CATEGORIES, categoryId)) {
    throw new MirrorError("invalid_input", "Unknown garment type.");
  }
  const def = CATEGORIES[categoryId];
  const isDefault = categoryId === DEFAULT_CATEGORY;
  const maxEdge = config.inputMaxEdge;
  const garmentRole = def.roles.find((r) => r.role === "garment");
  const garmentLabel = isDefault ? "shirt" : (garmentRole?.label || "garment").toLowerCase();

  const person = parseReference(body.person, "person", maxEdge);
  // text_to_wear has no garment: anything sent under `garment` is ignored, not forwarded.
  const garment = garmentRole ? parseReference(body.garment, garmentLabel, maxEdge) : null;

  // Extra references.
  const extraRoles = def.roles.filter((r) => r.role !== "garment");
  const rawExtras = body.extraReferences === undefined || body.extraReferences === null ? [] : body.extraReferences;
  if (!Array.isArray(rawExtras) || rawExtras.length > MAX_IMAGES) {
    throw new MirrorError("invalid_input", "extraReferences must be a short list.");
  }
  if (rawExtras.length && !extraRoles.length) {
    throw new MirrorError("invalid_input", `${def.label} doesn't take extra photos.`);
  }
  const extrasByRole = new Map();
  for (const item of rawExtras) {
    const r = item && typeof item === "object" ? item.role : undefined;
    const meta = extraRoles.find((x) => x.role === r);
    if (!meta) throw new MirrorError("invalid_input", `“${String(r).slice(0, 30)}” isn't a photo slot for ${def.label}.`);
    if (extrasByRole.has(r)) throw new MirrorError("invalid_input", `The ${meta.label.toLowerCase()} photo was sent twice.`);
    extrasByRole.set(r, { role: r, ...parseReference(item, meta.label.toLowerCase(), maxEdge) });
  }
  for (const meta of extraRoles) {
    if (meta.required && !extrasByRole.has(meta.role)) {
      throw new MirrorError("missing_reference", `${def.label} needs the ${meta.label.toLowerCase()} photo.`);
    }
  }

  const options = normalizeOptions(def, body.options);

  // Image slots: person, garment, then extras in the category's role order.
  let refs = [];
  if (garment) refs.push({ role: "garment", ...garment });
  for (const meta of extraRoles) if (extrasByRole.has(meta.role)) refs.push(extrasByRole.get(meta.role));

  let dropped = null;
  if (refs.length + 1 > MAX_IMAGES) {
    const choices = refs.map((r) => r.role);
    if (!options.dropReference || !choices.includes(options.dropReference)) {
      throw new MirrorError(
        "too_many_references",
        `${def.label} with all of these photos uses ${refs.length + 1} images, but the provider takes ${MAX_IMAGES}. Choose one photo to leave out.`,
        400,
        { details: { choices, maxImages: MAX_IMAGES } },
      );
    }
    dropped = options.dropReference;
    refs = refs.filter((r) => r.role !== dropped);
  } else {
    delete options.dropReference; // nothing to drop, so it plays no part in the request
  }

  const order = ["garment", ...extraRoles.map((r) => r.role)];
  const idx = (r) => {
    const i = refs.findIndex((x) => x.role === r);
    return i < 0 ? undefined : i + 1;
  };
  const prompt = buildPrompt({ category: categoryId, idx, options, roles: refs.map((r) => r.role) });

  // Fingerprint: anything that changes the provider call changes the key.
  const isPlainShirt = isDefault && !refs.some((r) => r.role !== "garment") && !Object.keys(options).length;
  let fingerprint = "";
  if (!isPlainShirt) {
    const canonical = JSON.stringify({
      c: categoryId,
      o: Object.fromEntries(Object.entries(options).sort(([a], [b]) => (a < b ? -1 : 1))),
      r: refs.filter((r) => r.role !== "garment").sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).map((r) => [r.role, r.id, r.version]),
      d: dropped,
    });
    fingerprint = crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 16);
  }

  const garmentRef = refs.find((r) => r.role === "garment") || null;
  return {
    category: categoryId,
    support: def.support,
    conceptual: Boolean(def.conceptual),
    person,
    garment: garmentRef,
    extras: refs.filter((r) => r.role !== "garment"),
    options,
    dropped,
    prompt,
    keySuffix: fingerprint ? `|${categoryId}.${fingerprint}` : "",
  };
}

module.exports = { CATEGORIES, DEFAULT_CATEGORY, MAX_IMAGES, capabilities, resolveGeneration };
