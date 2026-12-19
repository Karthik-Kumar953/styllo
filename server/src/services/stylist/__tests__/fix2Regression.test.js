/**
 * S-FIX2: regressions for the defects the live GPT-OSS-20B evaluation (M10.1) confirmed. Every test here failed before
 * the fix. No network, no model: scripted model outputs and fakes only.
 *
 *   1. general_advice was a dead end ("I did not quite catch that"); colour-pairing questions parsed as shopping.
 *   3. model patches that dropped what the shopper named (kurta / shirt / black pant) and prompt gaps.
 *   4. deterministic gaps: Hindi / Telugu negation after a colour, "shirt same unchi", "previous edited look",
 *      "pehla wala try karna hai", a shopping request that also states a standing preference.
 * (2, the rate-limit waste, is in llmRateLimit.test.js and services/__tests__/groqStructuredRateLimit.test.js.)
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLlm } = require("../llm");
const { parseMessage, detectColorQuestion } = require("../parser");
const { interpretMessage, SYSTEM_PROMPT, resetEscalationBudget } = require("../intelligence/interpret");
const T = require("../intelligence/turnPatch");
const P = require("../intelligence/pipeline");
const R = require("../intelligence/replies");
const composer = require("../composer");
const L = require("../lexicon");
const { setup, scripted, sigOf } = require("./fixtures/intelligenceKit");

const TE = /[\u0c00-\u0c7f]/u;
const HI = /[\u0900-\u097f]/u;
const NOT_CAUGHT = /did not quite catch|I did not catch|tell me the occasion, your budget/i;
const S2 = "Show two Hyderabad wedding looks under ₹4,000 each.";

const det = (m, state = {}) => T.fromParsed(parseMessage(m), { message: m, state });
const colorKeys = (terms) => terms.map((t) => t.normalized);

/* ------------------------------ scripted model plumbing (as in interpret.test.js) ------------------------------ */

const raw = (over = {}) => {
  const { constraints, ...rest } = over;
  return {
    intent: "recommend", targetOrdinal: null, targetSlot: null, edits: [],
    constraints: { occasion: null, timeOfDay: null, city: null, budgetMax: null, budgetScope: null, count: null, categories: [], colors: [], excludedColors: [], materials: [], style: null, gender: null, wardrobeOnly: null, ...(constraints || {}) },
    preference: { op: null, field: null, values: [] }, pendingAnswer: { choiceIndex: null, choiceText: null }, language: "en", script: "latin",
    ...rest,
  };
};
const fakeLlm = (answer) => createLlm({ enabled: true, structuredCall: async (a) => ({ value: structuredClone(answer), model: a.model, usage: { prompt_tokens: 1, completion_tokens: 1 } }) });
const LOOKS = [{ id: "L1", items: [{ slot: "top", name: "Ivory Nehru Collar Shirt", color: "ivory" }, { slot: "bottom", name: "Navy Chino", color: "navy" }] }];
const run = (message, model, state = { lastOutfits: structuredClone(LOOKS) }) => interpretMessage({ message, state, language: "en", llm: fakeLlm(model) });

/* =============================== 1. general_advice =============================== */

test("1 deterministic: colour-pairing questions are general_advice with the colour, in every language", () => {
  const cases = [
    ["What colours go well with navy?", "navy"],
    ["what goes with navy", "navy"],
    ["Which colour goes well with maroon?", "maroon"],
    ["what colour should I pair with olive", "olive"],
    ["navy ke saath kaunsa rang achha lagega", "navy"],
    ["kaun sa rang maroon ke saath jachega", "maroon"],
    ["नेवी के साथ कौन सा रंग अच्छा लगेगा", "navy"],
    ["నేవీతో ఏ రంగు బాగుంటుంది", "navy"],
    ["నేవీ కి ఏ రంగు బాగుంటుంది", "navy"],
    ["navy ki ye rangu baguntundi", "navy"],
  ];
  for (const [msg, color] of cases) {
    const p = det(msg);
    assert.equal(p.intent, "general_advice", msg);
    assert.deepEqual(colorKeys(p.constraints.colors), [color], msg);
    assert.equal(p.source, "deterministic");
  }
});

