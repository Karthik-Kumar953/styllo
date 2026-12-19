/**
 * M10.1 "Intelligence Foundation" shared contracts.
 *
 * This file is the single source of truth that the parallel lanes build against:
 *   - TurnPatch: what interpretation (model or deterministic) returns for ONE message.
 *   - Conversation state additions (versioned looks, pending question, proposals).
 *   - Store interface (memory and Mongo implementations must both satisfy it).
 *   - Public DTO additions (all optional and additive; legacy fields are unchanged).
 *
 * Rules that apply everywhere:
 *   - A TurnPatch is a set of EDITS. It never replaces conversation state.
 *   - Nothing in a TurnPatch is trusted as a fact: product ids, variant ids, prices,
 *     stock, store ids and permissions always come from server-side state or services.
 *     A TurnPatch refers to things only by displayed ordinal, garment slot, or free text.
 *   - Money in TurnPatch and stylist state is whole rupees (the stylist DTO unit).
 *     Commerce stores paise; convert only at the commerce boundary.
 *   - Raw words the shopper used are kept next to the normalised search value
 *     ({ raw: "ivory", normalized: "ivory" }); the server normalises, never the model.
 *
 * Plain JavaScript, no runtime dependencies, so it can be required from tests, the
 * engine, the routes and a future LangGraph adapter alike.
 */

/** Intents a TurnPatch may carry. The router maps each to an allowed next step; the model cannot invent one. */
const INTENTS = Object.freeze([
  "recommend", // new or refined search for looks / items
  "edit_look", // change one displayed look (keep / replace / remove / cheaper / recolor / add)
  "redisplay", // "show the second look again": re-render stored looks, never regenerate
  "show_previous_version", // show the prior version of a look
  "compare_versions", // previous vs current version of one look
  "compare_looks", // two or more displayed looks side by side
  "select_look", // focus a look ("I like the second one")
  "try_on", // prepare a Mirror hand-off (never generates)
  "answer_pending", // the message answers the pending question
  "explain", // "why that colour?"
  "remember_preference", // "remember I like ivory" -> proposal only
  "forget_preference", // "forget my colour preference" -> proposal only
  "use_wardrobe", // "only my wardrobe" / "with my white sneakers"
  "reserve", // prepare a reservation proposal (never executed in chat)
  "show_stores",
  "general_advice", // fashion question with no shopping intent ("what goes with navy?")
  "cancel", // cancel the pending question / proposal
  "reset", // start over
  "payment", // pay / checkout -> directed to checkout, no payment tool
  "offtopic",
  "unclear",
]);

/** Garment slots a patch may name. Server code maps catalogue categories onto these. */
const SLOTS = Object.freeze(["top", "bottom", "set", "footwear", "outerwear", "accessory"]);

/** Edit operations inside edit_look. */
const EDIT_OPS = Object.freeze(["keep", "replace", "remove", "cheaper", "recolor", "add"]);

/** Preference fields a proposal may touch (allowlist). */
const PREFERENCE_FIELDS = Object.freeze(["color", "avoid_color", "material", "style"]);
const PREFERENCE_OPS = Object.freeze(["set", "add", "remove", "clear"]);

const LIMITS = Object.freeze({
  maxCount: 5, // looks per request (engine may cap lower: MAX_OUTFITS)
  maxEditOps: 6,
  maxList: 8, // colours, categories, materials per patch
  maxText: 60, // any free-text field in a patch
  maxBudget: 1_000_000, // rupees
  maxVersionsPerLook: 6,
  maxLooksInRegistry: 12,
  maxProposals: 4,
});

/**
 * @typedef {{ raw: string, normalized: string|null }} Term
 *   raw: the shopper's word as written (trimmed, <= LIMITS.maxText); normalized: server-side
 *   search value or null when the catalogue has no such value (then it must be disclosed, not guessed).
 *
 * @typedef {Object} TurnPatch  (validated; every key present, absent edits are null / [])
 * @property {string} intent                       one of INTENTS
 * @property {number|null} targetOrdinal           1-based position among the looks CURRENTLY displayed
 * @property {string|null} targetSlot              one of SLOTS: the garment the message is about
 * @property {{op:string, slot:string|null, color:Term|null}[]} edits   edit_look operations (EDIT_OPS)
 * @property {Object} constraints                  only fields the message CHANGES; null = untouched
 * @property {string|null} constraints.occasion
 * @property {"day"|"evening"|null} constraints.timeOfDay
 * @property {string|null} constraints.city
 * @property {number|null} constraints.budgetMax   whole rupees
 * @property {"perLook"|"total"|null} constraints.budgetScope
 * @property {number|null} constraints.count       1..LIMITS.maxCount
 * @property {string[]} constraints.categories     catalogue category words as written ("kurta", "saree")
 * @property {Term[]} constraints.colors           colours wanted for this task
 * @property {Term[]} constraints.excludedColors
 * @property {Term[]} constraints.materials
 * @property {string|null} constraints.style
 * @property {string|null} constraints.gender      only when the shopper states it
 * @property {boolean|null} constraints.wardrobeOnly
 * @property {{op:string, field:string, values:Term[]}|null} preference   remember/forget proposal (never applied silently)
 * @property {{choiceIndex:number|null, choiceText:string|null}|null} pendingAnswer  answer to the pending question
 * @property {"en"|"te"|"hi"} language             language to answer in
 * @property {"latin"|"telugu"|"devanagari"} script
 * @property {"model"|"deterministic"|"ui"} source who produced the patch (set by the server, not the model)
 */

