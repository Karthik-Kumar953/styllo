const test = require("node:test");
const assert = require("node:assert/strict");
const { parseMessage, detectPreference, detectRedisplay, extractOrdinalAny } = require("../parser");
const L = require("../lexicon");
const { INTENTS, SLOTS, EDIT_OPS, LIMITS } = require("../intelligence/contracts");
const T = require("../intelligence/turnPatch");

const parse = (m, state = {}) => T.fromParsed(parseMessage(m), { message: m, state });

/* ------------------------------- the model schema ------------------------------- */

const ALLOWED_KEYWORDS = new Set(["type", "enum", "properties", "required", "additionalProperties", "items"]);
function checkStrict(node, path = "$") {
  const problems = [];
  if (Array.isArray(node)) return node.flatMap((n, i) => checkStrict(n, `${path}[${i}]`));
  if (node === null || typeof node !== "object") return problems;
  if (node.type === "object" || (Array.isArray(node.type) && node.type.includes("object"))) {
    if (node.additionalProperties !== false) problems.push(`${path}: additionalProperties must be false`);
    const keys = Object.keys(node.properties || {});
    const req = node.required || [];
    if (keys.length !== req.length || !keys.every((k) => req.includes(k))) problems.push(`${path}: every property must be required`);
    for (const k of keys) problems.push(...checkStrict(node.properties[k], `${path}.properties.${k}`));
  }
  if (node.type === "array") problems.push(...checkStrict(node.items, `${path}.items`));
  const bad = Object.keys(node).filter((k) => !ALLOWED_KEYWORDS.has(k));
  if (bad.length) problems.push(`${path}: unsupported keyword ${bad.join(",")}`);
  return problems;
}

test("TURN_PATCH_SCHEMA is strict-compatible: every object closed, every key required, only allowed keywords", () => {
  assert.deepEqual(checkStrict(T.TURN_PATCH_SCHEMA), []);
  const props = T.TURN_PATCH_SCHEMA.properties;
  assert.deepEqual(props.intent.enum, [...INTENTS]);
  assert.deepEqual(props.targetSlot.enum, [...SLOTS, null]);
  assert.deepEqual(props.edits.items.properties.op.enum, [...EDIT_OPS]);
  assert.ok(!("source" in props), "source is set by the server, never by the model");
  for (const forbidden of ["productId", "variantId", "price", "storeId"]) assert.ok(!JSON.stringify(T.TURN_PATCH_SCHEMA).includes(forbidden));
  // terms from the model carry only raw
  assert.deepEqual(Object.keys(props.constraints.properties.colors.items.properties), ["raw"]);
  assert.doesNotThrow(() => JSON.stringify(T.TURN_PATCH_SCHEMA));
});

/* ---------------------------------- validation ---------------------------------- */

const raw = (over = {}) => {
  const { constraints, ...rest } = over;
  return {
    intent: "recommend", targetOrdinal: null, targetSlot: null, edits: [],
    constraints: { occasion: null, timeOfDay: null, city: null, budgetMax: null, budgetScope: null, count: null, categories: [], colors: [], excludedColors: [], materials: [], style: null, gender: null, wardrobeOnly: null, ...(constraints || {}) },
    preference: { op: null, field: null, values: [] }, pendingAnswer: { choiceIndex: null, choiceText: null }, language: "en", script: "latin",
    ...rest,
  };
};

test("validateTurnPatch rejects an unknown intent and non-objects, never throws", () => {
  for (const bad of [null, undefined, "recommend", 7, [], { intent: "drop_tables" }, { intent: 5 }, {}]) {
    const r = T.validateTurnPatch(bad);
    assert.equal(r.ok, false);
    assert.equal(r.patch, null);
    assert.ok(r.errors.length);
  }
  assert.deepEqual(T.validateTurnPatch({ intent: "drop_tables" }).errors, ["unknown_intent"]);
});

test("validateTurnPatch returns a full patch with every key present", () => {
  const r = T.validateTurnPatch({ intent: "explain" });
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.patch).sort(), ["constraints", "edits", "intent", "language", "pendingAnswer", "preference", "script", "source", "targetOrdinal", "targetSlot"]);
  assert.deepEqual(Object.keys(r.patch.constraints).sort(), Object.keys(T.emptyPatch().constraints).sort());
  assert.equal(r.patch.source, "model");
  assert.deepEqual(r.patch.edits, []);
});

test("unknown keys are dropped everywhere, including forged ids, prices and store ids", () => {
  const forged = raw({
    intent: "edit_look",
    productId: "p-999", variantId: "v-1", price: 1, storeId: "s-1", source: "ui", permissions: ["admin"],
    edits: [{ op: "replace", slot: "top", color: "navy", productId: "p-7", price: 10, variantId: "v-2" }],
    constraints: { budgetMax: 3000, storeId: "s-9", productId: "p-8", colors: [{ raw: "navy", normalized: "FORGED", productId: "p-3" }] },
  });
  forged.constraints.productId = "p-8";
  const { ok, patch } = T.validateTurnPatch(forged);
  assert.ok(ok);
  const json = JSON.stringify(patch);
  for (const k of ["productId", "variantId", "price", "storeId", "permissions", "p-999", "FORGED"]) assert.ok(!json.includes(k), `${k} must not survive`);
  assert.equal(patch.source, "model", "a model cannot claim source ui");
  assert.deepEqual(patch.edits, [{ op: "replace", slot: "top", color: { raw: "navy", normalized: null } }]);
  assert.deepEqual(patch.constraints.colors, [{ raw: "navy", normalized: null }], "normalized comes from the server only");
});

