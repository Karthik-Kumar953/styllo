/**
 * Stylist pipeline:
 *   parse (rules, optional LLM assist) -> resolve references against the ordered
 *   looks -> merge ONLY the constraints the shopper changed -> deterministic
 *   retrieval / budget / stock filtering -> coherent outfit composition ->
 *   explanation -> actions.
 *
 * Deterministic code owns inventory, availability, money, totals and ownership.
 * The LLM (if any) may help understand an unparseable message and may rephrase the
 * template reply; its text is validated and otherwise discarded. Every response says
 * truthfully which one produced the text (replySource / ai).
 *
 * Conversations are bound to an owner (authenticated user or anonymous client) and
 * a shop scope; each message runs on a copy of the state that is committed only when
 * the whole turn succeeds (so timeouts / cancellations never leave half-edits).
 */
const { parseMessage } = require("./parser");
const { loadPool } = require("./catalog");
const composer = require("./composer");
const C = require("./categories");
const { sanitizeWardrobe, composeFromWardrobe } = require("./wardrobe");
const { strings, styleOptions } = require("./replies");
const { createConversationStore, pushHistory, emptyState } = require("./conversationStore");
const { createLlm, numbersIn } = require("./llm");
const { ASK_STYLE_OCCASIONS, OCCASIONS, STYLES, COLORS, NEUTRAL_COLORS } = require("./lexicon");
const { MAX_BUDGET, MIN_BUDGET } = require("./parser");
const { formatINR } = require("./text");

const LANGUAGES = ["en", "te", "hi"];
const MAX_MESSAGE = 1000;
const MAX_OUTFITS = 3;
const LOOK_WORD = { en: "Look", te: "లుక్", hi: "लुक" };
const CLIENT_MESSAGE_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MAX_RECENT = 20;

const OCCASION_KEYS = new Set([...Object.keys(OCCASIONS), "daytime event", "evening event"]);
const STYLE_KEYS = new Set(Object.keys(STYLES));
const COLOR_KEYS = new Set(Object.keys(COLORS));

/* ------------------------------ context ---------------------------- */

function sanitizeContext(ctx) {
  const out = { wardrobe: undefined };
  if (!ctx || typeof ctx !== "object") return out;
  const b = Number(ctx.budget);
  if (Number.isFinite(b) && b >= MIN_BUDGET && b <= MAX_BUDGET) out.budget = Math.round(b);
  if (typeof ctx.occasion === "string" && OCCASION_KEYS.has(ctx.occasion.toLowerCase())) out.occasion = ctx.occasion.toLowerCase();
  const p = ctx.profile && typeof ctx.profile === "object" ? ctx.profile : {};
  const g = String(p.gender || "").toLowerCase();
  if (g === "men" || g === "male") out.gender = "men";
  else if (g === "women" || g === "female") out.gender = "women";
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) out.coords = { lat, lng };
  if (typeof p.city === "string" && /^[\p{L} ]{2,40}$/u.test(p.city.trim())) out.city = p.city.trim();
  if (typeof p.style === "string" && STYLE_KEYS.has(p.style.toLowerCase())) out.style = p.style.toLowerCase();
  if (Array.isArray(p.dislikedColors)) out.exclusions = p.dislikedColors.map((c) => String(c).toLowerCase()).filter((c) => COLOR_KEYS.has(c)).slice(0, 6);
  if (Array.isArray(ctx.wardrobe)) out.wardrobe = sanitizeWardrobe(ctx.wardrobe);
  if (["signed_out", "loaded", "error"].includes(ctx.wardrobeStatus)) out.wardrobeStatus = ctx.wardrobeStatus;
  return out;
}

function applyContextDefaults(state, c) {
  for (const k of ["budget", "occasion", "gender", "city", "style"]) if (state[k] == null && c[k] != null) state[k] = c[k];
  if (c.exclusions?.length) state.exclusions = [...new Set([...state.exclusions, ...c.exclusions])];
}

/* ------------------------------ constraints ------------------------ */

/** Only fields the shopper explicitly mentioned change; everything else is untouched. */
function mergeSlots(state, slots) {
  const changed = [];
  const set = (k, v) => {
    if (v != null && state[k] !== v) {
      state[k] = v;
      changed.push(k);
    }
  };
  // "daytime event" is only a time-of-day hint: it can never replace a real occasion.
  if (!(slots.occasionInferred && state.occasion)) set("occasion", slots.occasion);
  set("time", slots.time);
  set("style", slots.style);
  set("budget", slots.budget);
  set("city", slots.city);
  set("gender", slots.gender);
  if (slots.count != null) set("count", Math.min(slots.count, MAX_OUTFITS));
  if (slots.each) set("each", true);
  else if (slots.each === false) set("each", false); // M10.1: an explicit "total budget" clears an earlier "each" (the M9 parser never sends false)
  if (slots.colors?.length) {
    state.colors = [...slots.colors];
    changed.push("colors");
  }
  if (slots.exclusions?.length) {
    state.exclusions = [...new Set([...state.exclusions, ...slots.exclusions])];
    state.colors = state.colors.filter((c) => !state.exclusions.includes(c));
    changed.push("exclusions");
  }
  if (slots.colors?.length) state.exclusions = state.exclusions.filter((e) => !slots.colors.includes(e));
  // "no tie": an excluded category stays out of every later look; asking for it again lifts the exclusion.
  state.exCats = (state.exCats || []).filter((k) => !(slots.categories || []).includes(k));
  if (slots.categories?.length) {
    // Asking for a piece again lifts an earlier "no belt".
    const lifted = new Set(slots.categories.flatMap((k) => (C.get(k)?.terms || []).map((w) => w.toLowerCase())));
    state.exclusions = state.exclusions.filter((e) => !lifted.has(e) && !lifted.has(`${e}s`));
  }
  if (slots.excludeCategories?.length) {
    state.exCats = [...new Set([...state.exCats, ...slots.excludeCategories])];
    changed.push("exCats");
  }
  return changed;
}

function publicConstraints(s) {
  return {
    occasion: s.occasion,
    style: s.style,
    budget: s.budget,
    city: s.city,
    gender: s.gender,
    time: s.time,
    colors: [...s.colors],
    exclusions: [...s.exclusions],
    count: s.count,
    each: !!s.each,
  };
}

const itemKey = (i) => i.productId || i.wardrobeId || null;

/** Compact, verifiable view of the session for clients and tests. */
function publicSession(s) {
  const looks = s.lastOutfits.map((o) => ({ id: o.id, itemIds: o.items.map(itemKey).filter(Boolean) }));
  const focus = s.selectedOutfit != null ? s.lastOutfits[s.selectedOutfit]?.id || null : null;
  return {
    rev: s.rev,
    lookIds: looks.map((l) => l.id),
    looks,
    pinned: Object.fromEntries(Object.entries(s.pins).filter(([id, v]) => v.length && looks.some((l) => l.id === id))),
    focusLook: focus,
    chosen: s.chosen,
    wardrobeScope: !!s.wardrobeScope,
    language: s.language,
  };
}

/* ------------------------------ outfits ---------------------------- */

function why(outfit, state) {
  const tops = outfit.items.filter((i) => i.slot === "top" || i.slot === "bottom");
  let pair = null;
  if (tops.length === 2 && tops[0].color && tops[1].color) {
    pair = pairFact(tops[0].color, tops[1].color);
  }
  const style = composer.effectiveStyle(state);
  const real = outfit.items.filter((i) => i.source !== "suggestion");
  return {
    pair,
    style,
    styleMatch: !!style && real.some((i) => i.styles?.includes(style)),
    occasion: state.occasion,
    occasionMatch: !!state.occasion && real.some((i) => i.occasions?.includes(state.occasion)),
  };
}

/** Colour relationship, worded so the reply never says "white and white ... because one is neutral". */
function pairFact(a, b) {
  if (a === b) return { a, b, kind: "tonal" };
  const na = NEUTRAL_COLORS.has(a);
  const nb = NEUTRAL_COLORS.has(b);
  if (na && nb) return { a, b, kind: "neutrals" };
  if (na || nb) return { a, b, kind: "neutral", neutral: na ? a : b, accent: na ? b : a };
  return { a, b, kind: composer.harmony(a, b) === 2 ? "pair" : "contrast" };
}

function publicItem(i) {
  const owned = i.source === "wardrobe" || i.owned;
  const source = owned ? "wardrobe" : i.source === "suggestion" ? "suggestion" : "catalog";
  const out = { name: i.name, slot: i.slot, color: i.color || undefined, source };
  if (source === "catalog") {
    Object.assign(out, {
      productId: i.productId,
      variantId: i.variantId,
      price: i.price,
      storeId: i.storeId,
      storeName: i.storeName,
      city: i.city,
      available: i.available,
      image: i.image || undefined,
      demo: i.demo === true,
      fallback: i.fallback === true,
      optional: i.optional === true,
      anchor: i.anchorItem === true,
    });
  }
  if (source === "wardrobe" && i.wardrobeId) out.wardrobeId = i.wardrobeId;
  return out;
}

