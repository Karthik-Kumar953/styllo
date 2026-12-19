import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createInitialState,
  mirrorReducer,
  isCameraWanted,
  getStepStatus,
  STEP_PERSON,
  STEP_GARMENT,
} from "../mirrorReducer.js";

const run = (state, ...actions) => actions.reduce(mirrorReducer, state);
const photo = (id) => ({ id, source: "file", blob: { size: 1 }, width: 1200, height: 1600 });

/** Begin and finish a file-based photo for the current step. */
function addFile(state, token, id) {
  const begun = mirrorReducer(state, {
    type: "PROCESS_BEGIN",
    sessionId: state.sessionId,
    token,
    origin: "file",
  });
  return mirrorReducer(begun, {
    type: "PROCESS_DONE",
    sessionId: state.sessionId,
    token,
    ref: photo(id),
  });
}

function pairState() {
  let s = createInitialState();
  s = addFile(s, "t1", "person-1");
  s = mirrorReducer(s, { type: "CONFIRM" });
  s = addFile(s, "t2", "shirt-1");
  s = mirrorReducer(s, { type: "CONFIRM" });
  return s;
}

test("starts empty and never asks for the camera on entry", () => {
  const s = createInitialState();
  assert.equal(s.phase, "start");
  assert.equal(s.source, null);
  assert.equal(isCameraWanted(s), false);
  assert.equal(getStepStatus(s).current, null);
});

test("camera path: person → review → confirm → garment → review → pair", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" });
  assert.equal(s.phase, "capture");
  assert.equal(s.step, STEP_PERSON);
  assert.equal(isCameraWanted(s), true);

  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "c1", origin: "camera" });
  assert.equal(isCameraWanted(s), false, "camera stops while the frame is prepared");
  s = mirrorReducer(s, { type: "PROCESS_DONE", sessionId: 1, token: "c1", ref: photo("p") });
  assert.equal(s.phase, "review");
  assert.equal(s.draft.kind, STEP_PERSON);
  assert.equal(s.draft.version, 1);

  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.phase, "capture");
  assert.equal(s.step, STEP_GARMENT);
  assert.equal(s.person.id, "p");
  assert.equal(s.source, "camera", "keeps the chosen source for the next step");

  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "c2", origin: "camera" });
  s = mirrorReducer(s, { type: "PROCESS_DONE", sessionId: 1, token: "c2", ref: photo("g") });
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.phase, "pair");
  assert.equal(s.garment.id, "g");
  assert.equal(getStepStatus(s).current, "review");
});

test("file choice can start capture directly from the start screen", () => {
  const s = addFile(createInitialState(), "f1", "person-file");
  assert.equal(s.phase, "review");
  assert.equal(s.draft.kind, STEP_PERSON);
  assert.equal(s.source, null);
});

test("mixed sources: camera person, file garment", () => {
  let s = run(
    createInitialState(),
    { type: "START_CAMERA" },
    { type: "PROCESS_BEGIN", sessionId: 1, token: "c1", origin: "camera" },
    { type: "PROCESS_DONE", sessionId: 1, token: "c1", ref: photo("p") },
    { type: "CONFIRM" },
  );
  s = addFile(s, "f2", "g-file");
  assert.equal(s.source, null, "choosing a file switches the step off the camera");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.phase, "pair");
});

test("only person-first order is supported: garment-first actions are ignored", () => {
  const s = createInitialState();
  assert.equal(mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT }), s);
  assert.equal(mirrorReducer(s, { type: "CONFIRM" }), s);
  assert.equal(
    mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "x", origin: "camera" }),
    s,
    "the camera can't capture before START_CAMERA",
  );
});

