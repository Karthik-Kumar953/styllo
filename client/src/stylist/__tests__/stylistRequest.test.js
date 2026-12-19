import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLIENT_HEADER, conversationUrl, ownerHeaders } from "../stylistRequest.js";

const CID = "c-secretsecretsecret1234";

test("GET / DELETE urls never contain the client id or any query string", () => {
  const url = conversationUrl("https://api.example.test", "conv_abc 123");
  assert.equal(url, "https://api.example.test/api/stylist/conversations/conv_abc%20123");
  assert.ok(!url.includes("?") && !url.includes("clientId") && !url.includes(CID));
  assert.equal(conversationUrl("", "conv_abcdef12"), "/api/stylist/conversations/conv_abcdef12");
});

test("anonymous: the client id goes in X-Styllo-Client; signed in: Authorization is kept (and the id may ride along)", () => {
  assert.equal(CLIENT_HEADER, "X-Styllo-Client");
  assert.deepEqual(ownerHeaders({ clientId: CID }), { "X-Styllo-Client": CID });
  assert.deepEqual(ownerHeaders({ token: "tok", clientId: CID }), { Authorization: "Bearer tok", "X-Styllo-Client": CID });
  assert.deepEqual(ownerHeaders({ token: "tok" }), { Authorization: "Bearer tok" });
  assert.deepEqual(ownerHeaders({ json: true }), { "Content-Type": "application/json" });
  assert.deepEqual(ownerHeaders(), {});
});

test("stylistApi.js keeps the id out of URLs, reads it lazily and rotates it on Clear / sign-out", () => {
  const src = readFileSync(new URL("../stylistApi.js", import.meta.url), "utf8");
  assert.ok(!/clientId=|\?clientId|encodeURIComponent\(CLIENT_ID/.test(src), "no client id in any URL");
  assert.ok(!/^const CLIENT_ID\b/m.test(src), "no module-level client id constant");
  assert.ok(!/loadOrCreateClientId\(/.test(src), "nothing is created at import time");
  assert.match(src, /clientIds\.rotate\(\)/);
  const body = src.slice(src.indexOf("export async function sendChat"), src.indexOf("export async function clearConversation"));
  assert.match(body, /clientId: clientIds\.get\(\)/, "chat POST keeps the id in the JSON body");
});
