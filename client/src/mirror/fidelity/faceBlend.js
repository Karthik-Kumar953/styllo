/**
 * Pixel-level face restore (pure, packed RGBA). The original face has already
 * been warped into the generated image's pixel space by the caller.
 *
 * Steps: measure LAB mean/std of both faces inside the mask core, move the
 * original's statistics toward the generated face's (std ratio clamped so
 * texture detail is kept), then alpha-blend with the feathered mask.
 */
import { labToRgb, rgbToLab } from "./color.js";

const CORE = 0.6; // mask values above this define the "face skin" statistics
export const STD_RATIO_CLAMP = [0.75, 1.3];

function coreStats(rgba, mask) {
  let n = 0;
  const sum = [0, 0, 0];
  const sq = [0, 0, 0];
  for (let p = 0; p < mask.length; p++) {
    if (mask[p] < CORE) continue;
    const i = p * 4;
    const lab = rgbToLab(rgba[i], rgba[i + 1], rgba[i + 2]);
    n++;
    for (let k = 0; k < 3; k++) {
      sum[k] += lab[k];
      sq[k] += lab[k] * lab[k];
    }
  }
  if (n < 16) return null;
  const mean = sum.map((s) => s / n);
  const std = sq.map((s, k) => Math.sqrt(Math.max(1e-6, s / n - mean[k] * mean[k])));
  return { mean, std, count: n };
}

/** The per-channel LAB mapping that matches `from` statistics to `to`. */
export function labTransferParams(from, to, clamp = STD_RATIO_CLAMP) {
  return from.mean.map((mu, k) => {
    const ratio = Math.min(clamp[1], Math.max(clamp[0], to.std[k] / from.std[k]));
    return { gain: ratio, mu, target: to.mean[k] };
  });
}

/**
 * @param {Uint8ClampedArray} gen      generated image pixels (not modified)
 * @param {Uint8ClampedArray} warped   original face warped into the same pixel space
 * @param {Float32Array} mask          feathered blend mask, already limited to warped coverage
 * @returns {{ pixels: Uint8ClampedArray, stats: { orig, gen }, changed: number } | null}
 */
export function blendFace(gen, warped, mask, { matchLighting = true } = {}) {
  const sg = coreStats(gen, mask);
  const sw = coreStats(warped, mask);
  if (!sg || !sw) return null;
  const params = matchLighting ? labTransferParams(sw, sg) : null;

  const out = new Uint8ClampedArray(gen);
  let changed = 0;
  for (let p = 0; p < mask.length; p++) {
    const a = mask[p];
    if (a <= 0.003) continue;
    const i = p * 4;
    let r = warped[i];
    let g = warped[i + 1];
    let b = warped[i + 2];
    if (params) {
      const lab = rgbToLab(r, g, b);
      const adj = lab.map((v, k) => (v - params[k].mu) * params[k].gain + params[k].target);
      [r, g, b] = labToRgb(adj[0], adj[1], adj[2]);
    }
    out[i] = Math.round(gen[i] * (1 - a) + r * a);
    out[i + 1] = Math.round(gen[i + 1] * (1 - a) + g * a);
    out[i + 2] = Math.round(gen[i + 2] * (1 - a) + b * a);
    changed++;
  }
  return { pixels: out, stats: { orig: sw, gen: sg }, changed };
}
