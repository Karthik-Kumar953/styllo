/**
 * Colour maths for the wardrobe: sRGB <-> CIELAB (D65), CIEDE2000 and a simple
 * family classifier. Mirrors client/src/mirror/fidelity/color.js (Sharma, Wu &
 * Dalal 2005); duplicated because the server is CommonJS.
 */

const WHITE = [0.95047, 1.0, 1.08883];
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;

const lin = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const f = (t) => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);

const HEX_RE = /^#?([0-9a-f]{6})$/i;

function hexToRgb(hex) {
  const m = HEX_RE.exec(String(hex || "").trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const normalizeHex = (hex) => {
  const m = HEX_RE.exec(String(hex || "").trim());
  return m ? `#${m[1].toLowerCase()}` : null;
};

function rgbToLab(r, g, b) {
  const lr = lin(r);
  const lg = lin(g);
  const lb = lin(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / WHITE[0];
  const y = (0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb) / WHITE[1];
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / WHITE[2];
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const hexToLab = (hex) => {
  const rgb = hexToRgb(hex);
  return rgb ? rgbToLab(...rgb) : null;
};

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** CIEDE2000 with kL = kC = kH = 1. */
function ciede2000(lab1, lab2) {
  const [L1, a1, b1] = lab1;
  const [L2, a2, b2] = lab2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar7 = ((C1 + C2) / 2) ** 7;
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
  const T = 1 - 0.17 * Math.cos(rad(hbp - 30)) + 0.24 * Math.cos(rad(2 * hbp)) + 0.32 * Math.cos(rad(3 * hbp + 6)) - 0.2 * Math.cos(rad(4 * hbp - 63));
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

const NEUTRALS = new Set(["black", "white", "grey", "beige", "brown", "navy"]);

/**
 * Colour family from CIELAB: a plain English name used for matching and
 * display. Rule based and deliberately coarse.
 * @returns {{ family: string, neutral: boolean, L: number, C: number, h: number }}
 */
function describeLab(lab) {
  const [L, a, b] = lab;
  const C = Math.hypot(a, b);
  let h = deg(Math.atan2(b, a));
  if (h < 0) h += 360;
  const out = (family) => ({ family, neutral: NEUTRALS.has(family), L, C, h });
  if (L < 12 && C < 30) return out("black");
  if (C < 12) {
    if (L > 88) return out("white");
    if (L < 20) return out("black");
    return out("grey");
  }
  // Blues and indigos: deep ones read as navy.
  if (h >= 225 && h < 300) return out(L < 35 ? "navy" : "blue");
  if (L < 20 && C < 25) return out("black");
  if (h >= 30 && h < 100) {
    if (C < 38 && L >= 66) return out("beige");
    if (L < 50 && C < 55 && h < 85) return out("brown");
  }
  if (h >= 85 && h < 135 && L < 62 && C < 60) return out("olive");
  if (h >= 20 && h < 50) return out("red");
  if (h >= 50 && h < 85) return out("orange");
  if (h >= 85 && h < 115) return out("yellow");
  if (h >= 115 && h < 170) return out("green");
  if (h >= 170 && h < 225) return out("teal");
  if (h >= 300 && h < 335) return out("purple");
  // 335..360 and 0..20: pink when light, otherwise red.
  return out(L > 60 ? "pink" : "red");
}

const hueDiff = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

const round1 = (n) => Math.round(n * 10) / 10;

module.exports = { hexToRgb, normalizeHex, rgbToLab, hexToLab, ciede2000, describeLab, hueDiff, round1, NEUTRALS };
