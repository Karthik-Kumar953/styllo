/**
 * Rule-based colour harmony and pairing validity. Everything here is a
 * documented rule of thumb (neutral anchors, tonal, analogous, complementary,
 * triadic, saturated clashes, two competing patterns) - not a score of taste.
 */
const { ETHNIC_ROLE } = require("./constants");
const { describeLab, hueDiff } = require("./colorMath");

/** top | bottom | set | layer | footwear | accessory */
function roleOf(item) {
  switch (item.category) {
    case "top":
      return "top";
    case "bottom":
      return "bottom";
    case "outerwear":
      return "layer";
    case "footwear":
      return "footwear";
    case "accessory":
      return "accessory";
    case "ethnic":
      return ETHNIC_ROLE[item.subtype] || "top";
    default:
      return "top";
  }
}

const descCache = new WeakMap();
/** Colour family of an item's primary colour (cached per colour object). */
function primary(item) {
  const c = item.colors && item.colors[0];
  if (!c || !c.lab) return null;
  let d = descCache.get(c);
  if (!d) {
    d = describeLab(c.lab);
    descCache.set(c, d);
  }
  return d;
}
const patterned = (item) => ["striped", "checked", "printed"].includes(item.pattern);
const article = (word) => (/^[aeiou]/.test(word) ? "an" : "a");

/**
 * Harmony between two items by their primary colour.
 * @returns {{ score: number, kind: string, clash: boolean, reasons: string[] }}
 */
function harmony(a, b) {
  const ca = primary(a);
  const cb = primary(b);
  const reasons = [];
  const finish = (score, kind, clash = false) => {
    let s = score;
    let c = clash;
    if (patterned(a) && patterned(b)) {
      const cc = ca && cb && !(ca.neutral && cb.neutral);
      reasons.push(`Both pieces are patterned (${a.pattern} and ${b.pattern}); two patterns compete, so keep one of them solid.`);
      s = Math.min(s, 0.3);
      if (cc) c = true;
    }
    return { score: s, kind, clash: c, reasons };
  };
  if (!ca || !cb) {
    reasons.push("A colour isn't recorded for one of the pieces, so the colour match isn't checked.");
    return finish(0.5, "unknown");
  }
  const fa = ca.family;
  const fb = cb.family;

  if (ca.neutral && cb.neutral) {
    if (fa === fb) {
      reasons.push(`Both are ${fa}; add contrast through texture or a different shade to keep it from looking flat.`);
      return finish(0.6, "tonal-neutral");
    }
    if ((fa === "navy" && fb === "black") || (fa === "black" && fb === "navy")) {
      reasons.push("Navy and black are close in depth; it works if one is clearly lighter or textured.");
      return finish(0.5, "low-contrast-neutral");
    }
    reasons.push(`${fa[0].toUpperCase() + fa.slice(1)} and ${fb} are both neutrals, so they pair without competing.`);
    return finish(0.85, "neutral-pair");
  }
  if (ca.neutral || cb.neutral) {
    const [n, c] = ca.neutral ? [fa, fb] : [fb, fa];
    reasons.push(`${n[0].toUpperCase() + n.slice(1)} is a neutral, so it lets ${article(c)} ${c} piece lead.`);
    return finish(n === "black" || n === "white" ? 0.9 : 0.85, "neutral-anchor");
  }

  const dh = hueDiff(ca.h, cb.h);
  if (dh <= 20) {
    if (Math.abs(ca.L - cb.L) >= 15) {
      reasons.push(`Same colour family (${fa}) in different depths: a tonal look.`);
      return finish(0.8, "tonal");
    }
    reasons.push(`Nearly the same ${fa} shade on both; vary the depth or add a neutral to avoid a flat match.`);
    return finish(0.5, "matching");
  }
  if (dh <= 60) {
    reasons.push(`${fa[0].toUpperCase() + fa.slice(1)} and ${fb} sit next to each other on the colour wheel (analogous).`);
    return finish(0.75, "analogous");
  }
  if (dh >= 150) {
    reasons.push(`${fa[0].toUpperCase() + fa.slice(1)} and ${fb} are close to opposite on the colour wheel (complementary); keep one of them muted.`);
    return finish(0.7, "complementary");
  }
  if (dh >= 100 && dh <= 140) {
    reasons.push(`${fa[0].toUpperCase() + fa.slice(1)} and ${fb} form a bold triad; it works best when one is pale or muted.`);
    return finish(0.5, "triadic");
  }
  if (ca.C > 50 && cb.C > 50) {
    reasons.push(`${fa[0].toUpperCase() + fa.slice(1)} and ${fb} are both strongly saturated and not close on the colour wheel, so they tend to clash.`);
    return finish(0.15, "clash", true);
  }
  reasons.push(`${fa[0].toUpperCase() + fa.slice(1)} and ${fb} contrast; soften one of them with a neutral if it feels loud.`);
  return finish(0.4, "contrast");
}

const overlap = (x = [], y = []) => !x.length || !y.length || x.some((v) => y.includes(v));

/** Pieces may be worn together when colours don't clash and occasion/season tags don't contradict. */
function pairValid(a, b) {
  if (!overlap(a.occasions, b.occasions)) return false;
  if (!overlap(a.seasons, b.seasons)) return false;
  return !harmony(a, b).clash;
}

module.exports = { roleOf, harmony, pairValid, overlap, primary, patterned };