test("1 deterministic near-misses stay shopping requests (never advice)", () => {
  for (const msg of ["pants that go with this shirt", "Is shirt ke saath black pant dikhao.", "what goes with my navy trousers", "show me navy shirts", "navy chahiye", "what goes with navy under 3000", "which colours go with the second look", "make the first look navy"]) {
    assert.notEqual(det(msg).intent, "general_advice", msg);
  }
  assert.equal(detectColorQuestion("hello"), null);
});

test("1 colour pairing comes from the app's own tables: neutrals from the lexicon, accents from composer.FRIENDLY_PAIRS", () => {
  const navy = P.colorPairing("navy");
  assert.deepEqual(navy, { color: "navy", neutral: true, neutrals: ["white", "cream", "ivory", "beige", "grey"], accents: ["mustard"] });
  const maroon = P.colorPairing("maroon");
  assert.equal(maroon.neutral, false);
  assert.ok(maroon.accents.includes("gold"));
  for (const key of Object.keys(L.COLORS)) {
    const pr = P.colorPairing(key);
    assert.ok(pr.neutrals.every((c) => L.NEUTRAL_COLORS.has(c) && c !== key && composer.harmony(key, c) === 2), key);
    assert.ok(pr.accents.every((c) => L.COLORS[c] && !L.NEUTRAL_COLORS.has(c) && composer.FRIENDLY_PAIRS.some(([a, b]) => (a === key && b === c) || (a === c && b === key))), `${key}: accents must be real friendly pairs`);
  }
  assert.equal(P.colorPairing("pastel"), null);
});

test("1 engine, deterministic: 'What colours go well with navy?' answers from colour knowledge: no search, looks untouched", async () => {
  const k = await setup();
  const r1 = await k.chat(S2);
  const calls = k.fx.catalog.calls.length;
  const r2 = await k.chat("What colours go well with navy?");
  assert.equal(r2.intent, "general_advice");
  assert.match(r2.reply, /^Navy pairs easily with white, cream, ivory, beige and grey\./);
  assert.match(r2.reply, /mustard/);
  assert.match(r2.reply, /outfits in navy/i, "offers to show outfits");
  assert.doesNotMatch(r2.reply, NOT_CAUGHT);
  assert.deepEqual(sigOf(r2), sigOf(r1), "the looks on screen are unchanged");
  assert.equal(k.fx.catalog.calls.length, calls, "no catalogue search");
  assert.equal(r2.pendingQuestion, null);
});

test("1 engine, deterministic, no looks yet: advice, not a shopping search and not the 'did not catch that' reply", async () => {
  const k = await setup();
  const r = await k.chat("What colours go well with navy?");
  assert.equal(r.intent, "general_advice");
  assert.equal(r.outfits.length, 0);
  assert.equal(k.fx.catalog.calls.length, 0);
  assert.match(r.reply, /Navy pairs easily with/);
});

test("1 engine, model path (live EN3): general_advice with an EMPTY patch still answers with the colour the shopper named", async () => {
  const k = await setup({ interpret: scripted({ "What colours go well with navy?": { intent: "general_advice" } }) });
  const r = await k.chat("What colours go well with navy?");
  assert.equal(r.intent, "general_advice");
  assert.match(r.reply, /Navy pairs easily with white, cream, ivory, beige and grey/);
  assert.doesNotMatch(r.reply, NOT_CAUGHT);
  assert.equal(r.meta.interpretation, "model");
});

test("1 general fashion questions without a colour get an honest account of what the stylist does, never 'did not catch that'", async () => {
  const k = await setup({ interpret: scripted({ [S2]: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2 } }, "How do I look taller?": { intent: "general_advice" } }) });
  const before = await k.chat(S2);
  assert.equal(before.outfits.length, 2);
  const r = await k.chat("How do I look taller?");
  assert.equal(r.intent, "general_advice");
  assert.doesNotMatch(r.reply, NOT_CAUGHT);
  assert.match(r.reply, /shopping stylist/i);
  assert.match(r.reply, /occasion, budget and city/i);
  assert.deepEqual(sigOf(r), sigOf(before), "the looks stay on screen, unchanged");
});

