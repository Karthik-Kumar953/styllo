/**
 * Versioned looks (M10.1): keep / replace / remove / cheaper / recolour create a new version of ONE look;
 * every other look, and the display order, never change; previous-version and compare are native; the registry
 * is capped and its snapshots are immutable. Synthetic catalogue, scripted model patches, no database.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, setupLegacy, scripted, hasLaneA, sigOf, idsOf } = require("./fixtures/intelligenceKit");
const looks = require("../intelligence/looks");
const { LIMITS } = require("../intelligence/contracts");

const START3 = { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 3 } };
const START2 = { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2 } };
const PATCHES = {
  start3: START3,
  start2: START2,
  keep2: { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "keep", slot: "top" }] },
  replace1: { intent: "edit_look", targetOrdinal: 1, edits: [{ op: "replace", slot: "bottom" }] },
  remove2: { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "remove", slot: "accessory" }] },
  cheaper1: { intent: "edit_look", targetOrdinal: 1, edits: [{ op: "cheaper" }] },
  cheaper3: { intent: "edit_look", targetOrdinal: 3, edits: [{ op: "cheaper" }] },
  keepCheaper2: { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "keep", slot: "top" }, { op: "cheaper" }] },
  recolor2: { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "recolor", color: { raw: "mustard" } }] },
  prev2: { intent: "show_previous_version", targetOrdinal: 2 },
  cmp2: { intent: "compare_versions", targetOrdinal: 2 },
  removeTop3: { intent: "edit_look", targetOrdinal: 3, edits: [{ op: "remove", slot: "top" }] },
  removeBottom3: { intent: "edit_look", targetOrdinal: 3, edits: [{ op: "remove", slot: "bottom" }] },
  removeShoes: { intent: "edit_look", targetOrdinal: 1, edits: [{ op: "remove", slot: "footwear" }] },
  freshSearch: START3,
  badOrdinal: { intent: "edit_look", targetOrdinal: 9, edits: [{ op: "cheaper" }] },
  askAmbiguous: { intent: "edit_look", edits: [{ op: "cheaper" }] },
  redisplayAll: { intent: "redisplay" },
};

const run = async (opts = {}) => {
  const k = await setup({ interpret: scripted((m) => PATCHES[m]), ...opts });
  return k;
};
const topOf = (o) => o.items.find((i) => i.slot === "top" || i.slot === "set");
const bottomOf = (o) => o.items.find((i) => i.slot === "bottom");
const same = (a, b) => sigOf({ outfits: [a] })[0] === sigOf({ outfits: [b] })[0];

/** Assert that only look `n` (0-based) may differ between two responses, ids and order unchanged. */
function onlyChanged(before, after, n) {
  assert.deepEqual(idsOf(after), idsOf(before), "ids and display order unchanged");
  before.outfits.forEach((o, i) => {
    if (i === n) return;
    assert.ok(same(o, after.outfits[i]), `look ${i + 1} is untouched`);
    assert.equal(after.outfits[i].version, o.version, `look ${i + 1} keeps its version`);
  });
}

test("keep: pins a garment, changes no look and creates no version", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("keep2");
  assert.equal(r1.intent, "keep");
  assert.deepEqual(sigOf(r1), sigOf(r0), "a pin changes no item");
  const state = k.engine.store.get(k.convId()).state;
  assert.deepEqual(state.pins[r0.outfits[1].id], [topOf(r0.outfits[1]).productId], "the stored top is the pinned piece");
  assert.deepEqual(r1.outfits.map((o) => o.version), [1, 1, 1]);
});

test("replace: one garment of one look changes, version 2, others untouched", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("replace1");
  assert.equal(r1.outfits[0].version, 2);
  assert.equal(r1.outfits[0].versions, 2);
  assert.equal(topOf(r1.outfits[0]).productId, topOf(r0.outfits[0]).productId, "the top stays");
  assert.notEqual(bottomOf(r1.outfits[0]).productId, bottomOf(r0.outfits[0]).productId, "the bottom was replaced");
  assert.ok(r1.outfits[0].total <= 4000);
  onlyChanged(r0, r1, 0);
  // the registry holds both versions as immutable snapshots
  const reg = k.engine.store.get(k.convId()).state.looks[r0.outfits[0].id];
  assert.equal(reg.versions.length, 2);
  assert.equal(reg.current, 2);
  assert.equal(reg.versions[0].items.find((i) => i.slot === "bottom").productId, bottomOf(r0.outfits[0]).productId, "v1 still holds the original bottom");
});

