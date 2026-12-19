import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, mirrorReducer } from "../../mirrorReducer.js";

const photo = (id) => ({ id, source: "file", blob: { size: 1 }, width: 800, height: 1000 });

function withLook(sample = false) {
  let s = createInitialState();
  const add = (state, token, id) => {
    state = mirrorReducer(state, { type: "PROCESS_BEGIN", sessionId: state.sessionId, token, origin: "file" });
    return mirrorReducer(state, { type: "PROCESS_DONE", sessionId: state.sessionId, token, ref: photo(id) });
  };
  s = mirrorReducer(add(s, "t1", "p1"), { type: "CONFIRM" });
  s = mirrorReducer(add(s, "t2", "g1"), { type: "CONFIRM" });
  s = mirrorReducer(s, { type: "GENERATE_BEGIN", sessionId: s.sessionId, token: "g", key: "k" });
  const original = { size: 111 };
  s = mirrorReducer(s, {
    type: "GENERATE_DONE",
    sessionId: s.sessionId,
    token: "g",
    look: { id: "look-1", blob: original, width: 800, height: 1000, sample, model: "m", durationMs: 1000 },
  });
  return { s, original };
}

test("LOOK_ADJUST stores an adjusted copy and keeps the original blob", () => {
  const { s, original } = withLook();
  const adjusted = { size: 222 };
  const next = mirrorReducer(s, { type: "LOOK_ADJUST", id: "look-1", adjustedBlob: adjusted, report: { face: { status: "restored" } } });
  const look = next.looks[0];
  assert.equal(look.blob, original);
  assert.equal(look.adjustedBlob, adjusted);
  assert.equal(look.adjustReport.face.status, "restored");
  assert.equal(s.looks[0].adjustedBlob, undefined, "input state is not mutated");
});

test("LOOK_REVERT removes only the adjustment", () => {
  const { s, original } = withLook();
  const adj = mirrorReducer(s, { type: "LOOK_ADJUST", id: "look-1", adjustedBlob: { size: 5 }, report: {} });
  const rev = mirrorReducer(adj, { type: "LOOK_REVERT", id: "look-1" });
  assert.equal(rev.looks[0].adjustedBlob, null);
  assert.equal(rev.looks[0].blob, original);
  assert.equal(mirrorReducer(rev, { type: "LOOK_REVERT", id: "look-1" }), rev, "nothing to revert keeps identity");
});

test("invalid adjust actions return the same state object", () => {
  const { s } = withLook();
  assert.equal(mirrorReducer(s, { type: "LOOK_ADJUST", id: "nope", adjustedBlob: {}, report: {} }), s);
  assert.equal(mirrorReducer(s, { type: "LOOK_ADJUST", id: "look-1", report: {} }), s);
  assert.equal(mirrorReducer(s, { type: "LOOK_ADJUST", id: "look-1", adjustedBlob: {}, report: null }), s);
  assert.equal(mirrorReducer(s, { type: "LOOK_REVERT", id: "nope" }), s);
  const { s: sample } = withLook(true);
  assert.equal(mirrorReducer(sample, { type: "LOOK_ADJUST", id: "look-1", adjustedBlob: {}, report: {} }), sample);
});

test("LOOK_INSPECT records the shopper's verdict and the check, merging updates", () => {
  const { s } = withLook();
  const a = mirrorReducer(s, { type: "LOOK_INSPECT", id: "look-1", notes: { check: { colour: { deltaE: 2.1 } } } });
  const b = mirrorReducer(a, { type: "LOOK_INSPECT", id: "look-1", notes: { verdict: "differs" } });
  assert.equal(b.looks[0].inspection.verdict, "differs");
  assert.equal(b.looks[0].inspection.check.colour.deltaE, 2.1);
  const cleared = mirrorReducer(b, { type: "LOOK_INSPECT", id: "look-1", notes: { verdict: null } });
  assert.equal(cleared.looks[0].inspection.verdict, null);
  assert.equal(mirrorReducer(s, { type: "LOOK_INSPECT", id: "look-1", notes: { verdict: "perfect" } }), s);
  assert.equal(mirrorReducer(s, { type: "LOOK_INSPECT", id: "x", notes: { verdict: "matches" } }), s);
});

test("a discarded look takes its adjustment with it; ending the session drops everything", () => {
  const { s } = withLook();
  const adj = mirrorReducer(s, { type: "LOOK_ADJUST", id: "look-1", adjustedBlob: { size: 5 }, report: {} });
  assert.equal(mirrorReducer(adj, { type: "DISCARD_LOOK", id: "look-1" }).looks.length, 0);
  assert.equal(mirrorReducer(adj, { type: "END" }).looks.length, 0);
});
