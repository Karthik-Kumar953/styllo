/**
 * Safety of the intelligence pipeline (M10.1): nothing trusts the patch for ids / prices / stock, budgets are
 * enforced by the server, try-on never generates and always needs confirmation, failing interpretation falls back
 * without damaging state, concurrent turns serialise, duplicate client message ids replay, AI use is reported
 * truthfully, and the modular steps behave on their own.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, setupLegacy, scripted, modelPatch, hasLaneA, sigOf, idsOf } = require("./fixtures/intelligenceKit");
const P = require("../intelligence/pipeline");
const looks = require("../intelligence/looks");
const { createConversationStore } = require("../conversationStore");
const { createEngine } = require("../engine");
const { createLlm } = require("../llm");
const { buildFixture } = require("./fixtures/syntheticCatalog");

const PATCHES = {
  start3: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 3 } },
  cheaper2: { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "cheaper" }] },
  tryOn2: { intent: "try_on", targetOrdinal: 2, targetSlot: "top" },
  redisplay: { intent: "redisplay" },
  explain: { intent: "explain", targetOrdinal: 1 },
};
const tryOns = (r) => r.actions.filter((a) => a.type === "try_on" && a.garments.length === 1);

/* ----------------------------------------- trust ----------------------------------------- */

test("forged ids, prices and stores inside a patch are ignored: every id in the response is stored state", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const forged = { productId: "p-evil", variantId: "v-evil", lookId: "L99", targetLookId: "L1", price: 1, total: 1, storeId: "s-evil", step: "search", next: "reserve", items: [{ productId: "x" }] };
  const interp = scripted((m) => ({ ...PATCHES[m], ...forged, constraints: { ...(PATCHES[m].constraints || {}), productId: "p-evil", price: 1 } }));
  const k = await setup({ interpret: interp });
  const r1 = await k.chat("start3");
  const known = new Set(Object.values(k.fx.ids));
  const verify = (r) => {
    for (const o of r.outfits) for (const i of o.items.filter((x) => x.source === "catalog")) {
      assert.ok(known.has(i.productId), `${i.productId} is a catalogue product`);
      const v = k.fx.variants[i.name].find((x) => x.id === i.variantId);
      assert.ok(v && v.price === i.price, "variant and price come from the catalogue");
    }
    for (const a of r.actions) if (a.productId) assert.ok(known.has(a.productId));
    assert.ok(!JSON.stringify(r).includes("p-evil") && !JSON.stringify(r).includes("v-evil") && !JSON.stringify(r).includes("s-evil"));
  };
  verify(r1);
  const r2 = await k.chat("cheaper2");
  verify(r2);
  assert.equal(r2.outfits[1].version, 2);
  const r3 = await k.chat("tryOn2");
  verify(r3);
  assert.equal(tryOns(r3).length, 1);
  assert.equal(tryOns(r3)[0].productId, r2.outfits[1].items.find((i) => i.slot === "top").productId);
  assert.equal(tryOns(r3)[0].lookId, r2.outfits[1].id, "the look is chosen by ordinal, never by a named id");
  assert.equal(r3.intent, "try_on", "a forged step name cannot change the route");
});

test("an out-of-range ordinal is refused without touching anything", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => (m === "bad" ? { intent: "edit_look", targetOrdinal: 99, edits: [{ op: "cheaper" }] } : PATCHES[m])) });
  const r1 = await k.chat("start3");
  const r2 = await k.chat("bad");
  assert.deepEqual(sigOf(r2), sigOf(r1));
});

test("the model can only name an intent; the route is a fixed table", () => {
  assert.equal(P.determineNextStep({ intent: "redisplay", step: "search" }, { lastOutfits: [] }), "redisplay");
  assert.equal(P.determineNextStep({ intent: "run_arbitrary_code" }, { lastOutfits: [] }), "unclear");
  assert.equal(P.determineNextStep({ intent: "constructor" }, { lastOutfits: [] }), "unclear");
  assert.equal(P.determineNextStep({ intent: "__proto__" }, { lastOutfits: [] }), "unclear");
  assert.equal(P.determineNextStep(null, {}), "unclear");
  const board = [{ id: "L1", items: [] }];
  assert.equal(P.determineNextStep({ intent: "recommend", constraints: { timeOfDay: "day" } }, { lastOutfits: board }), "time_only");
  assert.equal(P.determineNextStep({ intent: "recommend", constraints: { timeOfDay: "day" } }, { lastOutfits: [] }), "search", "nothing to keep: a search");
  assert.equal(P.determineNextStep({ intent: "recommend", constraints: { timeOfDay: "day", city: "Pune" } }, { lastOutfits: board }), "search");
  assert.equal(P.determineNextStep({ intent: "edit_look", edits: [{ op: "remove", slot: "accessory" }] }, { lastOutfits: board }), "remove");
  assert.equal(P.determineNextStep({ intent: "edit_look", edits: [{ op: "remove" }, { op: "cheaper" }] }, { lastOutfits: board }), "edit");
  assert.equal(P.determineNextStep({ intent: "answer_pending" }, { lastOutfits: board }), "unclear", "an answer with nothing pending");
  assert.equal(P.determineNextStep({ intent: "answer_pending" }, { lastOutfits: board, pendingQuestion: { id: "q1" } }), "answer_pending");
  for (const step of Object.values(P.ROUTES)) assert.ok(P.STEPS.includes(step), step);
  assert.ok(Object.isFrozen(P.ROUTES));
  const known = new Set(require("../intelligence/contracts").INTENTS);
  for (const intent of known) assert.ok(intent in P.ROUTES, `every contract intent is routed: ${intent}`);
});

