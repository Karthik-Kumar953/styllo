/**
 * M10.1 intelligence pipeline.
 *
 *   createIntelligence({ interpret, toLegacyParsed, now }) -> { before, after, view }
 *
 * It plugs into the M9 engine through three hooks (engine.js createEngine({ intelligence })):
 *   before({ ctx, req, helpers })  interpret the message into a TurnPatch, resolve references against the stored
 *                                  looks, then EITHER answer natively ({ respond }) OR hand the legacy engine a
 *                                  validated, already-interpreted request ({ parsed }).
 *   after({ ctx, r, state })       runs right before the state is committed: enforces "one look changes", records
 *                                  look versions, mirrors legacy questions as a typed pendingQuestion, validates
 *                                  budgets and decorates the outfits with version numbers.
 *   view({ state, outfits })       GET restore (pendingQuestion / proposals / versions), never runs a turn.
 *
 * The same file exports the modular steps (each pure enough to test alone and to become a graph node later):
 *   loadConversation, interpretMessage, resolveReferences, applyTurnPatch, determineNextStep,
 *   retrieveProducts, composeLooks, validateRecommendation, prepareAction, generateResponse, persistConversation.
 *
 * Trust model: a TurnPatch is a set of EDITS. It refers to looks only by ordinal, to garments only by slot or
 * words, and it is never read for ids, prices, stock or stores. Every product / variant in a response comes from the
 * stored state (looks registry, state.lastOutfits) or from the legacy retrieval. The model never names a step:
 * determineNextStep() is a fixed table.
 */
const { INTENTS, SLOTS, LIMITS } = require("./contracts");
const looks = require("./looks");
const pending = require("./pending");
const prefs = require("./preferences");
const R = require("./replies");
const composer = require("../composer");
const C = require("../categories");
const catalogMod = require("../catalog");
const { styleOptions, strings } = require("../replies");
const { OCCASIONS, STYLES, COLORS, NEUTRAL_COLORS, ASK_STYLE_OCCASIONS } = require("../lexicon");
const { MAX_BUDGET, MIN_BUDGET, parseMessage } = require("../parser");
const { formatINR } = require("../text");

const MAX_OUTFITS = 3; // engine cap on looks per search
const MAIN = ["set", "top", "bottom"];
const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const slotMatches = (item, slot) => item.slot === slot || (slot === "top" && item.slot === "set");
const toEngineSlot = (s) => (s === "outerwear" ? "layer" : s || null);
const fromEngineSlot = (s) => (s === "layer" ? "outerwear" : SLOTS.includes(s) ? s : null);

/* ------------------------------------------------------------------------------------------------ */
/*  routing table: intent -> allowed step. The model can only choose an intent, never a step.          */
/* ------------------------------------------------------------------------------------------------ */

const ROUTES = Object.freeze({
  recommend: "search",
  edit_look: "edit",
  redisplay: "redisplay",
  show_previous_version: "previous_version",
  compare_versions: "compare_versions",
  compare_looks: "legacy",
  select_look: "legacy",
  try_on: "try_on",
  answer_pending: "answer_pending",
  explain: "explain",
  remember_preference: "propose_preference",
  forget_preference: "propose_preference",
  use_wardrobe: "legacy",
  reserve: "legacy",
  show_stores: "legacy",
  general_advice: "advice",
  cancel: "cancel",
  reset: "legacy",
  payment: "legacy",
  offtopic: "legacy",
  unclear: "unclear",
});
const STEPS = Object.freeze([...new Set([...Object.values(ROUTES), "time_only", "remove"])]);

/* ------------------------------------------------------------------------------------------------ */
/*  colour-pairing advice (general_advice): the app's own colour tables, nothing invented                */
/* ------------------------------------------------------------------------------------------------ */

// Presentation order of the neutrals (lightest first). Which colours ARE neutral comes from the lexicon.
const NEUTRAL_ORDER = ["white", "cream", "ivory", "beige", "grey", "brown", "black", "navy"];
const MAX_NEUTRALS = 5;
const MAX_ACCENTS = 3;

/**
 * What the stylist's own rules say about one colour (composer.harmony: a neutral goes with everything; the named
 * FRIENDLY_PAIRS are the known accent pairings). -> { color, neutral: boolean, neutrals: string[], accents: string[] } | null
 */
function colorPairing(key) {
  if (!key || !COLORS[key]) return null;
  const neutrals = NEUTRAL_ORDER.filter((c) => NEUTRAL_COLORS.has(c) && c !== key && composer.harmony(key, c) === 2).slice(0, MAX_NEUTRALS);
  const partners = (composer.FRIENDLY_PAIRS || []).filter(([a, b]) => a === key || b === key).map(([a, b]) => (a === key ? b : a));
  const accents = [...new Set(partners)].filter((c) => COLORS[c] && !NEUTRAL_COLORS.has(c) && composer.harmony(key, c) === 2).slice(0, MAX_ACCENTS);
  return { color: key, neutral: NEUTRAL_COLORS.has(key), neutrals, accents };
}

/** Intents that leave a pending question in place (they are not a new request; expiry still counts them). */
const KEEP_PENDING = new Set(["unclear", "offtopic", "general_advice", "explain", "show_stores", "redisplay", "show_previous_version", "compare_versions", "compare_looks", "select_look", "payment"]);

/** A patch whose only constraint is the time of day ("Actually it's in the morning"). */
function isTimeOnly(patch) {
  const c = (patch && patch.constraints) || {};
  return (
    !!c.timeOfDay &&
    !c.occasion && !c.city && c.budgetMax == null && c.count == null && !c.style && !c.gender && c.wardrobeOnly !== true &&
    !(c.categories || []).length && !(c.colors || []).length && !(c.excludedColors || []).length && !(c.materials || []).length &&
    !patch.targetSlot
  );
}

const isRemoveOnly = (patch) => !!patch && patch.intent === "edit_look" && Array.isArray(patch.edits) && patch.edits.length > 0 && patch.edits.every((e) => e && e.op === "remove");

/**
 * Fixed routing: intent -> step. The patch cannot name a step; unknown intents are "unclear".
 * Refinements: a time-of-day-only recommendation with looks on screen is "time_only"; an edit made only of
 * "remove" operations is "remove"; an answer with nothing pending is "unclear".
 */
function determineNextStep(patch, state) {
  let step = patch && typeof patch.intent === "string" && Object.prototype.hasOwnProperty.call(ROUTES, patch.intent) ? ROUTES[patch.intent] : "unclear";
  const board = (state && state.lastOutfits) || [];
  if (step === "search" && isTimeOnly(patch) && board.length) step = "time_only";
  if (step === "edit" && isRemoveOnly(patch)) step = "remove";
  if (step === "answer_pending" && !(state && state.pendingQuestion)) step = "unclear";
  return step;
}

/* ------------------------------------------------------------------------------------------------ */
/*  state defaults                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

/** Fill every M10 container on an old / partial state (never throws, never drops stored data). */
function ensureState(state) {
  looks.ensureRegistry(state);
  if (!Array.isArray(state.proposals)) state.proposals = [];
  const sp = isObj(state.sessionPrefs) ? state.sessionPrefs : {};
  state.sessionPrefs = {
    colors: Array.isArray(sp.colors) ? sp.colors : [],
    avoidColors: Array.isArray(sp.avoidColors) ? sp.avoidColors : [],
    materials: Array.isArray(sp.materials) ? sp.materials : [],
  };
  state.pendingQuestion = pending.sanitizeQuestion(state.pendingQuestion);
  for (const k of ["colors", "exclusions", "exCats", "shownIds", "history"]) if (!Array.isArray(state[k])) state[k] = [];
  if (!isObj(state.pins)) state.pins = {};
  if (!Number.isInteger(state.rev)) state.rev = 0;
  return state;
}

/** A complete, empty TurnPatch (same shape turnPatch.emptyPatch builds). */
function blankPatch(over = {}) {
  const { constraints, ...rest } = over;
  return {
    intent: "unclear",
    targetOrdinal: null,
    targetSlot: null,
    edits: [],
    preference: null,
    pendingAnswer: null,
    language: "en",
    script: "latin",
    source: "deterministic",
    ...rest,
    constraints: {
      occasion: null, timeOfDay: null, city: null, budgetMax: null, budgetScope: null, count: null,
      categories: [], colors: [], excludedColors: [], materials: [], style: null, gender: null, wardrobeOnly: null,
      ...(constraints || {}),
    },
  };
}