test("count is clamped to 1..maxCount, budget to whole rupees 1..maxBudget", () => {
  const c = (over) => T.validateTurnPatch(raw({ constraints: over })).patch.constraints;
  assert.equal(c({ count: 99 }).count, LIMITS.maxCount);
  assert.equal(c({ count: 0 }).count, null);
  assert.equal(c({ count: -2 }).count, null);
  assert.equal(c({ count: "3" }).count, 3);
  assert.equal(c({ count: 2.6 }).count, 3);
  assert.equal(c({ count: "many" }).count, null);
  assert.equal(c({ budgetMax: 4000.4 }).budgetMax, 4000);
  assert.equal(c({ budgetMax: 99_999_999 }).budgetMax, LIMITS.maxBudget);
  assert.equal(c({ budgetMax: 0 }).budgetMax, null);
  assert.equal(c({ budgetMax: -5 }).budgetMax, null);
  assert.equal(c({ budgetMax: "₹4,000" }).budgetMax, null, "only plain numbers; the model must send an integer");
  assert.equal(c({ budgetMax: "4,000" }).budgetMax, 4000);
  assert.equal(c({ budgetScope: "perLook" }).budgetScope, null, "a scope without a budget is meaningless");
  assert.equal(c({ budgetMax: 100, budgetScope: "perLook" }).budgetScope, "perLook");
  assert.equal(c({ budgetMax: 100, budgetScope: "weekly" }).budgetScope, null);
});

test("text is trimmed and capped, arrays are bounded, unknown slots and values become null", () => {
  const long = "x".repeat(500);
  const r = T.validateTurnPatch(raw({
    targetSlot: "wings",
    edits: Array.from({ length: 20 }, (_, i) => ({ op: i % 2 ? "keep" : "cheaper", slot: i === 0 ? "wings" : "top", color: null })).concat([{ op: "explode", slot: "top", color: null }]),
    constraints: {
      occasion: `  ${long}  `, city: "  Hyd\u0000erabad  ", style: long, gender: "other", timeOfDay: "midnight",
      categories: Array.from({ length: 20 }, (_, i) => `cat${i}`),
      colors: Array.from({ length: 20 }, (_, i) => ({ raw: `c${i}` })).concat([{ raw: "   " }, { nope: 1 }, "navy"]),
      materials: [{ raw: long }],
    },
  }));
  const p = r.patch;
  assert.equal(p.targetSlot, null);
  assert.ok(r.warnings.includes("unknown_slot"));
  assert.equal(p.edits.length, LIMITS.maxEditOps);
  assert.ok(p.edits.every((e) => EDIT_OPS.includes(e.op)));
  assert.equal(p.edits[0].slot, null, "unknown slot -> null");
  assert.ok(p.constraints.occasion.length <= LIMITS.maxText);
  assert.equal(p.constraints.city, "Hyderabad");
  assert.ok(p.constraints.style.length <= LIMITS.maxText);
  assert.equal(p.constraints.gender, null);
  assert.equal(p.constraints.timeOfDay, null);
  assert.equal(p.constraints.categories.length, LIMITS.maxList);
  assert.equal(p.constraints.colors.length, LIMITS.maxList);
  assert.ok(p.constraints.materials[0].raw.length <= LIMITS.maxText);
});

test("garment words and aliases map onto contract slots; 'layer' is outerwear", () => {
  const slot = (s) => T.validateTurnPatch(raw({ targetSlot: s })).patch.targetSlot;
  assert.equal(slot("top"), "top");
  assert.equal(slot("layer"), "outerwear");
  assert.equal(slot("shirt"), "top");
  assert.equal(slot("trousers"), "bottom");
  assert.equal(slot("Shoes"), "footwear");
  assert.equal(slot("saree"), "set");
  assert.equal(slot("hat"), null);
  assert.equal(slot(7), null);
});

test("ordinals must be positive integers within the registry", () => {
  const o = (v) => T.validateTurnPatch(raw({ targetOrdinal: v })).patch.targetOrdinal;
  assert.equal(o(2), 2);
  assert.equal(o("3"), 3);
  assert.equal(o(0), null);
  assert.equal(o(-1), null);
  assert.equal(o(500), null);
  assert.equal(o(null), null);
});