/* ---------------------------------- budget enforcement ---------------------------------- */

test("validateRecommendation: totals, per-look budget, untrusted items, target-only edits, order", () => {
  const state = { looks: {} };
  const a = { id: "L1", items: [{ productId: "p1", variantId: "v1", price: 1000, slot: "top", name: "A" }, { productId: "p2", variantId: "v2", price: 500, slot: "bottom", name: "B" }], total: 1500 };
  const b = { id: "L2", items: [{ productId: "p3", variantId: "v3", price: 2000, slot: "top", name: "C" }], total: 2000 };
  looks.syncFromBoard((state.lastOutfits = [a, b], state), { rev: 1 });
  assert.deepEqual(P.validateRecommendation(state, [a, b], { budget: 2000, each: true }), { ok: true, violations: [] });

  const wrongTotal = P.validateRecommendation(state, [{ ...a, total: 1400 }], {});
  assert.deepEqual(wrongTotal.violations.map((v) => v.code), ["total_mismatch"]);
  assert.deepEqual(wrongTotal.violations[0].detail, { total: 1400, sum: 1500 });

  const over = P.validateRecommendation(state, [a, b], { budget: 1800 });
  assert.deepEqual(over.violations.map((v) => [v.code, v.lookId]), [["over_budget", "L2"]]);

  const forged = P.validateRecommendation(state, [{ id: "L3", items: [{ productId: "", price: 10, name: "ghost", slot: "top" }], total: 10 }], {});
  assert.ok(forged.violations.some((v) => v.code === "bad_item"));
  const free = P.validateRecommendation(state, [{ id: "L3", items: [{ productId: "p9", price: 0, name: "free", slot: "top" }], total: 0 }], {});
  assert.ok(free.violations.some((v) => v.code === "bad_item"), "a zero price is never valid");
  const untrusted = P.validateRecommendation(state, [a, b], { trustedIds: new Set(["p1", "p2"]) });
  assert.deepEqual(untrusted.violations.map((v) => [v.code, v.detail]), [["untrusted_item", "p3"]]);

  // an edit that targeted L1 must leave L2 exactly as stored and keep the order
  const edited = { ...a, items: [a.items[0]], total: 1000 };
  assert.deepEqual(P.validateRecommendation(state, [edited, b], { targetLookId: "L1", order: ["L1", "L2"] }).violations, []);
  const collateral = { ...b, items: [{ ...b.items[0], price: 1 }], total: 1 };
  assert.deepEqual(P.validateRecommendation(state, [edited, collateral], { targetLookId: "L1", order: ["L1", "L2"] }).violations.map((v) => [v.code, v.lookId]), [["other_look_changed", "L2"]]);
  assert.deepEqual(P.validateRecommendation(state, [b, edited], { targetLookId: "L1", order: ["L1", "L2"] }).violations.map((v) => v.code), ["order_changed"]);
  // public outfits (what clients see) validate the same way
  const pub = { id: "L1", total: 1500, items: [{ source: "catalog", name: "A", productId: "p1", variantId: "v1", price: 1000 }, { source: "catalog", name: "B", productId: "p2", variantId: "v2", price: 500 }] };
  assert.equal(P.validateRecommendation(state, [pub], { budget: 1500 }).ok, true);
  assert.equal(P.validateRecommendation(state, [{ ...pub, total: 9 }], {}).ok, false);
  assert.equal(P.validateRecommendation(state, null, {}).ok, true);
});

