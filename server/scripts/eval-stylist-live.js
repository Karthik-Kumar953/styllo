#!/usr/bin/env node
/**
 * Stylist interpretation evaluation (M10.1).
 *
 *   node scripts/eval-stylist-live.js
 *       Prints this usage and exits 0. No network, no work.
 *   node scripts/eval-stylist-live.js --offline
 *       Runs the multilingual corpus through interpretMessage twice, with NO network:
 *         (i)  deterministic interpretation (the M9 parser + the new detectors), and
 *         (ii) a scripted fake model that returns the ideal strict-schema answer for each case.
 *       Prints per-case expected vs actual and an exact pass count for each.
 *   node scripts/eval-stylist-live.js --live --i-understand-this-costs [--max-calls N]
 *       The ONLY path that calls Groq. Sends at most N corpus cases (default 12, hard cap 40) through the real
 *       strict-schema route with the app's normal config (.env), and prints model id, latency, token usage and an
 *       estimated cost from the model manifest per case. Never prints the key or raw provider bodies.
 *
 * The corpus includes the nine-turn conversation from docs/M10_DESIGN_REVIEW.md section 2 in English, Telugu,
 * Hindi and mixed forms. Money is whole rupees.
 */
const path = require("path");

const { interpretMessage } = require("../src/services/stylist/intelligence/interpret");
const { createLlm } = require("../src/services/stylist/llm");
const { estimateCost, pickInterpretationModel } = require("../src/config/modelCapabilities");

const DEFAULT_LIVE_CALLS = 12;
const HARD_LIVE_CAP = 40;

/* ------------------------------- fixtures -------------------------------- */

const LOOKS = [
  { id: "L1", items: [{ slot: "top", name: "Ivory Nehru Collar Shirt", color: "ivory" }, { slot: "bottom", name: "Navy Chino Trousers", color: "navy" }] },
  { id: "L2", items: [{ slot: "top", name: "Mustard Silk-Blend Kurta", color: "mustard" }, { slot: "bottom", name: "Cream Dhoti Pants", color: "cream" }, { slot: "accessory", name: "Gold Stole", color: "gold" }] },
  { id: "L3", items: [{ slot: "set", name: "Royal Brocade Sherwani", color: "ivory" }, { slot: "footwear", name: "Tan Mojari", color: "brown" }] },
];
const PENDING_GARMENT = {
  id: "q1", kind: "garment",
  choices: [{ id: "c1", label: "Mustard Silk-Blend Kurta", slot: "top" }, { id: "c2", label: "Cream Dhoti Pants", slot: "bottom" }],
};
const STATES = {
  none: {},
  looks: { lastOutfits: LOOKS, occasion: "wedding", city: "Hyderabad", budget: 4000, count: 3 },
  pending: { lastOutfits: LOOKS, occasion: "wedding", pendingQuestion: PENDING_GARMENT },
};

/** A full raw model answer (what the strict schema returns): everything null / empty unless overridden. */
function mraw(over = {}) {
  const { constraints, ...rest } = over;
  return {
    intent: "unclear", targetOrdinal: null, targetSlot: null, edits: [],
    constraints: {
      occasion: null, timeOfDay: null, city: null, budgetMax: null, budgetScope: null, count: null, categories: [],
      colors: [], excludedColors: [], materials: [], style: null, gender: null, wardrobeOnly: null, ...(constraints || {}),
    },
    preference: { op: null, field: null, values: [] },
    pendingAnswer: { choiceIndex: null, choiceText: null },
    language: "en", script: "latin",
    ...rest,
  };
}
const R = (...raws) => raws.map((raw) => ({ raw }));

/* --------------------------------- corpus --------------------------------- */
// expect: patch path -> value (checked with ===); model: the scripted model's answer, or null when the rules
// must handle the case without any model call (start over, cancel, a one-word answer to a pending question).

