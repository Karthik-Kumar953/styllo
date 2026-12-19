const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { createEngine } = require("../engine");
const { createLlm, validateNlu, validatePhrase } = require("../llm");
const { createConversationStore } = require("../conversationStore");
const { normalizeItem, loadPool } = require("../catalog");
const { DEMO_ITEMS } = require("../demoCatalog");
const { createStylistRouter } = require("../../../routes/stylist");

/** Force the labelled demo catalog (as if the commerce DB were down). */
const downCatalog = { searchProducts: async () => { throw new Error("commerce_unavailable"); } };
const noLlm = () => createLlm({ enabled: false });

const row = (id, name, category, color, price, extra = {}) => ({
  productId: id, variantId: `${id}-v`, name, category, color, price, storeId: "s1", storeName: "Hyderabad Store", available: 3, image: null, demo: false, ...extra,
});

function engineWith(rows, opts = {}) {
  const catalog = { searchProducts: async () => rows };
  return createEngine({ catalog, llm: opts.llm || noLlm(), store: opts.store });
}

async function convo(engine, messages, { language = "en", context } = {}) {
  let id;
  const out = [];
  for (const message of messages) {
    const r = await engine.chat({ conversationId: id, message, language, context });
    id = r.conversationId;
    out.push(r);
  }
  return out;
}

test("PRD flow: wedding + budget -> asks style once -> Indo-Western -> outfits within budget", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [a, b] = await convo(engine, ["I have a wedding tomorrow in Hyderabad. My budget is ₹5,000.", "Indo-Western"]);
  assert.equal(a.needsClarification, true);
  assert.equal(a.clarification.field, "style");
  assert.equal(a.outfits.length, 0);
  assert.deepEqual([a.constraints.occasion, a.constraints.city, a.constraints.budget], ["wedding", "Hyderabad", 5000]);

  assert.equal(b.needsClarification, false);
  assert.equal(b.constraints.style, "indo-western");
  assert.ok(b.outfits.length >= 1);
  for (const o of b.outfits) {
    assert.ok(o.total <= 5000, `total ${o.total} exceeds budget`);
    assert.equal(o.total, o.items.reduce((n, i) => n + i.price, 0), "total is the plain sum of item prices");
    assert.ok(o.items.every((i) => i.source === "catalog" && i.demo === true), "demo items are labelled");
  }
  assert.match(b.reply, /demo/i);
  assert.equal(b.meta.catalog, "demo");
});

test("constraints survive follow-ups: cheaper only lowers price; daytime event keeps budget", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const rs = await convo(engine, [
    "I need an outfit for a wedding in Hyderabad, budget 5000",
    "Indo-Western",
    "make the first one cheaper",
    "what about a daytime event",
  ]);
  const [, board, cheaper, day] = rs;
  assert.equal(cheaper.intent, "make_cheaper");
  assert.ok(cheaper.outfits[0].total < board.outfits[0].total);
  assert.deepEqual({ ...cheaper.constraints }, { ...board.constraints }, "cheaper must not change any constraint");
  assert.equal(cheaper.constraints.budget, 5000);
  // the other looks are untouched
  assert.deepEqual(cheaper.outfits.slice(1).map((o) => o.title), board.outfits.slice(1).map((o) => o.title));

  assert.equal(day.constraints.budget, 5000);
  assert.equal(day.constraints.style, "indo-western");
  assert.equal(day.constraints.city, "Hyderabad");
  assert.equal(day.constraints.occasion, "wedding", "time of day never replaces the occasion");
  assert.equal(day.constraints.time, "day");
  for (const o of day.outfits) assert.ok(o.total <= 5000);
});

test('"make the second outfit cheaper" changes only that look', async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [, board, second] = await convo(engine, ["wedding in Hyderabad under 5000", "Indo-Western", "make the second outfit cheaper"]);
  assert.ok(board.outfits.length >= 2);
  assert.equal(second.changedIndex, 1);
  assert.equal(second.outfits[0].title, board.outfits[0].title);
  assert.equal(second.outfits[0].total, board.outfits[0].total);
  assert.ok(second.outfits[1].total < board.outfits[1].total);
});

