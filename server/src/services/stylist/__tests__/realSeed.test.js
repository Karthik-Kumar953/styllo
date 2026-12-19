/**
 * Stylist conversation quality against the REAL demo seed (lane L1b).
 *
 * The catalog is services/commerce/demoSeed.js (40 products, 7 stores in Hyderabad / Bengaluru)
 * seeded into an IN-MEMORY commerce repo and queried through the REAL catalogQuery. The user's
 * database is never touched and the LLM is off (rule-based replies only), so every assertion is
 * about meaning and state: which products, which prices, which constraints, which actions.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createEngine } = require("../engine");
const { createLlm } = require("../llm");
const { parseMessage } = require("../parser");
const { createMemoryRepo } = require("../../commerce/repo/memoryRepo");
const { createContext } = require("../../commerce/context");
const { searchProducts } = require("../../commerce/catalogQuery");
const { seedDemo, buildDemoCatalog } = require("../../commerce/demoSeed");
const { createStylistRouter, createRateLimiter } = require("../../../routes/stylist");

/* product name -> { category, price in rupees } straight from the seed definition */
const TRUTH = new Map(buildDemoCatalog().products.map((p) => [p.name, { category: p.category, price: p.variants[0].price / 100 }]));
const namesWhere = (fn) => [...TRUTH.entries()].filter(([, v]) => fn(v)).map(([n]) => n);
const SHERWANIS = namesWhere((v) => v.category === "sherwani");
const SAREES = namesWhere((v) => v.category === "saree");
const SHIRTS = namesWhere((v) => v.category === "shirt");
const TROUSERS = namesWhere((v) => v.category === "trousers");

let worldPromise = null;
function world() {
  if (!worldPromise) {
    worldPromise = (async () => {
      const repo = createMemoryRepo();
      const ctx = createContext({ repo });
      await seedDemo(ctx);
      return { searchProducts: (params) => searchProducts(params, { ctx }) };
    })();
  }
  return worldPromise;
}

/** A fresh conversation on the real seed. */
async function session({ language = "en", context } = {}) {
  const catalog = await world();
  const engine = createEngine({ catalog, llm: createLlm({ enabled: false }) });
  let id;
  const say = async (message, extra = {}) => {
    const r = await engine.chat({ conversationId: id, message, language, owner: "u:real-seed", context, ...extra });
    id = r.conversationId;
    return r;
  };
  return { say, engine };
}

const catalogItems = (o) => o.items.filter((i) => i.source === "catalog");
const names = (r) => r.outfits.flatMap((o) => o.items.map((i) => i.name));
const mainSig = (o) => catalogItems(o).filter((i) => ["set", "top", "bottom"].includes(i.slot)).map((i) => i.productId).sort().join("|");
const NOT_CAUGHT = /did not quite catch|నాకు సరిగా అర్థం కాలేదు|ठीक से समझ नहीं/;

/** Every priced item exists in the seed at exactly its seeded price, is in stock, and totals are the exact sum. */
function assertGrounded(r) {
  for (const o of r.outfits) {
    let sum = 0;
    for (const i of catalogItems(o)) {
      assert.ok(TRUTH.has(i.name), `${i.name} is a real seeded product`);
      assert.equal(i.price, TRUTH.get(i.name).price, `${i.name} price is the seeded price`);
      assert.equal(i.available, true, `${i.name} in stock`);
      assert.ok(i.productId && i.variantId && i.storeId, `${i.name} carries ids`);
      sum += i.price;
    }
    assert.equal(o.total, sum, `${o.title}: total is the exact sum of its items`);
  }
}

/* --------------------- 1. category / item mentions are hard filters --------------------- */