const CORPUS = [
  // The nine-turn conversation, English
  { id: "t1", lang: "en", message: "Show two Hyderabad wedding looks under ₹4,000 each.", state: "none",
    expect: { intent: "recommend", "constraints.count": 2, "constraints.city": "Hyderabad", "constraints.occasion": "wedding", "constraints.budgetMax": 4000, "constraints.budgetScope": "perLook" },
    model: mraw({ intent: "recommend", constraints: { count: 2, city: "Hyderabad", occasion: "wedding", budgetMax: 4000, budgetScope: "perLook" } }) },
  { id: "t2", lang: "en", message: "Actually it's in the morning.", state: "looks",
    expect: { intent: "recommend", "constraints.timeOfDay": "day" },
    model: mraw({ intent: "recommend", constraints: { timeOfDay: "day" } }) },
  { id: "t3", lang: "te-rom", message: "Second look lo shirt same unchi konchem cheap ga cheyyi.", state: "looks",
    expect: { intent: "edit_look", targetOrdinal: 2, "edits.0.op": "keep", "edits.0.slot": "top", "edits.1.op": "cheaper" },
    model: mraw({ intent: "edit_look", targetOrdinal: 2, edits: [{ op: "keep", slot: "top", color: null }, { op: "cheaper", slot: null, color: null }] }) },
  { id: "t4", lang: "en", message: "Why that colour?", state: "looks",
    expect: { intent: "explain" },
    model: mraw({ intent: "explain" }) },
  { id: "t5", lang: "en", message: "Try it.", state: "looks",
    expect: { intent: "try_on" },
    model: mraw({ intent: "try_on" }) },
  { id: "t6", lang: "en", message: "Shirt.", state: "pending",
    expect: { intent: "answer_pending", "pendingAnswer.choiceIndex": 1 }, model: null },
  { id: "t7", lang: "en", message: "Show the second look again.", state: "looks", language: "te",
    expect: { intent: "redisplay", targetOrdinal: 2, language: "te" },
    model: mraw({ intent: "redisplay", targetOrdinal: 2, language: "te" }) },
  { id: "t9", lang: "en", message: "Remember I like ivory.", state: "looks",
    expect: { intent: "remember_preference", "preference.field": "color", "preference.op": "add", "preference.values.0.raw": "ivory", "preference.values.0.normalized": "ivory" },
    model: mraw({ intent: "remember_preference", preference: { op: "add", field: "color", values: R("ivory") } }) },

  // Telugu script
  { id: "te1", lang: "te", message: "హైదరాబాద్ పెళ్లికి రెండు లుక్స్ చూపించండి, ఒక్కో లుక్ నాలుగు వేల లోపు", state: "none", language: "te",
    expect: { intent: "recommend", "constraints.count": 2, "constraints.city": "Hyderabad", "constraints.occasion": "wedding", "constraints.budgetMax": 4000, "constraints.budgetScope": "perLook", language: "te", script: "telugu" },
    model: mraw({ intent: "recommend", constraints: { count: 2, city: "హైదరాబాద్", occasion: "wedding", budgetMax: 4000, budgetScope: "perLook" }, language: "te", script: "telugu" }) },
  { id: "te2", lang: "te", message: "నిజానికి ఇది ఉదయం", state: "looks", language: "te",
    expect: { intent: "recommend", "constraints.timeOfDay": "day" },
    model: mraw({ intent: "recommend", constraints: { timeOfDay: "day" }, language: "te", script: "telugu" }) },
  { id: "te3", lang: "te", message: "రెండో లుక్ మళ్ళీ చూపించు", state: "looks", language: "te",
    expect: { intent: "redisplay", targetOrdinal: 2, language: "te" },
    model: mraw({ intent: "redisplay", targetOrdinal: 2, language: "te", script: "telugu" }) },
  { id: "te4", lang: "te", message: "రెండో లుక్ లో షర్ట్ అలాగే ఉంచి కొంచెం తక్కువ ధరలో చేయండి", state: "looks", language: "te",
    expect: { intent: "edit_look", targetOrdinal: 2, "edits.0.op": "keep", "edits.1.op": "cheaper" },
    model: mraw({ intent: "edit_look", targetOrdinal: 2, edits: [{ op: "keep", slot: "top", color: null }, { op: "cheaper", slot: null, color: null }], language: "te", script: "telugu" }) },
  { id: "te5", lang: "te", message: "గుర్తు పెట్టుకో నాకు ఐవరీ ఇష్టం", state: "looks", language: "te",
    expect: { intent: "remember_preference", "preference.field": "color", "preference.values.0.normalized": "ivory" },
    model: mraw({ intent: "remember_preference", preference: { op: "add", field: "color", values: R("ఐవరీ") }, language: "te", script: "telugu" }) },

  // Devanagari Hindi
  { id: "hi1", lang: "hi", message: "हैदराबाद की शादी के लिए दो लुक दिखाओ, हर लुक चार हज़ार तक", state: "none", language: "hi",
    expect: { intent: "recommend", "constraints.count": 2, "constraints.city": "Hyderabad", "constraints.occasion": "wedding", "constraints.budgetMax": 4000, "constraints.budgetScope": "perLook", language: "hi" },
    model: mraw({ intent: "recommend", constraints: { count: 2, city: "हैदराबाद", occasion: "wedding", budgetMax: 4000, budgetScope: "perLook" }, language: "hi", script: "devanagari" }) },
  { id: "hi2", lang: "hi", message: "तीसरा लुक सस्ता करो", state: "looks", language: "hi",
    expect: { intent: "edit_look", targetOrdinal: 3, "edits.0.op": "cheaper" },
    model: mraw({ intent: "edit_look", targetOrdinal: 3, edits: [{ op: "cheaper", slot: null, color: null }], language: "hi", script: "devanagari" }) },
  { id: "hi3", lang: "hi", message: "दूसरा लुक फिर से दिखाओ", state: "looks", language: "hi",
    expect: { intent: "redisplay", targetOrdinal: 2 },
    model: mraw({ intent: "redisplay", targetOrdinal: 2, language: "hi", script: "devanagari" }) },
  { id: "hi4", lang: "hi", message: "याद रखो मुझे आइवरी पसंद है", state: "looks", language: "hi",
    expect: { intent: "remember_preference", "preference.field": "color", "preference.values.0.normalized": "ivory" },
    model: mraw({ intent: "remember_preference", preference: { op: "add", field: "color", values: R("आइवरी") }, language: "hi", script: "devanagari" }) },
  { id: "hi5", lang: "hi", message: "शर्ट", state: "pending", language: "hi",
    expect: { intent: "answer_pending", "pendingAnswer.choiceIndex": 1 }, model: null },

  // Romanized Telugu
  { id: "tr1", lang: "te-rom", message: "gurtu pettuko naaku cotton ishtam", state: "looks", language: "te",
    expect: { intent: "remember_preference", "preference.field": "material", "preference.values.0.normalized": "cotton" },
    model: mraw({ intent: "remember_preference", preference: { op: "add", field: "material", values: R("cotton") }, language: "te" }) },
  { id: "tr2", lang: "te-rom", message: "malli chupinchu", state: "looks", language: "te",
    expect: { intent: "redisplay" },
    model: mraw({ intent: "redisplay", language: "te" }) },
  { id: "tr3", lang: "te-rom", message: "ee shirt ki saripoye black pant chupinchu", state: "looks", language: "te",
    expect: { intent: "recommend", "constraints.colors.0.normalized": "black" },
    model: mraw({ intent: "recommend", targetSlot: "top", constraints: { categories: ["pant"], colors: R("black") }, language: "te" }) },
  { id: "tr4", lang: "te-rom", message: "asalu adi udayam", state: "looks", language: "te",
    expect: { intent: "recommend", "constraints.timeOfDay": "day", "constraints.occasion": null, "constraints.city": null },
    model: mraw({ intent: "recommend", constraints: { timeOfDay: "day" }, language: "te" }) },
  { id: "tr5", lang: "te-rom", message: "aa rangu enduku?", state: "looks", language: "te",
    expect: { intent: "explain" },
    model: mraw({ intent: "explain", language: "te" }) },
  { id: "tr6", lang: "te-rom", message: "try cheyyi", state: "looks", language: "te",
    expect: { intent: "try_on" },
    model: mraw({ intent: "try_on", language: "te" }) },
  { id: "tr7", lang: "te-rom", message: "Hyderabad pelli ki rendu looks chupinchu, okkokkati 4000 lopu.", state: "none", language: "te",
    expect: { intent: "recommend", "constraints.count": 2, "constraints.city": "Hyderabad", "constraints.occasion": "wedding", "constraints.budgetMax": 4000, "constraints.budgetScope": "perLook" },
    model: mraw({ intent: "recommend", constraints: { count: 2, city: "Hyderabad", occasion: "wedding", budgetMax: 4000, budgetScope: "perLook" }, language: "te" }) },
  { id: "te6", lang: "te", message: "హైదరాబాద్ పెళ్లికి రెండు లుక్స్ చూపించు, ఒక్కొక్కటి ₹4,000 లోపు.", state: "none", language: "te",
    expect: { intent: "recommend", "constraints.count": 2, "constraints.budgetMax": 4000, "constraints.budgetScope": "perLook", language: "te" },
    model: mraw({ intent: "recommend", constraints: { count: 2, city: "హైదరాబాద్", occasion: "wedding", budgetMax: 4000, budgetScope: "perLook" }, language: "te", script: "telugu" }) },

  // Romanized Hindi
  { id: "hr1", lang: "hi-rom", message: "is shirt ke saath black pant dikhao", state: "looks", language: "hi",
    expect: { intent: "recommend", targetSlot: "top", "constraints.colors.0.raw": "black", "constraints.colors.0.normalized": "black" },
    model: mraw({ intent: "recommend", targetSlot: "top", constraints: { categories: ["pant"], colors: R("black") }, language: "hi" }) },
  { id: "hr2", lang: "hi-rom", message: "teesra look sasta karo", state: "looks", language: "hi",
    expect: { intent: "edit_look", targetOrdinal: 3, "edits.0.op": "cheaper" },
    model: mraw({ intent: "edit_look", targetOrdinal: 3, edits: [{ op: "cheaper", slot: null, color: null }], language: "hi" }) },
  { id: "hr3", lang: "hi-rom", message: "dusra look phir se dikhao", state: "looks", language: "hi",
    expect: { intent: "redisplay", targetOrdinal: 2 },
    model: mraw({ intent: "redisplay", targetOrdinal: 2, language: "hi" }) },
  { id: "hr4", lang: "hi-rom", message: "asal mein yeh subah ka hai", state: "looks", language: "hi",
    expect: { intent: "recommend", "constraints.timeOfDay": "day", "constraints.occasion": null },
    model: mraw({ intent: "recommend", constraints: { timeOfDay: "day" }, language: "hi" }) },
  { id: "hr5", lang: "hi-rom", message: "yeh rang kyun?", state: "looks", language: "hi",
    expect: { intent: "explain" },
    model: mraw({ intent: "explain", language: "hi" }) },
  { id: "hr6", lang: "hi-rom", message: "isse try karo", state: "looks", language: "hi",
    expect: { intent: "try_on" },
    model: mraw({ intent: "try_on", language: "hi" }) },
  { id: "hr7", lang: "hi-rom", message: "Hyderabad shaadi ke liye do look dikhao, har ek 4000 ke andar.", state: "none", language: "hi",
    expect: { intent: "recommend", "constraints.count": 2, "constraints.city": "Hyderabad", "constraints.occasion": "wedding", "constraints.budgetMax": 4000, "constraints.budgetScope": "perLook" },
    model: mraw({ intent: "recommend", constraints: { count: 2, city: "Hyderabad", occasion: "wedding", budgetMax: 4000, budgetScope: "perLook" }, language: "hi" }) },

  // Mixed and other English
  { id: "mx1", lang: "mixed", message: "Wedding ke liye two looks dikhao under 5000 each", state: "none", language: "hi",
    expect: { intent: "recommend", "constraints.occasion": "wedding", "constraints.count": 2, "constraints.budgetMax": 5000, "constraints.budgetScope": "perLook" },
    model: mraw({ intent: "recommend", constraints: { occasion: "wedding", count: 2, budgetMax: 5000, budgetScope: "perLook" }, language: "hi" }) },
  { id: "mx2", lang: "mixed", message: "Hyderabad lo evening party, total budget ₹6000", state: "none", language: "te",
    expect: { intent: "recommend", "constraints.city": "Hyderabad", "constraints.occasion": "party", "constraints.timeOfDay": "evening", "constraints.budgetMax": 6000, "constraints.budgetScope": "total" },
    model: mraw({ intent: "recommend", constraints: { city: "Hyderabad", occasion: "party", timeOfDay: "evening", budgetMax: 6000, budgetScope: "total" }, language: "te" }) },
  { id: "mx3", lang: "en", message: "never mind", state: "pending", expect: { intent: "cancel" }, model: null },
  { id: "mx4", lang: "en", message: "start over", state: "looks", expect: { intent: "reset" }, model: null },
  { id: "mx5", lang: "en", message: "show the previous version of the second look", state: "looks",
    expect: { intent: "show_previous_version", targetOrdinal: 2 },
    model: mraw({ intent: "show_previous_version", targetOrdinal: 2 }) },
  { id: "mx6", lang: "en", message: "compare with the previous version", state: "looks",
    expect: { intent: "compare_versions" },
    model: mraw({ intent: "compare_versions" }) },
  { id: "mx7", lang: "en", message: "forget my previous colour preference", state: "looks",
    expect: { intent: "forget_preference", "preference.field": "color", "preference.op": "clear" },
    model: mraw({ intent: "forget_preference", preference: { op: "clear", field: "color", values: [] } }) },
  { id: "mx8", lang: "en", message: "I usually prefer cotton", state: "looks",
    expect: { intent: "remember_preference", "preference.field": "material", "preference.values.0.normalized": "cotton" },
    model: mraw({ intent: "remember_preference", preference: { op: "add", field: "material", values: R("cotton") } }) },
  { id: "mx9", lang: "en", message: "Don't recommend neon colours", state: "looks",
    expect: { intent: "remember_preference", "preference.field": "avoid_color", "preference.values.0.raw": "neon", "preference.values.0.normalized": null },
    model: mraw({ intent: "remember_preference", preference: { op: "add", field: "avoid_color", values: R("neon") } }) },
  { id: "mx10", lang: "en", message: "silk kurta for a wedding, ivory or off white please", state: "none",
    expect: { intent: "recommend", "constraints.occasion": "wedding", "constraints.materials.0.normalized": "silk", "constraints.colors.0.raw": "ivory", "constraints.colors.0.normalized": "ivory", "constraints.colors.1.raw": "off white", "constraints.colors.1.normalized": "cream", "constraints.colors.2": undefined },
    model: mraw({ intent: "recommend", constraints: { occasion: "wedding", categories: ["kurta"], materials: R("silk"), colors: R("ivory", "off white") } }) },
  { id: "mx11", lang: "en", message: "no black please, make the first look blue", state: "looks",
    expect: { intent: "edit_look", targetOrdinal: 1, "edits.0.op": "recolor", "edits.0.color.normalized": "blue", "constraints.excludedColors.0.normalized": "black" },
    model: mraw({ intent: "edit_look", targetOrdinal: 1, edits: [{ op: "recolor", slot: null, color: "blue" }], constraints: { excludedColors: R("black") } }) },
  { id: "mx13", lang: "en", message: "remove the tie from the second look", state: "looks",
    expect: { intent: "edit_look", targetOrdinal: 2, "edits.0.op": "remove", "edits.0.slot": "accessory" },
    model: mraw({ intent: "edit_look", targetOrdinal: 2, edits: [{ op: "remove", slot: "accessory", color: null }] }) },
  // Only a model understands these: vague style / shade requests with no keyword the rules know.
  { id: "mx14", lang: "en", message: "make the second look feel a bit more royal", state: "looks",
    expect: { intent: "edit_look", targetOrdinal: 2, "edits.0.op": "replace" },
    model: mraw({ intent: "edit_look", targetOrdinal: 2, edits: [{ op: "replace", slot: "top", color: null }] }) },
  { id: "mx15", lang: "en", message: "the third one but lighter, maybe in a pastel shade", state: "looks",
    expect: { intent: "edit_look", targetOrdinal: 3, "edits.0.op": "recolor" },
    model: mraw({ intent: "edit_look", targetOrdinal: 3, edits: [{ op: "recolor", slot: null, color: "pastel pink" }] }) },
  { id: "mx12", lang: "en", message: "the first one", state: "pending",
    expect: { intent: "answer_pending", "pendingAnswer.choiceIndex": 1 }, model: null },
];

