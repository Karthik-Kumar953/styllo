/**
 * Where the shirt is in a generated image, from MediaPipe pose landmarks
 * (normalized 0..1). Returns a conservative INNER region: it avoids the neck,
 * arms and background so the colour and pattern checks see mostly fabric.
 */
const vis = (p) => (p && typeof p.visibility === "number" ? p.visibility : p ? 1 : 0);

/**
 * @returns {{ ok: true, rect: {x,y,w,h} } | { ok: false, code: string, reason: string }}
 */
export function innerTorsoRect(landmarks, width, height) {
  const ls = landmarks?.[11];
  const rs = landmarks?.[12];
  if (!ls || !rs || vis(ls) < 0.5 || vis(rs) < 0.5) {
    return { ok: false, code: "no_shoulders", reason: "Couldn't find both shoulders, so the shirt area is unknown." };
  }
  const sw = Math.abs(ls.x - rs.x);
  if (sw < 0.08) return { ok: false, code: "turned", reason: "The body is too small or turned to locate the shirt reliably." };
  const shoulderY = (ls.y + rs.y) / 2;
  const hips = [landmarks[23], landmarks[24]].filter((p) => vis(p) >= 0.5);
  const hipY = hips.length ? hips.reduce((s, p) => s + p.y, 0) / hips.length : shoulderY + sw * 1.5;
  if (hipY - shoulderY < sw * 0.5) return { ok: false, code: "odd_pose", reason: "The pose doesn't look like an upright torso." };
  const cx = (ls.x + rs.x) / 2;
  const halfW = sw * 0.32; // inside the shoulder line, clear of the sleeves
  const y0 = shoulderY + (hipY - shoulderY) * 0.22;
  const y1 = shoulderY + (hipY - shoulderY) * 0.82;
  const x0 = Math.max(0, cx - halfW);
  const x1 = Math.min(1, cx + halfW);
  const rect = { x: x0 * width, y: Math.max(0, y0) * height, w: (x1 - x0) * width, h: (Math.min(1, y1) - Math.max(0, y0)) * height };
  if (rect.w < 8 || rect.h < 8) return { ok: false, code: "too_small", reason: "The shirt area is too small to analyse." };
  return { ok: true, rect };
}
