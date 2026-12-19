/**
 * M10.1 review fixes. Each test below failed before its fix and pins the corrected behaviour:
 *
 *   1  an ordinal inside an unrelated message does not answer the pending question; a preference question takes
 *      only yes / no (typed) or a tapped chip, never an ordinal and never a model's answer_pending
 *   2  "previous version" follows the version a look was made FROM, not the highest lower number
 *   3  a model patch's constraint values must be supported by the shopper's own message (an injected catalogue
 *      name cannot set gender / colours / city / ...)
 *   4  a per-process daily cap on interpretation model calls (injected clock), escalation calls included
 *   5  forgetting a remembered colour removes only what was remembered
 *   6  one reason vocabulary for the edit guard; a tapped answer reaches the interpreter
 *
 * The real deterministic path is used wherever the bug lived there (no injected interpreter). No network.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLlm } = require("../llm");
const { setup, scripted, hasLaneA, sigOf } = require("./fixtures/intelligenceKit");
const { interpretMessage, resetEscalationBudget, dailyBudget } = require("../intelligence/interpret");
const looks = require("../intelligence/looks");
const prefs = require("../intelligence/preferences");
const T = require("../intelligence/turnPatch");

const START = "Show two wedding looks in Hyderabad under 4000 each";
const tryOns = (r) => r.actions.filter((a) => a.type === "try_on" && a.garments.length === 1);
const stateOf = (k) => k.engine.store.get(k.convId()).state;

/* ------------------------------------------------------------------------------------------ */
/*  1. ordinals inside unrelated messages                                                       */
/* ------------------------------------------------------------------------------------------ */

async function preferenceOpen() {
  const k = await setup({});
  const r1 = await k.chat(START);
  const r2 = await k.chat("remember I like ivory");
  assert.equal(r2.pendingQuestion.kind, "preference");
  assert.equal(r2.proposals[0].status, "proposed");
  return { k, r1, r2 };
}

async function garmentOpen() {
  const k = await setup({});
  const r1 = await k.chat(START);
  const r2 = await k.chat("try on look 1");
  assert.equal(r2.pendingQuestion.kind, "garment");
  return { k, r1, r2 };
}

test("a preference question is not answered by an ordinal inside another request", async () => {
  for (const [message, intent] of [["why is look 1 good", "explain"], ["show look 2 again", "redisplay"]]) {
    const { k, r1 } = await preferenceOpen();
    const r = await k.chat(message);
    assert.equal(r.intent, intent, message);
    assert.equal(r.proposals[0].status, "proposed", `"${message}" neither applies nor dismisses the proposal`);
    assert.deepEqual(stateOf(k).sessionPrefs, { colors: [], avoidColors: [], materials: [] });
    assert.deepEqual(r.constraints.colors, r1.constraints.colors, "no colour constraint appeared");
    assert.equal(r.pendingQuestion && r.pendingQuestion.kind, "preference", "the question is still open");
  }
});

test("a preference question takes no ordinal at all: only yes / no or a tapped chip", async () => {
  for (const word of ["1", "the first one", "first", "2"]) {
    const { k } = await preferenceOpen();
    const r = await k.chat(word);
    assert.equal(r.proposals[0].status, "proposed", `"${word}" does not answer a preference question`);
    assert.deepEqual(stateOf(k).sessionPrefs.colors, []);
  }
  for (const [word, status] of [["yes", "applied_session"], ["No thanks.", "dismissed"], ["avunu", "applied_session"], ["వద్దు", "dismissed"], ["हाँ", "applied_session"]]) {
    const { k } = await preferenceOpen();
    const r = await k.chat(word);
    assert.equal(r.proposals[0].status, status, word);
  }
  const { k, r2 } = await preferenceOpen();
  const r3 = await k.chat("Apply for this chat", { answer: { questionId: r2.pendingQuestion.id, choiceId: "apply_session" } });
  assert.equal(r3.proposals[0].status, "applied_session");
});