test("remove: the garment leaves ONE look; the category is excluded from FUTURE searches only", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const stoleNames = (r) => r.outfits.flatMap((o) => o.items.filter((i) => /stole/i.test(i.name)));
  assert.ok(stoleNames(r0).length >= 2, "two looks start with the stole");
  const r1 = await k.chat("remove2");
  assert.equal(r1.outfits[1].version, 2);
  assert.ok(!r1.outfits[1].items.some((i) => /stole/i.test(i.name)));
  assert.ok(r1.outfits[1].total < r0.outfits[1].total);
  onlyChanged(r0, r1, 1);
  assert.ok(r1.outfits[2].items.some((i) => /stole/i.test(i.name)), "look 3 still has its stole: nothing else was touched");
  assert.ok(k.engine.store.get(k.convId()).state.exCats.includes("stole"));
  // future searches leave stoles out; the looks on screen were not rebuilt by the removal
  const r2 = await k.chat("freshSearch");
  assert.equal(stoleNames(r2).length, 0, "the new search has no stole");
});

test("remove: a main garment may go while another main garment remains, never the last one", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("removeTop3");
  assert.ok(!topOf(r1.outfits[2]) || topOf(r1.outfits[2]).slot !== "top");
  assert.ok(bottomOf(r1.outfits[2]));
  assert.equal(r1.outfits[2].version, 2);
  onlyChanged(r0, r1, 2);
  const r2 = await k.chat("removeBottom3");
  assert.deepEqual(sigOf(r2), sigOf(r1), "the last main garment cannot be removed");
  assert.equal(r2.outfits[2].version, 2, "no new version for a refused removal");
  assert.match(r2.reply, /\S/);
});

test("remove: an optional piece (footwear) leaves look 1 only", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("removeShoes");
  assert.equal(r1.outfits[0].version, 2);
  assert.ok(!r1.outfits[0].items.some((i) => i.slot === "footwear"));
  onlyChanged(r0, r1, 0);
});

test("cheaper: strictly lower total, still within budget, other looks untouched, keep is honoured", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("keepCheaper2");
  assert.ok(r1.outfits[1].total < r0.outfits[1].total);
  assert.ok(r1.outfits[1].total <= 4000);
  assert.equal(topOf(r1.outfits[1]).productId, topOf(r0.outfits[1]).productId, "the kept shirt is unchanged");
  assert.equal(r1.outfits[1].version, 2);
  onlyChanged(r0, r1, 1);
  const r2 = await k.chat("cheaper3");
  assert.ok(r2.outfits[2].total < r1.outfits[2].total);
  assert.equal(r2.outfits[2].version, 2);
  onlyChanged(r1, r2, 2);
  assert.equal(r2.outfits[1].version, 2, "look 2 keeps the version it already had");
});

test("recolour: only the main garment changes (two looks leave a third colour free)", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start2");
  const r1 = await k.chat("recolor2");
  assert.equal(r1.outfits[1].version, 2);
  assert.notEqual(topOf(r1.outfits[1]).productId, topOf(r0.outfits[1]).productId, "the top changed colour");
  assert.equal(topOf(r1.outfits[1]).color, "mustard");
  assert.equal(bottomOf(r1.outfits[1]).productId, bottomOf(r0.outfits[1]).productId, "the bottom is not touched");
  onlyChanged(r0, r1, 1);
});

