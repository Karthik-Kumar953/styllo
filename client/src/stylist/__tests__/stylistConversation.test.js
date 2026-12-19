import { test } from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_CHAT, activeQuestion, buildChipRequest, chatReducer, createRequestGuard, createRestoreGate, normalizeComparison, normalizePendingQuestion, normalizeProposals, parseRestored, proposalChanges,
} from "../stylistConversation.js";
import { comparisonView, fill, money, proposalStatusText, proposalView, versionBadge } from "../stylistView.js";
import { UI } from "../strings.js";

const en = UI.en;
const question = { id: "q1", kind: "garment", choices: [{ id: "c1", label: "The shirt" }, { id: "c2", label: "The trousers" }] };

test("chip payload: message is the choice label (route needs a non-empty message) plus answer { questionId, choiceId }", () => {
  assert.deepEqual(buildChipRequest(normalizePendingQuestion(question), "c2"), { message: "The trousers", answer: { questionId: "q1", choiceId: "c2" } });
  assert.equal(buildChipRequest(normalizePendingQuestion(question), "nope"), null);
  assert.equal(buildChipRequest(null, "c1"), null);
});

test("pending questions are normalised; malformed choices dropped; no usable choices -> no chips", () => {
  const q = normalizePendingQuestion({ id: "q", kind: "look", choices: [{ id: "a", label: "First" }, { id: "", label: "x" }, { id: "b" }, null, { id: "c", label: "  Third  " }] });
  assert.deepEqual(q.choices, [{ id: "a", label: "First" }, { id: "c", label: "Third" }]);
  assert.equal(normalizePendingQuestion({ id: "q", choices: [] }), null);
  assert.equal(normalizePendingQuestion(null), null);
  assert.equal(normalizePendingQuestion("x"), null);
  assert.equal(normalizePendingQuestion({ id: "q", choices: Array.from({ length: 20 }, (_, i) => ({ id: `i${i}`, label: `L${i}` })) }).choices.length, 8);
});

test("chips belong to the newest assistant message and vanish when a newer response has no pendingQuestion", () => {
  let s = chatReducer(INITIAL_CHAT, { type: "assistant", id: "a1", data: { reply: "Which garment?", pendingQuestion: question } });
  assert.equal(activeQuestion(s.messages).id, "q1");
  assert.equal(s.pendingQuestion.id, "q1");
  s = chatReducer(s, { type: "user", id: "u1", text: "The shirt" });
  assert.equal(activeQuestion(s.messages).id, "q1", "still pending until a response answers it (a failed request keeps the chips)");
  s = chatReducer(s, { type: "assistant", id: "a2", data: { reply: "Done", pendingQuestion: null } });
  assert.equal(activeQuestion(s.messages), null);
  assert.equal(s.pendingQuestion, null);
});

test("legacy responses (none of the new fields) leave the new state empty", () => {
  const s = chatReducer(INITIAL_CHAT, { type: "assistant", id: "a", data: { reply: "hi", outfits: [], actions: [] } });
  assert.deepEqual([s.pendingQuestion, s.proposals, s.constraints], [null, [], null]);
  assert.deepEqual(s.messages[0].proposalEvents, []);
  assert.equal(normalizeComparison(undefined), null);
});

test("proposal data keeps the shopper's raw word and never substitutes the normalised one", () => {
  const props = normalizeProposals([{ id: "p1", kind: "preference", op: "add", field: "color", values: [{ raw: "ivory", normalized: "white" }, { raw: "", normalized: "cream" }, { normalized: "beige" }], status: "proposed" }]);
  assert.deepEqual(props[0].values, [{ raw: "ivory", normalized: "white" }]);
  const v = proposalView(props[0], en);
  assert.equal(v.title, "Remember ivory?");
  assert.ok(!v.title.includes("white"));
  assert.deepEqual(v.words, ["ivory"]);
  assert.equal(proposalView({ ...props[0], field: "avoid_color" }, en).title, "Avoid ivory?");
  assert.equal(proposalView({ ...props[0], op: "remove" }, en).title, "Forget ivory?");
  assert.equal(proposalView({ ...props[0], values: [] }, en).title, en.proposalGeneric);
});

