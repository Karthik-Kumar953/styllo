/**
 * YOLOv8 pre/post-processing for the Fashionpedia apparel detector.
 * Pure (no DOM, no runtime) so it runs in the worker, on the main thread
 * fallback and under Node's test runner.
 *
 * Verified export (results/yolov8n-fashionpedia-1.onnx @ f98e49e0):
 *   input  "images"  float32 [1, 3, 640, 640]  RGB, 0..1, letterboxed
 *   output "output0" float32 [1, 50, 8400]     4 box (cx, cy, w, h) + 46 class scores,
 *                                               no objectness, no embedded NMS
 */

/** Fashionpedia class ids Mirror accepts as an upper-body garment. */
export const UPPER_GARMENT_CLASSES = new Map([
  [0, "shirt, blouse"],
  [1, "top, t-shirt, sweatshirt"],
]);
export const FASHIONPEDIA_CLASS_COUNT = 46;

/** RGBA pixels (already letterboxed to size × size) → NCHW float32 0..1. */
export function rgbaToNchw(rgba, size) {
  const plane = size * size;
  const out = new Float32Array(3 * plane);
  for (let i = 0, p = 0; p < plane; p++, i += 4) {
    out[p] = rgba[i] / 255;
    out[plane + p] = rgba[i + 1] / 255;
    out[2 * plane + p] = rgba[i + 2] / 255;
  }
  return out;
}

function iouXYWH(a, b) {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

/** Greedy non-maximum suppression, class-agnostic within the given boxes. */
export function nms(boxes, iouThreshold = 0.45) {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const box of sorted) {
    if (kept.every((k) => iouXYWH(k, box) < iouThreshold)) kept.push(box);
  }
  return kept;
}

/**
 * Decode raw output into boxes in model-input pixels.
 * Handles [1, C, N] (standard) and [1, N, C] (transposed) layouts.
 */
export function decodeYolo(data, dims, { classes = UPPER_GARMENT_CLASSES, scoreThreshold = 0.5, iouThreshold = 0.45 } = {}) {
  if (!dims || dims.length !== 3) throw new Error(`Unexpected detector output shape ${JSON.stringify(dims)}`);
  const [, d1, d2] = dims;
  const expected = 4 + FASHIONPEDIA_CLASS_COUNT;
  // Identify the layout by the channel count rather than by which side is larger.
  const channelsFirst = d1 === expected ? true : d2 === expected ? false : d1 < d2;
  const channels = channelsFirst ? d1 : d2;
  const count = channelsFirst ? d2 : d1;
  const numClasses = channels - 4;
  if (numClasses !== FASHIONPEDIA_CLASS_COUNT) {
    throw new Error(`Detector has ${numClasses} classes; expected ${FASHIONPEDIA_CLASS_COUNT} (Fashionpedia).`);
  }
  const at = channelsFirst ? (c, i) => data[c * count + i] : (c, i) => data[i * channels + c];

  const found = [];
  for (let i = 0; i < count; i++) {
    // Best class among all 46, so a stronger non-shirt prediction (e.g. a
    // sleeve or bag) isn't mistaken for a shirt just because it also scores.
    let best = -1;
    let bestScore = -Infinity;
    for (let c = 0; c < numClasses; c++) {
      const s = at(4 + c, i);
      if (s > bestScore) {
        bestScore = s;
        best = c;
      }
    }
    if (!classes.has(best) || bestScore < scoreThreshold) continue;
    const cx = at(0, i);
    const cy = at(1, i);
    const w = at(2, i);
    const h = at(3, i);
    found.push({ x: cx - w / 2, y: cy - h / 2, w, h, score: bestScore, classId: best });
  }
  return nms(found, iouThreshold);
}