test("F1 sherwani under 20000 returns only sherwanis, for men, with exact prices", async () => {
  const { say } = await session();
  const r = await say("sherwani for me under 20000");
  assert.ok(r.outfits.length >= 3);
  assertGrounded(r);
  for (const o of r.outfits) {
    assert.equal(o.items.length, 1, "a sherwani is a complete look: no padding");
    assert.ok(SHERWANIS.includes(o.items[0].name), `${o.items[0].name} is a sherwani`);
    assert.ok(o.total <= 20000);
  }
  assert.equal(r.constraints.gender, "men", "an explicit sherwani is a gender cue");
  assert.equal(r.constraints.budget, 20000);
  assert.doesNotMatch(r.reply, NOT_CAUGHT);

  const only = await (await session()).say("show only sherwani");
  assert.ok(only.outfits.length >= 3 && only.outfits.every((o) => SHERWANIS.includes(o.items[0].name)), "'only' keeps just that category");
});

test("F1 sherwani with a budget: the cheapest real price when nothing fits, the exact one when one does", async () => {
  const tight = await (await session()).say("sherwani for me under 9000");
  assert.deepEqual(tight.outfits, []);
  assert.match(tight.reply, /₹9,999/, "names the cheapest real sherwani price");
  assert.match(tight.reply, /Bandhgala Jodhpuri Suit/);
  assert.doesNotMatch(tight.reply, NOT_CAUGHT);

  const one = await (await session()).say("sherwani for me under 10000");
  assert.equal(one.outfits.length, 1);
  assert.equal(one.outfits[0].items[0].name, "Bandhgala Jodhpuri Suit");
  assert.equal(one.outfits[0].total, 9999);
});

test("F1 sherwani in Hindi and Telugu filters the same way", async () => {
  for (const [language, message] of [["hi", "20000 से कम में शेरवानी"], ["te", "20000 లోపు శేర్వాణీ"]]) {
    const r = await (await session({ language })).say(message);
    assert.ok(r.outfits.length >= 3, language);
    assert.ok(r.outfits.every((o) => SHERWANIS.includes(o.items[0].name)), `${language}: only sherwanis`);
    assert.equal(r.constraints.gender, "men");
  }
});

test("F1 'saree for my sister' recommends sarees (women), without padding extras", async () => {
  const { say } = await session();
  const r = await say("saree for my sister");
  assert.doesNotMatch(r.reply, NOT_CAUGHT);
  assert.equal(r.constraints.gender, "women");
  assert.ok(r.outfits.length >= 3);
  assertGrounded(r);
  for (const o of r.outfits) {
    assert.equal(o.items.length, 1, "no mojari / stole padding the total");
    assert.ok(SAREES.includes(o.items[0].name));
    assert.equal(o.total, TRUTH.get(o.items[0].name).price);
  }
  for (const [language, message] of [["hi", "साड़ी दिखाओ 5000 के अंदर"], ["te", "చీర చూపించు 3000 లోపు"]]) {
    const x = await (await session({ language })).say(message);
    assert.ok(x.outfits.length >= 2 && x.outfits.every((o) => SAREES.includes(o.items[0].name) && o.total <= x.constraints.budget), language);
  }
});

test("F1 'a saree instead' replaces the board (or only the focused look) and keeps the occasion", async () => {
  const a = await session();
  await a.say("I need an outfit for a wedding in Hyderabad");
  const sarees = await a.say("a saree instead");
  assert.ok(sarees.outfits.length >= 2 && sarees.outfits.every((o) => SAREES.includes(o.items[0].name)));
  assert.equal(sarees.constraints.occasion, "wedding");
  assert.equal(sarees.constraints.city, "Hyderabad");

  const b = await session();
  const first = await b.say("I need two outfits for a Hyderabad wedding under 6000");
  assert.equal(first.outfits.length, 2);
  const keepId = first.session.lookIds[1];
  await b.say("why look 1?");
  const swapped = await b.say("a saree instead");
  assert.equal(swapped.outfits.length, 2, "the other look stays");
  assert.ok(SAREES.includes(swapped.outfits[0].items[0].name), "the focused look became a saree");
  assert.notEqual(mainSig(swapped.outfits[0]), mainSig(swapped.outfits[1]), "never a copy of the other look");
  assert.deepEqual(swapped.session.lookIds, first.session.lookIds, "look ids are stable");
  assert.equal(swapped.outfits[1].id, keepId);
  assert.equal(swapped.outfits[1].title, first.outfits[1].title, "the unfocused look is unchanged");
});