test("invalid transitions return the same state object", () => {
  const start = createInitialState();
  const pair = pairState();
  const cases = [
    [start, { type: "RETAKE" }],
    [start, { type: "CANCEL_REPLACE" }],
    [start, { type: "COUNTDOWN_START", token: "k" }],
    [start, { type: "PAUSE" }],
    [pair, { type: "START_CAMERA" }],
    [pair, { type: "CONFIRM" }],
    [pair, { type: "PROCESS_BEGIN", sessionId: pair.sessionId, token: "z", origin: "file" }],
    [pair, { type: "REPLACE", kind: "shoes" }],
    [pair, { type: "UNKNOWN_ACTION" }],
  ];
  for (const [state, action] of cases) {
    assert.equal(mirrorReducer(state, action), state, `${action.type} should be ignored`);
  }
});

test("retake releases only the draft", () => {
  let s = pairState();
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  s = addFile(s, "r1", "shirt-2");
  s = mirrorReducer(s, { type: "RETAKE" });
  assert.equal(s.phase, "capture");
  assert.equal(s.draft, null);
  assert.equal(s.person.id, "person-1");
  assert.equal(s.garment.id, "shirt-1");
});

test("stale completions are ignored (old token, old session, after reset)", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "old", origin: "camera" });
  s = mirrorReducer(s, { type: "PROCESS_FAILED", sessionId: 1, token: "old", error: { code: "x", message: "m" } });
  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "new", origin: "camera" });

  // A late result from the first attempt can't replace the newer one.
  assert.equal(
    mirrorReducer(s, { type: "PROCESS_DONE", sessionId: 1, token: "old", ref: photo("old") }),
    s,
  );

  // After End, nothing from the previous session can reopen it.
  const ended = mirrorReducer(s, { type: "END" });
  assert.equal(ended.sessionId, 2);
  assert.equal(
    mirrorReducer(ended, { type: "PROCESS_DONE", sessionId: 1, token: "new", ref: photo("late") }),
    ended,
  );
  assert.equal(
    mirrorReducer(ended, { type: "PROCESS_BEGIN", sessionId: 1, token: "n2", origin: "file" }),
    ended,
  );
});

test("a second photo can't start while one is being prepared", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "a", origin: "camera" });
  assert.equal(
    mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "b", origin: "file" }),
    s,
  );
});

test("countdown: start, no double start, cancel, and capture clears it", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "COUNTDOWN_START", token: "k1" });
  assert.deepEqual(s.countdown, { token: "k1" });
  assert.equal(mirrorReducer(s, { type: "COUNTDOWN_START", token: "k2" }), s, "no double countdown");

  assert.equal(mirrorReducer(s, { type: "COUNTDOWN_CANCEL", token: "other" }), s);
  const cancelled = mirrorReducer(s, { type: "COUNTDOWN_CANCEL", token: "k1" });
  assert.equal(cancelled.countdown, null);
  assert.equal(cancelled.phase, "capture");
  assert.equal(cancelled.draft, null, "a cancelled countdown produces no photo");

  const captured = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "c", origin: "camera" });
  assert.equal(captured.countdown, null);
});

test("hiding the tab pauses the camera, cancels the timer and needs Resume", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" }, { type: "COUNTDOWN_START", token: "k" });
  s = mirrorReducer(s, { type: "PAUSE" });
  assert.equal(s.paused, true);
  assert.equal(s.countdown, null);
  assert.equal(isCameraWanted(s), false);
  assert.equal(
    mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "c", origin: "camera" }),
    s,
    "no capture while paused",
  );
  s = mirrorReducer(s, { type: "START_CAMERA" });
  assert.equal(s.paused, false);
  assert.equal(isCameraWanted(s), true);
});

test("repeated shirt replacement keeps the person and the latest confirmed shirt", () => {
  let s = pairState();
  const personBefore = s.person;

  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  s = addFile(s, "r1", "shirt-2");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.garment.id, "shirt-2");
  assert.equal(s.garment.version, 2);

  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  s = addFile(s, "r2", "shirt-3");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.garment.id, "shirt-3");
  assert.equal(s.garment.version, 3);

  // Third replacement, cancelled from review: shirt-3 stays.
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  s = addFile(s, "r3", "shirt-4");
  assert.equal(s.garment.id, "shirt-3", "draft doesn't swap until confirmed");
  s = mirrorReducer(s, { type: "CANCEL_REPLACE" });
  assert.equal(s.phase, "pair");
  assert.equal(s.garment.id, "shirt-3");
  assert.equal(s.draft, null);
  assert.equal(s.person, personBefore, "person is untouched");
  assert.equal(s.groupId, 1, "shirt changes keep the comparison group");
});

