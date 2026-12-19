/**
 * Typed pendingQuestion (M10.1): create, answer (tapped chip, typed word, ordinal, English / Telugu / Hindi
 * garment words), cancel, change of subject, correction, expiry after two unrelated turns, ambiguity, and the
 * legacy "which look / style / colour / occasion" questions mirrored as typed questions.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, scripted, hasLaneA, sigOf, idsOf } = require("./fixtures/intelligenceKit");
const pending = require("../intelligence/pending");

const PATCHES = {
  start2: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad", budgetMax: 4000, budgetScope: "perLook", count: 2 } },
  tryOn: { intent: "try_on" },
  tryOn2: { intent: "try_on", targetOrdinal: 2 },
  tryOnShirt: { intent: "try_on", targetOrdinal: 2, targetSlot: "top" },
  explain: { intent: "explain" },
  why: { intent: "explain", targetOrdinal: 1 },
  stores: { intent: "show_stores" },
  hmm: { intent: "unclear" },
  newSearch: { intent: "recommend", constraints: { occasion: "office", budgetMax: 3000, count: 2 } },
  cheaper: { intent: "edit_look", edits: [{ op: "cheaper" }] },
  styleless: { intent: "recommend", constraints: { occasion: "wedding", city: "Hyderabad" } },
  anchor: { intent: "recommend", targetSlot: "top", constraints: { categories: ["pants"] } },
  needOccasion: { intent: "edit_look", edits: [{ op: "cheaper" }] },
  answerFirst: { intent: "answer_pending", pendingAnswer: { choiceIndex: 1, choiceText: "the first" } },
  cancelIt: { intent: "cancel" },
  "make the shirt cheaper please": { intent: "edit_look", targetOrdinal: 2, edits: [{ op: "cheaper" }] },
};

const garments = (o) => o.items.filter((i) => ["top", "bottom", "set"].includes(i.slot) && i.source === "catalog");
// The board's own try-on buttons carry every garment; the hand-off for ONE chosen piece carries exactly one.
const tryOns = (r) => r.actions.filter((a) => a.type === "try_on" && a.garments.length === 1);

async function askGarment() {
  const interp = scripted((m) => PATCHES[m]);
  const k = await setup({ interpret: interp });
  const r1 = await k.chat("start2");
  const r2 = await k.chat("tryOn2");
  assert.equal(r2.pendingQuestion.kind, "garment");
  return { k, interp, r1, r2, look: r1.outfits[1] };
}

test("a tapped chip resolves to the stored item without any model call", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, interp, r1, r2, look } = await askGarment();
  const calls = interp.calls.length;
  const chip = r2.pendingQuestion.choices[1]; // the trousers
  const r3 = await k.chat("Cream Churidar Pyjama", { answer: { questionId: r2.pendingQuestion.id, choiceId: chip.id } });
  assert.equal(interp.calls.length, calls, "a tap needs no interpretation");
  assert.equal(r3.meta.interpretation, "ui");
  assert.equal(r3.meta.llm.understanding, false);
  const bottom = look.items.find((i) => i.slot === "bottom");
  assert.equal(tryOns(r3).length, 1);
  assert.equal(tryOns(r3)[0].productId, bottom.productId);
  assert.equal(tryOns(r3)[0].variantId, bottom.variantId);
  assert.equal(r3.pendingQuestion, null);
  assert.deepEqual(sigOf(r3), sigOf(r1));
});

test("a stale tap (wrong question id) is ignored and the message is handled as text", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r2 } = await askGarment();
  const r3 = await k.chat("hmm", { answer: { questionId: "q999", choiceId: "c1" } });
  assert.equal(tryOns(r3).length, 0, "nothing is tried on from a stale tap");
  assert.ok(r3.pendingQuestion, "the real question is still open");
  assert.equal(r3.pendingQuestion.id, r2.pendingQuestion.id);
});

test("typed answers: garment words in English, Telugu, Hindi and romanised forms", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const shirtWords = ["Shirt.", "the shirt", "shirt please", "చొక్కా", "షర్ట్", "chokka", "kameez", "शर्ट", "कमीज़"];
  const bottomWords = ["the trousers", "Pants", "pyjama", "పైజామా", "ప్యాంట్", "ప్యాంటు", "పాంట్", "पैंट", "पजामा", "patloon"];
  for (const [words, slot] of [[shirtWords, "top"], [bottomWords, "bottom"]]) {
    for (const w of words) {
      const { k, r1, look } = await askGarment();
      const r = await k.chat(w);
      const stored = look.items.find((i) => i.slot === slot);
      assert.equal(tryOns(r).length, 1, `"${w}" resolves`);
      assert.equal(tryOns(r)[0].productId, stored.productId, `"${w}" -> the stored ${slot}`);
      assert.equal(tryOns(r)[0].variantId, stored.variantId);
      assert.deepEqual(sigOf(r), sigOf(r1));
      assert.equal(r.pendingQuestion, null);
    }
  }
});

test("typed answers: ordinal and colour", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  for (const [word, idx] of [["the first one", 0], ["second", 1], ["2", 1], ["पहला", 0], ["दूसरा", 1], ["రెండోది", 1], ["modati", 0]]) {
    const { k, look } = await askGarment();
    const r = await k.chat(word);
    const g = garments(look)[idx];
    assert.equal(tryOns(r)[0].productId, g.productId, `"${word}" picks choice ${idx + 1}`);
  }
  const { k, look } = await askGarment();
  const r = await k.chat("the cream one");
  assert.equal(tryOns(r)[0].productId, look.items.find((i) => i.slot === "bottom").productId, "the colour picks the piece of that colour");
});

test("cancel words close the question and change nothing", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  for (const word of ["cancel", "never mind", "Never mind.", "vaddu", "వద్దు", "rehne do", "रहने दो", "forget it"]) {
    const { k, r1 } = await askGarment();
    const r = await k.chat(word);
    assert.equal(r.pendingQuestion, null, `"${word}" closes the question`);
    assert.equal(tryOns(r).length, 0);
    assert.deepEqual(sigOf(r), sigOf(r1));
    assert.equal(r.intent, "cancel");
  }
  // a model-side cancel patch works too
  const { k } = await askGarment();
  const r = await k.chat("cancelIt");
  assert.equal(r.pendingQuestion, null);
});

test("a clearly new request drops the question and is handled normally", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r1 } = await askGarment();
  const r = await k.chat("newSearch");
  assert.equal(r.pendingQuestion, null);
  assert.equal(r.constraints.occasion, "office");
  assert.notDeepEqual(idsOf(r), idsOf(r1), "new looks for the new request");
  assert.equal(tryOns(r).filter((a) => a.garments.length === 1).length, 0);
  // and a typed "Shirt." afterwards is a new search, not an answer
  const r2 = await k.chat("Shirt.");
  assert.equal(r2.pendingQuestion, null);
});

test("a message with other content is not mistaken for an answer", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k } = await askGarment();
  const r = await k.chat("make the shirt cheaper please");
  assert.equal(tryOns(r).length, 0, "an edit request is not an answer");
  assert.equal(r.pendingQuestion, null, "it is a new request");
});

test("correction: 'no, the trousers' while the question is open, and right after a try-on", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, look } = await askGarment();
  const r = await k.chat("no, the trousers");
  assert.equal(tryOns(r)[0].productId, look.items.find((i) => i.slot === "bottom").productId);

  // right after the shirt was chosen: "No, the trousers." corrects the pick (no search, same looks)
  const b = await askGarment();
  const shirt = await b.k.chat("Shirt.");
  assert.equal(tryOns(shirt)[0].productId, b.look.items.find((i) => i.slot === "top").productId);
  const calls = b.k.fx.catalog.calls.length;
  const fixed = await b.k.chat("No, the trousers.");
  assert.equal(tryOns(fixed).length, 1);
  assert.equal(tryOns(fixed)[0].productId, b.look.items.find((i) => i.slot === "bottom").productId);
  assert.deepEqual(sigOf(fixed), sigOf(shirt));
  assert.equal(b.k.fx.catalog.calls.length, calls, "a correction never searches");
});

test("expiry: the question survives one unrelated turn and is gone after the second", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r2 } = await askGarment();
  const u1 = await k.chat("why");
  assert.ok(u1.pendingQuestion, "still open after one unrelated turn");
  assert.equal(u1.pendingQuestion.id, r2.pendingQuestion.id);
  const u2 = await k.chat("stores");
  assert.equal(u2.pendingQuestion, null, "expired after two unrelated turns");
  const late = await k.chat("Shirt.");
  assert.equal(tryOns(late).length, 0, "too late: 'Shirt.' is no longer an answer");
  // the restore view agrees
  const view = await k.engine.view(k.convId(), { owner: "u:alice" });
  assert.equal(view.pendingQuestion, null);
});

test("an unclear message keeps the question and asks it again", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r2 } = await askGarment();
  const r = await k.chat("hmm");
  assert.equal(r.pendingQuestion.id, r2.pendingQuestion.id);
  assert.match(r.reply, /Nehru|Pyjama/);
  assert.equal(tryOns(r).length, 0);
});

test("the restore view returns the open question, public fields only", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r2 } = await askGarment();
  const view = await k.engine.view(k.convId(), { owner: "u:alice" });
  assert.deepEqual(view.pendingQuestion, r2.pendingQuestion);
  assert.ok(!/productId|variantId/.test(JSON.stringify(view.pendingQuestion)));
});

test("ambiguous garment selection asks again with only the pieces that fit", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const { k, r2 } = await askGarment();
  // craft ambiguity: both stored choices claim to be tops
  const conv = k.engine.store.get(k.convId());
  conv.state.pendingQuestion.choices[1].slot = "top";
  const r3 = await k.chat("shirt");
  assert.equal(r3.pendingQuestion.kind, "garment");
  assert.equal(r3.pendingQuestion.choices.length, 2, "still two candidates");
  assert.notEqual(r3.pendingQuestion.id, r2.pendingQuestion.id, "a fresh question");
  assert.equal(tryOns(r3).length, 0, "nothing is guessed");
  assert.match(r3.reply, /not sure|Which/i);
});

test("unit: matchAnswer outcomes", () => {
  const q = {
    id: "q1",
    kind: "garment",
    choices: [
      { id: "c1", label: "Ivory Nehru Collar Shirt", slot: "top", color: "ivory" },
      { id: "c2", label: "Cream Churidar Pyjama", slot: "bottom", color: "cream" },
    ],
  };
  const m = (message, answer) => pending.matchAnswer(q, { message, answer });
  assert.equal(m("Shirt.").choice.id, "c1");
  assert.equal(m("trousers").choice.id, "c2");
  assert.equal(m("", { questionId: "q1", choiceId: "c2" }).choice.id, "c2");
  assert.equal(m("", { questionId: "q1", choiceId: "zzz" }).type, "stale");
  assert.equal(m("", { questionId: "other", choiceId: "c1" }).type, "stale");
  assert.equal(m("cancel").type, "cancel");
  assert.equal(m("show me red sarees under 5000").type, "none");
  assert.equal(m("make it cheaper").type, "none");
  assert.equal(m("3").type, "none", "an ordinal beyond the choices is not an answer");
  assert.equal(m("jacket").type, "none", "a garment the look does not have");
  assert.equal(m("").type, "none");
  assert.equal(m("Nehru").choice.id, "c1", "a word of the stored label");
  const pref = { id: "q2", kind: "preference", choices: [{ id: "apply_session", label: "a" }, { id: "dismiss", label: "b" }] };
  for (const yes of ["yes", "Yes please", "ok", "avunu", "అవును", "हाँ", "haan", "apply"]) assert.equal(pending.matchAnswer(pref, { message: yes }).choice.id, "apply_session", yes);
  for (const no of ["no", "No thanks", "nahi", "vaddu", "dismiss", "not now"]) {
    const res = pending.matchAnswer(pref, { message: no });
    const id = res.type === "cancel" ? "cancel" : res.choice && res.choice.id;
    assert.ok(id === "dismiss" || id === "cancel", `${no} dismisses`);
  }
  assert.equal(pending.isCorrection("no, the trousers"), true);
  assert.equal(pending.isCorrection("the trousers"), false);
  assert.equal(pending.garmentSlotOf("no, the trousers"), "bottom");
  assert.equal(pending.garmentSlotOf("show me three wedding looks"), null);
  assert.deepEqual(pending.publicQuestion({ ...q, lookId: "L1", extra: 1 }), { id: "q1", kind: "garment", choices: [{ id: "c1", label: "Ivory Nehru Collar Shirt" }, { id: "c2", label: "Cream Churidar Pyjama" }] });
  assert.equal(pending.isExpired({ askedRev: 3 }, 4), false);
  assert.equal(pending.isExpired({ askedRev: 3 }, 5), true);
});

/* ------------------------------ "which look?" and the legacy questions ------------------------------ */