test("proposal status changes are reported once: applied for this chat / dismissed", () => {
  const proposed = normalizeProposals([{ id: "p1", op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }], status: "proposed" }]);
  const applied = normalizeProposals([{ id: "p1", op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }], status: "applied_session" }]);
  const dismissed = [{ ...proposed[0], status: "dismissed" }];
  assert.deepEqual(proposalChanges([], proposed), [], "a fresh proposal is a card, not a status");
  assert.equal(proposalChanges(proposed, applied)[0].status, "applied_session");
  assert.deepEqual(proposalChanges(applied, applied), []);
  assert.equal(proposalStatusText(applied[0], en), "Applied for this chat: ivory");
  assert.equal(proposalStatusText(dismissed[0], en), "Not applied: ivory");
  assert.equal(proposalStatusText(proposed[0], en), null);
  let s = chatReducer(INITIAL_CHAT, { type: "assistant", id: "a1", data: { reply: "Remember ivory?", proposals: proposed, pendingQuestion: { id: "q", kind: "preference", choices: [{ id: "apply_session", label: "Yes, for this chat" }, { id: "dismiss", label: "No" }] } } });
  s = chatReducer(s, { type: "assistant", id: "a2", data: { reply: "Done", proposals: applied } });
  assert.equal(s.messages[1].proposalEvents[0].status, "applied_session");
});

test("the profile-not-available note exists in en, te and hi", () => {
  for (const l of ["en", "te", "hi"]) assert.ok(UI[l].proposalNote.length > 20, l);
  assert.match(en.proposalNote, /only to this chat/);
});

test("version badge appears only when a look has more than one version, with an accessible label", () => {
  assert.equal(versionBadge({ title: "x" }, en), null);
  assert.equal(versionBadge({ version: 1, versions: 1 }, en), null);
  assert.deepEqual(versionBadge({ version: 2, versions: 3 }, en), { text: "v2", label: "Version 2 of 3" });
  assert.equal(versionBadge({ versions: 2 }, en).text, "v2");
});

test("comparison view: items added/removed, totals and INR price delta", () => {
  const cmp = normalizeComparison({ lookId: "L1", from: { version: 1, total: 4200, items: ["Silk Kurta", "Churidar"] }, to: { version: 2, total: 3500, items: ["Cotton Kurta", "Churidar"] }, added: ["Cotton Kurta"], removed: ["Silk Kurta"], priceDelta: -700 });
  const v = comparisonView(cmp, en);
  assert.equal(v.title, "What changed: version 1 to 2");
  assert.equal(v.from.total, "₹4,200");
  assert.equal(v.to.total, "₹3,500");
  assert.deepEqual(v.delta, { text: "−₹700", direction: "down" });
  assert.deepEqual([v.added, v.removed], [["Cotton Kurta"], ["Silk Kurta"]]);
  assert.equal(comparisonView({ ...cmp, priceDelta: 1250 }, en).delta.text, "+₹1,250");
  assert.equal(comparisonView({ ...cmp, priceDelta: 0 }, en).delta.direction, "same");
  assert.equal(comparisonView({ ...cmp, priceDelta: null }, en).delta, null);
  assert.equal(comparisonView(null, en), null);
  assert.equal(normalizeComparison({ lookId: "L", from: null, to: {} }), null);
  assert.equal(money(1234567), "₹12,34,567");
});

test("every new string exists in en, te and hi and templates keep their placeholders", () => {
  const keys = ["versionLabel", "comparisonTitleVersions", "cmpBefore", "cmpAfter", "cmpAdded", "cmpRemoved", "cmpPrice", "priceSame", "choicesLabel", "choiceAria", "rememberTitle", "avoidTitle", "forgetTitle", "proposalGeneric", "proposalNote", "proposalApplied", "proposalDismissed"];
  for (const l of ["en", "te", "hi"]) for (const k of keys) assert.ok(UI[l][k], `${l}.${k}`);
  for (const l of ["te", "hi"]) {
    assert.match(UI[l].rememberTitle, /\{words\}/);
    assert.match(UI[l].versionLabel, /\{v\}.*\{n\}|\{n\}.*\{v\}/);
    assert.match(UI[l].comparisonTitleVersions, /\{from\}.*\{to\}/);
    assert.match(UI[l].proposalNote, /[ఀ-౿ऀ-ॿ]/);
  }
  assert.equal(fill(UI.hi.choiceAria, { label: "X" }), "जवाब: X");
});