function publicOutfit(o, state, index) {
  const items = o.items.map(publicItem);
  const main = o.items.filter((i) => ["set", "top", "bottom"].includes(i.slot));
  const title = (main.length ? main : o.items).map((i) => i.name).join(strings(state.language || "en").t.titleJoin);
  const buy = items.filter((i) => i.source === "catalog");
  return {
    id: o.id,
    index,
    title,
    items,
    total: buy.length ? buy.reduce((n, i) => n + i.price, 0) : null,
    why: why(o, state),
    elsewhere: state.city ? buy.filter((i) => i.city && i.city.toLowerCase() !== state.city.toLowerCase()).map((i) => i.name) : [],
  };
}

/** The garment a try-on opens: the set, else the top, else the first catalog piece. */
function mainGarment(outfit) {
  const catalog = outfit.items.filter((it) => it.source === "catalog");
  return catalog.find((it) => it.slot === "set") || catalog.find((it) => it.slot === "top") || catalog.find((it) => it.slot === "bottom") || catalog[0] || null;
}

function buildActions(outfits) {
  const actions = [];
  outfits.forEach((o, i) => {
    const catalog = o.items.filter((it) => it.source === "catalog");
    const main = mainGarment(o);
    if (main) {
      // Advice only: the client shows a confirm step and the shopper decides in Mirror (consent + Generate happen there).
      actions.push({
        type: "try_on",
        outfitIndex: i,
        lookId: o.id,
        productId: main.productId,
        variantId: main.variantId,
        label: main.name,
        demo: !!main.demo,
        requiresConfirmation: true,
        returnTo: "/stylist",
        garments: catalog
          .filter((it) => ["set", "top", "bottom"].includes(it.slot))
          .map((it) => ({ productId: it.productId, variantId: it.variantId, label: it.name, slot: it.slot, demo: !!it.demo })),
      });
    }
    for (const it of catalog) {
      // Reserving is only offered for real, in-stock catalog rows, and is never executed here.
      if (!it.fallback && it.available === true && it.productId && it.variantId && it.storeId) {
        actions.push({ type: "reserve", outfitIndex: i, lookId: o.id, productId: it.productId, variantId: it.variantId, storeId: it.storeId, label: it.name, requiresConfirmation: true });
      }
    }
  });
  if (outfits.length > 1) actions.push({ type: "compare", outfitIndexes: outfits.map((_, i) => i) });
  const stores = storesOf(outfits);
  if (stores.length) actions.push({ type: "show_stores", stores });
  return actions;
}

function storesOf(outfits) {
  const map = new Map();
  for (const o of outfits) {
    for (const it of o.items) {
      if (it.source !== "catalog" || it.fallback || !it.storeId) continue;
      if (!map.has(it.storeId)) map.set(it.storeId, { storeId: it.storeId, storeName: it.storeName || "Store", productIds: [] });
      map.get(it.storeId).productIds.push(it.productId);
    }
  }
  return [...map.values()];
}

function pickSingles(pool, state, slot, max) {
  const items = composer
    .eligibleItems(pool, state)
    .filter((i) => i.slot === slot)
    .map((i) => ({ i, s: composer.itemScore(i, state, state.colors) }))
    .sort((a, b) => b.s - a.s || a.i.price - b.i.price || a.i.productId.localeCompare(b.i.productId));
  const out = [];
  const colors = new Set();
  for (const { i } of items) {
    if (out.length >= max) break;
    if (!colors.has(i.color)) {
      colors.add(i.color);
      out.push(composer.finalize([i], 0));
    }
  }
  for (const { i } of items) if (out.length < max && !out.some((o) => o.items[0] === i)) out.push(composer.finalize([i], 0));
  return out;
}

const slotMatches = (item, slot) => item.slot === slot || (slot === "top" && item.slot === "set");

function makeAbort(signal) {
  const err = new Error(signal?.reason?.message || "aborted");
  err.name = "AbortError";
  err.code = signal?.reason?.code || "aborted";
  return err;
}

/* ------------------------------ engine ----------------------------- */

const NON_PROVIDER_REASONS = new Set(["ok", "not_needed", "invalid_output", "uncorroborated_reset", "model_unclear", "no_pending_question", "answer_out_of_range", "uncorroborated_answer", "deterministic_explicit"]);