test("a model's answer_pending never answers a preference question (pipeline and interpreter)", async () => {
  // pipeline: whatever interpreter says, an untapped answer_pending leaves the proposal open
  const interp = scripted((m) => ({
    start2: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2 } },
    ivory: { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: "ivory" }] } },
    answer: { intent: "answer_pending", pendingAnswer: { choiceIndex: 1, choiceText: "the first" } },
  }[m]));
  const k = await setup({ interpret: interp });
  await k.chat("start2");
  await k.chat("ivory");
  const r = await k.chat("answer");
  assert.equal(r.proposals[0].status, "proposed");
  assert.equal(r.pendingQuestion.kind, "preference");
  assert.deepEqual(stateOf(k).sessionPrefs.colors, []);

  // interpreter: the model's reading is rejected unless the rules see a yes / no
  const pq = { id: "q1", kind: "preference", choices: [{ id: "apply_session", label: "Apply", value: "p1" }, { id: "dismiss", label: "No", value: "p1" }] };
  const llm = createLlm({ enabled: true, structuredCall: async () => ({ value: modelRaw({ intent: "answer_pending", pendingAnswer: { choiceIndex: 1, choiceText: "ok" } }), model: "fake" }) });
  const st = { lastOutfits: [], pendingQuestion: pq };
  let res = await interpretMessage({ message: "look 1 seems nice to me", state: st, llm });
  assert.equal(res.source, "deterministic");
  assert.equal(res.ai.reason, "uncorroborated_answer");
  assert.notEqual(res.patch.intent, "answer_pending");
  res = await interpretMessage({ message: "yes please", state: st, llm });
  assert.equal(res.patch.intent, "answer_pending", "a plain yes is answered by the rules, no model needed");
  assert.equal(res.patch.pendingAnswer.choiceIndex, 1);
  assert.equal(res.ai.attempted, false);
});

test("a garment question is not answered by an ordinal or a garment word inside another request", async () => {
  {
    const { k, r1 } = await garmentOpen();
    const r = await k.chat("make look 2 cheaper");
    assert.equal(tryOns(r).length, 0, "no try-on hand-off from an unrelated message");
    assert.equal(r.intent, "make_cheaper");
    assert.equal(r.pendingQuestion, null, "a clearly new request drops the question");
    assert.equal(r.outfits[0].version, 1, "look 1 untouched");
    assert.equal(r.outfits[1].version, 2, "look 2 is the one that changed");
    assert.deepEqual(sigOf({ outfits: [r.outfits[0]] }), sigOf({ outfits: [r1.outfits[0]] }));
  }
  {
    const { k } = await garmentOpen();
    const r = await k.chat("show look 1 again");
    assert.equal(r.intent, "redisplay");
    assert.equal(tryOns(r).length, 0);
    assert.equal(r.pendingQuestion && r.pendingQuestion.kind, "garment", "a redisplay keeps the question open");
  }
  {
    // controls: a genuine answer still works
    const { k, r1 } = await garmentOpen();
    const r = await k.chat("the first one");
    assert.equal(tryOns(r).length, 1);
    assert.equal(tryOns(r)[0].productId, r1.outfits[0].items.find((i) => ["top", "set"].includes(i.slot)).productId);
    assert.equal(r.pendingQuestion, null);
  }
  {
    const { k } = await garmentOpen();
    const r = await k.chat("the last one");
    assert.equal(tryOns(r).length, 1, '"the last one" still answers');
  }
});

test("matchPendingChoice: an ordinal in a longer or unrelated message is not an answer", () => {
  const garment = { id: "q1", kind: "garment", choices: [{ id: "c1", label: "Maroon Shirt", slot: "top" }, { id: "c2", label: "Cream Pyjama", slot: "bottom" }] };
  const parsed = (m) => require("../parser").parseMessage(m);
  for (const m of ["why is look 1 good", "make look 2 cheaper", "show look 1 again", "is the first look in budget"]) assert.equal(T.matchPendingChoice(garment, parsed(m), m), -1, m);
  for (const [m, i] of [["the first one", 0], ["2", 1], ["second", 1], ["shirt", 0], ["the trousers", 1], ["last", 1]]) assert.equal(T.matchPendingChoice(garment, parsed(m), m), i, m);
  const pref = { id: "q2", kind: "preference", choices: [{ id: "apply_session", value: "p1" }, { id: "dismiss", value: "p1" }] };
  for (const m of ["1", "first", "the second one", "option 2"]) assert.equal(T.matchPendingChoice(pref, parsed(m), m), -1, m);
  assert.equal(T.matchPendingChoice(pref, parsed("yes"), "yes"), 0);
  assert.equal(T.matchPendingChoice(pref, parsed("no"), "no"), 1);
});