test("an edit that may only change one slot cannot change another (scope guard)", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  // The legacy engine is told to make look 2 cheaper (it would drop the optional stole), but the patch is a recolour of the main garment.
  const toLegacyParsed = (patch, state) => {
    if (patch.intent !== "edit_look") return require("../intelligence/turnPatch").toLegacyParsed(patch, state);
    return { intent: "make_cheaper", slots: { colors: [], exclusions: [], targetIndex: patch.targetOrdinal }, confidence: "patch" };
  };
  const k = await run({ intelligenceOpts: { toLegacyParsed } });
  const r0 = await k.chat("start3");
  const r1 = await k.chat("recolor2");
  assert.deepEqual(sigOf(r1), sigOf(r0), "nothing outside the named slot may change");
  assert.deepEqual(r1.outfits.map((o) => o.version), [1, 1, 1]);
  assert.match(r1.reply, /\S/);
});

test("a rebuilt board is mapped back: the edited look keeps its id, the others and the order are restored", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  // The legacy engine answers an edit by RECOMPUTING the whole board with other constraints (new looks, new ids).
  const toLegacyParsed = (patch, state) => {
    if (patch.intent !== "edit_look") return require("../intelligence/turnPatch").toLegacyParsed(patch, state);
    return { intent: "recommend", slots: { colors: [], exclusions: [], occasion: "wedding", budget: 3300, count: 3 }, confidence: "patch" };
  };
  const k = await run({ intelligenceOpts: { toLegacyParsed } });
  const r0 = await k.chat("start3");
  const nextIdBefore = k.engine.store.get(k.convId()).state.nextLookId;
  const r1 = await k.chat("cheaper1");
  const state = k.engine.store.get(k.convId()).state;
  assert.ok(state.nextLookId > nextIdBefore, "the legacy engine really did rebuild the board with new ids");
  assert.deepEqual(idsOf(r1), idsOf(r0), "the same ids, in the same order");
  for (const i of [1, 2]) assert.ok(same(r0.outfits[i], r1.outfits[i]), `look ${i + 1} restored from its stored version`);
  assert.equal(r1.outfits[1].version, 1);
  assert.equal(r1.outfits[2].version, 1);
  assert.equal(r1.outfits[0].version, 2, "the edited look is version 2 of the SAME id");
  assert.ok(r1.outfits[0].total < r0.outfits[0].total && r1.outfits[0].total <= 3300);
  assert.deepEqual(state.lastOutfits.map((o) => o.id), idsOf(r0));
  assert.deepEqual(Object.keys(state.looks).sort(), idsOf(r0).slice().sort(), "the discarded rebuild left nothing in the registry");
  assert.ok(r1.actions.filter((a) => a.type === "try_on").every((a) => idsOf(r0).includes(a.lookId)), "actions refer to the restored ids");
});

test("show previous version moves the pointer back and creates no version; compare shows the difference", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("remove2"); // look 2 -> v2 without the stole
  const callsBefore = k.fx.catalog.calls.length;
  const r2 = await k.chat("prev2");
  assert.equal(r2.intent, "show_previous_version");
  assert.equal(r2.outfits[1].version, 1, "pointer is back on v1");
  assert.equal(r2.outfits[1].versions, 2, "no version was created");
  assert.ok(same({ ...r0.outfits[1], version: 1 }, { ...r2.outfits[1], version: 1 }), "v1 items are back");
  assert.equal(r2.outfits[1].total, r0.outfits[1].total);
  assert.equal(k.fx.catalog.calls.length, callsBefore);
  onlyChanged(r1, r2, 1);
  assert.equal(k.engine.store.get(k.convId()).state.looks[r0.outfits[1].id].versions.length, 2);

  const r3 = await k.chat("cmp2");
  assert.ok(r3.comparison, "a comparison DTO");
  assert.equal(r3.comparison.lookId, r0.outfits[1].id);
  assert.equal(r3.comparison.from.version, 1);
  assert.equal(r3.comparison.to.version, 2);
  assert.equal(r3.comparison.from.total, r0.outfits[1].total);
  assert.equal(r3.comparison.to.total, r1.outfits[1].total);
  assert.deepEqual(r3.comparison.removed, ["Maroon Cotton Stole"]);
  assert.deepEqual(r3.comparison.added, []);
  assert.equal(r3.comparison.priceDelta, r1.outfits[1].total - r0.outfits[1].total);
  assert.equal(r3.outfits[1].versions, 2);

  // a new edit from the pointer branches from the shown version and takes the next number
  const r4 = await k.chat("keepCheaper2");
  assert.ok(r4.outfits[1].version === 3 || r4.outfits[1].version === 1, "never reuses a number");
  assert.ok(r4.outfits[1].versions >= 2);
});

