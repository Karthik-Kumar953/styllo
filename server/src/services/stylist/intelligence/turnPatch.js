/**
 * TurnPatch: the validated, typed result of interpreting ONE shopper message (M10.1).
 *
 * Two producers fill it: a strict-schema model call (interpret.js) and the deterministic M9 parser
 * (fromParsed below). Whatever the producer, the patch is a set of EDITS that refers to things only by
 * displayed ordinal, garment slot or free text. It never carries product ids, variant ids, prices, store ids
 * or permissions: validateTurnPatch drops every key it does not know, so a model (or an injected catalogue
 * name) cannot smuggle one in.
 *
 *   TURN_PATCH_SCHEMA            what the model is asked for (strict-compatible JSON Schema)
 *   validateTurnPatch(raw)       -> { ok, patch, errors, warnings }  (never throws)
 *   normalizeTerms(patch)        server-side colour / material / style normalisation ("ivory" stays "ivory")
 *   emptyPatch(overrides)        a full patch with every key present
 *   fromParsed(parsed, ctx)      M9 parser output -> deterministic TurnPatch
 *   toLegacyParsed(patch, state) TurnPatch -> the M9 { intent, slots, confidence } shape the legacy engine executes
 */
const { INTENTS, SLOTS, EDIT_OPS, PREFERENCE_FIELDS, PREFERENCE_OPS, LIMITS } = require("./contracts");
const { matchText, matcher } = require("../text");
const L = require("../lexicon");
const C = require("../categories");
const P = require("../parser");
const pending = require("./pending");

const LANGS = ["en", "te", "hi"];
const SCRIPTS = ["latin", "telugu", "devanagari"];
const TIMES = ["day", "evening"];
const SCOPES = ["perLook", "total"];
const GENDERS = ["men", "women"];

/* ----------------------------- model-facing schema ----------------------------- */

const nullable = (type, extra = {}) => ({ type: [type, "null"], ...extra });
const nullableEnum = (values) => ({ type: ["string", "null"], enum: [...values, null] });
const termList = { type: "array", items: { type: "object", properties: { raw: { type: "string" } }, required: ["raw"], additionalProperties: false } };

/**
 * Strict-compatible: every object lists all its keys in `required` and sets additionalProperties:false, nullability
 * is a type array, and only type/enum/properties/required/additionalProperties/items are used. Lengths and bounds
 * are enforced by validateTurnPatch, not by the schema. Terms carry only `raw`; the server fills `normalized`.
 * An edit's colour is a plain nullable string (the shopper's colour word) and a "no preference" is op:null, so no
 * nullable objects are needed.
 */
const TURN_PATCH_SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: [...INTENTS] },
    targetOrdinal: nullable("integer"),
    targetSlot: nullableEnum(SLOTS),
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: { op: { type: "string", enum: [...EDIT_OPS] }, slot: nullableEnum(SLOTS), color: nullable("string") },
        required: ["op", "slot", "color"],
        additionalProperties: false,
      },
    },
    constraints: {
      type: "object",
      properties: {
        occasion: nullable("string"),
        timeOfDay: nullableEnum(TIMES),
        city: nullable("string"),
        budgetMax: nullable("integer"),
        budgetScope: nullableEnum(SCOPES),
        count: nullable("integer"),
        categories: { type: "array", items: { type: "string" } },
        colors: termList,
        excludedColors: termList,
        materials: termList,
        style: nullable("string"),
        gender: nullableEnum(GENDERS),
        wardrobeOnly: nullable("boolean"),
      },
      required: ["occasion", "timeOfDay", "city", "budgetMax", "budgetScope", "count", "categories", "colors", "excludedColors", "materials", "style", "gender", "wardrobeOnly"],
      additionalProperties: false,
    },
    preference: {
      type: "object",
      properties: { op: nullableEnum(PREFERENCE_OPS), field: nullableEnum(PREFERENCE_FIELDS), values: termList },
      required: ["op", "field", "values"],
      additionalProperties: false,
    },
    pendingAnswer: {
      type: "object",
      properties: { choiceIndex: nullable("integer"), choiceText: nullable("string") },
      required: ["choiceIndex", "choiceText"],
      additionalProperties: false,
    },
    language: { type: "string", enum: [...LANGS] },
    script: { type: "string", enum: [...SCRIPTS] },
  },
  required: ["intent", "targetOrdinal", "targetSlot", "edits", "constraints", "preference", "pendingAnswer", "language", "script"],
  additionalProperties: false,
};

/* ---------------------------------- helpers ---------------------------------- */

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const LEGACY = Symbol.for("styllo.turnPatch.legacy");

/** Trim, drop control characters, collapse whitespace, cap length. "" -> null. */
function clip(v, max = LIMITS.maxText) {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return [...t].slice(0, max).join("");
}

function toInt(v) {
  const n = typeof v === "string" ? Number(v.replace(/,/g, "").trim()) : v;
  return typeof n === "number" && Number.isFinite(n) ? Math.round(n) : null;
}

const SLOT_ALIASES = {
  layer: "outerwear", jacket: "outerwear", blazer: "outerwear", coat: "outerwear", outer: "outerwear",
  shirt: "top", kurta: "top", kurti: "top", tshirt: "top", "t-shirt": "top", blouse: "top",
  pant: "bottom", pants: "bottom", trouser: "bottom", trousers: "bottom", jeans: "bottom", pyjama: "bottom", skirt: "bottom", bottoms: "bottom",
  shoe: "footwear", shoes: "footwear", sandals: "footwear", sandal: "footwear", footwear: "footwear",
  saree: "set", sari: "set", sherwani: "set", lehenga: "set", suit: "set",
  belt: "accessory", watch: "accessory", dupatta: "accessory", stole: "accessory", tie: "accessory", accessories: "accessory",
};
function toSlot(v) {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (SLOTS.includes(s)) return s;
  return SLOT_ALIASES[s] || null;
}
/** Engine slot names are top|bottom|footwear|layer|accessory|set. */
const toLegacySlot = (s) => (s === "outerwear" ? "layer" : s || null);
const fromLegacySlot = (s) => (s === "layer" ? "outerwear" : SLOTS.includes(s) ? s : null);