test("budget is enforced end to end: every look, every edit, strictly cheaper", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("start3");
  const budget = r1.constraints.budget;
  assert.equal(budget, 4000);
  const check = (r) => {
    const v = P.validateRecommendation({ looks: {} }, r.outfits, { budget });
    assert.deepEqual(v.violations, [], JSON.stringify(v.violations));
  };
  check(r1);
  const r2 = await k.chat("cheaper2");
  check(r2);
  assert.ok(r2.outfits[1].total < r1.outfits[1].total, "strictly lower");
  const r3 = await k.chat("cheaper2");
  check(r3);
  assert.ok(r3.outfits[1].total <= r2.outfits[1].total);
  if (r3.outfits[1].total === r2.outfits[1].total) assert.equal(r3.outfits[1].version, r2.outfits[1].version, "no version when nothing got cheaper");
  const state = k.engine.store.get(k.convId()).state;
  for (const id of idsOf(r3)) {
    const cur = looks.currentOf(state.looks[id]);
    assert.ok(cur.total <= budget, "every stored version is within the budget");
  }
});

test("fewer looks than asked for: what exists is shown, and the reply says so", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  for (const [budget, shown] of [[2700, 2], [2500, 1]]) {
    const k = await setup({
      interpret: scripted(() => ({ intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: budget, budgetScope: "perLook", count: 3 } })),
    });
    const r = await k.chat(`three looks under ${budget}`);
    assert.equal(r.outfits.length, shown, `only ${shown} qualify under ${budget}`);
    assert.ok(r.outfits.every((o) => o.total <= budget), "the budget is never weakened");
    assert.match(r.reply, new RegExp(`only ${shown} ${shown === 1 ? "look fits" : "looks fit"}`), "the shortfall is stated");
    assert.equal(r.constraints.count, 3, "the stated constraint is kept");
    assert.equal(r.constraints.budget, budget);
  }
});

/* --------------------------------------- try-on ---------------------------------------- */

test("try-on never generates: every action needs confirmation and nothing leaves the process", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const realFetch = global.fetch;
  let fetches = 0;
  global.fetch = () => {
    fetches += 1;
    throw new Error("network is not allowed in this test");
  };
  try {
    const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
    const r1 = await k.chat("start3");
    const r2 = await k.chat("tryOn2");
    for (const r of [r1, r2]) for (const a of r.actions) {
      if (a.type === "try_on" || a.type === "reserve") assert.equal(a.requiresConfirmation, true, `${a.type} needs confirmation`);
    }
    assert.equal(tryOns(r2).length, 1);
    assert.equal(tryOns(r2)[0].returnTo, "/stylist");
    assert.equal(fetches, 0);
    assert.match(r2.reply, /Mirror/);
    assert.match(r2.reply, /Nothing is generated here/);
  } finally {
    global.fetch = realFetch;
  }
  // nothing on the path can generate or call a provider: the pipeline pulls in no generation / Mirror modules
  const loaded = Object.keys(require.cache).filter((f) => f.includes(`${require("path").sep}stylist${require("path").sep}`));
  assert.ok(loaded.some((f) => f.endsWith("pipeline.js")));
  assert.deepEqual(loaded.filter((f) => /mirror|tryon|generat|replicate|gemini|openai|image/i.test(require("path").basename(f))), []);
  const src = require("fs").readFileSync(require.resolve("../intelligence/pipeline"), "utf8");
  assert.ok(!/require\(["'][^"']*(mirror|tryon|generation|replicate)/i.test(src), "the pipeline does not require a generation module");
  const exported = Object.keys(P).filter((n) => typeof P[n] === "function");
  assert.ok(!exported.some((n) => /^(generateImage|generateTryOn|renderTryOn|createTryOn)/i.test(n)), "no generation function is exported");
  // the hand-off is built from stored items only
  const state = { lastOutfits: [{ id: "L1", items: [{ productId: "p1", variantId: "v1", price: 10, slot: "top", name: "Shirt" }, { productId: "p2", variantId: "v2", price: 20, slot: "bottom", name: "Pants" }] }] };
  const act = P.prepareAction("try_on", state, { lookId: "L1", productId: "p2", variantId: "v2" });
  assert.deepEqual(act, { type: "try_on", outfitIndex: 0, lookId: "L1", productId: "p2", variantId: "v2", label: "Pants", demo: false, requiresConfirmation: true, returnTo: "/stylist", garments: [{ productId: "p2", variantId: "v2", label: "Pants", slot: "bottom", demo: false }] });
  assert.equal(P.prepareAction("try_on", state, { lookId: "L1", productId: "p-forged" }), null, "an id that is not stored yields nothing");
  assert.equal(P.prepareAction("try_on", state, { lookId: "L9", productId: "p1" }), null);
  assert.equal(P.prepareAction("try_on", state, { lookId: "L1", productId: "p1", variantId: "v-forged" }), null);
  assert.equal(P.prepareAction("try_on", state, { lookId: "L1", slot: "top" }).productId, "p1");
  assert.equal(P.prepareAction("pay", state, { lookId: "L1" }), null);
  state.lastOutfits[0].items.push({ productId: "p3", variantId: "v3", storeId: "s1", available: true, price: 5, slot: "accessory", name: "Belt" });
  const reserve = P.prepareAction("reserve", state, { lookId: "L1" });
  assert.deepEqual(reserve.map((a) => [a.type, a.requiresConfirmation, a.productId]), [["reserve", true, "p3"]]);
});

test("reserve stays a proposal: the chat never executes it", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => (m === "reserve" ? { intent: "reserve", targetOrdinal: 1 } : PATCHES[m])) });
  await k.chat("start3");
  const r = await k.chat("reserve");
  assert.ok(r.actions.filter((a) => a.type === "reserve").every((a) => a.requiresConfirmation === true));
  assert.match(r.reply, /Nothing is reserved until you confirm/);
});

