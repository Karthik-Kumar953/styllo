import { test } from "node:test";
import assert from "node:assert/strict";
import {
  garmentGuide, insideFraction, iou, letterbox, mirrorRect, padRect, sourceToDisplay, torsoRect, unletterbox,
} from "../frameGeometry.js";
import { decodeYolo, nms, rgbaToNchw, UPPER_GARMENT_CLASSES } from "../yolo.js";
import { AUTO_CONFIG, autoReducer, createAutoState, evaluateGarment, evaluatePerson } from "../decision.js";

/* ── Synthetic fixtures ─────────────────────────────────────────── */

/** 33 MediaPipe-style landmarks for one upright person (normalized). */
function pose({ cx = 0.5, shoulderW = 0.3, shoulderY = 0.55, vis = 0.95, dx = 0, hips = false } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: cx, y: 0.5, z: 0, visibility: 0.1 }));
  const set = (i, x, y, v = vis) => { lm[i] = { x: x + dx, y, z: 0, visibility: v }; };
  set(0, cx, shoulderY - 0.2); // nose
  set(1, cx - 0.02, shoulderY - 0.23); set(2, cx - 0.03, shoulderY - 0.23); set(3, cx - 0.04, shoulderY - 0.23);
  set(4, cx + 0.02, shoulderY - 0.23); set(5, cx + 0.03, shoulderY - 0.23); set(6, cx + 0.04, shoulderY - 0.23);
  set(7, cx - 0.06, shoulderY - 0.21); set(8, cx + 0.06, shoulderY - 0.21);
  set(11, cx + shoulderW / 2, shoulderY); set(12, cx - shoulderW / 2, shoulderY);
  if (hips) { set(23, cx + shoulderW * 0.35, 0.95); set(24, cx - shoulderW * 0.35, 0.95); }
  return lm;
}

const FRAME = { w: 1280, h: 720 };
// Shopper chose the guide on the RIGHT of their (mirrored) screen → LEFT side of the source frame.
const GUIDE = garmentGuide("right", FRAME.w, FRAME.h, true).source;
const shirtInGuide = (o = {}) => ({ x: GUIDE.x + 60, y: GUIDE.y + 60, w: 300, h: 380, score: 0.82, classId: 0, ...o });
// Person standing to the other side so the guide is clear of the torso.
const SIDE_POSE = pose({ cx: 0.66, shoulderW: 0.26 });

const run = (state, events) => events.reduce((s, e) => autoReducer(s, e), state);
const start = (stage) => run(createAutoState(stage), [{ type: "ENABLE", stage }, { type: "READY" }]);
const samples = (from, to, step, result) => {
  const out = [];
  for (let t = from; t <= to; t += step) out.push({ type: "SAMPLE", t, result: typeof result === "function" ? result(t) : result });
  return out;
};
const fires = (events, stage) => {
  let s = start(stage);
  let count = 0;
  for (const e of events) {
    const next = autoReducer(s, e);
    if (next.status === "captured" && s.status !== "captured") count++;
    s = next;
  }
  return { count, state: s };
};

/* ── Geometry ───────────────────────────────────────────────────── */

test("mirrored guide maps to the opposite side of the source frame", () => {
  const right = garmentGuide("right", 1000, 500, true);
  assert.ok(right.display.x > 500, "right on screen");
  assert.ok(right.source.x < 500, "left in the unmirrored source");
  assert.deepEqual(sourceToDisplay(right.source, 1000, true), right.display);
  const unmirrored = garmentGuide("right", 1000, 500, false);
  assert.deepEqual(unmirrored.source, unmirrored.display);
  assert.deepEqual(mirrorRect(mirrorRect({ x: 10, y: 5, w: 40, h: 20 }, 1000), 1000), { x: 10, y: 5, w: 40, h: 20 });
});

test("letterbox round-trips boxes back to source pixels", () => {
  const lb = letterbox(1280, 720, 640);
  assert.equal(lb.scale, 0.5);
  assert.equal(lb.padY, 140);
  const src = { x: 200, y: 100, w: 300, h: 400 };
  const model = { x: src.x * lb.scale + lb.padX, y: src.y * lb.scale + lb.padY, w: src.w * lb.scale, h: src.h * lb.scale };
  const back = unletterbox(model, lb, 1280, 720);
  for (const k of ["x", "y", "w", "h"]) assert.ok(Math.abs(back[k] - src[k]) < 1e-6);
});