test("try-on with several looks and none selected asks which look; the answer continues the try-on", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("start2");
  const r2 = await k.chat("tryOn");
  assert.equal(r2.pendingQuestion.kind, "look");
  assert.deepEqual(r2.pendingQuestion.choices.map((c) => c.label), ["Look 1", "Look 2"]);
  const r3 = await k.chat("the second one");
  assert.equal(r3.pendingQuestion.kind, "garment", "continues with the garment question for look 2");
  assert.deepEqual(r3.pendingQuestion.choices.map((c) => c.label), r1.outfits[1].items.filter((i) => ["top", "bottom"].includes(i.slot)).map((i) => i.name));
  const r4 = await k.chat("shirt");
  assert.equal(tryOns(r4)[0].lookId, r1.outfits[1].id);
});

test("a tapped look chip resumes the stored request", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  await k.chat("start2");
  const r2 = await k.chat("tryOn");
  const r3 = await k.chat("Look 1", { answer: { questionId: r2.pendingQuestion.id, choiceId: r2.pendingQuestion.choices[0].id } });
  assert.equal(r3.pendingQuestion.kind, "garment");
});

test("legacy 'which look?' for an edit is mirrored as a typed look question; answering it edits ONE look", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("start2");
  const r2 = await k.chat("cheaper");
  assert.equal(r2.pendingQuestion.kind, "look");
  assert.deepEqual(sigOf(r2), sigOf(r1));
  const r3 = await k.chat("Look 2", { answer: { questionId: r2.pendingQuestion.id, choiceId: r2.pendingQuestion.choices[1].id } });
  assert.equal(r3.pendingQuestion, null);
  assert.equal(r3.outfits[1].version, 2);
  assert.ok(r3.outfits[1].total < r1.outfits[1].total);
  assert.equal(sigOf({ outfits: [r3.outfits[0]] })[0], sigOf({ outfits: [r1.outfits[0]] })[0], "look 1 untouched");
  // typed ordinal also works for the mirrored question
  const k2 = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const a = await k2.chat("start2");
  await k2.chat("cheaper");
  const b = await k2.chat("the first one");
  assert.equal(b.outfits[0].version, 2);
  assert.ok(b.outfits[0].total < a.outfits[0].total);
});

