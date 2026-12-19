/**
 * Stylist conversation store contract on the in-memory store (always) and on real MongoDB
 * (only when STYLLO_TEST_MONGO_URI points to a throwaway localhost *test* database; see scripts/mongo-test-harness.js).
 * The Mongo URI guard lives in commerce/__tests__/mongoSeam.js: loopback host and a database name containing "test".
 */
const assert = require("node:assert/strict");
const { parity, assertIndex, settle, seam } = require("../../commerce/__tests__/parityKit");
const { createConversationStore, emptyState } = require("../conversationStore");
const { createMongoConversationStore } = require("../conversationStore.mongo");
const { createStylistStore, describe: describeStore, resolveMode } = require("../storeFactory");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BIND = { owner: "user:alice", scope: "m1|s1" };

function ticker(start = Date.now()) {
  const c = { t: start, now: () => c.t, advance: (ms) => (c.t += ms) };
  return c;
}

/** A store of the backend under test; Mongo starts from an empty database. `fresh()` = another store over the same data (a "restarted" server). */
async function open({ mongo }, opts = {}) {
  const clk = opts.clock || ticker();
  const o = { ttlMs: opts.ttlMs ?? 30 * 60 * 1000, now: clk.now, ...(opts.maxRecent ? { maxRecent: opts.maxRecent } : {}) };
  if (!mongo) {
    const store = createConversationStore(o);
    store.born = (binding) => store.create(binding);
    return { store, clk, fresh: () => null };
  }
  const Model = require("../../../models/StylistConversation");
  await seam.prepare();
  const store = createMongoConversationStore({ Model, ...o });
  // Test seam: create() plus the document a first committed turn would have written (rev 0), for the tests that are
  // not about creation. The Mongo store itself writes nothing in create() (see the "no orphan" tests below).
  store.born = async (binding) => {
    const c = await store.create(binding);
    const at = clk.now();
    await Model.collection.insertOne({ _id: c.id, owner: c.owner, scope: c.scope, rev: 0, state: c.state, wardrobe: [], recent: [], expiresAt: new Date(at + o.ttlMs), createdAt: new Date(at), updatedAt: new Date(at) });
    c.persisted = true;
    return c;
  };
  return { store, clk, Model, fresh: () => createMongoConversationStore({ Model, ...o }) };
}

/** What the engine does for one committed turn. */
async function commitTurn(store, conv, { cmid, mutate } = {}) {
  const prevRev = conv.state.rev;
  const state = structuredClone(conv.state);
  mutate?.(state);
  state.rev = prevRev + 1;
  conv.state = state;
  if (cmid) conv.recent.set(cmid, { conversationId: conv.id, reply: `reply ${cmid}`, clientMessageId: cmid });
  await store.save(conv, { prevRev });
  return conv;
}