test("restore: a found conversation fills messages, outfits, actions, question, proposals, constraints and language", () => {
  const restored = parseRestored({
    found: true, conversationId: "conv_abcdef123456", language: "hi",
    messages: [{ role: "user", text: "wedding look" }, { role: "assistant", text: "Here are looks" }, { role: "system", text: "x" }, { role: "assistant", text: "Which garment?" }],
    outfits: [{ title: "L1", items: [] }], actions: [{ type: "try_on" }], pendingQuestion: question,
    proposals: [{ id: "p", op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }], status: "proposed" }], constraints: { occasion: "wedding" },
  });
  assert.equal(restored.language, "hi");
  assert.equal(restored.messages.length, 3, "unknown roles are dropped");
  const s = chatReducer(INITIAL_CHAT, { type: "restore", restored });
  assert.deepEqual(s.messages.map((m) => m.role), ["user", "assistant", "assistant"]);
  assert.equal(s.messages[1].data, undefined, "only the newest assistant message carries the looks and the question");
  const last = s.messages[2];
  assert.equal(last.data.outfits.length, 1);
  assert.equal(last.data.actions[0].type, "try_on");
  assert.equal(activeQuestion(s.messages).id, "q1");
  assert.deepEqual(s.constraints, { occasion: "wedding" });
  assert.equal(s.proposals[0].values[0].raw, "ivory");
});

test("restore accepts the { success, data } envelope; found:false, malformed and empty bodies fall back to fresh", () => {
  const body = { found: true, messages: [{ role: "user", text: "hi" }] };
  assert.ok(parseRestored({ success: true, data: body }));
  for (const bad of [{ found: false }, null, undefined, "x", [], { found: true }, { found: true, messages: [] }, { found: true, messages: [{ role: "user", text: "  " }] }, { success: true, data: { found: false } }]) {
    assert.equal(parseRestored(bad), null, JSON.stringify(bad));
  }
  assert.equal(parseRestored({ ...body, language: "fr" }).language, null);
});

test("clear returns to the initial state", () => {
  let s = chatReducer(INITIAL_CHAT, { type: "assistant", id: "a", data: { reply: "x", pendingQuestion: question } });
  s = chatReducer(s, { type: "clear" });
  assert.deepEqual(s, INITIAL_CHAT);
});

test("stale responses: an older in-flight response never overwrites a newer request", () => {
  const g = createRequestGuard();
  const t1 = g.begin();
  const t2 = g.begin(); // a newer request began (e.g. after Clear + resend, or a restore superseded)
  assert.equal(g.accepts(t1), false);
  assert.equal(g.isLatest(t1), false);
  assert.equal(g.accepts(t2), true);
});

test("stale responses: out-of-order arrival leaves the newer response's state in place", () => {
  const g = createRequestGuard();
  let s = INITIAL_CHAT;
  const apply = (ticket, id, data) => { if (g.accepts(ticket)) { g.adopt(data.conversationId); s = chatReducer(s, { type: "assistant", id, data }); } };
  const older = g.begin();
  const newer = g.begin();
  apply(newer, "a2", { reply: "newer", conversationId: "conv_newer_000001" });
  apply(older, "a1", { reply: "older", conversationId: "conv_older_000001" });
  assert.deepEqual(s.messages.map((m) => m.text), ["newer"]);
  assert.equal(g.conversationId, "conv_newer_000001");
});

test("a response for a conversation that is no longer current (after Clear) is ignored", () => {
  const g = createRequestGuard();
  g.adopt("conv_abcdef123456");
  const inFlight = g.begin();
  assert.equal(inFlight.conversationId, "conv_abcdef123456");
  g.reset(); // Clear
  assert.equal(g.accepts(inFlight), false);
  assert.equal(g.conversationId, undefined);
  const fresh = g.begin();
  assert.equal(g.accepts(fresh), true);
  assert.equal(g.accepts(inFlight), false);
});