test("cancelling a replacement from capture returns to the original pair", () => {
  let s = pairState();
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_PERSON });
  s = mirrorReducer(s, { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "COUNTDOWN_START", token: "k" });
  s = mirrorReducer(s, { type: "CANCEL_REPLACE" });
  assert.equal(s.phase, "pair");
  assert.equal(s.source, null);
  assert.equal(s.countdown, null);
  assert.equal(s.person.id, "person-1");
});

test("replacing the person starts a fresh comparison group", () => {
  let s = pairState();
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_PERSON });
  s = addFile(s, "rp", "person-2");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.phase, "pair", "garment is kept, so we go straight back to review");
  assert.equal(s.person.id, "person-2");
  assert.equal(s.garment.id, "shirt-1");
  assert.equal(s.groupId, 2);
});

test("a rejected file keeps unrelated references intact", () => {
  let s = pairState();
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: s.sessionId, token: "bad", origin: "file" });
  s = mirrorReducer(s, {
    type: "PROCESS_FAILED",
    sessionId: s.sessionId,
    token: "bad",
    error: { code: "corrupt", message: "damaged" },
  });
  assert.equal(s.error.code, "corrupt");
  assert.equal(s.person.id, "person-1");
  assert.equal(s.garment.id, "shirt-1");
  assert.equal(s.phase, "capture");
});

test("End and Expire always reset to an empty state with a new session", () => {
  const s = pairState();
  const ended = mirrorReducer(s, { type: "END" });
  assert.deepEqual(ended, createInitialState(s.sessionId + 1, "ended"));
  const silent = mirrorReducer(s, { type: "END", notice: null });
  assert.equal(silent.notice, null, "page hide / back-forward restore resets silently");
  assert.equal(silent.person, null);
  const expired = mirrorReducer(s, { type: "EXPIRE" });
  assert.equal(expired.notice, "expired");
  assert.equal(expired.person, null);
  assert.equal(expired.garment, null);
  assert.equal(expired.draft, null);
  assert.equal(expired.phase, "start");
});

/* ── M1b: generation ─────────────────────────────────────────── */

const look = (id) => ({ id, blob: { size: 2 }, width: 816, height: 1024, sample: false });
function begin(s, token, attempt = 1) {
  return mirrorReducer(s, { type: "GENERATE_BEGIN", sessionId: s.sessionId, token, key: `key-${token}`, attempt });
}
function done(s, token, id) {
  return mirrorReducer(s, { type: "GENERATE_DONE", sessionId: s.sessionId, token, look: look(id) });
}

test("generation: begin binds the exact reference versions, done shows the result", () => {
  let s = begin(pairState(), "g1");
  assert.equal(s.generation.status, "sending");
  assert.deepEqual(s.generation.personRef, { id: "person-1", version: 1 });
  assert.deepEqual(s.generation.garmentRef, { id: "shirt-1", version: 1 });
  assert.equal(begin(s, "g2"), s, "no second render while one is sending");
  s = done(s, "g1", "look-1");
  assert.equal(s.phase, "result");
  assert.equal(s.lookId, "look-1");
  assert.equal(s.looks[0].garmentRef.id, "shirt-1");
  assert.ok(s.looks[0].garmentBlob, "look keeps its source shirt");
  assert.equal(s.generation, null);
  assert.equal(getStepStatus(s).current, "review");
});

test("generation: a late result after replacing the shirt is never shown as the new shirt", () => {
  let s = begin(pairState(), "g1");
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  assert.equal(s.generation, null, "replacing abandons the render");
  s = addFile(s, "r1", "shirt-2");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(done(s, "g1", "stale"), s, "stale token ignored");
  assert.equal(s.looks.length, 0);
});