/* ----------------------------- failing interpretation ----------------------------- */

test("a failing, empty or invalid interpretation falls back to the legacy parse without breaking state", async () => {
  const bad = [
    async () => { throw new Error("provider exploded"); },
    async () => null,
    async () => ({ patch: null, source: "model", ai: { attempted: true, used: true, reason: "ok" } }),
    async () => ({ patch: { intent: "launch_rockets", constraints: "yes" }, source: "model", ai: { attempted: true, used: true, reason: "ok" } }),
    async () => ({ patch: "not even an object" }),
  ];
  for (const interpret of bad) {
    const k = await setup({ interpret });
    const r1 = await k.chat("Show two Hyderabad wedding looks under ₹4,000 each.");
    assert.ok(r1.outfits.length >= 1, "the legacy parse still answers");
    assert.ok(r1.outfits.every((o) => o.total <= 4000));
    assert.equal(r1.meta.llm.understanding, false, "no model patch was used");
    assert.equal(r1.meta.interpretation, "deterministic");
    assert.equal(r1.session.rev, 1);
    const r2 = await k.chat("Why that colour?");
    assert.equal(r2.session.rev, 2);
    assert.deepEqual(idsOf(r2), idsOf(r1), "state is intact");
    assert.ok(r2.outfits.every((o) => o.version === 1));
  }
});

test("an unexpected error inside the pipeline is contained: the legacy engine answers the turn", async () => {
  const k = await setup({ interpret: scripted(() => ({ intent: "recommend", constraints: { occasion: "wedding", budgetMax: 5000, count: 2 } })) });
  const r1 = await k.chat("wedding looks");
  const conv = k.engine.store.get(k.convId());
  conv.state.looks = "corrupt"; // a damaged document must not break the next turn
  conv.state.proposals = 7;
  conv.state.pendingQuestion = { id: 5, kind: "nope" };
  const r2 = await k.chat("Why that colour?");
  assert.ok(r2.reply.length > 0);
  assert.deepEqual(idsOf(r2), idsOf(r1));
  assert.ok(Array.isArray(k.engine.store.get(k.convId()).state.proposals));
  assert.equal(k.engine.store.get(k.convId()).state.pendingQuestion, null);
});

test("AI use is reported truthfully", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  // model patch actually used
  let k = await setup({ interpret: scripted((m) => PATCHES[m], { source: "model" }) });
  let r = await k.chat("start3");
  assert.equal(r.meta.interpretation, "model");
  assert.equal(r.meta.llm.understanding, true);
  assert.equal(r.ai.used, true);
  // deterministic patch: no AI
  k = await setup({ interpret: scripted((m) => PATCHES[m], { source: "deterministic" }) });
  r = await k.chat("start3");
  assert.equal(r.meta.interpretation, "deterministic");
  assert.equal(r.meta.llm.understanding, false);
  assert.equal(r.ai.used, false);
  // a model that was tried but failed: attempted, not used
  k = await setup({
    interpret: async ({ message, language }) => ({ patch: modelPatch(message, language, PATCHES.start3), source: "deterministic", ai: { attempted: true, used: false, reason: "timeout" } }),
  });
  r = await k.chat("start3");
  assert.equal(r.meta.llm.understanding, false);
  assert.equal(r.ai.used, false);
  assert.equal(r.ai.reason, "timeout");
  assert.equal(r.meta.interpretation, "deterministic");
  // a source the model claims for itself is not believed unless the interpreter says AI was used
  k = await setup({ interpret: async ({ message, language }) => ({ patch: modelPatch(message, language, PATCHES.start3), source: "model", ai: { attempted: true, used: false, reason: "x" } }) });
  r = await k.chat("start3");
  assert.equal(r.meta.llm.understanding, false);
  assert.equal(r.ai.used, false);
});