test("preference and pending-answer intents without a usable payload degrade to unclear", () => {
  assert.equal(T.validateTurnPatch(raw({ intent: "remember_preference" })).patch.intent, "unclear");
  assert.equal(T.validateTurnPatch(raw({ intent: "forget_preference", preference: { op: "clear", field: "colour", values: [] } })).patch.intent, "unclear", "field outside the allowlist");
  assert.equal(T.validateTurnPatch(raw({ intent: "remember_preference", preference: { op: "set", field: "color", values: [] } })).patch.intent, "unclear", "set needs values");
  const forget = T.validateTurnPatch(raw({ intent: "forget_preference", preference: { op: "clear", field: "color", values: [] } })).patch;
  assert.deepEqual(forget.preference, { op: "clear", field: "color", values: [] });
  assert.equal(T.validateTurnPatch(raw({ intent: "answer_pending" })).patch.intent, "unclear");
  const ans = T.validateTurnPatch(raw({ intent: "answer_pending", pendingAnswer: { choiceIndex: 2, choiceText: "Shirt." } })).patch;
  assert.deepEqual(ans.pendingAnswer, { choiceIndex: 2, choiceText: "Shirt." });
  // payload on an unrelated intent is dropped
  assert.equal(T.validateTurnPatch(raw({ intent: "explain", preference: { op: "add", field: "color", values: [{ raw: "red" }] } })).patch.preference, null);
});

test("script follows the message and Telugu / Devanagari text is answered in that language", () => {
  const v = (message, language) => T.validateTurnPatch(raw({ language: "en", script: "latin" }), { message, language }).patch;
  assert.deepEqual([v("రెండో లుక్", "en").language, v("రెండో లుక్", "en").script], ["te", "telugu"]);
  assert.deepEqual([v("दूसरा लुक", "en").language, v("दूसरा लुक", "en").script], ["hi", "devanagari"]);
  assert.deepEqual([v("second look", "te").language, v("second look", "te").script], ["te", "latin"]);
  assert.equal(v("second look").language, "en");
});

test("the occasion and style are canonicalised when the lexicon knows them", () => {
  const p = T.validateTurnPatch(raw({ constraints: { occasion: "Hyderabad wedding", style: "ethnic wear", city: "visakhapatnam" } })).patch;
  assert.equal(p.constraints.occasion, "wedding");
  assert.equal(p.constraints.style, "traditional");
  assert.equal(p.constraints.city, "Visakhapatnam");
  assert.equal(T.validateTurnPatch(raw({ constraints: { occasion: "garden picnic" } })).patch.constraints.occasion, "garden picnic");
});

/* --------------------------------- term normalising --------------------------------- */

test("normalizeTerms keeps raw exactly; ivory stays ivory and never becomes cream", () => {
  const patch = T.emptyPatch({ intent: "recommend", constraints: { colors: [{ raw: "Ivory", normalized: null }, { raw: "off white", normalized: null }, { raw: "navy blue", normalized: null }, { raw: "rainbow", normalized: null }], excludedColors: [{ raw: "काला", normalized: null }], materials: [{ raw: "Cotton", normalized: null }, { raw: "pashmina", normalized: null }] } });
  const before = JSON.stringify(patch);
  const out = T.normalizeTerms(patch);
  assert.equal(JSON.stringify(patch), before, "input must not be mutated");
  assert.deepEqual(out.constraints.colors, [
    { raw: "Ivory", normalized: "ivory" },
    { raw: "off white", normalized: "cream" },
    { raw: "navy blue", normalized: "navy" },
    { raw: "rainbow", normalized: null },
  ]);
  assert.deepEqual(out.constraints.excludedColors, [{ raw: "काला", normalized: "black" }]);
  assert.deepEqual(out.constraints.materials, [{ raw: "Cotton", normalized: "cotton" }, { raw: "pashmina", normalized: null }]);
  assert.equal(L.COLORS.cream.includes("ivory"), false);
  assert.ok(L.COLORS.ivory.includes("ivory"));
});

test("normalizeTerms covers edit colours and preference values by field", () => {
  const patch = T.emptyPatch({
    intent: "edit_look",
    edits: [{ op: "recolor", slot: "top", color: { raw: "ఎరుపు", normalized: null } }, { op: "cheaper", slot: null, color: null }],
  });
  assert.equal(T.normalizeTerms(patch).edits[0].color.normalized, "red");
  const pref = T.emptyPatch({ intent: "remember_preference", preference: { op: "add", field: "material", values: [{ raw: "silk", normalized: null }, { raw: "neon", normalized: null }] } });
  assert.deepEqual(T.normalizeTerms(pref).preference.values, [{ raw: "silk", normalized: "silk" }, { raw: "neon", normalized: null }]);
  const avoid = T.emptyPatch({ intent: "remember_preference", preference: { op: "add", field: "avoid_color", values: [{ raw: "neon", normalized: null }, { raw: "red", normalized: null }] } });
  assert.deepEqual(T.normalizeTerms(avoid).preference.values.map((t) => t.normalized), [null, "red"]);
});

test("emptyPatch has every key and merges overrides into constraints", () => {
  const e = T.emptyPatch();
  assert.equal(e.intent, "unclear");
  assert.equal(e.source, "deterministic");
  const p = T.emptyPatch({ intent: "recommend", constraints: { count: 2 }, language: "te" });
  assert.equal(p.constraints.count, 2);
  assert.equal(p.constraints.city, null);
  assert.equal(p.language, "te");
  assert.notEqual(T.emptyPatch().constraints, T.emptyPatch().constraints);
});

/* --------------------------- parser and lexicon additions --------------------------- */