/**
 * Conversation state ADDITIONS (inside conv.state, next to the M9 fields in emptyState()).
 * Old documents without these fields must load with the defaults below.
 *
 *   looks: { [lookId]: { versions: [{ v:number, items:InternalItem[], total:number|null, rev:number, reason:string }], current:number } }
 *       Registry of every look shown in this conversation (capped LIMITS.maxLooksInRegistry, oldest evicted;
 *       LIMITS.maxVersionsPerLook per look). items are the engine's internal item objects (productId, variantId,
 *       price, storeId, name, slot, color, source...), stored as immutable snapshots. state.lastOutfits stays the
 *       DISPLAY ORDER of current versions; display order never follows retrieval order after it is shown.
 *   pendingQuestion: null | {
 *       id: string, kind: "garment"|"look"|"anchorColor"|"style"|"occasion"|"preference",
 *       lookId: string|null, version: number|null,
 *       choices: [{ id: string, label: string, slot?: string, productId?: string, variantId?: string, value?: string }],
 *       intent: string|null,       // what to resume once answered (e.g. "try_on")
 *       askedRev: number,          // native questions expire after 2 further turns that do not answer it
 *       legacy?: true,             // mirrored from an M9 question (pendingIntent / pending style|occasion|anchorColor);
 *                                  // keeps the M9 engine's own lifecycle and does not expire after 2 turns
 *       resume?: { patch } }       // the interpreted request to finish once the question is answered
 *     choices[] may also carry lookId / color / value (internal); for kind "preference", value is the proposal id.
 *     The PUBLIC pendingQuestion only ever exposes { id, kind, choices: [{ id, label }] }.
 *   proposals: [{ id, kind: "preference", op, field, values: Term[], status: "proposed"|"applied_session"|"dismissed", askedRev }]
 *   sessionPrefs: { colors: Term[], avoidColors: Term[], materials: Term[] }   // applied for THIS conversation only, after the shopper accepted
 *       (an accepted style preference sets state.style directly; materials are recorded and disclosed but the
 *        catalogue cannot filter by fabric yet)
 */

/**
 * Store interface. Every method may return a value or a Promise (the engine always awaits).
 *
 *   create(binding) -> conv
 *   resume(id, binding) -> { conv } | { conv: null, reason: 'invalid'|'not_found'|'owner_mismatch'|'scope_mismatch'|null }
 *   get(id) -> conv|null                     (enforces TTL on read)
 *   save(conv, { prevRev }) -> { ok: true } | throws Error with code "conversation_conflict"
 *                                             (memory: in-place, always ok; mongo: compare-and-set on rev)
 *   exclusive(id, fn) -> Promise              run fn with no other turn of the same conversation running in this process
 *   delete(id) -> boolean
 *   reset(id) -> boolean
 *   kind -> "memory" | "mongo"
 *
 *   conv = { id, state, wardrobe, owner, scope, recent: Map<clientMessageId, response>, createdAt, updatedAt }
 *   Never persisted: photos, image bytes or data URLs, precise coordinates, provider payloads, credentials.
 */

/**
 * Public DTO ADDITIONS on POST /api/stylist/chat responses (optional; legacy clients ignore them):
 *   pendingQuestion: null | { id, kind, choices: [{ id, label }] }
 *   proposals: [{ id, kind: "preference", op, field, values: [{ raw, normalized }], status }]
 *   outfits[i].version: number            // current version of that look
 *   outfits[i].versions: number           // highest version number so far (retention capped at LIMITS.maxVersionsPerLook)
 *   comparison: null | { lookId, from: { version, total, items:[name] }, to: { version, total, items:[name] },
 *                         added: [name], removed: [name], priceDelta: number }
 *   meta.engine: "legacy" | "intelligence"
 *   meta.interpretation: "model" | "deterministic" | "ui"
 *   meta.persistence: "memory" | "mongo"
 *
 * Request ADDITIONS on POST /api/stylist/chat (optional):
 *   answer: { questionId: string, choiceId: string }   // a tapped choice chip; resolved without any model call
 *
 * New route:
 *   GET /api/stylist/conversations/:id  -> same owner/scope rules as chat; returns
 *     { found: true, conversationId, rev, language, messages: [{ role, text }], outfits, actions, selectedOutfit,
 *       pendingQuestion, proposals, constraints, meta: { engine, persistence } }
 *     or the neutral { found: false } for any id the caller may not see (no existence leak).
 */

const STORAGE_KEY = "styllo.stylist.conversation"; // browser sessionStorage key (kiosk wipe clears styllo.*)

module.exports = { INTENTS, SLOTS, EDIT_OPS, PREFERENCE_FIELDS, PREFERENCE_OPS, LIMITS, STORAGE_KEY };