/* -------------------------------- concurrency and replay -------------------------------- */

test("concurrent turns on one conversation serialise: revisions +1 each, the second sees the first", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const slow = scripted((m) => PATCHES[m]);
  const inner = slow;
  const interp = async (args) => {
    if (args.message === "cheaper2") await new Promise((res) => setTimeout(res, 40));
    return inner(args);
  };
  const k = await setup({ interpret: interp });
  const r1 = await k.chat("start3");
  const id = k.convId();
  const [a, b] = await Promise.all([
    k.engine.chat({ conversationId: id, message: "cheaper2", language: "en", owner: "u:alice" }),
    k.engine.chat({ conversationId: id, message: "redisplay", language: "en", owner: "u:alice" }),
  ]);
  assert.equal(a.session.rev, r1.session.rev + 1);
  assert.equal(b.session.rev, r1.session.rev + 2, "the second turn ran after the first");
  assert.equal(a.outfits[1].version, 2);
  assert.equal(b.outfits[1].version, 2, "the second turn saw the first turn's v2");
  assert.deepEqual(sigOf(b), sigOf(a));
  assert.equal(k.engine.store.get(id).state.rev, r1.session.rev + 2);
});

test("a duplicate clientMessageId returns the stored reply without a new turn", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const interp = scripted((m) => PATCHES[m]);
  const k = await setup({ interpret: interp });
  await k.chat("start3");
  const first = await k.chat("cheaper2", { clientMessageId: "msg-0001-abcd" });
  const calls = interp.calls.length;
  const catalogCalls = k.fx.catalog.calls.length;
  const again = await k.chat("cheaper2", { clientMessageId: "msg-0001-abcd" });
  assert.deepEqual(again, first, "the stored reply, verbatim");
  assert.equal(interp.calls.length, calls, "no interpretation");
  assert.equal(k.fx.catalog.calls.length, catalogCalls, "no search");
  assert.equal(k.engine.store.get(k.convId()).state.rev, first.session.rev, "no new revision");
  assert.equal(again.outfits[1].version, 2, "and no extra version");
});

/* ------------------------------------ modular steps ------------------------------------ */

test("resolveReferences: ordinal, selection, single look, ask, bad, none, slot-aware", () => {
  const mk = (n, selected = null) => ({ lastOutfits: Array.from({ length: n }, (_, i) => ({ id: `L${i + 1}`, items: [{ slot: i === 0 ? "top" : "bottom", name: "x" }] })), selectedOutfit: selected, looks: {} });
  assert.equal(P.resolveReferences({}, { lastOutfits: [], looks: {} }).status, "none");
  assert.deepEqual(P.resolveReferences({ targetOrdinal: 2 }, mk(3)), { status: "ok", index: 1, lookId: "L2", version: 1, via: "ordinal", count: 3 });
  assert.equal(P.resolveReferences({ targetOrdinal: 4 }, mk(3)).status, "bad");
  assert.equal(P.resolveReferences({ targetOrdinal: 0 }, mk(3)).status, "bad");
  assert.equal(P.resolveReferences({}, mk(3)).status, "ask");
  assert.equal(P.resolveReferences({}, mk(1)).via, "only");
  assert.deepEqual(P.resolveReferences({}, mk(3, 2)).lookId, "L3");
  assert.equal(P.resolveReferences({ targetOrdinal: 1 }, mk(3, 2)).lookId, "L1", "an ordinal beats the selection");
  assert.equal(P.resolveReferences({}, mk(3), { slot: "bottom" }).status, "ask", "two looks hold a bottom");
  const only = mk(3);
  only.lastOutfits[1].items = [{ slot: "top", name: "y" }];
  assert.equal(P.resolveReferences({}, only, { slot: "bottom" }).lookId, "L3");
  assert.equal(P.resolveReferences({}, only, { slot: "footwear" }).status, "missing");
  assert.equal(P.resolveReferences({ targetOrdinal: "2" }, mk(3)).status, "ask", "a non-integer ordinal is not an ordinal");
});

