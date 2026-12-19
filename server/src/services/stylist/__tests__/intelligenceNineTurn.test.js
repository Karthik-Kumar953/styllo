/**
 * The nine-turn conversation from docs/M10_DESIGN_REVIEW.md section 2, on the intelligence pipeline, in English,
 * Telugu (script and romanised), Hindi (script and romanised) and a mixed-language run.
 *
 *   (a) scripted "model" patches: what a strict-schema model would return for each message
 *   (b) Lane A's real deterministic interpretation (no model): the same conversation, messages the rules support
 *
 * Assertions are about MEANING and STATE (ids, versions, totals, stored product / variant ids, constraints), not
 * about exact sentences. Synthetic catalogue, no database, no AI, no network.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, scripted, hasLaneA, sigOf, idsOf, totalsOf, versionsOf } = require("./fixtures/intelligenceKit");

const BUDGET = 4000;
const TE = /[\u0c00-\u0c7f]/u;
const HI = /[\u0900-\u097f]/u;

const SCENARIOS = [
  {
    name: "english",
    language: "en",
    switchTo: "te",
    switchedScript: TE,
    real: true,
    m: {
      t1: "Show two Hyderabad wedding looks under ₹4,000 each.",
      t2: "Actually it's in the morning.",
      t3: "Keep the shirt in the second look and make it cheaper.",
      t4: "Why that colour?",
      t5: "Try it.",
      t6: "Shirt.",
      t7: "Show the second look again.",
      t9: "Remember that I like ivory.",
      yes: "Yes.",
    },
    ivory: "ivory",
  },
  {
    name: "telugu script",
    language: "te",
    switchTo: "hi",
    switchedScript: TE, // a Telugu-script message is answered in Telugu whatever the selector says
    real: true,
    m: {
      t1: "హైదరాబాద్ పెళ్లికి రెండు లుక్స్ చూపించు, ఒక్కొక్కటి ₹4,000 లోపు.",
      t2: "నిజానికి అది ఉదయం.",
      t3: "రెండో లుక్‌లో షర్ట్ అలాగే ఉంచి ధర తగ్గించు.",
      t4: "ఆ రంగు ఎందుకు?",
      t5: "ట్రై చేయి.",
      t6: "చొక్కా.",
      t7: "రెండో లుక్ మళ్లీ చూపించు.",
      t9: "నాకు ఐవరీ ఇష్టమని గుర్తుపెట్టుకో.",
      yes: "అవును",
    },
    ivory: "ఐవరీ",
  },
  {
    name: "telugu romanised",
    language: "te",
    switchTo: "en",
    real: true,
    m: {
      t1: "Hyderabad pelli ki rendu looks chupinchu, okkokkati 4000 lopu.",
      t2: "asalu adi udayam.",
      t3: "Second look lo shirt same unchi konchem cheap ga cheyyi.",
      t4: "aa rangu enduku?",
      t5: "try cheyyi",
      t6: "chokka.",
      t7: "rendo look malli chupinchu",
      t9: "naaku ivory ishtam gurtupettuko",
      yes: "avunu",
    },
    ivory: "ivory",
  },
  {
    name: "hindi script",
    language: "hi",
    switchTo: "te",
    switchedScript: HI, // a Devanagari message is answered in Hindi whatever the selector says
    real: true,
    m: {
      t1: "हैदराबाद की शादी के लिए दो लुक दिखाओ, हर एक ₹4,000 के अंदर।",
      t2: "असल में यह सुबह का है।",
      t3: "दूसरे लुक में शर्ट वही रखो और सस्ता करो।",
      t4: "यह रंग क्यों?",
      t5: "इसे आज़माओ।",
      t6: "शर्ट।",
      t7: "दूसरा लुक फिर से दिखाओ।",
      t9: "याद रखो कि मुझे आइवरी पसंद है।",
      yes: "हाँ",
    },
    ivory: "आइवरी",
  },
  {
    name: "hindi romanised",
    language: "hi",
    switchTo: "en",
    real: true,
    m: {
      t1: "Hyderabad shaadi ke liye do look dikhao, har ek 4000 ke andar.",
      t2: "asal mein yeh subah ka hai.",
      t3: "dusre look mein shirt wahi rakho aur sasta karo.",
      t4: "yeh rang kyun?",
      t5: "isse try karo.",
      t6: "kameez.",
      t7: "dusra look phir se dikhao.",
      t9: "yaad rakho mujhe ivory pasand hai.",
      yes: "haan",
    },
    ivory: "ivory",
  },
  {
    name: "mixed languages",
    language: "en",
    switchTo: "hi",
    switchedScript: HI,
    real: true,
    m: {
      t1: "Show two Hyderabad wedding looks under ₹4,000 each.",
      t2: "असल में यह सुबह का है।",
      t3: "Second look lo shirt same unchi konchem cheap ga cheyyi.",
      t4: "ఆ రంగు ఎందుకు?",
      t5: "Try it.",
      t6: "షర్ట్.",
      t7: "dusra look phir se dikhao.",
      t9: "yaad rakho mujhe ivory pasand hai.",
      yes: "haan",
    },
    ivory: "ivory",
  },
];

/** What a model returns for each turn (language-independent meaning). */
function patchesFor(sc) {
  return {
    [sc.m.t1]: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: BUDGET, budgetScope: "perLook", count: 2 } },
    [sc.m.t2]: { intent: "recommend", constraints: { timeOfDay: "day" } },
    [sc.m.t3]: { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "keep", slot: "top" }, { op: "cheaper" }] },
    [sc.m.t4]: { intent: "explain" },
    [sc.m.t5]: { intent: "try_on" },
    [sc.m.t7]: { intent: "redisplay", targetOrdinal: 2 },
    [sc.m.t9]: { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: sc.ivory }] } },
  };
}