function createEngine({ store = createConversationStore(), llm = createLlm(), catalog, timeoutMs = 25_000, intelligence = null } = {}) {
  const engineName = intelligence ? "intelligence" : "legacy";
  /**
   * chat({ conversationId, message, language, context, owner, scope, clientMessageId, signal, answer })
   *   owner: opaque string for the authenticated user / anonymous client (the route derives it)
   *   scope: { merchantId?, storeId? } optional shop scope; conversations never cross scopes
   *   answer: { questionId, choiceId } optional tapped choice (M10.1, used by the intelligence pipeline)
   */
  async function chat(req) {
    const binding = { owner: req.owner || null, scope: scopeKey(req.scope) };
    const cmid = typeof req.clientMessageId === "string" && CLIENT_MESSAGE_ID_RE.test(req.clientMessageId) ? req.clientMessageId : null;
    const wantedId = typeof req.conversationId === "string" && req.conversationId !== "" ? req.conversationId : null;

    // M10.1: stores with exclusive()/save() (memory with the M10 interface, or Mongo). The conversation is loaded
    // INSIDE the per-conversation lock, so a queued turn always sees the state the previous turn saved.
    if (typeof store.exclusive === "function" && typeof store.save === "function") {
      const work = async () => {
        const resumed = await store.resume(req.conversationId, binding);
        const conv = resumed.conv || (await store.create(binding));
        const notice = req.conversationId != null && req.conversationId !== "" && !resumed.conv ? resumed.reason || "not_found" : null;
        if (cmid && conv.recent.has(cmid)) return conv.recent.get(cmid);
        const prevRev = conv.state.rev;
        const data = await runTurn(conv, req, { notice, cmid });
        if (cmid) {
          conv.recent.set(cmid, data);
          while (conv.recent.size > MAX_RECENT) conv.recent.delete(conv.recent.keys().next().value);
        }
        await store.save(conv, { prevRev });
        return data;
      };
      return wantedId ? store.exclusive(wantedId, work) : work();
    }

    const resumed = await store.resume(req.conversationId, binding);
    const conv = resumed.conv || (await store.create(binding));
    const notice = req.conversationId != null && req.conversationId !== "" && !resumed.conv ? resumed.reason || "not_found" : null;

    // One turn at a time per conversation, so rapid sends cannot interleave edits.
    const run = conv.queue.then(async () => {
      if (cmid && conv.recent.has(cmid)) return conv.recent.get(cmid);
      const data = await runTurn(conv, req, { notice, cmid });
      if (cmid) {
        conv.recent.set(cmid, data);
        while (conv.recent.size > MAX_RECENT) conv.recent.delete(conv.recent.keys().next().value);
      }
      return data;
    });
    conv.queue = run.catch(() => {});
    return run;
  }

  async function runTurn(conv, req, { notice, cmid }) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(Object.assign(new Error("stylist_timeout"), { code: "timeout" })), timeoutMs);
    timer.unref?.();
    const onAbort = () => ctl.abort(req.signal.reason || Object.assign(new Error("aborted"), { code: "aborted" }));
    if (req.signal) {
      if (req.signal.aborted) onAbort();
      else req.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const aborted = new Promise((_, rej) => {
        const fire = () => rej(makeAbort(ctl.signal));
        if (ctl.signal.aborted) fire();
        else ctl.signal.addEventListener("abort", fire, { once: true });
      });
      aborted.catch(() => {});
      const turn = execute(conv, req, ctl.signal, { notice, cmid });
      turn.catch(() => {}); // a turn that lost the race must not surface as an unhandled rejection
      return await Promise.race([turn, aborted]);
    } finally {
      clearTimeout(timer);
      if (req.signal) req.signal.removeEventListener("abort", onAbort);
    }
  }

  async function execute(conv, req, signal, { notice, cmid }) {
    const guard = () => {
      if (signal.aborted) throw makeAbort(signal);
    };
    const prevRev = conv.state.rev;
    const state = structuredClone(conv.state);
    // A message written in Telugu or Devanagari script is answered in that language, whatever the
    // selector says (browser-verified defect: Telugu text got an English reply). Romanised text keeps the selector.
    const rawText = String(req.message || "");
    const scriptLang = /[\u0c00-\u0c7f]/u.test(rawText) ? "te" : /[\u0900-\u097f]/u.test(rawText) ? "hi" : null;
    const lang = scriptLang || (LANGUAGES.includes(req.language) ? req.language : state.language && LANGUAGES.includes(state.language) ? state.language : "en");
    state.language = lang;
    const S = strings(lang);
    const t = S.t;
    const ctx = sanitizeContext(req.context);
    applyContextDefaults(state, ctx);
    let wardrobe = ctx.wardrobe ? ctx.wardrobe : conv.wardrobe;
    const coords = ctx.coords || conv.coords;
    const message = req.message;
    const scope = req.scope && typeof req.scope === "object" ? req.scope : null;

    const meta = { catalog: null, degraded: false, llm: { understanding: false, phrasing: false }, language: lang, engine: engineName, persistence: store.kind || "memory" };
    const ai = { attempted: false, used: false, reason: null };
    const notes = [];
    if (notice) notes.push({ pre: t.newConversation() });
    const outCtx = { conv, state, meta, lang, S, t, message, llm, signal, ai, notes, notice, cmid, prevRev, wardrobe, coords, guard, intel: null };

    // M10.1 intelligence pipeline: interpret -> resolve references -> apply patch -> decide. It either answers
    // natively (redisplay, versions, pending answers, preference proposals...) or hands the legacy flow a
    // validated, already-interpreted request. Legacy mode never enters this block.
    let pre = null;
    if (intelligence) {
      pre = await intelligence.before({ ctx: outCtx, req, helpers: engineHelpers(state) });
      guard();
      outCtx.intel = pre || null;
      // Reply language stays as M9 decided it (script of the message, else the selector). The patch's language
      // is advisory; switching language never resets state or regenerates looks.
      if (pre && pre.respond) return done(outCtx, pre.respond.intent || "clarify", pre.respond);
    }
    let parsed = pre && pre.parsed ? pre.parsed : parseMessage(message);
    if (!(pre && pre.parsed) && parsed.confidence === "low" && llm.enabled && !(state.pendingIntent && parsed.slots.targetIndex)) {
      ai.attempted = true;
      const guess = await llm.understandR({ message, language: lang, signal });
      guard();
      if (guess.value) {
        ai.used = true;
        ai.reason = "ok";
        meta.llm.understanding = true;
        parsed = {
          ...parsed,
          intent: guess.value.intent,
          confidence: "llm",
          slots: { ...guess.value.slots, ...Object.fromEntries(Object.entries(parsed.slots).filter(([, v]) => (Array.isArray(v) ? v.length : v != null))) },
        };
      } else ai.reason = guess.reason;
    }

    let { intent } = parsed;
    let slots = parsed.slots;
    const hadOutfits = state.lastOutfits.length > 0;

    /* "which look?" answered */
    if (state.pendingIntent) {
      const p = state.pendingIntent;
      if (slots.targetIndex && ["clarify", "select", "set_preferences"].includes(intent) && slots.targetIndex <= state.lastOutfits.length) {
        intent = p.intent;
        slots = { ...p.slots, targetIndex: slots.targetIndex };
      }
      state.pendingIntent = null;
    }

    /* off-topic text must not change the shopper's constraints */
    if (intent === "set_preferences") {
      const significant = slots.budget != null || slots.style || slots.colors.length || slots.exclusions.length || slots.time || slots.anyStyle || slots.count || slots.excludeCategories?.length;
      if (!significant && !(hadOutfits || state.occasion)) {
        intent = "clarify";
        slots = { colors: [], exclusions: [] };
      }
    }
    if (intent === "clarify" && parsed.confidence === "low") slots = { colors: [], exclusions: [] };

    /* answering the colour question for "match this shirt" */
    if (state.pending === "anchorColor" && state.anchor && slots.colors.length && intent !== "reset") {
      state.anchor.color = slots.colors[0];
      slots.colors = [];
      intent = "recommend";
      slots.needItem = state.anchor.need;
      slots.matchWith = state.anchor.slot;
    }

    /* colours attach to the garment they describe ("black pant" vs "my navy shirt") */
    let msgAnchorColor = null;
    let needColors = [];
    if (slots.needItem && slots.matchWith) {
      const by = slots.colorFor || {};
      msgAnchorColor = by[slots.matchWith]?.[0] || null;
      needColors = by[slots.needItem] ? [...by[slots.needItem]] : [];
      const grouped = new Set(Object.values(by).flat());
      for (const c of slots.colors) if (!grouped.has(c) && !needColors.includes(c)) needColors.push(c);
      slots.colors = [];
    }

    const pool = (() => {
      let memo = null;
      return async () => {
        if (!memo) {
          memo = await loadPool({ coords, catalog, city: state.city || undefined, scope, signal });
          guard();
          applyPoolMeta(meta, memo);
        }
        return memo;
      };
    })();

    if (intent === "reset") {
      // Everything goes: constraints, looks, pins, wardrobe copy.
      outCtx.state = emptyState();
      outCtx.state.language = lang;
      outCtx.wardrobe = [];
      outCtx.coords = undefined;
      conv.recent.clear();
      return finish(outCtx, { intent, reply: t.reset(), outfits: [], actions: [], needsClarification: false });
    }

    if (intent === "scope") return done(outCtx, intent, { reply: t.scope(), outfits: current(state), actions: [], core: false });
    if (intent === "payment") return done(outCtx, intent, { reply: t.payment(), outfits: current(state), actions: [], core: false });

    // Colours that describe a named garment in an outfit request ("black trousers") belong to that slot only.
    let slotColors = null;
    if (slots.categories?.length && slots.wantsOutfit && slots.colorFor) {
      slotColors = slots.colorFor;
      const grouped = new Set(Object.values(slotColors).flat());
      slots.colors = slots.colors.filter((c) => !grouped.has(c));
    }

    const changed = mergeSlots(state, slots);
    if (slots.count != null && slots.count > MAX_OUTFITS) notes.push({ post: t.capCount({ n: MAX_OUTFITS }) });
    const refine = intent === "set_preferences" && hadOutfits && !state.pending;
    if (state.pending === "style" && (slots.style || slots.anyStyle)) state.pending = null;
    if (state.pending === "occasion" && slots.occasion) state.pending = null;

    // A matching request wants options for ONE piece; otherwise the remembered "N looks" applies.
    const max = slots.count ? Math.min(slots.count, MAX_OUTFITS) : slots.needItem && slots.matchWith ? MAX_OUTFITS : state.count || MAX_OUTFITS;
    const lookLabel = (i) => `${LOOK_WORD[lang]} ${i + 1}`;
    const askWhich = (what) => {
      state.pendingIntent = { intent: what, slots: { ...slots } };
      return done(outCtx, what, {
        reply: t.askLook(),
        outfits: current(state),
        actions: [],
        clarify: { field: "look", options: state.lastOutfits.map((_, i) => ({ value: String(i + 1), label: lookLabel(i) })) },
      });
    };
    /** Resolve "the second one" / "it" / "this" against the ordered looks. */
    const resolveLook = () => {
      const n = state.lastOutfits.length;
      if (!n) return { none: true };
      if (slots.targetIndex) return slots.targetIndex <= n ? { index: slots.targetIndex - 1 } : { bad: true };
      if (state.selectedOutfit != null && state.selectedOutfit < n) return { index: state.selectedOutfit };
      if (n === 1) return { index: 0 };
      return { ask: true };
    };
    /** Like resolveLook, but for a request about one PIECE: only looks that hold it count ("why this shirt?" with one shirt look). */
    const resolveLookFor = (slot) => {
      const r = resolveLook();
      if (!r.ask || !slot) return r;
      const holds = state.lastOutfits.map((o, k) => (o.items.some((x) => x.slot === slot && x.source !== "suggestion") ? k : -1)).filter((k) => k >= 0);
      if (holds.length === 1) return { index: holds[0] };
      if (holds.length === 0) return { missing: true };
      return r;
    };
    const pinnedIdsOf = (outfit) => new Set(state.pins[outfit.id] || []);
    const dupSigs = (except) => new Set(state.lastOutfits.filter((_, k) => k !== except).map((o) => composer.mainSig(o)));
    /** Disclose when an edit moved pieces to another city than the look (or the shopper) was in. */
    const noteMoved = (before, after) => {
      const home = state.city || composer.soleCityOf(before.items);
      if (!home) return;
      const had = new Set(before.items.map((x) => x.productId));
      const names = after.items.filter((x) => !x.owned && x.source !== "wardrobe" && !x.fallback && x.city && !had.has(x.productId) && x.city.toLowerCase() !== home.toLowerCase()).map((x) => x.name);
      if (names.length) notes.push({ post: t.elsewhere({ city: home, names }) });
    };

    switch (intent) {
      case "select": {
        const i = slots.targetIndex ? slots.targetIndex - 1 : -1;
        if (i < 0 || i >= state.lastOutfits.length) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        state.selectedOutfit = i;
        return done(outCtx, intent, { reply: t.selected({ n: i + 1 }), outfits: current(state), selected: i });
      }
      case "keep": {
        const r = resolveLook();
        if (r.none) return done(outCtx, intent, { reply: t.keepNone(), outfits: [] });
        if (r.ask) return askWhich(intent);
        if (r.bad) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        const outfit = state.lastOutfits[r.index];
        const pins = pinSlots(state, outfit, slots.keep || []);
        state.selectedOutfit = r.index;
        if (!pins.length) return done(outCtx, intent, { reply: t.noSlotInLook({ slot: slots.keep?.[0] || "top" }), outfits: current(state), selected: r.index });
        return done(outCtx, intent, { reply: t.kept({ n: r.index + 1, slots: pins }), outfits: current(state), selected: r.index });
      }
      case "try_on": {
        const r = resolveLook();
        if (r.none) return done(outCtx, intent, { reply: t.tryOnNone(), outfits: [] });
        if (r.ask) return askWhich(intent);
        if (r.bad) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        const i = r.index;
        state.selectedOutfit = i;
        const out = current(state);
        const acts = buildActions(out).filter((a) => a.type === "try_on" && a.outfitIndex === i);
        if (!acts.length) return done(outCtx, intent, { reply: t.tryOnNone(), outfits: out });
        state.chosen = { lookId: acts[0].lookId, productId: acts[0].productId, variantId: acts[0].variantId || null };
        return done(outCtx, intent, { reply: t.tryOn({ n: i + 1, name: acts[0].label }), outfits: out, actions: acts, selected: i });
      }
      case "show_stores": {
        const out = current(state);
        if (!out.length) return done(outCtx, intent, { reply: t.storesNone(), outfits: [] });
        const sel = state.selectedOutfit != null ? [out[state.selectedOutfit]] : out;
        const demo = sel.every((o) => o.items.filter((i) => i.source === "catalog").every((i) => i.fallback));
        const stores = storesOf(sel);
        if (!stores.length && !demo) return done(outCtx, intent, { reply: t.storesNone(), outfits: out });
        return done(outCtx, intent, { reply: t.stores({ stores, demo }), outfits: out, actions: stores.length ? [{ type: "show_stores", stores }] : [] });
      }
      case "compare": {
        const out = current(state);
        if (out.length < 2) return done(outCtx, intent, { reply: t.compareNeed(), outfits: out });
        const rows = out.map((o, k) => ({
          n: k + 1,
          total: o.total || 0,
          pieces: o.items.length,
          colors: [...new Set(o.items.map((i) => S.colorName(i.color)).filter(Boolean))].join(", "),
        }));
        const diff = rows[0].total - rows[1].total;
        const reply = `${t.compare({ rows })}${diff ? t.compareDiff({ a: 1, b: 2, diff }) : ""}`;
        return done(outCtx, intent, { reply, outfits: out, actions: [{ type: "compare", outfitIndexes: out.map((_, k) => k) }] });
      }
      case "explain": {
        const r = resolveLookFor(slots.targetSlot);
        if (r.none) return done(outCtx, intent, { reply: t.noOutfit(), outfits: [] });
        if (r.missing) return done(outCtx, intent, { reply: t.noLookHas({ slot: slots.targetSlot }), outfits: current(state) });
        if (r.ask) return askWhich(intent);
        if (r.bad) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        const i = r.index;
        const o = current(state)[i];
        state.selectedOutfit = i;
        if (slots.targetSlot) {
          // Item-level: explain THAT piece from its verified catalog attributes.
          const raw = state.lastOutfits[i];
          const item = raw.items.find((x) => slotMatches(x, slots.targetSlot));
          if (!item) return done(outCtx, intent, { reply: t.noSlotInLook({ slot: slots.targetSlot }), outfits: current(state), selected: i });
          const facts = [];
          if (item.source !== "suggestion" && !(item.owned || item.source === "wardrobe")) facts.push(t.factItem({ color: item.color, price: item.owned || item.source === "wardrobe" ? null : item.price, store: item.storeName && !item.fallback ? item.storeName : null }));
          const partner = raw.items.find((x) => x !== item && ["top", "bottom"].includes(x.slot) && ["top", "bottom"].includes(item.slot) && x.slot !== item.slot);
          if (partner?.color && item.color) facts.push(t.factPair(pairFact(item.color, partner.color)));
          const style = composer.effectiveStyle(state);
          if (style && item.styles?.includes(style)) facts.push(t.factStyle({ style, occasion: item.occasions?.includes(state.occasion) ? state.occasion : null }));
          if (o.total != null) facts.push(t.factBudget({ total: o.total, budget: state.budget }));
          let alt = null;
          if (!(item.owned || item.source === "wardrobe") && item.productId) {
            const pr = await pool();
            const res = composer.swapItem(raw, item.slot, pr.items, state, { excludeIds: new Set([item.productId]) });
            if (res.changed) alt = res.to;
          }
          const text = t.explainItem({ n: i + 1, name: item.name, facts: facts.filter(Boolean), alt });
          return done(outCtx, intent, { reply: text, outfits: current(state), selected: i, core: false });
        }
        const w = o.why;
        const facts = [];
        if (w.pair) facts.push(t.factPair(w.pair));
        if (w.style && w.styleMatch) facts.push(t.factStyle({ style: w.style, occasion: w.occasionMatch ? w.occasion : null }));
        if (o.total != null) facts.push(t.factBudget({ total: o.total, budget: state.budget }));
        const second = state.lastOutfits.length > 1 ? (i === 0 ? 2 : 1) : null;
        return done(outCtx, intent, { reply: t.explain({ n: i + 1, title: o.title, facts, second }), outfits: current(state), selected: i });
      }
      case "reserve": {
        const r = resolveLook();
        if (r.none) return done(outCtx, intent, { reply: t.reserveNone(), outfits: [] });
        if (r.ask) return askWhich(intent);
        if (r.bad) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        const i = r.index;
        state.selectedOutfit = i;
        const out = current(state);
        // Only the Reserve ACTION is returned: the shopper must confirm it in the card, nothing is reserved here.
        const acts = buildActions(out).filter((a) => a.type === "reserve" && a.outfitIndex === i);
        if (!acts.length) return done(outCtx, intent, { reply: t.reserveNone(), outfits: out, selected: i, core: false });
        return done(outCtx, intent, { reply: t.reserveAsk({ n: i + 1, names: acts.map((a) => a.label) }), outfits: out, actions: acts, selected: i, core: false });
      }
      case "add_extra": {
        if (!state.lastOutfits.length) {
          intent = "recommend"; // nothing on screen to add to: treat it as a request for those pieces
          break;
        }
        const pr = await pool();
        const eligible = composer.eligibleItems(pr.items, { ...state, budget: Infinity });
        const targets = slots.targetIndex ? [slots.targetIndex - 1] : state.selectedOutfit != null ? [state.selectedOutfit] : state.lastOutfits.map((_, k) => k);
        if (targets.some((k) => k < 0 || k >= state.lastOutfits.length)) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        const added = [];
        const noRoom = [];
        const already = [];
        const unstocked = new Set();
        for (const key of slots.categories) {
          if (!pr.items.some((it) => C.matches(it, key) && it.available !== false)) {
            unstocked.add(key);
            continue;
          }
          for (const k of targets) {
            const look = state.lastOutfits[k];
            if (look.items.some((x) => C.matches(x, key))) {
              already.push(k + 1);
              continue;
            }
            const g = look.gender && look.gender !== "unisex" ? look.gender : state.gender;
            const cands = eligible.filter((it) => C.matches(it, key) && composer.compat(g || "unisex", it.gender));
            const fits = cands.filter((it) => state.budget == null || look.total + it.price <= state.budget);
            if (!fits.length) {
              if (cands.length) noRoom.push({ n: k + 1, key });
              else unstocked.add(key);
              continue;
            }
            const home = state.city || composer.soleCityOf(look.items);
            const near = fits.filter((it) => !it.city || !home || it.city.toLowerCase() === home.toLowerCase());
            const pickFrom = near.length ? near : fits;
            const main = look.items.find((x) => x.slot === "top" || x.slot === "set") || look.items[0];
            const best = pickFrom
              .map((it) => ({ it, sc: composer.itemScore(it, state, []) + composer.harmony(main.color, it.color) }))
              .sort((a, b) => b.sc - a.sc || a.it.price - b.it.price || a.it.productId.localeCompare(b.it.productId))[0].it;
            const next = composer.finalize([...look.items, { ...best, optional: true }], look.score);
            next.id = look.id;
            state.lastOutfits[k] = next;
            state.shownIds.push(best.productId);
            added.push({ n: k + 1, name: best.name, price: best.price, total: next.total, city: best.city });
            if (home && best.city && best.city.toLowerCase() !== home.toLowerCase()) notes.push({ post: t.elsewhere({ city: home, names: [best.name] }) });
          }
        }
        const parts = [];
        if (added.length) parts.push(t.addedExtra({ parts: added }));
        if (noRoom.length) parts.push(t.addNoRoom({ ns: [...new Set(noRoom.map((x) => x.n))], budget: state.budget }));
        if (!added.length && already.length) parts.push(t.addHas({ ns: [...new Set(already)] }));
        if (unstocked.size) parts.push(t.noCategory({ names: [...unstocked].map((k) => C.label(k, lang)), gender: null }));
        return done(outCtx, intent, { reply: parts.join(" ") || t.clarify(), outfits: current(state), selected: state.selectedOutfit, changedIndex: added[0] ? added[0].n - 1 : undefined, core: false });
      }
      case "use_wardrobe": {
        if (!wardrobe.length) {
          const status = ctx.wardrobeStatus;
          const reply = status === "signed_out" ? t.wardrobeSignedOut() : status === "error" ? t.wardrobeError() : t.wardrobeEmpty();
          return done(outCtx, intent, { reply, outfits: [], needsWardrobe: status !== "signed_out" && status !== "error" ? "empty" : status });
        }
        const { outfits, missing } = composeFromWardrobe(wardrobe, state, max);
        if (!outfits.length) return done(outCtx, intent, { reply: t.wardrobeEmpty(), outfits: [] });
        state.wardrobeScope = true;
        setBoard(state, outfits);
        const lines = outfits.map((o, k) => t.line({ i: k + 1, outfit: { title: o.title, total: 0 } }));
        const reply = [t.wardrobeDone({ n: outfits.length }), missing.length ? t.wardrobeMissing({ slots: missing }) : "", ...lines].filter(Boolean).join(" ");
        return done(outCtx, intent, { reply, outfits: current(state), core: false });
      }
      case "make_cheaper":
      case "change_item":
      case "another_color": {
        if (intent === "make_cheaper" && slots.budget != null) break; // explicit new budget: recompute everything below
        if (!state.lastOutfits.length) {
          if (state.occasion || state.style) break; // enough to recommend
          if (intent === "make_cheaper") {
            state.pending = "occasion";
            return done(outCtx, intent, { reply: t.cheaperNoOutfit(), outfits: [], clarify: { field: "occasion" } });
          }
          return done(outCtx, intent, { reply: t.noOutfit(), outfits: [] });
        }
        const r = resolveLook();
        if (r.ask) return askWhich(intent);
        if (r.bad || r.none) return done(outCtx, intent, { reply: t.selectNone(), outfits: current(state) });
        const i = r.index;
        const outfit = state.lastOutfits[i];
        const publicBefore = current(state)[i];
        const allOwned = outfit.items.every((x) => x.source === "wardrobe" || x.owned || x.source === "suggestion");
        if (allOwned) return done(outCtx, intent, { reply: t.changeOwned({ slot: slots.targetSlot || "top" }), outfits: current(state), selected: i, core: false });
        const pr = await pool();
        const poolItems = pr.items;
        // "keep the shirt": remember it for this look, then never touch it while editing.
        pinSlots(state, outfit, slots.keep || []);
        if (intent === "make_cheaper") {
          const pinnedIds = pinnedIdsOf(outfit);
          const keptSlots = [...new Set(outfit.items.filter((x) => pinnedIds.has(x.productId)).map((x) => (x.slot === "set" ? "top" : x.slot)))];
          const res = composer.cheaperOutfit(outfit, poolItems, state, { pinnedIds, avoidSigs: dupSigs(i) });
          if (!res) {
            state.selectedOutfit = i;
            const reply = keptSlots.length ? t.cheaperPinned({ n: i + 1, total: publicBefore.total, kept: keptSlots }) : t.cheaperNone({ n: i + 1, total: publicBefore.total });
            return done(outCtx, intent, { reply, outfits: current(state), selected: i, core: false });
          }
          noteMoved(outfit, res.outfit);
          res.outfit.id = outfit.id;
          state.lastOutfits[i] = res.outfit;
          state.selectedOutfit = i;
          const after = current(state)[i];
          const noteTexts = [res.note].filter(Boolean).map((n) =>
            n.type === "swap" ? t.noteSwap({ slot: n.slot, from: n.from.name, to: n.to.name }) : n.type === "remove" ? t.noteRemove({ slot: n.slot, from: n.from.name }) : t.noteRecompose(),
          );
          return done(outCtx, intent, { reply: t.cheaperDone({ n: i + 1, from: publicBefore.total, to: after.total, notes: noteTexts, kept: keptSlots }), outfits: current(state), selected: i, changedIndex: i });
        }
        if (intent === "change_item") {
          const slot = slots.targetSlot || "top";
          // An explicit "change the shirt" overrides an earlier "keep the shirt".
          const target = outfit.items.find((x) => slotMatches(x, slot));
          const pinned = pinnedIdsOf(outfit);
          if (target && pinned.has(target.productId)) {
            state.pins[outfit.id] = (state.pins[outfit.id] || []).filter((id) => id !== target.productId);
          }
          const res = composer.swapItem(outfit, slot, poolItems, state, { excludeIds: new Set(state.shownIds), pinnedIds: pinnedIdsOf(outfit), avoidSigs: dupSigs(i) });
          if (!res.changed) return done(outCtx, intent, { reply: res.reason === "owned" ? t.changeOwned({ slot }) : t.changeNone({ slot }), outfits: current(state), selected: i, core: false });
          noteMoved(outfit, res.outfit);
          res.outfit.id = outfit.id;
          state.lastOutfits[i] = res.outfit;
          state.selectedOutfit = i;
          state.shownIds.push(res.to.productId);
          return done(outCtx, intent, { reply: t.changeDone({ n: i + 1, slot: res.slot, from: res.from?.name, to: res.to, total: current(state)[i].total }), outfits: current(state), selected: i, changedIndex: i });
        }
        // another_color
        const mainSlot = outfit.items.some((x) => x.slot === "set") ? "set" : "top";
        const mainItem = outfit.items.find((x) => x.slot === mainSlot);
        const prefs = slots.colors;
        const res = composer.swapItem(outfit, mainSlot, poolItems, state, { avoidColors: mainItem?.color && !prefs.length ? [mainItem.color] : [], preferColors: prefs, pinnedIds: pinnedIdsOf(outfit), avoidSigs: dupSigs(i) });
        if (!res.changed || (prefs.length && !prefs.includes(res.to.color))) {
          return done(outCtx, intent, { reply: res.reason === "owned" ? t.changeOwned({ slot: mainSlot }) : t.changeNone({ slot: mainSlot }), outfits: current(state), selected: i, core: false });
        }
        let next = res.outfit;
        const bottom = next.items.find((x) => x.slot === "bottom");
        if (bottom && composer.harmony(res.to.color, bottom.color) < 1) {
          const b2 = composer.swapItem(next, "bottom", poolItems, state, { pinnedIds: pinnedIdsOf(outfit) });
          if (b2.changed && composer.harmony(res.to.color, b2.to.color) >= 1) next = b2.outfit;
        }
        noteMoved(outfit, next);
        next.id = outfit.id;
        state.lastOutfits[i] = next;
        state.selectedOutfit = i;
        return done(outCtx, intent, { reply: t.colorDone({ n: i + 1, color: S.colorName(res.to.color), to: res.to, total: current(state)[i].total }), outfits: current(state), selected: i, changedIndex: i });
      }
      case "set_preferences": {
        const ex = slots.excludeCategories || [];
        const onlyExclusion = ex.length && hadOutfits && slots.budget == null && !slots.style && !slots.colors.length && !slots.time && !slots.count && !slots.categories?.length;
        if (onlyExclusion) {
          // "no tie please": take the optional piece out of the looks on screen and keep it out from now on.
          const mainHit = state.lastOutfits.some((o) => o.items.some((x) => !x.optional && C.matchesAny(x, ex)));
          if (!mainHit) {
            const ns = [];
            state.lastOutfits = state.lastOutfits.map((o, k) => {
              const keep = o.items.filter((x) => !(x.optional && C.matchesAny(x, ex)));
              if (keep.length === o.items.length) return o;
              const n = composer.finalize(keep, o.score);
              n.id = o.id;
              ns.push({ n: k + 1, total: n.total });
              return n;
            });
            const label = ex.map((k) => C.label(k, lang)).join(", ");
            const reply = ns.length ? t.removedExtra({ label, parts: ns }) : t.removeNone({ label });
            return done(outCtx, intent, { reply, outfits: current(state), changedIndex: ns[0] ? ns[0].n - 1 : undefined, core: false });
          }
        }
        break;
      }
      case "clarify": {
        if (!changed.length && !slots.anyStyle) {
          return done(outCtx, intent, { reply: t.clarify(), outfits: current(state), clarify: state.occasion ? undefined : { field: "occasion" } });
        }
        break;
      }
      default:
        break;
    }

    /* ---- recommend / set_preferences / refine ---- */
    const needItem = slots.needItem;
    const matchWith = slots.matchWith;
    const isMatch = !!needItem && !!matchWith;

    // A budget is about purchases: leave "only my wardrobe" (owned pieces have no price) and say so.
    if (state.wardrobeScope && slots.budget != null && !isMatch) {
      state.wardrobeScope = false;
      notes.push({ pre: t.wardrobeScopeOff() });
    }

    if (isMatch) {
      const owned = (color) => ({
        slot: matchWith,
        item: { slot: matchWith, name: t.ownedItem({ color, slot: matchWith }), color, source: "wardrobe", owned: true, price: 0, gender: "unisex", styles: [], occasions: [] },
      });
      let anchor = null;
      if (msgAnchorColor) {
        state.anchor = { slot: matchWith, need: needItem, color: msgAnchorColor };
        anchor = owned(msgAnchorColor);
      } else if (state.anchor?.color && state.anchor.slot === matchWith) {
        anchor = owned(state.anchor.color);
      } else if (state.lastOutfits.length) {
        // Only looks that actually contain the referenced garment can be "this shirt". None: ask for the
        // garment's colour instead of "which look?"; exactly one: use it (browser-verified defect, M9).
        const holds = state.lastOutfits.map((o, i) => (o.items.some((x) => x.slot === matchWith && x.source !== "suggestion") ? i : -1)).filter((i) => i >= 0);
        let r = resolveLook();
        if (r.ask && holds.length === 1) r = { index: holds[0] };
        if (r.ask && holds.length === 0) r = { index: null };
        if (r.ask) return askWhich(intent);
        const o = r.index != null ? state.lastOutfits[r.index] : null;
        const it = o?.items.find((x) => x.slot === matchWith || (matchWith === "top" && x.slot === "set"));
        if (it && it.slot === "set") return done(outCtx, intent, { reply: t.setComplete(), outfits: current(state), selected: r.index });
        if (it && it.source !== "suggestion") {
          anchor = { slot: matchWith, item: { ...it, anchorItem: true } };
          state.selectedOutfit = r.index;
        }
      }
      if (!anchor) {
        state.anchor = { slot: matchWith, need: needItem, color: null };
        state.pending = "anchorColor";
        return done(outCtx, intent, { reply: t.askAnchorColor({ slot: matchWith }), outfits: current(state), clarify: { field: "anchorColor", options: Object.keys(COLORS).slice(0, 8).map((c) => ({ value: c, label: S.colorName(c) })) } });
      }
      const poolRes = await pool();
      const { outfits, relaxed, cheapest, cheapestItem } = composer.compose(poolRes.items, state, { max, anchor, needColors, noExtras: true });
      return deliver(outCtx, intent, { outfits, relaxed, cheapest, cheapestItem, poolRes, noBudget: state.budget == null });
    }

    // Anything that is not a match request drops a previous anchor.
    state.anchor = null;
    if (state.pending === "anchorColor") state.pending = null;

    // A named category ("sherwani", "a saree instead", "shirts only", "jeans") is a hard filter, answered from facts.
    if (slots.categories?.length && ["recommend", "set_preferences", "clarify"].includes(intent) && !state.wardrobeScope) {
      state.pending = null;
      return categoryFlow(outCtx, intent, { slots, max, slotColors, poolRes: await pool() });
    }
    if (slots.categories?.length && state.wardrobeScope) {
      state.wardrobeScope = false;
      notes.push({ pre: t.wardrobeScopeOff() });
      state.pending = null;
      return categoryFlow(outCtx, intent, { slots, max, slotColors, poolRes: await pool() });
    }

    // Truthful answer when nothing in the catalog is under the stated budget (no occasion needed).
    if (slots.budget != null && (intent === "recommend" || intent === "set_preferences" || intent === "clarify") && !state.wardrobeScope) {
      const pr = await pool();
      const elig = composer.eligibleItems(pr.items, { ...state, budget: Infinity });
      if (elig.length) {
        const cheapestItem = elig.reduce((m, i) => (i.price < m.price ? i : m), elig[0]);
        if (cheapestItem.price > state.budget) {
          return done(outCtx, intent, { reply: t.noneUnder({ budget: state.budget, name: cheapestItem.name, price: cheapestItem.price }), outfits: [], demoNote: demoNoteOf(pr, t) });
        }
      }
    }

    const hasBasis = state.occasion || state.style || needItem || state.colors.length || hadOutfits;
    if (!hasBasis) {
      state.pending = "occasion";
      if (intent === "set_preferences" || intent === "clarify") {
        const reply = slots.budget != null ? `${t.budgetOnly({ budget: slots.budget })} ${t.needOccasion()}` : t.needOccasion();
        return done(outCtx, intent, { reply, outfits: current(state), clarify: { field: "occasion" } });
      }
      return done(outCtx, intent, { reply: t.needOccasion(), outfits: current(state), clarify: { field: "occasion" } });
    }

    // Wardrobe-only mode keeps answering from owned pieces.
    if (state.wardrobeScope && wardrobe.length && !needItem) {
      const { outfits, missing } = composeFromWardrobe(wardrobe, state, max);
      if (outfits.length) {
        setBoard(state, outfits);
        const lines = outfits.map((o, k) => t.line({ i: k + 1, outfit: { title: o.title, total: 0 } }));
        const reply = [t.wardrobeDone({ n: outfits.length }), missing.length ? t.wardrobeMissing({ slots: missing }) : "", ...lines].filter(Boolean).join(" ");
        return done(outCtx, intent, { reply, outfits: current(state), core: false });
      }
    }

    // Ask the one question that changes the choice, once, and never after looks are on screen
    // or when the shopper has already said how many looks they want.
    if (!state.style && ASK_STYLE_OCCASIONS.has(state.occasion) && !state.askedStyle && !slots.anyStyle && !needItem && !hadOutfits && !state.count) {
      if (state.budget != null) {
        // Never ask a question whose answer cannot matter: say so first when no look at all fits the budget.
        const pr = await pool();
        const probe = composer.compose(pr.items, { ...state, style: null, occasion: null }, { max: 1 });
        if (!probe.outfits.length) {
          state.pending = null;
          return deliver(outCtx, intent, { outfits: [], relaxed: [], cheapest: probe.cheapest, cheapestItem: probe.cheapestItem, poolRes: pr, noBudget: false });
        }
      }
      state.pending = "style";
      state.askedStyle = true;
      return done(outCtx, intent, {
        reply: t.askStyle({ occasion: state.occasion, city: state.city }),
        outfits: current(state),
        clarify: { field: "style", options: styleOptions(lang) },
      });
    }
    state.pending = null;

    const poolRes = await pool();
    if (needItem && !state.occasion && !state.style) {
      const outfits = pickSingles(poolRes.items, state, needItem, max);
      return deliver(outCtx, intent, { outfits, relaxed: [], cheapest: null, poolRes, noBudget: state.budget == null, singles: true });
    }
    const exclude = slots.more ? new Set(state.shownIds) : undefined;
    const wantAccessory = !!slots.needItem && slots.needItem === "accessory";
    let res = composer.compose(poolRes.items, state, { max, excludeMainIds: exclude, wantAccessory });
    if (slots.more && !res.outfits.length) res = composer.compose(poolRes.items, state, { max, wantAccessory });
    return deliver(outCtx, intent, { ...res, poolRes, noBudget: state.budget == null, refine });
  }

  function current(state) {
    return state.lastOutfits.map((o, i) => publicOutfit(o, state, i));
  }

  /** Remember pieces to keep in this look; returns the slots that were pinned. */
  function pinSlots(state, outfit, slotList) {
    const out = [];
    for (const slot of slotList) {
      const it = outfit.items.find((x) => slotMatches(x, slot) && (x.productId || x.wardrobeId));
      if (!it || !it.productId) continue;
      const list = (state.pins[outfit.id] = state.pins[outfit.id] || []);
      if (!list.includes(it.productId)) list.push(it.productId);
      out.push(it.slot === "set" ? "top" : it.slot);
    }
    return out;
  }

  function setBoard(state, outfits) {
    // An unchanged look keeps its id across a recompute; anything new gets the next id.
    const sig = (o) => o.items.map(itemKey).filter(Boolean).sort().join("|");
    const prev = new Map(state.lastOutfits.map((o) => [sig(o), o.id]));
    const used = new Set();
    for (const o of outfits) {
      const old = prev.get(sig(o));
      if (old && !used.has(old) && sig(o)) {
        o.id = old;
        used.add(old);
      } else o.id = `L${state.nextLookId++}`;
    }
    state.lastOutfits = outfits;
    state.selectedOutfit = null;
    state.chosen = null;
    state.pins = {};
    for (const o of outfits) for (const it of o.items) if (it.productId) state.shownIds.push(it.productId);
    state.shownIds = state.shownIds.slice(-60);
  }

  function applyPoolMeta(meta, poolRes) {
    meta.catalog = poolRes.source;
    meta.degraded = poolRes.degraded;
  }

  function demoNoteOf(poolRes, t) {
    return poolRes.source === "demo" ? (poolRes.degraded ? t.demoDown() : t.demo()) : null;
  }

  function deliver(ctx, intent, { outfits, relaxed, cheapest, cheapestItem, poolRes, noBudget, singles, lead = [] }) {
    const { state, t } = ctx;
    const demo = poolRes.source === "demo";
    if (!outfits.length) {
      const item = cheapestItem || (poolRes.items.length ? poolRes.items.reduce((m, i) => (i.price < m.price ? i : m), poolRes.items[0]) : null);
      const reply =
        state.budget && item && item.price > state.budget
          ? t.noneUnder({ budget: state.budget, name: item.name, price: item.price })
          : t.noMatch({ budget: state.budget, cheapest, empty: !poolRes.items.length });
      return done(ctx, intent, { reply, outfits: [], demoNote: demo ? (poolRes.degraded ? t.demoDown() : t.demo()) : null });
    }
    setBoard(state, outfits);
    const notes = [];
    if (relaxed.includes("style")) notes.push(t.relaxedStyle());
    if (relaxed.includes("colors")) notes.push(t.relaxedColors());
    if (relaxed.includes("occasion")) notes.push(t.relaxedOccasion());
    // Disclose when nothing on screen is actually labelled for the shopper's gender (the catalog marks it unisex).
    if (state.gender && !outfits.some((o) => o.items.some((i) => i.gender === state.gender))) notes.push(t.genderUnisex({ gender: state.gender }));
    const pub = current(state);
    const lines = pub.map((o, k) => {
      const extras = o.items.filter((i) => i.optional && i.source === "catalog").map((i) => ({ slot: i.slot, price: i.price }));
      return t.line({ i: k + 1, outfit: o, extras });
    });
    const elsewhere = [...new Set(pub.flatMap((o) => o.elsewhere))];
    if (state.city && elsewhere.length) notes.push(t.elsewhere({ city: state.city, names: elsewhere }));
    const intro = singles
      ? t.intro({ n: outfits.length, budget: state.budget, occasion: null, city: null, noBudget })
      : t.intro({ n: outfits.length, budget: state.budget, occasion: state.occasion, city: state.city, noBudget, each: state.each || outfits.length > 1, time: state.time });
    return done(ctx, intent, {
      reply: [...lead, intro, ...lines].join(" "),
      core: lead.length ? false : intro,
      outfits: pub,
      notes,
      demoNote: demo ? (poolRes.degraded ? t.demoDown() : t.demo()) : null,
    });
  }

  /**
   * "sherwani under 20000", "a saree instead", "show trousers only", "jeans", "shoes and a jacket":
   * the named category is a HARD filter. Pieces are chosen in code; if the category is not stocked (for
   * this gender) or nothing fits the budget the reply says so with the real cheapest price, and the
   * closest real alternative (if any) is shown and labelled as such. Every relaxation is disclosed.
   */
  async function categoryFlow(ctx, intent, { slots, max, slotColors, poolRes }) {
    const { state, t, lang } = ctx;
    const keys = slots.categories;
    const items = poolRes.items;
    // Colours named in THIS message steer the pieces; an earlier "black pants" must not dead-end "shirt and trousers".
    const view = { ...state, colors: slots.colors?.length ? [...slots.colors] : [] };
    const eligible = composer.eligibleItems(items, { ...state, budget: Infinity });
    const budget = state.budget ?? Infinity;
    const style = composer.effectiveStyle(state);
    const strictOcc = (it) => !(it.casualWear && ["wedding", "reception", "sangeet", "mehendi", "festival", "puja", "office", "interview"].includes(state.occasion));
    const stylePred = (it) => !style || it.family === "neutral" || !it.styles?.length || it.styles.includes(style);
    const relaxed = new Set();

    const status = keys.map((k) => {
      const all = items.filter((it) => C.matches(it, k) && it.available !== false);
      const ok = eligible.filter((it) => C.matches(it, k));
      return { key: k, all, ok, fit: ok.filter((it) => it.price <= budget) };
    });
    const unstocked = status.filter((x) => !x.all.length);
    const wrongGender = status.filter((x) => x.all.length && !x.ok.length);
    const over = status.filter((x) => x.ok.length && !x.fit.length);
    const live = status.filter((x) => x.fit.length);
    const lead = [];
    if (unstocked.length) lead.push(t.noCategory({ names: unstocked.map((x) => C.label(x.key, lang)), gender: null }));
    if (wrongGender.length) lead.push(t.noCategory({ names: wrongGender.map((x) => C.label(x.key, lang)), gender: state.gender }));
    for (const x of over) {
      const cheapest = x.ok.reduce((m, i) => (i.price < m.price ? i : m), x.ok[0]);
      lead.push(t.noCategoryUnder({ label: C.label(x.key, lang), budget: state.budget, name: cheapest.name, price: cheapest.price }));
    }

    let outfits = [];
    const covered = new Set(keys.flatMap((k) => C.get(k).slots));
    const outfitMode = !slots.only && (slots.wantsOutfit || (covered.has("top") && covered.has("bottom")));
    if (live.length && outfitMode) {
      const res = composer.compose(items, view, { max, cats: live.map((x) => x.key), slotColors: slotColors || undefined });
      outfits = res.outfits;
      for (const f of res.relaxed) relaxed.add(f);
      // A requested extra that did not fit (budget / stock) is said, not silently dropped.
      for (const x of live) {
        if (!C.isExtraCategory(x.key)) continue;
        const lacking = outfits.map((o, k) => (o.items.some((i) => C.matches(i, x.key)) ? 0 : k + 1)).filter(Boolean);
        if (lacking.length) lead.push(t.addNoRoom({ ns: lacking, budget: state.budget }));
      }
    } else if (live.length) {
      const per = Math.max(1, Math.ceil(max / live.length));
      const pref = view.colors;
      const used = new Set();
      for (const x of live) {
        let cands = x.fit;
        const strict = cands.filter(strictOcc);
        if (strict.length) cands = strict;
        else relaxed.add("occasion");
        const styled = cands.filter(stylePred);
        if (styled.length) cands = styled;
        else if (style) relaxed.add("style");
        const home = state.city;
        if (home) {
          const near = cands.filter((it) => composer.cityState(it, home) !== "out");
          if (near.length) cands = near;
        }
        if (pref.length) {
          const hit = cands.filter((it) => pref.includes(it.color));
          if (hit.length) cands = hit;
          else relaxed.add("colors");
        }
        const ranked = cands
          .map((it) => ({ it, sc: composer.itemScore(it, view, pref) }))
          .sort((a, b) => b.sc - a.sc || a.it.price - b.it.price || a.it.productId.localeCompare(b.it.productId))
          .map((r) => r.it);
        const picked = [];
        const colors = new Set();
        for (const it of ranked) if (picked.length < per && !colors.has(it.color)) (colors.add(it.color), picked.push(it));
        for (const it of ranked) if (picked.length < per && !picked.includes(it)) picked.push(it);
        for (const it of picked) if (!used.has(it.productId)) (used.add(it.productId), outfits.push(composer.finalize([it], 0)));
      }
      outfits = outfits.slice(0, max);
    }

    // The closest real alternative to what the catalog does not stock, shown AND labelled as an alternative.
    const closest = [];
    for (const x of [...unstocked, ...wrongGender]) {
      const near = C.closestItems(x.key, eligible).filter((it) => it.price <= budget && !outfits.some((o) => o.items[0].productId === it.productId));
      const take = near.slice(0, Math.max(0, Math.min(2, max - outfits.length)));
      if (take.length) {
        closest.push({ label: C.label(x.key, lang), looks: take.map((_, j) => outfits.length + j + 1), names: take.map((it) => it.name) });
        for (const it of take) outfits.push(composer.finalize([it], 0));
      }
    }
    for (const c of closest) lead.push(t.closestTo(c));

    if (!outfits.length) {
      state.pending = null;
      return done(ctx, intent, { reply: lead.join(" ") || t.noMatch({ budget: state.budget, cheapest: null, empty: !items.length }), outfits: [], demoNote: poolRes.source === "demo" ? (poolRes.degraded ? t.demoDown() : t.demo()) : null, core: false });
    }

    // "a saree instead" with a look focused replaces just that look.
    const sel = state.selectedOutfit;
    const others = new Set(state.lastOutfits.filter((_, k) => k !== sel).map((x) => composer.mainSig(x)));
    const fresh = outfits.find((x) => !others.has(composer.mainSig(x)));
    if (slots.instead && sel != null && state.lastOutfits[sel] && fresh) {
      const o = fresh;
      o.id = state.lastOutfits[sel].id;
      state.lastOutfits[sel] = o;
      state.pins[o.id] = [];
      state.shownIds.push(...o.items.map((i) => i.productId).filter(Boolean));
      return done(ctx, intent, { reply: [...lead, t.replacedLook({ n: sel + 1, title: current(state)[sel].title, total: current(state)[sel].total })].join(" "), outfits: current(state), selected: sel, changedIndex: sel, core: false });
    }
    return deliver(ctx, intent, { outfits, relaxed: [...relaxed], cheapest: null, poolRes, noBudget: state.budget == null, lead });
  }

  /** Assemble the response, optionally phrase the core text with the LLM (validated), record history. */
  async function done(ctx, intent, r) {
    const { state, meta, lang, t, llm: llmx, ai, signal, guard } = ctx;
    let reply = r.reply;
    let replySource = "template";
    const notes = [...(r.notes || []), r.demoNote].filter(Boolean);
    if (r.core !== false && r.outfits?.length && r.core) {
      if (llmx.enabled) {
        ai.attempted = true;
        const allowed = new Set([1, 2, 3, 4, 5, ...r.outfits.map((_, i) => i + 1)]);
        for (const o of r.outfits) {
          if (o.total != null) allowed.add(o.total);
          for (const it of o.items) if (it.price) allowed.add(it.price);
        }
        if (state.budget) allowed.add(state.budget);
        for (const n of numbersIn(r.reply)) allowed.add(n);
        const allowedLatin = [];
        for (const o of r.outfits) for (const it of o.items) if (it.name) allowedLatin.push(it.name);
        const stores = new Set(r.outfits.flatMap((o) => o.items.map((it) => it.storeName).filter(Boolean)));
        const facts = {
          allowedNumbers: [...allowed],
          allowedLatin: [...allowedLatin, ...stores],
          looks: r.outfits.map((o) => ({ title: o.title, totalText: o.total != null ? formatINR(o.total) : null })),
        };
        const res = await llmx.phraseR({ draft: r.reply, language: lang, facts, signal });
        guard();
        if (res.text) {
          reply = res.text;
          replySource = "ai_phrased";
          meta.llm.phrasing = true;
          ai.used = true;
          ai.reason = "ok";
        } else {
          ai.reason = res.reason;
        }
      }
    }
    const pre = (ctx.notes || []).map((n) => n.pre).filter(Boolean);
    const post = (ctx.notes || []).map((n) => n.post).filter(Boolean);
    if (notes.length) reply = `${reply} ${notes.join(" ")}`;
    if (post.length) reply = `${reply} ${post.join(" ")}`;
    if (pre.length) reply = `${pre.join(" ")} ${reply}`;
    const outfits = r.outfits || [];
    const actions = r.actions || (outfits.length ? buildActions(outfits) : []);
    return finish(ctx, {
      intent,
      reply,
      replySource,
      outfits,
      actions,
      needsClarification: !!r.clarify,
      clarification: r.clarify,
      selected: r.selected != null ? r.selected : state.selectedOutfit,
      changedIndex: r.changedIndex,
      needsWardrobe: r.needsWardrobe,
      // M10.1 additions, produced only by the intelligence pipeline
      pendingQuestion: r.pendingQuestion,
      comparison: r.comparison,
      proposals: r.proposals,
    });
  }

  /** Read-only helpers handed to the intelligence pipeline (no closure over a request). */
  function engineHelpers(state) {
    return { current: () => current(state), publicOutfit: (o, i) => publicOutfit(o, state, i), buildActions, mainGarment, publicConstraints, strings, formatINR };
  }

  /**
   * M10.1 restore view for GET /api/stylist/conversations/:id. Same owner/scope rules as chat; anything the
   * caller may not see gets the same neutral answer (no existence leak). Never runs a turn, never changes state.
   */
  async function view(conversationId, { owner, scope } = {}) {
    const binding = { owner: owner || null, scope: scopeKey(scope) };
    const resumed = await store.resume(conversationId, binding);
    const conv = resumed && resumed.conv;
    if (!conv) return { found: false };
    const state = conv.state;
    let outfits = current(state);
    let extra = {};
    if (intelligence && typeof intelligence.view === "function") {
      extra = intelligence.view({ state, outfits }) || {};
      if (extra.outfits) outfits = extra.outfits;
    }
    return {
      found: true,
      conversationId: conv.id,
      rev: state.rev,
      language: state.language || "en",
      messages: (state.history || []).map((h) => ({ role: h.role, text: h.text })),
      constraints: publicConstraints(state),
      outfits,
      actions: outfits.length ? buildActions(outfits) : [],
      selectedOutfit: state.selectedOutfit,
      pendingQuestion: extra.pendingQuestion || null,
      proposals: extra.proposals || [],
      meta: { engine: engineName, persistence: store.kind || "memory" },
    };
  }

  /** Commit the turn's state (once) and shape the response. */
  function finish(ctx, r) {
    const { conv, state, meta, message, llm: llmx, ai, signal, notice, cmid, prevRev } = ctx;
    if (signal.aborted) throw makeAbort(signal);
    pushHistory(state, { role: "user", text: String(message).slice(0, 300), intent: r.intent });
    // Assistant text is kept long enough to restore the transcript after a refresh (M10.1 review finding 4).
    pushHistory(state, { role: "assistant", text: String(r.reply).slice(0, 2000) });
    state.rev = prevRev + 1;
    // M10.1: the pipeline records look versions, the pending question and proposals on the state being
    // committed, and may decorate outfits (version numbers). Pure and synchronous; legacy mode skips it.
    const extra = intelligence ? intelligence.after({ ctx, r, state }) || {} : null;
    if (extra && extra.outfits) r = { ...r, outfits: extra.outfits };
    if (extra && Array.isArray(extra.actions)) r = { ...r, actions: extra.actions };
    if (extra && typeof extra.reply === "string") r = { ...r, reply: extra.reply }; // after() also updates the assistant history entry it was given
    conv.state = state;
    conv.wardrobe = ctx.wardrobe || [];
    conv.coords = ctx.coords;
    const st = llmx.status ? llmx.status() : { available: !!llmx.enabled, reason: llmx.enabled ? "ok" : "disabled" };
    // Only a provider-side failure means "AI unavailable"; a model answer the server rejected (or a turn that never
    // needed the model) does not (M10.1 security review L8).
    const failed = ai.attempted && !ai.used && ai.reason && !NON_PROVIDER_REASONS.has(ai.reason);
    const aiOut = {
      available: failed ? false : st.available,
      used: ai.used,
      reason: ai.attempted ? ai.reason || st.reason : st.available ? "not_needed" : st.reason,
    };
    return {
      conversationId: conv.id,
      reply: r.reply,
      replySource: r.replySource || "template",
      ai: aiOut,
      conversation: { resumed: prevRev > 0 && !notice, ...(notice ? { reason: notice } : {}) },
      intent: r.intent,
      constraints: publicConstraints(state),
      session: publicSession(state),
      needsClarification: !!r.needsClarification,
      ...(r.clarification ? { clarification: r.clarification } : {}),
      ...(r.needsWardrobe ? { needsWardrobe: r.needsWardrobe } : {}),
      outfits: r.outfits,
      actions: r.actions,
      selectedOutfit: r.selected ?? state.selectedOutfit,
      ...(r.changedIndex != null ? { changedIndex: r.changedIndex } : {}),
      ...(cmid ? { clientMessageId: cmid } : {}),
      ...(extra ? { pendingQuestion: extra.pendingQuestion || null, proposals: extra.proposals || [], comparison: extra.comparison || null } : {}),
      meta,
    };
  }

  return { chat, store, llm, view, engine: engineName };
}

function scopeKey(scope) {
  if (!scope || typeof scope !== "object") return "";
  const m = typeof scope.merchantId === "string" ? scope.merchantId : "";
  const s = typeof scope.storeId === "string" ? scope.storeId : "";
  return m || s ? `${m}|${s}` : "";
}

module.exports = { createEngine, sanitizeContext, LANGUAGES, MAX_MESSAGE, MAX_OUTFITS };
