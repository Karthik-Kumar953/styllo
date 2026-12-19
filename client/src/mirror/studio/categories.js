/**
 * Garment categories as the browser knows them (mirror of
 * server/src/services/mirror/categories.js; the server is the authority and
 * re-validates everything). Pure module: no DOM, no network.
 */

export const MAX_IMAGES = 4; // person + up to 3 references
export const DEFAULT_CATEGORY = "shirt";
export const OCCASIONS = [
  { id: "office", label: "Office" },
  { id: "wedding", label: "Wedding" },
  { id: "casual", label: "Casual" },
  { id: "traditional", label: "Traditional" },
  { id: "party", label: "Party" },
];

const r = (role, label, required = false) => ({ role, label, required });

/** `garment` is the main reference (the photo already in the flow); other roles are extra slots. */
export const CATEGORIES = [
  { id: "shirt", label: "Shirt", support: "supported", roles: [r("garment", "Shirt", true)] },
  { id: "tshirt", label: "T-shirt", support: "supported", roles: [r("garment", "T-shirt", true)] },
  { id: "trousers", label: "Trousers", support: "experimental", roles: [r("garment", "Trousers", true)] },
  { id: "jacket", label: "Jacket", support: "experimental", roles: [r("garment", "Jacket", true)] },
  { id: "kurta", label: "Kurta", support: "experimental", roles: [r("garment", "Kurta", true), r("bottom", "Bottom (optional)")] },
  { id: "sherwani", label: "Sherwani", support: "experimental", roles: [r("garment", "Sherwani", true), r("bottom", "Bottom (optional)")] },
  { id: "full_outfit", label: "Full outfit (top + bottom)", support: "experimental", roles: [r("garment", "Top", true), r("bottom", "Bottom", true)] },
  {
    id: "saree",
    label: "Saree",
    support: "experimental",
    roles: [r("garment", "Saree body fabric", true), r("border", "Border", true), r("pallu", "Pallu", true), r("blouse", "Blouse (optional)")],
  },
  { id: "lehenga", label: "Lehenga", support: "experimental", roles: [r("garment", "Lehenga", true), r("dupatta", "Dupatta (optional)"), r("blouse", "Blouse (optional)")] },
  {
    id: "salwar",
    label: "Salwar kameez",
    support: "experimental",
    roles: [r("garment", "Kameez (top)", true), r("bottom", "Salwar (bottom, optional)"), r("dupatta", "Dupatta (optional)")],
  },
  { id: "color_variation", label: "Colour variation", support: "experimental", roles: [r("garment", "Garment to recolour", true)], options: ["targetColor"] },
  { id: "text_to_wear", label: "Text to wear (concept)", support: "experimental", conceptual: true, roles: [], options: ["description"] },
];

const BY_ID = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export function getCategory(id) {
  return BY_ID[id] || BY_ID[DEFAULT_CATEGORY];
}

/** Extra photo slots for a category (everything except the main garment). */
export function extraRoles(id) {
  return getCategory(id).roles.filter((x) => x.role !== "garment");
}

export function mainGarmentLabel(id) {
  const def = getCategory(id);
  return def.roles.find((x) => x.role === "garment")?.label || null;
}

/** True when nothing differs from the original shirt request. */
export function isDefaultStudio(s) {
  return s.category === DEFAULT_CATEGORY && !s.options.occasion && Object.keys(s.extras).length === 0;
}

const COLOR_RE = /^[\p{L}0-9 #\-,.()%/']{2,40}$/u;
const clean = (t) => String(t || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

/** Which photos would go to the provider, in order, before any drop. */
function plannedRoles(s) {
  const def = getCategory(s.category);
  const roles = [];
  if (def.roles.some((x) => x.role === "garment")) roles.push("garment");
  for (const slot of extraRoles(s.category)) if (s.extras[slot.role]) roles.push(slot.role);
  return roles;
}

/**
 * Is the studio selection ready to send? Returns { ready, problems, needsDrop, dropChoices }.
 * The server repeats every one of these checks.
 */
export function validateStudio(s) {
  const def = getCategory(s.category);
  const problems = [];
  for (const slot of extraRoles(s.category)) {
    if (slot.required && !s.extras[slot.role]) problems.push(`Add the ${slot.label.toLowerCase()} photo.`);
  }
  if (def.options?.includes("targetColor")) {
    const c = clean(s.options.targetColor);
    if (!c) problems.push("Enter the colour you want.");
    else if (!COLOR_RE.test(c)) problems.push("The colour can use letters, numbers and # - , . ( ) only.");
  }
  if (def.options?.includes("description")) {
    const d = clean(s.options.description);
    if (d.length < 3) problems.push("Describe the outfit you want to see.");
    else if (d.length > 300) problems.push("Keep the description under 300 characters.");
  }
  const planned = plannedRoles(s);
  const needsDrop = planned.length + 1 > MAX_IMAGES;
  const dropChoices = needsDrop ? planned : [];
  if (needsDrop && !dropChoices.includes(s.options.dropReference)) {
    problems.push(`This is ${planned.length + 1} photos but the provider takes ${MAX_IMAGES}. Choose one to leave out.`);
  }
  return { ready: problems.length === 0, problems, needsDrop, dropChoices };
}

/** Options object for the request body: only what applies to this category. */
export function buildOptions(s) {
  const def = getCategory(s.category);
  const out = {};
  if (s.options.occasion) out.occasion = s.options.occasion;
  if (def.options?.includes("targetColor")) out.targetColor = clean(s.options.targetColor);
  if (def.options?.includes("description")) out.description = clean(s.options.description);
  if (s.options.dropReference && validateStudio(s).needsDrop) out.dropReference = s.options.dropReference;
  return out;
}

function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Suffix for the client's request key. Empty for the plain shirt request, so
 * its key is exactly what it always was; any other category, option or extra
 * photo produces a different key.
 */
export function studioKeySuffix(s) {
  if (isDefaultStudio(s)) return "";
  const extras = Object.entries(s.extras)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([role, e]) => `${role}:${e.id}@${e.version}`);
  const canon = JSON.stringify([s.category, buildOptions(s), extras]);
  return `|${s.category}.${fnv1a(canon)}`;
}

/** Number of photos that will leave the browser for this selection (person + garment + extras, minus any dropped). */
export function countSentPhotos(s) {
  const planned = plannedRoles(s);
  const v = validateStudio(s);
  const dropped = v.needsDrop && v.dropChoices.includes(s.options.dropReference) ? 1 : 0;
  return 1 + planned.length - dropped;
}

/** Short name for the main garment photo on the pair review screen. */
export function pairLabel(id) {
  if (id === "text_to_wear") return "Garment (not sent)";
  if (id === "color_variation") return "Garment";
  return mainGarmentLabel(id) || "Garment";
}
