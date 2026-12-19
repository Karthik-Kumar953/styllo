/**
 * One Shot: choose one person and one separately held upper garment from a
 * single frozen frame. Pure (no React, DOM, models or network).
 *
 * Inputs are already in unmirrored source pixels: MediaPipe pose landmarks
 * (normalized 0..1 of the same frame) and apparel boxes decoded from the
 * M1c Fashionpedia detector (class 0 shirt/blouse, 1 top/t-shirt/sweatshirt).
 */
import { area, intersection, iou } from "../auto/frameGeometry.js";
import { UPPER_GARMENT_CLASSES } from "../auto/yolo.js";

export const ONE_SHOT_CONFIG = {
  minScore: 0.5,
  presence: 0.5, // nose + both shoulders must be at least this visible
  minVisibility: 0.6, // head and shoulders for a usable portrait
  minGarmentArea: 0.07, // of the frame
  minGarmentShortEdge: 120, // source pixels
  maxGarmentInTorso: 0.15, // share of the candidate inside the protected torso
  maxTorsoCovered: 0.2, // share of the torso covered by the candidate
  wornInsideTorso: 0.6, // a candidate mostly inside the torso is the worn top
  duplicateIou: 0.6,
  distinctIou: 0.3,
  edgeMarginFraction: 0.01,
  torsoMargin: 0.12, // of shoulder width
};

export const REASONS = {
  ACCEPT: "Ready. Review both crops before using them.",
  NO_PERSON: "Stand in front of the camera so your head and shoulders show.",
  MULTIPLE_PEOPLE: "Only one person in the frame, please.",
  TORSO_UNCLEAR: "Face the camera with both shoulders visible.",
  WORN_ONLY: "Hold up a separate shirt beside you. The one you're wearing doesn't count.",
  NO_SEPARATE_TOP: "Hold a shirt beside you, front facing, with the collar and hem visible.",
  TOP_OVER_BODY: "Hold the shirt beside you so your torso stays visible.",
  MULTIPLE_TOPS: "Hold up one shirt at a time.",
  MOVE_BACK: "Step back so the whole shirt fits in the frame.",
  LOW_DETAIL: "Bring the shirt a little closer so its details show.",
  CROP_CONFLICT: "Hold the shirt a little further from your body.",
  MODEL_UNAVAILABLE: "Detection isn't available. Set the crops yourself or use two photos.",
  SOURCE_MISMATCH: "That result belongs to an earlier photo. Try again.",
};

const vis = (p) => (p ? p.visibility ?? 1 : 0);
const finiteBox = (b) =>
  b && [b.x, b.y, b.w, b.h, b.score].every(Number.isFinite) && b.w > 0 && b.h > 0;

/** Clamp a box to the frame, keeping whether the raw box touched or crossed an edge. */
export function clampBox(b, width, height, marginFraction = ONE_SHOT_CONFIG.edgeMarginFraction) {
  const mx = width * marginFraction;
  const my = height * marginFraction;
  const x0 = Math.max(0, b.x);
  const y0 = Math.max(0, b.y);
  const x1 = Math.min(width, b.x + b.w);
  const y1 = Math.min(height, b.y + b.h);
  const touchesEdge = b.x <= mx || b.y <= my || b.x + b.w >= width - mx || b.y + b.h >= height - my;
  return { ...b, x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0), touchesEdge };
}

/**
 * Protected head and torso regions in source pixels. The torso uses
 * shoulders and hips when reliable, otherwise a conservative estimate
 * below the shoulders. Arms are deliberately not included.
 */
export function protectedRegions(landmarks, width, height, cfg = ONE_SHOT_CONFIG) {
  const ls = landmarks[11];
  const rs = landmarks[12];
  const sw = Math.abs(ls.x - rs.x) * width;
  const m = sw * cfg.torsoMargin;
  const shoulderY = ((ls.y + rs.y) / 2) * height;
  const hips = [landmarks[23], landmarks[24]].filter((p) => vis(p) >= cfg.minVisibility);
  const xs = [ls.x, rs.x, ...hips.map((p) => p.x)].map((x) => x * width);
  const bottom = hips.length ? Math.max(...hips.map((p) => p.y * height)) + m : shoulderY + sw * 1.5;
  const tx0 = Math.max(0, Math.min(...xs) - m);
  const tx1 = Math.min(width, Math.max(...xs) + m);
  const ty0 = Math.max(0, shoulderY - m);
  const ty1 = Math.min(height, bottom);
  const torso = { x: tx0, y: ty0, w: tx1 - tx0, h: ty1 - ty0 };

  const facePts = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => landmarks[i]).filter((p) => vis(p) >= 0.3);
  const cx = ((ls.x + rs.x) / 2) * width;
  const headTopEstimate = shoulderY - sw * 1.05;
  let head;
  if (facePts.length >= 2) {
    const fx = facePts.map((p) => p.x * width);
    const fy = facePts.map((p) => p.y * height);
    const pad = sw * 0.22;
    const x0 = Math.max(0, Math.min(...fx) - pad);
    const x1 = Math.min(width, Math.max(...fx) + pad);
    const y0 = Math.max(0, Math.min(Math.min(...fy) - pad * 2.2, headTopEstimate));
    const y1 = Math.min(height, Math.max(...fy) + pad);
    head = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  } else {
    const hw = sw * 0.6;
    const y0 = Math.max(0, headTopEstimate);
    head = { x: Math.max(0, cx - hw / 2), y: y0, w: hw, h: Math.max(1, shoulderY - y0) };
  }
  return { torso, head, shoulderWidth: sw, centerX: cx, shoulderY, headTop: Math.max(0, headTopEstimate), hipsVisible: hips.length > 0 };
}

