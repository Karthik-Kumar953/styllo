import { test } from "node:test";
import assert from "node:assert/strict";
import { comparePatterns, describePattern } from "../pattern.js";
import { buildFidelityReport, exportReports } from "../report.js";
import { innerTorsoRect } from "../torso.js";

const N = 64;
function make(fn) {
  const data = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) data[y * N + x] = fn(x, y);
  return { data, width: N, height: N };
}
// deterministic pseudo-noise
let seed = 7;
const noise = (amp) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return ((seed / 0x7fffffff) - 0.5) * 2 * amp;
};
const vStripes = (period, phase = 0) => make((x) => ((Math.floor((x + phase) / (period / 2)) % 2) ? 70 : 190) + noise(3));
const hStripes = (period) => make((_x, y) => ((Math.floor(y / (period / 2)) % 2) ? 70 : 190) + noise(3));
const plain = (v = 128) => make(() => v + noise(3));
const gradientShading = () => make((x, y) => 100 + x * 0.6 + y * 0.3); // soft lighting, no pattern

test("plain vs plain is recognised as plain, labelled heuristic", () => {
  const r = comparePatterns(plain(120), plain(150));
  assert.equal(r.verdict, "both_plain");
  assert.equal(r.label, "heuristic");
});

test("smooth lighting gradients are not mistaken for a pattern", () => {
  assert.equal(describePattern(gradientShading()).patterned, false);
});

test("same-direction stripes with different spacing and phase are 'similar'", () => {
  const r = comparePatterns(vStripes(8), vStripes(10, 3));
  assert.equal(r.verdict, "similar", JSON.stringify(r));
  assert.ok(r.orientationSimilarity > 0.6);
});

test("stripes detected as periodic with a period near the truth", () => {
  const d = describePattern(vStripes(8));
  assert.equal(d.periodic, true);
  assert.ok(Math.abs(d.period - 8) <= 1, `period ${d.period}`);
});

test("vertical vs horizontal stripes differ", () => {
  assert.equal(comparePatterns(vStripes(8), hStripes(8)).verdict, "different");
});

test("striped vs plain differ, in either order", () => {
  assert.equal(comparePatterns(vStripes(8), plain()).verdict, "different");
  assert.equal(comparePatterns(plain(), hStripes(8)).verdict, "different");
});

test("pattern result never reports an accuracy figure", () => {
  const r = comparePatterns(vStripes(8), vStripes(8));
  assert.ok(!/%|accura|confiden/i.test(JSON.stringify(r)));
});

test("report: whitelisted, rounded, with no images or landmark data", () => {
  const rep = buildFidelityReport({
    lookId: "look-1",
    model: "flux-2-klein",
    colour: { status: "ok", deltaE: 4.2567, band: "noticeable", referenceLab: [50.12, 10, -3], generatedLab: [52, 11, -2], blob: "SECRET", landmarks: [1] },
    pattern: { status: "ok", verdict: "similar", summary: "ok", orientationSimilarity: 0.8123, hist: [1] },
    face: { status: "rejected", code: "pose", reason: "Head turned.", residual: 0.0812, scale: 1.2, rotationDeg: 3, landmarks: [[1, 2]] },
    timings: { poseMs: 12.4, totalMs: 99.9, junk: 5 },
    userVerdict: "differs",
  });
  const json = JSON.stringify(rep);
  assert.ok(!/SECRET|landmarks|blob|hist|junk|data:image/.test(json));
  assert.equal(rep.colour.deltaE, 4.3);
  assert.equal(rep.face.status, "rejected");
  assert.equal(rep.userVerdict, "differs");
  assert.deepEqual(rep.timings, { poseMs: 12, totalMs: 100 });
  assert.equal(JSON.parse(exportReports([rep])).looks.length, 1);
});

test("report: unknown enum values are dropped, absent checks say not_run", () => {
  const rep = buildFidelityReport({ lookId: "x", userVerdict: "great", face: { status: "weird" } });
  assert.equal(rep.userVerdict, null);
  assert.equal(rep.colour.status, "not_run");
  assert.equal(rep.face.status, "not_run");
});

/* torso */
function poseLm({ cx = 0.5, sw = 0.3, sy = 0.35, hips = true, vis = 0.95 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.1 }));
  lm[11] = { x: cx + sw / 2, y: sy, visibility: vis };
  lm[12] = { x: cx - sw / 2, y: sy, visibility: vis };
  if (hips) {
    lm[23] = { x: cx + sw * 0.35, y: 0.75, visibility: 0.9 };
    lm[24] = { x: cx - sw * 0.35, y: 0.75, visibility: 0.9 };
  }
  return lm;
}

test("torso region sits inside the shoulders and below the neckline", () => {
  const r = innerTorsoRect(poseLm(), 1000, 1000);
  assert.equal(r.ok, true);
  assert.ok(r.rect.x > 350 && r.rect.x + r.rect.w < 650);
  assert.ok(r.rect.y > 350 && r.rect.y + r.rect.h < 750);
});

test("torso region copes with hidden hips and refuses unreliable poses", () => {
  assert.equal(innerTorsoRect(poseLm({ hips: false }), 800, 1000).ok, true);
  const bad = innerTorsoRect(poseLm({ vis: 0.2 }), 800, 1000);
  assert.equal(bad.ok, false);
  assert.equal(bad.code, "no_shoulders");
  assert.equal(innerTorsoRect(poseLm({ sw: 0.04 }), 800, 1000).code, "turned");
});

import { updateReport } from "../report.js";

test("updateReport keeps earlier parts and adds the face outcome and timings", () => {
  const first = buildFidelityReport({
    lookId: "l1",
    model: "m",
    colour: { status: "ok", deltaE: 2.2, band: "very_close", referenceLab: [50, 1, 1], generatedLab: [51, 1, 1] },
    pattern: { status: "ok", verdict: "both_plain", summary: "plain" },
    timings: { poseMs: 10, totalMs: 40 },
  });
  const next = updateReport(first, { face: { status: "rejected", code: "pose", reason: "Head turned." }, timings: { faceMs: 70 }, userVerdict: "matches" });
  assert.equal(next.colour.band, "very_close");
  assert.equal(next.pattern.verdict, "both_plain");
  assert.equal(next.face.status, "rejected");
  assert.equal(next.userVerdict, "matches");
  assert.deepEqual(next.timings, { poseMs: 10, faceMs: 70, totalMs: 40 });
  assert.equal(updateReport(null, { lookId: "z", userVerdict: "differs" }).userVerdict, "differs");
});