function detectScript(text) {
  const t = String(text || "");
  if (/[\u0c00-\u0c7f]/u.test(t)) return "telugu";
  if (/[\u0900-\u097f]/u.test(t)) return "devanagari";
  return "latin";
}
const SCRIPT_LANG = { telugu: "te", devanagari: "hi", latin: null };

/** Same rule the engine uses: a message in Telugu / Devanagari script is answered in that language. */
function pickLanguage(script, ...candidates) {
  if (SCRIPT_LANG[script]) return SCRIPT_LANG[script];
  return candidates.find((c) => LANGS.includes(c)) || "en";
}

/* ------------------------------ term normalisation ----------------------------- */

const wordEntries = (table) => Object.entries(table).flatMap(([key, words]) => words.map((w) => ({ key, word: matchText(w), re: matcher([w]) })));
const COLOR_WORDS = wordEntries(L.COLORS);
const MATERIAL_WORDS = wordEntries(L.MATERIALS);
const STYLE_WORDS = wordEntries(L.STYLES);
const OCCASION_WORDS = wordEntries(L.OCCASIONS);
const CITY_WORDS = wordEntries(L.CITIES);

/** The key whose longest word occurs in `raw` (so "off white" is cream, "navy blue" is navy); null if none. */
function bestKey(entries, raw) {
  const text = matchText(raw);
  if (!text) return null;
  let best = null;
  for (const e of entries) {
    const m = e.re.exec(text);
    if (m && (!best || m[0].length > best.len)) best = { key: e.key, len: m[0].length };
  }
  return best ? best.key : null;
}
const normalizeColor = (raw) => bestKey(COLOR_WORDS, raw);
const normalizeMaterial = (raw) => bestKey(MATERIAL_WORDS, raw);
const normalizeStyle = (raw) => bestKey(STYLE_WORDS, raw);

function titleCase(s) {
  return s.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
}
function normalizeCity(raw) {
  const t = clip(raw, 40);
  if (!t || !/^[\p{L}\p{M} ]{2,40}$/u.test(t)) return null;
  const key = bestKey(CITY_WORDS, t);
  if (key) return key === "visakhapatnam" ? "Visakhapatnam" : titleCase(key);
  return titleCase(t.toLowerCase());
}

const TERM_KINDS = { color: normalizeColor, avoid_color: normalizeColor, material: normalizeMaterial, style: normalizeStyle };

function toTerm(v) {
  const raw = clip(typeof v === "string" ? v : isObj(v) ? v.raw : null);
  return raw ? { raw, normalized: null } : null;
}
function toTerms(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const v of list) {
    const t = toTerm(v);
    if (!t) continue;
    const k = t.raw.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= LIMITS.maxList) break;
  }
  return out;
}
const withNormalized = (terms, fn) => terms.map((t) => ({ raw: t.raw, normalized: fn(t.raw) }));

const attachLegacy = (patch, legacy) => {
  if (legacy) Object.defineProperty(patch, LEGACY, { value: legacy, enumerable: false, configurable: true });
  return patch;
};
/** The M9 parse a deterministic patch came from (not part of the contract; never serialised). */
const legacyOf = (patch) => (patch && patch[LEGACY]) || null;

/** Fill `normalized` for every term from the lexicon. raw is preserved exactly; unknown words stay null. */
function normalizeTerms(patch) {
  const out = structuredClone(patch);
  const c = out.constraints;
  c.colors = withNormalized(toTerms(c.colors), normalizeColor);
  c.excludedColors = withNormalized(toTerms(c.excludedColors), normalizeColor);
  c.materials = withNormalized(toTerms(c.materials), normalizeMaterial);
  out.edits = out.edits.map((e) => ({ ...e, color: e.color ? { raw: e.color.raw, normalized: normalizeColor(e.color.raw) } : null }));
  if (out.preference) {
    const fn = TERM_KINDS[out.preference.field] || (() => null);
    out.preference = { ...out.preference, values: withNormalized(toTerms(out.preference.values), fn) };
  }
  return attachLegacy(out, legacyOf(patch));
}

/* ---------------------------------- patch shape --------------------------------- */

function emptyConstraints() {
  return {
    occasion: null, timeOfDay: null, city: null, budgetMax: null, budgetScope: null, count: null,
    categories: [], colors: [], excludedColors: [], materials: [], style: null, gender: null, wardrobeOnly: null,
  };
}

/** A full patch (every key present). `overrides.constraints` is merged into the empty constraints. */
function emptyPatch(overrides = {}) {
  const { constraints, ...rest } = overrides || {};
  return {
    intent: "unclear",
    targetOrdinal: null,
    targetSlot: null,
    edits: [],
    ...rest,
    constraints: { ...emptyConstraints(), ...(constraints || {}) },
    preference: rest.preference ?? null,
    pendingAnswer: rest.pendingAnswer ?? null,
    language: rest.language || "en",
    script: rest.script || "latin",
    source: rest.source || "deterministic",
  };
}

const TIME_ALIASES = { morning: "day", afternoon: "day", daytime: "day", noon: "day", day: "day", evening: "evening", night: "evening", tonight: "evening" };