test("cheaper reports honestly when nothing cheaper exists", async () => {
  const rows = [row("p1", "Navy Shirt", "Shirt", "navy", 900), row("p2", "Beige Chinos", "Chinos", "beige", 1100)];
  const engine = engineWith(rows);
  const [, r] = await convo(engine, ["office outfit under 5000", "make it cheaper"]);
  assert.equal(r.intent, "make_cheaper");
  assert.match(r.reply, /already the lowest/);
  assert.equal(r.outfits[0].total, 2000);
});

test("change the shirt swaps only the top and respects budget", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [, board, changed] = await convo(engine, ["wedding in Hyderabad under 5000", "Indo-Western", "change the shirt in the first look"]);
  const i = changed.changedIndex;
  assert.ok(Number.isInteger(i));
  const before = board.outfits[i].items.find((x) => x.slot === "top");
  const after = changed.outfits[i].items.find((x) => x.slot === "top");
  assert.notEqual(after.productId, before.productId);
  const others = (o) => o.items.filter((x) => x.slot !== "top").map((x) => x.productId).sort();
  assert.deepEqual(others(changed.outfits[i]), others(board.outfits[i]));
  assert.ok(changed.outfits[i].total <= 5000);
});

test("budget is enforced in code: only expensive stock -> no matches, no invented products", async () => {
  const rows = [row("e1", "Silk Sherwani", "Sherwani", "gold", 9000), row("e2", "Designer Shirt", "Shirt", "white", 6000), row("e3", "Designer Trousers", "Trousers", "black", 6500)];
  const engine = engineWith(rows);
  const [r] = await convo(engine, ["I need formal clothes for office under 3000"]);
  assert.equal(r.outfits.length, 0);
  assert.match(r.reply, /Nothing in the catalog is priced under ₹3,000/, "says the truth about the catalog, not 'out of stock'");
  assert.match(r.reply, /Designer Shirt at ₹6,000/, "names the lowest-priced real item");
  assert.equal(r.actions.length, 0);
});

test("availability comes only from catalog data; unavailable and unpriced rows are dropped", async () => {
  const rows = [
    row("a1", "White Shirt", "Shirt", "white", 1000),
    row("a2", "Grey Trousers", "Trousers", "grey", 1200),
    row("a3", "Out Of Stock Trousers", "Trousers", "black", 500, { available: 0 }),
    row("a4", "Free Shirt", "Shirt", "blue", 0),
    row("a5", "Bad Price Shirt", "Shirt", "blue", NaN),
  ];
  const [r] = await convo(engineWith(rows), ["office outfit, formal, under 5000"]);
  const names = r.outfits.flatMap((o) => o.items.map((i) => i.name));
  assert.ok(!names.includes("Out Of Stock Trousers"));
  assert.ok(!names.includes("Free Shirt"));
  assert.ok(!names.includes("Bad Price Shirt"));
  assert.equal(r.outfits[0].total, 2200);
  assert.ok(r.meta.catalog === "catalog");
});

test("reserve actions need real catalog ids and stock; never auto-executed", async () => {
  const rows = [row("a1", "White Shirt", "Shirt", "white", 1000), row("a2", "Grey Trousers", "Trousers", "grey", 1200)];
  const [r] = await convo(engineWith(rows), ["office outfit, formal, under 5000"]);
  const reserve = r.actions.filter((a) => a.type === "reserve");
  assert.equal(reserve.length, 2);
  assert.ok(reserve.every((a) => a.productId && a.variantId && a.storeId && a.requiresConfirmation === true));
  assert.ok(r.actions.some((a) => a.type === "try_on" && a.productId === "a1"));
  assert.ok(r.actions.some((a) => a.type === "show_stores" && a.stores[0].storeName === "Hyderabad Store"));

  const demo = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["office outfit under 5000"]);
  assert.equal(demo[0].actions.filter((a) => a.type === "reserve").length, 0, "no reserve for sample demo rows");
});

