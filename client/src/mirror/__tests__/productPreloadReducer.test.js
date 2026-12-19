import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, mirrorReducer, STEP_GARMENT, STEP_PERSON } from "../mirrorReducer.js";

const run = (state, ...actions) => actions.reduce(mirrorReducer, state);
const photo = (id) => ({ id, source: "file", blob: { size: 1 }, width: 1200, height: 1600 });
const ref = (id = "prod-1") => ({ id, source: "product", blob: { size: 5 }, width: 800, height: 1000, auto: false });
const meta = { productId: "a".repeat(24), variantId: null, imageIndex: 0, label: "Linen Shirt", shop: "Acme", category: "shirt" };
const preload = (s, over = {}) => mirrorReducer(s, { type: "GARMENT_PRELOAD", sessionId: s.sessionId, token: "t", ref: ref(), meta, ...over });
const addFile = (state, token, id) =>
  mirrorReducer(
    mirrorReducer(state, { type: "PROCESS_BEGIN", sessionId: state.sessionId, token, origin: "file" }),
    { type: "PROCESS_DONE", sessionId: state.sessionId, token, ref: photo(id) },
  );

test("preload at the start screen sets the garment without changing the phase or advancing anything", () => {
  const s = preload(createInitialState());
  assert.equal(s.phase, "start");
  assert.equal(s.garment.source, "product");
  assert.equal(s.garment.kind, "garment");
  assert.equal(s.garment.version, 1);
  assert.equal(s.versions.garment, 1);
  assert.equal(s.garmentSource.kind, "product");
  assert.equal(s.garmentSource.shop, "Acme");
  assert.equal(s.generation, null, "never generates");
  assert.equal(s.consent, false, "no consent is implied");
});

test("preload during the person step keeps the person flow; confirming the person then lands on pair", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" });
  s = preload(s);
  assert.equal(s.phase, "capture");
  assert.equal(s.step, STEP_PERSON);
  assert.equal(s.source, "camera", "the camera the shopper started keeps running");
  s = run(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "c1", origin: "camera" }, { type: "PROCESS_DONE", sessionId: 1, token: "c1", ref: photo("me") });
  assert.equal(s.phase, "review");
  s = preload(s); // arriving again while a person draft is reviewed is ignored: garment exists
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.phase, "pair");
  assert.equal(s.garment.source, "product");
});

test("preload is ignored once there is a garment, an opt-out, a photo in preparation, One Shot, or the wrong session", () => {
  const base = createInitialState();
  const withGarment = preload(base);
  assert.equal(preload(withGarment, { ref: ref("second") }), withGarment);

  const optedOut = mirrorReducer(withGarment, { type: "GARMENT_PRODUCT_DROP" });
  assert.equal(optedOut.garment, null);
  assert.equal(optedOut.garmentOptOut, true);
  assert.equal(preload(optedOut), optedOut, "never preloaded again this session");

  const pending = mirrorReducer(base, { type: "PROCESS_BEGIN", sessionId: 1, token: "p", origin: "file" });
  assert.equal(preload(pending), pending);

  const oneShot = mirrorReducer(base, { type: "ONE_SHOT_SET", value: true });
  assert.equal(preload(oneShot), oneShot);

  assert.equal(preload(base, { sessionId: 99 }), base, "stale session");
  assert.equal(preload(base, { ref: null }), base);
  assert.equal(preload(base, { token: "" }), base);
});

test("a late preload during the shirt step is offered, not forced; accepting goes to pair", () => {
  let s = addFile(createInitialState(), "t1", "me");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.step, STEP_GARMENT);
  assert.equal(s.phase, "capture");
  const offered = preload(s);
  assert.equal(offered.phase, "capture", "the screen is not yanked");
  assert.equal(offered.garment, null);
  assert.equal(offered.productOffer.meta.shop, "Acme");

  const accepted = mirrorReducer(offered, { type: "GARMENT_OFFER_ACCEPT", sessionId: 1 });
  assert.equal(accepted.phase, "pair");
  assert.equal(accepted.garment.source, "product");
  assert.equal(accepted.garmentSource.productId, meta.productId);
  assert.equal(accepted.productOffer, null);

  const dismissed = mirrorReducer(offered, { type: "GARMENT_OFFER_DISMISS" });
  assert.equal(dismissed.productOffer, null);
  assert.equal(dismissed.garmentOptOut, true);
  assert.equal(preload(dismissed), dismissed);
});