function validateTurnPatch(raw, opts = {}) {
  const errors = [];
  const warnings = [];
  if (!isObj(raw)) return { ok: false, patch: null, errors: ["not_an_object"], warnings };
  if (typeof raw.intent !== "string" || !INTENTS.includes(raw.intent)) return { ok: false, patch: null, errors: ["unknown_intent"], warnings };

  const rc = isObj(raw.constraints) ? raw.constraints : {};
  const warn = (w) => warnings.push(w);

  let count = toInt(rc.count);
  if (count !== null) count = count < 1 ? null : Math.min(count, LIMITS.maxCount);
  let budgetMax = toInt(rc.budgetMax);
  if (budgetMax !== null) budgetMax = budgetMax < 1 ? null : Math.min(budgetMax, LIMITS.maxBudget);
  let ordinal = toInt(raw.targetOrdinal);
  if (ordinal !== null && (ordinal < 1 || ordinal > LIMITS.maxLooksInRegistry)) {
    warn("ordinal_out_of_range");
    ordinal = null;
  }

  const constraints = {
    occasion: clip(rc.occasion),
    timeOfDay: TIMES.includes(rc.timeOfDay) ? rc.timeOfDay : TIME_ALIASES[String(rc.timeOfDay || "").toLowerCase()] || null,
    city: normalizeCity(rc.city),
    budgetMax,
    budgetScope: SCOPES.includes(rc.budgetScope) ? rc.budgetScope : null,
    count,
    categories: [...new Set((Array.isArray(rc.categories) ? rc.categories : []).map((x) => clip(x)).filter(Boolean))].slice(0, LIMITS.maxList),
    colors: toTerms(rc.colors),
    excludedColors: toTerms(rc.excludedColors),
    materials: toTerms(rc.materials),
    style: clip(rc.style),
    gender: GENDERS.includes(rc.gender) ? rc.gender : null,
    wardrobeOnly: typeof rc.wardrobeOnly === "boolean" ? rc.wardrobeOnly : null,
  };
  if (constraints.budgetScope && budgetMax === null) constraints.budgetScope = null;
  if (constraints.occasion) {
    const key = bestKey(OCCASION_WORDS, constraints.occasion);
    if (key) constraints.occasion = key;
  }
  if (constraints.style) {
    const key = bestKey(STYLE_WORDS, constraints.style);
    if (key) constraints.style = key;
  }

  const edits = [];
  for (const e of Array.isArray(raw.edits) ? raw.edits : []) {
    if (!isObj(e) || !EDIT_OPS.includes(e.op)) {
      warn("edit_dropped");
      continue;
    }
    const slot = toSlot(e.slot);
    if (e.slot != null && !slot) warn("unknown_slot");
    edits.push({ op: e.op, slot, color: toTerm(e.color) });
    if (edits.length >= LIMITS.maxEditOps) break;
  }

  let preference = null;
  if (isObj(raw.preference) && PREFERENCE_OPS.includes(raw.preference.op) && PREFERENCE_FIELDS.includes(raw.preference.field)) {
    const values = toTerms(raw.preference.values);
    if (values.length || raw.preference.op === "clear") preference = { op: raw.preference.op, field: raw.preference.field, values };
  }

  let pendingAnswer = null;
  if (isObj(raw.pendingAnswer)) {
    const idx = toInt(raw.pendingAnswer.choiceIndex);
    const choiceIndex = idx !== null && idx >= 1 && idx <= LIMITS.maxLooksInRegistry ? idx : null;
    const choiceText = clip(raw.pendingAnswer.choiceText);
    if (choiceIndex !== null || choiceText) pendingAnswer = { choiceIndex, choiceText };
  }

  let intent = raw.intent;
  if ((intent === "remember_preference" || intent === "forget_preference") && !preference) {
    warn("preference_missing");
    intent = "unclear";
  }
  if (intent === "answer_pending" && !pendingAnswer) {
    warn("answer_missing");
    intent = "unclear";
  }

  const script = opts.message != null ? detectScript(opts.message) : SCRIPTS.includes(raw.script) ? raw.script : "latin";
  const language = pickLanguage(script, opts.language, LANGS.includes(raw.language) ? raw.language : null);

  const patch = {
    intent,
    targetOrdinal: ordinal,
    targetSlot: toSlot(raw.targetSlot),
    edits,
    constraints,
    // A recommendation may carry ONE standing preference alongside ("office wear under 4000, I usually prefer cotton"):
    // the request runs and the preference is proposed after the looks. Forget / clear never rides along.
    preference: intent === "remember_preference" || intent === "forget_preference" ? preference : intent === "recommend" && preference && (preference.op === "add" || preference.op === "set") ? preference : null,
    pendingAnswer: intent === "answer_pending" ? pendingAnswer : null,
    language,
    script,
    source: opts.source || "model",
  };
  if (raw.targetSlot != null && !patch.targetSlot) warn("unknown_slot");
  return { ok: true, patch, errors, warnings };
}

/* ------------------------------ deterministic producer ------------------------------ */

const CANCEL_ALWAYS = /^\W*(?:cancel(?:\s+(?:that|it|this))?|never\s*mind|nevermind|no\s+thanks?|rehne\s+do|rehne\s+de|chhodo|chodo|chhod\s+do|रहने\s+दो|छोड़ो|छोड़\s+दो|रद्द\s+करो|कैंसल|రద్దు|వదిలేయండి|వదిలేయ్|వద్దులే)\W*$/u;
const CANCEL_PENDING = /^\W*(?:forget\s+it|leave\s+it|skip(?:\s+(?:it|that))?|stop|no|nope|vaddu|వద్దు|नहीं|नही)\W*$/u;