/* -------------------------------- checking -------------------------------- */

const get = (obj, pathStr) => pathStr.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
const show = (v) => (v === undefined ? "undefined" : JSON.stringify(v));

/** -> [{ path, expected, actual }] for every expectation that does not hold. */
function mismatches(result, expect) {
  const view = { ...result.patch, source: result.source };
  const bad = [];
  for (const [p, want] of Object.entries(expect)) {
    const got = get(view, p);
    if (got !== want) bad.push({ path: p, expected: want, actual: got });
  }
  return bad;
}

const stateFor = (c) => structuredClone(STATES[c.state] || {});

function summarize(patch) {
  const c = patch.constraints;
  return `intent=${patch.intent}` + (patch.targetOrdinal ? ` ord=${patch.targetOrdinal}` : "") + (patch.targetSlot ? ` slot=${patch.targetSlot}` : "")
    + ` | slots: ` + [
      c.count && `count=${c.count}`, c.city && `city=${c.city}`, c.occasion && `occasion=${c.occasion}`, c.timeOfDay && `time=${c.timeOfDay}`,
      c.budgetMax && `budget=${c.budgetMax}${c.budgetScope ? "/" + c.budgetScope : ""}`,
      c.colors.length && `colors=${c.colors.map((t) => `${t.raw}>${t.normalized}`).join(",")}`,
      c.excludedColors.length && `not=${c.excludedColors.map((t) => t.raw).join(",")}`,
      c.materials.length && `mat=${c.materials.map((t) => `${t.raw}>${t.normalized}`).join(",")}`,
      patch.edits.length && `edits=${patch.edits.map((e) => e.op + (e.slot ? ":" + e.slot : "")).join(",")}`,
      patch.preference && `pref=${patch.preference.op}:${patch.preference.field}=${patch.preference.values.map((t) => `${t.raw}>${t.normalized}`).join(",")}`,
      patch.pendingAnswer && `answer=${patch.pendingAnswer.choiceIndex}`,
    ].filter(Boolean).join(" ");
}