test("accepting an offer is refused while a photo is being prepared", () => {
  let s = addFile(createInitialState(), "t1", "me");
  s = mirrorReducer(preload(mirrorReducer(s, { type: "CONFIRM" })), { type: "PROCESS_BEGIN", sessionId: 1, token: "g", origin: "file" });
  const same = mirrorReducer(s, { type: "GARMENT_OFFER_ACCEPT", sessionId: 1 });
  assert.equal(same, s);
});

test("replacing or retaking the shirt opts out and the shopper's own photo clears the product source", () => {
  let s = addFile(preload(createInitialState()), "t1", "me");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.phase, "pair");
  assert.equal(s.garmentSource.shop, "Acme");

  const replacing = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  assert.equal(replacing.garmentOptOut, true);
  assert.equal(replacing.garment.source, "product", "the product photo stays until a new one is confirmed");
  const cancelled = mirrorReducer(replacing, { type: "CANCEL_REPLACE" });
  assert.equal(cancelled.garmentSource.shop, "Acme");
  assert.equal(cancelled.phase, "pair");

  let own = addFile(replacing, "t2", "own-shirt");
  own = mirrorReducer(own, { type: "CONFIRM" });
  assert.equal(own.garment.id, "own-shirt");
  assert.equal(own.garmentSource, null);
  assert.equal(own.garmentOptOut, true);

  // Retaking a shirt draft (not a person draft) also opts out.
  let t = addFile(createInitialState(), "a", "me");
  t = mirrorReducer(t, { type: "CONFIRM" });
  t = mirrorReducer(addFile(t, "b", "draft-shirt"), { type: "RETAKE" });
  assert.equal(t.garmentOptOut, true);
  let u = preload(createInitialState());
  u = mirrorReducer(addFile(u, "c", "me"), { type: "RETAKE" });
  assert.equal(u.garmentOptOut, false, "retaking the PERSON keeps the product photo");
});

test("One Shot is unavailable while the shirt is a product photo", () => {
  const s = preload(createInitialState());
  assert.equal(mirrorReducer(s, { type: "ONE_SHOT_SET", value: true }), s);
  const dropped = mirrorReducer(s, { type: "GARMENT_PRODUCT_DROP" });
  assert.equal(mirrorReducer(dropped, { type: "ONE_SHOT_SET", value: true }).oneShotMode, true);
});

test("dropping the product photo works only before the pair screen", () => {
  const pair = mirrorReducer(addFile(preload(createInitialState()), "t", "me"), { type: "CONFIRM" });
  assert.equal(mirrorReducer(pair, { type: "GARMENT_PRODUCT_DROP" }), pair, "pair uses Replace instead");
});

test("End and Expire wipe the product photo, its source, the offer and the opt-out", () => {
  const s = preload(createInitialState());
  for (const type of ["END", "EXPIRE"]) {
    const gone = mirrorReducer(s, { type });
    assert.equal(gone.garment, null);
    assert.equal(gone.garmentSource, null);
    assert.equal(gone.productOffer, null);
    assert.equal(gone.garmentOptOut, false);
    assert.equal(gone.sessionId, s.sessionId + 1);
  }
  // a preload that was still loading for the old session cannot land in the new one
  const next = mirrorReducer(s, { type: "END" });
  assert.equal(preload(next, { sessionId: s.sessionId }), next);
});

test("consent is reset whenever the person or garment version changes (D5)", () => {
  let s = addFile(createInitialState(), "t1", "me");
  s = mirrorReducer(addFile(mirrorReducer(s, { type: "CONFIRM" }), "t2", "shirt"), { type: "CONFIRM" });
  s = mirrorReducer(s, { type: "CONSENT_SET", value: true });
  assert.equal(s.consent, true);

  const newPerson = mirrorReducer(addFile(mirrorReducer(s, { type: "REPLACE", kind: STEP_PERSON }), "t3", "other-person"), { type: "CONFIRM" });
  assert.equal(newPerson.consent, false, "a new person never inherits the previous shopper's consent");

  const newShirt = mirrorReducer(addFile(mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT }), "t4", "other-shirt"), { type: "CONFIRM" });
  assert.equal(newShirt.consent, false);

  const cancelled = mirrorReducer(mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT }), { type: "CANCEL_REPLACE" });
  assert.equal(cancelled.consent, true, "nothing changed, so the same consent stands");

  const pre = preload(createInitialState());
  assert.equal(pre.consent, false);
});