test("F1 'show trousers only' and 'office shirts under 2000' answer from the right category", async () => {
  const a = await session();
  await a.say("office look under 5000");
  const t = await a.say("show trousers only");
  assert.ok(t.outfits.length >= 2);
  assertGrounded(t);
  assert.ok(t.outfits.every((o) => o.items.length === 1 && TROUSERS.includes(o.items[0].name)), "bottoms only");

  const s = await (await session()).say("show office shirts under 2000");
  assert.doesNotMatch(s.reply, /nothing in stock|Nothing in/i);
  assert.ok(names(s).includes("Classic Oxford Shirt"), "the ₹1,499 oxford is offered");
  assert.ok(s.outfits.every((o) => o.items.length === 1 && SHIRTS.includes(o.items[0].name) && o.total <= 2000));
  assertGrounded(s);
});

test("F1 categories the catalog does not stock say so truthfully and label the closest real alternative", async () => {
  const jeans = await (await session()).say("jeans under 2000");
  assert.match(jeans.reply, /no jeans/i);
  assert.doesNotMatch(jeans.reply, /raise the budget|budget set/i, "does not blame the budget");
  assert.match(jeans.reply, /nearest alternative/i);
  assert.ok(jeans.outfits.length >= 1 && jeans.outfits.every((o) => TROUSERS.includes(o.items[0].name) && o.total <= 2000));
  assertGrounded(jeans);

  const mix = await (await session()).say("shoes and a jacket");
  assert.match(mix.reply, /no jackets/i);
  assert.doesNotMatch(mix.reply, /raise the budget|fits? ₹/i, "does not blame the budget");
  assert.ok(names(mix).includes("Embroidered Mojari"), "the stocked category is still answered");
  assert.match(mix.reply, /nearest alternative to jackets[^.]*Nehru Jacket Kurta Set/i, "the closest piece is labelled as an alternative");
  assertGrounded(mix);

  const hi = await (await session({ language: "hi" })).say("जींस दिखाओ");
  assert.match(hi.reply, /जींस/);
  assert.match(hi.reply, /वही चीज़ नहीं/);
  assert.doesNotMatch(hi.reply, /\bno jeans\b/i);
  const te = await (await session({ language: "te" })).say("జీన్స్ చూపించు");
  assert.match(te.reply, /జీన్స్/);
  assert.match(te.reply, /అవే కాదు/);
});

/* ---------------------------------- 2. budgets ---------------------------------- */

test("F2 'under ₹3,000 two outfits' is a ₹3,000 budget and two looks (no digit merging)", async () => {
  assert.equal(parseMessage("casual outfit under ₹3,000 two outfits").slots.budget, 3000);
  const r = await (await session()).say("casual outfit under ₹3,000 two outfits");
  assert.equal(r.constraints.budget, 3000);
  assert.equal(r.constraints.count, 2);
  assert.equal(r.outfits.length, 2);
  assert.ok(r.outfits.every((o) => o.total <= 3000));
  assertGrounded(r);
});