test("1 a colour the stylist has no notes for is said honestly, not invented", async () => {
  const k = await setup({ interpret: scripted({ "what goes with pastel": { intent: "general_advice", constraints: { colors: [{ raw: "pastel" }] } } }) });
  const r = await k.chat("what goes with pastel");
  assert.match(r.reply, /do not have pairing notes for "pastel"/);
  assert.doesNotMatch(r.reply, /pairs easily/);
});

test("1 advice in Telugu and Hindi: native script, localized colour names, offers outfits", async () => {
  const k = await setup();
  const te = await k.chat("నేవీతో ఏ రంగు బాగుంటుంది", { language: "te" });
  assert.equal(te.intent, "general_advice");
  assert.match(te.reply, TE);
  assert.match(te.reply, /నేవీ/);
  assert.match(te.reply, /తెలుపు/, "white, in Telugu");
  assert.doesNotMatch(te.reply, /white|cream|navy/i, "no English colour names in a Telugu reply");
  const hi = await k.chat("नेवी के साथ कौन सा रंग अच्छा लगेगा", { language: "hi" });
  assert.equal(hi.intent, "general_advice");
  assert.match(hi.reply, HI);
  assert.match(hi.reply, /सफेद/);
  assert.doesNotMatch(hi.reply, /white|cream|navy/i);
  const roman = await k.chat("navy ke saath kaunsa rang achha lagega", { language: "hi" });
  assert.equal(roman.intent, "general_advice");
  assert.match(roman.reply, HI);
});

test("1 every advice reply template exists in en, te and hi", () => {
  for (const lang of ["en", "te", "hi"]) {
    assert.ok(R.reply("adviceColor", { color: "x", neutrals: ["a", "b"], accents: ["c"], hasLooks: true }, lang).length > 40, lang);
    assert.ok(R.reply("adviceGeneral", {}, lang).length > 40, lang);
    assert.ok(R.reply("adviceColorUnknown", { raw: "pastel" }, lang).includes("pastel"), lang);
  }
});

/* =============================== 3. model patches that dropped what the shopper named =============================== */

test("3 live EN4: 'festive wear' is not a garment (dropped) and the rules' kurta is merged in", async () => {
  const r = await run("Find me a festive kurta under 3500 for a Diwali party in Hyderabad.", raw({ constraints: { categories: ["festive wear"], occasion: "festival", city: "Hyderabad", budgetMax: 3500, budgetScope: "perLook", count: 1 } }));
  assert.equal(r.source, "model");
  assert.deepEqual(r.patch.constraints.categories, ["kurta"]);
  assert.ok(r.ai.notes.includes("uncorroborated_categories"), "the model's phrase was rejected");
  assert.ok(r.ai.notes.includes("merged_rules_categories"));
  assert.equal(r.patch.constraints.budgetMax, 3500);
});

test("3 live RT4: a model that names no garment for 'formal shirt kavali' gets 'shirt' from the rules", async () => {
  const r = await run("Hyderabad lo office ki formal shirt kavali, budget 2000 lopu", raw({ constraints: { occasion: "office", city: "Hyderabad", budgetMax: 2000, budgetScope: "perLook", count: 1, style: "formal" } }), {});
  assert.equal(r.source, "model");
  assert.deepEqual(r.patch.constraints.categories, ["shirt"]);
  assert.ok(r.ai.notes.includes("merged_rules_categories"));
});

test("3 live RH1: an EMPTY model patch for 'is shirt ke saath black pant dikhao' gets black, the pant and the shirt to match with", async () => {
  const r = await run("Is shirt ke saath black pant dikhao.", raw({ targetSlot: null }));
  assert.equal(r.source, "model");
  assert.deepEqual(colorKeys(r.patch.constraints.colors), ["black"]);
  assert.deepEqual(r.patch.constraints.categories, ["pants"]);
  assert.equal(r.patch.targetSlot, "top");
  assert.ok(["merged_rules_colors", "merged_rules_categories", "merged_rules_slot"].every((n) => r.ai.notes.includes(n)), JSON.stringify(r.ai.notes));
});