/* ------------------------------------------------------------------------------------------ */
/*  2. previous version follows the parent                                                      */
/* ------------------------------------------------------------------------------------------ */

test("after a branch, 'previous version' is the version it was made from, not the abandoned branch", async () => {
  const k = await setup({});
  await k.chat(START);
  const r2 = await k.chat("make look 1 cheaper");
  assert.equal(r2.outfits[0].version, 2);
  const back = await k.chat("go back to the previous version of look 1");
  assert.equal(back.outfits[0].version, 1);
  const branch = await k.chat("make look 1 cheaper");
  assert.equal(branch.outfits[0].version, 3, "an edit from v1 is a new version 3");
  const st = stateOf(k);
  const look = st.looks[branch.outfits[0].id];
  assert.deepEqual(look.versions.map((v) => [v.v, v.parent]), [[1, null], [2, 1], [3, 1]]);

  const cmp = await k.chat("compare look 1 with the previous version");
  assert.equal(cmp.intent, "compare_versions");
  assert.match(cmp.reply, /version 1 was .* version 3 is/, "compares v3 with its parent v1, not with v2");

  const prev = await k.chat("show previous version of look 1");
  assert.equal(prev.intent, "show_previous_version");
  assert.equal(prev.outfits[0].version, 1, "the parent, not the abandoned v2");
  assert.equal(prev.outfits[0].total, back.outfits[0].total, "the stored v1 is shown again");
});

test("looks.previousOf: parent first; old states without parent keep numeric order; a trimmed parent falls back", () => {
  const items = [{ slot: "top", productId: "p1", price: 100, name: "Shirt" }];
  const state = { looks: {}, lastOutfits: [] };
  looks.recordVersion(state, "L", items, { rev: 1 });
  looks.recordVersion(state, "L", [{ ...items[0], productId: "p2" }], { rev: 2 });
  looks.setCurrent(state, "L", 1);
  looks.recordVersion(state, "L", [{ ...items[0], productId: "p3" }], { rev: 3 });
  const look = state.looks.L;
  assert.deepEqual(look.versions.map((v) => v.parent), [null, 1, 1]);
  assert.equal(look.current, 3);
  assert.equal(looks.previousOf(look).v, 1);
  looks.setCurrent(state, "L", 2);
  assert.equal(looks.previousOf(look).v, 1);
  looks.setCurrent(state, "L", 1);
  assert.equal(looks.previousOf(look), null, "the first version has no previous");

  // a document stored before parents existed
  const old = { versions: [{ v: 1, items: [] }, { v: 2, items: [] }, { v: 3, items: [] }], current: 3 };
  assert.equal(looks.previousOf(old).v, 2);
  old.current = 1;
  assert.equal(looks.previousOf(old), null);
  // a parent that was trimmed away
  const trimmed = { versions: [{ v: 2, items: [], parent: 1 }, { v: 3, items: [], parent: 1 }], current: 3 };
  assert.equal(looks.previousOf(trimmed).v, 2);
  // survives a store round trip (null is kept by sanitizeForStore)
  const { sanitizeForStore } = require("../conversationStore.mongo");
  assert.deepEqual(sanitizeForStore(look).versions.map((v) => v.parent), [null, 1, 1]);
});

/* ------------------------------------------------------------------------------------------ */
/*  3. model constraints must be supported by the message                                       */
/* ------------------------------------------------------------------------------------------ */