test("excluded and preferred colours are applied", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [, a] = await convo(engine, ["party outfit under 6000", "no navy or white please"]);
  const colors = a.outfits.flatMap((o) => o.items.map((i) => i.color));
  assert.ok(!colors.includes("navy") && !colors.includes("white"));
  const [, b] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["casual outfit under 4000", "in black"]);
  assert.ok(b.outfits.some((o) => o.items.some((i) => i.color === "black")));
  assert.deepEqual(b.constraints.colors, ["black"]);
});

test("gender comes only from the user; unknown gender never filters", async () => {
  const [r] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["party outfit under 6000"]);
  assert.equal(r.constraints.gender, null);
  const [w] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["party outfit for women under 6000"]);
  assert.equal(w.constraints.gender, "women");
  assert.ok(w.outfits.length > 0);
});

test("matching request: asks the colour, then builds around the owned piece", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [ask, done] = await convo(engine, ["ఈ షర్ట్‌కి మ్యాచ్ అయ్యే ప్యాంట్ చూపించు", "navy"], { language: "te" });
  assert.equal(ask.needsClarification, true);
  assert.equal(ask.clarification.field, "anchorColor");
  assert.match(ask.reply, /[\u0c00-\u0c7f]/, "reply is in Telugu");
  assert.ok(done.outfits.length > 0);
  for (const o of done.outfits) {
    assert.equal(o.items[0].source, "wardrobe");
    assert.equal(o.items[0].color, "navy");
    assert.ok(o.items.some((i) => i.slot === "bottom" && i.source === "catalog"));
  }
  assert.deepEqual(done.constraints.colors, [], "the shirt colour is not a colour preference");
});

test("matching request names the colour inline", async () => {
  const [r] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["show pants matching my blue shirt under 3000"]);
  assert.ok(r.outfits.length > 0);
  assert.ok(r.outfits.every((o) => o.total <= 3000 && o.items[0].color === "blue"));
});

test("wardrobe: owned-only outfits contain zero purchasable items", async () => {
  const wardrobe = [
    { id: "w1", name: "Blue Oxford shirt", category: "shirt", color: "blue" },
    { id: "w2", name: "Grey chinos", category: "trousers", color: "grey" },
    { id: "w3", name: "Brown loafers", category: "shoes", color: "brown" },
    { id: "w4", name: "mystery thing", category: "???" },
  ];
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [r] = await convo(engine, ["use my wardrobe"], { context: { wardrobe } });
  assert.equal(r.intent, "use_wardrobe");
  assert.ok(r.outfits.length >= 1);
  for (const o of r.outfits) {
    assert.equal(o.total, null);
    assert.ok(o.items.every((i) => i.source === "wardrobe" || i.source === "suggestion"));
    assert.ok(o.items.every((i) => i.price === undefined));
  }
  assert.ok(!r.actions.some((a) => a.type === "reserve"));
  const [empty] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["use my wardrobe"]);
  assert.equal(empty.outfits.length, 0);
});

test("select, try_on, compare, stores, explain and reset", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const rs = await convo(engine, ["wedding under 5000", "traditional", "I like the second one", "try it on", "compare them", "where can I buy these", "why this one?", "start over"]);
  const [, , select, tryOn, compare, stores, explain, reset] = rs;
  assert.equal(select.selectedOutfit, 1);
  assert.equal(tryOn.actions.length, 1);
  assert.equal(tryOn.actions[0].type, "try_on");
  assert.equal(tryOn.actions[0].outfitIndex, 1);
  assert.equal(compare.actions[0].type, "compare");
  assert.match(compare.reply, /Look 1/);
  assert.match(stores.reply, /demo/i);
  assert.match(explain.reply, /styling view/);
  assert.equal(reset.intent, "reset");
  assert.equal(reset.outfits.length, 0);
  assert.equal(reset.constraints.occasion, null);
  assert.equal(reset.constraints.budget, null);
});

test("asks about style only once, and only when it changes the choice", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [a, b] = await convo(engine, ["wedding under 5000", "hmm not sure"]);
  assert.equal(a.clarification.field, "style");
  assert.equal(b.needsClarification, false, "does not nag");
  const [office] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["office outfit under 5000"]);
  assert.equal(office.needsClarification, false);
  assert.ok(office.outfits.length > 0);
});

