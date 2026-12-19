/**
 * Pattern consistency HEURISTIC (pure, grayscale patches).
 *
 * Compares two small patches (the garment reference and the generated torso
 * region) by gradient-orientation histograms and stripe periodicity. It is a
 * rough screen, not a measurement: it can't judge logos, embroidery, fine
 * weaves, or tell fabric folds from print. It never reports an accuracy figure.
 */

export const PATTERN_LABEL = "heuristic";
const BINS = 12;
const EDGE_STEP = 18; // gray-level step that counts as an edge
const PATTERNED_FRACTION = 0.06; // share of edge pixels that makes a patch "patterned"
const PERIODIC_STRENGTH = 0.4;

/** @param {{ data: ArrayLike<number>, width: number, height: number }} img gray 0..255 */
export function describePattern(img) {
  const { data, width: w, height: h } = img;
  const hist = new Float64Array(BINS);
  let edges = 0;
  let total = 0;
  let sxx = 0, syy = 0, sxy = 0; // structure tensor over edge pixels
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        (data[i - w + 1] + 2 * data[i + 1] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - 1] - data[i + w - 1]) / 4;
      const gy =
        (data[i + w - 1] + 2 * data[i + w] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - w] - data[i - w + 1]) / 4;
      const mag = Math.hypot(gx, gy);
      total++;
      if (mag >= EDGE_STEP) {
        edges++;
        sxx += gx * gx;
        syy += gy * gy;
        sxy += gx * gy;
      }
      if (mag >= EDGE_STEP / 2) {
        let th = Math.atan2(gy, gx);
        if (th < 0) th += Math.PI;
        if (th >= Math.PI) th -= Math.PI;
        hist[Math.min(BINS - 1, Math.floor((th / Math.PI) * BINS))] += mag;
      }
    }
  }
  const sum = hist.reduce((s, v) => s + v, 0);
  const norm = Array.from(hist, (v) => (sum > 0 ? v / sum : 0));
  // Light circular smoothing so a stripe falling on a bin boundary still matches.
  const smooth = norm.map((_, i) => 0.25 * norm[(i + BINS - 1) % BINS] + 0.5 * norm[i] + 0.25 * norm[(i + 1) % BINS]);
  const tensorAngle = structureAngle(sxx, syy, sxy);
  let peak = 0;
  for (let i = 1; i < BINS; i++) if (smooth[i] > smooth[peak]) peak = i;
  const edgeFraction = total ? edges / total : 0;
  const patterned = edgeFraction >= PATTERNED_FRACTION;
  const periodicity = patterned ? stripePeriodicity(img, tensorAngle) : { period: null, strength: 0 };
  return {
    edgeFraction,
    patterned,
    hist: smooth,
    dominantAngleDeg: patterned ? ((peak + 0.5) / BINS) * 180 : null,
    period: periodicity.period,
    periodStrength: periodicity.strength,
    periodic: patterned && periodicity.strength >= PERIODIC_STRENGTH && periodicity.period !== null,
  };
}

/** Dominant gradient direction in radians (0..π) from the structure tensor. */
function structureAngle(sxx, syy, sxy) {
  let th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  if (th < 0) th += Math.PI;
  return th;
}

/** Autocorrelation of the intensity profile along the dominant gradient direction. */
function stripePeriodicity({ data, width: w, height: h }, theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const corners = [0, w * c, h * s, w * c + h * s];
  const lo = Math.min(...corners);
  const len = Math.ceil(Math.max(...corners) - lo) + 1;
  const sums = new Float64Array(len);
  const counts = new Float64Array(len);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = Math.round(x * c + y * s - lo);
      sums[k] += data[y * w + x];
      counts[k]++;
    }
  }
  // Keep only bins that are well sampled (the diagonal corners are not).
  const maxCount = Math.max(...counts);
  const prof = [];
  for (let k = 0; k < len; k++) if (counts[k] >= maxCount * 0.5) prof.push(sums[k] / counts[k]);
  if (prof.length < 12) return { period: null, strength: 0 };
  const mean = prof.reduce((a, b) => a + b, 0) / prof.length;
  const v = prof.map((p) => p - mean);
  const r0 = v.reduce((a, b) => a + b * b, 0);
  if (r0 < 1e-6) return { period: null, strength: 0 };
  const maxLag = Math.floor(v.length / 2);
  const r = [];
  for (let lag = 0; lag <= maxLag + 1; lag++) {
    let acc = 0;
    for (let i = 0; i + lag < v.length; i++) acc += v[i] * v[i + lag];
    r.push(acc / r0);
  }
  // First peak after the autocorrelation has dipped below zero.
  let dipped = false;
  for (let lag = 1; lag <= maxLag; lag++) {
    if (r[lag] < 0) dipped = true;
    if (dipped && r[lag] > r[lag - 1] && r[lag] >= r[lag + 1] && lag >= 2) return { period: lag, strength: r[lag] };
  }
  return { period: null, strength: 0 };
}

const intersection = (a, b) => a.reduce((s, v, i) => s + Math.min(v, b[i]), 0);

/**
 * @returns {{ label: "heuristic", verdict: "both_plain"|"similar"|"different"|"inconclusive",
 *             summary: string, orientationSimilarity: number|null, a: object, b: object }}
 */
export function comparePatterns(imgA, imgB) {
  const a = describePattern(imgA);
  const b = describePattern(imgB);
  const strip = ({ hist, ...rest }) => rest;
  const out = (verdict, summary, orientationSimilarity = null) => ({
    label: PATTERN_LABEL,
    verdict,
    summary,
    orientationSimilarity,
    a: strip(a),
    b: strip(b),
  });

  if (!a.patterned && !b.patterned) {
    return out("both_plain", "Both look plain, with no obvious stripes or print.");
  }
  if (a.patterned !== b.patterned) {
    const quiet = a.patterned ? b : a;
    if (quiet.edgeFraction < PATTERNED_FRACTION / 2) {
      return out(
        "different",
        a.patterned ? "The shirt photo shows a pattern but the generated shirt looks plain." : "The generated shirt shows a pattern the shirt photo doesn't have.",
      );
    }
    return out("inconclusive", "One shows faint texture and the other doesn't. This check can't tell folds from print.");
  }
  const sim = intersection(a.hist, b.hist);
  if (a.periodic && b.periodic) {
    const ratio = a.period / b.period;
    if (sim >= 0.6 && ratio >= 0.6 && ratio <= 1 / 0.6) {
      return out("similar", "Both show stripes or repeats running the same way.", sim);
    }
    if (sim < 0.35) return out("different", "Stripes or repeats run in clearly different directions.", sim);
    return out("inconclusive", "Both are patterned, but direction or spacing doesn't clearly match. Spacing can change with scale.", sim);
  }
  if (sim >= 0.75) return out("similar", "Both are patterned with a similar overall texture direction.", sim);
  if (sim < 0.3) return out("different", "The overall texture direction differs.", sim);
  return out("inconclusive", "Both are patterned but this check can't confirm they match.", sim);
}