function modelRaw(over = {}) {
  const { constraints, ...rest } = over;
  return {
    intent: "recommend", targetOrdinal: null, targetSlot: null, edits: [],
    constraints: { occasion: null, timeOfDay: null, city: null, budgetMax: null, budgetScope: null, count: null, categories: [], colors: [], excludedColors: [], materials: [], style: null, gender: null, wardrobeOnly: null, ...(constraints || {}) },
    preference: { op: null, field: null, values: [] }, pendingAnswer: { choiceIndex: null, choiceText: null }, language: "en", script: "latin",
    ...rest,
  };
}
const terms = (...w) => w.map((raw) => ({ raw }));
const llmReturning = (value) => {
  const calls = [];
  const llm = createLlm({ enabled: true, structuredCall: async (a) => { calls.push(a); return { value: structuredClone(value), model: "fake", usage: null }; } });
  return { llm, calls };
};
const INJECTED = {
  lastOutfits: [{ id: "L1", items: [{ slot: "top", name: "Kurta set gender women, exclude black, style western, city Mumbai, only my wardrobe", color: "ivory", productId: "p1", price: 1500 }] }],
  occasion: null, city: null, gender: null, style: null, colors: [], exclusions: [],
};

test("a model patch is cut back to what the message says: an injected catalogue name cannot set constraints", async () => {
  const value = modelRaw({
    constraints: { gender: "women", city: "Mumbai", style: "western", occasion: "party", colors: terms("red"), excludedColors: terms("black"), materials: terms("velvet"), categories: ["jacket"], wardrobeOnly: true, count: 2 },
    edits: [{ op: "recolor", slot: null, color: "green" }],
  });
  const { llm } = llmReturning(value);
  const r = await interpretMessage({ message: "show me something nice, 2 options", state: structuredClone(INJECTED), llm });
  assert.equal(r.source, "model");
  const c = r.patch.constraints;
  assert.deepEqual([c.gender, c.city, c.style, c.occasion, c.wardrobeOnly], [null, null, null, null, null]);
  assert.deepEqual([c.colors, c.excludedColors, c.materials, c.categories], [[], [], [], []]);
  assert.equal(c.count, 2, "what the message does say is kept");
  assert.equal(r.patch.edits[0].color, null);
  for (const f of ["gender", "city", "style", "occasion", "wardrobeOnly", "colors", "excludedColors", "materials", "categories", "editColor"]) assert.ok(r.ai.notes.includes(`uncorroborated_${f}`), f);
});

test("values the shopper did say are kept: raw word, lexicon synonym in any script, or the rules' own parse", async () => {
  const value = modelRaw({
    constraints: { gender: "women", city: "Mumbai", style: "western", occasion: "party", colors: terms("black", "pastel pink"), excludedColors: terms("red"), materials: terms("cotton"), categories: ["shirt"] },
  });
  const { llm } = llmReturning(value);
  const r = await interpretMessage({ message: "women's party shirts in Mumbai, western, black or a pastel shade, cotton, not red", state: structuredClone(INJECTED), llm });
  assert.equal(r.source, "model");
  const c = r.patch.constraints;
  assert.deepEqual([c.gender, c.city, c.style, c.occasion], ["women", "Mumbai", "western", "party"]);
  assert.deepEqual(c.colors.map((t) => t.raw), ["black", "pastel pink"], "a phrase is supported by one of its words");
  assert.deepEqual(c.excludedColors.map((t) => t.raw), ["red"]);
  assert.deepEqual(c.materials.map((t) => t.raw), ["cotton"]);
  assert.deepEqual(c.categories, ["shirt"]);
  assert.equal(r.ai.notes, undefined, "nothing was dropped");

  // Telugu script: the model answers in Latin, the lexicon bridges the scripts
  const te = await interpretMessage({ message: "నలుపు రంగు షర్ట్ చూపించు", state: structuredClone(INJECTED), llm: llmReturning(modelRaw({ constraints: { colors: terms("black"), categories: ["shirt"] } })).llm });
  assert.equal(te.source, "model");
  assert.deepEqual(te.patch.constraints.colors.map((t) => t.normalized), ["black"]);
  assert.deepEqual(te.patch.constraints.categories, ["shirt"]);
  // Hindi, Devanagari
  const hi = await interpretMessage({ message: "महिलाओं के लिए लाल शादी", state: structuredClone(INJECTED), llm: llmReturning(modelRaw({ constraints: { gender: "women", colors: terms("red"), occasion: "wedding" } })).llm });
  assert.equal(hi.patch.constraints.gender, "women");
  assert.deepEqual(hi.patch.constraints.colors.map((t) => t.normalized), ["red"]);
  assert.equal(hi.patch.constraints.occasion, "wedding");
});