test("no basis -> asks the occasion; a budget alone is remembered", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  const [a, b] = await convo(engine, ["my budget is 3000", "office"]);
  assert.equal(a.needsClarification, true);
  assert.equal(a.constraints.budget, 3000);
  assert.ok(b.outfits.length > 0);
  assert.ok(b.outfits.every((o) => o.total <= 3000));
});

test("replies in Hindi and Telugu use the right script", async () => {
  for (const [lang, re] of [["hi", /[\u0900-\u097f]/], ["te", /[\u0c00-\u0c7f]/]]) {
    const [r] = await convo(createEngine({ catalog: downCatalog, llm: noLlm() }), ["office outfit under 5000"], { language: lang });
    assert.match(r.reply, re);
    assert.ok(r.outfits.length > 0);
  }
});

/* ------------------------------- LLM ------------------------------- */

test("LLM failure falls back to rules and templates", async () => {
  const llm = createLlm({ enabled: true, call: async () => { throw new Error("401 invalid key"); } });
  const engine = createEngine({ catalog: downCatalog, llm });
  const [a, b] = await convo(engine, ["wedding in Hyderabad under 5000", "Indo-Western"]);
  assert.ok(b.outfits.length > 0);
  assert.equal(b.meta.llm.phrasing, false);
  assert.equal(a.meta.llm.understanding, false);
});

test("LLM timeout and garbage output are ignored", async () => {
  const slow = createLlm({ enabled: true, timeoutMs: 20, call: () => new Promise(() => {}) });
  assert.equal(await slow.understand({ message: "zzz", language: "en" }), null);
  const junk = createLlm({ enabled: true, call: async () => ({ intent: "drop_tables", budget_inr: "lots" }) });
  assert.equal(await junk.understand({ message: "zzz", language: "en" }), null);
});

test("LLM understanding is validated; unparseable messages can use it", async () => {
  const llm = createLlm({
    enabled: true,
    call: async () => ({ intent: "recommend", occasion: "office", style: "formal", budget_inr: 3500, colors: ["navy", "not-a-colour"], gender: "alien" }),
  });
  const engine = createEngine({ catalog: downCatalog, llm });
  const [r] = await convo(engine, ["qwerty asdf"]);
  assert.equal(r.meta.llm.understanding, true);
  assert.equal(r.constraints.occasion, "office");
  assert.equal(r.constraints.budget, 3500);
  assert.equal(r.constraints.gender, null);
  assert.deepEqual(r.constraints.colors, ["navy"]);
  for (const o of r.outfits) assert.ok(o.total <= 3500);
});

test("LLM never decides prices: understanding bounds and phrasing number check", () => {
  assert.equal(validateNlu({ intent: "recommend", budget_inr: 10 }).slots.budget, undefined);
  assert.equal(validateNlu({ intent: "recommend", budget_inr: 5e9 }).slots.budget, undefined);
  assert.equal(validateNlu({ intent: "recommend", budget_inr: 4999.5 }).slots.budget, undefined);
  assert.equal(validatePhrase({ reply: "Look 1 is ₹4,100, a lovely pick." }, [1, 4100]), "Look 1 is ₹4,100, a lovely pick.");
  assert.equal(validatePhrase({ reply: "Look 1 is ₹3,999 only!" }, [1, 4100]), null, "invented price rejected");
  assert.equal(validatePhrase({ reply: "Visit https://evil.example now" }, []), null);
});

test("phrasing is used when valid and rejected when it invents numbers", async () => {
  // Phrasing must keep every look name and total verbatim, so a valid rewrite echoes the draft.
  const good = createLlm({ enabled: true, call: async (_s, u) => ({ reply: `Lovely options for you. ${JSON.parse(u).draft}` }) });
  const [a] = await convo(createEngine({ catalog: downCatalog, llm: good }), ["office outfit under 5000"]);
  assert.equal(a.meta.llm.phrasing, true);
  assert.equal(a.replySource, "ai_phrased");
  assert.match(a.reply, /^Lovely options for you\./);
  assert.match(a.reply, /demo/i, "demo disclosure is appended regardless of LLM wording");

  const bad = createLlm({ enabled: true, call: async () => ({ reply: "Everything is just ₹99 today!" }) });
  const [b] = await convo(createEngine({ catalog: downCatalog, llm: bad }), ["office outfit under 5000"]);
  assert.equal(b.meta.llm.phrasing, false);
  assert.doesNotMatch(b.reply, /₹99\b/);
});