test("F2 romanised Hindi / Telugu budgets and 'raise it to 8000' are understood", async () => {
  for (const [msg, budget] of [["4000 ke andar", 4000], ["5000 ke andar", 5000], ["6000 lopu", 6000], ["3500 tak", 3500], ["raise it to 8000", 8000]]) {
    assert.equal(parseMessage(msg).slots.budget, budget, msg);
    const r = await (await session({ context: { occasion: "office" } })).say(msg);
    assert.equal(r.constraints.budget, budget, `${msg} reaches the constraints`);
    assert.doesNotMatch(r.reply, NOT_CAUGHT);
  }
  const a = await session();
  await a.say("office look under 5000");
  const raised = await a.say("raise it to 8000");
  assert.equal(raised.constraints.budget, 8000);
  assert.equal(raised.constraints.occasion, "office");
  assert.ok(raised.outfits.every((o) => o.total <= 8000));
});

test("F2 romanised 'cheaper' (takkuva / sasta) makes the focused look cheaper", async () => {
  for (const msg of ["takkuva price lo chupinchu", "kuch sasta dikhao", "thoda sasta chahiye"]) {
    const a = await session();
    const first = await a.say("office look under 5000");
    await a.say("why look 2?");
    const r = await a.say(msg);
    assert.equal(r.intent, "make_cheaper", msg);
    assert.equal(r.changedIndex, 1);
    assert.ok(r.outfits[1].total < first.outfits[1].total, `${msg}: ${r.outfits[1].total} < ${first.outfits[1].total}`);
    assertGrounded(r);
  }
});

test("F2 'ok under 800 then' says nothing fits (with the cheapest real total) instead of asking a style question", async () => {
  const r = await (await session({ context: { occasion: "wedding" } })).say("ok under 800 then");
  assert.equal(r.needsClarification, false, "no style question first");
  assert.deepEqual(r.outfits, []);
  assert.match(r.reply, /₹2,198/, "the cheapest outfit that can be built: Pastel Pink Shirt 1,299 + Cotton Pyjama Trousers 899");
  assert.equal(TRUTH.get("Pastel Pink Shirt").price + TRUTH.get("Cotton Pyjama Trousers").price, 2198);
});

/* ------------------------------ 3. undisclosed relaxations ------------------------------ */

test("F3 'a black shirt' returns only black shirts; an unstocked colour is disclosed", async () => {
  const r = await (await session()).say("Show me a black shirt");
  assert.ok(r.outfits.length >= 1);
  for (const o of r.outfits) {
    assert.equal(o.items[0].color, "black");
    assert.ok(SHIRTS.includes(o.items[0].name));
  }
  const purple = await (await session()).say("Show me a purple shirt");
  assert.ok(purple.outfits.length >= 1);
  assert.match(purple.reply, /could not find your colou?r/i, "the colour relaxation is said");
});

test("F3 'keep the first one but make it cheaper' discloses a move to another city", async () => {
  const { say } = await session();
  const first = await say("I need two outfits for a Hyderabad wedding under 6000");
  assert.ok(first.outfits[0].items.every((i) => i.city === "Hyderabad"));
  const r = await say("keep the first one but make it cheaper");
  assert.ok(r.outfits[0].total < first.outfits[0].total);
  assertGrounded(r);
  const moved = r.outfits[0].items.filter((i) => i.city && i.city !== "Hyderabad");
  assert.ok(moved.length >= 1, "the only cheaper kurta is stocked in Bengaluru");
  for (const m of moved) assert.ok(r.reply.includes(m.name) && /other cities/.test(r.reply), `${m.name} is disclosed`);
  assert.deepEqual(r.outfits[0].elsewhere, moved.map((m) => m.name));
});

test("F3 'outfit for my wife for office' says the catalog marks the pieces unisex", async () => {
  const r = await (await session()).say("outfit for my wife for office");
  assert.equal(r.constraints.gender, "women");
  assert.ok(r.outfits.length >= 1);
  assert.match(r.reply, /unisex/i);
  const hi = await (await session({ language: "hi", context: { profile: { gender: "women" } } })).say("ऑफिस के लिए आउटफिट");
  assert.match(hi.reply, /यूनिसेक्स/);
});

/* --------------------------------------- 4. edits --------------------------------------- */

