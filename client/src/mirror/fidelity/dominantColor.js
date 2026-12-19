/**
 * Dominant colour of a garment region (pure, on packed RGBA bytes).
 * Small deterministic k-means in CIELAB; the largest cluster wins, so a few
 * skin, shadow or collar pixels cannot drag the answer.
 */
import { rgbToLab } from "./color.js";

const MAX_SAMPLES = 4000;

/** Near-white, near-neutral background (a shirt held against a wall or table). */
export function isNearWhite([L, a, b]) {
  return L > 90 && Math.hypot(a, b) < 8;
}

/**
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {{ ignoreNearWhite?: boolean, centerFraction?: number, width?: number, height?: number, k?: number }} opts
 *   centerFraction (0..1] keeps only the central part of the image (needs width and height).
 * @returns {{ lab:number[], share:number, samples:number, ignoredWhite:boolean } | null}
 */
export function dominantLab(rgba, opts = {}) {
  const { ignoreNearWhite = false, centerFraction = 1, width = 0, height = 0, k = 3 } = opts;
  const px = Math.floor(rgba.length / 4);
  const useCenter = centerFraction < 1 && width > 0 && height > 0 && width * height === px;
  const x0 = useCenter ? Math.floor((width * (1 - centerFraction)) / 2) : 0;
  const x1 = useCenter ? Math.ceil(width - x0) : width;
  const y0 = useCenter ? Math.floor((height * (1 - centerFraction)) / 2) : 0;
  const y1 = useCenter ? Math.ceil(height - y0) : height;

  const all = [];
  const kept = [];
  const total = useCenter ? (x1 - x0) * (y1 - y0) : px;
  const stride = Math.max(1, Math.floor(total / MAX_SAMPLES));
  let n = 0;
  const visit = (p) => {
    if (n++ % stride !== 0) return;
    const i = p * 4;
    if (rgba[i + 3] < 128) return; // transparent
    const lab = rgbToLab(rgba[i], rgba[i + 1], rgba[i + 2]);
    all.push(lab);
    if (!ignoreNearWhite || !isNearWhite(lab)) kept.push(lab);
  };
  if (useCenter) {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) visit(y * width + x);
  } else {
    for (let p = 0; p < px; p++) visit(p);
  }
  if (!all.length) return null;

  // A white or very pale shirt: if almost nothing survives, keep everything.
  const fallback = kept.length < Math.max(12, all.length * 0.15);
  const samples = fallback ? all : kept;
  const ignoredWhite = ignoreNearWhite && !fallback && kept.length < all.length;

  const clusters = kmeans(samples, Math.min(k, samples.length));
  let best = clusters[0];
  for (const c of clusters) if (c.size > best.size) best = c;
  return { lab: best.centre, share: best.size / samples.length, samples: samples.length, ignoredWhite };
}

function kmeans(points, k) {
  // Deterministic seeding: points at evenly spaced ranks of L.
  const sorted = [...points].sort((p, q) => p[0] - q[0]);
  let centres = Array.from({ length: k }, (_, i) => sorted[Math.min(sorted.length - 1, Math.floor(((i + 0.5) / k) * sorted.length))].slice());
  let assign = new Array(points.length).fill(0);
  for (let iter = 0; iter < 12; iter++) {
    let moved = false;
    for (let i = 0; i < points.length; i++) {
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centres.length; c++) {
        const dl = points[i][0] - centres[c][0];
        const da = points[i][1] - centres[c][1];
        const db = points[i][2] - centres[c][2];
        const d = dl * dl + da * da + db * db;
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      if (assign[i] !== bi) {
        assign[i] = bi;
        moved = true;
      }
    }
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < points.length; i++) {
      const s = sums[assign[i]];
      s[0] += points[i][0];
      s[1] += points[i][1];
      s[2] += points[i][2];
      s[3]++;
    }
    centres = centres.map((c, j) => (sums[j][3] ? [sums[j][0] / sums[j][3], sums[j][1] / sums[j][3], sums[j][2] / sums[j][3]] : c));
    if (!moved) break;
  }
  const sizes = centres.map(() => 0);
  for (const a of assign) sizes[a]++;
  return centres.map((centre, i) => ({ centre, size: sizes[i] }));
}