test("parser: up to three words may sit between the number and looks", () => {
  const n = (m) => parseMessage(m).slots.count;
  assert.equal(n("Show two Hyderabad wedding looks under ₹4,000 each."), 2);
  assert.equal(n("3 cotton kurta options please"), 3);
  assert.equal(n("రెండు హైదరాబాద్ పెళ్లి లుక్స్ చూపించండి"), 2);
  assert.equal(n("4 more casual office looks"), 4);
  assert.equal(n("show me 3 outfits"), 3);
  // glue words and money words do not make a count
  assert.equal(n("make one of the looks cheaper"), undefined);
  assert.equal(n("a 5 thousand rupees outfit"), undefined);
  assert.equal(n("5 hazaar ka outfit"), undefined);
  assert.equal(parseMessage("a 5 thousand rupees outfit").slots.budget, 5000);
});

test("lexicon: ivory is its own colour, not an alias of cream", () => {
  assert.deepEqual(parseMessage("I want an ivory kurta").slots.colors, ["ivory"]);
  assert.deepEqual(parseMessage("cream kurta").slots.colors, ["cream"]);
  assert.ok(L.NEUTRAL_COLORS.has("ivory") && L.LIGHT_COLORS.has("ivory"));
  assert.ok(!L.COLORS.cream.includes("ivory"));
});

test("detectPreference: remember, avoid and forget phrases in English, Hindi and Telugu", () => {
  const d = (m) => detectPreference(m);
  assert.deepEqual(d("Remember that I like ivory"), { type: "remember", op: "add", field: "color", values: ["ivory"] });
  assert.deepEqual(d("remember I like Ivory."), { type: "remember", op: "add", field: "color", values: ["Ivory"] });
  assert.deepEqual(d("I usually prefer cotton"), { type: "remember", op: "add", field: "material", values: ["cotton"] });
  assert.deepEqual(d("Don't recommend neon colours"), { type: "remember", op: "add", field: "avoid_color", values: ["neon"] });
  assert.deepEqual(d("forget my previous colour preference"), { type: "forget", op: "clear", field: "color", values: [] });
  assert.deepEqual(d("forget that I like ivory"), { type: "forget", op: "remove", field: "color", values: ["ivory"] });
  assert.equal(d("yaad rakho mujhe ivory pasand hai").field, "color");
  assert.equal(d("याद रखो मुझे आइवरी पसंद है").values[0], "आइवरी");
  assert.equal(d("gurtu pettuko naaku cotton ishtam").field, "material");
  assert.equal(d("నా రంగు ఇష్టం మర్చిపో").type, "forget");
  assert.equal(d("neon rang kabhi mat dikhana").field, "avoid_color");
});

test("detectPreference does not fire on ordinary requests", () => {
  for (const m of ["I like the second one", "I like blue", "make it cheaper", "show me a navy shirt", "forget everything", "start over", "no black please", "remove the belt", "I prefer the first look"]) {
    assert.equal(detectPreference(m), null, m);
  }
});

test("detectRedisplay: 'again' phrases re-render, edits and resets do not", () => {
  assert.deepEqual(detectRedisplay("Show the second look again."), { ordinal: 2 });
  assert.deepEqual(detectRedisplay("phir se dikhao"), { ordinal: null });
  assert.deepEqual(detectRedisplay("malli chupinchu"), { ordinal: null });
  assert.deepEqual(detectRedisplay("మళ్ళీ చూపించు"), { ordinal: null });
  assert.deepEqual(detectRedisplay("दूसरा लुक फिर से दिखाओ"), { ordinal: 2 });
  assert.deepEqual(detectRedisplay("dusra look dobara dikhao"), { ordinal: 2 });
  for (const m of ["make the second one cheaper again", "start over again", "try the second look again", "మళ్లీ మొదలు", "show me shirts"]) assert.equal(detectRedisplay(m), null, m);
  assert.equal(extractOrdinalAny("teesra look"), 3);
  assert.equal(extractOrdinalAny("the first one"), 1);
  assert.equal(extractOrdinalAny("nothing"), undefined);
});

/* ------------------------------ deterministic patches ------------------------------ */

test("fromParsed: the nine-turn conversation", () => {
  const looks = { lastOutfits: [{}, {}, {}] };
  let p = parse("Show two Hyderabad wedding looks under ₹4,000 each.");
  assert.equal(p.intent, "recommend");
  assert.equal(p.source, "deterministic");
  assert.deepEqual([p.constraints.count, p.constraints.city, p.constraints.occasion, p.constraints.budgetMax, p.constraints.budgetScope], [2, "Hyderabad", "wedding", 4000, "perLook"]);

  p = parse("Actually it's in the morning.", looks);
  assert.equal(p.intent, "recommend");
  assert.equal(p.constraints.timeOfDay, "day");
  assert.equal(p.constraints.occasion, null);

  p = parse("Second look lo shirt same unchi konchem cheap ga cheyyi.", looks);
  assert.equal(p.intent, "edit_look");
  assert.equal(p.targetOrdinal, 2);
  assert.deepEqual(p.edits.map((e) => [e.op, e.slot]), [["keep", "top"], ["cheaper", null]]);
  assert.deepEqual(p.constraints.categories, [], "a garment named inside an edit is a target, not a search");

  assert.equal(parse("Why that colour?", looks).intent, "explain");
  assert.equal(parse("Try it.", looks).intent, "try_on");
  assert.equal(parse("Show the second look again.", looks).intent, "redisplay");
  assert.equal(parse("Show the second look again.", looks).targetOrdinal, 2);

  p = parse("Remember I like ivory.", looks);
  assert.equal(p.intent, "remember_preference");
  assert.deepEqual(p.preference, { op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }] });
});