test("3 the merge never overrides what the model did say, and only fills a shopping request", async () => {
  const kept = await run("Is shirt ke saath black pant dikhao.", raw({ targetSlot: "top", constraints: { colors: [{ raw: "black" }], categories: ["pant"] } }));
  assert.deepEqual(kept.patch.constraints.categories, ["pant"], "the model's own word stays");
  assert.ok(!(kept.ai.notes || []).some((n) => n.startsWith("merged_rules")), JSON.stringify(kept.ai.notes));
  const explain = await run("Is shirt ke saath black pant dikhao.", raw({ intent: "explain", targetOrdinal: 1 }));
  assert.deepEqual(explain.patch.constraints.colors, [], "an explain turn is not given shopping constraints");
});

test("3 the merge reads the SHOPPER'S message only: a colour in a look name is never merged in", async () => {
  const st = { lastOutfits: [{ id: "L1", items: [{ slot: "top", name: "Black Silk Kurta", color: "black" }] }] };
  const r = await run("show me something nice", raw({ constraints: { occasion: "party" } }), st);
  assert.deepEqual(r.patch.constraints.colors, []);
  assert.deepEqual(r.patch.constraints.categories, []);
});

test("3 the merge also fills a missed exclusion", async () => {
  const r = await run("Bangalore mein party ke liye kuch casual chahiye, black nahi chahiye", raw({ constraints: { occasion: "party", city: "Bengaluru", style: "casual" } }), {});
  assert.deepEqual(colorKeys(r.patch.constraints.excludedColors), ["black"]);
  assert.deepEqual(r.patch.constraints.colors, []);
});