/* ---------------------------------- offline ---------------------------------- */

async function runOffline(log) {
  let det = 0;
  let mod = 0;
  log(`Offline evaluation: ${CORPUS.length} cases, no network.`);
  for (const c of CORPUS) {
    const args = { message: c.message, state: stateFor(c), language: c.language || "en" };
    const d = await interpretMessage({ ...args, llm: undefined });
    const dBad = mismatches(d, c.expect);
    if (!dBad.length) det += 1;

    let calls = 0;
    const llm = createLlm({
      enabled: true,
      structuredCall: async () => {
        calls += 1;
        if (!c.model) throw new Error("scripted model called for a case the rules must handle");
        return { value: structuredClone(c.model), model: "scripted-fake", usage: null };
      },
    });
    const m = await interpretMessage({ ...args, state: stateFor(c), llm });
    const mBad = mismatches(m, c.expect);
    const modelOk = c.model ? m.source === "model" && m.ai.used && calls === 1 : m.source !== "model" && calls === 0;
    if (!mBad.length && modelOk) mod += 1;

    log(`${dBad.length ? "FAIL" : "PASS"} ${c.id} [${c.lang}] deterministic  ${summarize(d.patch)}`);
    for (const b of dBad) log(`       expected ${b.path} = ${show(b.expected)}, got ${show(b.actual)}`);
    log(`${mBad.length || !modelOk ? "FAIL" : "PASS"} ${c.id} [${c.lang}] scripted-model (${m.source}, ai.reason=${m.ai.reason})`);
    for (const b of mBad) log(`       expected ${b.path} = ${show(b.expected)}, got ${show(b.actual)}`);
    if (!modelOk) log(`       expected ${c.model ? "one model call used" : "no model call"}, got source=${m.source} calls=${calls}`);
  }
  log("");
  log(`deterministic interpretation: ${det}/${CORPUS.length} passed`);
  log(`scripted-model interpretation: ${mod}/${CORPUS.length} passed`);
  return { total: CORPUS.length, deterministic: det, scripted: mod };
}

