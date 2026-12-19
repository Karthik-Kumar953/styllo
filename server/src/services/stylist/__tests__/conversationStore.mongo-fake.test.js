/**
 * The Mongo conversation store against a small in-memory stand-in for the Mongoose model, so its logic runs in the
 * normal offline suite (the real-database parity runs are in conversationStore.mongo-parity.test.js and need the
 * harness). Covers: no orphan document before the first save (lazy insert), compare-and-set conflicts, expiry on
 * read, sanitising before anything is written, hydration of old documents, ownership / scope, serialised turns.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMongoConversationStore, sanitizeForStore, sanitizeWardrobeForStore } = require("../conversationStore.mongo");
const { emptyState } = require("../conversationStore");

const BIND = { owner: "user:alice", scope: "m1|s1" };

/** The few Mongoose model methods the store uses, over a Map. Dates and plain data are cloned like a real round trip. */
function fakeModel() {
  const docs = new Map();
  const calls = [];
  const same = (d, filter) =>
    Object.entries(filter).every(([k, v]) => {
      if (v && typeof v === "object" && !(v instanceof Date)) {
        if ("$lt" in v) return +d[k] < +v.$lt;
        if ("$gte" in v) return +d[k] >= +v.$gte;
        return false;
      }
      if (v instanceof Date) return +d[k] === +v;
      return (d[k] ?? null) === v;
    });
  const duplicate = () => Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
  const Model = {
    db: { readyState: 1 },
    docs,
    calls,
    async init() {},
    findById(id) {
      calls.push(["findById", id]);
      return { lean: async () => (docs.has(id) ? structuredClone(docs.get(id)) : null) };
    },
    async create(doc) {
      calls.push(["create", doc._id]);
      if (docs.has(doc._id)) throw duplicate();
      docs.set(doc._id, structuredClone(doc));
      return doc;
    },
    async updateOne(filter, update) {
      calls.push(["updateOne", filter._id]);
      const d = docs.get(filter._id);
      if (!d || !same(d, filter)) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(d, structuredClone(update.$set));
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter) {
      calls.push(["deleteOne", filter._id]);
      const d = docs.get(filter._id);
      if (d && same(d, filter)) {
        docs.delete(filter._id);
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    },
    async deleteMany(filter) {
      let n = 0;
      for (const [id, d] of [...docs]) if (same(d, filter)) (docs.delete(id), (n += 1));
      return { deletedCount: n };
    },
    async countDocuments(filter) {
      return [...docs.values()].filter((d) => same(d, filter)).length;
    },
  };
  return Model;
}

function open(opts = {}) {
  const clock = { t: Date.UTC(2026, 0, 1), advance(ms) { this.t += ms; } };
  const Model = fakeModel();
  const mk = () => createMongoConversationStore({ Model, ttlMs: opts.ttlMs ?? 1000, now: () => clock.t, ...(opts.maxRecent ? { maxRecent: opts.maxRecent } : {}) });
  return { store: mk(), fresh: mk, clock, Model };
}

/** What the engine does for one committed turn. */
async function commit(store, conv, mutate, cmid) {
  const prevRev = conv.state.rev;
  const state = structuredClone(conv.state);
  mutate?.(state);
  state.rev = prevRev + 1;
  conv.state = state;
  if (cmid) conv.recent.set(cmid, { reply: `reply ${cmid}` });
  await store.save(conv, { prevRev });
  return conv;
}
const flush = () => new Promise((r) => setImmediate(r));

/* ------------------------------------- no orphans ------------------------------------- */

test("create() writes nothing; the first save inserts the document; resume before that is not_found", async () => {
  const { store, Model, clock } = open();
  const c = await store.create(BIND);
  assert.match(c.id, /^[a-f0-9]{32}$/);
  assert.deepEqual([c.rev, c.state.rev, c.persisted], [0, 0, false]);
  assert.equal(Model.docs.size, 0, "an aborted or failed chat leaves no document");
  assert.deepEqual(await store.resume(c.id, BIND), { conv: null, reason: "not_found" });
  assert.equal(await store.get(c.id), null);

  await commit(store, c, (s) => { s.occasion = "wedding"; }, "msg-000001");
  assert.equal(c.persisted, true);
  assert.equal(c.rev, 1);
  assert.equal(Model.docs.size, 1);
  const doc = Model.docs.get(c.id);
  assert.deepEqual([doc.rev, doc.state.rev, doc.state.occasion, doc.owner, doc.scope], [1, 1, "wedding", BIND.owner, BIND.scope]);
  assert.equal(+doc.expiresAt, clock.t + 1000);
  assert.equal(+doc.createdAt, c.createdAt);
  assert.deepEqual(doc.recent, [{ cmid: "msg-000001", data: { reply: "reply msg-000001" } }]);

  const r = await store.resume(c.id, BIND);
  assert.equal(r.conv.state.occasion, "wedding");
  assert.equal(r.conv.persisted, true);
  // the next turn updates in place (compare-and-set), it does not insert again
  Model.calls.length = 0;
  await commit(store, r.conv, (s) => { s.budget = 4000; });
  assert.deepEqual(Model.calls.map((x) => x[0]), ["updateOne"]);
  assert.equal(Model.docs.get(c.id).rev, 2);
});

test("a conversation created twice for one id cannot both insert: the second save is a conversation_conflict", async () => {
  const { store, Model } = open();
  const a = await store.create(BIND);
  const b = { ...structuredClone({ ...a, recent: undefined }), recent: new Map(), persisted: false };
  await commit(store, a, (s) => { s.occasion = "office"; });
  await assert.rejects(commit(store, b, (s) => { s.occasion = "party"; }), (e) => e.code === "conversation_conflict");
  assert.equal(Model.docs.get(a.id).state.occasion, "office", "the first writer's document is untouched");
  assert.equal(b.rev, 0, "the loser's revision did not move");
});

test("a failed first save leaves nothing behind and the conversation can still be saved later", async () => {
  const { store, Model } = open();
  const c = await store.create(BIND);
  const realCreate = Model.create;
  Model.create = async () => { throw Object.assign(new Error("network"), { code: "ETIMEDOUT" }); };
  await assert.rejects(commit(store, c), /network/);
  assert.equal(Model.docs.size, 0);
  assert.equal(c.persisted, false);
  Model.create = realCreate;
  c.state.rev = 0;
  await store.save(c, { prevRev: 0 });
  assert.equal(Model.docs.size, 1);
});

test("through the engine: a first turn that is aborted or fails leaves no document; a good first turn can be resumed", async () => {
  const { setup } = require("./fixtures/intelligenceKit");
  const { store, Model } = open({ ttlMs: 30 * 60 * 1000 });
  const k = await setup({ store });
  await assert.rejects(k.engine.chat({ message: "show two wedding looks", language: "en", owner: "u:a", signal: AbortSignal.abort() }));
  assert.equal(Model.docs.size, 0, "an aborted chat leaves nothing in the database");

  const r1 = await k.engine.chat({ message: "Show two wedding looks in Hyderabad under 4000 each", language: "en", owner: "u:a" });
  assert.equal(Model.docs.size, 1);
  assert.equal(Model.docs.get(r1.conversationId).rev, 1);
  const r2 = await k.engine.chat({ conversationId: r1.conversationId, message: "make look 1 cheaper", language: "en", owner: "u:a" });
  assert.equal(r2.conversationId, r1.conversationId);
  assert.equal(r2.outfits[0].version, 2);
  assert.equal(Model.docs.get(r1.conversationId).rev, 2);
  assert.equal(Model.docs.size, 1);
  // an unknown id is a new conversation (not an error), and it is stored only once the turn succeeds
  const r3 = await k.engine.chat({ conversationId: "a".repeat(32), message: "hello", language: "en", owner: "u:a" });
  assert.notEqual(r3.conversationId, "a".repeat(32));
  assert.equal(Model.docs.has("a".repeat(32)), false);
});

/* ------------------------------ compare-and-set, expiry, access ------------------------------ */

test("compare-and-set: of two saves from the same revision exactly one wins", async () => {
  const { store } = open();
  const c = await commit(store, await store.create(BIND));
  const a = await store.get(c.id);
  const b = await store.get(c.id);
  a.state.occasion = "wedding";
  b.state.occasion = "office";
  const results = await Promise.allSettled([store.save(a, { prevRev: 1 }), store.save(b, { prevRev: 1 })]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "conversation_conflict");
  const stored = await store.get(c.id);
  assert.deepEqual([stored.rev, stored.state.rev], [2, 2], "state.rev equals the document rev");
  await assert.rejects(store.save(b, { prevRev: 1 }), (e) => e.code === "conversation_conflict");
  // another owner or scope cannot write over it either
  await assert.rejects(store.save({ ...a, owner: "user:mallory" }, { prevRev: 2 }), (e) => e.code === "conversation_conflict");
  await assert.rejects(store.save({ ...a, scope: "m2|s1" }, { prevRev: 2 }), (e) => e.code === "conversation_conflict");
  await assert.rejects(store.save({ id: "nope", state: emptyState() }, { prevRev: 0 }), (e) => e.code === "invalid_conversation");
  await assert.rejects(store.save(a, { prevRev: -1 }), (e) => e.code === "invalid_rev");
});

test("expiry is enforced on read, deleted best-effort, and slides forward on every save", async () => {
  const { store, clock, Model } = open({ ttlMs: 1000 });
  const a = await commit(store, await store.create(BIND));
  const b = await commit(store, await store.create(BIND));
  clock.advance(900);
  await commit(store, await store.get(b.id)); // slides b only
  clock.advance(500); // a: 1400 old, b: 500 since its save
  assert.deepEqual(await store.resume(a.id, BIND), { conv: null, reason: "not_found" });
  await flush();
  assert.equal(Model.docs.has(a.id), false, "the expired document is removed");
  assert.equal((await store.resume(b.id, BIND)).conv.state.rev, 2);
  clock.advance(1500);
  assert.equal(await store.get(b.id), null);
  await flush();
  assert.equal(await store.size(), 0);
  const never = await commit(store, await store.create(BIND)); // expires without ever being read again
  clock.advance(1500);
  assert.equal(await store.size(), 0, "expired documents are not counted");
  assert.equal(Model.docs.has(never.id), true);
  assert.equal(await store.sweep(), 1);
  assert.equal(Model.docs.size, 0);
});

test("another owner or scope gets no access; ids that are not conversation ids are 'invalid'", async () => {
  const { store } = open();
  const c = await commit(store, await store.create(BIND));
  assert.deepEqual(await store.resume(c.id, { owner: "user:mallory", scope: BIND.scope }), { conv: null, reason: "owner_mismatch" });
  assert.deepEqual(await store.resume(c.id, { owner: null, scope: BIND.scope }), { conv: null, reason: "owner_mismatch" });
  assert.deepEqual(await store.resume(c.id, { owner: BIND.owner, scope: "m2|s1" }), { conv: null, reason: "scope_mismatch" });
  assert.ok((await store.resume(c.id, BIND)).conv);
  assert.deepEqual(await store.resume(null, BIND), { conv: null, reason: null });
  assert.deepEqual(await store.resume("", BIND), { conv: null, reason: null });
  assert.equal((await store.resume("nope", BIND)).reason, "invalid");
  assert.equal((await store.resume("b".repeat(32), BIND)).reason, "not_found");
  const anon = await commit(store, await store.create({}));
  assert.equal((await store.resume(anon.id, {})).conv.owner, null);
  assert.equal((await store.resume(anon.id, { owner: "user:alice" })).reason, "owner_mismatch");
});

test("not connected: every method throws store_unavailable and nothing is written", async () => {
  const Model = fakeModel();
  const down = createMongoConversationStore({ Model, connection: { readyState: 0 } });
  const id = "e".repeat(32);
  for (const [name, fn] of Object.entries({
    create: () => down.create(BIND), resume: () => down.resume(id, BIND), get: () => down.get(id),
    save: () => down.save({ id, state: emptyState(), recent: new Map(), wardrobe: [] }, { prevRev: 0 }),
    delete: () => down.delete(id), reset: () => down.reset(id), size: () => down.size(), ready: () => down.ready(),
  })) await assert.rejects(fn, (e) => e.code === "store_unavailable", name);
  assert.equal(Model.docs.size, 0);
  assert.equal(Model.calls.length, 0);
});

/* --------------------------------- what is (not) written --------------------------------- */

test("nothing private reaches the document: coordinates, data: URLs, photo fields, credentials, provider payloads", async () => {
  const { store, Model } = open();
  const c = await store.create(BIND);
  c.coords = { lat: 17.385, lng: 78.4867 };
  c.wardrobe = [
    { wardrobeId: "w1", name: "Blue jeans", category: "jeans", slot: "bottom", family: "denim", color: "blue", styles: ["casual"], occasions: [], price: 0, image: "data:image/jpeg;base64,AAAA", photo: "https://cdn.example/me.jpg", imageUrl: "https://cdn.example/j.jpg", thumb: "data:image/png;base64,BB" },
    { wardrobeId: "w2", name: "data:image/png;base64,CCCC", category: "shoes", slot: "footwear" },
  ];
  c.state = {
    ...c.state,
    coords: { lat: 1, lng: 2 }, selfie: "x", note: "data:image/png;base64,DDDD",
    looks: { 1: { versions: [{ v: 1, parent: null, items: [{ productId: "p1", image: "https://cdn.example/p1.jpg", photo: "data:image/png;base64,EE", apiKey: "sk-live-secret" }], total: 100, rev: 1, reason: "r" }], current: 1 } },
  };
  c.recent.set("msg-private1", { reply: "ok", outfits: [{ id: 1, imageData: "AAAA", rawResponse: { choices: [1] }, token: "t0k3n" }], coords: { lat: 5, lng: 6 } });
  c.recent.set("bad id!", { reply: "dropped: not a client message id" });
  await store.save(c, { prevRev: 0 });
  const json = JSON.stringify(Model.docs.get(c.id));
  assert.ok(!/data:/i.test(json));
  assert.ok(!/17\.385|78\.4867|"coords"|"lat"|"lng"/.test(json));
  assert.ok(!/sk-live-secret|t0k3n|rawResponse|apiKey|"token"|selfie|imageData|me\.jpg|j\.jpg/.test(json));
  assert.ok(!/bad id/.test(json));
  const doc = Model.docs.get(c.id);
  assert.equal(doc.wardrobe.length, 1, "the item whose name was a data: URL is dropped");
  assert.deepEqual(Object.keys(doc.wardrobe[0]).sort(), ["category", "color", "family", "gender", "name", "occasions", "owned", "price", "slot", "source", "styles", "wardrobeId"]);
  assert.equal(doc.state.looks["1"].versions[0].items[0].image, "https://cdn.example/p1.jpg", "catalogue product images are kept");
  assert.equal(doc.state.looks["1"].versions[0].parent, null, "a null parent survives (previous-version links)");
  const back = await store.get(c.id);
  assert.equal(back.coords, undefined);
  assert.equal(back.state.coords, undefined);
});

test("sanitizeForStore: keys, strings, numbers, containers and depth", () => {
  const out = sanitizeForStore({
    ok: "text", n: 3, nan: NaN, inf: Infinity, t: true, nul: null, undef: undefined, fn: () => 1, sym: Symbol("x"), big: 10n,
    "$set": 1, "a.b": 2, Token: "x", PHOTO: "x", longStr: "x".repeat(8001), url: "data:text/plain;base64,AA",
    list: [1, "data:x", undefined, { coords: 1, keep: 2 }], set: new Set([1, 2]), map: new Map([["k", { v: 1 }]]),
    buf: Buffer.from("x"), date: new Date(5),
  });
  assert.deepEqual(Object.keys(out).sort(), ["date", "list", "map", "n", "nul", "ok", "set", "t"]);
  assert.deepEqual(out.list, [1, { keep: 2 }]);
  assert.deepEqual(out.set, [1, 2]);
  assert.deepEqual(out.map, { k: { v: 1 } });
  assert.ok(out.date instanceof Date);
  let deep = { v: 1 };
  for (let i = 0; i < 20; i += 1) deep = { d: deep };
  const cut = JSON.stringify(sanitizeForStore(deep));
  assert.ok(cut.length < JSON.stringify(deep).length, "too-deep data is cut off");
  assert.deepEqual(sanitizeWardrobeForStore("nope"), []);
  assert.equal(sanitizeWardrobeForStore(Array.from({ length: 100 }, (_, i) => ({ wardrobeId: `w${i}`, name: `n${i}` }))).length, 60);
});

test("the remembered replies are bounded (maxRecent) and only the newest are kept", async () => {
  const { store, Model } = open({ maxRecent: 3 });
  const c = await store.create(BIND);
  for (let i = 1; i <= 5; i += 1) await commit(store, c, null, `msg-00000${i}`);
  assert.deepEqual(Model.docs.get(c.id).recent.map((r) => r.cmid), ["msg-000003", "msg-000004", "msg-000005"]);
});

/* ---------------------------------- loading old documents ---------------------------------- */

test("a document stored before the M10 fields hydrates with defaults, keeps its data and can be saved", async () => {
  const { store, Model, clock } = open({ ttlMs: 60_000 });
  const old = emptyState();
  for (const k of ["looks", "pendingQuestion", "proposals", "sessionPrefs"]) delete old[k];
  old.rev = 5;
  old.occasion = "office";
  old.colors = "not-an-array";
  const at = new Date(clock.t);
  const id = "d".repeat(32);
  Model.docs.set(id, { _id: id, owner: "user:alice", scope: "", rev: 5, state: old, wardrobe: [{ wardrobeId: "w", name: "Shirt" }], recent: [{ cmid: "msg-aaaaaa", data: { reply: "x" } }, { nocmid: true }], expiresAt: new Date(clock.t + 60_000), createdAt: at, updatedAt: at });
  const r = await store.resume(id, { owner: "user:alice", scope: "" });
  assert.ok(r.conv);
  const s = r.conv.state;
  assert.deepEqual([s.looks, s.pendingQuestion, s.proposals, s.sessionPrefs, s.colors], [{}, null, [], { colors: [], avoidColors: [], materials: [] }, []]);
  assert.deepEqual([s.occasion, s.rev, r.conv.rev], ["office", 5, 5]);
  assert.deepEqual([...r.conv.recent.keys()], ["msg-aaaaaa"]);
  assert.equal(r.conv.wardrobe[0].name, "Shirt");
  assert.equal(typeof r.conv.createdAt, "number");
  assert.equal(r.conv.persisted, true);
  await commit(store, r.conv);
  assert.equal((await store.get(id)).state.rev, 6);
});

test("a restarted store over the same data resumes the conversation and continues from its revision", async () => {
  const { store, fresh } = open({ ttlMs: 60_000 });
  const c = await store.create(BIND);
  await commit(store, c, (s) => { s.budget = 5000; s.sessionPrefs = { colors: [{ raw: "ivory", normalized: "ivory" }], avoidColors: [], materials: [] }; }, "msg-aaaaaa");
  const other = fresh();
  const r = await other.resume(c.id, BIND);
  assert.deepEqual([r.conv.rev, r.conv.state.budget, r.conv.state.sessionPrefs.colors[0].raw], [1, 5000, "ivory"]);
  assert.equal(r.conv.recent.get("msg-aaaaaa").reply, "reply msg-aaaaaa");
  await commit(other, r.conv, null, "msg-bbbbbb");
  assert.equal((await store.get(c.id)).rev, 2);
  await assert.rejects(store.save(c, { prevRev: 1 }), (e) => e.code === "conversation_conflict", "the old instance's object is stale");
});

/* ------------------------------ serialised turns, reset, delete ------------------------------ */

test("turns of one conversation run one at a time; a failing turn does not wedge the queue", async () => {
  const { store } = open({ ttlMs: 60_000 });
  const c = await commit(store, await store.create(BIND));
  let running = 0;
  let max = 0;
  const order = [];
  const turn = (name, ms) => store.exclusive(c.id, async () => {
    running += 1;
    max = Math.max(max, running);
    order.push(`start ${name}`);
    const conv = (await store.resume(c.id, BIND)).conv;
    await new Promise((r) => setTimeout(r, ms));
    await commit(store, conv, (s) => s.history.push({ role: "user", text: name }));
    order.push(`end ${name}`);
    running -= 1;
  });
  await Promise.all([turn("a", 20), turn("b", 1), turn("c", 1)]);
  assert.equal(max, 1);
  assert.deepEqual(order, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  assert.deepEqual((await store.get(c.id)).state.history.map((h) => h.text), ["a", "b", "c"], "no lost update");
  await assert.rejects(store.exclusive(c.id, async () => { throw new Error("turn failed"); }), /turn failed/);
  assert.equal(await store.exclusive(c.id, async () => "next"), "next");
});

test("reset empties state and remembered replies but keeps ownership; delete removes the document", async () => {
  const { store, Model } = open({ ttlMs: 60_000 });
  const c = await commit(store, await store.create(BIND), (s) => { s.occasion = "wedding"; s.colors = ["red"]; }, "msg-000001");
  assert.equal(await store.reset(c.id), true);
  const r = (await store.resume(c.id, BIND)).conv;
  assert.deepEqual([r.state.occasion, r.state.colors, r.recent.size, r.state.rev], [null, [], 0, 2]);
  assert.equal(await store.reset("c".repeat(32)), false);
  assert.equal(await store.delete(c.id), true);
  assert.equal(await store.delete(c.id), false);
  assert.equal(await store.delete("nope"), false);
  assert.equal(Model.docs.size, 0);
});

test("reset gives up with a conflict when the document keeps changing under it", async () => {
  const { store, Model } = open({ ttlMs: 60_000 });
  const c = await commit(store, await store.create(BIND));
  const realUpdate = Model.updateOne;
  Model.updateOne = async () => ({ matchedCount: 0 });
  await assert.rejects(store.reset(c.id), (e) => e.code === "conversation_conflict");
  Model.updateOne = realUpdate;
});