/** Accept only a patch that has the contract's shape; anything else is "interpretation failed". */
function checkPatch(p) {
  if (!isObj(p) || typeof p.intent !== "string" || !INTENTS.includes(p.intent)) return null;
  const c = isObj(p.constraints) ? p.constraints : {};
  const safe = { ...p, constraints: { ...blankPatch().constraints, ...c } };
  if (!Array.isArray(safe.edits)) safe.edits = [];
  safe.edits = safe.edits.filter((e) => isObj(e)).slice(0, LIMITS.maxEditOps);
  for (const k of ["categories", "colors", "excludedColors", "materials"]) if (!Array.isArray(safe.constraints[k])) safe.constraints[k] = [];
  safe.targetOrdinal = Number.isInteger(p.targetOrdinal) && p.targetOrdinal >= 1 ? p.targetOrdinal : null;
  safe.targetSlot = SLOTS.includes(p.targetSlot) ? p.targetSlot : null;
  // Non-enumerable hints (the parse a deterministic patch came from) must survive: copy the symbols over.
  for (const sym of Object.getOwnPropertySymbols(p)) Object.defineProperty(safe, sym, { value: p[sym], enumerable: false, configurable: true });
  return safe;
}

/* ------------------------------------------------------------------------------------------------ */
/*  lazily bound Lane A modules (so these functions are testable without them)                        */
/* ------------------------------------------------------------------------------------------------ */

/** Categories a deterministic "no tie" parse excluded (the legacy parse the patch came from), if any. */
function excludedCategoriesOf(patch) {
  const legacyOf = lazy("./turnPatch", "legacyOf");
  const hint = legacyOf ? legacyOf(patch) : null;
  const keys = hint && hint.slots && Array.isArray(hint.slots.excludeCategories) ? hint.slots.excludeCategories : [];
  return keys.filter((k) => C.get(k));
}

function lazy(file, name) {
  try {
    const m = require(file);
    return typeof m[name] === "function" ? m[name] : null;
  } catch (err) {
    if (err && err.code === "MODULE_NOT_FOUND" && String(err.message).includes(file.replace("./", ""))) return null;
    throw err;
  }
}

/* ------------------------------------------------------------------------------------------------ */
/*  modular steps                                                                                     */
/* ------------------------------------------------------------------------------------------------ */

/**
 * Load (or create) the conversation for an id and a binding.
 * -> { conv, resumed: boolean, notice: null | "invalid" | "not_found" | "owner_mismatch" | "scope_mismatch" }
 */
async function loadConversation(store, id, binding = {}) {
  const resumed = await store.resume(id, binding);
  const conv = resumed.conv || (await store.create(binding));
  const asked = id != null && id !== "";
  return { conv, resumed: !!resumed.conv, notice: asked && !resumed.conv ? resumed.reason || "not_found" : null };
}

/**
 * Persist a conversation after a turn. Memory stores save in place; Mongo compares-and-sets on rev.
 * -> { ok: true, rev } | { ok: false, conflict: true } (other errors are thrown)
 */
async function persistConversation(store, conv, prevRev) {
  if (!store || typeof store.save !== "function") return { ok: true, rev: conv && conv.state ? conv.state.rev : undefined };
  try {
    await store.save(conv, { prevRev });
    return { ok: true, rev: conv.state ? conv.state.rev : undefined };
  } catch (err) {
    if (err && err.code === "conversation_conflict") return { ok: false, conflict: true };
    throw err;
  }
}

/**
 * Interpret one message into a TurnPatch with an injected interpreter (Lane A's interpret.js by default).
 * Never throws for an interpretation failure (AbortError is re-thrown): -> { patch: null, source, ai, error }.
 * -> { patch, source: "model"|"deterministic"|"ui", ai: { attempted, used, reason } }
 */
async function interpretMessage(deps, { message, state, language, llm, signal, answer } = {}) {
  const fn = (deps && deps.interpret) || lazy("./interpret", "interpretMessage");
  if (!fn) return { patch: null, source: "deterministic", ai: { attempted: false, used: false, reason: "no_interpreter" }, error: "no_interpreter" };
  let out;
  try {
    out = await fn({ message, state, language, llm, signal, answer });
  } catch (err) {
    if (err && (err.name === "AbortError" || err.code === "aborted" || err.code === "timeout")) throw err;
    return { patch: null, source: "deterministic", ai: { attempted: false, used: false, reason: "error" }, error: String((err && err.message) || err).slice(0, 120) };
  }
  const patch = checkPatch(out && out.patch);
  const source = ["model", "deterministic", "ui"].includes(out && out.source) ? out.source : patch && ["model", "deterministic", "ui"].includes(patch.source) ? patch.source : "deterministic";
  const ai = isObj(out && out.ai) ? { attempted: !!out.ai.attempted, used: !!out.ai.used && source === "model" && !!patch, reason: out.ai.reason ?? null } : { attempted: false, used: false, reason: null };
  if (!patch) return { patch: null, source: "deterministic", ai: { ...ai, used: false }, error: "invalid_patch" };
  return { patch, source, ai };
}

/**
 * Which displayed look, version and garment does the patch refer to? Only ordinals / selection / slot count:
 * the patch cannot name ids. -> { status: "ok"|"none"|"bad"|"ask"|"missing", index, lookId, version, via, count }
 *   none: nothing on screen; bad: the ordinal is beyond the looks; ask: several looks, nothing selects one;
 *   missing: opts.slot is named and no look holds it.
 * opts: { slot, preferEdited }
 */
function resolveReferences(patch, state, opts = {}) {
  const board = (state && state.lastOutfits) || [];
  const n = board.length;
  const out = { status: "ok", index: null, lookId: null, version: null, via: null, count: n };
  if (!n) return { ...out, status: "none" };
  let idx = null;
  const ord = patch && Number.isInteger(patch.targetOrdinal) ? patch.targetOrdinal : null;
  if (ord != null) {
    if (ord >= 1 && ord <= n) {
      idx = ord - 1;
      out.via = "ordinal";
    } else return { ...out, status: "bad" };
  } else if (Number.isInteger(state.selectedOutfit) && state.selectedOutfit >= 0 && state.selectedOutfit < n) {
    idx = state.selectedOutfit;
    out.via = "selected";
  } else if (opts.preferEdited) {
    const e = looks.lastEditedIndex(state);
    if (e >= 0) {
      idx = e;
      out.via = "edited";
    }
  }
  if (idx == null && n === 1) {
    idx = 0;
    out.via = "only";
  }
  if (idx == null && opts.slot) {
    const holds = board.map((o, k) => (o.items.some((x) => slotMatches(x, opts.slot) && x.source !== "suggestion") ? k : -1)).filter((k) => k >= 0);
    if (holds.length === 1) {
      idx = holds[0];
      out.via = "slot";
    } else if (holds.length === 0) return { ...out, status: "missing" };
  }
  if (idx == null) return { ...out, status: "ask" };
  const id = board[idx].id;
  return { ...out, index: idx, lookId: id, version: looks.lookMeta(state, id).version };
}

/**
 * Merge the constraints a patch changes into the state (only what the message says; nothing is cleared).
 * Used for native turns (time correction); delegated turns pass the same values to the legacy merge.
 * -> { changed: string[] }
 */
function applyTurnPatch(state, patch) {
  const changed = [];
  const c = (patch && patch.constraints) || {};
  const set = (k, v) => {
    if (v != null && state[k] !== v) {
      state[k] = v;
      changed.push(k);
    }
  };
  if (c.occasion && OCCASIONS[c.occasion] && !(state.occasion && /event$/.test(c.occasion))) set("occasion", c.occasion);
  set("time", c.timeOfDay === "day" || c.timeOfDay === "evening" ? c.timeOfDay : null);
  if (c.city) set("city", c.city);
  if (Number.isFinite(c.budgetMax) && c.budgetMax >= MIN_BUDGET && c.budgetMax <= MAX_BUDGET) {
    set("budget", Math.round(c.budgetMax));
    if (c.budgetScope === "perLook") set("each", true);
  }
  if (Number.isInteger(c.count) && c.count >= 1) set("count", Math.min(c.count, MAX_OUTFITS));
  if (c.style && STYLES[c.style]) set("style", c.style);
  if (c.gender === "men" || c.gender === "women") set("gender", c.gender);
  const colors = (c.colors || []).map((t) => t && t.normalized).filter(Boolean);
  if (colors.length) {
    state.colors = colors.slice(0, 8);
    changed.push("colors");
    state.exclusions = (state.exclusions || []).filter((e) => !colors.includes(e));
  }
  const ex = (c.excludedColors || []).map((t) => t && (t.normalized || t.raw)).filter(Boolean).map((s) => String(s).toLowerCase());
  if (ex.length) {
    state.exclusions = [...new Set([...(state.exclusions || []), ...ex])];
    state.colors = (state.colors || []).filter((x) => !state.exclusions.includes(x));
    changed.push("exclusions");
  }
  return { changed };
}