test("padRect pads 10% and flags clipping at the frame edge", () => {
  assert.deepEqual(padRect({ x: 100, y: 100, w: 200, h: 100 }, 0.1, 1280, 720), { rect: { x: 80, y: 90, w: 240, h: 120 }, clipped: false });
  assert.equal(padRect({ x: 5, y: 100, w: 200, h: 100 }, 0.1, 1280, 720).clipped, true);
});

test("crop from a mirrored guide lands on the correct unmirrored pixels (asymmetric pattern)", () => {
  // Synthetic asymmetric frame: a block only on the LEFT of the source.
  const W = 64;
  const H = 32;
  const frame = new Uint8Array(W * H);
  for (let y = 8; y < 24; y++) for (let x = 4; x < 20; x++) frame[y * W + x] = 1;
  const guide = garmentGuide("right", W, H, true, { widthFraction: 0.4, heightFraction: 0.8 }).source;
  // The shopper holds the shirt on their screen-right; in the source it's on the left.
  assert.ok(insideFraction({ x: 4, y: 8, w: 16, h: 16 }, guide) > 0.9);
  const { rect } = padRect({ x: 4, y: 8, w: 16, h: 16 }, 0.1, W, H);
  let hits = 0;
  for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) hits += frame[y * W + x];
  assert.equal(hits, 16 * 16, "whole block inside the crop");
  // And the same guide does NOT cover the mirrored (wrong) side.
  assert.equal(insideFraction({ x: W - 20, y: 8, w: 16, h: 16 }, guide), 0);
});

test("torso uses hips when visible and extends below shoulders otherwise", () => {
  const withHips = torsoRect(pose({ hips: true }), 1000, 1000);
  const without = torsoRect(pose(), 1000, 1000);
  assert.ok(withHips.y + withHips.h > 950);
  assert.ok(without.h > 0 && without.y < 600);
});

/* ── YOLO decoding ──────────────────────────────────────────────── */

function yoloOutput(anchors, { transposed = false, classes = 46 } = {}) {
  const C = 4 + classes;
  const N = anchors.length;
  const data = new Float32Array(C * N);
  anchors.forEach((a, i) => {
    const scores = new Array(classes).fill(0.01);
    for (const [cls, s] of Object.entries(a.scores)) scores[cls] = s;
    [a.cx, a.cy, a.w, a.h, ...scores].forEach((v, c) => {
      if (transposed) data[i * C + c] = v;
      else data[c * N + i] = v;
    });
  });
  return { data, dims: transposed ? [1, N, C] : [1, C, N] };
}

test("decodeYolo keeps only confident upper garments whose best class is a shirt/top", () => {
  const out = yoloOutput([
    { cx: 300, cy: 300, w: 200, h: 260, scores: { 0: 0.9 } }, // shirt
    { cx: 302, cy: 298, w: 198, h: 262, scores: { 0: 0.7 } }, // duplicate → NMS
    { cx: 100, cy: 100, w: 80, h: 80, scores: { 1: 0.45 } }, // too low
    { cx: 500, cy: 400, w: 120, h: 90, scores: { 0: 0.6, 31: 0.8 } }, // sleeve wins → rejected
    { cx: 450, cy: 150, w: 100, h: 120, scores: { 24: 0.95 } }, // bag
  ]);
  const boxes = decodeYolo(out.data, out.dims);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].classId, 0);
  assert.ok(Math.abs(boxes[0].x - 200) < 1e-4 && Math.abs(boxes[0].w - 200) < 1e-4);
  assert.ok(UPPER_GARMENT_CLASSES.has(boxes[0].classId));
});

test("decodeYolo handles transposed output and rejects the wrong model", () => {
  const t = yoloOutput([{ cx: 300, cy: 300, w: 200, h: 260, scores: { 1: 0.88 } }], { transposed: true });
  assert.equal(decodeYolo(t.data, t.dims)[0].classId, 1);
  const coco = yoloOutput([{ cx: 1, cy: 1, w: 1, h: 1, scores: {} }], { classes: 80 });
  assert.throws(() => decodeYolo(coco.data, coco.dims), /expected 46/);
});