test("fromParsed: a short answer binds to the pending question before the parser sees it", () => {
  const pq = { id: "q1", kind: "garment", choices: [{ id: "a", label: "Mustard Silk-Blend Kurta", slot: "top" }, { id: "b", label: "Cream Dhoti Pants", slot: "bottom" }] };
  const st = { pendingQuestion: pq };
  let p = parse("Shirt.", st);
  assert.equal(p.intent, "answer_pending");
  assert.equal(p.pendingAnswer.choiceIndex, 1);
  assert.equal(parse("the first one", st).pendingAnswer.choiceIndex, 1);
  assert.equal(parse("second", st).pendingAnswer.choiceIndex, 2);
  assert.equal(parse("pants", st).pendingAnswer.choiceIndex, 2);
  assert.equal(parse("Cream Dhoti Pants", st).pendingAnswer.choiceIndex, 2);
  assert.equal(parse("last one", st).pendingAnswer.choiceIndex, 2);
  assert.equal(parse("शर्ट", st).pendingAnswer.choiceIndex, 1);
  assert.equal(parse("pant", st).pendingAnswer.choiceIndex, 2);
  // not an answer: a real new request while a question is pending
  p = parse("show me three black shirts for a wedding under 3000", st);
  assert.notEqual(p.intent, "answer_pending");
  // without a pending question "Shirt." is just a search
  assert.equal(parse("Shirt.").intent, "recommend");
  // a colour answer to an anchorColor question
  const cq = { id: "q2", kind: "anchorColor", choices: [{ id: "x", label: "Black", value: "black" }, { id: "y", label: "Navy", value: "navy" }] };
  assert.equal(parse("navy", { pendingQuestion: cq }).pendingAnswer.choiceIndex, 2);
});

test("fromParsed: cancel, previous version and compare", () => {
  const pq = { id: "q1", kind: "garment", choices: [{ id: "a", label: "Kurta", slot: "top" }] };
  assert.equal(parse("never mind", { pendingQuestion: pq }).intent, "cancel");
  assert.equal(parse("cancel").intent, "cancel");
  assert.equal(parse("forget it", { pendingQuestion: pq }).intent, "cancel");
  assert.equal(parse("forget it").intent, "reset", "without a pending question M9 behaviour is unchanged");
  assert.equal(parse("start over").intent, "reset");
  let p = parse("show the previous version of the second look");
  assert.deepEqual([p.intent, p.targetOrdinal], ["show_previous_version", 2]);
  assert.equal(parse("go back to the earlier one").intent, "show_previous_version");
  assert.equal(parse("undo that").intent, "show_previous_version");
  assert.equal(parse("compare with the previous version").intent, "compare_versions");
  assert.equal(parse("what changed").intent, "compare_versions");
  assert.equal(parse("compare the first and second look").intent, "compare_looks");
});

test("fromParsed: language and script follow the message and the selector", () => {
  assert.deepEqual([parse("రెండో లుక్ మళ్ళీ చూపించు").language, parse("రెండో లుక్ మళ్ళీ చూపించు").script], ["te", "telugu"]);
  assert.equal(parse("दूसरा लुक फिर से दिखाओ").language, "hi");
  const p = T.fromParsed(parseMessage("Show the second look again."), { message: "Show the second look again.", state: {}, language: "te" });
  assert.deepEqual([p.language, p.script], ["te", "latin"]);
  assert.equal(parse("hello there").language, "en");
});

test("fromParsed: budget scope, colours with the shopper's own word, exclusions and materials", () => {
  let p = parse("Hyderabad lo evening party, total budget ₹6000");
  assert.deepEqual([p.constraints.budgetMax, p.constraints.budgetScope, p.constraints.timeOfDay, p.constraints.occasion], [6000, "total", "evening", "party"]);
  p = parse("an ivory silk kurta, no black please");
  assert.deepEqual(p.constraints.colors, [{ raw: "ivory", normalized: "ivory" }]);
  assert.deepEqual(p.constraints.excludedColors, [{ raw: "black", normalized: "black" }]);
  assert.deepEqual(p.constraints.materials, [{ raw: "silk", normalized: "silk" }]);
  assert.deepEqual(p.constraints.categories, ["kurta"]);
  assert.equal(parse("budget 5000").constraints.budgetScope, null, "unstated scope stays null");
  p = parse("show me a sherwani");
  assert.equal(p.constraints.gender, null, "gender inferred from a category is not a stated gender");
  assert.equal(parse("something for my wife").constraints.gender, "women");
});

test("fromParsed: low-confidence text is unclear and carries no constraints", () => {
  const p = parse("asdf qwer");
  assert.equal(p.intent, "unclear");
  assert.deepEqual(p.constraints, T.emptyPatch().constraints);
});