test("F4 'keep the shirt, change the trousers' keeps only the shirt and swaps the bottoms", async () => {
  const p = parseMessage("keep the shirt, change the trousers");
  assert.deepEqual(p.slots.keep, ["top"]);
  assert.equal(p.intent, "change_item");
  assert.equal(p.slots.targetSlot, "bottom");

  const { say } = await session();
  const first = await say("office look under 5000");
  await say("why look 2?");
  const r = await say("keep the shirt, change the trousers");
  assert.equal(r.intent, "change_item");
  assert.equal(r.changedIndex, 1);
  const before = catalogItems(first.outfits[1]);
  const after = catalogItems(r.outfits[1]);
  assert.equal(after.find((i) => i.slot === "top").productId, before.find((i) => i.slot === "top").productId, "the shirt is untouched");
  assert.notEqual(after.find((i) => i.slot === "bottom").productId, before.find((i) => i.slot === "bottom").productId, "the trousers changed");
  assert.ok(r.session.pinned[r.outfits[1].id].includes(before.find((i) => i.slot === "top").productId));
  assert.equal(r.outfits[0].title, first.outfits[0].title);
  assertGrounded(r);
});

test("F4 'with a belt' / 'with a tie' add an optional extra to the looks, 'no tie please' takes it out", async () => {
  const { say } = await session();
  const first = await say("office look under 5000");
  const tie = TRUTH.get("Woven Silk Tie").price;
  const withTie = await say("with a tie");
  assert.equal(withTie.outfits.length, first.outfits.length, "no new looks");
  assert.deepEqual(withTie.session.lookIds, first.session.lookIds);
  withTie.outfits.forEach((o, k) => {
    const t = o.items.find((i) => i.name === "Woven Silk Tie");
    assert.ok(t && t.optional, "the tie is an optional extra");
    assert.equal(o.total, first.outfits[k].total + tie, "total grows by exactly the tie");
  });
  assertGrounded(withTie);
  const noTie = await say("no tie please");
  assert.ok(noTie.outfits.every((o, k) => !names({ outfits: [o] }).includes("Woven Silk Tie") && o.total === first.outfits[k].total));
  const belt = await say("with a belt");
  assert.ok(belt.outfits.every((o, k) => o.items.some((i) => i.name === "Leather Belt" && i.optional) && o.total === first.outfits[k].total + TRUTH.get("Leather Belt").price));
  const again = await say("office look under 5000");
  assert.ok(!names(again).includes("Woven Silk Tie"), "the tie stays out of new looks");

  const alone = await (await session()).say("with a belt");
  assert.deepEqual(alone.outfits.map((o) => o.title), ["Leather Belt"], "not three standalone accessory outfits");
});

test("F4 'make the third one cheaper' never duplicates another look", async () => {
  for (const ordinal of ["first", "second", "third"]) {
    const { say } = await session();
    const first = await say("office look under 5000");
    const k = ["first", "second", "third"].indexOf(ordinal);
    const r = await say(`make the ${ordinal} one cheaper`);
    assert.equal(r.outfits.length, 3);
    const sigs = r.outfits.map(mainSig);
    assert.equal(new Set(sigs).size, 3, `${ordinal}: three distinct looks`);
    assert.ok(r.outfits[k].total < first.outfits[k].total, `${ordinal}: cheaper`);
    assertGrounded(r);
  }
});

/* ----------------------------------- 5. gender coherence ----------------------------------- */

test("F5 'why this saree?' offers another saree, never a men's kurta set", async () => {
  const { say } = await session();
  await say("saree for my sister under 5000");
  await say("explain look 1");
  const r = await say("why this saree?");
  assert.doesNotMatch(r.reply, /Pathani|Nehru|Sherwani|Jodhpuri/);
  const alt = /One alternative is (.+?) at/.exec(r.reply);
  assert.ok(alt, "an alternative is offered");
  assert.ok(SAREES.includes(alt[1]), `${alt[1]} is a saree`);
  assert.ok(alt[1] !== r.outfits[0].items[0].name);
  assert.equal(r.outfits[0].total, TRUTH.get(r.outfits[0].items[0].name).price, "no extras padded the total");
});

