/**
 * Preference proposals (M10.1): remember / forget become a proposal the shopper accepts or dismisses; accepting
 * applies to THIS conversation only and never rebuilds the looks on screen; the shopper's raw word is kept and
 * "ivory" is never turned into "cream"; permanent saving is deferred (and the reply says so).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, scripted, hasLaneA, sigOf } = require("./fixtures/intelligenceKit");
const prefs = require("../intelligence/preferences");
const R = require("../intelligence/replies");
const { LIMITS } = require("../intelligence/contracts");

const PATCHES = {
  start2: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2 } },
  ivory: { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: "ivory" }] } },
  cream: { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: "cream" }] } },
  cotton: { intent: "remember_preference", preference: { op: "add", field: "material", values: [{ raw: "cotton" }] } },
  neon: { intent: "remember_preference", preference: { op: "add", field: "avoid_color", values: [{ raw: "neon" }] } },
  forgetColor: { intent: "forget_preference", preference: { op: "clear", field: "color", values: [] } },
  forgetIvory: { intent: "forget_preference", preference: { op: "remove", field: "color", values: [{ raw: "ivory" }] } },
  style: { intent: "remember_preference", preference: { op: "set", field: "style", values: [{ raw: "traditional" }] } },
  why: { intent: "explain", targetOrdinal: 1 },
  stores: { intent: "show_stores" },
};

const base = async () => {
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("start2");
  return { k, r1 };
};
const stateOf = (k) => k.engine.store.get(k.convId()).state;

test("'I like ivory' is a proposal: raw word kept, ivory stays ivory, nothing applied until accepted", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await base();
  const r2 = await k.chat("ivory");
  assert.equal(r2.pendingQuestion.kind, "preference");
  assert.equal(r2.proposals.length, 1);
  assert.deepEqual(r2.proposals[0], { id: r2.proposals[0].id, kind: "preference", op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }], status: "proposed" });
  assert.deepEqual(r2.constraints, r1.constraints, "no constraint changed");
  assert.deepEqual(stateOf(k).sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  assert.deepEqual(sigOf(r2), sigOf(r1), "the looks are untouched");
  assert.match(r2.reply, /conversation only|this conversation/i);
  assert.match(r2.reply, /permanent|later|approval/i, "the reply says permanent saving comes later");
  assert.deepEqual(r2.pendingQuestion.choices.map((c) => c.id), ["apply_session", "dismiss"]);
  assert.ok(!/productId|variantId/.test(JSON.stringify(r2.pendingQuestion)));
});

test("accepting (tapped) applies for this conversation, keeps ivory, never rebuilds the looks", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await base();
  const r2 = await k.chat("ivory");
  const r3 = await k.chat("Apply for this chat", { answer: { questionId: r2.pendingQuestion.id, choiceId: "apply_session" } });
  assert.equal(r3.proposals[0].status, "applied_session");
  assert.deepEqual(r3.constraints.colors, ["ivory"]);
  assert.ok(!r3.constraints.colors.includes("cream"));
  assert.deepEqual(stateOf(k).sessionPrefs.colors, [{ raw: "ivory", normalized: "ivory" }]);
  assert.deepEqual(sigOf(r3), sigOf(r1), "same ids, versions, totals");
  assert.equal(r3.pendingQuestion, null);
  assert.equal(r3.meta.interpretation, "ui");
  assert.match(r3.reply, /permanent|later|approval/i);
});

test("dismissing leaves everything as it was", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await base();
  const r2 = await k.chat("ivory");
  const r3 = await k.chat("No thanks.");
  assert.equal(r3.proposals[0].status, "dismissed");
  assert.deepEqual(r3.constraints, r1.constraints);
  assert.deepEqual(stateOf(k).sessionPrefs.colors, []);
  assert.equal(r3.pendingQuestion, null);
  assert.deepEqual(sigOf(r3), sigOf(r1));
  assert.notEqual(r2.proposals[0].status, "dismissed");
});

test("typed yes in the shopper's language accepts the proposal", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  for (const yes of ["yes", "Yes please", "avunu", "అవును", "haan", "हाँ", "ok"]) {
    const { k } = await base();
    await k.chat("ivory");
    const r = await k.chat(yes);
    assert.equal(r.proposals[0].status, "applied_session", yes);
  }
});

test("'cream' stays cream (the server never swaps one for the other)", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k } = await base();
  const r = await k.chat("cream");
  assert.deepEqual(r.proposals[0].values, [{ raw: "cream", normalized: "cream" }]);
});

test("fabric: proposal, accepted for this chat, disclosed as a note (no fabric filter yet)", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await base();
  const r2 = await k.chat("cotton");
  assert.equal(r2.proposals[0].field, "material");
  assert.deepEqual(r2.constraints, r1.constraints);
  const r3 = await k.chat("yes");
  assert.deepEqual(stateOf(k).sessionPrefs.materials, [{ raw: "cotton", normalized: "cotton" }]);
  assert.match(r3.reply, /can't filter|cannot filter|note/i, "the limit is stated");
  assert.deepEqual(r3.constraints, r1.constraints, "no search constraint exists for fabric");
});

test("'don't recommend neon colours': colour-to-avoid proposal, applied as an exclusion for the next search", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await base();
  const r2 = await k.chat("neon");
  assert.equal(r2.proposals[0].field, "avoid_color");
  assert.deepEqual(r2.constraints.exclusions, []);
  const r3 = await k.chat("yes");
  assert.deepEqual(r3.constraints.exclusions, ["neon"]);
  assert.deepEqual(stateOf(k).sessionPrefs.avoidColors, [{ raw: "neon", normalized: null }].map((x) => ({ raw: x.raw, normalized: r2.proposals[0].values[0].normalized })));
  assert.deepEqual(sigOf(r3), sigOf(r1));
});

test("style preference sets the style for the next search only after it is accepted", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k } = await base();
  const r2 = await k.chat("style");
  assert.equal(r2.constraints.style, null);
  const r3 = await k.chat("yes");
  assert.equal(r3.constraints.style, "traditional");
});

test("'forget my colour preference' is a proposal too; accepting clears what this chat had applied", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await base();
  await k.chat("ivory");
  const applied = await k.chat("yes");
  assert.deepEqual(applied.constraints.colors, ["ivory"]);
  const r4 = await k.chat("forgetColor");
  assert.equal(r4.proposals.at(-1).op, "clear");
  assert.equal(r4.proposals.at(-1).status, "proposed");
  assert.deepEqual(r4.constraints.colors, ["ivory"], "nothing is forgotten until the shopper agrees");
  assert.match(r4.reply, /forget/i);
  const r5 = await k.chat("yes");
  assert.deepEqual(r5.constraints.colors, []);
  assert.deepEqual(stateOf(k).sessionPrefs.colors, []);
  assert.deepEqual(sigOf(r5), sigOf(r1));
  // forgetting one named colour removes only that one
  const { k: k2 } = await base();
  await k2.chat("ivory");
  await k2.chat("yes");
  await k2.chat("forgetIvory");
  const r6 = await k2.chat("yes");
  assert.deepEqual(r6.constraints.colors, []);
});

test("a second proposal replaces an unanswered first one (which is dismissed)", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k } = await base();
  await k.chat("ivory");
  const r = await k.chat("cotton");
  assert.deepEqual(r.proposals.map((p) => p.status), ["dismissed", "proposed"]);
  assert.equal(r.pendingQuestion.kind, "preference");
  assert.equal(r.proposals.length, 2);
});

test("an unanswered proposal expires with its question and is dismissed", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k } = await base();
  await k.chat("ivory");
  await k.chat("why");
  const r = await k.chat("stores");
  assert.equal(r.pendingQuestion, null);
  assert.equal(r.proposals[0].status, "dismissed");
  assert.deepEqual(r.constraints.colors, []);
  const late = await k.chat("yes");
  assert.deepEqual(late.constraints.colors, [], "a late yes applies nothing");
});

test("replies exist in en / te / hi and the native languages are in script", () => {
  const p = { op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }] };
  assert.match(R.reply("prefAsk", p, "en"), /ivory/);
  assert.match(R.reply("prefAsk", p, "te"), /[\u0c00-\u0c7f]/u);
  assert.match(R.reply("prefAsk", p, "te"), /ivory/);
  assert.match(R.reply("prefAsk", p, "hi"), /[\u0900-\u097f]/u);
  assert.match(R.templates("hi").prefApplied(p, {}), /[\u0900-\u097f]/u);
  for (const lang of ["en", "te", "hi"]) for (const id of ["apply_session", "dismiss"]) assert.ok(R.choiceLabel(id, lang).length > 0);
});

/* ------------------------------ unit: validation and application ------------------------------ */

