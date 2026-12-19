import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLIENT_KEY, CONVERSATION_KEY, CONVERSATION_TTL_MS, createClientIdStore, forgetStoredConversation, loadOrCreateClientId, loadStoredConversation, peekStoredConversationId,
  removeStoredConversation, saveStoredConversation,
} from "../stylistStorage.js";
import { clearShopperStorage } from "../../kiosk/kioskWipe.js";

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}
const throwing = () => ({
  get length() { throw new Error("denied"); },
  key() { throw new Error("denied"); },
  getItem() { throw new Error("denied"); },
  setItem() { throw new Error("denied"); },
  removeItem() { throw new Error("denied"); },
});
const ID = "conv_abcdef123456";

test("the storage key is the contract's key and holds only { id, savedAt }", () => {
  assert.equal(CONVERSATION_KEY, "styllo.stylist.conversation");
  const s = fakeStorage();
  assert.equal(saveStoredConversation(ID, { now: 1000, storage: s }), true);
  assert.deepEqual(JSON.parse(s.getItem(CONVERSATION_KEY)), { id: ID, savedAt: 1000 });
});

test("load returns a fresh entry and expires it after 30 minutes", () => {
  const s = fakeStorage();
  saveStoredConversation(ID, { now: 1000, storage: s });
  assert.deepEqual(loadStoredConversation({ now: 1000 + CONVERSATION_TTL_MS, storage: s }), { id: ID, savedAt: 1000 });
  assert.equal(loadStoredConversation({ now: 1000 + CONVERSATION_TTL_MS + 1, storage: s }), null);
  assert.equal(s.getItem(CONVERSATION_KEY), null, "expired entry is removed");
});

test("malformed, wrong-shape and future-dated entries are discarded", () => {
  for (const raw of ["not json", "[]", "null", JSON.stringify({ id: "x", savedAt: 1 }), JSON.stringify({ id: ID }), JSON.stringify({ id: ID, savedAt: "now" }), JSON.stringify({ id: ID, savedAt: 9e12 })]) {
    const s = fakeStorage({ [CONVERSATION_KEY]: raw });
    assert.equal(loadStoredConversation({ now: 1000, storage: s }), null, raw);
    assert.equal(s.getItem(CONVERSATION_KEY), null, `removed: ${raw}`);
  }
});

test("save rejects an invalid id and never stores messages or other fields", () => {
  const s = fakeStorage();
  assert.equal(saveStoredConversation("", { storage: s }), false);
  assert.equal(saveStoredConversation(undefined, { storage: s }), false);
  assert.equal(saveStoredConversation("a b", { storage: s }), false);
  assert.equal(s.map.size, 0);
});

test("remove and peek", () => {
  const s = fakeStorage();
  saveStoredConversation(ID, { now: 1, storage: s });
  assert.equal(peekStoredConversationId({ storage: s }), ID);
  assert.equal(removeStoredConversation({ storage: s }), true);
  assert.equal(peekStoredConversationId({ storage: s }), null);
});

test("unavailable storage (private mode / throws / null) never throws and just doesn't persist", () => {
  for (const storage of [null, throwing()]) {
    assert.equal(saveStoredConversation(ID, { storage }), false);
    assert.equal(loadStoredConversation({ storage }), null);
    assert.equal(removeStoredConversation({ storage }), false);
    assert.equal(peekStoredConversationId({ storage }), null);
    assert.match(loadOrCreateClientId(() => "c-fresh123456", { storage }), /^c-fresh123456$/);
  }
});

test("the anonymous client id is created once and reused (so a refresh stays the same owner)", () => {
  const s = fakeStorage();
  let n = 0;
  const make = () => `c-id${++n}abcdefgh`;
  const a = loadOrCreateClientId(make, { storage: s });
  const b = loadOrCreateClientId(make, { storage: s });
  assert.equal(a, b);
  assert.equal(n, 1);
  assert.equal(s.getItem(CLIENT_KEY), a);
  s.setItem(CLIENT_KEY, "bad id!");
  assert.notEqual(loadOrCreateClientId(make, { storage: s }), "bad id!");
});

