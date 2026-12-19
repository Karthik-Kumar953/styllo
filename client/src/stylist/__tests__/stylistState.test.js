import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONFIRM_IDLE, aiUnavailable, buildMirrorNavigation, confirmStep, conversationNotice, garmentsOf, isRateLimited, isTimeout, makeClientId,
  makeClientMessageId, pendingTryOn, planWardrobeContext, trimWardrobe, wantsWardrobe,
} from "../stylistState.js";

const action = {
  type: "try_on", outfitIndex: 1, lookId: "L2", productId: "p-shirt", variantId: "v-shirt", label: "Ivory Nehru Collar Shirt", demo: false, requiresConfirmation: true, returnTo: "/stylist",
  garments: [
    { productId: "p-pants", variantId: "v-pants", label: "Cream Churidar Pyjama", slot: "bottom" },
    { productId: "p-shirt", variantId: "v-shirt", label: "Ivory Nehru Collar Shirt", slot: "top" },
  ],
};

test("D12: both rate-limit spellings are recognised", () => {
  assert.equal(isRateLimited("rate_limited"), true);
  assert.equal(isRateLimited("RATE_LIMITED"), true);
  assert.equal(isRateLimited("stylist_error"), false);
  assert.equal(isTimeout("stylist_timeout"), true);
});

test("try-on needs an explicit confirm: request alone never navigates", () => {
  let r = confirmStep(CONFIRM_IDLE, { type: "request", action });
  assert.equal(r.state.phase, "pending");
  assert.equal(r.navigate, undefined, "advice only");
  assert.equal(r.state.garmentIndex, 0);
});

test("confirm navigates to /mirror with the chosen product, variant, source, returnTo and outfit index", () => {
  let { state } = confirmStep(CONFIRM_IDLE, { type: "request", action });
  const r = confirmStep(state, { type: "confirm" });
  assert.deepEqual(r.navigate, {
    to: "/mirror",
    state: { productId: "p-shirt", variantId: "v-shirt", source: "stylist", returnTo: "/stylist", outfitIndex: 1, demo: false },
  });
  assert.equal(r.state.phase, "done");
});

test("double confirm navigates once", () => {
  let { state } = confirmStep(CONFIRM_IDLE, { type: "request", action });
  const first = confirmStep(state, { type: "confirm" });
  const second = confirmStep(first.state, { type: "confirm" });
  assert.ok(first.navigate);
  assert.equal(second.navigate, undefined);
});

test("cancel does nothing and a later confirm has nothing to confirm", () => {
  let { state } = confirmStep(CONFIRM_IDLE, { type: "request", action });
  const cancelled = confirmStep(state, { type: "cancel" });
  assert.equal(cancelled.state.phase, "idle");
  assert.equal(cancelled.navigate, undefined);
  assert.equal(confirmStep(cancelled.state, { type: "confirm" }).navigate, undefined);
});

test("choosing another piece before confirming changes what Mirror opens", () => {
  assert.deepEqual(garmentsOf(action).map((g) => g.productId), ["p-shirt", "p-pants"], "primary garment is listed first");
  let { state } = confirmStep(CONFIRM_IDLE, { type: "request", action });
  state = confirmStep(state, { type: "select", index: 1 }).state;
  const nav = confirmStep(state, { type: "confirm" }).navigate;
  assert.equal(nav.state.productId, "p-pants");
  assert.equal(nav.state.variantId, "v-pants");
  assert.equal(confirmStep(CONFIRM_IDLE, { type: "select", index: 1 }).state.phase, "idle", "nothing to select when idle");
  assert.equal(confirmStep(state, { type: "select", index: 9 }).state.garmentIndex, 1, "out-of-range selection is ignored");
});

test("only try_on actions with a product can be requested", () => {
  assert.equal(confirmStep(CONFIRM_IDLE, { type: "request", action: { type: "reserve", productId: "p" } }).state.phase, "idle");
  assert.equal(confirmStep(CONFIRM_IDLE, { type: "request", action: { type: "try_on" } }).state.phase, "idle");
  const single = buildMirrorNavigation({ type: "try_on", productId: "p", label: "x", outfitIndex: 0 });
  assert.equal(single.state.returnTo, "/stylist");
});

