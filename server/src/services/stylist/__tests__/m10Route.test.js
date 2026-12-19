/**
 * M10.1 route + factory tests (lead-owned): restore endpoint, tapped answers, conflict / unavailable mapping,
 * engine selection by STYLIST_ENGINE. Synthetic catalogue, no AI, no network, no database.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { createEngine } = require("../engine");
const { createLlm } = require("../llm");
const { createStylistRouter } = require("../../../routes/stylist");
const { createStylistEngine, engineMode } = require("../engineFactory");
const { buildFixture } = require("./fixtures/syntheticCatalog");

async function serve(engine, resolveOwner) {
  const app = express();
  app.use("/api/stylist", createStylistRouter({ engine, rateLimit: false, ...(resolveOwner ? { resolveOwner } : {}) }));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/api/stylist`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  return { call, close: () => new Promise((r) => server.close(r)) };
}

// Owner comes from a test header so two "people" can be simulated.
const ownerFromHeader = (req) => `a:${req.get("x-test-owner") || "nobody"}`;

test("GET /conversations/:id restores the owner's looks and history, and is neutral for everyone else", async () => {
  const fx = await buildFixture();
  const engine = createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }) });
  const s = await serve(engine, ownerFromHeader);
  try {
    const a = { "x-test-owner": "alice-1234" };
    const r1 = await s.call("POST", "/chat", { message: "Wedding outfits in Hyderabad under ₹4,000 each, traditional", language: "en" }, a);
    assert.equal(r1.status, 200);
    const id = r1.json.data.conversationId;
    assert.ok(r1.json.data.outfits.length > 0);

    const got = await s.call("GET", `/conversations/${id}`, null, a);
    assert.equal(got.status, 200);
    assert.equal(got.json.data.found, true);
    assert.equal(got.json.data.conversationId, id);
    assert.deepEqual(got.json.data.outfits.map((o) => o.id), r1.json.data.outfits.map((o) => o.id));
    assert.deepEqual(got.json.data.outfits.map((o) => o.total), r1.json.data.outfits.map((o) => o.total));
    assert.ok(got.json.data.messages.some((m) => m.role === "user"));
    assert.equal(got.json.data.rev, 1);

    // A restore never runs a turn.
    const again = await s.call("GET", `/conversations/${id}`, null, a);
    assert.equal(again.json.data.rev, 1);

    // Wrong user, unknown id and malformed id all get the same neutral answer.
    for (const [path, headers] of [[`/conversations/${id}`, { "x-test-owner": "mallory-99" }], ["/conversations/" + "0".repeat(32), a], ["/conversations/not-an-id", a]]) {
      const r = await s.call("GET", path, null, headers);
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.data, { found: false });
    }

    // Wrong merchant scope: a conversation started inside one shop is not visible from another.
    const scoped = await s.call("POST", "/chat", { message: "office shirt", scope: { merchantId: "shopA" } }, a);
    const sid = scoped.json.data.conversationId;
    assert.deepEqual((await s.call("GET", `/conversations/${sid}?merchantId=shopB`, null, a)).json.data, { found: false });
    assert.equal((await s.call("GET", `/conversations/${sid}?merchantId=shopA`, null, a)).json.data.found, true);

    // Delete, then restore finds nothing.
    await s.call("DELETE", `/conversations/${id}`, null, a);
    assert.deepEqual((await s.call("GET", `/conversations/${id}`, null, a)).json.data, { found: false });
  } finally {
    await s.close();
  }
});

test("DELETE by another user does not remove the conversation", async () => {
  const fx = await buildFixture();
  const engine = createEngine({ catalog: fx.catalog, llm: createLlm({ enabled: false }) });
  const s = await serve(engine, ownerFromHeader);
  try {
    const a = { "x-test-owner": "alice-1234" };
    const id = (await s.call("POST", "/chat", { message: "office shirt" }, a)).json.data.conversationId;
    const del = await s.call("DELETE", `/conversations/${id}`, null, { "x-test-owner": "mallory-99" });
    assert.deepEqual(del.json.data, { cleared: true }); // neutral
    assert.equal((await s.call("GET", `/conversations/${id}`, null, a)).json.data.found, true);
  } finally {
    await s.close();
  }
});

test("chat passes a well-formed tapped answer to the engine and drops malformed ones", async () => {
  const seen = [];
  const fake = {
    store: { resume: () => ({ conv: null }), get: () => null, delete: () => true },
    chat: async (req) => {
      seen.push(req.answer);
      return { conversationId: "x", reply: "ok", outfits: [], actions: [], meta: {} };
    },
  };
  const s = await serve(fake);
  try {
    await s.call("POST", "/chat", { message: "Shirt", answer: { questionId: "q_1", choiceId: "c_shirt" } });
    await s.call("POST", "/chat", { message: "Shirt", answer: { questionId: "q 1<script>", choiceId: "c" } });
    await s.call("POST", "/chat", { message: "Shirt", answer: "c_shirt" });
    await s.call("POST", "/chat", { message: "Shirt" });
    assert.deepEqual(seen, [{ questionId: "q_1", choiceId: "c_shirt" }, undefined, undefined, undefined]);
  } finally {
    await s.close();
  }
});

test("conflict and store outages map to 409 / 503 without leaking details", async () => {
  let code = "conversation_conflict";
  const fake = {
    store: { resume: () => ({ conv: null }), get: () => null, delete: () => true },
    chat: async () => {
      throw Object.assign(new Error("internal detail that must not leak"), { code });
    },
    view: async () => {
      throw Object.assign(new Error("db down"), { code: "store_unavailable" });
    },
  };
  const s = await serve(fake);
  try {
    const c = await s.call("POST", "/chat", { message: "hello" });
    assert.equal(c.status, 409);
    assert.equal(c.json.error.code, "conversation_busy");
    assert.ok(!JSON.stringify(c.json).includes("internal detail"));
    code = "store_unavailable";
    const u = await s.call("POST", "/chat", { message: "hello" });
    assert.equal(u.status, 503);
    assert.equal(u.json.error.code, "stylist_unavailable");
    const v = await s.call("GET", "/conversations/" + "a".repeat(32));
    assert.equal(v.status, 503);
  } finally {
    await s.close();
  }
});

test("STYLIST_ENGINE selects the engine; unknown values fall back to legacy with a warning", async () => {
  assert.deepEqual(engineMode({}), { mode: "legacy", warning: null });
  assert.equal(engineMode({ STYLIST_ENGINE: "legacy" }).mode, "legacy");
  assert.equal(engineMode({ STYLIST_ENGINE: " Intelligence " }).mode, "intelligence");
  const odd = engineMode({ STYLIST_ENGINE: "langgraph" });
  assert.equal(odd.mode, "legacy");
  assert.match(odd.warning, /not one of legacy, intelligence/);

  const warnings = [];
  const fx = await buildFixture();
  const legacy = createStylistEngine({ env: { STYLIST_ENGINE: "nope" }, catalog: fx.catalog, llm: createLlm({ enabled: false }), logger: { warn: (m) => warnings.push(m) } });
  assert.equal(legacy.engine, "legacy");
  assert.equal(warnings.length, 1);
  const r = await legacy.chat({ message: "office shirt", owner: "a:test-owner" });
  assert.equal(r.meta.engine, "legacy");
});