test("Clear / sign-out: key removed and the server is asked to delete the live and the stored id (once each)", async () => {
  const s = fakeStorage();
  saveStoredConversation(ID, { now: 1, storage: s });
  const deleted = [];
  const p = forgetStoredConversation({ conversationId: ID, deleteFn: (id) => { deleted.push(id); }, storage: s });
  assert.deepEqual(deleted, [ID], "deleteFn runs synchronously (before the auth token is dropped) and ids are deduplicated");
  assert.equal(s.getItem(CONVERSATION_KEY), null);
  assert.deepEqual(await p, [ID]);
});

test("sign-out clears a stored id even when the live conversation id is unknown, and survives a failing DELETE", async () => {
  const s = fakeStorage();
  saveStoredConversation(ID, { now: 1, storage: s });
  const ids = await forgetStoredConversation({ deleteFn: () => { throw new Error("offline"); }, storage: s });
  assert.deepEqual(ids, [ID]);
  assert.equal(s.getItem(CONVERSATION_KEY), null);
  assert.deepEqual(await forgetStoredConversation({ deleteFn: async () => { throw new Error("x"); }, storage: throwing() }), []);
});

test("kiosk wipe removes the stylist conversation and client id keys, plus other styllo.* keys, and keeps the device key", () => {
  const session = fakeStorage();
  saveStoredConversation(ID, { now: 1, storage: session });
  session.setItem(CLIENT_KEY, "c-abcdefgh1234");
  session.setItem("styllo.kiosk.device", "keep-me");
  session.setItem("unrelated", "x");
  const removed = clearShopperStorage([fakeStorage(), session]);
  assert.ok(removed.includes(CONVERSATION_KEY));
  assert.ok(removed.includes(CLIENT_KEY));
  assert.equal(session.getItem(CONVERSATION_KEY), null);
  assert.equal(session.getItem("styllo.kiosk.device"), "keep-me");
  assert.equal(session.getItem("unrelated"), "x");
});

test("client id store is lazy: creating it writes nothing until get() is called", () => {
  const s = fakeStorage();
  const store = createClientIdStore({ makeId: () => "c-lazyid123456", storage: s });
  assert.equal(store.peek(), null);
  assert.equal(s.map.size, 0, "peek never creates or writes");
  assert.equal(store.get(), "c-lazyid123456");
  assert.equal(s.getItem(CLIENT_KEY), "c-lazyid123456");
  assert.equal(store.peek(), "c-lazyid123456");
});

test("client id store: rotate removes the key and the next get() is a fresh id (no stale in-memory copy)", () => {
  const s = fakeStorage();
  let n = 0;
  const store = createClientIdStore({ makeId: () => `c-rotate${++n}abcdefg`, storage: s });
  const first = store.get();
  assert.equal(store.get(), first, "stable between rotations");
  store.rotate();
  assert.equal(s.getItem(CLIENT_KEY), null);
  assert.equal(store.peek(), null);
  const second = store.get();
  assert.notEqual(second, first);
  assert.equal(s.getItem(CLIENT_KEY), second);
});

test("client id store: a storage wipe (kiosk) ends the id; unwritable storage keeps one id in memory and rotate drops it", () => {
  const s = fakeStorage();
  let n = 0;
  const store = createClientIdStore({ makeId: () => `c-wipe${++n}abcdefgh`, storage: s });
  const a = store.get();
  clearShopperStorage([s]);
  assert.equal(store.peek(), null);
  assert.notEqual(store.get(), a);
  for (const storage of [null, throwing()]) {
    let m = 0;
    const mem = createClientIdStore({ makeId: () => `c-mem${++m}abcdefghi`, storage });
    const id = mem.get();
    assert.equal(mem.get(), id, "stays the same owner for this page load");
    assert.equal(mem.peek(), id);
    mem.rotate();
    assert.equal(mem.peek(), null);
    assert.notEqual(mem.get(), id);
  }
});