test("fromParsed: no-tie style exclusions become remove edits that the new pipeline handles natively", () => {
  const p = parse("no tie please", { lastOutfits: [{}] });
  assert.equal(p.intent, "edit_look");
  assert.deepEqual(p.edits, [{ op: "remove", slot: "accessory", color: null }]);
  assert.equal(T.toLegacyParsed(p), null);
});

/* ------------------------------------ legacy bridge ------------------------------------ */

test("toLegacyParsed: a deterministic patch executes exactly the M9 parse it came from", () => {
  for (const m of [
    "Show two Hyderabad wedding looks under ₹4,000 each.", "Actually it's in the morning.", "Second look lo shirt same unchi konchem cheap ga cheyyi.",
    "Why that colour?", "Try it.", "is shirt ke saath black pant dikhao", "make the second one cheaper", "keep the shirt, change the trousers",
    "another colour please", "I like the third one", "compare these", "where can I buy these", "pay for it", "weather today?", "I need a sherwani for a wedding",
    "add a belt", "my wardrobe only", "reserve the first one",
  ]) {
    const parsed = parseMessage(m);
    const legacy = T.toLegacyParsed(T.fromParsed(parsed, { message: m, state: {} }), {});
    if (legacy === null) continue;
    assert.deepEqual({ intent: legacy.intent, slots: legacy.slots }, { intent: parsed.intent, slots: parsed.slots }, m);
    assert.equal(legacy.confidence, "patch");
  }
});

test("toLegacyParsed: null for everything the new pipeline handles natively", () => {
  for (const intent of ["redisplay", "show_previous_version", "compare_versions", "answer_pending", "remember_preference", "forget_preference", "cancel"]) {
    assert.equal(T.toLegacyParsed(T.emptyPatch({ intent, source: "model" })), null, intent);
  }
  assert.equal(T.toLegacyParsed(T.emptyPatch({ intent: "edit_look", source: "model", edits: [{ op: "remove", slot: "accessory", color: null }] })), null);
  assert.notEqual(T.toLegacyParsed(T.emptyPatch({ intent: "edit_look", source: "model", edits: [{ op: "remove", slot: "accessory", color: null }, { op: "cheaper", slot: null, color: null }] })), null);
  assert.equal(T.toLegacyParsed(null), null);
});

test("toLegacyParsed: a model recommend patch becomes the slots the engine reads", () => {
  const patch = T.normalizeTerms(T.emptyPatch({
    intent: "recommend", source: "model",
    constraints: { occasion: "wedding", city: "Hyderabad", timeOfDay: "day", budgetMax: 4000, budgetScope: "perLook", count: 2, style: "traditional", gender: "men", colors: [{ raw: "ivory", normalized: null }, { raw: "rainbow", normalized: null }], excludedColors: [{ raw: "black", normalized: null }] },
  }));
  assert.deepEqual(T.toLegacyParsed(patch, {}), {
    intent: "recommend",
    slots: { colors: ["ivory"], exclusions: ["black"], occasion: "wedding", time: "day", budget: 4000, each: true, count: 2, city: "Hyderabad", style: "traditional", gender: "men" },
    confidence: "patch",
  });
  const total = T.emptyPatch({ intent: "recommend", source: "model", constraints: { budgetMax: 6000, budgetScope: "total" } });
  // M10.1 integration: an explicit total budget is sent as each:false so the engine clears an earlier "each".
  assert.equal(T.toLegacyParsed(total, {}).slots.each, false);
  assert.equal(T.toLegacyParsed(total, {}).intent, "set_preferences", "constraint-only change on top of existing looks is a refinement");
});

test("toLegacyParsed: categories map to catalogue keys and an anchor makes a matching request", () => {
  const cats = T.emptyPatch({ intent: "recommend", source: "model", constraints: { categories: ["kurta", "saree", "unicorn"], count: 3 } });
  const l = T.toLegacyParsed(cats, {});
  assert.deepEqual(l.slots.categories, ["kurta", "saree"]);
  assert.equal(l.slots.wantsOutfit, true);
  const match = T.normalizeTerms(T.emptyPatch({ intent: "recommend", source: "model", targetSlot: "top", constraints: { categories: ["pant"], colors: [{ raw: "black", normalized: null }] } }));
  const m = T.toLegacyParsed(match, {});
  assert.equal(m.intent, "recommend");
  assert.equal(m.slots.needItem, "bottom");
  assert.equal(m.slots.matchWith, "top");
  assert.deepEqual(m.slots.colorFor, { bottom: ["black"] });
  assert.equal(m.slots.categories, undefined);
});