test("nms keeps distinct boxes; rgbaToNchw splits planes and scales to 0..1", () => {
  const kept = nms([
    { x: 0, y: 0, w: 10, h: 10, score: 0.9 },
    { x: 1, y: 1, w: 10, h: 10, score: 0.8 },
    { x: 50, y: 50, w: 10, h: 10, score: 0.7 },
  ]);
  assert.equal(kept.length, 2);
  // 2 × 2 image: red, green, blue, white
  const t = rgbaToNchw(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]), 2);
  assert.deepEqual(Array.from(t), [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
});

/* ── Person ─────────────────────────────────────────────────────── */

test("evaluatePerson: framing hints", () => {
  assert.equal(evaluatePerson([]).code, "no_person");
  assert.equal(evaluatePerson([pose(), pose({ cx: 0.3 })]).code, "multiple");
  assert.equal(evaluatePerson([pose({ vis: 0.45 })]).code, "low_light");
  assert.equal(evaluatePerson([pose({ shoulderW: 0.1 })]).code, "too_far");
  assert.equal(evaluatePerson([pose({ shoulderW: 0.7 })]).code, "too_close");
  assert.equal(evaluatePerson([pose({ cx: 0.75 })]).code, "off_center");
  assert.equal(evaluatePerson([pose({ shoulderY: 0.25 })]).code, "head_clipped");
  assert.equal(evaluatePerson([pose({ shoulderY: 0.8 })]).code, "too_close");
  assert.equal(evaluatePerson([pose()]).ok, true);
});

test("a stable single portrait counts down and fires exactly once", () => {
  const ok = evaluatePerson([pose()]);
  const { count, state } = fires(samples(0, 6000, 200, ok), "person");
  assert.equal(count, 1);
  assert.equal(state.status, "captured");
  // Countdown starts only after ≥1 s and ≥3 samples, and fires ≥3 s later.
  const s = run(start("person"), samples(0, 1000, 200, ok));
  assert.equal(s.status, "countdown");
  assert.equal(s.countdownEndsAt, 4000);
  assert.equal(run(s, samples(1200, 3800, 200, ok)).status, "countdown");
});

test("no subject, extra person, last-second movement, stale frames and pause never fire", () => {
  const ok = evaluatePerson([pose()]);
  assert.equal(fires(samples(0, 6000, 200, evaluatePerson([])), "person").count, 0);
  assert.equal(fires(samples(0, 6000, 200, evaluatePerson([pose(), pose({ cx: 0.2 })])), "person").count, 0);

  // Movement just before zero cancels the countdown.
  const jitter = (t) => (t === 3800 ? evaluatePerson([pose({ dx: 0.05 })]) : ok);
  const moving = run(start("person"), samples(0, 3800, 200, jitter));
  assert.equal(moving.status, "stabilizing");
  assert.equal(moving.countdownEndsAt, null);

  // Stale: no fresh sample for longer than maxGapMs during the countdown.
  let s = run(start("person"), samples(0, 1200, 200, ok));
  assert.equal(s.status, "countdown");
  s = autoReducer(s, { type: "TICK", t: 1200 + AUTO_CONFIG.maxGapMs + 1 });
  assert.equal(s.status, "searching");

  // Duplicate / out-of-order timestamps are ignored.
  const d = run(start("person"), samples(0, 400, 200, ok));
  assert.equal(autoReducer(d, { type: "SAMPLE", t: 400, result: ok }), d);

  // Pause (Escape or hidden tab) disarms until an explicit resume.
  let p = run(start("person"), samples(0, 1200, 200, ok));
  p = autoReducer(p, { type: "PAUSE" });
  p = run(p, samples(1400, 8000, 200, ok));
  assert.equal(p.status, "paused");
  p = autoReducer(p, { type: "RESUME" });
  assert.equal(p.status, "searching", "resume restarts without an immediate countdown");
});

/* ── Garment ────────────────────────────────────────────────────── */

const gResult = (detections, poseLm = SIDE_POSE) => evaluateGarment({ detections, pose: poseLm, frame: FRAME, guide: GUIDE });
const EMPTY = gResult([]);
const WORN = gResult([{ ...torsoRect(SIDE_POSE, FRAME.w, FRAME.h), score: 0.9, classId: 1 }]);