test("compare: a look with a single version has nothing to compare; previous of v1 says so", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  await k.chat("start3");
  const a = await k.chat("cmp2");
  assert.equal(a.comparison, null);
  const b = await k.chat("prev2");
  assert.equal(b.outfits[1].version, 1);
  assert.deepEqual(b.outfits.map((o) => o.versions), [1, 1, 1]);
});

test("redisplay returns the stored current versions: same ids, versions, totals, no catalogue call", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  await k.chat("start3");
  const r1 = await k.chat("keepCheaper2");
  const calls = k.fx.catalog.calls.length;
  const r2 = await k.chat("redisplayAll");
  assert.deepEqual(sigOf(r2), sigOf(r1));
  assert.equal(k.fx.catalog.calls.length, calls);
  assert.equal(r2.intent, "redisplay");
});

test("an unknown or out-of-range ordinal changes nothing; an unresolved look asks which one", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await run();
  const r0 = await k.chat("start3");
  const r1 = await k.chat("badOrdinal");
  assert.deepEqual(sigOf(r1), sigOf(r0));
  const r2 = await k.chat("askAmbiguous");
  assert.deepEqual(sigOf(r2), sigOf(r0));
  assert.equal(r2.pendingQuestion.kind, "look", "the legacy 'which look?' is mirrored as a typed question");
  assert.deepEqual(r2.pendingQuestion.choices.map((c) => c.label), ["Look 1", "Look 2", "Look 3"]);
});

test("old M9 conversations (no registry) get their v1 recorded on first contact", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { createEngine } = require("../engine");
  const { createLlm } = require("../llm");
  const { createIntelligence } = require("../intelligence/pipeline");
  const { createConversationStore } = require("../conversationStore");
  const { buildFixture } = require("./fixtures/syntheticCatalog");
  const fx = await buildFixture();
  const store = createConversationStore();
  const legacy = createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }), store });
  const a = await legacy.chat({ message: "Show two Hyderabad wedding looks under ₹4,000 each.", owner: "u:x", language: "en" });
  assert.equal(a.meta.engine, "legacy");
  assert.ok(!("pendingQuestion" in a), "legacy responses are unchanged");
  assert.equal(a.outfits[0].version, undefined);
  const intel = createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }), store, intelligence: createIntelligence({ interpret: scripted({ again: { intent: "redisplay", targetOrdinal: 1 } }) }) });
  const b = await intel.chat({ conversationId: a.conversationId, message: "again", owner: "u:x", language: "en" });
  assert.deepEqual(b.outfits.map((o) => o.id), a.outfits.map((o) => o.id));
  assert.deepEqual(b.outfits.map((o) => o.version), a.outfits.map(() => 1));
  assert.deepEqual(b.outfits.map((o) => o.total), a.outfits.map((o) => o.total));
});

/* ------------------------------ registry unit tests ------------------------------ */

const item = (n, slot = "top", price = 100) => ({ productId: `p${n}`, variantId: `v${n}`, name: `Item ${n}`, slot, price, color: "navy" });