test("applyTurnPatch merges only the constraints a patch changes", () => {
  const state = { occasion: "wedding", budget: 4000, time: null, colors: ["blue"], exclusions: ["pink"], count: 2, each: true, city: "Hyderabad", style: null };
  const patch = modelPatch("x", "en", { intent: "recommend", constraints: { timeOfDay: "day" } });
  const out = P.applyTurnPatch(state, patch);
  assert.deepEqual(out.changed, ["time"]);
  assert.equal(state.time, "day");
  assert.equal(state.occasion, "wedding");
  assert.equal(state.budget, 4000);
  assert.deepEqual(state.colors, ["blue"]);
  const p2 = modelPatch("x", "en", { intent: "recommend", constraints: { budgetMax: 2500, budgetScope: "perLook", count: 9, colors: [{ raw: "maroon" }], excludedColors: [{ raw: "neon" }] } });
  P.applyTurnPatch(state, p2);
  assert.equal(state.budget, 2500);
  assert.equal(state.count, 3, "capped like the engine");
  assert.deepEqual(state.colors, ["maroon"]);
  assert.deepEqual(state.exclusions.sort(), ["neon", "pink"]);
  assert.equal(state.occasion, "wedding", "untouched fields stay");
  assert.deepEqual(P.applyTurnPatch(state, { constraints: {} }).changed, []);
});