/**
 * Thin documented wrapper over the legacy retrieval: loads the candidate pool (catalogue, city / scope aware).
 * In M10.1 search execution is delegated to the legacy engine, so the pipeline itself only calls this from tests
 * and from future graph nodes; it exists so the step has a stable, injectable name.
 */
function retrieveProducts({ catalog, coords, city, scope, signal } = {}) {
  return catalogMod.loadPool({ coords, catalog, city, scope, signal });
}

/** Thin documented wrapper over the legacy composer: deterministic looks from a pool and the constraints. */
function composeLooks(pool, state, opts = {}) {
  return composer.compose(pool, state, opts);
}

const buyOf = (i) => !!i && !(i.source === "wardrobe" || i.owned || i.source === "suggestion");
const isPublicItem = (i) => i && (i.source === "catalog" || i.source === "wardrobe" || i.source === "suggestion") && "name" in i;

/**
 * Check recommendations against the rules the server owns. Pure; never fixes anything, only reports.
 *   outfits: internal ({ id, items, total }) or public outfits
 *   opts: { budget, each, targetLookId, order, trustedIds }
 *     budget       whole rupees: every look total must be <= budget (the composer's per-look rule)
 *     targetLookId an edit targeted this look: every OTHER look must equal its stored current version, in order
 *     order        the display order (ids) before the turn, compared when targetLookId is set
 *     trustedIds   Set of productIds the retrieval / stored state vouches for; any other catalogue item is untrusted
 * -> { ok, violations: [{ code, lookId, detail }] }
 *   codes: total_mismatch | over_budget | bad_item | untrusted_item | other_look_changed | order_changed
 */
function validateRecommendation(state, outfits, opts = {}) {
  const violations = [];
  const add = (code, lookId, detail) => violations.push({ code, lookId: lookId ?? null, detail });
  const list = Array.isArray(outfits) ? outfits : [];
  for (const o of list) {
    const items = Array.isArray(o.items) ? o.items : [];
    const buy = items.filter((i) => (isPublicItem(i) ? i.source === "catalog" : buyOf(i)));
    for (const i of buy) {
      if (!i.productId || !Number.isFinite(i.price) || i.price <= 0) {
        if (!i.fallback && !i.demo) add("bad_item", o.id, i.name || null);
      }
      if (opts.trustedIds && i.productId && !opts.trustedIds.has(i.productId)) add("untrusted_item", o.id, i.productId);
    }
    if (buy.length && typeof o.total === "number") {
      const sum = buy.reduce((n, i) => n + (Number(i.price) || 0), 0);
      if (sum !== o.total) add("total_mismatch", o.id, { total: o.total, sum });
    }
    if (opts.budget != null && Number.isFinite(opts.budget)) {
      const total = buy.length ? buy.reduce((n, i) => n + (Number(i.price) || 0), 0) : 0;
      if (total > opts.budget) add("over_budget", o.id, { total, budget: opts.budget, each: !!opts.each });
    }
  }
  if (opts.targetLookId) {
    const reg = (state && state.looks) || {};
    const sig = (items) => (items || []).map((i) => `${i.productId || i.name}:${i.price ?? ""}`).sort().join("|");
    for (const o of list) {
      if (o.id === opts.targetLookId) continue;
      const cur = looks.currentOf(reg[o.id]);
      if (cur && sig(o.items) !== sig(cur.items)) add("other_look_changed", o.id, null);
    }
    if (Array.isArray(opts.order) && opts.order.length) {
      const now = list.map((o) => o.id);
      if (now.length !== opts.order.length || now.some((id, i) => id !== opts.order[i])) add("order_changed", null, { before: opts.order, after: now });
    }
  }
  return { ok: violations.length === 0, violations };
}

/** The garments a try-on can open: priced set / top / bottom pieces of a look (stored items only). */
const tryOnGarments = (outfit) => (outfit ? outfit.items.filter((i) => buyOf(i) && i.productId && MAIN.includes(i.slot)) : []);

/**
 * Build a hand-off the shopper must confirm, from STORED items only.
 *   kind "try_on":  refs { lookId, productId?, variantId?, slot? } -> action for exactly that piece, or null
 *   kind "reserve": refs { lookId } -> [reserve actions] (a proposal: requiresConfirmation, never executed here)
 * Mirror owns photo capture and consent; nothing is generated or reserved by the chat.
 */
function prepareAction(kind, state, refs = {}) {
  const board = (state && state.lastOutfits) || [];
  const idx = board.findIndex((o) => o.id === refs.lookId);
  if (idx < 0) return null;
  const outfit = board[idx];
  if (kind === "try_on") {
    const garments = tryOnGarments(outfit);
    let item = null;
    if (refs.productId != null) item = garments.find((g) => g.productId === String(refs.productId) && (refs.variantId == null || g.variantId === String(refs.variantId)));
    else if (refs.slot) item = garments.find((g) => slotMatches(g, refs.slot));
    if (!item) return null;
    return {
      type: "try_on",
      outfitIndex: idx,
      lookId: outfit.id,
      productId: item.productId,
      variantId: item.variantId,
      label: item.name,
      demo: !!item.demo,
      requiresConfirmation: true,
      returnTo: "/stylist",
      garments: [{ productId: item.productId, variantId: item.variantId, label: item.name, slot: item.slot, demo: !!item.demo }],
    };
  }
  if (kind === "reserve") {
    return outfit.items
      .filter((it) => buyOf(it) && !it.fallback && it.available === true && it.productId && it.variantId && it.storeId)
      .map((it) => ({ type: "reserve", outfitIndex: idx, lookId: outfit.id, productId: it.productId, variantId: it.variantId, storeId: it.storeId, label: it.name, requiresConfirmation: true }));
  }
  return null;
}

/** Text for a native answer in the shopper's language. See replies.js templates(). */
function generateResponse(kind, data, lang) {
  return R.reply(kind, data, lang);
}

/**
 * The question as the client sees it, with labels in the shopper's CURRENT language (a language switch relabels the
 * chips; the question, its ids and its stored choices are untouched). Catalogue item names are never translated.
 */
function publicQuestionIn(q, lang) {
  const pub = pending.publicQuestion(q);
  if (!pub) return null;
  const l = ["en", "te", "hi"].includes(lang) ? lang : "en";
  if (q.kind === "preference") pub.choices = pub.choices.map((c) => ({ id: c.id, label: R.choiceLabel(c.id, l) }));
  else if (q.kind === "look") pub.choices = pub.choices.map((c, i) => ({ id: c.id, label: R.lookLabel(i + 1, l) }));
  else if (q.kind === "style") {
    const names = Object.fromEntries(styleOptions(l).map((o) => [o.value, o.label]));
    pub.choices = q.choices.map((c) => ({ id: c.id, label: names[c.value] || c.label }));
  } else if (q.kind === "anchorColor") {
    const S = strings(l);
    pub.choices = q.choices.map((c) => ({ id: c.id, label: S.colorName(c.value) || c.label }));
  }
  return pub;
}

/* ------------------------------------------------------------------------------------------------ */
/*  createIntelligence                                                                                */
/* ------------------------------------------------------------------------------------------------ */

