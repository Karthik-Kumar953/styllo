/**
 * A deliberately simple pattern guess from a small crop of the garment.
 * It looks at brightness only: how much of the variation is explained by
 * horizontal bands, vertical bands, or both. It never says "printed" and
 * returns null when unsure. The result is a suggestion the user must confirm.
 */

function luminance(rgba, w, h) {
  const y = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) y[p] = 0.2126 * rgba[p * 4] + 0.7152 * rgba[p * 4 + 1] + 0.0722 * rgba[p * 4 + 2];
  return y;
}

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const variance = (a) => {
  const m = mean(a);
  return a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length;
};

/** Transitions between clearly-low and clearly-high values (hysteresis avoids counting noise). */
export function crossings(profile) {
  const m = mean(profile);
  const t = Math.max(2, Math.sqrt(variance(profile)) * 0.35);
  let state = 0;
  let n = 0;
  for (const v of profile) {
    const d = v - m;
    const s = d > t ? 1 : d < -t ? -1 : 0;
    if (s !== 0 && state !== 0 && s !== state) n += 1;
    if (s !== 0) state = s;
  }
  return n;
}

/**
 * @param {Uint8ClampedArray|Uint8Array} rgba packed RGBA, w*h pixels
 * @returns {{ pattern: "solid"|"striped"|"checked", confidence: "low"|"medium", reason: string } | null}
 */
export function suggestPattern(rgba, w, h) {
  if (!rgba || w < 16 || h < 16 || rgba.length < w * h * 4) return null;
  const Y = luminance(rgba, w, h);
  const total = variance(Y);
  const std = Math.sqrt(total);
  if (std < 9) return { pattern: "solid", confidence: "medium", reason: "The brightness is very even across the garment." };

  const rows = new Float32Array(h);
  const cols = new Float32Array(w);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = Y[y * w + x];
    rows[y] += v / w;
    cols[x] += v / h;
  }
  const rowShare = variance(rows) / total; // variation explained by horizontal bands
  const colShare = variance(cols) / total; // ... by vertical bands
  const rowCross = crossings(rows);
  const colCross = crossings(cols);

  if (rowShare >= 0.45 && colShare <= 0.12 && rowCross >= 4) {
    return { pattern: "striped", confidence: rowCross >= 8 ? "medium" : "low", reason: "Regular horizontal bands repeat across the garment." };
  }
  if (colShare >= 0.45 && rowShare <= 0.12 && colCross >= 4) {
    return { pattern: "striped", confidence: colCross >= 8 ? "medium" : "low", reason: "Regular vertical bands repeat across the garment." };
  }
  if (rowShare >= 0.2 && colShare >= 0.2 && rowCross >= 4 && colCross >= 4) {
    return { pattern: "checked", confidence: "low", reason: "Bands repeat in both directions." };
  }
  return null;
}