test("a chat reply with a try-on action opens the confirm step, other replies do not", () => {
  assert.equal(pendingTryOn({ intent: "try_on", actions: [action] }), action);
  assert.equal(pendingTryOn({ intent: "recommend", actions: [action] }), null, "buttons on cards are not auto-opened");
  assert.equal(pendingTryOn({ intent: "try_on", actions: [{ type: "try_on", productId: "p" }] }), null, "needs requiresConfirmation");
  assert.equal(pendingTryOn(null), null);
});

test("wardrobe: nothing is sent unless asked; signed-out is reported, not silently empty", () => {
  assert.equal(wantsWardrobe("Use only my wardrobe."), true);
  assert.equal(wantsWardrobe("मेरी अलमारी से आउटफिट"), true);
  assert.equal(wantsWardrobe("నా వార్డ్‌రోబ్ నుంచి"), true);
  assert.equal(wantsWardrobe("wedding under 5000"), false);
  assert.deepEqual(planWardrobeContext({ text: "wedding under 5000", toggle: false, signedIn: true, loaded: true, wardrobe: [{ id: "1", name: "x" }] }), { need: "none", context: undefined });
  assert.deepEqual(planWardrobeContext({ text: "use my wardrobe", toggle: false, signedIn: false }), { need: "signin", context: { wardrobeStatus: "signed_out" } });
  assert.deepEqual(planWardrobeContext({ text: "use my wardrobe", toggle: false, signedIn: true, loaded: false }), { need: "fetch", context: undefined });
  assert.deepEqual(planWardrobeContext({ text: "use my wardrobe", toggle: false, signedIn: true, loaded: false, error: true }), { need: "none", context: { wardrobeStatus: "error" } });
  const toggled = planWardrobeContext({ text: "office outfit", toggle: true, signedIn: true, loaded: true, wardrobe: [{ id: "w1", name: "Blue shirt", category: "shirt", colors: ["blue"], image: "data:LARGE", hex: "#00f" }] });
  assert.equal(toggled.context.wardrobeStatus, "loaded");
  assert.deepEqual(toggled.context.wardrobe, [{ id: "w1", name: "Blue shirt", category: "shirt", color: "blue" }], "only the fields the stylist uses; no images");
});

test("wardrobe trimming caps the list and tolerates junk", () => {
  assert.equal(trimWardrobe(Array.from({ length: 100 }, (_, i) => ({ id: i, name: "n" }))).length, 60);
  assert.deepEqual(trimWardrobe(null), []);
});

test("AI note appears only when smart phrasing is truly unavailable, never when the AI wrote the reply", () => {
  assert.equal(aiUnavailable({ replySource: "template", ai: { available: false, used: false, reason: "disabled" } }), true);
  assert.equal(aiUnavailable({ replySource: "template", ai: { available: false, used: false, reason: "timeout" } }), true);
  assert.equal(aiUnavailable({ replySource: "template", ai: { available: true, used: false, reason: "not_needed" } }), false);
  assert.equal(aiUnavailable({ replySource: "ai_phrased", ai: { available: true, used: true, reason: "ok" } }), false);
  assert.equal(aiUnavailable(undefined), false);
  assert.equal(conversationNotice({ conversation: { resumed: false, reason: "owner_mismatch" } }), true);
  assert.equal(conversationNotice({ conversation: { resumed: true } }), false);
});

test("ids: message and client ids are well-formed and differ", () => {
  const a = makeClientMessageId();
  const b = makeClientMessageId();
  assert.match(a, /^[A-Za-z0-9_-]{6,64}$/);
  assert.notEqual(a, b);
  assert.match(makeClientId(), /^[A-Za-z0-9_-]{8,64}$/);
});

test("client id comes from crypto.getRandomValues, keeps the server's charset/length and never calls Math.random when crypto exists", () => {
  let calls = 0;
  const id = makeClientId((bytes) => { calls += 1; bytes.fill(255); }, () => { throw new Error("Math.random must not be used"); });
  assert.equal(calls, 1);
  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(id, "c-" + "-".repeat(32), "byte & 63 maps onto the 64-char alphabet");
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const v = makeClientId();
    assert.match(v, /^[A-Za-z0-9_-]{8,64}$/);
    seen.add(v);
  }
  assert.equal(seen.size, 200);
});

test("client id falls back to Math.random only when no crypto is available", () => {
  const id = makeClientId(null, () => 0.5);
  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.equal(id, "c-" + "A".repeat(32), "128 & 63 = 0");
});