test("a send after the first response still accepts its own response (id adopted between requests)", () => {
  const g = createRequestGuard();
  const t1 = g.begin();
  assert.equal(g.accepts(t1), true);
  g.adopt("conv_abcdef123456");
  const t2 = g.begin();
  assert.equal(t2.conversationId, "conv_abcdef123456");
  assert.equal(g.accepts(t2), true);
  assert.equal(g.isLatest(t1), false);
});

test("a restore that finishes after the shopper already sent a message is ignored", () => {
  const g = createRequestGuard();
  const restoreTicket = g.begin();
  g.begin(); // shopper typed something meanwhile
  assert.equal(g.accepts(restoreTicket), false);
});

test("restore does not replay status lines for proposals that were already applied or dismissed", () => {
  const restored = parseRestored({
    found: true, conversationId: "conv_abcdef123456",
    messages: [{ role: "user", text: "ivory please" }, { role: "assistant", text: "Applied ivory for this chat" }],
    proposals: [
      { id: "p1", op: "add", field: "color", values: [{ raw: "ivory", normalized: "ivory" }], status: "applied_session" },
      { id: "p2", op: "add", field: "color", values: [{ raw: "rust", normalized: "rust" }], status: "dismissed" },
    ],
  });
  const s = chatReducer(INITIAL_CHAT, { type: "restore", restored });
  assert.ok(s.messages.every((m) => !m.proposalEvents?.length), "no proposalEvents on restore");
  assert.equal(s.proposals.length, 2, "current proposal state is still kept");
  assert.equal(s.messages[1].data.proposals[0].status, "applied_session");
  // The same status arriving again in the next response is not an event either; a real change still is.
  const same = chatReducer(s, { type: "assistant", id: "a", data: { reply: "ok", proposals: restored.proposals } });
  assert.deepEqual(same.messages.at(-1).proposalEvents, []);
  const changed = chatReducer(s, { type: "assistant", id: "b", data: { reply: "ok", proposals: [{ ...restored.proposals[1], status: "applied_session" }] } });
  assert.equal(changed.messages.at(-1).proposalEvents.length, 1);
});

function fakeTimers() {
  const timers = [];
  return {
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    fire: () => timers.forEach((t) => { const fn = t.fn; t.fn = null; fn?.(); }),
    timers,
  };
}

test("restore gate: the composer stays locked until the restore settles", () => {
  const t = fakeTimers();
  const log = [];
  const gate = createRestoreGate({ onChange: (v) => log.push(v), setTimer: t.setTimer, clearTimer: t.clearTimer });
  assert.equal(gate.pending, false);
  gate.start();
  assert.equal(gate.pending, true);
  assert.equal(t.timers[0].ms, 4000, "4 s fallback");
  gate.settle();
  assert.equal(gate.pending, false);
  t.fire();
  assert.deepEqual(log, [true, false], "the cancelled timer does nothing");
});

test("restore gate: after the timeout the lock opens once and the caller is told to abandon the restore", () => {
  const t = fakeTimers();
  let abandoned = 0;
  const log = [];
  const gate = createRestoreGate({ onChange: (v) => log.push(v), onTimeout: () => { abandoned += 1; }, setTimer: t.setTimer, clearTimer: t.clearTimer });
  gate.start();
  t.fire();
  assert.equal(gate.pending, false);
  assert.equal(abandoned, 1);
  gate.settle();
  t.fire();
  assert.equal(abandoned, 1);
  assert.deepEqual(log, [true, false]);
});

test("a send that follows an abandoned restore is not blocked by it, and the restore ticket is invalid (no late overwrite)", () => {
  const t = fakeTimers();
  const g = createRequestGuard();
  const restoreTicket = g.begin();
  const gate = createRestoreGate({ onTimeout: () => g.begin(), setTimer: t.setTimer, clearTimer: t.clearTimer });
  gate.start();
  t.fire();
  assert.equal(g.accepts(restoreTicket), false);
  assert.equal(gate.pending, false);
});