const itemOf = (o, slot) => o.items.find((i) => i.slot === slot);

async function conversation(sc, { real }) {
  const interp = real ? null : scripted(patchesFor(sc));
  const k = await setup({ interpret: interp || undefined });
  const { chat, fx, engine } = k;
  const lang = { language: sc.language };
  const noSecrets = (r) => {
    // the public pendingQuestion never carries product or variant ids
    const pq = JSON.stringify(r.pendingQuestion || {});
    assert.ok(!/productId|variantId|storeId/.test(pq), "public pendingQuestion carries no ids");
  };

  /* T1: exactly two looks, each within budget, Hyderabad, no style question */
  const r1 = await chat(sc.m.t1, lang);
  assert.equal(r1.outfits.length, 2, "exactly two looks");
  for (const o of r1.outfits) {
    assert.ok(o.total <= BUDGET, `look ${o.id} within the per-look budget (${o.total})`);
    for (const i of o.items.filter((x) => x.source === "catalog")) assert.equal(i.city, "Hyderabad", `${i.name} is a Hyderabad store item`);
  }
  assert.equal(r1.pendingQuestion, null, "no style question when occasion and budget / count are known");
  assert.equal(r1.constraints.count, 2);
  assert.equal(r1.constraints.budget, BUDGET);
  if (!real || sc.eachParsed !== false) assert.equal(r1.constraints.each, true);
  assert.equal(r1.constraints.city, "Hyderabad");
  assert.equal(r1.constraints.occasion, "wedding");
  assert.deepEqual(versionsOf(r1), [1, 1]);
  assert.equal(r1.meta.engine, "intelligence");
  assert.equal(r1.meta.interpretation, real ? "deterministic" : "model");

  /* T2: only the time of day changes; ids, looks and every other constraint stay */
  const r2 = await chat(sc.m.t2, lang);
  assert.deepEqual(idsOf(r2), idsOf(r1), "ids stable across the time correction");
  assert.deepEqual(sigOf(r2), sigOf(r1), "looks unchanged by the time correction");
  assert.equal(r2.constraints.time, "day");
  for (const key of ["occasion", "budget", "city", "count", "each"]) assert.equal(r2.constraints[key], r1.constraints[key], `${key} kept`);

  /* T3: look 2 edited -> v2, lower total; look 1 untouched */
  const r3 = await chat(sc.m.t3, lang);
  assert.deepEqual(idsOf(r3), idsOf(r1));
  assert.equal(r3.outfits[1].version, 2, "look 2 is now version 2");
  assert.ok(r3.outfits[1].total < r1.outfits[1].total, "look 2 is cheaper");
  assert.ok(r3.outfits[1].total <= BUDGET);
  assert.equal(sigOf({ outfits: [r3.outfits[0]] })[0], sigOf({ outfits: [r1.outfits[0]] })[0], "look 1 unchanged");
  assert.equal(r3.outfits[0].version, 1);
  assert.equal(itemOf(r3.outfits[1], "top").productId, itemOf(r1.outfits[1], "top").productId, "the kept shirt is the same product");

  /* T4: explain answers from stored data: no catalogue call, nothing changes */
  const callsBefore = fx.catalog.calls.length;
  const r4 = await chat(sc.m.t4, lang);
  assert.equal(fx.catalog.calls.length, callsBefore, "explain does not search");
  assert.deepEqual(sigOf(r4), sigOf(r3));

  /* T5: "Try it" on a look with a shirt and trousers asks which one */
  const r5 = await chat(sc.m.t5, lang);
  assert.ok(r5.pendingQuestion, "a typed question is pending");
  assert.equal(r5.pendingQuestion.kind, "garment");
  const shirt = itemOf(r3.outfits[1], "top");
  const trousers = itemOf(r3.outfits[1], "bottom");
  assert.deepEqual(r5.pendingQuestion.choices.map((c) => c.label), [shirt.name, trousers.name], "choices are the stored item names");
  noSecrets(r5);
  assert.ok(!r5.actions.some((a) => a.type === "try_on"), "no try-on action before the answer");
  assert.deepEqual(sigOf(r5), sigOf(r3));
  assert.equal(fx.catalog.calls.length, callsBefore);

  /* T6: the typed garment word resolves to the stored shirt: exactly that product and variant */
  const callsInterp = interp ? interp.calls.length : 0;
  const r6 = await chat(sc.m.t6, lang);
  const tryOns = r6.actions.filter((a) => a.type === "try_on");
  assert.equal(tryOns.length, 1, "one try-on action");
  const act = tryOns[0];
  assert.equal(act.productId, shirt.productId);
  assert.equal(act.variantId, shirt.variantId);
  assert.ok(fx.variants[shirt.name].some((v) => v.id === act.variantId), "variant belongs to the stored product");
  assert.equal(act.requiresConfirmation, true);
  assert.equal(act.returnTo, "/stylist");
  assert.equal(act.garments.length, 1);
  assert.equal(act.lookId, r3.outfits[1].id);
  assert.deepEqual(sigOf(r6), sigOf(r3), "the outfit collection is unchanged by the answer");
  assert.equal(r6.pendingQuestion, null);
  assert.equal(fx.catalog.calls.length, callsBefore, "no catalogue search for the answer");
  if (interp) assert.equal(interp.calls.length, callsInterp, "the answer needed no model call");
  assert.ok(!r6.actions.some((a) => a.type === "reserve" || a.type === "compare"), "only the try-on hand-off");

  /* T7: language switch + "show the second look again": same ids, versions and totals (v2 kept) */
  const r7 = await chat(sc.m.t7, { language: sc.switchTo });
  assert.deepEqual(sigOf(r7), sigOf(r6), "redisplay returns the stored looks");
  assert.deepEqual(idsOf(r7), idsOf(r1));
  assert.deepEqual(totalsOf(r7), totalsOf(r6));
  assert.equal(r7.outfits[1].version, 2, "v2 kept after the language switch");
  assert.equal(fx.catalog.calls.length, callsBefore, "redisplay never calls the catalogue");
  for (const key of ["occasion", "budget", "city", "count", "each", "time"]) assert.equal(r7.constraints[key], r6.constraints[key], `${key} survives the language switch`);
  if (sc.switchedScript) assert.match(r7.reply, sc.switchedScript, "reply is in the language that was switched to");
  assert.equal(r7.intent, "redisplay");

  /* T8: page refresh: the stored conversation restores the same looks and versions */
  const view = await engine.view(k.convId(), { owner: "u:alice" });
  assert.equal(view.found, true);
  assert.deepEqual(sigOf(view), sigOf(r7));
  assert.equal(view.constraints.count, 2);
  assert.deepEqual(await engine.view(k.convId(), { owner: "u:mallory" }), { found: false }, "another owner sees nothing");

  /* T9: "remember I like ivory" is a proposal; nothing changes until it is accepted */
  const r9 = await chat(sc.m.t9, lang);
  assert.equal(r9.pendingQuestion.kind, "preference");
  assert.deepEqual(r9.pendingQuestion.choices.map((c) => c.id), ["apply_session", "dismiss"]);
  assert.equal(r9.proposals.length, 1);
  const prop = r9.proposals[0];
  assert.equal(prop.status, "proposed");
  assert.equal(prop.field, "color");
  assert.equal(prop.values[0].raw, sc.ivory, "the shopper's own word is kept");
  assert.equal(prop.values[0].normalized, "ivory", "ivory stays ivory");
  assert.ok(!/cream/i.test(JSON.stringify({ c: r9.constraints, p: r9.proposals })), "no cream in any proposal or constraint");
  assert.deepEqual(r9.constraints.colors, [], "no colour constraint until accepted");
  assert.deepEqual(sigOf(r9), sigOf(r7), "a proposal never touches the looks");

  const ra = await chat(sc.m.yes, lang);
  assert.equal(ra.pendingQuestion, null);
  assert.equal(ra.proposals[0].status, "applied_session");
  assert.deepEqual(ra.constraints.colors, ["ivory"], "applied for the next search");
  assert.deepEqual(sigOf(ra), sigOf(r7), "applying never rebuilds the current looks");
  const stored = engine.store.get(k.convId()).state;
  assert.equal(stored.sessionPrefs.colors[0].normalized, "ivory");
  assert.match(ra.reply, /\S/);

  // this conversation only: a new conversation starts clean
  const fresh = await engine.chat({ message: sc.m.t1, language: sc.language, owner: "u:alice" });
  assert.deepEqual(fresh.constraints.colors, [], "the preference does not leak into another conversation");
  return { r1, r3, r6, r7 };
}

for (const sc of SCENARIOS) {
  test(`nine-turn conversation, scripted model patches: ${sc.name}`, async () => {
    if (!hasLaneA()) return; // the kit validates scripted patches with Lane A's validator
    await conversation(sc, { real: false });
  });
}

for (const sc of SCENARIOS.filter((s) => s.real)) {
  test(`nine-turn conversation, real deterministic interpretation (no model): ${sc.name}`, async (t) => {
    if (!hasLaneA()) return t.skip("Lane A interpret.js / turnPatch.js not available");
    await conversation(sc, { real: true });
  });
}