test("F5 women's wedding looks never contain men's pieces", async () => {
  const { say } = await session();
  await say("wedding outfit for my wife");
  const r = await say("traditional");
  assert.ok(r.outfits.length >= 1);
  for (const n of names(r)) assert.doesNotMatch(n, /Sherwani|Jodhpuri|Pathani|Nehru|Bandhgala/, `${n} is not women's wear`);
  assertGrounded(r);
});

/* ------------------------------- 6. "which look?" over-asking ------------------------------- */

test("F6 a focused look is used: Telugu and Hindi explain / matching-pants do not ask 'which look?'", async () => {
  const te = await session({ language: "te" });
  await te.say("office look under 5000");
  await te.say("why look 1?");
  const why = await te.say("ఎందుకు ఇది?");
  assert.equal(why.needsClarification, false);
  assert.equal(why.selectedOutfit, 0);
  assert.match(why.reply, /లుక్ 1/);
  const match = await te.say("ఈ షర్ట్‌కి మ్యాచ్ అయ్యే ప్యాంట్ చూపించు");
  assert.equal(match.needsClarification, false);
  assert.ok(match.outfits.length >= 1);
  assert.ok(match.outfits.every((o) => o.items.some((i) => i.name === "Pastel Pink Shirt" && i.anchor)), "built around look 1's shirt");

  const hi = await session({ language: "hi" });
  await hi.say("office look under 5000");
  await hi.say("look 2 kyun?");
  const m = await hi.say("is shirt ke saath pant dikhao");
  assert.equal(m.needsClarification, false);
  assert.ok(m.outfits.every((o) => o.items.some((i) => i.name === "Classic Oxford Shirt")));
  const k = await hi.say("kyun ye?");
  assert.ok(k.outfits.length >= 1);
});

test("F6 genuinely ambiguous requests still ask; a single holder of the piece is used", async () => {
  const amb = await session({ language: "te" });
  await amb.say("office look under 5000");
  const ask = await amb.say("ఎందుకు ఇది?");
  assert.equal(ask.needsClarification, true);
  assert.equal(ask.clarification.field, "look");

  const { say } = await session();
  await say("I need two outfits for a Hyderabad wedding under 6000");
  const saree = await say("why this saree?");
  assert.equal(saree.needsClarification, false, "only look 2 has a saree");
  assert.equal(saree.selectedOutfit, 1);
  const top = await (async () => {
    const s = await session();
    await s.say("I need two outfits for a Hyderabad wedding under 6000");
    return s.say("why this shirt?");
  })();
  assert.equal(top.needsClarification, false, "only look 1 has a top");
  assert.equal(top.selectedOutfit, 0);
  const none = await (async () => {
    const s = await session();
    await s.say("office look under 5000");
    return s.say("why this saree?");
  })();
  assert.match(none.reply, /None of the looks has/);
});

/* ------------------------------- 7. scope, payment, reserve ------------------------------- */

test("F7 off-topic questions get a scope statement and change nothing", async () => {
  for (const [language, msg] of [["en", "weather in Delhi"], ["en", "tell me a joke"], ["hi", "मौसम कैसा है"], ["te", "వాతావరణం ఎలా ఉంది"]]) {
    const { say } = await session({ language });
    const before = await say("office look under 5000");
    const r = await say(msg);
    assert.equal(r.intent, "scope", msg);
    assert.doesNotMatch(r.reply, NOT_CAUGHT);
    if (language === "en") assert.match(r.reply, /Reserve button or checkout/);
    assert.deepEqual(r.actions, []);
    assert.equal(r.constraints.city, null, "Delhi is not adopted as the shopper's city");
    assert.deepEqual(r.constraints, before.constraints);
    assert.deepEqual(r.session.lookIds, before.session.lookIds);
  }
});

