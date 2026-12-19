import { test } from "node:test";
import assert from "node:assert/strict";
import { ALIGN_LIMITS, applySimilarity, evaluateAlignment, fitSimilarity, residualRms, toCanvasMatrix } from "../similarity.js";
import { planFaceRestore, FACE_POINTS, FACE_OVAL } from "../facePlan.js";

const truth = { s: 1.4, th: (12 * Math.PI) / 180, tx: 30, ty: -12 };
const move = ([x, y], t = truth) => [
  t.s * (Math.cos(t.th) * x - Math.sin(t.th) * y) + t.tx,
  t.s * (Math.sin(t.th) * x + Math.cos(t.th) * y) + t.ty,
];

// A frontal face in "original" pixel space (eye distance 120).
const FACE = {
  rightEyeOuter: [140, 200], rightEyeInner: [190, 202], leftEyeInner: [250, 202], leftEyeOuter: [300, 200],
  nose: [220, 270], mouthRight: [175, 340], mouthLeft: [265, 340],
};
const mapFace = (f, fn) => Object.fromEntries(Object.entries(f).map(([k, p]) => [k, fn(p)]));

test("fitSimilarity recovers scale, rotation and translation exactly", () => {
  const src = Object.values(FACE);
  const dst = src.map((p) => move(p));
  const t = fitSimilarity(src, dst);
  assert.ok(Math.abs(t.scale - 1.4) < 1e-9);
  assert.ok(Math.abs(t.rotationDeg - 12) < 1e-9);
  assert.ok(residualRms(t, src, dst) < 1e-9);
  const [x, y] = applySimilarity(t, [10, 20]);
  const [ex, ey] = move([10, 20]);
  assert.ok(Math.abs(x - ex) < 1e-9 && Math.abs(y - ey) < 1e-9);
  assert.equal(toCanvasMatrix(t).length, 6);
});

test("fitSimilarity rejects degenerate input", () => {
  assert.throws(() => fitSimilarity([[1, 1]], [[2, 2]]));
  assert.throws(() => fitSimilarity([[1, 1], [1, 1]], [[2, 2], [3, 3]]));
});

test("a clean similarity change of the same face passes alignment", () => {
  const gen = mapFace(FACE, (p) => move(p));
  const r = evaluateAlignment(FACE, gen);
  assert.equal(r.ok, true);
  assert.ok(r.residual < 1e-6);
  assert.ok(Math.abs(r.scale - 1.4) < 1e-6);
});

test("small landmark noise stays under the residual limit", () => {
  let i = 0;
  const gen = mapFace(FACE, (p) => {
    const q = move(p);
    i++;
    return [q[0] + (i % 2 ? 1.2 : -1.2), q[1] + (i % 3 ? 0.8 : -0.8)];
  });
  const r = evaluateAlignment(FACE, gen);
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.residual > 0 && r.residual < ALIGN_LIMITS.maxResidual);
});

test("rejects when features don't line up (different expression)", () => {
  const gen = mapFace(FACE, (p) => move(p));
  gen.mouthRight = [gen.mouthRight[0] - 45, gen.mouthRight[1] + 50];
  gen.mouthLeft = [gen.mouthLeft[0] + 45, gen.mouthLeft[1] + 50];
  const r = evaluateAlignment(FACE, gen);
  assert.equal(r.ok, false);
  assert.ok(["residual", "pose", "expression"].includes(r.code), r.code);
  assert.ok(r.reason.length > 10);
});

test("rejects a clearly different mouth opening even when the fit is good", () => {
  const withLips = { ...FACE, lipUpper: [220, 330], lipLower: [220, 336] };
  const same = mapFace(withLips, (p) => move(p));
  assert.equal(evaluateAlignment(withLips, same).ok, true);
  const open = { ...same, lipLower: [same.lipLower[0], same.lipLower[1] + 30] }; // mouth wide open
  const r = evaluateAlignment(withLips, open);
  assert.equal(r.ok, false);
  assert.equal(r.code, "expression");
});

test("rejects a turned head (yaw proxy)", () => {
  const gen = mapFace(FACE, (p) => move(p));
  gen.nose = [gen.nose[0] + 40, gen.nose[1]]; // nose pushed toward one side
  const r = evaluateAlignment(FACE, gen);
  assert.equal(r.ok, false);
  assert.ok(["pose", "residual"].includes(r.code));
});

test("rejects extreme scale and rotation", () => {
  const big = mapFace(FACE, (p) => move(p, { s: 3.5, th: 0, tx: 0, ty: 0 }));
  assert.equal(evaluateAlignment(FACE, big).code, "scale");
  const tilted = mapFace(FACE, (p) => move(p, { s: 1, th: (40 * Math.PI) / 180, tx: 0, ty: 0 }));
  assert.equal(evaluateAlignment(FACE, tilted).code, "rotation");
});

test("rejects missing or non-finite landmarks", () => {
  const gen = mapFace(FACE, (p) => move(p));
  gen.nose = [NaN, 1];
  assert.equal(evaluateAlignment(FACE, gen).code, "bad_landmarks");
});

/* planFaceRestore: landmarks are normalized, 478 entries */
function landmarksFor(face, w, h) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  for (const [name, idx] of Object.entries(FACE_POINTS)) lm[idx] = { x: face[name][0] / w, y: face[name][1] / h, z: 0 };
  // an oval around the face
  FACE_OVAL.forEach((idx, i) => {
    const a = (i / FACE_OVAL.length) * Math.PI * 2;
    const c = [(face.rightEyeOuter[0] + face.leftEyeOuter[0]) / 2, (face.nose[1] + face.rightEyeOuter[1]) / 2 + 20];
    lm[idx] = { x: (c[0] + Math.cos(a) * 110) / w, y: (c[1] + Math.sin(a) * 150) / h, z: 0 };
  });
  return lm;
}

test("plan: refuses missing and multiple faces with a reason", () => {
  const gen = mapFace(FACE, (p) => move(p, { s: 1, th: 0, tx: 20, ty: 10 }));
  const one = landmarksFor(FACE, 600, 800);
  const g1 = landmarksFor(gen, 600, 800);
  const base = { orig: { faces: [one], width: 600, height: 800 }, gen: { faces: [g1], width: 600, height: 800 } };
  assert.equal(planFaceRestore(base).ok, true);
  assert.equal(planFaceRestore({ ...base, orig: { ...base.orig, faces: [] } }).code, "no_face_original");
  assert.equal(planFaceRestore({ ...base, gen: { ...base.gen, faces: [] } }).code, "no_face_generated");
  assert.equal(planFaceRestore({ ...base, gen: { ...base.gen, faces: [g1, g1] } }).code, "multiple_faces_generated");
  assert.equal(planFaceRestore({ ...base, orig: { ...base.orig, faces: [one, one] } }).code, "multiple_faces_original");
  const ok = planFaceRestore(base);
  assert.equal(ok.polygon.length, FACE_OVAL.length);
});

test("plan: refuses a face too small to restore", () => {
  const tiny = mapFace(FACE, (p) => move(p, { s: 0.15, th: 0, tx: 0, ty: 0 }));
  const r = planFaceRestore({
    orig: { faces: [landmarksFor(FACE, 600, 800)], width: 600, height: 800 },
    gen: { faces: [landmarksFor(tiny, 600, 800)], width: 600, height: 800 },
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, "face_too_small");
});