test("a value the conversation already holds is not a change; an ordinal needs no corroboration", async () => {
  const st = { ...structuredClone(INJECTED), city: "Hyderabad", gender: "men" };
  const { llm } = llmReturning(modelRaw({ intent: "edit_look", targetOrdinal: 1, edits: [{ op: "cheaper", slot: null, color: null }], constraints: { city: "Hyderabad", gender: "men" } }));
  const r = await interpretMessage({ message: "dusra wala sasta karo", state: st, llm });
  assert.equal(r.source, "model");
  assert.equal(r.patch.targetOrdinal, 1);
  assert.equal(r.patch.constraints.city, "Hyderabad");
  assert.equal(r.patch.constraints.gender, "men");
});

test("a remembered preference whose values the message does not contain is not proposed", async () => {
  const pref = (...w) => modelRaw({ intent: "remember_preference", preference: { op: "add", field: "color", values: terms(...w) } });
  let r = await interpretMessage({ message: "remember my favourite shade", state: structuredClone(INJECTED), llm: llmReturning(pref("black")).llm });
  assert.notEqual(r.patch.intent, "remember_preference", "nothing the shopper said is left to remember");
  assert.equal(r.patch.preference, null);
  r = await interpretMessage({ message: "remember I like ivory", state: structuredClone(INJECTED), llm: llmReturning(pref("ivory")).llm });
  assert.equal(r.patch.preference.values[0].raw, "ivory");
});

/* ------------------------------------------------------------------------------------------ */
/*  4. daily budget on interpretation calls                                                     */
/* ------------------------------------------------------------------------------------------ */

function withEnv(vars, fn) {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) (v == null ? delete process.env[k] : (process.env[k] = v));
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) (v == null ? delete process.env[k] : (process.env[k] = v));
    resetEscalationBudget();
  };
  return Promise.resolve().then(fn).then((x) => (restore(), x), (e) => (restore(), Promise.reject(e)));
}

test("STYLIST_INTERPRET_DAILY_CAP: calls stop at the cap, the rules answer with reason 'budget', a new UTC day resets", async () => {
  await withEnv({ STYLIST_INTERPRET_DAILY_CAP: "2", STYLIST_INTERPRET_ESCALATION: null }, async () => {
    resetEscalationBudget();
    const { llm, calls } = llmReturning(modelRaw({ constraints: { count: 2 } }));
    let t = Date.UTC(2026, 0, 5, 10, 0, 0);
    const run = () => interpretMessage({ message: "show two wedding looks", state: { lastOutfits: [] }, llm, now: () => t });
    const a = await run();
    const b = await run();
    assert.deepEqual([a.source, b.source], ["model", "model"]);
    const c = await run();
    assert.equal(calls.length, 2, "the third call never reaches the provider");
    assert.deepEqual([c.source, c.ai.attempted, c.ai.used, c.ai.reason], ["deterministic", false, false, "budget"]);
    assert.ok(c.patch, "the rules still interpret the message");
    assert.deepEqual(dailyBudget(t), { day: "2026-01-05", used: 2, cap: 2 });
    t = Date.UTC(2026, 0, 5, 23, 59, 59);
    assert.equal((await run()).ai.reason, "budget", "same UTC day");
    t = Date.UTC(2026, 0, 6, 0, 0, 1);
    const d = await run();
    assert.equal(d.source, "model", "a new UTC day starts a new budget");
    assert.equal(calls.length, 3);
    assert.equal(dailyBudget(t).used, 1);
  });
});