parity("create then resume returns the same conversation for the same owner and scope", async (_t, ctx) => {
  const { store } = await open(ctx);
  assert.equal(store.kind, ctx.backend);
  const c = await store.create(BIND);
  assert.match(c.id, /^[a-f0-9]{32}$/);
  assert.equal(c.state.rev, 0);
  // Public contract: a conversation exists for resume() once its first turn has been committed.
  await commitTurn(store, c);
  const r = await store.resume(c.id, BIND);
  assert.equal(r.conv.id, c.id);
  assert.equal(r.conv.owner, BIND.owner);
  assert.equal(r.conv.scope, BIND.scope);
  assert.equal(r.conv.state.rev, 1);
  assert.ok(r.conv.recent instanceof Map);
  assert.deepEqual(r.conv.state.sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  assert.deepEqual(await store.resume(null, BIND), { conv: null, reason: null });
  assert.deepEqual(await store.resume("", BIND), { conv: null, reason: null });
  assert.equal((await store.resume("nope", BIND)).reason, "invalid");
  assert.equal((await store.resume("a".repeat(32), BIND)).reason, "not_found");
  assert.equal(await store.get("nope"), null);
  assert.equal(await store.get("b".repeat(32)), null);
});

parity("a conversation that never completed a turn leaves nothing in the database", async (_t, ctx) => {
  const { store, Model } = await open(ctx);
  const c = await store.create(BIND);
  assert.equal(c.state.rev, 0);
  assert.equal(await Model.collection.countDocuments({}), 0, "create() writes nothing");
  assert.deepEqual(await store.resume(c.id, BIND), { conv: null, reason: "not_found" });
  assert.equal(await store.size(), 0);
  // the first committed turn inserts it exactly once
  await commitTurn(store, c, { cmid: "msg-000001" });
  assert.equal(await Model.collection.countDocuments({}), 1);
  const raw = await Model.collection.findOne({ _id: c.id });
  assert.deepEqual([raw.rev, raw.state.rev, raw.owner, raw.scope], [1, 1, BIND.owner, BIND.scope]);
  assert.equal((await store.resume(c.id, BIND)).conv.state.rev, 1);
  // a second writer holding another unsaved copy of the same id cannot insert over it
  const twin = { ...c, state: emptyState(), recent: new Map(), rev: 0, persisted: false };
  await assert.rejects(store.save(twin, { prevRev: 0 }), (e) => e.code === "conversation_conflict");
  assert.equal((await store.get(c.id)).rev, 1);
}, { mongoOnly: true });

parity("another user or another merchant scope gets no access", async (_t, ctx) => {
  const { store } = await open(ctx);
  const c = await store.born(BIND);
  assert.deepEqual(await store.resume(c.id, { owner: "user:mallory", scope: BIND.scope }), { conv: null, reason: "owner_mismatch" });
  assert.deepEqual(await store.resume(c.id, { owner: null, scope: BIND.scope }), { conv: null, reason: "owner_mismatch" });
  assert.deepEqual(await store.resume(c.id, { owner: BIND.owner, scope: "m2|s1" }), { conv: null, reason: "scope_mismatch" });
  assert.deepEqual(await store.resume(c.id, { owner: BIND.owner, scope: "" }), { conv: null, reason: "scope_mismatch" });
  assert.ok((await store.resume(c.id, BIND)).conv);
  const anon = await store.born({});
  assert.equal(anon.owner, null);
  assert.equal(anon.scope, "");
  assert.ok((await store.resume(anon.id, {})).conv);
  assert.equal((await store.resume(anon.id, { owner: "user:alice" })).reason, "owner_mismatch");
});

parity("conversations expire on read after the ttl; saving slides the expiry", async (_t, ctx) => {
  const { store, clk } = await open(ctx, { ttlMs: 1000 });
  const a = await store.born(BIND);
  const b = await store.born(BIND);
  clk.advance(900);
  await commitTurn(store, (await store.resume(b.id, BIND)).conv); // slides b only
  clk.advance(500); // a: 1400 old, b: 500 since its save
  assert.deepEqual(await store.resume(a.id, BIND), { conv: null, reason: "not_found" });
  assert.equal(await store.get(a.id), null);
  const rb = await store.resume(b.id, BIND);
  assert.equal(rb.conv.state.rev, 1);
  clk.advance(1500);
  assert.equal(await store.get(b.id), null);
});

parity("turns of one conversation serialise through exclusive(); other conversations run in parallel", async (_t, ctx) => {
  const { store } = await open(ctx);
  const c = await store.born(BIND);
  let running = 0;
  let max = 0;
  const order = [];
  const turn = (name, ms) => () =>
    store.exclusive(c.id, async () => {
      running += 1;
      max = Math.max(max, running);
      order.push(`start ${name}`);
      const conv = (await store.resume(c.id, BIND)).conv;
      await sleep(ms);
      await commitTurn(store, conv, { mutate: (s) => s.history.push({ role: "user", text: name }) });
      order.push(`end ${name}`);
      running -= 1;
    });
  const r = await settle([turn("a", 25)(), turn("b", 1)(), turn("c", 1)()]);
  assert.equal(r.err.length, 0, r.err.map((e) => e.message).join(","));
  assert.equal(max, 1, "never two turns at once");
  assert.deepEqual(order, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  const final = (await store.get(c.id)).state;
  assert.deepEqual(final.history.map((h) => h.text), ["a", "b", "c"], "no lost update");
  assert.equal(final.rev, 3);

  let par = 0;
  let parMax = 0;
  const other = await store.born(BIND);
  const slow = (id) => store.exclusive(id, async () => {
    par += 1;
    parMax = Math.max(parMax, par);
    await sleep(20);
    par -= 1;
  });
  await Promise.all([slow(c.id), slow(other.id)]);
  assert.equal(parMax, 2);
});

parity("a failing turn does not wedge the conversation queue", async (_t, ctx) => {
  const { store } = await open(ctx);
  const c = await store.born(BIND);
  await assert.rejects(store.exclusive(c.id, async () => { throw new Error("turn failed"); }), /turn failed/);
  assert.equal(await store.exclusive(c.id, async () => "next"), "next");
});

parity("delete removes the conversation; reset empties state and recent replies but keeps ownership", async (_t, ctx) => {
  const { store } = await open(ctx);
  const c = await store.create(BIND);
  await commitTurn(store, c, { cmid: "msg-000001", mutate: (s) => { s.occasion = "wedding"; s.colors = ["red"]; } });
  assert.equal((await store.get(c.id)).state.occasion, "wedding");
  assert.equal(await store.reset(c.id), true);
  const r = (await store.resume(c.id, BIND)).conv;
  assert.equal(r.state.occasion, null);
  assert.deepEqual(r.state.colors, []);
  assert.equal(r.recent.size, 0);
  assert.equal(await store.reset("c".repeat(32)), false);
  assert.equal(await store.delete(c.id), true);
  assert.equal(await store.delete(c.id), false);
  assert.equal(await store.get(c.id), null);
  assert.equal(await store.delete("nope"), false);
  assert.deepEqual(await store.resume(c.id, BIND), { conv: null, reason: "not_found" });
});

parity("size counts live conversations", async (_t, ctx) => {
  const { store, clk } = await open(ctx, { ttlMs: 1000 });
  await store.born(BIND);
  await store.born(BIND);
  assert.equal(await store.size(), 2);
  clk.advance(2000);
  if (ctx.mongo) assert.equal(await store.size(), 0, "expired documents are not counted");
  else {
    store.sweep();
    assert.equal(store.size(), 0);
  }
});

parity("recent client-message replies are bounded: the oldest are dropped", async (_t, ctx) => {
  const { store } = await open(ctx, { maxRecent: 3 });
  const c = await store.create(BIND);
  for (let i = 1; i <= 5; i += 1) await commitTurn(store, c, { cmid: `msg-00000${i}` });
  const again = (await store.get(c.id)).recent;
  if (ctx.mongo) assert.deepEqual([...again.keys()], ["msg-000003", "msg-000004", "msg-000005"]);
  else assert.equal(again.size, 5, "memory store leaves trimming to the engine");
});

/* ------------------------------ Mongo only ------------------------------ */

parity("CAS: two saves with the same prevRev, exactly one wins and the loser gets conversation_conflict", async (_t, ctx) => {
  const { store } = await open(ctx);
  const c = await store.born(BIND);
  const a = (await store.get(c.id));
  const b = (await store.get(c.id));
  const prevRev = a.state.rev;
  a.state.occasion = "wedding";
  b.state.occasion = "office";
  const r = await settle([store.save(a, { prevRev }), store.save(b, { prevRev })]);
  assert.equal(r.ok.length, 1);
  assert.equal(r.err.length, 1);
  assert.equal(r.err[0].code, "conversation_conflict");
  const stored = await store.get(c.id);
  assert.equal(stored.rev, 1);
  assert.equal(stored.state.rev, 1, "state.rev equals the document rev");
  assert.ok(["wedding", "office"].includes(stored.state.occasion));
  // a stale writer after the fact conflicts too
  await assert.rejects(store.save(b, { prevRev }), (e) => e.code === "conversation_conflict");
  // and many racers: only one wins
  const fresh = await store.get(c.id);
  const racers = await Promise.all(Array.from({ length: 8 }, () => store.get(c.id)));
  const rr = await settle(racers.map((x) => store.save(x, { prevRev: fresh.rev })));
  assert.equal(rr.ok.length, 1);
  assert.ok(rr.err.every((e) => e.code === "conversation_conflict"));
}, { mongoOnly: true });

parity("restart recovery: a new store over the same database returns the same state, rev, wardrobe and recent replies", async (_t, ctx) => {
  const { store, fresh } = await open(ctx);
  const c = await store.create(BIND);
  c.wardrobe = [{ wardrobeId: "w0", name: "Navy shirt", category: "shirt", slot: "top", family: "shirt", color: "navy", styles: ["classic"], occasions: [], price: 0, owned: true, source: "wardrobe", gender: "unisex" }];
  await commitTurn(store, c, {
    cmid: "msg-aaaaaa",
    mutate: (s) => {
      s.occasion = "wedding";
      s.budget = 5000;
      s.colors = ["red"];
      s.looks = { 1: { versions: [{ v: 1, items: [{ productId: "p1", price: 1200, name: "Kurta" }], total: 1200, rev: 1, reason: "new" }], current: 1 } };
      s.pendingQuestion = { id: "q1", kind: "look", lookId: "1", version: 1, choices: [{ id: "c1", label: "First" }], intent: "try_on", askedRev: 1 };
      s.sessionPrefs = { colors: [{ raw: "ivory", normalized: "ivory" }], avoidColors: [], materials: [] };
    },
  });
  await commitTurn(store, c, { cmid: "msg-bbbbbb" });

  const restarted = fresh();
  const r = await restarted.resume(c.id, BIND);
  assert.ok(r.conv);
  assert.equal(r.conv.state.rev, 2);
  assert.equal(r.conv.rev, 2);
  assert.equal(r.conv.state.occasion, "wedding");
  assert.equal(r.conv.state.budget, 5000);
  assert.equal(r.conv.state.looks[1].versions[0].items[0].productId, "p1");
  assert.equal(r.conv.state.pendingQuestion.id, "q1");
  assert.deepEqual(r.conv.state.sessionPrefs.colors, [{ raw: "ivory", normalized: "ivory" }]);
  assert.equal(r.conv.wardrobe[0].name, "Navy shirt");
  assert.deepEqual([...r.conv.recent.keys()], ["msg-aaaaaa", "msg-bbbbbb"]);
  assert.equal(r.conv.recent.get("msg-aaaaaa").reply, "reply msg-aaaaaa");
  // the restarted store keeps working: next turn commits with CAS from the loaded rev
  await commitTurn(restarted, r.conv, { cmid: "msg-cccccc" });
  assert.equal((await store.get(c.id)).state.rev, 3);
  // the old instance's conversation object is now stale
  await assert.rejects(store.save(c, { prevRev: 1 }), (e) => e.code === "conversation_conflict");
}, { mongoOnly: true });

parity("a duplicate clientMessageId is answered from the stored reply after a restart", async (_t, ctx) => {
  const { store, fresh } = await open(ctx);
  const c = await store.create(BIND);
  await commitTurn(store, c, { cmid: "dup-123456" });
  const restarted = fresh();
  const conv = (await restarted.resume(c.id, BIND)).conv;
  // what the engine does at the start of a turn
  const replay = await restarted.exclusive(conv.id, async () => (conv.recent.has("dup-123456") ? conv.recent.get("dup-123456") : "ran again"));
  assert.equal(replay.reply, "reply dup-123456");
  assert.equal(conv.state.rev, 1, "no new turn was committed");
}, { mongoOnly: true });

parity("the document never contains coordinates, data: URLs, image or photo fields, credentials or provider payloads", async (_t, ctx) => {
  const { store, Model } = await open(ctx);
  const c = await store.create(BIND);
  c.coords = { lat: 17.385, lng: 78.4867 };
  c.wardrobe = [
    {
      wardrobeId: "w1", name: "Blue jeans", category: "jeans", slot: "bottom", family: "denim", color: "blue", styles: ["casual"], occasions: [], price: 0, owned: true, source: "wardrobe", gender: "unisex",
      image: "data:image/jpeg;base64,AAAA", photo: "https://cdn.example/me.jpg", photoUrl: "https://cdn.example/me2.jpg", imageUrl: "https://cdn.example/jeans.jpg", url: "https://shop.example/jeans", thumb: "data:image/png;base64,BBBB",
    },
    { wardrobeId: "w2", name: "data:image/png;base64,CCCC", category: "shoes", slot: "footwear" },
  ];
  c.state = {
    ...c.state,
    coords: { lat: 1, lng: 2 },
    selfie: "x",
    note: "data:image/png;base64,DDDD",
    rev: 0,
    looks: { 1: { versions: [{ v: 1, items: [{ productId: "p1", name: "Kurta", image: "https://cdn.example/p1.jpg", photo: "data:image/png;base64,EEEE", apiKey: "sk-live-secret" }], total: 100, rev: 1, reason: "r" }], current: 1 } },
    pendingQuestion: null,
  };
  c.recent.set("msg-private1", { reply: "ok", outfits: [{ id: 1, imageData: "AAAA", thumb: "data:image/png;base64,FFFF", rawResponse: { choices: [1] }, token: "t0k3n" }], coords: { lat: 5, lng: 6 } });
  await store.save(c, { prevRev: 0 });

  const raw = await Model.collection.findOne({ _id: c.id });
  const json = JSON.stringify(raw);
  assert.ok(!/data:/i.test(json), "no data: URL anywhere");
  assert.ok(!/17\.385|78\.4867|"coords"|"lat"|"lng"/.test(json), "no coordinates");
  assert.ok(!/sk-live-secret|t0k3n|rawResponse|apiKey|"token"/.test(json), "no credentials or provider payloads");
  assert.ok(!/me\.jpg|me2\.jpg|jeans\.jpg|shop\.example/.test(json), "no photo/image/url fields in the wardrobe");
  assert.ok(!/"photo"|"selfie"|"imageData"|"photoUrl"|"image":"data/.test(json));
  assert.equal(raw.wardrobe.length, 1, "the wardrobe item whose name was a data: URL is dropped");
  assert.deepEqual(Object.keys(raw.wardrobe[0]).sort(), ["category", "color", "family", "gender", "name", "occasions", "owned", "price", "slot", "source", "styles", "wardrobeId"]);
  assert.equal(raw.state.looks["1"].versions[0].items[0].productId, "p1", "ordinary state survives");
  assert.equal(raw.state.looks["1"].versions[0].items[0].image, "https://cdn.example/p1.jpg", "catalogue product images are not customer photos");
  assert.equal(raw.recent[0].data.reply, "ok");
  assert.equal(raw.recent[0].data.outfits[0].id, 1);
  assert.ok(raw.expiresAt instanceof Date);
  assert.equal(raw.rev, 1);
  const back = await store.get(c.id);
  assert.equal(back.coords, undefined);
  assert.equal(back.state.coords, undefined);
}, { mongoOnly: true });

parity("an old document without the M10 fields hydrates with defaults and can be saved", async (_t, ctx) => {
  const { store, Model } = await open(ctx);
  const id = "d".repeat(32);
  const old = emptyState();
  for (const k of ["looks", "pendingQuestion", "proposals", "sessionPrefs"]) delete old[k];
  old.rev = 5;
  old.occasion = "office";
  const at = new Date();
  await Model.collection.insertOne({ _id: id, owner: "user:alice", scope: "", rev: 5, state: old, wardrobe: [], recent: [], expiresAt: new Date(+at + 60_000), createdAt: at, updatedAt: at });
  const r = await store.resume(id, { owner: "user:alice", scope: "" });
  assert.ok(r.conv);
  assert.deepEqual(r.conv.state.looks, {});
  assert.equal(r.conv.state.pendingQuestion, null);
  assert.deepEqual(r.conv.state.proposals, []);
  assert.deepEqual(r.conv.state.sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  assert.equal(r.conv.state.occasion, "office");
  assert.equal(r.conv.state.rev, 5);
  await commitTurn(store, r.conv);
  assert.equal((await store.get(id)).state.rev, 6);
}, { mongoOnly: true });

parity("an expired document is not served even before the TTL monitor removes it, and is deleted best-effort", async (_t, ctx) => {
  const { store, clk, Model } = await open(ctx, { ttlMs: 1000 });
  const c = await store.born(BIND);
  assert.ok(await Model.collection.findOne({ _id: c.id }));
  clk.advance(5000);
  assert.deepEqual(await store.resume(c.id, BIND), { conv: null, reason: "not_found" });
  for (let i = 0; i < 20 && (await Model.collection.findOne({ _id: c.id })); i += 1) await sleep(25);
  assert.equal(await Model.collection.findOne({ _id: c.id }), null);
  const d = await store.born(BIND);
  clk.advance(5000);
  assert.ok((await store.sweep()) >= 1);
  assert.equal(await Model.collection.findOne({ _id: d.id }), null);
}, { mongoOnly: true });

parity("indexes: TTL on expiresAt (expireAfterSeconds 0) and a plain owner index", async (_t, ctx) => {
  const { Model } = await open(ctx);
  await Model.init();
  await assertIndex(Model, { expiresAt: 1 }, { ttl: 0 });
  await assertIndex(Model, { owner: 1 });
  assert.equal(Model.collection.name, "stylist_conversations");
}, { mongoOnly: true });

parity("store_unavailable: every method throws it while mongoose is not connected, and nothing connects by itself", async (_t, ctx) => {
  const { Model } = await open(ctx);
  const down = createMongoConversationStore({ Model, connection: { readyState: 0 } });
  const id = "e".repeat(32);
  const calls = {
    create: () => down.create(BIND),
    resume: () => down.resume(id, BIND),
    get: () => down.get(id),
    save: () => down.save({ id, state: emptyState(), recent: new Map(), wardrobe: [] }, { prevRev: 0 }),
    delete: () => down.delete(id),
    reset: () => down.reset(id),
    size: () => down.size(),
    ready: () => down.ready(),
  };
  for (const [name, fn] of Object.entries(calls)) await assert.rejects(fn, (e) => e.code === "store_unavailable", name);
  const connecting = createMongoConversationStore({ Model, connection: { readyState: 2 } });
  await assert.rejects(connecting.get(id), (e) => e.code === "store_unavailable");
  const up = createMongoConversationStore({ Model, connection: { readyState: 1 } });
  assert.equal(await up.get(id), null, "connected: a normal miss");
}, { mongoOnly: true });

/* ------------------------------ factory (no database needed) ------------------------------ */

parity("storeFactory picks the store from STYLIST_STORE / COMMERCE_STORE", async () => {
  assert.equal(resolveMode({}), "mongo");
  assert.equal(resolveMode({ STYLIST_STORE: "memory" }), "memory");
  assert.equal(resolveMode({ STYLIST_STORE: "MONGO", COMMERCE_STORE: "memory" }), "mongo");
  assert.equal(resolveMode({ COMMERCE_STORE: "memory" }), "memory");
  assert.equal(resolveMode({ COMMERCE_STORE: "mongo" }), "mongo");
  const mem = createStylistStore({ env: { STYLIST_STORE: "memory" } });
  assert.equal(describeStore(mem), "memory");
  assert.equal(mem.kind, "memory");
  const mongo = createStylistStore({ env: { STYLIST_STORE: "mongo" } });
  assert.equal(describeStore(mongo), "mongo");
  assert.equal(mongo.kind, "mongo");
  for (const m of ["create", "resume", "get", "save", "exclusive", "delete", "reset"]) assert.equal(typeof mongo[m], "function", m);
}, { memoryOnly: true });