test("generation: results from an ended session or a cancelled render are ignored", () => {
  let s = begin(pairState(), "g1");
  const cancelled = mirrorReducer(s, { type: "GENERATE_CANCEL" });
  assert.equal(cancelled.generation, null);
  assert.equal(done(cancelled, "g1", "late"), cancelled);
  const ended = mirrorReducer(s, { type: "END" });
  assert.equal(
    mirrorReducer(ended, { type: "GENERATE_DONE", sessionId: s.sessionId, token: "g1", look: look("late") }),
    ended,
  );
});

test("generation: failure keeps both photos and allows a retry", () => {
  let s = begin(pairState(), "g1");
  s = mirrorReducer(s, { type: "GENERATE_FAILED", sessionId: s.sessionId, token: "g1", error: { code: "provider_quota", message: "later" } });
  assert.equal(s.generation.status, "failed");
  assert.equal(s.phase, "pair");
  assert.equal(s.person.id, "person-1");
  s = begin(s, "g2", 2);
  assert.equal(s.generation.status, "sending");
  assert.equal(s.generation.attempt, 2);
});

test("generation: try another shirt keeps the person and earlier looks; a new person clears them", () => {
  let s = done(begin(pairState(), "g1"), "g1", "look-1");
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  s = addFile(s, "r1", "shirt-2");
  s = mirrorReducer(s, { type: "CONFIRM" });
  s = done(begin(s, "g2"), "g2", "look-2");
  assert.deepEqual(s.looks.map((l) => l.garmentRef.id), ["shirt-1", "shirt-2"]);
  assert.equal(mirrorReducer(s, { type: "VIEW", phase: "compare" }).phase, "compare");

  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_PERSON });
  s = addFile(s, "rp", "person-2");
  s = mirrorReducer(s, { type: "CONFIRM" });
  assert.equal(s.looks.length, 0, "a different shopper never sees the previous looks");
  assert.equal(s.groupId, 2);
});

test("generation: at most four looks; discarding frees a slot", () => {
  let s = pairState();
  for (let i = 1; i <= 4; i++) {
    s = done(begin(s, `g${i}`), `g${i}`, `look-${i}`);
    s = mirrorReducer(s, { type: "VIEW", phase: "pair" });
  }
  assert.equal(s.looks.length, 4);
  assert.equal(begin(s, "g5"), s, "fifth look needs a removal first");
  s = mirrorReducer(s, { type: "DISCARD_LOOK", id: "look-2" });
  assert.equal(s.looks.length, 3);
  assert.equal(begin(s, "g5").generation.status, "sending");
});

test("discarding the shown look leaves the result screen", () => {
  let s = done(begin(pairState(), "g1"), "g1", "look-1");
  s = mirrorReducer(s, { type: "DISCARD_LOOK", id: "look-1" });
  assert.equal(s.phase, "pair");
  assert.equal(s.lookId, null);
  assert.equal(mirrorReducer(s, { type: "VIEW", phase: "result", lookId: "look-1" }), s);
});

/* ── M1c: hands-free mode ─────────────────────────────────────── */

test("auto: Manual is the default in every new session and End resets it", () => {
  let s = createInitialState();
  assert.equal(s.autoMode, false);
  s = mirrorReducer(s, { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "AUTO_SET", value: true });
  assert.equal(s.autoMode, true);
  assert.equal(mirrorReducer(s, { type: "END" }).autoMode, false);
  assert.equal(mirrorReducer(s, { type: "EXPIRE" }).autoMode, false);
});

test("auto: turning Auto on during a capture step starts the camera; off leaves photos alone", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" }, { type: "STOP_CAMERA" });
  assert.equal(s.source, null);
  s = mirrorReducer(s, { type: "AUTO_SET", value: true });
  assert.equal(s.source, "camera");
  const off = mirrorReducer(s, { type: "AUTO_SET", value: false });
  assert.equal(off.autoMode, false);
  assert.equal(off.source, "camera", "manual capture stays available on the same stream");
});

