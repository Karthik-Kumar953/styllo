/** M10.1 memory conversation store: save(), exclusive(), hydrateState(), M10 state defaults; legacy behaviour unchanged. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createConversationStore, emptyState, hydrateState, pushHistory, ID_RE } = require("../conversationStore");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("memory store declares kind and keeps the legacy surface", () => {
  const s = createConversationStore();
  assert.equal(s.kind, "memory");
  for (const m of ["create", "resume", "get", "reset", "delete", "size", "sweep", "save", "exclusive"]) assert.equal(typeof s[m], "function", m);
  const c = s.create({ owner: "u1", scope: "m|s" });
  assert.match(c.id, ID_RE);
  assert.ok(c.queue instanceof Promise, "conv.queue still works for the current engine");
  assert.equal(s.resume(c.id, { owner: "u1", scope: "m|s" }).conv, c);
  assert.equal(s.resume(c.id, { owner: "u2", scope: "m|s" }).reason, "owner_mismatch");
  assert.equal(s.resume(c.id, { owner: "u1", scope: "" }).reason, "scope_mismatch");
  assert.equal(s.resume("zz", {}).reason, "invalid");
  assert.equal(s.resume("a".repeat(32), {}).reason, "not_found");
  assert.deepEqual(s.resume(null, {}), { conv: null, reason: null });
  assert.equal(s.reset(c.id), true);
  assert.equal(s.delete(c.id), true);
  assert.equal(s.size(), 0);
});

test("emptyState carries the M10 fields with their defaults", () => {
  const e = emptyState();
  assert.deepEqual(e.looks, {});
  assert.equal(e.pendingQuestion, null);
  assert.deepEqual(e.proposals, []);
  assert.deepEqual(e.sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  assert.notEqual(emptyState().looks, e.looks, "fresh objects each call");
  pushHistory(e, { role: "user", text: "x" });
  assert.equal(e.history.length, 1);
});

test("hydrateState fills every missing field of an old state and keeps stored values", () => {
  const old = emptyState();
  for (const k of ["looks", "pendingQuestion", "proposals", "sessionPrefs"]) delete old[k];
  old.rev = 4;
  old.occasion = "wedding";
  old.colors = ["red"];
  const h = hydrateState(old);
  assert.deepEqual(h.looks, {});
  assert.equal(h.pendingQuestion, null);
  assert.deepEqual(h.proposals, []);
  assert.deepEqual(h.sessionPrefs, { colors: [], avoidColors: [], materials: [] });
  assert.equal(h.rev, 4);
  assert.equal(h.occasion, "wedding");
  assert.deepEqual(h.colors, ["red"]);
  assert.deepEqual(Object.keys(h).sort(), Object.keys(emptyState()).sort());
  assert.deepEqual(hydrateState(undefined), emptyState());
  assert.deepEqual(hydrateState(null), emptyState());
  assert.deepEqual(hydrateState({ sessionPrefs: { colors: [{ raw: "ivory", normalized: "ivory" }] }, proposals: "bad", looks: [] }).sessionPrefs, { colors: [{ raw: "ivory", normalized: "ivory" }], avoidColors: [], materials: [] });
  assert.deepEqual(hydrateState({ proposals: "bad", looks: [] }).proposals, []);
  assert.deepEqual(hydrateState({ looks: [] }).looks, {});
  const keep = { looks: { 1: { versions: [], current: 1 } }, proposals: [{ id: "p" }] };
  assert.deepEqual(hydrateState(keep).looks, keep.looks);
  assert.deepEqual(hydrateState(keep).proposals, keep.proposals);
});

test("save is in place, reports ok and tracks rev", () => {
  const s = createConversationStore();
  const c = s.create({});
  const prevRev = c.state.rev;
  c.state = { ...c.state, rev: prevRev + 1 };
  assert.deepEqual(s.save(c, { prevRev }), { ok: true });
  assert.equal(c.rev, 1);
  assert.equal(s.get(c.id), c, "same object, nothing copied");
  assert.deepEqual(s.save(c, { prevRev: 0 }), { ok: true }, "memory never conflicts");
});

test("exclusive runs two queued functions strictly one after the other", async () => {
  const s = createConversationStore();
  const log = [];
  let running = 0;
  let maxRunning = 0;
  const job = (name, ms) => async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    log.push(`start ${name}`);
    await sleep(ms);
    log.push(`end ${name}`);
    running -= 1;
    return name;
  };
  const [a, b, c] = await Promise.all([s.exclusive("x", job("a", 30)), s.exclusive("x", job("b", 1)), s.exclusive("x", job("c", 1))]);
  assert.deepEqual([a, b, c], ["a", "b", "c"]);
  assert.equal(maxRunning, 1);
  assert.deepEqual(log, ["start a", "end a", "start b", "end b", "start c", "end c"]);
});

test("exclusive: different ids run in parallel, a failing turn does not block the next, errors reach only their caller", async () => {
  const s = createConversationStore();
  let running = 0;
  let maxRunning = 0;
  const slow = async () => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await sleep(20);
    running -= 1;
  };
  await Promise.all([s.exclusive("a", slow), s.exclusive("b", slow)]);
  assert.equal(maxRunning, 2);
  const bad = s.exclusive("a", async () => {
    throw new Error("boom");
  });
  const sync = s.exclusive("a", () => {
    throw new Error("sync boom");
  });
  const good = s.exclusive("a", async () => "ok");
  await assert.rejects(bad, /boom/);
  await assert.rejects(sync, /sync boom/);
  assert.equal(await good, "ok");
});

test("ttl still expires on read with an injected clock", () => {
  let t = 1000;
  const s = createConversationStore({ ttlMs: 100, now: () => t });
  const c = s.create({});
  t += 99;
  assert.ok(s.get(c.id));
  t += 101;
  assert.equal(s.get(c.id), null);
});