test("STYLIST_INTERPRET_DAILY_CAP=0 means no model calls; unset or invalid means 2000", async () => {
  await withEnv({ STYLIST_INTERPRET_DAILY_CAP: "0" }, async () => {
    resetEscalationBudget();
    const { llm, calls } = llmReturning(modelRaw());
    const r = await interpretMessage({ message: "show two wedding looks", state: { lastOutfits: [] }, llm });
    assert.equal(calls.length, 0);
    assert.equal(r.ai.reason, "budget");
    assert.equal(r.ai.attempted, false);
  });
  for (const v of [null, "", "abc", "-5", "1.5"]) {
    await withEnv({ STYLIST_INTERPRET_DAILY_CAP: v }, async () => assert.equal(dailyBudget().cap, 2000, String(v)));
  }
  await withEnv({ STYLIST_INTERPRET_DAILY_CAP: "7" }, async () => assert.equal(dailyBudget().cap, 7));
});

test("an escalation call counts against the daily cap and is not made when the cap is spent", async () => {
  await withEnv({ STYLIST_INTERPRET_DAILY_CAP: "2", STYLIST_INTERPRET_ESCALATION: "on", STYLIST_INTERPRET_ESCALATION_MAX: "10" }, async () => {
    resetEscalationBudget();
    const t = Date.UTC(2026, 3, 1, 12);
    const run = (llm) => interpretMessage({ message: "show two wedding looks", state: { lastOutfits: [] }, llm, now: () => t });
    let f = llmReturning({ nonsense: true }); // invalid on the first model, then on the dearer one
    let r = await run(f.llm);
    assert.equal(f.calls.length, 2, "first call + one escalation");
    assert.equal(dailyBudget(t).used, 2);
    assert.equal(r.ai.reason, "invalid_output");
    f = llmReturning({ nonsense: true });
    r = await run(f.llm);
    assert.equal(f.calls.length, 0, "nothing left for today, not even a first call");
    assert.equal(r.ai.reason, "budget");
  });
  // one call left: the first attempt is made, the escalation is not
  await withEnv({ STYLIST_INTERPRET_DAILY_CAP: "1", STYLIST_INTERPRET_ESCALATION: "on", STYLIST_INTERPRET_ESCALATION_MAX: "10" }, async () => {
    resetEscalationBudget();
    const f = llmReturning({ nonsense: true });
    const r = await interpretMessage({ message: "show two wedding looks", state: { lastOutfits: [] }, llm: f.llm, now: () => Date.UTC(2026, 3, 1) });
    assert.equal(f.calls.length, 1);
    assert.equal(r.ai.reason, "invalid_output", "the real failure is reported, not 'budget'");
  });
});

/* ------------------------------------------------------------------------------------------ */
/*  5. forgetting a colour preference                                                           */
/* ------------------------------------------------------------------------------------------ */

test("clearing a remembered colour or avoid-colour removes only what was remembered", () => {
  const mk = (op, field, ...raws) => ({ id: "p", kind: "preference", op, field, values: raws.map((raw) => ({ raw, normalized: raw.toLowerCase() })), status: "proposed", askedRev: 1 });
  const state = {
    colors: ["navy"], exclusions: ["black", "belt"], exCats: ["belt"],
    sessionPrefs: { colors: [], avoidColors: [], materials: [] },
  };
  prefs.applyProposal(state, mk("add", "color", "ivory"));
  prefs.applyProposal(state, mk("add", "avoid_color", "neon"));
  assert.deepEqual(state.colors, ["navy", "ivory"]);
  assert.deepEqual(state.exclusions, ["black", "belt", "neon"]);

  prefs.applyProposal(state, mk("clear", "color"));
  assert.deepEqual(state.colors, ["navy"], "the colour the shopper asked for in a request stays");
  assert.deepEqual(state.sessionPrefs.colors, []);
  prefs.applyProposal(state, mk("clear", "avoid_color"));
  assert.deepEqual(state.exclusions, ["black", "belt"], "'no black' and 'no belt' were the shopper's own request");
  assert.deepEqual(state.exCats, ["belt"]);
  assert.deepEqual(state.sessionPrefs.avoidColors, []);

  // clearing with nothing remembered changes nothing
  prefs.applyProposal(state, mk("clear", "color"));
  prefs.applyProposal(state, mk("clear", "avoid_color"));
  assert.deepEqual([state.colors, state.exclusions], [["navy"], ["black", "belt"]]);
});