test("LLM circuit breaker stops calling a failing provider", async () => {
  let calls = 0;
  let t = 0;
  const llm = createLlm({ enabled: true, failureLimit: 2, cooldownMs: 1000, now: () => t, call: async () => { calls++; throw new Error("down"); } });
  for (let i = 0; i < 5; i++) await llm.understand({ message: "x", language: "en" });
  assert.equal(calls, 2);
  t = 2000;
  await llm.understand({ message: "x", language: "en" });
  assert.equal(calls, 3);
});

/* ----------------------------- infra bits -------------------------- */

test("conversation store: TTL, cap and id validation", () => {
  let t = 0;
  const store = createConversationStore({ ttlMs: 1000, max: 3, now: () => t });
  const a = store.create();
  assert.match(a.id, /^[a-f0-9]{32}$/);
  assert.equal(store.get(a.id).id, a.id);
  t = 999;
  assert.ok(store.get(a.id), "sliding TTL");
  t = 2100;
  assert.equal(store.get(a.id), null, "expired");
  const ids = [];
  for (let i = 0; i < 6; i++) {
    t += 1;
    ids.push(store.create().id);
  }
  assert.ok(store.size() <= 3);
  assert.equal(store.get("../../etc/passwd"), null);
  assert.equal(store.get(undefined), null);
});

test("history is capped at 12 turns", async () => {
  const engine = createEngine({ catalog: downCatalog, llm: noLlm() });
  let id;
  for (let i = 0; i < 10; i++) id = (await engine.chat({ conversationId: id, message: "office outfit under 5000" })).conversationId;
  assert.equal(engine.store.get(id).state.history.length, 12);
});

test("catalog normalisation: rupees, numeric stock, classification", () => {
  const n = normalizeItem({ productId: "x", variantId: "v", name: "Cotton Kurta Set", category: "Ethnic", color: "Navy Blue", price: 2499, available: 4, storeId: "s", storeName: "S", demo: true });
  assert.equal(n.slot, "set");
  assert.equal(n.color, "navy");
  assert.equal(n.available, true);
  assert.equal(n.demo, true);
  assert.equal(normalizeItem({ productId: "x", name: "Shirt", price: -5 }), null);
  assert.equal(normalizeItem({ productId: "x", name: "Mystery gadget", price: 100 }), null);
  assert.ok(DEMO_ITEMS.every((i) => i.demo === true));
});

test("loadPool falls back to labelled demo data when the catalog throws", async () => {
  const res = await loadPool({ catalog: downCatalog });
  assert.equal(res.source, "demo");
  assert.equal(res.degraded, true);
  assert.ok(res.items.length > 10 && res.items.every((i) => i.demo));
});

/* -------------------------------- router --------------------------- */