test("toLegacyParsed: edit_look operations", () => {
  const e = (edits, extra = {}) => T.toLegacyParsed(T.normalizeTerms(T.emptyPatch({ intent: "edit_look", source: "model", targetOrdinal: 2, edits, ...extra })), { lastOutfits: [{}] });
  let l = e([{ op: "keep", slot: "top", color: null }, { op: "cheaper", slot: null, color: null }]);
  assert.deepEqual([l.intent, l.slots.targetIndex, l.slots.keep], ["make_cheaper", 2, ["top"]]);
  l = e([{ op: "replace", slot: "bottom", color: null }, { op: "keep", slot: "top", color: null }]);
  assert.deepEqual([l.intent, l.slots.targetSlot, l.slots.keep], ["change_item", "bottom", ["top"]]);
  l = e([{ op: "recolor", slot: null, color: { raw: "blue", normalized: null } }]);
  assert.deepEqual([l.intent, l.slots.colors], ["another_color", ["blue"]]);
  l = e([{ op: "recolor", slot: "bottom", color: { raw: "navy", normalized: null } }]);
  assert.deepEqual([l.intent, l.slots.targetSlot], ["change_item", "bottom"]);
  l = e([{ op: "keep", slot: "outerwear", color: null }]);
  assert.deepEqual([l.intent, l.slots.keep], ["keep", ["layer"]], "outerwear is the engine's layer");
  l = e([{ op: "add", slot: null, color: null }], { constraints: { ...T.emptyPatch().constraints, categories: ["belt"] } });
  assert.deepEqual([l.intent, l.slots.categories], ["add_extra", ["belt"]]);
  assert.equal(e([{ op: "add", slot: null, color: null }]).intent, "clarify");
});

test("toLegacyParsed: simple intents and the catch-alls", () => {
  const m = (intent, extra = {}) => T.toLegacyParsed(T.emptyPatch({ intent, source: "model", ...extra }), {});
  assert.equal(m("select_look", { targetOrdinal: 3 }).slots.targetIndex, 3);
  assert.equal(m("select_look", { targetOrdinal: 3 }).intent, "select");
  assert.equal(m("try_on").intent, "try_on");
  assert.equal(m("compare_looks").intent, "compare");
  assert.deepEqual([m("explain", { targetSlot: "outerwear" }).intent, m("explain", { targetSlot: "outerwear" }).slots.targetSlot], ["explain", "layer"]);
  for (const [intent, legacy] of [["use_wardrobe", "use_wardrobe"], ["reserve", "reserve"], ["show_stores", "show_stores"], ["reset", "reset"], ["payment", "payment"], ["offtopic", "scope"], ["general_advice", "clarify"], ["unclear", "clarify"]]) {
    assert.equal(m(intent).intent, legacy, intent);
    assert.equal(m(intent).confidence, "patch");
  }
  assert.equal(m("recommend", { constraints: { ...T.emptyPatch().constraints, wardrobeOnly: true } }).intent, "use_wardrobe");
  assert.deepEqual(m("offtopic").slots, { colors: [], exclusions: [] });
});

test("every INTENT is either native (null) or maps to an M9 intent the engine knows", () => {
  const engineKnows = new Set(["recommend", "set_preferences", "make_cheaper", "keep", "change_item", "another_color", "select", "try_on", "compare", "use_wardrobe", "show_stores", "explain", "reserve", "reset", "payment", "scope", "clarify", "add_extra"]);
  for (const intent of INTENTS) {
    const l = T.toLegacyParsed(T.emptyPatch({ intent, source: "model", edits: intent === "edit_look" ? [{ op: "cheaper", slot: null, color: null }] : [] }), { lastOutfits: [{}] });
    if (T.NATIVE_INTENTS.has(intent)) assert.equal(l, null, intent);
    else assert.ok(l && engineKnows.has(l.intent), `${intent} -> ${l && l.intent}`);
  }
});

test("a patch round-trips through JSON without losing meaning (the legacy hint is not serialised)", () => {
  const p = parse("Show two Hyderabad wedding looks under ₹4,000 each.");
  assert.ok(T.legacyOf(p));
  const copy = JSON.parse(JSON.stringify(p));
  assert.equal(T.legacyOf(copy), null);
  assert.deepEqual(copy, JSON.parse(JSON.stringify(p)));
  const l = T.toLegacyParsed({ ...copy, source: "model" }, {});
  assert.equal(l.slots.count, 2);
  assert.equal(l.slots.budget, 4000);
  assert.equal(l.slots.each, true);
});

/* ---- M10.1 Lane A2: deterministic interpretation gaps (romanised Telugu / Hindi, English phrasings) ---- */

test("romanised Telugu and Hindi corrections, questions and try-ons become the right patches", () => {
  const time = parse("asalu adi udayam", { lastOutfits: [{ id: "L1", items: [] }] });
  assert.deepEqual([time.intent, time.constraints.timeOfDay, time.constraints.occasion, time.constraints.city, time.constraints.count], ["recommend", "day", null, null, null]);
  const timeHi = parse("asal mein yeh subah ka hai");
  assert.deepEqual([timeHi.intent, timeHi.constraints.timeOfDay], ["recommend", "day"]);
  assert.equal(parse("aa rangu enduku?").intent, "explain");
  assert.equal(parse("yeh rang kyun?").intent, "explain");
  assert.equal(parse("try cheyyi").intent, "try_on");
  assert.equal(parse("isse try karo").intent, "try_on");
  // redisplay
  const re1 = parse("malli chupinchu");
  assert.deepEqual([re1.intent, re1.targetOrdinal], ["redisplay", null]);
  const re2 = parse("dusra look phir se dikhao");
  assert.deepEqual([re2.intent, re2.targetOrdinal], ["redisplay", 2]);
  // near misses
  assert.equal(parse("cheyyi").intent, "unclear");
  assert.equal(parse("karo").intent, "unclear");
  assert.equal(parse("dusra look dikhao").intent !== "redisplay", true, "no 'again' cue, no redisplay");
});