test("3 prompt: named-garment rule, no style/occasion phrases as categories, the try-on example in Telugu, Hindi and romanized, and the style vocabulary kept", () => {
  assert.match(SYSTEM_PROMPT, /categories lists the garments the shopper NAMES/);
  assert.match(SYSTEM_PROMPT, /Never a style or occasion phrase/);
  assert.match(SYSTEM_PROMPT, /festive wear/);
  assert.match(SYSTEM_PROMPT, /means categories \[that garment\]/);
  assert.ok(SYSTEM_PROMPT.includes("రెండో లుక్‌లో షర్ట్ ట్రై చేయాలి"), "the Telugu try example");
  assert.match(SYSTEM_PROMPT, /pehla wala try karna hai/);
  assert.match(SYSTEM_PROMPT, /try cheyyi/);
  assert.match(SYSTEM_PROMPT, /try_on \(the shopper wants to TRY a look on: NOT edit_look/);
  assert.match(SYSTEM_PROMPT, /constraints\.style is one of: traditional, formal, indo-western, casual/);
  assert.match(SYSTEM_PROMPT, /constraints\.occasion uses one of these/);
  assert.match(SYSTEM_PROMPT, /general_advice, colors \[navy\]/);
});

test("3 a recommendation may carry one standing preference alongside; a forget never rides along", () => {
  const v = T.validateTurnPatch(raw({ preference: { op: "add", field: "material", values: [{ raw: "linen" }] } }), { message: "x" });
  assert.deepEqual(v.patch.preference, { op: "add", field: "material", values: [{ raw: "linen", normalized: null }] });
  const forget = T.validateTurnPatch(raw({ preference: { op: "clear", field: "color", values: [] } }), { message: "x" });
  assert.equal(forget.patch.preference, null);
});

/* =============================== 4. deterministic gaps =============================== */

test("4 RH5: 'black nahi chahiye' excludes black; the rest of the request survives", () => {
  const p = det("Bangalore mein party ke liye kuch casual chahiye, black nahi chahiye");
  assert.equal(p.intent, "recommend");
  assert.deepEqual(colorKeys(p.constraints.excludedColors), ["black"]);
  assert.deepEqual(p.constraints.colors, []);
  assert.deepEqual([p.constraints.city, p.constraints.occasion, p.constraints.style], ["Bengaluru", "party", "casual"], "'casual chahiye' must not be read as negated");
});

test("4 negation after a colour: Hindi / Telugu words, script and romanized", () => {
  for (const msg of ["kala nahin chahiye", "red mat dikhana", "neela vaddu", "black color nahi chahiye", "నలుపు వద్దు", "काला नहीं चाहिए", "लाल मत दिखाओ"]) {
    const p = parseMessage(msg);
    assert.equal(p.slots.colors.length, 0, `${msg}: not wanted`);
    assert.equal(p.slots.exclusions.length, 1, `${msg}: excluded`);
  }
});

test("4 near-misses: wanting a colour, 'nahi pata', and words that merely start with 'mat' are not negations", () => {
  for (const [msg, want] of [["black chahiye", ["black"]], ["Mujhe black chahiye", ["black"]], ["nahi pata, black chahiye", ["black"]], ["black matching shirt dikhao", ["black"]], ["white ya black nahi pata", ["black", "white"]], ["I want black", ["black"]]]) {
    const p = parseMessage(msg);
    assert.deepEqual([...p.slots.colors].sort(), want, msg);
    assert.deepEqual(p.slots.exclusions, [], msg);
  }
});

test("4 RH5 engine: no black item is shown and the party / city survive", async () => {
  const k = await setup();
  const r = await k.chat("Bangalore mein party ke liye kuch casual chahiye, black nahi chahiye");
  assert.ok(r.outfits.length > 0);
  assert.ok(r.outfits.every((o) => o.items.every((i) => i.color !== "black")), "no black item");
  assert.equal(r.constraints.occasion, "party");
  assert.deepEqual(r.constraints.exclusions || r.constraints.excludedColors || [], ["black"]);
});

test("4 RT1: 'shirt same unchi pant change chey' keeps the top and replaces the bottom of look 2", async () => {
  const p = det("Second outfit lo shirt same unchi pant change chey.", { lastOutfits: [{}, {}] });
  assert.equal(p.intent, "edit_look");
  assert.equal(p.targetOrdinal, 2);
  assert.deepEqual(p.edits.map((e) => `${e.op}:${e.slot}`), ["keep:top", "replace:bottom"]);
  const k = await setup();
  const before = await k.chat(S2);
  const after = await k.chat("Second outfit lo shirt same unchi pant change chey.");
  const top = (o) => o.items.find((i) => i.slot === "top").productId;
  const bottom = (o) => o.items.find((i) => i.slot === "bottom").productId;
  assert.equal(top(after.outfits[1]), top(before.outfits[1]), "shirt kept");
  assert.notEqual(bottom(after.outfits[1]), bottom(before.outfits[1]), "trousers changed");
  assert.deepEqual(sigOf({ outfits: [after.outfits[0]] }).map((s) => s.replace(/@\d+/, "")), sigOf({ outfits: [before.outfits[0]] }).map((s) => s.replace(/@\d+/, "")), "look 1 untouched");
});

test("4 RT1 near-miss: the old cheaper-with-keep phrasing still keeps the shirt exactly once", () => {
  const p = det("second look lo shirt same unchi konchem cheap ga cheyyi", { lastOutfits: [{}, {}] });
  assert.deepEqual(p.edits.map((e) => `${e.op}:${e.slot}`), ["keep:top", "cheaper:null"]);
});

test("4 MT3: 'previous edited look' shows the previous version of the most recently edited look", async () => {
  assert.equal(det("Show me the previous edited look.").intent, "show_previous_version");
  assert.equal(det("show me the previous version").intent, "show_previous_version");
  const k = await setup();
  await k.chat(S2);
  const edited = await k.chat("Second look lo shirt same unchi konchem cheap ga cheyyi.");
  assert.equal(edited.outfits[1].version, 2);
  const r = await k.chat("Show me the previous edited look.");
  assert.equal(r.intent, "show_previous_version");
  assert.equal(r.outfits[1].version, 1, "look 2 is back at version 1");
  assert.equal(r.outfits[0].version, 1);
  assert.match(r.reply, /look 2 as it was before/i);
});

test("4 RH4: 'pehla wala try karna hai' is a try-on of look 1 (and 'pehla wala dikhao' is not)", async () => {
  const p = det("pehla wala try karna hai");
  assert.deepEqual([p.intent, p.targetOrdinal], ["try_on", 1]);
  assert.notEqual(det("pehla wala dikhao").intent, "try_on");
  const k = await setup();
  const before = await k.chat(S2);
  const r = await k.chat("pehla wala try karna hai");
  assert.equal(r.intent, "try_on");
  assert.equal(r.pendingQuestion && r.pendingQuestion.kind, "garment", "look 1 has several garments: asks which");
  const look1 = before.outfits[0].items.map((i) => i.name);
  assert.ok(r.pendingQuestion.choices.length >= 2 && r.pendingQuestion.choices.every((c) => look1.includes(c.label)), "the garments of LOOK 1");
  assert.deepEqual(sigOf(r), sigOf(before), "nothing changes");
});

test("4 Telugu try phrasing maps to try_on with ordinal and slot", () => {
  const p = det("రెండో లుక్‌లో షర్ట్ ట్రై చేయాలి");
  assert.deepEqual([p.intent, p.targetOrdinal, p.targetSlot], ["try_on", 2, "top"]);
  assert.equal(det("second look try cheyyali").intent, "try_on");
});

test("4 CX4: a shopping request that also states a preference keeps budget, city, occasion and the tie exclusion; cotton is proposed", async () => {
  const msg = "Office wear in Bengaluru under ₹4,000, I usually prefer cotton, and no ties please.";
  const p = det(msg);
  assert.equal(p.intent, "recommend");
  assert.deepEqual([p.constraints.budgetMax, p.constraints.city, p.constraints.occasion], [4000, "Bengaluru", "office"]);
  assert.deepEqual(p.preference, { op: "add", field: "material", values: [{ raw: "cotton", normalized: "cotton" }] });
  assert.deepEqual(T.legacyOf(p).slots.excludeCategories, ["tie"]);

  const k = await setup();
  const r = await k.chat(msg);
  assert.ok(r.outfits.length > 0, "the shopping request ran");
  assert.equal(r.constraints.budget, 4000);
  assert.ok(r.outfits.every((o) => o.total <= 4000));
  assert.ok(r.outfits.every((o) => o.items.every((i) => !/tie/i.test(i.name))), "no tie");
  assert.equal(r.constraints.city, "Bengaluru");
  assert.equal(r.pendingQuestion.kind, "preference", "cotton is asked, not applied");
  assert.deepEqual(r.proposals.map((x) => [x.field, x.status, x.values.map((v) => v.normalized)]), [["material", "proposed", ["cotton"]]]);
  assert.match(r.reply, /prefer cotton/i);
  assert.match(r.reply, /Look 1:/, "the looks are in the same reply");
  const st = k.engine.store.get(k.convId()).state;
  assert.deepEqual(st.sessionPrefs, { colors: [], avoidColors: [], materials: [] }, "nothing applied silently");

  // accepting applies for this conversation only
  const yes = await k.chat("yes");
  assert.equal(yes.proposals[0].status, "applied_session");
  assert.deepEqual(sigOf(yes), sigOf(r), "looks unchanged by the answer");
});

test("4 CX4 near-misses: a plain preference statement is still only a proposal; remember + colour is not applied to the same search", async () => {
  for (const msg of ["I usually prefer cotton", "I always wear cotton to office", "Remember that I like ivory"]) {
    const p = det(msg);
    assert.equal(p.intent, "remember_preference", msg);
  }
  const p = det("remember I like ivory, show me wedding looks under 5000");
  assert.equal(p.intent, "recommend");
  assert.equal(p.preference.field, "color");
  assert.deepEqual(p.constraints.colors, [], "ivory is proposed, not searched");
  assert.deepEqual(T.legacyOf(p).slots.colors, []);
  assert.equal(p.constraints.budgetMax, 5000);
});

test("4 CX4 on the model path: a model recommendation with a rode-along preference is proposed after the looks", async () => {
  const msg = "party looks in Hyderabad under 3000, I usually like linen";
  const k = await setup({ interpret: scripted({ [msg]: { intent: "recommend", constraints: { occasion: "party", city: "Hyderabad", budgetMax: 3000 }, preference: { op: "add", field: "material", values: [{ raw: "linen" }] } } }) });
  const r = await k.chat(msg);
  assert.ok(r.outfits.length > 0);
  assert.equal(r.pendingQuestion.kind, "preference");
  assert.equal(r.proposals[0].values[0].raw, "linen");
});