test("evaluateGarment rejects everything that isn't one new shirt in the guide", () => {
  assert.equal(EMPTY.code, "g_empty");
  assert.equal(WORN.guideEmpty, true, "worn shirt outside the guide is ignored");
  assert.equal(gResult([shirtInGuide()], null).code, "g_no_person");
  assert.equal(gResult([shirtInGuide(), shirtInGuide({ x: GUIDE.x + 20, y: GUIDE.y + 460, w: 250, h: 80 })]).code, "g_multiple");
  assert.equal(gResult([shirtInGuide({ score: 0.4 })]).code, "g_empty", "low score");
  assert.equal(gResult([shirtInGuide({ w: 180, h: 200 })]).code, "g_too_small");
  assert.equal(gResult([shirtInGuide({ x: GUIDE.x + GUIDE.w - 200 })]).code, "g_partly_outside");
  // Person standing inside the guide: the shirt overlaps their torso.
  const centered = pose({ cx: 0.22, shoulderW: 0.26 });
  assert.equal(gResult([shirtInGuide()], centered).code, "g_overlaps_body");
  const ok = gResult([shirtInGuide()]);
  assert.equal(ok.ok, true);
  assert.ok(ok.crop.x < ok.box.x && ok.crop.w > ok.box.w, "crop is padded");
});

test("garment needs an empty-guide baseline, then a stable new shirt fires once", () => {
  const ok = gResult([shirtInGuide()]);
  // Shirt already in the guide when Auto arms: never fires.
  assert.equal(fires(samples(0, 8000, 300, ok), "garment").count, 0);
  const pre = run(start("garment"), samples(0, 1500, 300, ok));
  assert.equal(pre.code, "g_lower_first");

  // Empty → armed → shirt enters → stable → countdown → fires once.
  const seq = [...samples(0, 900, 300, EMPTY), ...samples(1200, 9000, 300, ok)];
  const { count, state } = fires(seq, "garment");
  assert.equal(count, 1);
  assert.equal(state.status, "captured");
});

test("worn shirt, a stationary book, torso overlap, two shirts and low scores never fire", () => {
  const book = gResult([]); // the apparel model sees no shirt/top in the guide
  const overlap = gResult([shirtInGuide()], pose({ cx: 0.22, shoulderW: 0.26 }));
  const two = gResult([shirtInGuide(), shirtInGuide({ x: GUIDE.x + 10, y: GUIDE.y + 460, w: 250, h: 80 })]);
  const low = gResult([shirtInGuide({ score: 0.3 })]);
  for (const r of [WORN, book, overlap, two, low]) {
    assert.equal(fires([...samples(0, 900, 300, EMPTY), ...samples(1200, 9000, 300, r)], "garment").count, 0, r.code);
  }
});

test("removing the shirt cancels the countdown; a retake needs a fresh empty guide", () => {
  const ok = gResult([shirtInGuide()]);
  let s = run(start("garment"), [...samples(0, 900, 300, EMPTY), ...samples(1200, 2700, 300, ok)]);
  assert.equal(s.status, "countdown");
  s = autoReducer(s, { type: "SAMPLE", t: 3000, result: EMPTY });
  assert.equal(s.status, "searching");
  assert.equal(s.countdownEndsAt, null);

  // After a retake (RESET), a shirt still held up doesn't fire until lowered and re-presented.
  const r = run(autoReducer(s, { type: "RESET", stage: "garment" }), samples(3300, 9000, 300, ok));
  assert.equal(r.status, "searching");
  assert.equal(r.code, "g_lower_first");
});

test("a moving shirt resets stability; a lost person pauses progress", () => {
  // A 100 px swing on a 300 px box drops overlap to 0.5, below the 0.7 stability bar.
  const wobble = (t) => gResult([shirtInGuide({ x: GUIDE.x + 20 + (t % 600 === 0 ? 100 : 0), w: 260 })]);
  assert.equal(fires([...samples(0, 900, 300, EMPTY), ...samples(1200, 9000, 300, wobble)], "garment").count, 0);
  const lost = gResult([shirtInGuide()], null);
  assert.equal(fires([...samples(0, 900, 300, EMPTY), ...samples(1200, 9000, 300, lost)], "garment").count, 0);
});

test("iou sanity", () => {
  assert.equal(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 }), 1);
  assert.equal(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }), 0);
});