function createIntelligence(opts = {}) {
  const deps = {
    interpret: typeof opts.interpret === "function" ? opts.interpret : null,
    toLegacyParsed: typeof opts.toLegacyParsed === "function" ? opts.toLegacyParsed : null,
    now: typeof opts.now === "function" ? opts.now : Date.now, // reserved: versions carry the conversation rev, not a clock
  };
  const bridge = () => deps.toLegacyParsed || (deps.toLegacyParsed = lazy("./turnPatch", "toLegacyParsed"));

  /* ----------------------------------- turn record ------------------------------------ */

  function newTurn(ctx, helpers) {
    return {
      helpers,
      state: ctx.state,
      prevRev: ctx.prevRev,
      rev: ctx.prevRev + 1,
      order: [],
      target: null, // { lookId, index } of the single look an edit may change
      scopeSlots: null, // slots the edit may change (null = any)
      expectCount: null,
      search: false,
      reasons: {}, // lookId -> why the version was created
      comparison: null,
      notes: [],
      native: false,
      actionsDefault: true,
      step: null,
      fallback: null,
      alongsidePref: null, // a preference that came with a shopping request: proposed after the looks (see after())
    };
  }

  /* ------------------------------------- responders ----------------------------------- */

  function say(env, intent, reply, extra = {}) {
    const { pre, turn, helpers } = env;
    pre.respond = {
      intent,
      reply,
      outfits: extra.outfits || helpers.current(),
      core: false,
      ...(extra.actions !== undefined ? { actions: extra.actions } : {}),
      ...(extra.selected != null ? { selected: extra.selected } : {}),
      ...(extra.clarify ? { clarify: extra.clarify } : {}),
    };
    turn.native = true;
    turn.actionsDefault = extra.actions === undefined;
    return pre;
  }

  const lookLabel = (i, lang) => R.lookLabel(i, lang);

  function dropQuestion(env, q) {
    const { state } = env;
    if (q && q.kind === "preference") {
      const pid = (q.choices[0] && q.choices[0].value) || null;
      const p = pid && prefs.findProposal(state, pid);
      if (p && p.status === "proposed") prefs.dismissProposal(p);
    }
    state.pendingQuestion = null;
  }

  function cancelPending(env, q) {
    const { lang } = env;
    if (!q) return say(env, "cancel", R.reply("nothingToCancel", {}, lang));
    dropQuestion(env, q);
    return say(env, "cancel", R.reply("cancelled", {}, lang));
  }

  /** Create a garment question for one stored look. */
  function askGarment(env, idx, garments, { again = false } = {}) {
    const { state, turn, lang } = env;
    const outfit = state.lastOutfits[idx];
    const choices = garments.map((g, i) => ({ id: `c${i + 1}`, label: g.name, slot: g.slot, color: g.color || null, productId: g.productId, variantId: g.variantId }));
    pending.createQuestion(state, { kind: "garment", lookId: outfit.id, version: looks.lookMeta(state, outfit.id).version, choices, intent: "try_on", rev: turn.rev });
    state.selectedOutfit = idx;
    const names = choices.map((c) => c.label);
    return say(env, "try_on", R.reply(again ? "askGarmentAgain" : "askGarment", { names }, lang), {
      actions: [],
      selected: idx,
      clarify: { field: "garment", options: choices.map((c) => ({ value: c.label, label: c.label })) },
    });
  }

  /** Create a "which look?" question for a native step that needs one (resumes with the stored patch). */
  function askLook(env, patch) {
    const { state, turn, lang } = env;
    const board = state.lastOutfits;
    const choices = board.map((o, i) => ({ id: `c${i + 1}`, label: lookLabel(i + 1, lang), lookId: o.id, value: String(i + 1) }));
    pending.createQuestion(state, {
      kind: "look",
      choices,
      intent: patch.intent,
      rev: turn.rev,
      extra: { resume: { patch: structuredClone({ intent: patch.intent, targetSlot: patch.targetSlot, edits: patch.edits, constraints: patch.constraints, preference: patch.preference, language: patch.language, script: patch.script, source: "deterministic", targetOrdinal: null, pendingAnswer: null }) } },
    });
    return say(env, patch.intent, R.reply("askLookFor", {}, lang), { actions: [], clarify: { field: "look", options: choices.map((c) => ({ value: c.value, label: c.label })) } });
  }

  /* ------------------------------------ native steps ----------------------------------- */

  function stepRedisplay(env, patch) {
    const { state, lang, helpers, t, S } = env;
    const board = state.lastOutfits;
    if (!board.length) return say(env, "redisplay", t.noOutfit(), { outfits: [] });
    const ref = resolveReferences({ targetOrdinal: patch.targetOrdinal }, state);
    if (patch.targetOrdinal != null && ref.status === "bad") return say(env, "redisplay", t.selectNone());
    // Self-heal from the registry: the stored current version is what is shown, never a rebuilt look.
    board.forEach((o, i) => {
      const stored = looks.currentOf(state.looks[o.id]);
      if (stored && looks.signature(stored.items) !== looks.signature(o.items)) board[i] = looks.restoreOutfit(state, o.id);
    });
    const outfits = helpers.current();
    if (ref.status === "ok" && patch.targetOrdinal != null) {
      state.selectedOutfit = ref.index;
      const o = outfits[ref.index];
      return say(env, "redisplay", R.reply("redisplayOne", { n: ref.index + 1, title: o.title, total: o.total, version: looks.lookMeta(state, o.id).version }, lang), { outfits, selected: ref.index });
    }
    const lines = outfits.map((o, k) => t.line({ i: k + 1, outfit: o, extras: o.items.filter((i) => i.optional && i.source === "catalog").map((i) => ({ slot: i.slot, price: i.price })) }));
    return say(env, "redisplay", [R.reply("redisplayAll", { n: outfits.length }, lang), ...lines].join(" "), { outfits });
  }

  function stepPreviousVersion(env, patch) {
    const { state, lang, t, helpers } = env;
    const ref = resolveReferences(patch, state, { preferEdited: true });
    if (ref.status === "none") return say(env, "show_previous_version", t.noOutfit(), { outfits: [] });
    if (ref.status === "bad") return say(env, "show_previous_version", t.selectNone());
    if (ref.status === "ask") return askLook(env, patch);
    const look = state.looks[ref.lookId];
    const prev = look && looks.previousOf(look);
    if (!prev) return say(env, "show_previous_version", R.reply("previousNone", { n: ref.index + 1 }, lang), { selected: ref.index });
    looks.setCurrent(state, ref.lookId, prev.v);
    state.lastOutfits[ref.index] = looks.restoreOutfit(state, ref.lookId, prev.v);
    state.selectedOutfit = ref.index;
    const outfits = helpers.current();
    const o = outfits[ref.index];
    return say(env, "show_previous_version", R.reply("previousShown", { n: ref.index + 1, version: prev.v, title: o.title, total: o.total }, lang), { outfits, selected: ref.index });
  }

  function stepCompareVersions(env, patch) {
    const { state, turn, lang, t } = env;
    const ref = resolveReferences(patch, state, { preferEdited: true });
    if (ref.status === "none") return say(env, "compare_versions", t.noOutfit(), { outfits: [] });
    if (ref.status === "bad") return say(env, "compare_versions", t.selectNone());
    if (ref.status === "ask") return askLook(env, patch);
    const look = state.looks[ref.lookId];
    const cur = looks.currentOf(look);
    const prev = look && looks.previousOf(look);
    const latest = look && looks.latestOf(look);
    let pair = null;
    if (prev) pair = [prev.v, cur.v];
    else if (latest && latest.v > cur.v) pair = [cur.v, latest.v];
    if (!pair) return say(env, "compare_versions", R.reply("compareNone", { n: ref.index + 1 }, lang), { selected: ref.index });
    const cmp = looks.compareVersions(state, ref.lookId, pair[0], pair[1]);
    turn.comparison = cmp;
    state.selectedOutfit = ref.index;
    const text =
      R.reply("compareHead", { n: ref.index + 1, a: cmp.from.version, ta: cmp.from.total, b: cmp.to.version, tb: cmp.to.total }, lang) +
      R.reply("compareDelta", { delta: cmp.priceDelta }, lang) +
      (cmp.removed.length ? R.reply("compareRemoved", { names: cmp.removed }, lang) : "") +
      (cmp.added.length ? R.reply("compareAdded", { names: cmp.added }, lang) : "") +
      (!cmp.removed.length && !cmp.added.length ? R.reply("compareSame", {}, lang) : "");
    return say(env, "compare_versions", text, { selected: ref.index });
  }

  function stepTryOn(env, patch) {
    const { state, lang, t } = env;
    const ref = resolveReferences(patch, state);
    if (ref.status === "none") return say(env, "try_on", t.tryOnNone(), { outfits: [] });
    if (ref.status === "bad") return say(env, "try_on", t.selectNone());
    if (ref.status === "ask") return askLook(env, patch);
    const idx = ref.index;
    const outfit = state.lastOutfits[idx];
    const garments = tryOnGarments(outfit);
    if (!garments.length) return say(env, "try_on", t.tryOnNone(), { selected: idx });
    const slot = toEngineSlot(patch.targetSlot);
    let item = null;
    if (slot) {
      item = garments.find((g) => slotMatches(g, slot));
      if (!item) return say(env, "try_on", t.noSlotInLook({ slot }), { selected: idx });
    } else if (garments.length === 1) item = garments[0];
    else return askGarment(env, idx, garments);
    return finishTryOn(env, idx, item);
  }

  function finishTryOn(env, idx, item) {
    const { state, t } = env;
    const outfit = state.lastOutfits[idx];
    const action = prepareAction("try_on", state, { lookId: outfit.id, productId: item.productId, variantId: item.variantId });
    if (!action) return say(env, "try_on", t.tryOnNone(), { selected: idx });
    state.selectedOutfit = idx;
    state.chosen = { lookId: outfit.id, productId: item.productId, variantId: item.variantId || null };
    return say(env, "try_on", t.tryOn({ n: idx + 1, name: item.name }), { actions: [action], selected: idx });
  }

  /** Explain from stored data only: no search, no pool. */
  function stepExplain(env, patch) {
    const { state, helpers, t, S } = env;
    const slot = toEngineSlot(patch.targetSlot);
    const ref = resolveReferences(patch, state, { slot });
    if (ref.status === "none") return say(env, "explain", t.noOutfit(), { outfits: [] });
    if (ref.status === "missing") return say(env, "explain", t.noLookHas({ slot }));
    if (ref.status === "bad") return say(env, "explain", t.selectNone());
    if (ref.status === "ask") return askLook(env, patch);
    const i = ref.index;
    const outfits = helpers.current();
    const o = outfits[i];
    state.selectedOutfit = i;
    const pairFact = (a, b) => {
      if (a === b) return { a, b, kind: "tonal" };
      const na = NEUTRAL_COLORS.has(a);
      const nb = NEUTRAL_COLORS.has(b);
      if (na && nb) return { a, b, kind: "neutrals" };
      if (na || nb) return { a, b, kind: "neutral", neutral: na ? a : b, accent: na ? b : a };
      return { a, b, kind: composer.harmony(a, b) === 2 ? "pair" : "contrast" };
    };
    if (slot) {
      const raw = state.lastOutfits[i];
      const item = raw.items.find((x) => slotMatches(x, slot));
      if (!item) return say(env, "explain", t.noSlotInLook({ slot }), { selected: i });
      const facts = [];
      if (item.source !== "suggestion" && !(item.owned || item.source === "wardrobe")) facts.push(t.factItem({ color: item.color, price: item.price, store: item.storeName && !item.fallback ? item.storeName : null }));
      const partner = raw.items.find((x) => x !== item && ["top", "bottom"].includes(x.slot) && ["top", "bottom"].includes(item.slot) && x.slot !== item.slot);
      if (partner && partner.color && item.color) facts.push(t.factPair(pairFact(item.color, partner.color)));
      const style = composer.effectiveStyle(state);
      if (style && item.styles && item.styles.includes(style)) facts.push(t.factStyle({ style, occasion: item.occasions && item.occasions.includes(state.occasion) ? state.occasion : null }));
      if (o.total != null) facts.push(t.factBudget({ total: o.total, budget: state.budget }));
      return say(env, "explain", t.explainItem({ n: i + 1, name: item.name, facts: facts.filter(Boolean), alt: null }), { outfits, selected: i });
    }
    const w = o.why;
    const facts = [];
    if (w.pair) facts.push(t.factPair(w.pair));
    if (w.style && w.styleMatch) facts.push(t.factStyle({ style: w.style, occasion: w.occasionMatch ? w.occasion : null }));
    if (o.total != null) facts.push(t.factBudget({ total: o.total, budget: state.budget }));
    const second = state.lastOutfits.length > 1 ? (i === 0 ? 2 : 1) : null;
    return say(env, "explain", t.explain({ n: i + 1, title: o.title, facts, second }), { outfits, selected: i });
  }

  /**
   * general_advice: a colour-pairing question is answered from the app's own colour tables; any other general fashion
   * question gets an honest account of what the stylist can do. Never a search, never a change to the looks.
   */
  function stepAdvice(env, patch) {
    const { state, lang, S, ctx } = env;
    const terms = (patch.constraints && patch.constraints.colors) || [];
    let key = terms.map((t) => t && t.normalized).find((k) => k && COLORS[k]) || null;
    if (!key) {
      // the model may leave the colour out of its patch: read it from the shopper's own message with the same rules
      const said = parseMessage(String(ctx.message == null ? "" : ctx.message)).slots.colors;
      key = said.find((k) => COLORS[k]) || null;
    }
    const pairing = colorPairing(key);
    if (pairing) {
      const name = (c) => S.colorName(c) || c;
      return say(env, "general_advice", R.reply("adviceColor", { color: name(pairing.color), neutrals: pairing.neutrals.map(name), accents: pairing.accents.map(name), hasLooks: state.lastOutfits.length > 0 }, lang));
    }
    const unknown = terms.find((t) => t && t.raw && !t.normalized);
    if (unknown) return say(env, "general_advice", R.reply("adviceColorUnknown", { raw: unknown.raw }, lang));
    return say(env, "general_advice", R.reply("adviceGeneral", {}, lang));
  }

  function stepTimeOnly(env, patch) {
    const { state, lang } = env;
    applyTurnPatch(state, patch);
    return say(env, "set_preferences", R.reply("timeNoted", { time: patch.constraints.timeOfDay }, lang));
  }

  /** "remove the stole": one look, native. Other looks and the display order never change. */
  function stepRemove(env, patch) {
    const { state, turn, lang, t } = env;
    const catKeys = excludedCategoriesOf(patch);
    const ref = resolveReferences(patch, state, { slot: toEngineSlot(patch.edits[0].slot || patch.targetSlot) });
    // "no tie please" names no look: the M9 rule applies (the optional piece leaves every look on screen and stays out
    // of new searches); a "remove the stole from look 2" names one look and stays native below.
    if (catKeys.length && patch.targetOrdinal == null && ref.status === "ask") return delegate(env, null);
    if (ref.status === "none") return say(env, "set_preferences", t.noOutfit(), { outfits: [] });
    if (ref.status === "bad") return say(env, "set_preferences", t.selectNone());
    if (ref.status === "missing") return say(env, "set_preferences", t.noLookHas({ slot: toEngineSlot(patch.edits[0].slot || patch.targetSlot) }));
    if (ref.status === "ask") return askLook(env, patch);
    const idx = ref.index;
    const outfit = state.lastOutfits[idx];
    const edit = patch.edits[0];
    const slot = toEngineSlot(edit.slot || patch.targetSlot);
    if (!slot) return say(env, "set_preferences", t.clarify(), { selected: idx });
    const item = (catKeys.length && outfit.items.find((x) => C.matchesAny(x, catKeys))) || (!catKeys.length ? outfit.items.find((x) => slotMatches(x, slot)) : null);
    if (!item) return say(env, "set_preferences", t.noSlotInLook({ slot }), { selected: idx });
    const rest = outfit.items.filter((x) => x !== item);
    if (!rest.some((x) => MAIN.includes(x.slot))) return say(env, "set_preferences", R.reply("removeLast", { n: idx + 1 }, lang), { selected: idx });
    const next = composer.finalize(rest, outfit.score);
    next.id = outfit.id;
    state.lastOutfits[idx] = next;
    state.selectedOutfit = idx;
    if (state.pins[outfit.id]) state.pins[outfit.id] = state.pins[outfit.id].filter((id) => id !== item.productId);
    // The category stays out of FUTURE searches only: the other looks are untouched.
    const keys = C.KEYS.filter((k) => C.matches(item, k));
    const key = keys.find((k) => C.isExtraCategory(k)) || keys[0] || null;
    if (key) state.exCats = [...new Set([...(state.exCats || []), key])];
    turn.target = { lookId: outfit.id, index: idx };
    turn.reasons[outfit.id] = `remove:${slot}`.slice(0, 40);
    const o = env.helpers.current()[idx];
    const reply = R.reply("removeDone", { n: idx + 1, name: item.name, total: o.total, label: key ? C.label(key, lang) : "" }, lang);
    return say(env, "set_preferences", reply + (patch.edits.length > 1 ? ` ${R.reply("oneChange", {}, lang)}` : ""), { selected: idx, outfits: env.helpers.current() });
  }

  function stepProposePreference(env, patch) {
    const { state, turn, lang } = env;
    let pref = patch.preference;
    if (pref && isObj(pref)) {
      // "forget" can only remove or clear; "remember" can only add or set.
      if (patch.intent === "forget_preference" && !["remove", "clear"].includes(pref.op)) pref = { ...pref, op: Array.isArray(pref.values) && pref.values.length ? "remove" : "clear" };
      if (patch.intent === "remember_preference" && ["remove", "clear"].includes(pref.op)) pref = { ...pref, op: "add" };
    }
    const built = prefs.buildProposal(state, pref, { rev: turn.rev });
    if (!built.ok) return say(env, patch.intent, R.reply("prefInvalid", {}, lang));
    const p = built.proposal;
    const old = state.pendingQuestion;
    if (old && !(old.kind === "preference" && old.choices[0] && old.choices[0].value === p.id)) dropQuestion(env, old);
    pending.createQuestion(state, {
      kind: "preference",
      choices: [
        { id: "apply_session", label: R.choiceLabel("apply_session", lang), value: p.id },
        { id: "dismiss", label: R.choiceLabel("dismiss", lang), value: p.id },
      ],
      intent: patch.intent,
      rev: turn.rev,
    });
    return say(env, patch.intent, R.reply("prefAsk", p, lang), { actions: [], clarify: { field: "preference", options: state.pendingQuestion.choices.map((c) => ({ value: c.id, label: c.label })) } });
  }

  function answerPreference(env, q, choice) {
    const { state, lang } = env;
    const p = prefs.findProposal(state, choice.value);
    state.pendingQuestion = null;
    if (!p || p.status !== "proposed") return say(env, "set_preferences", R.reply("prefInvalid", {}, lang));
    if (choice.id === "dismiss") {
      prefs.dismissProposal(p);
      return say(env, "set_preferences", R.reply("prefDismissed", {}, lang));
    }
    const res = prefs.applyProposal(state, p);
    return say(env, "set_preferences", R.templates(lang).prefApplied(p, { noted: res.noted }));
  }

  /* ------------------------------ answering a pending question ------------------------- */

  function resolveChoice(env, q, choice) {
    const { state, turn, lang, t } = env;
    state.pendingQuestion = null;
    const board = state.lastOutfits;
    if (q.kind === "preference") return answerPreference(env, q, choice);

    if (q.kind === "garment") {
      const idx = board.findIndex((o) => o.id === q.lookId);
      const item = idx >= 0 ? tryOnGarments(board[idx]).find((g) => g.productId === choice.productId && g.variantId === choice.variantId) : null;
      if (idx < 0 || !item || looks.lookMeta(state, q.lookId).version !== q.version) {
        // The look moved on since the question was asked: ask again from what is stored now.
        if (idx >= 0) return stepTryOn(env, blankPatch({ intent: "try_on", targetOrdinal: idx + 1 }));
        return say(env, "try_on", R.reply("staleChoice", {}, lang));
      }
      return finishTryOn(env, idx, item);
    }

    if (q.kind === "look") {
      const idx = board.findIndex((o) => o.id === choice.lookId);
      if (idx < 0) return say(env, q.intent || "clarify", R.reply("staleChoice", {}, lang));
      if (q.legacy && state.pendingIntent) {
        const p = state.pendingIntent;
        state.pendingIntent = null;
        const parsed = { intent: p.intent, slots: { ...p.slots, targetIndex: idx + 1 }, confidence: "patch" };
        // the same reason names the native edit path records ("cheaper", "recolor", "replace", "keep"): enforceTarget reads them
        const EDIT_REASON = { make_cheaper: "cheaper", another_color: "recolor", change_item: "replace", keep: "keep" };
        if (EDIT_REASON[p.intent]) setEditTarget(env, idx, EDIT_REASON[p.intent]);
        return delegate(env, parsed);
      }
      const resume = q.resume && q.resume.patch ? q.resume.patch : null;
      if (resume) return route(env, checkPatch({ ...resume, targetOrdinal: idx + 1 }) || blankPatch({ intent: "unclear" }));
      return say(env, q.intent || "clarify", t.selected({ n: idx + 1 }), { selected: idx });
    }

    if (q.kind === "style") {
      state.pendingIntent = null;
      return delegate(env, { intent: "set_preferences", slots: { colors: [], exclusions: [], style: choice.value }, confidence: "patch" });
    }
    if (q.kind === "anchorColor") {
      return delegate(env, { intent: "set_preferences", slots: { colors: [choice.value], exclusions: [] }, confidence: "patch" });
    }
    return say(env, "clarify", t.clarify());
  }

  /** Re-ask a question with only the choices that still fit what the shopper said. */
  function reaskNarrowed(env, q, narrowed) {
    const { state, turn, lang } = env;
    if (q.kind !== "garment") return reaskSame(env, q);
    const choices = narrowed.map((c, i) => ({ ...c, id: `c${i + 1}` }));
    pending.createQuestion(state, { kind: "garment", lookId: q.lookId, version: q.version, choices, intent: q.intent, rev: turn.rev });
    return say(env, "try_on", R.reply("askGarmentAgain", { names: choices.map((c) => c.label) }, lang), {
      actions: [],
      clarify: { field: "garment", options: choices.map((c) => ({ value: c.label, label: c.label })) },
    });
  }

  function reaskSame(env, q) {
    const { state, lang } = env;
    const names = q.choices.map((c) => c.label);
    let text;
    if (q.kind === "garment") text = R.reply("askGarment", { names }, lang);
    else if (q.kind === "look") text = R.reply("askLookFor", {}, lang);
    else if (q.kind === "preference") {
      const p = prefs.findProposal(state, q.choices[0] && q.choices[0].value);
      text = p ? R.reply("prefAsk", p, lang) : R.reply("reask", {}, lang);
    } else text = R.reply("reask", {}, lang);
    return say(env, "clarify", text, { actions: [], clarify: { field: q.kind, options: q.choices.map((c) => ({ value: c.value || c.label, label: c.label })) } });
  }

  /* ------------------------------------- delegation ------------------------------------ */

  /** Record which look an edit may change (checked and enforced in after()). */
  function setEditTarget(env, idx, op, slots = null) {
    const { state, turn } = env;
    const o = state.lastOutfits[idx];
    if (!o) return;
    turn.target = { lookId: o.id, index: idx };
    turn.reasons[o.id] = String(op).slice(0, 40);
    if (slots) turn.scopeSlots = slots;
  }

  /** Hand the legacy engine a validated, already-interpreted request. */
  function delegate(env, parsed) {
    const { state, pre, turn } = env;
    if (!parsed) {
      turn.fallback = "no_legacy_mapping";
      return pre;
    }
    parsed.slots = parsed.slots || { colors: [], exclusions: [] };
    parsed.slots.colors = parsed.slots.colors || [];
    parsed.slots.exclusions = parsed.slots.exclusions || [];
    if (["recommend", "set_preferences"].includes(parsed.intent)) {
      const s = parsed.slots;
      const occasion = s.occasion || state.occasion;
      const hasBudgetOrCount = s.budget != null || state.budget != null || s.count != null || state.count != null;
      // "Show two wedding looks under ₹4,000": occasion plus budget or count is enough, never stop to ask for a style.
      if (occasion && ASK_STYLE_OCCASIONS.has(occasion) && hasBudgetOrCount && !s.style && !state.style) state.askedStyle = true;
      // an explicit count, or the remembered one for a plain refinement (not for "show me a shirt")
      const plainRefinement = !(s.categories && s.categories.length) && !s.needItem;
      const wanted = s.count != null ? s.count : plainRefinement ? state.count : null;
      if (wanted != null) {
        turn.search = true;
        turn.expectCount = Math.min(wanted, MAX_OUTFITS);
      }
    }
    pre.parsed = parsed;
    return pre;
  }

  function delegatePatch(env, patch) {
    const { state } = env;
    const toLegacy = bridge();
    const parsed = toLegacy ? toLegacy(patch, state) : null;
    return delegate(env, parsed);
  }

  /** An edit_look patch executed by the legacy engine on exactly one look. */
  function delegateEdit(env, patch) {
    const { state, turn, lang } = env;
    const ops = patch.edits.map((e) => e.op);
    const plain = ops.filter((o) => o !== "keep");
    const primary = plain[0] || (ops.includes("keep") ? "keep" : null);
    if (ops.includes("add") && !(patch.constraints.categories || []).length) return say(env, "add_extra", R.reply("addWhich", {}, lang));
    if (patch.constraints.budgetMax != null && patch.constraints.budgetMax >= MIN_BUDGET && patch.constraints.budgetMax <= MAX_BUDGET) {
      // A budget named inside an edit applies from now on; it must not rebuild the looks on screen.
      state.budget = Math.round(patch.constraints.budgetMax);
      if (patch.constraints.budgetScope === "perLook") state.each = true;
    }
    const ref = resolveReferences(patch, state);
    if (ref.status === "ok" && primary) {
      const outfit = state.lastOutfits[ref.index];
      const edit = patch.edits.find((e) => e.op === primary);
      let scope = null;
      const slotOf = (s) => toEngineSlot(s || patch.targetSlot);
      if (primary === "replace") {
        const s = slotOf(edit.slot) || "top";
        scope = s === "top" ? ["top", "set"] : [s];
      } else if (primary === "recolor") {
        const s = slotOf(edit.slot);
        if (!s || s === "top" || s === "set") scope = outfit.items.some((x) => x.slot === "set") ? ["set"] : ["top"];
        else scope = [s];
      }
      setEditTarget(env, ref.index, primary === "replace" ? `replace:${slotOf(edit.slot) || "top"}` : primary, scope);
    }
    if (new Set(plain).size > 1) turn.notes.push(R.reply("oneChange", {}, lang));
    const parsed = (bridge() || (() => null))(patch, state);
    if (!parsed) return delegate(env, null);
    // The legacy engine resolves the same look the same way; naming it explicitly removes any doubt.
    if (ref.status === "ok" && parsed.slots && parsed.slots.targetIndex == null) parsed.slots.targetIndex = ref.index + 1;
    return delegate(env, parsed);
  }

  /* --------------------------------------- routing ------------------------------------- */

  async function route(env, patch) {
    const { state, turn } = env;
    const step = determineNextStep(patch, state);
    turn.step = step;
    switch (step) {
      case "redisplay": return stepRedisplay(env, patch);
      case "previous_version": return stepPreviousVersion(env, patch);
      case "compare_versions": return stepCompareVersions(env, patch);
      case "try_on": return stepTryOn(env, patch);
      case "explain": return stepExplain(env, patch);
      case "advice": return stepAdvice(env, patch);
      case "propose_preference": return stepProposePreference(env, patch);
      case "cancel": return cancelPending(env, state.pendingQuestion);
      case "time_only": return stepTimeOnly(env, patch);
      case "remove": return stepRemove(env, patch);
      case "edit": return delegateEdit(env, patch);
      case "search": {
        const out = delegatePatch(env, patch);
        // "...under 4000, I usually prefer cotton": the request runs first; the preference is proposed after the looks (after()).
        if (patch.preference && isObj(patch.preference) && (patch.preference.op === "add" || patch.preference.op === "set")) turn.alongsidePref = patch.preference;
        return out;
      }
      case "legacy": return delegatePatch(env, patch);
      case "unclear":
      default: return delegatePatch(env, patch);
    }
  }

  /* --------------------------------------- before() ------------------------------------ */

  const validAnswer = (a) => (isObj(a) && typeof a.questionId === "string" && typeof a.choiceId === "string" && a.questionId.length <= 64 && a.choiceId.length <= 64 ? { questionId: a.questionId, choiceId: a.choiceId } : null);

  const legacyStillPending = (state, q) => {
    if (q.kind === "look") return !!state.pendingIntent;
    if (q.kind === "anchorColor") return state.pending === "anchorColor" && !!state.anchor && !state.anchor.color;
    return state.pending === q.kind;
  };

  async function plan(env) {
    const { ctx, req, state, turn, pre } = env;
    const { meta, ai } = ctx;
    const message = String(ctx.message == null ? "" : ctx.message);

    let q = state.pendingQuestion;
    if (q && !q.legacy && pending.isExpired(q, ctx.prevRev)) {
      dropQuestion(env, q);
      q = null;
    }
    if (q && q.legacy && !legacyStillPending(state, q)) {
      state.pendingQuestion = null;
      q = null;
    }

    // 1) a pending question is answered without any model: tapped chip, ordinal, garment words, yes / no, cancel
    const tapped = validAnswer(req && req.answer);
    if (q) {
      const m = pending.matchAnswer(q, { message, answer: tapped });
      if (m.type === "choice") {
        meta.interpretation = m.via === "tap" ? "ui" : "deterministic";
        return resolveChoice(env, q, m.choice);
      }
      if (m.type === "cancel") {
        meta.interpretation = "deterministic";
        return cancelPending(env, q);
      }
      if (m.type === "ambiguous") {
        meta.interpretation = "deterministic";
        return reaskNarrowed(env, q, m.choices);
      }
    }

    // 2) "no, the trousers" right after a try-on: a correction of the garment, not a new search
    if (!q && state.chosen && pending.isCorrection(message)) {
      const lastUser = [...state.history].reverse().find((h) => h.role === "user");
      const slot = pending.garmentSlotOf(message);
      if (lastUser && lastUser.intent === "try_on" && slot && MAIN.includes(slot)) {
        meta.interpretation = "deterministic";
        return stepTryOn(env, blankPatch({ intent: "try_on", targetSlot: fromEngineSlot(slot) }));
      }
    }

    // 3) interpretation (model when available, deterministic otherwise); a failure falls back to the legacy parse
    const res = await interpretMessage(deps, { message, state, language: ctx.lang, llm: ctx.llm, signal: ctx.signal, answer: tapped });
    ctx.guard();
    if (res.ai) {
      ai.attempted = ai.attempted || !!res.ai.attempted;
      if (res.ai.attempted) {
        ai.used = !!res.ai.used;
        ai.reason = res.ai.reason;
      }
    }
    meta.llm.understanding = !!(res.patch && res.ai && res.ai.used && res.source === "model");
    meta.interpretation = res.patch ? res.source : "deterministic";
    if (!res.patch) {
      turn.fallback = res.error || "no_patch";
      return pre; // the engine parses this turn itself (and may use its own model assist)
    }
    const patch = res.patch;

    // 4) the patch against the pending question
    if (q) {
      if (patch.intent === "cancel") return cancelPending(env, q);
      if (patch.intent === "answer_pending" && patch.pendingAnswer) {
        // A preference is applied or dismissed only by the shopper's own yes / no or a tapped chip, never by an
        // ordinal or a model's reading (step 1 already took those): anything else leaves the proposal open.
        if (q.kind === "preference" && patch.source !== "ui") return reaskSame(env, q);
        const n = patch.pendingAnswer.choiceIndex;
        if (Number.isInteger(n) && n >= 1 && n <= q.choices.length) return resolveChoice(env, q, q.choices[n - 1]);
        return reaskSame(env, q);
      }
      if (!KEEP_PENDING.has(patch.intent)) {
        // a clearly new request: the old question is dropped and the request is handled normally
        dropQuestion(env, q);
        q = null;
      } else if (patch.intent === "unclear" && !q.legacy) return reaskSame(env, q);
    }
    return route(env, patch);
  }

  async function before({ ctx, req, helpers }) {
    const { state } = ctx;
    const turn = newTurn(ctx, helpers);
    const pre = { turn };
    const env = { ctx, req, helpers, state, turn, pre, lang: ctx.lang, t: ctx.t, S: ctx.S };
    try {
      ensureState(state);
      // Old (M9) conversations have looks on screen but no registry yet: record what is shown as the starting version.
      looks.syncFromBoard(state, { rev: ctx.prevRev, defaultReason: "restored" });
      turn.order = state.lastOutfits.map((o) => o.id);
      await plan(env);
    } catch (err) {
      if (err && (err.name === "AbortError" || err.code === "aborted" || err.code === "timeout")) throw err;
      // Anything unexpected must not break the turn: the legacy engine answers it.
      pre.respond = undefined;
      pre.parsed = undefined;
      turn.native = false;
      turn.fallback = `error:${String((err && err.message) || err).slice(0, 80)}`;
      ctx.meta.interpretation = "deterministic";
    }
    return pre;
  }

  /* --------------------------------------- after() ------------------------------------- */

  /**
   * One look changes. Whatever the legacy flow did, only the targeted look may differ from its stored version,
   * every other look is restored from its snapshot, the display order is kept, and a rebuilt board is mapped back
   * onto the edited id.
   */
  function enforceTarget(state, turn, notes, lang) {
    const tgt = turn.target;
    const prevOrder = turn.order;
    if (!tgt || !prevOrder.includes(tgt.lookId)) return { changed: false, replaced: false, blocked: false };
    const board = state.lastOutfits;
    const prevSet = new Set(prevOrder);
    const replaced = board.length !== prevOrder.length || board.some((o) => !prevSet.has(o.id));
    const prevCur = looks.currentOf(state.looks[tgt.lookId]);
    let edited = null;
    if (replaced) {
      const cand = board[tgt.index] || board.find((o) => !prevSet.has(o.id)) || null;
      edited = cand ? { ...cand, id: tgt.lookId } : null;
    } else edited = board.find((o) => o.id === tgt.lookId) || null;
    if (!edited) edited = looks.restoreOutfit(state, tgt.lookId);

    let blocked = false;
    let overBudget = false;
    if (edited && prevCur && looks.signature(edited.items) !== looks.signature(prevCur.items)) {
      // only the slot(s) the edit named may differ from the stored version
      if (turn.scopeSlots) {
        const allowed = new Set(turn.scopeSlots);
        const slots = new Set([...edited.items, ...prevCur.items].map((i) => i.slot));
        const items = [];
        for (const s of slots) {
          const from = allowed.has(s) ? edited.items : prevCur.items;
          for (const it of from) if (it.slot === s) items.push(structuredClone({ ...it }));
        }
        const guarded = composer.finalize(items, edited.score);
        guarded.id = tgt.lookId;
        edited = guarded;
      }
      const reason = turn.reasons[tgt.lookId] || "";
      const prevTotal = prevCur.total;
      const total = looks.totalOf(edited.items);
      if (reason === "cheaper" && prevTotal != null && total != null && total >= prevTotal) {
        edited = looks.restoreOutfit(state, tgt.lookId);
        blocked = true;
      } else if (state.budget != null && total != null && total > state.budget && (prevTotal == null || prevTotal <= state.budget)) {
        edited = looks.restoreOutfit(state, tgt.lookId);
        overBudget = true;
        notes.push(R.reply("overBudget", { budget: state.budget, version: prevCur.v }, lang));
      }
    }
    if (edited && prevCur && looks.signature(edited.items) === looks.signature(prevCur.items) && !overBudget && (replaced || blockedByGuard(board, tgt, prevCur))) blocked = true;
    const next = prevOrder.map((id) => {
      if (id === tgt.lookId) return edited;
      const cur = looks.currentOf(state.looks[id]);
      const existing = board.find((o) => o.id === id);
      if (existing && cur && looks.signature(existing.items) === looks.signature(cur.items)) return existing;
      return looks.restoreOutfit(state, id);
    }).filter(Boolean);
    const changed = next.length !== board.length || next.some((o, i) => o !== board[i]);
    state.lastOutfits = next;
    if (replaced) state.selectedOutfit = tgt.index;
    return { changed, replaced, blocked };
  }

  /** The legacy flow changed the target look but nothing the edit may touch survived: the edit was blocked. */
  function blockedByGuard(board, tgt, prevCur) {
    const cand = board.find((o) => o.id === tgt.lookId) || board[tgt.index];
    return !!cand && looks.signature(cand.items) !== looks.signature(prevCur.items);
  }

  /** Legacy questions (state.pendingIntent / state.pending) as a typed pendingQuestion. */
  function mirrorLegacyPending(state, turn, ctx) {
    const lang = ctx.lang || "en";
    const q = state.pendingQuestion;
    const rev = state.rev;
    const native = q && !q.legacy && q.askedRev === rev;
    if (native) return;
    const mk = (kind, choices, extra = {}) => pending.createQuestion(state, { kind, choices, intent: extra.intent || null, rev, extra: { legacy: true } });
    if (state.pendingIntent) {
      const choices = state.lastOutfits.map((o, i) => ({ id: `c${i + 1}`, label: lookLabel(i + 1, lang), lookId: o.id, value: String(i + 1) }));
      mk("look", choices, { intent: state.pendingIntent.intent });
    } else if (state.pending === "style") {
      if (q && q.legacy && q.kind === "style") return;
      mk("style", styleOptions(lang).map((o, i) => ({ id: `c${i + 1}`, label: o.label, value: o.value })));
    } else if (state.pending === "anchorColor" && state.anchor && !state.anchor.color) {
      if (q && q.legacy && q.kind === "anchorColor") return;
      const S = ctx.S || strings(lang);
      mk("anchorColor", Object.keys(COLORS).slice(0, 8).map((c, i) => ({ id: `c${i + 1}`, label: S.colorName(c) || c, value: c })));
    } else if (state.pending === "occasion") {
      if (q && q.legacy && q.kind === "occasion") return;
      mk("occasion", []);
    } else if (q && q.legacy) state.pendingQuestion = null;
  }

  function after({ ctx, r, state }) {
    const turn = ctx.intel && ctx.intel.turn ? ctx.intel.turn : null;
    const lang = ctx.lang || "en";
    ensureState(state);
    const sameTurn = !!turn && state === turn.state;
    const notes = turn && sameTurn ? [...turn.notes] : [];
    let boardChanged = false;
    let replacedBoard = false;
    let blockedEdit = false;

    if (sameTurn) {
      if (turn.target) {
        const res = enforceTarget(state, turn, notes, lang);
        boardChanged = res.changed;
        replacedBoard = res.replaced;
        blockedEdit = res.blocked;
      }
      // Looks that are new this turn are checked against the rules the server owns; a violator is not shown.
      const fresh = state.lastOutfits.filter((o) => !state.looks[o.id]);
      if (fresh.length) {
        const bad = new Set(validateRecommendation(state, fresh, { budget: state.budget, each: state.each }).violations.filter((v) => v.code === "over_budget" || v.code === "bad_item").map((v) => v.lookId));
        if (bad.size) {
          state.lastOutfits = state.lastOutfits.filter((o) => !bad.has(o.id));
          boardChanged = true;
        }
      }
    }
    // A typed question that was not answered in the two turns after it was asked is gone (its proposal is dismissed).
    const open = state.pendingQuestion;
    if (open && !open.legacy && pending.isExpired(open, state.rev)) {
      if (open.kind === "preference") {
        const p = prefs.findProposal(state, open.choices[0] && open.choices[0].value);
        if (p && p.status === "proposed") prefs.dismissProposal(p);
      }
      state.pendingQuestion = null;
    }
    // A preference that rode along with a shopping request ("...under 4000, I usually prefer cotton") becomes a proposal
    // now that the looks are decided: asked, never applied silently. Skipped when another question is already open.
    if (sameTurn && turn.alongsidePref && !turn.native && !state.pendingQuestion && !state.pendingIntent && !state.pending) {
      const built = prefs.buildProposal(state, turn.alongsidePref, { rev: turn.rev });
      if (built.ok) {
        const p = built.proposal;
        pending.createQuestion(state, {
          kind: "preference",
          choices: [
            { id: "apply_session", label: R.choiceLabel("apply_session", lang), value: p.id },
            { id: "dismiss", label: R.choiceLabel("dismiss", lang), value: p.id },
          ],
          intent: "remember_preference",
          rev: turn.rev,
        });
        notes.push(R.reply("prefAsk", p, lang));
      }
    }
    looks.syncFromBoard(state, { rev: state.rev, reasons: (turn && turn.reasons) || {}, defaultReason: "new" });
    if (state.selectedOutfit != null && state.selectedOutfit >= state.lastOutfits.length) state.selectedOutfit = null;
    mirrorLegacyPending(state, turn, ctx);

    // fewer looks than asked for: say so (never weaken the stated constraint)
    if (sameTurn && turn.search && turn.expectCount && !turn.native && state.lastOutfits.length > 0 && state.lastOutfits.length < turn.expectCount) {
      notes.push(R.reply("countShort", { shown: state.lastOutfits.length, wanted: turn.expectCount }, lang));
    }

    const h = turn && sameTurn ? turn.helpers : null;
    const touched = boardChanged || replacedBoard;
    let outfits = r.outfits;
    if (h && touched) outfits = state.lastOutfits.map((o, i) => h.publicOutfit(o, i));
    const decorate = (o) => ({ ...o, ...looks.lookMeta(state, o.id) });
    outfits = (outfits || []).map(decorate);

    let reply = r.reply;
    let actions = r.actions;
    if (sameTurn && replacedBoard && turn.target) {
      const o = outfits[turn.target.index];
      if (o) reply = R.reply("editedLook", { n: turn.target.index + 1, title: o.title, total: o.total, version: o.version }, lang);
    }
    if (blockedEdit && turn.target) reply = R.reply("editBlocked", { n: turn.target.index + 1, version: looks.lookMeta(state, turn.target.lookId).version }, lang);
    if (notes.length) reply = `${reply} ${notes.join(" ")}`;
    if (h && touched && turn.actionsDefault) actions = h.buildActions(outfits);

    if (reply !== r.reply || actions !== r.actions) {
      // Keep the committed history in step with what the shopper is shown.
      const last = state.history[state.history.length - 1];
      if (last && last.role === "assistant") last.text = String(reply).slice(0, 2000);
      r.reply = reply;
      r.actions = actions;
    }

    const q = state.pendingQuestion;
    return {
      outfits,
      actions,
      reply,
      pendingQuestion: q ? publicQuestionIn(q, lang) : null,
      proposals: prefs.publicProposals(state),
      comparison: turn && sameTurn ? turn.comparison : null,
    };
  }

  /* ---------------------------------------- view() ------------------------------------- */

  function view({ state, outfits }) {
    const q = state && state.pendingQuestion ? pending.sanitizeQuestion(state.pendingQuestion) : null;
    const live = q && (q.legacy || !pending.isExpired(q, state.rev || 0)) ? q : null; // askedRev + 2 turns
    const decorate = (o) => ({ ...o, ...looks.lookMeta(state, o.id) });
    return {
      outfits: (outfits || []).map(decorate),
      pendingQuestion: live ? publicQuestionIn(live, state.language || "en") : null,
      proposals: prefs.publicProposals(state || {}),
    };
  }

  return { before, after, view, name: "intelligence" };
}

module.exports = {
  createIntelligence,
  loadConversation,
  interpretMessage,
  resolveReferences,
  applyTurnPatch,
  determineNextStep,
  retrieveProducts,
  composeLooks,
  validateRecommendation,
  prepareAction,
  generateResponse,
  persistConversation,
  // supporting exports
  ROUTES,
  STEPS,
  ensureState,
  blankPatch,
  checkPatch,
  tryOnGarments,
  colorPairing,
};