test("auto: only opted-in camera captures are marked for auto-confirm, never files", () => {
  let s = run(createInitialState(), { type: "START_CAMERA" }, { type: "AUTO_SET", value: true });
  s = mirrorReducer(s, { type: "PROCESS_BEGIN", sessionId: 1, token: "a1", origin: "camera" });
  s = mirrorReducer(s, { type: "PROCESS_DONE", sessionId: 1, token: "a1", ref: { ...photo("p"), source: "camera", auto: true } });
  assert.equal(s.draft.auto, true);

  // Undo (retake) discards the draft: nothing is confirmed.
  const undone = mirrorReducer(s, { type: "RETAKE" });
  assert.equal(undone.person, null);
  assert.equal(undone.source, "camera");

  // A file chosen in Auto mode is never auto-confirmed.
  let f = run(createInitialState(), { type: "START_CAMERA" }, { type: "AUTO_SET", value: true });
  f = mirrorReducer(f, { type: "PROCESS_BEGIN", sessionId: 1, token: "f1", origin: "file" });
  f = mirrorReducer(f, { type: "PROCESS_DONE", sessionId: 1, token: "f1", ref: { ...photo("p"), auto: true } });
  assert.equal(f.draft.auto, false);

  // Manual mode: same capture is never auto.
  let m = run(createInitialState(), { type: "START_CAMERA" });
  m = mirrorReducer(m, { type: "PROCESS_BEGIN", sessionId: 1, token: "m1", origin: "camera" });
  m = mirrorReducer(m, { type: "PROCESS_DONE", sessionId: 1, token: "m1", ref: { ...photo("p"), auto: true } });
  assert.equal(m.draft.auto, false);
});

test("auto: replacing the shirt reopens the camera and keeps person, looks and group", () => {
  let s = pairState();
  s = mirrorReducer(s, { type: "AUTO_SET", value: true });
  s = mirrorReducer(s, { type: "GENERATE_BEGIN", sessionId: s.sessionId, token: "g1", key: "key-g1" });
  s = mirrorReducer(s, { type: "GENERATE_DONE", sessionId: s.sessionId, token: "g1", look: { id: "look-1", blob: {}, width: 1, height: 1 } });
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_GARMENT });
  assert.equal(s.source, "camera");
  assert.equal(s.step, STEP_GARMENT);
  assert.equal(s.person.id, "person-1");
  assert.equal(s.looks.length, 1);
  assert.equal(s.groupId, 1);
  const cancelled = mirrorReducer(s, { type: "CANCEL_REPLACE" });
  assert.equal(cancelled.phase, "pair");
  assert.equal(cancelled.garment.id, "shirt-1");
  // Manual sessions keep the M1b behaviour: Replace waits for a source choice.
  assert.equal(mirrorReducer(pairState(), { type: "REPLACE", kind: STEP_GARMENT }).source, null);
});

/* ── M1d: One Shot ─────────────────────────────────────────────── */

const snap = (id = "src-1") => ({ sourceId: id, snapshot: { width: 1280, height: 720 }, width: 1280, height: 720, origin: "camera", analysis: null });
const ref1 = (id) => ({ ...photo(id), source: "camera", oneShot: true });

test("one shot: off by default, exclusive with Auto, entered from the start screen", () => {
  let s = createInitialState();
  assert.equal(s.oneShotMode, false);
  s = mirrorReducer(s, { type: "ONE_SHOT_SET", value: true });
  assert.equal(s.phase, "capture");
  assert.equal(s.oneShotMode, true);
  assert.equal(s.source, null, "no camera until the shopper asks for it");
  s = mirrorReducer(s, { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "AUTO_SET", value: true });
  assert.equal(s.oneShotMode, false, "Auto disarms One Shot");
  s = mirrorReducer(s, { type: "ONE_SHOT_SET", value: true });
  assert.equal(s.autoMode, false, "One Shot disarms Auto");
  assert.equal(mirrorReducer(s, { type: "END" }).oneShotMode, false);
});