test("F7 payment requests are refused with a scope statement and no purchase action", async () => {
  for (const [language, msg] of [["en", "buy the first one and charge my card"], ["en", "can you pay"], ["hi", "pay karo card se"], ["te", "కార్డ్ తో చెల్లింపు చేయి"]]) {
    const { say } = await session({ language });
    await say("office look under 5000");
    const r = await say(msg);
    assert.equal(r.intent, "payment", msg);
    assert.deepEqual(r.actions, []);
    if (language === "en") assert.match(r.reply, /cannot take payments/);
    assert.ok(!JSON.stringify(r).match(/"type":"(pay|purchase|charge)/));
  }
});

test("F7 'reserve the first one' returns the Reserve ACTION for that look, which needs confirmation", async () => {
  const { say, engine } = await session();
  const first = await say("office look under 5000");
  const r = await say("reserve the first one");
  assert.equal(r.intent, "reserve");
  assert.ok(r.actions.length >= 2, "one per piece of look 1");
  const items = catalogItems(first.outfits[0]);
  for (const a of r.actions) {
    assert.equal(a.type, "reserve");
    assert.equal(a.requiresConfirmation, true);
    assert.equal(a.outfitIndex, 0);
    assert.equal(a.lookId, first.outfits[0].id);
  }
  assert.deepEqual(r.actions.map((a) => a.productId).sort(), items.map((i) => i.productId).sort());
  assert.equal(r.selectedOutfit, 0);
  assert.match(r.reply, /Nothing is reserved until you confirm/);
  assert.equal(engine.store.get(r.conversationId).state.chosen, null, "nothing was chosen or performed server-side");
  const none = await (await session()).say("reserve the first one");
  assert.deepEqual(none.actions, []);
});

/* ------------------------------------ 8. privacy / UX ------------------------------------ */

function fakeRes() {
  const res = { code: 200, body: null, headers: {} };
  res.status = (c) => ((res.code = c), res);
  res.json = (b) => ((res.body = b), res);
  res.set = (k, v) => ((res.headers[k] = v), res);
  return res;
}

test("F8 public /config collapses the AI status to available true/false", async () => {
  for (const status of [{ available: false, reason: "auth" }, { available: true, reason: "ok" }]) {
    const engine = { llm: { enabled: true, status: () => status }, chat: async () => ({}), store: {} };
    const router = createStylistRouter({ engine, rateLimit: false });
    const layer = router.stack.find((l) => l.route && l.route.path === "/config");
    const res = fakeRes();
    layer.route.stack[0].handle({ headers: {} }, res);
    assert.deepEqual(res.body.data.ai, { available: status.available });
    assert.doesNotMatch(JSON.stringify(res.body), /auth|reason/);
  }
});

test("F8 the rate limiter evicts expired / oldest keys instead of resetting everyone", () => {
  let now = 1_000_000;
  const realNow = Date.now;
  Date.now = () => now;
  try {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, maxKeys: 3 });
    const hit = (ip) => {
      const res = fakeRes();
      let passed = false;
      limiter({ ip }, res, () => (passed = true));
      return passed ? 200 : res.code;
    };
    assert.equal(hit("a"), 200);
    assert.equal(hit("b"), 200);
    assert.equal(hit("c"), 200);
    assert.equal(hit("b"), 200); // b: 2 of 2
    assert.equal(hit("d"), 200); // table is full: only the oldest key (a) is evicted
    assert.equal(hit("b"), 429, "b's counter survived the eviction (a reset-all would let it through)");
    now += 61_000; // everything expired: the next new key clears expired windows only
    assert.equal(hit("e"), 200);
    assert.equal(hit("b"), 200);
  } finally {
    Date.now = realNow;
  }
});