const COMPARE_PREV_RE = /compare[^.]{0,30}(?:previous|earlier|before|old(?:er)?|original)|(?:previous|earlier|before|old(?:er)?|original)[^.]{0,30}compare|what\s+(?:changed|is\s+different)|(?:difference|diff)\s+(?:from|with|between)\s+(?:the\s+)?(?:previous|before|earlier|old)|before\s+(?:and|vs|versus)\s+after|तुलना[^.]{0,20}(?:पिछल|पहले)|pichle\s+se\s+compare|పోల్చ[^.]{0,20}ముందు/u;
const PREV_VERSION_RE = /(?:previous|earlier|prior|older|original)\s+(?:(?:edited|changed|modified|updated|swapped|cheaper)\s+)?(?:version|one|look|design|pick)|(?:go|take|bring)\s+(?:it\s+)?back(?![a-z])|(?<![a-z])(?:undo|revert|roll\s*back)(?![a-z])|as\s+it\s+was|as\s+before|before\s+(?:the\s+)?(?:change|edit|swap)|पिछला\s*(?:वर्ज़न|वर्जन|वाला)?|पहले\s+वाला|pichla(?:\s+wala)?|pehle\s+wala|pehle\s+jaisa|mundu\s+(?:unna|laaga|la)|ముందు\s*(?:ఉన్న|లాగా)|మునుపటి/u;
const TOTAL_RE = /(?<![a-z])(?:total|overall|altogether|in\s+all|combined|together)(?![a-z])|कुल|మొత్తం|motham/u;
const KEEP_ROMAN_RE = /(?<![a-z])(?:same\s+(?:unchi|ga|rakh\w*|rahe\w*|undali)|unchi|unchu|wahi\s+rakh\w*|waise\s+hi\s+rakh\w*|aise\s+hi\s+rakh\w*|as\s+it\s+is|as\s+is|unchanged)(?![a-z])/u;
const STOP_TOKENS = new Set(["the", "a", "an", "one", "please", "pls", "yes", "ok", "okay", "i", "want", "like", "choose", "pick", "select", "this", "that", "it", "is", "for", "me", "take"]);

const words = (text) => matchText(text).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/**
 * Which pending-question choice (0-based) a message answers, or -1 when none / ambiguous.
 * An ordinal, a garment word, a colour or a yes / no answers the question only when the message is essentially just
 * that answer (pending.matchAnswer, the same rule the pipeline applies first): "why is look 1 good" or "make look 2
 * cheaper" carry an ordinal but are new requests. A preference question takes only yes / no (or a tapped chip).
 */