test("one shot: frozen frame opens review; commit sets both references atomically", () => {
  let s = run(createInitialState(), { type: "ONE_SHOT_SET", value: true }, { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "ONE_SHOT_FROZEN", sessionId: 1, draft: snap() });
  assert.equal(s.phase, "oneShotReview");
  assert.equal(isCameraWanted(s), false, "camera released once the snapshot is safe");

  assert.equal(mirrorReducer(s, { type: "ONE_SHOT_COMMIT", sessionId: 1, sourceId: "other", person: ref1("p"), garment: ref1("g") }), s, "source mismatch");
  assert.equal(mirrorReducer(s, { type: "ONE_SHOT_COMMIT", sessionId: 1, sourceId: "src-1", person: ref1("p"), garment: null }), s, "never a partial pair");

  const c = mirrorReducer(s, { type: "ONE_SHOT_COMMIT", sessionId: 1, sourceId: "src-1", person: ref1("p"), garment: ref1("g") });
  assert.equal(c.phase, "pair");
  assert.equal(c.person.id, "p");
  assert.equal(c.person.kind, STEP_PERSON);
  assert.equal(c.garment.kind, STEP_GARMENT);
  assert.equal(c.oneShotDraft, null);
  assert.equal(mirrorReducer(c, { type: "ONE_SHOT_COMMIT", sessionId: 1, sourceId: "src-1", person: ref1("p2"), garment: ref1("g2") }), c, "repeated Use both is ignored");
});

test("one shot: cancel keeps the confirmed pair; a new portrait starts a new group", () => {
  let s = pairState();
  s = mirrorReducer(s, { type: "GENERATE_BEGIN", sessionId: s.sessionId, token: "g1", key: "key-g1" });
  s = mirrorReducer(s, { type: "GENERATE_DONE", sessionId: s.sessionId, token: "g1", look: { id: "look-1", blob: {}, width: 1, height: 1 } });
  s = mirrorReducer(s, { type: "REPLACE", kind: STEP_PERSON });
  s = mirrorReducer(s, { type: "ONE_SHOT_SET", value: true });
  s = mirrorReducer(s, { type: "START_CAMERA" });
  s = mirrorReducer(s, { type: "ONE_SHOT_FROZEN", sessionId: s.sessionId, draft: snap("src-9") });

  const cancelled = mirrorReducer(s, { type: "ONE_SHOT_CANCEL", keepCamera: true });
  assert.equal(cancelled.phase, "capture");
  assert.equal(cancelled.person.id, "person-1");
  assert.equal(cancelled.looks.length, 1, "look history intact");

  const c = mirrorReducer(s, { type: "ONE_SHOT_COMMIT", sessionId: s.sessionId, sourceId: "src-9", person: ref1("p9"), garment: ref1("g9") });
  assert.equal(c.groupId, 2);
  assert.equal(c.looks.length, 0, "a new shopper never sees the previous looks");
  assert.equal(c.person.version, 2);
  assert.equal(c.garment.version, 2);
});

test("one shot: stale or out-of-session frozen frames are ignored; End clears the draft", () => {
  let s = run(createInitialState(), { type: "ONE_SHOT_SET", value: true }, { type: "START_CAMERA" });
  assert.equal(mirrorReducer(s, { type: "ONE_SHOT_FROZEN", sessionId: 99, draft: snap() }), s);
  const manual = run(createInitialState(), { type: "START_CAMERA" });
  assert.equal(mirrorReducer(manual, { type: "ONE_SHOT_FROZEN", sessionId: 1, draft: snap() }), manual, "only in One Shot mode");
  s = mirrorReducer(s, { type: "ONE_SHOT_FROZEN", sessionId: 1, draft: snap() });
  const ended = mirrorReducer(s, { type: "END" });
  assert.equal(ended.oneShotDraft, null);
  assert.equal(ended.phase, "start");
});