test("'each' in every language gives a per-look budget (ఒక్కొక్కటి, हर एक, har ek, okkokkati)", () => {
  for (const m of [
    "హైదరాబాద్ పెళ్లికి రెండు లుక్స్ చూపించు, ఒక్కొక్కటి ₹4,000 లోపు.",
    "हैदराबाद की शादी के लिए दो लुक दिखाओ, हर एक ₹4,000 के अंदर।",
    "Hyderabad shaadi ke liye do look dikhao, har ek 4000 ke andar.",
    "Hyderabad pelli ki rendu looks chupinchu, okkokkati 4000 lopu.",
  ]) {
    const p = parse(m);
    assert.deepEqual([p.intent, p.constraints.count, p.constraints.budgetMax, p.constraints.budgetScope, p.constraints.occasion, p.constraints.city], ["recommend", 2, 4000, "perLook", "wedding", "Hyderabad"], m);
  }
  // near miss: no 'each' word, the scope stays unset
  assert.equal(parse("Hyderabad shaadi ke liye do look dikhao, 4000 ke andar.").constraints.budgetScope, null);
});

test("a romanised ordinal reaches the legacy slots too ('dusre look mein shirt wahi rakho aur sasta karo')", () => {
  const p = parse("dusre look mein shirt wahi rakho aur sasta karo.");
  assert.deepEqual([p.intent, p.targetOrdinal, p.edits.map((e) => `${e.op}:${e.slot}`)], ["edit_look", 2, ["keep:top", "cheaper:null"]]);
  assert.equal(T.toLegacyParsed(p, {}).slots.targetIndex, 2, "the engine edits look 2, not the focused look");
});

test("'remove the tie from the second look' is an edit_look remove on look 2, not a recommendation", () => {
  const p = parse("remove the tie from the second look");
  assert.deepEqual([p.intent, p.targetOrdinal, p.edits], ["edit_look", 2, [{ op: "remove", slot: "accessory", color: null }]]);
  assert.deepEqual(p.constraints.categories, [], "nothing to search for");
  assert.equal(T.toLegacyParsed(p, {}), null, "the pipeline removes natively");
  const shirt = parse("take off the belt in look 1");
  assert.deepEqual([shirt.intent, shirt.targetOrdinal, shirt.edits.map((e) => e.slot)], ["edit_look", 1, ["accessory"]]);
  const hi = parse("दूसरे लुक से टाई हटाओ");
  assert.deepEqual([hi.intent, hi.edits.map((e) => e.op)], ["edit_look", ["remove"]]);
  // near misses: a removal verb with no garment, and a removal together with an addition, are not a pure remove
  assert.notEqual(parse("remove the second look").intent, "edit_look");
  assert.notEqual(parse("remove the shirt and add a jacket").intent, "edit_look");
  assert.equal(parse("show me a tie for the second look").intent, "recommend", "no removal verb, a normal search");
});

test("'ivory or off white': ivory first, 'off white' is cream and never also white; the shopper's words are kept", () => {
  const p = parse("silk kurta for a wedding, ivory or off white please");
  assert.equal(p.intent, "recommend");
  assert.deepEqual(p.constraints.colors, [{ raw: "ivory", normalized: "ivory" }, { raw: "off white", normalized: "cream" }]);
  assert.deepEqual(p.constraints.materials, [{ raw: "silk", normalized: "silk" }]);
  assert.deepEqual(T.toLegacyParsed(p, {}).slots.colors, ["ivory", "cream"], "the engine searches ivory then cream, not white");
  // a plain "white" next to "off white" is still white
  assert.deepEqual(parse("white or off white kurta").constraints.colors.map((t) => t.normalized), ["white", "cream"]);
  assert.deepEqual(parse("off white kurta").constraints.colors.map((t) => t.normalized), ["cream"]);
  assert.deepEqual(parse("white kurta").constraints.colors, [{ raw: "white", normalized: "white" }]);
});

test("'no black please, make the first look blue' is a recolour of look 1 that also excludes black", () => {
  const p = parse("no black please, make the first look blue");
  assert.deepEqual([p.intent, p.targetOrdinal], ["edit_look", 1]);
  assert.deepEqual(p.edits, [{ op: "recolor", slot: null, color: { raw: "blue", normalized: "blue" } }]);
  assert.deepEqual(p.constraints.excludedColors, [{ raw: "black", normalized: "black" }]);
  assert.deepEqual(p.constraints.colors, [], "the colour is the edit, not a new search");
  const legacy = T.toLegacyParsed(p, {});
  assert.deepEqual([legacy.intent, legacy.slots.targetIndex, legacy.slots.colors, legacy.slots.exclusions], ["another_color", 1, ["blue"], ["black"]]);
  assert.deepEqual(parse("dusra look neela karo").edits.map((e) => e.op), ["recolor"]);
  // near misses: choosing a look in a colour is a selection, and a colour with no named look is an ordinary request
  assert.equal(parse("I like the first look in blue").intent, "select_look");
  assert.equal(parse("make it blue").targetOrdinal, null);
  assert.notEqual(parse("make a blue kurta for a wedding").intent, "edit_look");
});