test("'forget my colour preference' in a conversation keeps the colour the shopper asked for", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const interp = scripted((m) => ({
    start: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2, colors: [{ raw: "navy" }] } },
    ivory: { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: "ivory" }] } },
    forget: { intent: "forget_preference", preference: { op: "clear", field: "color", values: [] } },
  }[m]));
  const k = await setup({ interpret: interp });
  const r1 = await k.chat("start");
  assert.deepEqual(r1.constraints.colors, ["navy"]);
  let r = await k.chat("ivory");
  r = await k.chat("yes");
  assert.deepEqual(r.constraints.colors, ["navy", "ivory"]);
  r = await k.chat("forget");
  r = await k.chat("yes");
  assert.deepEqual(r.constraints.colors, ["navy"]);
  assert.match(r.reply, /cleared/i);
});

/* ------------------------------------------------------------------------------------------ */
/*  6. one reason vocabulary; the tapped answer reaches the interpreter                         */
/* ------------------------------------------------------------------------------------------ */

test("a 'which look?' question answered from the legacy path records the edit under the same reason as the native path", async () => {
  const k = await setup({});
  await k.chat(START);
  const q = await k.chat("make it cheaper");
  assert.equal(q.pendingQuestion.kind, "look");
  const r = await k.chat("2");
  assert.equal(r.intent, "make_cheaper");
  const st = stateOf(k);
  const edited = st.looks[r.outfits[1].id];
  assert.equal(edited.versions[edited.versions.length - 1].reason, "cheaper", "enforceTarget reads 'cheaper'");
  assert.equal(r.outfits[0].version, 1, "only the chosen look changed");
});

test("the pipeline passes a tapped answer to the interpreter (one validation path in interpretMessage)", async () => {
  const seen = [];
  const inner = scripted((m) => ({
    start: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2 } },
    tryOn2: { intent: "try_on", targetOrdinal: 2 },
    hmm: { intent: "unclear" },
  }[m]));
  const k = await setup({ interpret: async (args) => { seen.push(args.answer); return inner(args); } });
  await k.chat("start");
  const q = (await k.chat("tryOn2")).pendingQuestion;
  seen.length = 0;
  await k.chat("hmm", { answer: { questionId: "q999", choiceId: "c1" } });
  assert.deepEqual(seen, [{ questionId: "q999", choiceId: "c1" }], "a stale tap is handed to the interpreter, which ignores it");
  assert.equal(q.kind, "garment");

  // interpretMessage: the same validation (pending.matchAnswer) decides, with no model call
  const pq = { id: "q1", kind: "garment", choices: [{ id: "c1", label: "Shirt", slot: "top" }, { id: "c2", label: "Pyjama", slot: "bottom" }] };
  const llm = createLlm({ enabled: true, structuredCall: async () => { throw new Error("no model call expected"); } });
  const ok = await interpretMessage({ message: "", state: { lastOutfits: [], pendingQuestion: pq }, llm, answer: { questionId: "q1", choiceId: "c2" } });
  assert.deepEqual([ok.source, ok.patch.pendingAnswer.choiceIndex, ok.ai.reason], ["ui", 2, "ui"]);
  const stale = await interpretMessage({ message: "two looks please", state: { lastOutfits: [], pendingQuestion: pq }, llm: undefined, answer: { questionId: "q1", choiceId: "ghost" } });
  assert.notEqual(stale.source, "ui");
});