/** Classify every compatible apparel box relative to the protected regions. */
export function classifyCandidates(boxes, regions, width, height, cfg = ONE_SHOT_CONFIG) {
  const torsoArea = Math.max(1, area(regions.torso));
  const out = [];
  for (const raw of boxes || []) {
    if (!finiteBox(raw) || !UPPER_GARMENT_CLASSES.has(raw.classId) || raw.score < cfg.minScore) continue;
    const b = clampBox(raw, width, height, cfg.edgeMarginFraction);
    if (b.w <= 0 || b.h <= 0) continue;
    const it = intersection(b, regions.torso);
    const inTorso = it ? area(it) / area(b) : 0; // share of the candidate inside the torso
    const torsoCovered = it ? area(it) / torsoArea : 0; // share of the torso it covers
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const t = regions.torso;
    const centerInTorso = cx >= t.x && cx <= t.x + t.w && cy >= t.y && cy <= t.y + t.h;
    const overHead = Boolean(intersection(b, regions.head));
    let kind;
    if (centerInTorso && inTorso >= cfg.wornInsideTorso && !overHead) kind = "worn";
    else if (overHead || inTorso > cfg.maxGarmentInTorso || torsoCovered > cfg.maxTorsoCovered) kind = "over_body";
    else if (b.touchesEdge) kind = "clipped";
    else if (area(b) < cfg.minGarmentArea * width * height || Math.min(b.w, b.h) < cfg.minGarmentShortEdge) kind = "small";
    else kind = "separate";
    out.push({ ...b, kind, inTorso, torsoCovered, side: cx < regions.centerX ? "left" : "right" });
  }
  return out;
}

/** Merge near-duplicate compatible tops (shirt vs t-shirt labels on one item), keeping the best. */
function suppressDuplicates(cands, cfg) {
  const sorted = [...cands].sort((a, b) => b.score - a.score);
  const kept = [];
  for (const c of sorted) if (kept.every((k) => iou(k, c) < cfg.duplicateIou)) kept.push(c);
  return kept;
}

/**
 * Decide on one frozen frame.
 * Returns { status: "accept" | "reject", code, hint, regions?, garment?, candidates? }.
 */
export function selectPair({ poses, boxes, width, height, sourceId, observationSourceId }, cfg = ONE_SHOT_CONFIG) {
  const reject = (code, extra = {}) => ({ status: "reject", code, hint: REASONS[code], ...extra });
  if (observationSourceId !== undefined && observationSourceId !== sourceId) return reject("SOURCE_MISMATCH");
  if (!poses || !boxes) return reject("MODEL_UNAVAILABLE");

  const people = poses.filter((p) => p && vis(p[0]) >= cfg.presence && vis(p[11]) >= cfg.presence && vis(p[12]) >= cfg.presence);
  if (people.length === 0) return reject("NO_PERSON");
  if (people.length > 1) return reject("MULTIPLE_PEOPLE");
  const p = people[0];
  if ([0, 11, 12].some((i) => vis(p[i]) < cfg.minVisibility)) return reject("TORSO_UNCLEAR");

  const regions = protectedRegions(p, width, height, cfg);
  const candidates = suppressDuplicates(classifyCandidates(boxes, regions, width, height, cfg), cfg);
  const separate = candidates.filter((c) => c.kind === "separate");

  if (separate.length > 1) {
    const distinct = separate.some((a, i) => separate.some((b, j) => j > i && iou(a, b) < cfg.distinctIou));
    if (distinct) return reject("MULTIPLE_TOPS", { regions, candidates });
  }
  if (separate.length >= 1) {
    return { status: "accept", code: "ACCEPT", hint: REASONS.ACCEPT, regions, garment: separate[0], candidates };
  }
  const has = (k) => candidates.some((c) => c.kind === k);
  if (has("over_body")) return reject("TOP_OVER_BODY", { regions, candidates });
  if (has("clipped")) return reject("MOVE_BACK", { regions, candidates });
  if (has("small")) return reject("LOW_DETAIL", { regions, candidates });
  if (has("worn")) return reject("WORN_ONLY", { regions, candidates });
  return reject("NO_SEPARATE_TOP", { regions, candidates });
}