test("registry: versions append, the pointer follows, items are immutable snapshots", () => {
  const state = { lastOutfits: [], looks: {} };
  const items = [item(1), item(2, "bottom")];
  assert.equal(looks.recordVersion(state, "L1", items, { rev: 1, reason: "new" }), 1);
  items[0].name = "mutated after the fact";
  const v1 = state.looks.L1.versions[0];
  assert.equal(v1.items[0].name, "Item 1", "the snapshot is a copy");
  assert.ok(Object.isFrozen(v1.items[0]), "and it is frozen");
  assert.equal(v1.total, 200);
  assert.equal(looks.recordVersion(state, "L1", [item(1), item(3, "bottom", 50)], { rev: 2, reason: "replace" }), 2);
  assert.equal(state.looks.L1.current, 2);
  assert.equal(looks.previousOf(state.looks.L1).v, 1);
  looks.setCurrent(state, "L1", 1);
  assert.equal(looks.previousOf(state.looks.L1), null);
  assert.equal(looks.latestOf(state.looks.L1).v, 2);
  assert.equal(looks.recordVersion(state, "L1", [item(9)], { rev: 3, reason: "branch" }), 3, "a branch from an older pointer never reuses a number");
  const restored = looks.restoreOutfit(state, "L1", 1);
  assert.equal(restored.id, "L1");
  assert.equal(restored.total, 200);
  restored.items[0].name = "ok to mutate a restored copy";
  assert.equal(state.looks.L1.versions[0].items[0].name, "Item 1");
});

test("registry: caps on versions per look and looks per conversation", () => {
  const state = { lastOutfits: [], looks: {} };
  for (let i = 1; i <= LIMITS.maxVersionsPerLook + 4; i++) looks.recordVersion(state, "L1", [item(i)], { rev: i });
  const look = state.looks.L1;
  assert.equal(look.versions.length, LIMITS.maxVersionsPerLook);
  assert.equal(look.current, LIMITS.maxVersionsPerLook + 4, "the current version is always kept");
  assert.equal(looks.lookMeta(state, "L1").versions, LIMITS.maxVersionsPerLook + 4, "version numbers keep counting");
  assert.ok(looks.previousOf(look), "the previous version is still there");

  const s2 = { lastOutfits: [], looks: {} };
  for (let i = 1; i <= LIMITS.maxLooksInRegistry + 5; i++) {
    s2.lastOutfits = [{ id: `L${i}`, items: [item(i)] }];
    looks.syncFromBoard(s2, { rev: i });
  }
  assert.equal(Object.keys(s2.looks).length, LIMITS.maxLooksInRegistry);
  assert.ok(s2.looks[`L${LIMITS.maxLooksInRegistry + 5}`], "the look on screen is never evicted");
  assert.ok(!s2.looks.L1, "the oldest look not on screen is evicted first");
});

test("registry: syncFromBoard records new looks, ignores unchanged ones and versions changed ones", () => {
  const state = { lastOutfits: [{ id: "L1", items: [item(1), item(2, "bottom")] }, { id: "L2", items: [item(3)] }], looks: {} };
  const a = looks.syncFromBoard(state, { rev: 1 });
  assert.deepEqual(a.map((x) => [x.id, x.version, x.created]), [["L1", 1, true], ["L2", 1, true]]);
  assert.deepEqual(looks.syncFromBoard(state, { rev: 2 }), [], "nothing changed, nothing recorded");
  state.lastOutfits[1] = { id: "L2", items: [item(4)] };
  const c = looks.syncFromBoard(state, { rev: 3, reasons: { L2: "replace:top" } });
  assert.deepEqual(c.map((x) => [x.id, x.version, x.changed]), [["L2", 2, true]]);
  assert.equal(state.looks.L2.versions[1].reason, "replace:top");
  assert.equal(state.looks.L2.versions[1].rev, 3);
  const cmp = looks.compareVersions(state, "L2", 1, 2);
  assert.deepEqual(cmp.removed, ["Item 3"]);
  assert.deepEqual(cmp.added, ["Item 4"]);
  assert.equal(cmp.priceDelta, 0);
});

test("legacy mode is unchanged: no registry fields, no new response keys", async () => {
  const k = await setupLegacy();
  const r = await k.chat("Show two Hyderabad wedding looks under ₹4,000 each.");
  assert.equal(r.meta.engine, "legacy");
  for (const key of ["pendingQuestion", "proposals", "comparison"]) assert.ok(!(key in r), `${key} is not part of a legacy response`);
  assert.ok(r.outfits.every((o) => o.version === undefined && o.versions === undefined));
  assert.equal(r.meta.interpretation, undefined);
});