test("legacy style question is a typed question with the engine's choices; a tap answers it", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("styleless");
  assert.equal(r1.pendingQuestion.kind, "style");
  assert.deepEqual(r1.pendingQuestion.choices.map((c) => c.label), ["Traditional", "Formal", "Indo-Western", "Casual"]);
  assert.equal(r1.outfits.length, 0);
  const r2 = await k.chat("Traditional", { answer: { questionId: r1.pendingQuestion.id, choiceId: r1.pendingQuestion.choices[0].id } });
  assert.equal(r2.pendingQuestion, null);
  assert.ok(r2.outfits.length > 0);
  assert.equal(r2.constraints.style, "traditional");
  assert.equal(r2.constraints.city, "Hyderabad");
});

test("legacy colour question for 'pants to match this shirt' is typed (anchorColor)", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("anchor");
  assert.equal(r1.pendingQuestion.kind, "anchorColor");
  assert.ok(r1.pendingQuestion.choices.length >= 4);
  const navy = r1.pendingQuestion.choices.find((c) => /navy/i.test(c.label)) || r1.pendingQuestion.choices[0];
  const r2 = await k.chat(navy.label, { answer: { questionId: r1.pendingQuestion.id, choiceId: navy.id } });
  assert.equal(r2.pendingQuestion, null);
  assert.ok(r2.outfits.length > 0, "looks built around the shirt colour");
});