function matchPendingChoice(pq, parsed, message) {
  const choices = Array.isArray(pq?.choices) ? pq.choices : [];
  if (!choices.length) return -1;
  const typed = pending.matchAnswer(pq, { message });
  if (typed.type === "choice") {
    const i = choices.indexOf(typed.choice);
    if (i >= 0) return i;
  }
  if (pq.kind === "preference") return -1;
  const toks = words(message);
  if (!toks.length || toks.length > 6) return -1;
  const only = (idxs) => (idxs.length === 1 ? idxs[0] : -1);

  const norm = (s) => matchText(String(s || "")).replace(/[^\p{L}\p{M}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  const msg = norm(message);
  const exact = choices.map((c, i) => (norm(c.label) === msg || norm(c.value) === msg ? i : -1)).filter((i) => i >= 0);
  if (exact.length === 1) return exact[0];

  if (pq.kind === "anchorColor" && parsed.slots.colors?.length) {
    const hit = only(choices.map((c, i) => (parsed.slots.colors.includes(norm(c.value || c.label)) ? i : -1)).filter((i) => i >= 0));
    if (hit >= 0) return hit;
  }
  if (pq.kind === "style" && parsed.slots.style) {
    const hit = only(choices.map((c, i) => (norm(c.value || c.label) === parsed.slots.style ? i : -1)).filter((i) => i >= 0));
    if (hit >= 0) return hit;
  }
  if (pq.kind === "occasion" && parsed.slots.occasion) {
    const hit = only(choices.map((c, i) => (norm(c.value || c.label) === parsed.slots.occasion ? i : -1)).filter((i) => i >= 0));
    if (hit >= 0) return hit;
  }
  // Every meaningful word of the message appears in exactly one label.
  const meaningful = toks.filter((t) => !STOP_TOKENS.has(t) && t.length > 1);
  if (meaningful.length) {
    const hit = only(choices.map((c, i) => (meaningful.every((t) => norm(c.label).includes(t)) ? i : -1)).filter((i) => i >= 0));
    if (hit >= 0) return hit;
  }
  return -1;
}

/** Term for a lexicon colour key with the shopper's own word as raw ("ivory", "काली"). */
function colorTerm(message, key) {
  const text = matchText(message);
  for (const e of COLOR_WORDS) {
    if (e.key !== key) continue;
    const m = e.re.exec(text);
    if (m) {
      const i = String(message).toLowerCase().indexOf(m[0]);
      return { raw: clip(i >= 0 ? String(message).slice(i, i + m[0].length) : m[0]) || key, normalized: key };
    }
  }
  return { raw: key, normalized: key };
}

/**
 * Terms for the lexicon colour keys the parser found, in the order the shopper SAID them, each with the shopper's own
 * word as raw. A colour word that only occurs inside a longer colour phrase of another key is not a mention of its
 * own ("off white" is cream, never also white; "ivory or off white" is ivory then cream). Keys that cannot be
 * located in the text (the parser found them some other way) are kept after the located ones.
 */
function orderedColorTerms(message, keys) {
  if (!keys.length) return [];
  const text = matchText(message);
  const lower = String(message).toLowerCase();
  const hits = [];
  for (const e of COLOR_WORDS) {
    const re = new RegExp(e.re.source, "gu");
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      hits.push({ key: e.key, index: m.index, end: m.index + m[0].length, raw: m[0] });
    }
  }
  const standalone = hits.filter((h) => !hits.some((o) => o !== h && o.key !== h.key && o.index <= h.index && o.end >= h.end && o.end - o.index > h.end - h.index));
  const out = [];
  for (const h of standalone.sort((a, b) => a.index - b.index)) {
    if (!keys.includes(h.key) || out.some((t) => t.normalized === h.key)) continue;
    const i = lower.indexOf(h.raw);
    out.push({ raw: clip(i >= 0 ? String(message).slice(i, i + h.raw.length) : h.raw) || h.key, normalized: h.key });
  }
  const located = new Set(hits.map((h) => h.key));
  for (const k of keys) if (!located.has(k) && !out.some((t) => t.normalized === k)) out.push({ raw: k, normalized: k });
  return out;
}

function materialsIn(message) {
  const text = matchText(message);
  const out = [];
  for (const e of MATERIAL_WORDS) {
    const m = e.re.exec(text);
    if (m && !out.some((t) => t.normalized === e.key)) {
      const i = String(message).toLowerCase().indexOf(m[0]);
      out.push({ raw: clip(i >= 0 ? String(message).slice(i, i + m[0].length) : m[0]), normalized: e.key });
    }
  }
  return out.slice(0, LIMITS.maxList);
}

const catSlot = (key) => {
  const s = C.get(key)?.slots?.[0];
  return fromLegacySlot(s);
};

// A message that ASKS for something to be shown / found (or names a budget): not just a statement of taste.
const REQUEST_VERB_RE = /(?<![a-z])(?:show|find|suggest|recommend|looking\s+for|need|want|get\s+me|give\s+me|put\s+together|dikha\w*|chahiy\w*|chahie|chahta|chahti|batao|bataiye|chupinch\w*|choopinch\w*|kavali|kaavali|sujha\w*)(?![a-z])|दिखा|चाहिए|चाहिये|सुझाव|కావాలి|చూపించ|సూచించ/u;
/** Take the colours of a "remember ..." preference out of the same message's search constraints (patch and legacy slots). */
function dropRememberedColors(patch, preference) {
  const keys = new Set(preference.values.map((v) => v.normalized).filter(Boolean));
  if (!keys.size) return;
  const c = patch.constraints;
  const field = preference.field === "color" ? "colors" : "excludedColors";
  c[field] = c[field].filter((t) => !keys.has(t.normalized));
  const hint = legacyOf(patch);
  if (hint && hint.slots) {
    const slotField = preference.field === "color" ? "colors" : "exclusions";
    hint.slots[slotField] = (hint.slots[slotField] || []).filter((k) => !keys.has(k));
    if (preference.field === "color" && hint.slots.colorFor) {
      for (const slot of Object.keys(hint.slots.colorFor)) hint.slots.colorFor[slot] = hint.slots.colorFor[slot].filter((k) => !keys.has(k));
      for (const slot of Object.keys(hint.slots.colorFor)) if (!hint.slots.colorFor[slot].length) delete hint.slots.colorFor[slot];
      if (!Object.keys(hint.slots.colorFor).length) delete hint.slots.colorFor;
    }
  }
}
function isShoppingRequest(parsed, text) {
  const s = (parsed && parsed.slots) || {};
  if (!parsed || parsed.intent !== "recommend") return false;
  const substance = !!(s.occasion || s.city || (s.categories && s.categories.length) || s.budget !== undefined || s.count);
  return substance && (s.budget !== undefined || REQUEST_VERB_RE.test(text));
}

/**
 * M9 parser output -> deterministic TurnPatch. Order: cancel, pending answer, remember/forget, redisplay,
 * version requests, then the parser's own intent. The parser's exact { intent, slots } is remembered on the
 * patch (see legacyOf) so a deterministic turn executes on the legacy engine exactly as M9 did.
 * ctx: { message, state, language }
 */
function fromParsed(parsed, { message = "", state = {}, language } = {}) {
  const raw = String(message || "");
  const script = detectScript(raw);
  const lang = pickLanguage(script, language, state?.language);
  const base = { language: lang, script, source: "deterministic" };
  const mk = (over, legacy = null) => attachLegacy(emptyPatch({ ...base, ...over }), legacy);
  const text = matchText(raw);
  const pq = state?.pendingQuestion || null;
  const hasProposal = Array.isArray(state?.proposals) && state.proposals.some((p) => p.status === "proposed");

  if (CANCEL_ALWAYS.test(text) || ((pq || hasProposal) && CANCEL_PENDING.test(text))) return mk({ intent: "cancel" });

  if (pq) {
    const i = matchPendingChoice(pq, parsed, raw);
    if (i >= 0) {
      return mk({ intent: "answer_pending", pendingAnswer: { choiceIndex: i + 1, choiceText: clip(raw) || clip(pq.choices[i].label) } });
    }
  }

  const pref = P.detectPreference(raw);
  if (pref) {
    const valid = pref.field && (pref.values.length || pref.op === "clear");
    if (!valid) return mk({ intent: "unclear" });
    const fn = TERM_KINDS[pref.field];
    const values = pref.values.slice(0, LIMITS.maxList).map((v) => ({ raw: clip(v) || v, normalized: fn(v) }));
    const preference = { op: pref.op, field: pref.field, values };
    // "Office wear in Bengaluru under ₹4,000, I usually prefer cotton, and no ties please": a shopping request that also
    // states a standing preference is the REQUEST first (its budget, city, occasion and exclusions must not be swallowed);
    // the preference rides along and is proposed after the looks (the shopper still confirms it).
    if (pref.type === "remember" && isShoppingRequest(parsed, text)) {
      const shopping = mapParsed(parsed, raw, mk);
      if (shopping.intent === "recommend") {
        shopping.preference = preference;
        // A colour the shopper only asked me to REMEMBER is not applied to this search until they accept the proposal.
        if (preference.field === "color" || preference.field === "avoid_color") dropRememberedColors(shopping, preference);
        return shopping;
      }
    }
    return mk({ intent: pref.type === "forget" ? "forget_preference" : "remember_preference", preference });
  }

  const redisplay = P.detectRedisplay(raw);
  if (redisplay) return mk({ intent: "redisplay", targetOrdinal: redisplay.ordinal });

  // "What colours go well with navy?": advice from the app's own colour knowledge, not a search.
  const colorQuestion = P.detectColorQuestion(raw);
  if (colorQuestion) return mk({ intent: "general_advice", constraints: { colors: orderedColorTerms(raw, colorQuestion.colors).slice(0, LIMITS.maxList) } });

  if (COMPARE_PREV_RE.test(text)) return mk({ intent: "compare_versions", targetOrdinal: P.extractOrdinalAny(raw) || null });
  if (PREV_VERSION_RE.test(text) && !L.intentRe.reset.test(text)) return mk({ intent: "show_previous_version", targetOrdinal: P.extractOrdinalAny(raw) || null });

  return mapParsed(parsed, raw, mk);
}

// Verbs that take a garment off one look (English, romanised Hindi / Telugu, Devanagari, Telugu).
const REMOVE_RE = /(?<![a-z])(?:remove|drop|delete|ditch|take\s+(?:it\s+)?(?:off|out)|get\s+rid\s+of|leave\s+out|hatao|hata\s*do|nikalo|nikaal\s*do|nikal\s*do|teeseyyi|teeseyandi|teeseyyandi|teeseyi)(?![a-z])|हटाओ|हटा\s*दो|निकालो|निकाल\s*दो|తీసేయ్|తీసివేయ్|తీసేయండి|తీసివేయండి/u;
const ADD_RE = /(?<![a-z])(?:add|plus|also|instead|replace|swap|change)(?![a-z])|जोड़ो|जोडो|जोड़|బదులు|जोड़ना/u;
// "make / turn / change ... blue" and the Hindi / Telugu "... neela karo" / "... neelam cheyyi".
const RECOLOR_VERB_RE = /(?<![a-z])(?:make|turn|change|switch|recolou?r|paint|dye|karo|kar\s*do|kijiye|badlo|cheyyi|cheyandi|cheyyandi|marchu|maarchu)(?![a-z])|करो|कर\s*दो|कीजिए|बदलो|చేయి|చేయండి|మార్చు|మార్చండి/u;
const LOOK_NOUN_RE = /(?<![a-z])(?:look|looks|outfit|outfits|option|one)(?![a-z])|లుక్|ఔట్ఫిట్|అవుట్ఫిట్|లుక్|लुक|आउटफिट|ऑप्शन|विकल्प|वाला|वाली/u;
const SELECT_RE = /(?<![a-z])(?:i\s+(?:like|love|prefer|choose|pick)|choose|select|pick)(?![a-z])|पसंद|चुनो|నచ్చింది|ఎంచుకో/u;
const EDIT_INTENTS = new Set(["make_cheaper", "change_item", "keep", "another_color", "explain", "select", "try_on", "compare"]);

function mapParsed(parsed, raw, mk) {
  const s = parsed.slots || {};
  const legacy = { intent: parsed.intent, slots: structuredClone(s), confidence: "patch" };
  const constraints = emptyConstraints();
  const ordinal = s.targetIndex || P.extractOrdinalAny(raw) || null;

  constraints.occasion = s.occasionInferred ? null : s.occasion || null;
  constraints.timeOfDay = s.time || null;
  constraints.city = s.city || null;
  constraints.budgetMax = s.budget != null ? Math.min(Math.round(s.budget), LIMITS.maxBudget) : null;
  if (constraints.budgetMax != null) constraints.budgetScope = s.each ? "perLook" : TOTAL_RE.test(matchText(raw)) ? "total" : null;
  constraints.count = s.count != null ? Math.min(Math.max(1, s.count), LIMITS.maxCount) : null;
  constraints.style = s.style || null;
  constraints.gender = s.gender && !s.genderFromCategory ? s.gender : null;
  constraints.categories = (s.categories || []).slice(0, LIMITS.maxList);
  constraints.colors = orderedColorTerms(raw, s.colors || []).slice(0, LIMITS.maxList);
  constraints.excludedColors = orderedColorTerms(raw, (s.exclusions || []).filter((k) => L.COLORS[k])).slice(0, LIMITS.maxList);
  constraints.materials = materialsIn(raw);
  // The engine searches the colours the shopper actually named, in the order they said them ("off white" is cream, not also white).
  if (constraints.colors.length) legacy.slots.colors = constraints.colors.map((t) => t.normalized);

  const text = matchText(raw);
  let intent = parsed.intent;
  const lowOrClarify = parsed.confidence === "low" || intent === "clarify";
  const editsLook = (op, slot) => ({ op, slot, color: null });

  // "remove the tie from the second look": a removal verb plus a garment word is an edit of one look (the pipeline removes by slot).
  if (!lowOrClarify && REMOVE_RE.test(text) && !ADD_RE.test(text) && !L.intentRe.reset.test(text)) {
    const slots = [...new Set([...(s.categories || []).map(catSlot), ...(parsed.mentions || []).map(fromLegacySlot)].filter(Boolean))];
    if (slots.length) {
      return mk({ intent: "edit_look", targetOrdinal: ordinal, edits: slots.map((slot) => editsLook("remove", slot)).slice(0, LIMITS.maxEditOps), constraints: { ...constraints, categories: [] } }, legacy);
    }
  }

  // "make the first look blue" / "dusra look neela karo": a colour, one named look and a make-it verb is a recolour of that look.
  if (!lowOrClarify && ordinal && constraints.colors.length && !s.occasion && !s.categories?.length && !s.budget && !s.count
    && ["set_preferences", "recommend", "another_color", "change_item"].includes(intent) && RECOLOR_VERB_RE.test(text) && LOOK_NOUN_RE.test(text) && !SELECT_RE.test(text)) {
    intent = "another_color";
    legacy.intent = "another_color";
    legacy.slots.targetIndex = ordinal;
    delete legacy.slots.targetSlot;
  }
  // The look a romanised ordinal names ("dusre look") must reach the engine too, not only the patch.
  if (ordinal && !legacy.slots.targetIndex && EDIT_INTENTS.has(intent)) legacy.slots.targetIndex = ordinal;

  const keepSlots = (s.keep || []).map(fromLegacySlot).filter(Boolean);
  const keepEdits = () => keepSlots.map((slot) => ({ op: "keep", slot, color: null }));
  // A named garment only means "search for it" on a recommendation or an add; on an edit it is the target ("shirt" in "keep the shirt").
  const MATCH_WORD = { top: "shirt", bottom: "pants", footwear: "shoes", accessory: "accessory", layer: "jacket", set: "set" };
  if (s.needItem && s.matchWith && !constraints.categories.length) constraints.categories = [MATCH_WORD[s.needItem] || s.needItem];
  const done = (over) => {
    const keepsCategories = over.intent === "recommend" || over.edits?.some((e) => e.op === "add");
    return mk({ targetOrdinal: ordinal, ...over, constraints: { ...constraints, ...(keepsCategories ? {} : { categories: [] }), ...(over.constraints || {}) } }, legacy);
  };

  if (lowOrClarify) return done({ intent: "unclear", targetOrdinal: null, constraints: emptyConstraints() });

  switch (intent) {
    case "reset": return done({ intent: "reset", targetOrdinal: null });
    case "payment": return done({ intent: "payment" });
    case "reserve": return done({ intent: "reserve" });
    case "scope": return done({ intent: "offtopic", targetOrdinal: null, constraints: emptyConstraints() });
    case "explain": return done({ intent: "explain", targetSlot: fromLegacySlot(s.targetSlot) });
    case "select": return done({ intent: "select_look" });
    case "try_on": return done({ intent: "try_on", targetSlot: fromLegacySlot(parsed.mentions?.[0]) });
    case "compare": return done({ intent: "compare_looks" });
    case "show_stores": return done({ intent: "show_stores" });
    case "use_wardrobe": return done({ intent: "use_wardrobe", constraints: { ...constraints, wardrobeOnly: true } });
    case "make_cheaper": {
      const keeps = keepEdits();
      if (!keeps.length && KEEP_ROMAN_RE.test(matchText(raw)) && parsed.mentions?.length) {
        const slot = fromLegacySlot(parsed.mentions[0]);
        if (slot) keeps.push({ op: "keep", slot, color: null });
      }
      return done({ intent: "edit_look", edits: [...keeps, { op: "cheaper", slot: null, color: null }].slice(0, LIMITS.maxEditOps) });
    }
    case "keep": return done({ intent: "edit_look", edits: keepEdits() });
    case "change_item": return done({ intent: "edit_look", targetSlot: fromLegacySlot(s.targetSlot), edits: [...keepEdits(), { op: "replace", slot: fromLegacySlot(s.targetSlot), color: null }].slice(0, LIMITS.maxEditOps) });
    case "another_color": {
      const colors = constraints.colors.length ? constraints.colors : [null];
      return done({
        intent: "edit_look",
        edits: colors.map((c) => ({ op: "recolor", slot: null, color: c })).slice(0, LIMITS.maxEditOps),
        constraints: { ...constraints, colors: [] },
      });
    }
    case "add_extra": return done({ intent: "edit_look", edits: [{ op: "add", slot: null, color: null }] });
    default:
      break;
  }
  // "no tie please": only exclusions of named categories -> remove edits (the new pipeline removes by slot).
  if (parsed.intent === "set_preferences" && s.excludeCategories?.length && !s.categories?.length && constraints.budgetMax == null && !constraints.colors.length && !constraints.count && !constraints.timeOfDay && !constraints.style) {
    const edits = [...new Set(s.excludeCategories.map(catSlot).filter(Boolean))].map((slot) => ({ op: "remove", slot, color: null }));
    if (edits.length) return done({ intent: "edit_look", edits: edits.slice(0, LIMITS.maxEditOps) });
  }
  return done({ intent: "recommend", targetSlot: s.matchWith ? fromLegacySlot(s.matchWith) : null });
}

/* --------------------------------- legacy bridge --------------------------------- */

/** Intents the new pipeline executes itself: toLegacyParsed returns null for them. */
const NATIVE_INTENTS = new Set(["redisplay", "show_previous_version", "compare_versions", "answer_pending", "remember_preference", "forget_preference", "cancel"]);

const legacyColors = (terms) => [...new Set((terms || []).map((t) => t?.normalized).filter((k) => k && L.COLORS[k]))];

/**
 * TurnPatch -> the M9 { intent, slots, confidence: "patch" } the legacy engine executes; null when the new
 * pipeline handles the intent natively (redisplay, show_previous_version, compare_versions, answer_pending,
 * remember_preference, forget_preference, cancel, and edit_look made only of "remove" ops).
 * A deterministic patch executes exactly the parse it came from. A model patch is rebuilt from its fields:
 * colours reach the engine as their normalized lexicon values, unknown colours / categories / occasions are not
 * passed (the engine could not search for them) and materials have no legacy slot.
 */
function toLegacyParsed(patch, state = {}) {
  if (!patch || !INTENTS.includes(patch.intent)) return null;
  const removeOnly = patch.intent === "edit_look" && patch.edits.length > 0 && patch.edits.every((e) => e.op === "remove");
  if (NATIVE_INTENTS.has(patch.intent) || removeOnly) return null;

  const hint = patch.source === "deterministic" ? legacyOf(patch) : null;
  if (hint) return { intent: hint.intent, slots: structuredClone(hint.slots), confidence: "patch" };

  const c = patch.constraints || emptyConstraints();
  const slots = { colors: legacyColors(c.colors), exclusions: legacyColors(c.excludedColors) };
  if (c.occasion && L.OCCASIONS[c.occasion]) slots.occasion = c.occasion;
  if (c.timeOfDay) slots.time = c.timeOfDay;
  if (c.budgetMax != null) slots.budget = c.budgetMax;
  if (c.budgetScope === "perLook") slots.each = true;
  else if (c.budgetScope === "total") slots.each = false;
  if (c.count != null) slots.count = c.count;
  if (c.city) slots.city = c.city;
  if (c.style && L.STYLES[c.style]) slots.style = c.style;
  if (c.gender) slots.gender = c.gender;
  if (patch.targetOrdinal != null) slots.targetIndex = patch.targetOrdinal;
  const categories = [...new Set((c.categories || []).flatMap((w) => C.findCategories(matchText(w)).map((h) => h.key)))];
  if (categories.length) {
    slots.categories = categories;
    slots.wantsOutfit = c.count != null;
  }
  const keep = [...new Set(patch.edits.filter((e) => e.op === "keep" && e.slot).map((e) => toLegacySlot(e.slot)))];
  if (keep.length) slots.keep = keep;
  const out = (intent) => ({ intent, slots, confidence: "patch" });

  switch (patch.intent) {
    case "recommend": {
      if (c.wardrobeOnly) return out("use_wardrobe");
      const anchor = toLegacySlot(patch.targetSlot);
      if (anchor && categories.length) {
        const want = C.get(categories[0])?.slots?.[0];
        const need = want && want !== anchor ? want : anchor === "top" || anchor === "set" ? "bottom" : "top";
        slots.needItem = need;
        slots.matchWith = anchor;
        delete slots.categories;
        delete slots.wantsOutfit;
        if (slots.colors.length) slots.colorFor = { [need]: [...slots.colors] };
      }
      const informative = slots.occasion || slots.categories?.length || slots.needItem;
      const anyConstraint = slots.budget != null || slots.time || slots.style || slots.city || slots.gender || slots.count || slots.colors.length || slots.exclusions.length;
      return out(!informative && anyConstraint ? "set_preferences" : "recommend");
    }
    case "edit_look": {
      const ops = patch.edits.map((e) => e.op);
      const first = (op) => patch.edits.find((e) => e.op === op);
      if (ops.includes("cheaper")) return out("make_cheaper");
      if (ops.includes("replace")) {
        const e = first("replace");
        slots.targetSlot = toLegacySlot(e.slot || patch.targetSlot) || "top";
        return out("change_item");
      }
      if (ops.includes("recolor")) {
        const recolors = patch.edits.filter((e) => e.op === "recolor");
        slots.colors = legacyColors(recolors.map((e) => e.color));
        const slot = toLegacySlot(first("recolor").slot);
        if (slot && slot !== "top" && slot !== "set") {
          slots.targetSlot = slot; // the engine can only recolour the main piece; any other piece is swapped
          return out("change_item");
        }
        return out("another_color");
      }
      if (ops.includes("add")) {
        if (!slots.categories?.length) return out("clarify");
        return out(state?.lastOutfits?.length ? "add_extra" : "recommend");
      }
      if (ops.includes("keep")) return out("keep");
      return out(slots.budget != null ? "set_preferences" : "clarify");
    }
    case "select_look": return out("select");
    case "try_on": return out("try_on");
    case "compare_looks": return out("compare");
    case "explain":
      if (patch.targetSlot) slots.targetSlot = toLegacySlot(patch.targetSlot);
      return out("explain");
    case "use_wardrobe": return out("use_wardrobe");
    case "reserve": return out("reserve");
    case "show_stores": return out("show_stores");
    case "reset": return out("reset");
    case "payment": return out("payment");
    case "offtopic": return { intent: "scope", slots: { colors: [], exclusions: [] }, confidence: "patch" };
    case "general_advice":
    case "unclear":
    default:
      return { intent: "clarify", slots: { colors: [], exclusions: [] }, confidence: "patch" };
  }
}

module.exports = {
  TURN_PATCH_SCHEMA,
  validateTurnPatch,
  normalizeTerms,
  emptyPatch,
  fromParsed,
  toLegacyParsed,
  legacyOf,
  toContractSlot: fromLegacySlot,
  matchPendingChoice,
  detectScript,
  pickLanguage,
  normalizeColor,
  normalizeMaterial,
  NATIVE_INTENTS,
};