test("ensureState fills the M10 containers on an old or damaged document", () => {
  const s = P.ensureState({ looks: "x", proposals: null, sessionPrefs: 3, pendingQuestion: 4, colors: null, lastOutfits: null });
  assert.deepEqual(s.looks, {});
  assert.deepEqual(s.proposals, []);
  assert.deepEqual(s.sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  assert.equal(s.pendingQuestion, null);
  assert.deepEqual(s.colors, []);
  assert.deepEqual(s.lastOutfits, []);
  assert.equal(s.rev, 0);
  const keep = P.ensureState({ looks: { L1: { versions: [{ v: 3, items: [], total: null, rev: 1, reason: "x" }], current: 99 } }, sessionPrefs: { colors: [{ raw: "a", normalized: "a" }] } });
  assert.equal(keep.looks.L1.current, 3, "a pointer to a missing version is repaired");
  assert.equal(keep.sessionPrefs.colors.length, 1);
});

test("loadConversation and persistConversation", async () => {
  const store = createConversationStore();
  const a = await P.loadConversation(store, undefined, { owner: "u:a", scope: "" });
  assert.equal(a.resumed, false);
  assert.equal(a.notice, null);
  assert.ok(a.conv.id);
  const b = await P.loadConversation(store, a.conv.id, { owner: "u:a", scope: "" });
  assert.equal(b.resumed, true);
  assert.equal(b.conv, store.get(a.conv.id));
  const other = await P.loadConversation(store, a.conv.id, { owner: "u:b", scope: "" });
  assert.equal(other.resumed, false);
  assert.equal(other.notice, "owner_mismatch");
  assert.notEqual(other.conv.id, a.conv.id, "never the other owner's conversation");
  const missing = await P.loadConversation(store, "f".repeat(32), { owner: "u:a", scope: "" });
  assert.equal(missing.notice, "not_found");
  assert.equal((await P.loadConversation(store, "nope", { owner: "u:a" })).notice, "invalid");

  a.conv.state.rev = 3;
  assert.deepEqual(await P.persistConversation(store, a.conv, 2), { ok: true, rev: 3 });
  const conflict = { save: async () => { throw Object.assign(new Error("stale"), { code: "conversation_conflict" }); } };
  assert.deepEqual(await P.persistConversation(conflict, a.conv, 2), { ok: false, conflict: true });
  const broken = { save: async () => { throw Object.assign(new Error("disk"), { code: "store_unavailable" }); } };
  await assert.rejects(() => P.persistConversation(broken, a.conv, 2), /disk/);
  assert.deepEqual(await P.persistConversation({}, a.conv, 2), { ok: true, rev: 3 }, "stores without save() are in-place");
});

test("interpretMessage wrapper: validates, never throws for a failing interpreter", async () => {
  const ok = await P.interpretMessage({ interpret: async () => ({ patch: modelPatch("m", "en", { intent: "redisplay" }), source: "model", ai: { attempted: true, used: true, reason: "ok" } }) }, { message: "m", state: {}, language: "en" });
  assert.equal(ok.patch.intent, "redisplay");
  assert.equal(ok.ai.used, true);
  const boom = await P.interpretMessage({ interpret: async () => { throw new Error("x"); } }, { message: "m", state: {} });
  assert.equal(boom.patch, null);
  assert.equal(boom.ai.used, false);
  const junk = await P.interpretMessage({ interpret: async () => ({ patch: { intent: "bogus" } }) }, { message: "m", state: {} });
  assert.equal(junk.patch, null);
  const aborted = Object.assign(new Error("gone"), { name: "AbortError" });
  await assert.rejects(() => P.interpretMessage({ interpret: async () => { throw aborted; } }, { message: "m", state: {} }), /gone/);
  // a patch with extra keys keeps working but the extras are never read
  const extra = await P.interpretMessage({ interpret: async () => ({ patch: { ...modelPatch("m", "en", { intent: "try_on" }), productId: "forged" } }) }, { message: "m", state: {} });
  assert.equal(extra.patch.intent, "try_on");
});

test("retrieveProducts and composeLooks wrap the legacy catalogue and composer", async () => {
  const fx = await buildFixture();
  const pool = await P.retrieveProducts({ catalog: fx.catalog, city: "Hyderabad" });
  assert.ok(pool.items.length > 10);
  const res = P.composeLooks(pool.items, { occasion: "wedding", budget: 4000, city: "Hyderabad", colors: [], exclusions: [], exCats: [], style: null }, { max: 2 });
  assert.equal(res.outfits.length, 2);
  for (const o of res.outfits) assert.equal(o.total, o.items.reduce((n, i) => n + i.price, 0), "totals are plain sums");
});

test("generateResponse speaks en / te / hi", () => {
  const data = { n: 2, title: "Shirt with Trousers", total: 2898, version: 2 };
  const en = P.generateResponse("redisplayOne", data, "en");
  const te = P.generateResponse("redisplayOne", data, "te");
  const hi = P.generateResponse("redisplayOne", data, "hi");
  assert.match(en, /₹2,898/);
  assert.match(te, /[\u0c00-\u0c7f]/u);
  assert.match(te, /₹2,898/);
  assert.match(hi, /[\u0900-\u097f]/u);
  assert.match(hi, /₹2,898/);
  assert.equal(P.generateResponse("redisplayOne", data, "fr"), en, "unknown language falls back to English");
  assert.equal(P.generateResponse("no_such_kind", data, "en"), "");
  for (const kind of ["askGarment", "askGarmentAgain"]) {
    for (const lang of ["en", "te", "hi"]) assert.match(P.generateResponse(kind, { names: ["A", "B"] }, lang), /A.*B/);
  }
});

test("legacy default is untouched: the same conversation, same answers", async () => {
  const a = await setupLegacy();
  const r1 = await a.chat("Show two Hyderabad wedding looks under ₹4,000 each.");
  assert.equal(r1.meta.engine, "legacy");
  const r2 = await a.chat("Why that colour?");
  assert.deepEqual(r2.outfits.map((o) => o.id), r1.outfits.map((o) => o.id));
  assert.ok(!("pendingQuestion" in r2));
  const engine = createEngine({ catalog: (await buildFixture()).catalog, llm: createLlm({ enabled: false }) });
  assert.equal(engine.engine, "legacy");
  assert.equal(typeof engine.view, "function");
});

/* ------------------------- count, budget, time and "no tie" parity ------------------------- */

test("occasion plus budget, or occasion plus count, never stops to ask for a style; occasion alone still does", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const table = {
    budgetOnly: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000 } },
    countOnly: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", count: 2 } },
    occasionOnly: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad" } },
  };
  let k = await setup({ interpret: scripted((m) => table[m]) });
  let r = await k.chat("budgetOnly");
  assert.equal(r.pendingQuestion, null, "occasion + budget is enough");
  assert.ok(r.outfits.length >= 1);
  assert.ok(r.outfits.every((o) => o.total <= 4000));
  k = await setup({ interpret: scripted((m) => table[m]) });
  r = await k.chat("countOnly");
  assert.equal(r.pendingQuestion, null, "occasion + count is enough");
  assert.equal(r.outfits.length, 2);
  k = await setup({ interpret: scripted((m) => table[m]) });
  r = await k.chat("occasionOnly");
  assert.equal(r.pendingQuestion.kind, "style", "with nothing else known the one useful question is asked");
});

test("time-of-day corrections keep the looks, whichever way they go; with no looks yet the legacy search applies", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const table = { start3: PATCHES.start3, day: { intent: "recommend", constraints: { timeOfDay: "day" } }, night: { intent: "recommend", constraints: { timeOfDay: "evening" } } };
  const k = await setup({ interpret: scripted((m) => table[m]) });
  const lonely = await k.chat("day");
  assert.equal(lonely.outfits.length, 0, "no looks, no occasion: nothing to show yet");
  const r1 = await k.chat("start3");
  const r2 = await k.chat("night");
  const r3 = await k.chat("day");
  assert.deepEqual(sigOf(r2), sigOf(r1));
  assert.deepEqual(sigOf(r3), sigOf(r1));
  assert.equal(r3.constraints.time, "day");
  assert.equal(r2.constraints.time, "evening");
});

