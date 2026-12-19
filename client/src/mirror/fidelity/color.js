/**
 * CIELAB colour maths (pure). sRGB (D65) <-> CIELAB and CIEDE2000.
 * CIEDE2000 follows Sharma, Wu & Dalal (2005), "The CIEDE2000 Color-Difference
 * Formula: Implementation Notes, Supplementary Test Data, and Mathematical
 * Observations"; the unit tests use their published pairs.
 */

const WHITE_D65 = [0.95047, 1.0, 1.08883];
const EPS = 216 / 24389; // (6/29)^3
const KAPPA = 24389 / 27;

const srgbToLinear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const linearToSrgb = (c) => {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, Math.round(v * 255)));
};

const fLab = (t) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
const fLabInv = (f) => (f ** 3 > EPS ? f ** 3 : (116 * f - 16) / KAPPA);

/** @returns {[number, number, number]} [L, a, b] (D65). */
export function rgbToLab(r, g, b) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / WHITE_D65[0];
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb) / WHITE_D65[1];
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / WHITE_D65[2];
  const fx = fLab(x);
  const fy = fLab(y);
  const fz = fLab(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** @returns {[number, number, number]} 0..255 sRGB, clamped to gamut. */
export function labToRgb(L, a, b) {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const x = fLabInv(fx) * WHITE_D65[0];
  const y = fLabInv(fy) * WHITE_D65[1];
  const z = fLabInv(fz) * WHITE_D65[2];
  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb)];
}

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** CIEDE2000 (kL = kC = kH = 1). Inputs are [L, a, b]. */
export function ciede2000(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Cbar ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hp = (b, ap) => {
    if (b === 0 && ap === 0) return 0;
    const h = deg(Math.atan2(b, ap));
    return h >= 0 ? h : h + 360;
  };
  const h1p = hp(b1, a1p);
  const h2p = hp(b2, a2p);

  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));

  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp;
  if (C1p * C2p === 0) hbp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
  else hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;

  const T =
    1 -
    0.17 * Math.cos(rad(hbp - 30)) +
    0.24 * Math.cos(rad(2 * hbp)) +
    0.32 * Math.cos(rad(3 * hbp + 6)) -
    0.2 * Math.cos(rad(4 * hbp - 63));
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Cbp7 = Cbp ** 7;
  const Rc = 2 * Math.sqrt(Cbp7 / (Cbp7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(rad(2 * dTheta)) * Rc;

  const l = dLp / Sl;
  const c = dCp / Sc;
  const h = dHp / Sh;
  return Math.sqrt(l * l + c * c + h * h + Rt * c * h);
}

export const DELTA_E_BANDS = { veryClose: 3, noticeable: 6 };

/** Qualitative band for a CIEDE2000 value. No percentages, ever. */
export function deltaEBand(dE) {
  if (!Number.isFinite(dE)) return null;
  if (dE < DELTA_E_BANDS.veryClose) return "very_close";
  if (dE <= DELTA_E_BANDS.noticeable) return "noticeable";
  return "different";
}

export const BAND_LABELS = {
  very_close: "Very close",
  noticeable: "Noticeable difference",
  different: "Different",
};

/** Mean and standard deviation of L, a, b over `count` samples of packed RGBA. */
export function labStats(rgba, weights = null) {
  let n = 0;
  const sum = [0, 0, 0];
  const sq = [0, 0, 0];
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    const w = weights ? weights[p] : 1;
    if (!(w > 0)) continue;
    const lab = rgbToLab(rgba[i], rgba[i + 1], rgba[i + 2]);
    n += w;
    for (let k = 0; k < 3; k++) {
      sum[k] += lab[k] * w;
      sq[k] += lab[k] * lab[k] * w;
    }
  }
  if (n === 0) return null;
  const mean = sum.map((s) => s / n);
  const std = sq.map((s, k) => Math.sqrt(Math.max(0, s / n - mean[k] * mean[k])));
  return { mean, std, count: n };
}