/* ----------------------------------- live ----------------------------------- */

async function runLive(log, maxCalls) {
  try {
    require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
  } catch {
    /* dotenv is optional: the process environment may already hold the config */
  }
  const { env } = require("../src/config/env");
  if (!env.GROQ_API_KEY) {
    log("GROQ_API_KEY is not configured (checked the environment and the project .env). Nothing was sent.");
    return { code: 1 };
  }
  const model = pickInterpretationModel();
  const llm = createLlm({ enabled: true });
  const cases = CORPUS.filter((c) => c.model).slice(0, maxCalls);
  log(`LIVE evaluation: up to ${cases.length} calls to ${model.id} (strict json_schema, no fallback model).`);
  let pass = 0;
  let calls = 0;
  let cost = 0;
  for (const c of cases) {
    const t0 = Date.now();
    const r = await interpretMessage({ message: c.message, state: stateFor(c), language: c.language || "en", llm });
    const ms = Date.now() - t0;
    if (r.ai.attempted) calls += 1;
    const bad = mismatches(r, c.expect);
    const usd = estimateCost(r.ai.model, r.ai.usage);
    if (usd != null) cost += usd;
    if (!bad.length && r.source === "model") pass += 1;
    log(`${!bad.length && r.source === "model" ? "PASS" : "FAIL"} ${c.id} [${c.lang}] ${ms}ms model=${r.ai.model || "-"} source=${r.source} reason=${r.ai.reason}`
      + ` tokens=${r.ai.usage ? `${r.ai.usage.prompt_tokens ?? "?"}in/${r.ai.usage.completion_tokens ?? "?"}out` : "n/a"} cost~${usd == null ? "n/a" : `$${usd.toFixed(6)}`}`);
    for (const b of bad) log(`       expected ${b.path} = ${show(b.expected)}, got ${show(b.actual)}`);
    if (r.ai.reason === "auth" || r.ai.reason === "unsupported") {
      log(`Stopping: the provider route is not usable (${r.ai.reason}).`);
      break;
    }
  }
  log("");
  log(`live: ${pass}/${cases.length} used the model and matched; ${calls} model calls; estimated cost $${cost.toFixed(6)} (manifest prices, usage as reported).`);
  return { code: 0, pass, total: cases.length, calls, cost };
}