test("buildProposal validates field, op and values against the allowlists", () => {
  const state = { proposals: [] };
  const ok = prefs.buildProposal(state, { op: "add", field: "color", values: [{ raw: "ivory", normalized: "cream" }] }, { rev: 1 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.proposal.values, [{ raw: "ivory", normalized: "ivory" }], "even a model that says cream gets ivory back");
  for (const bad of [
    { op: "delete", field: "color", values: [{ raw: "x" }] },
    { op: "add", field: "size", values: [{ raw: "x" }] },
    { op: "add", field: "color", values: [] },
    { op: "add", field: "style", values: [{ raw: "gothic", normalized: null }] },
    null,
    "color",
  ]) assert.equal(prefs.buildProposal({ proposals: [] }, bad, { rev: 2 }).ok, false, JSON.stringify(bad));
  assert.equal(prefs.buildProposal({ proposals: [] }, { op: "clear", field: "color", values: [] }, { rev: 3 }).ok, true);
  // control characters and length are cleaned
  const long = prefs.buildProposal({ proposals: [] }, { op: "add", field: "material", values: [{ raw: `  silk\u0007${"x".repeat(200)} `, normalized: null }] }, { rev: 4 });
  assert.ok(long.proposal.values[0].raw.length <= LIMITS.maxText);
  assert.ok(!/\u0007/.test(long.proposal.values[0].raw));
});

test("buildProposal folds duplicates and caps the list", () => {
  const state = { proposals: [] };
  const a = prefs.buildProposal(state, { op: "add", field: "color", values: [{ raw: "red" }] }, { rev: 1 });
  const b = prefs.buildProposal(state, { op: "add", field: "color", values: [{ raw: "red" }] }, { rev: 2 });
  assert.equal(b.existing, true);
  assert.equal(b.proposal.id, a.proposal.id);
  for (let i = 0; i < 8; i++) prefs.buildProposal(state, { op: "add", field: "material", values: [{ raw: `fabric${i}` }] }, { rev: 10 + i });
  assert.ok(state.proposals.length <= LIMITS.maxProposals);
});

test("applyProposal: set / add / remove / clear and the constraints for the next search", () => {
  const state = { colors: ["blue"], exclusions: ["neon"], style: null, sessionPrefs: { colors: [], avoidColors: [], materials: [] } };
  const mk = (op, field, ...raws) => ({ id: "p", kind: "preference", op, field, values: raws.map((raw) => ({ raw, normalized: raw.toLowerCase() })), status: "proposed", askedRev: 1 });
  prefs.applyProposal(state, mk("add", "color", "Ivory"));
  assert.deepEqual(state.colors, ["blue", "ivory"]);
  assert.equal(state.sessionPrefs.colors[0].raw, "Ivory");
  prefs.applyProposal(state, mk("set", "color", "red"));
  assert.deepEqual(state.colors, ["red"]);
  prefs.applyProposal(state, mk("remove", "color", "red"));
  assert.deepEqual(state.colors, []);
  prefs.applyProposal(state, mk("add", "avoid_color", "pink"));
  assert.deepEqual(state.exclusions, ["neon", "pink"]);
  prefs.applyProposal(state, mk("add", "color", "pink"));
  assert.ok(!state.exclusions.includes("pink"), "liking a colour lifts an earlier 'no pink'");
  prefs.applyProposal(state, mk("clear", "color"));
  assert.deepEqual(state.sessionPrefs.colors, []);
  const m = prefs.applyProposal(state, mk("add", "material", "cotton"));
  assert.deepEqual(m.noted, ["material"]);
  assert.equal(state.sessionPrefs.materials.length, 1);
  const p = mk("set", "style", "traditional");
  assert.equal(prefs.applyProposal(state, p).applied, true);
  assert.equal(state.style, "traditional");
  assert.equal(p.status, "applied_session");
});

test("sanitizeTerm keeps the raw word and never maps ivory to cream", () => {
  assert.deepEqual(prefs.sanitizeTerm({ raw: "Ivory", normalized: "cream" }), { raw: "Ivory", normalized: "ivory" });
  assert.deepEqual(prefs.sanitizeTerm("ఐవరీ"), { raw: "ఐవరీ", normalized: "ఐవరీ" });
  assert.equal(prefs.sanitizeTerm({ raw: "   " }), null);
  assert.equal(prefs.sanitizeTerm(42), null);
});
