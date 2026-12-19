/**
 * Pure geometry for Auto capture. All rectangles are { x, y, w, h } in
 * source-frame pixels unless named otherwise. "Display" space is what the
 * shopper sees: the live preview is mirrored, the source frame is not.
 */

export const area = (r) => Math.max(0, r.w) * Math.max(0, r.h);

export function intersection(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

export function iou(a, b) {
  const i = intersection(a, b);
  if (!i) return 0;
  const inter = area(i);
  return inter / (area(a) + area(b) - inter);
}

/** Share of `inner` that lies inside `outer` (0..1). */
export function insideFraction(inner, outer) {
  const i = intersection(inner, outer);
  return i ? area(i) / Math.max(1e-9, area(inner)) : 0;
}

/** Flip a rectangle horizontally within a frame of `frameWidth`. */
export function mirrorRect(r, frameWidth) {
  return { x: frameWidth - r.x - r.w, y: r.y, w: r.w, h: r.h };
}

/** Rect as drawn over a preview that is (or isn't) mirrored. */
export function sourceToDisplay(r, frameWidth, mirrored) {
  return mirrored ? mirrorRect(r, frameWidth) : { ...r };
}
export const displayToSource = sourceToDisplay; // mirroring is its own inverse

/**
 * Garment guide on the side of the screen the shopper chose ("left" or
 * "right" as they see it). Returned in display and source coordinates.
 */
export function garmentGuide(side, frameWidth, frameHeight, mirrored, opts = {}) {
  const wFrac = opts.widthFraction ?? 0.36;
  const hFrac = opts.heightFraction ?? 0.78;
  const margin = opts.marginFraction ?? 0.04;
  const w = Math.round(frameWidth * wFrac);
  const h = Math.round(frameHeight * hFrac);
  const y = Math.round((frameHeight - h) / 2);
  const x = side === "left" ? Math.round(frameWidth * margin) : Math.round(frameWidth * (1 - margin) - w);
  const display = { x, y, w, h };
  return { display, source: displayToSource(display, frameWidth, mirrored) };
}

/** Expand by `fraction` of the box size on every side; reports clipping at the frame edge. */
export function padRect(r, fraction, frameWidth, frameHeight) {
  const px = r.w * fraction;
  const py = r.h * fraction;
  const raw = { x: r.x - px, y: r.y - py, w: r.w + 2 * px, h: r.h + 2 * py };
  const x0 = Math.max(0, raw.x);
  const y0 = Math.max(0, raw.y);
  const x1 = Math.min(frameWidth, raw.x + raw.w);
  const y1 = Math.min(frameHeight, raw.y + raw.h);
  const rect = { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
  return { rect, clipped: x0 > raw.x || y0 > raw.y || x1 < raw.x + raw.w || y1 < raw.y + raw.h };
}

/** Letterbox parameters to fit a frame into a square model input. */
export function letterbox(srcW, srcH, size) {
  const scale = Math.min(size / srcW, size / srcH);
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);
  return { scale, padX: Math.floor((size - w) / 2), padY: Math.floor((size - h) / 2), w, h, size };
}

/** Undo letterboxing: model-input pixels → source pixels (clamped). */
export function unletterbox(r, lb, srcW, srcH) {
  const x0 = Math.min(srcW, Math.max(0, (r.x - lb.padX) / lb.scale));
  const y0 = Math.min(srcH, Math.max(0, (r.y - lb.padY) / lb.scale));
  const x1 = Math.min(srcW, Math.max(0, (r.x + r.w - lb.padX) / lb.scale));
  const y1 = Math.min(srcH, Math.max(0, (r.y + r.h - lb.padY) / lb.scale));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const vis = (p) => (p ? p.visibility ?? 1 : 0);

/**
 * Torso region from pose landmarks (normalized 0..1), in source pixels.
 * Uses hips when visible, otherwise extends below the shoulders.
 */
export function torsoRect(landmarks, frameWidth, frameHeight) {
  const ls = landmarks[11];
  const rs = landmarks[12];
  if (!ls || !rs) return null;
  const sw = Math.abs(ls.x - rs.x);
  const hips = [landmarks[23], landmarks[24]].filter((p) => vis(p) >= 0.5);
  const xs = [ls.x, rs.x, ...hips.map((p) => p.x)];
  const shoulderY = (ls.y + rs.y) / 2;
  const bottom = hips.length ? Math.max(...hips.map((p) => p.y)) + sw * 0.15 : shoulderY + sw * 1.6;
  const x0 = Math.max(0, Math.min(...xs) - sw * 0.2);
  const x1 = Math.min(1, Math.max(...xs) + sw * 0.2);
  const y0 = Math.max(0, shoulderY - sw * 0.15);
  const y1 = Math.min(1, bottom);
  return { x: x0 * frameWidth, y: y0 * frameHeight, w: (x1 - x0) * frameWidth, h: (y1 - y0) * frameHeight };
}

/** Face region from nose, eyes and ears (normalized landmarks), in source pixels. */
export function faceRect(landmarks, frameWidth, frameHeight) {
  const pts = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => landmarks[i]).filter((p) => vis(p) >= 0.3);
  if (pts.length < 2) return null;
  const sw = landmarks[11] && landmarks[12] ? Math.abs(landmarks[11].x - landmarks[12].x) : 0.2;
  const pad = sw * 0.25;
  const x0 = Math.max(0, Math.min(...pts.map((p) => p.x)) - pad);
  const x1 = Math.min(1, Math.max(...pts.map((p) => p.x)) + pad);
  const y0 = Math.max(0, Math.min(...pts.map((p) => p.y)) - pad * 1.6);
  const y1 = Math.min(1, Math.max(...pts.map((p) => p.y)) + pad);
  return { x: x0 * frameWidth, y: y0 * frameHeight, w: (x1 - x0) * frameWidth, h: (y1 - y0) * frameHeight };
}