test("'no tie please' keeps the M9 meaning: the optional piece leaves every look on screen (one version each) and stays out of new searches", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({});
  const r1 = await k.chat("I need two office looks for men with a tie");
  assert.ok(r1.outfits.every((o) => o.items.some((i) => /Tie/.test(i.name))));
  const r2 = await k.chat("no tie please");
  assert.deepEqual(idsOf(r2), idsOf(r1));
  assert.ok(r2.outfits.every((o) => !o.items.some((i) => /Tie/.test(i.name))));
  assert.deepEqual(r2.outfits.map((o) => o.version), [2, 2]);
  assert.ok(r2.outfits.every((o, i) => o.total < r1.outfits[i].total));
  assert.ok(k.engine.store.get(k.convId()).state.exCats.includes("tie"));
  // one named look: only that look changes (native removal)
  const real = require("../intelligence/interpret").interpretMessage;
  const one = scripted(() => ({ intent: "edit_look", targetOrdinal: 2, edits: [{ op: "remove", slot: "accessory" }] }));
  const k2 = await setup({ interpret: (args) => (args.message === "remove2" ? one(args) : real(args)) });
  const a = await k2.chat("I need two office looks for men with a tie");
  const b = await k2.chat("remove2");
  assert.deepEqual(b.outfits.map((o) => o.version), [1, 2]);
  assert.ok(b.outfits[0].items.some((i) => /Tie/.test(i.name)), "look 1 keeps its tie");
  assert.ok(!b.outfits[1].items.some((i) => /Tie/.test(i.name)));
  assert.deepEqual(idsOf(b), idsOf(a));
});

test("start over clears looks, versions, question and proposals; the next search starts at v1", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({});
  await k.chat("Show two Hyderabad wedding looks under ₹4,000 each.");
  await k.chat("remember that I like ivory");
  const before = k.engine.store.get(k.convId()).state;
  assert.ok(Object.keys(before.looks).length >= 2);
  const r = await k.chat("start over");
  assert.equal(r.intent, "reset");
  assert.deepEqual(r.outfits, []);
  assert.equal(r.pendingQuestion, null);
  assert.deepEqual(r.proposals, []);
  const after = k.engine.store.get(k.convId()).state;
  assert.deepEqual(after.looks, {});
  assert.deepEqual(after.sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  const again = await k.chat("Show two Hyderabad wedding looks under ₹4,000 each.");
  assert.deepEqual(again.outfits.map((o) => o.version), [1, 1]);
});

test("gibberish with nothing pending is answered by the legacy clarify and changes nothing", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({});
  const r1 = await k.chat("Show two Hyderabad wedding looks under ₹4,000 each.");
  const r2 = await k.chat("qwerty asdf zxcv");
  assert.deepEqual(sigOf(r2), sigOf(r1));
  assert.equal(r2.pendingQuestion, null);
  assert.equal(r2.session.rev, r1.session.rev + 1);
});

test("the new state survives the Mongo store's sanitise + JSON round trip: looks, versions, question, proposals", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { sanitizeForStore } = require("../conversationStore.mongo");
  const { hydrateState } = require("../conversationStore");
  const store = createConversationStore();
  const plainSave = store.save.bind(store);
  // every save passes the state through what the Mongo store would persist and load
  store.save = (conv, o) => {
    conv.state = hydrateState(JSON.parse(JSON.stringify(sanitizeForStore(conv.state))));
    return plainSave(conv, o);
  };
  const k = await setup({ interpret: scripted((m) => ({ ...PATCHES[m], ...(m === "pref" ? { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: "ivory" }] } } : {}) })), store });
  const r1 = await k.chat("start3");
  const r2 = await k.chat("cheaper2");
  assert.equal(r2.outfits[1].version, 2);
  const r3 = await k.chat("tryOn2");
  assert.deepEqual(sigOf(r3), sigOf(r2));
  const state = store.get(k.convId()).state;
  assert.ok(Object.keys(state.looks).length === 3);
  assert.equal(state.looks[r2.outfits[1].id].versions.length, 2);
  const r4 = await k.chat("redisplay");
  assert.deepEqual(sigOf(r4), sigOf(r2), "same ids, versions and totals after the round trip");
  const q = await k.chat("pref");
  assert.equal(q.proposals[0].status, "proposed");
  const done = await k.chat("yes");
  assert.deepEqual(done.constraints.colors, ["ivory"]);
  assert.deepEqual(sigOf(done), sigOf(r2));
  assert.ok(r1.outfits.length === 3);
});
