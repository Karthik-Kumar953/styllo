/**
 * M10.1 end-to-end persistence through the ENGINE (not just the store): the intelligence engine over the memory
 * store (always) and the Mongo store (only under scripts/mongo-test-harness.js, loopback *test* database).
 * Covers: restart recovery (a new engine + store over the same data, and a real Mongo reconnect), edited looks
 * surviving the restart, duplicate clientMessageId after a restart, cross-process races caught by the revision check.
 * Synthetic catalogue, deterministic interpretation (no model), no network.
 */
const assert = require("node:assert/strict");
const { parity, reconnect, seam } = require("../../commerce/__tests__/parityKit");
const { createEngine } = require("../engine");
const { createLlm } = require("../llm");
const { createConversationStore } = require("../conversationStore");
const { createMongoConversationStore } = require("../conversationStore.mongo");
const { createIntelligence } = require("../intelligence/pipeline");
const { buildFixture } = require("./fixtures/syntheticCatalog");

const OWNER = "u:restart-test";

async function makeStores({ mongo }) {
  if (!mongo) {
    const shared = createConversationStore();
    return { a: shared, fresh: () => shared }; // memory: a restart loses everything, so "fresh" reuses the same process store
  }
  const Model = require("../../../models/StylistConversation");
  await seam.prepare();
  return { a: createMongoConversationStore({ Model }), fresh: () => createMongoConversationStore({ Model }) };
}

function engineOver(fx, store) {
  return createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }), store, intelligence: createIntelligence({}) });
}

parity("the edited conversation survives a server restart: same looks, same versions, pending flow continues", async (_t, ctx) => {
  const fx = await buildFixture();
  const { a, fresh } = await makeStores(ctx);
  const e1 = engineOver(fx, a);
  const t1 = await e1.chat({ message: "Show two Hyderabad wedding looks under ₹4,000 each.", owner: OWNER });
  const id = t1.conversationId;
  assert.equal(t1.outfits.length, 2);
  const t3 = await e1.chat({ conversationId: id, message: "Second look lo shirt same unchi konchem cheap ga cheyyi.", owner: OWNER });
  const look2 = t3.outfits[1];
  assert.equal(look2.version, 2, "look 2 was edited into version 2");
  assert.ok(look2.total < t1.outfits[1].total);

  // "Restart": a brand-new engine and store instance over the same data (Mongo also drops and reopens the connection).
  if (ctx.mongo) await reconnect();
  const e2 = engineOver(fx, fresh());

  const restored = await e2.view(id, { owner: OWNER });
  assert.equal(restored.found, true);
  assert.deepEqual(restored.outfits.map((o) => [o.id, o.version, o.total]), t3.outfits.map((o) => [o.id, o.version, o.total]));
  assert.equal(restored.meta.persistence, ctx.mongo ? "mongo" : "memory");

  const ask = await e2.chat({ conversationId: id, message: "Try the second one.", owner: OWNER });
  assert.equal(ask.conversation.resumed, true);
  assert.equal(ask.pendingQuestion?.kind, "garment");
  assert.deepEqual(ask.outfits.map((o) => o.id), t3.outfits.map((o) => o.id), "no new search");
  const pick = await e2.chat({ conversationId: id, message: "Shirt.", owner: OWNER });
  const tries = pick.actions.filter((x) => x.type === "try_on");
  assert.equal(tries.length, 1);
  const shirt = look2.items.find((i) => i.slot === "top");
  assert.equal(tries[0].productId, shirt.productId);
  assert.equal(tries[0].variantId, shirt.variantId);
  assert.equal(tries[0].requiresConfirmation, true);

  // Another person cannot resume it after the restart either.
  assert.deepEqual(await e2.view(id, { owner: "u:someone-else" }), { found: false });
});

parity("a duplicate clientMessageId after a restart replays the stored reply without a new turn", async (_t, ctx) => {
  const fx = await buildFixture();
  const { a, fresh } = await makeStores(ctx);
  const e1 = engineOver(fx, a);
  const first = await e1.chat({ message: "Show two Hyderabad wedding looks under ₹4,000 each.", owner: OWNER, clientMessageId: "cm-restart-01" });
  if (ctx.mongo) await reconnect();
  const e2 = engineOver(fx, fresh());
  const replay = await e2.chat({ conversationId: first.conversationId, message: "Show two Hyderabad wedding looks under ₹4,000 each.", owner: OWNER, clientMessageId: "cm-restart-01" });
  assert.equal(replay.reply, first.reply);
  assert.deepEqual(replay.outfits.map((o) => o.id), first.outfits.map((o) => o.id));
  const view = await e2.view(first.conversationId, { owner: OWNER });
  assert.equal(view.rev, 1, "the replay committed no new turn");
});

parity("turns sent together to one engine are serialized; every turn sees the previous one", async (_t, ctx) => {
  const fx = await buildFixture();
  const { a } = await makeStores(ctx);
  const e = engineOver(fx, a);
  const t1 = await e.chat({ message: "Show two Hyderabad wedding looks under ₹4,000 each.", owner: OWNER });
  const id = t1.conversationId;
  const [r1, r2, r3] = await Promise.all([
    e.chat({ conversationId: id, message: "Actually it's in the morning.", owner: OWNER }),
    e.chat({ conversationId: id, message: "Why that colour?", owner: OWNER }),
    e.chat({ conversationId: id, message: "Show the second look again.", owner: OWNER }),
  ]);
  assert.deepEqual([r1.session.rev, r2.session.rev, r3.session.rev], [2, 3, 4]);
  assert.equal(r3.constraints.time, "day", "the third turn saw the first turn's change");
  assert.deepEqual(r3.outfits.map((o) => o.id), t1.outfits.map((o) => o.id));
});

parity("two server processes writing the same conversation: the revision check lets exactly one win each round", async (_t, ctx) => {
  const fx = await buildFixture();
  const { a, fresh } = await makeStores(ctx);
  const p1 = engineOver(fx, a);
  const t1 = await p1.chat({ message: "Show two Hyderabad wedding looks under ₹4,000 each.", owner: OWNER });
  const id = t1.conversationId;
  const p2 = engineOver(fx, fresh()); // a second process: its own in-process lock, same database
  const out = await Promise.allSettled([
    p1.chat({ conversationId: id, message: "Actually it's in the morning.", owner: OWNER }),
    p2.chat({ conversationId: id, message: "Why that colour?", owner: OWNER }),
  ]);
  const ok = out.filter((o) => o.status === "fulfilled");
  const bad = out.filter((o) => o.status === "rejected");
  for (const b of bad) assert.equal(b.reason.code, "conversation_conflict", "a lost race is a conflict, never a silent overwrite");
  assert.ok(ok.length >= 1);
  const view = await p1.view(id, { owner: OWNER });
  assert.equal(view.rev, 1 + ok.length, "the stored revision counts exactly the turns that won");
}, { mongoOnly: true });