test("legacy occasion question is typed without choices", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => PATCHES[m]) });
  const r1 = await k.chat("needOccasion");
  assert.equal(r1.pendingQuestion.kind, "occasion");
  assert.deepEqual(r1.pendingQuestion.choices, []);
});

test("a language switch keeps the question and its ids; only the chip labels change language", async (t) => {
  if (!hasLaneA()) return t.skip("Lane A modules missing");
  const k = await setup({ interpret: scripted((m) => ({ ...PATCHES[m], ...(m === "pref" ? { intent: "remember_preference", preference: { op: "add", field: "color", values: [{ raw: "ivory" }] } } : {}) })) });
  await k.chat("start2");
  const en = await k.chat("pref");
  assert.deepEqual(en.pendingQuestion.choices.map((c) => c.label), ["Apply for this chat", "No thanks"]);
  const te = await k.chat("hmm", { language: "te" });
  assert.equal(te.pendingQuestion.id, en.pendingQuestion.id, "same question");
  assert.deepEqual(te.pendingQuestion.choices.map((c) => c.id), ["apply_session", "dismiss"]);
  assert.match(te.pendingQuestion.choices[0].label, /[\u0c00-\u0c7f]/u);
  assert.match(te.reply, /[\u0c00-\u0c7f]/u, "the repeated question is in Telugu");
  const done = await k.chat("apply", { answer: { questionId: en.pendingQuestion.id, choiceId: "apply_session" }, language: "hi" });
  assert.equal(done.proposals[0].status, "applied_session");
  assert.match(done.reply, /[\u0900-\u097f]/u);
});