async function withServer(engine, fn) {
  const app = express();
  app.use("/api/stylist", createStylistRouter({ engine, rateLimit: false }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/stylist`;
  try {
    return await fn(async (path, init) => {
      const res = await fetch(base + path, { headers: { "content-type": "application/json" }, ...init, body: init?.body ? JSON.stringify(init.body) : undefined });
      return { status: res.status, body: await res.json() };
    });
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test("router: chat envelope, conversation continuity, validation, delete", async () => {
  const fakeLlm = createLlm({ enabled: true, call: async (_s, u) => ({ reply: `Here you go. ${JSON.parse(u).draft}` }) });
  const engine = createEngine({ catalog: downCatalog, llm: fakeLlm });
  await withServer(engine, async (call) => {
    const first = await call("/chat", { method: "POST", body: { message: "wedding in Hyderabad under 5000", language: "en" } });
    assert.equal(first.status, 200);
    assert.equal(first.body.success, true);
    const d = first.body.data;
    assert.match(d.conversationId, /^[a-f0-9]{32}$/);
    assert.equal(d.needsClarification, true);
    assert.ok(Array.isArray(d.outfits) && Array.isArray(d.actions));

    const second = await call("/chat", { method: "POST", body: { conversationId: d.conversationId, message: "Indo-Western", language: "en" } });
    assert.equal(second.body.data.conversationId, d.conversationId);
    assert.ok(second.body.data.outfits.length > 0);
    assert.equal(second.body.data.meta.llm.phrasing, true);

    const cfg = await call("/config");
    assert.deepEqual(cfg.body.data.languages, ["en", "te", "hi"]);
    assert.equal(cfg.body.data.llmAssist, true);

    const del = await call(`/conversations/${d.conversationId}`, { method: "DELETE" });
    assert.equal(del.body.data.cleared, true);
    const after = await call("/chat", { method: "POST", body: { conversationId: d.conversationId, message: "make it cheaper" } });
    assert.notEqual(after.body.data.conversationId, d.conversationId, "deleted conversation starts fresh");
    assert.equal(after.body.data.constraints.budget, null);
  });
});

test("router: input validation", async () => {
  await withServer(createEngine({ catalog: downCatalog, llm: noLlm() }), async (call) => {
    const bad = async (body) => (await call("/chat", { method: "POST", body })).body;
    assert.equal((await bad({ message: "" })).error.code, "invalid_message");
    assert.equal((await bad({ message: 42 })).error.code, "invalid_message");
    assert.equal((await bad({ message: "x".repeat(1001) })).error.code, "message_too_long");
    assert.equal((await bad({ message: "hi", language: "fr" })).error.code, "invalid_language");
    assert.equal((await bad({ message: "hi", context: [] })).error.code, "invalid_context");
    assert.equal((await bad({ message: "hi", conversationId: 5 })).error.code, "invalid_conversation");
    const ok = await call("/chat", { method: "POST", body: { message: "x".repeat(1000) } });
    assert.equal(ok.status, 200);
    // unknown / forged conversation ids are ignored rather than trusted
    const forged = await call("/chat", { method: "POST", body: { message: "hello", conversationId: "../../x" } });
    assert.match(forged.body.data.conversationId, /^[a-f0-9]{32}$/);
  });
});

test("router: engine failure yields an error envelope without echoing the message", async () => {
  const engine = { llm: { enabled: false }, store: { delete() {} }, chat: async () => { throw new Error("boom secret-message"); } };
  await withServer(engine, async (call) => {
    const r = await call("/chat", { method: "POST", body: { message: "secret-message" } });
    assert.equal(r.status, 500);
    assert.equal(r.body.success, false);
    assert.equal(r.body.error.code, "stylist_error");
    assert.doesNotMatch(JSON.stringify(r.body), /secret-message/);
  });
});

test("router: per-IP rate limit", async () => {
  const app = express();
  app.use("/s", createStylistRouter({ engine: createEngine({ catalog: downCatalog, llm: noLlm() }), rateLimit: { max: 2, windowMs: 60000 } }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/s/chat`;
    const post = () => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "hi" }) });
    assert.equal((await post()).status, 200);
    assert.equal((await post()).status, 200);
    assert.equal((await post()).status, 429);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("catalog rows from a live-style catalog: budget filter honours rupees and picks in-stock only", async () => {
  const rows = [
    row("k1", "Cotton Kurta", "Kurta", "navy", 1500),
    row("k2", "Churidar Pyjama", "Pyjama", "cream", 800),
    row("k3", "Leather Mojari", "Mojari", "brown", 1200),
    row("k4", "Silk Kurta", "Kurta", "maroon", 4800),
  ];
  const [r] = await convo(engineWith(rows), ["festival outfit, traditional, budget 3000"]);
  assert.ok(r.outfits.length >= 1);
  for (const o of r.outfits) assert.ok(o.total <= 3000);
  assert.ok(!r.outfits.some((o) => o.items.some((i) => i.name === "Silk Kurta")));
  assert.ok(r.outfits[0].items.every((i) => i.demo === false));
});