/* ----------------------------------- main ----------------------------------- */

const USAGE = `Stylist interpretation evaluation (M10.1)

  node scripts/eval-stylist-live.js                 this help (no network)
  node scripts/eval-stylist-live.js --offline       multilingual corpus, deterministic + scripted fake model (no network)
  node scripts/eval-stylist-live.js --live --i-understand-this-costs [--max-calls N]
                                                    the ONLY path that calls Groq (default ${DEFAULT_LIVE_CALLS} calls, hard cap ${HARD_LIVE_CAP})`;

/** Returns the process exit code. `io.log` receives every output line. */
async function main(argv = process.argv.slice(2), io = {}) {
  const log = io.log || ((s) => console.log(s));
  const has = (f) => argv.includes(f);
  if (!argv.length || has("--help") || has("-h")) {
    log(USAGE);
    return 0;
  }
  if (has("--live")) {
    if (!has("--i-understand-this-costs")) {
      log("Refusing to run: --live calls the paid Groq API. Add --i-understand-this-costs to confirm. Nothing was sent.");
      return 2;
    }
    const i = argv.indexOf("--max-calls");
    const asked = i >= 0 ? Number.parseInt(argv[i + 1], 10) : DEFAULT_LIVE_CALLS;
    const maxCalls = Math.min(Number.isFinite(asked) && asked > 0 ? asked : DEFAULT_LIVE_CALLS, HARD_LIVE_CAP);
    return (await (io.runLive || runLive)(log, maxCalls)).code;
  }
  if (has("--offline")) {
    await runOffline(log);
    return 0;
  }
  log(`Unknown arguments.\n${USAGE}`);
  return 2;
}

if (require.main === module) {
  main().then((code) => process.exit(code), (err) => {
    console.error(`eval failed: ${err?.name || "Error"}`);
    process.exit(1);
  });
}

module.exports = { main, runOffline, CORPUS, STATES, mismatches, USAGE };
