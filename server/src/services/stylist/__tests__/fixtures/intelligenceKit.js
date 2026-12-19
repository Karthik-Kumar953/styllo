/**
 * Shared helpers for the intelligence*.test.js suites (M10.1): an engine over the deterministic synthetic
 * catalogue with the intelligence pipeline attached, and a scripted "model" that returns TurnPatches exactly the
 * way a strict-schema model would (validated and normalised by Lane A's validateTurnPatch / normalizeTerms).
 *
 * No network, no database, no real AI.
 */
const { createEngine } = require("../../engine");
const { createLlm } = require("../../llm");
const { createIntelligence } = require("../../intelligence/pipeline");
const { buildFixture } = require("./syntheticCatalog");

let T = null;
try {
  T = require("../../intelligence/turnPatch");
} catch {
  T = null;
}
const hasLaneA = () => {
  try {
    require("../../intelligence/interpret");
    return !!T && typeof T.validateTurnPatch === "function";
  } catch {
    return false;
  }
};

/** A model-shaped raw patch; validated like real model output. */
function modelPatch(message, language, raw) {
  const base = {
    intent: "unclear",
    targetOrdinal: null,
    targetSlot: null,
    edits: [],
    constraints: {},
    preference: null,
    pendingAnswer: null,
    language,
    script: "latin",
    ...raw,
  };
  const v = T.validateTurnPatch(base, { message, language, source: "model" });
  if (!v.ok) return null;
  return T.normalizeTerms(v.patch);
}

/**
 * Scripted interpreter: map from the exact message text to a raw patch. Unscripted messages come back "unclear".
 * Records every call (message, state snapshot of the pending question) so tests can assert when no model was needed.
 */
function scripted(table, { source = "model" } = {}) {
  const calls = [];
  const fn = async ({ message, state, language }) => {
    calls.push({ message, pending: state && state.pendingQuestion ? state.pendingQuestion.kind : null });
    const raw = typeof table === "function" ? table(message, state) : table[message];
    const patch = modelPatch(message, language || "en", raw || { intent: "unclear" });
    return {
      patch,
      source,
      ai: source === "model" ? { attempted: true, used: true, reason: "ok" } : { attempted: false, used: false, reason: "deterministic_explicit" },
    };
  };
  fn.calls = calls;
  return fn;
}

/** An engine over the synthetic catalogue; `interpret` undefined = Lane A's real deterministic interpretation. */
async function setup({ interpret, owner = "u:alice", store, timeoutMs, intelligenceOpts = {} } = {}) {
  const fx = await buildFixture();
  const intelligence = createIntelligence({ ...(interpret ? { interpret } : {}), ...intelligenceOpts });
  const engine = createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }), intelligence, ...(store ? { store } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
  let id;
  const chat = async (message, extra = {}) => {
    const r = await engine.chat({ conversationId: id, message, language: "en", owner, ...extra });
    id = r.conversationId;
    return r;
  };
  return { fx, engine, chat, convId: () => id, setId: (v) => { id = v; }, intelligence };
}

/** The legacy engine over the same catalogue (default mode). */
async function setupLegacy({ owner = "u:alice" } = {}) {
  const fx = await buildFixture();
  const engine = createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }) });
  let id;
  const chat = async (message, extra = {}) => {
    const r = await engine.chat({ conversationId: id, message, language: "en", owner, ...extra });
    id = r.conversationId;
    return r;
  };
  return { fx, engine, chat };
}

const idsOf = (r) => r.outfits.map((o) => o.id);
const totalsOf = (r) => r.outfits.map((o) => o.total);
const versionsOf = (r) => r.outfits.map((o) => o.version);
const itemKeys = (o) => o.items.map((i) => `${i.productId || i.name}:${i.variantId || ""}:${i.price ?? ""}`).sort().join("|");
const sigOf = (r) => r.outfits.map((o) => `${o.id}@${o.version}=${o.total}[${itemKeys(o)}]`);

module.exports = { setup, setupLegacy, scripted, modelPatch, hasLaneA, idsOf, totalsOf, versionsOf, itemKeys, sigOf };
