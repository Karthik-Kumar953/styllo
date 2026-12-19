/**
 * One Shot crops from one frozen frame (source pixels, unmirrored). Pure.
 *
 * The portrait keeps space above the head, both shoulders and the upper
 * body; the shirt crop pads its box by ~8%. A separation line in the gap
 * between the protected body and the shirt keeps each crop out of the other.
 */
import { area, intersection } from "../auto/frameGeometry.js";
import { REASONS } from "./selectPair.js";

export const CROP_CONFIG = {
  garmentPadding: 0.08,
  personSideMargin: 0.35, // of shoulder width beyond each shoulder
  headroom: 0.2, // of shoulder width above the estimated head top
  waistBelowShoulders: 2.1, // of shoulder width when hips aren't visible
  minShortEdge: 120,
  maxOverlap: 0.1, // between the two crops, share of the smaller crop
  maxGarmentOnBody: 0.15, // share of the garment crop over the protected torso/head
};

const clampRect = (r, W, H) => {
  const x0 = Math.max(0, Math.min(W, r.x));
  const y0 = Math.max(0, Math.min(H, r.y));
  const x1 = Math.max(0, Math.min(W, r.x + r.w));
  const y1 = Math.max(0, Math.min(H, r.y + r.h));
  return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
};

/** Crops for an accepted decision, or a CROP_CONFLICT rejection. */
export function deriveCrops(decision, width, height, cfg = CROP_CONFIG) {
  const { regions, garment } = decision;
  const { torso, head, shoulderWidth: sw } = regions;
  const garmentOnRight = garment.x + garment.w / 2 > regions.centerX;

  // Body extent that must stay inside the portrait.
  const bodyLeft = Math.min(torso.x, head.x);
  const bodyRight = Math.max(torso.x + torso.w, head.x + head.w);
  // Gap between protected body and shirt; the separation line sits in its middle.
  const gap = garmentOnRight ? garment.x - bodyRight : bodyLeft - (garment.x + garment.w);
  if (gap <= 0) return { status: "reject", code: "CROP_CONFLICT", hint: REASONS.CROP_CONFLICT };
  const sep = garmentOnRight ? bodyRight + gap / 2 : bodyLeft - gap / 2;

  // Portrait: headroom above the head, shoulders with margin, down to the waist.
  const top = Math.max(0, Math.min(head.y, regions.headTop) - sw * cfg.headroom);
  const bottom = regions.hipsVisible ? torso.y + torso.h : regions.shoulderY + sw * cfg.waistBelowShoulders;
  let px0 = bodyLeft - sw * cfg.personSideMargin;
  let px1 = bodyRight + sw * cfg.personSideMargin;
  if (garmentOnRight) px1 = Math.min(px1, sep);
  else px0 = Math.max(px0, sep);
  const person = clampRect({ x: px0, y: top, w: px1 - px0, h: bottom - top }, width, height);

  // Shirt: padded box, constrained to the shirt's side of the line.
  const padX = garment.w * cfg.garmentPadding;
  const padY = garment.h * cfg.garmentPadding;
  let gx0 = garment.x - padX;
  let gx1 = garment.x + garment.w + padX;
  if (garmentOnRight) gx0 = Math.max(gx0, sep);
  else gx1 = Math.min(gx1, sep);
  const shirt = clampRect({ x: gx0, y: garment.y - padY, w: gx1 - gx0, h: garment.h + 2 * padY }, width, height);

  const check = validateCrops({ person, garment: shirt }, regions, width, height, cfg);
  if (!check.ok) return { status: "reject", code: "CROP_CONFLICT", hint: REASONS.CROP_CONFLICT, person, garment: shirt, problems: check.problems };
  return { status: "accept", person, garment: shirt, separation: sep, garmentSide: garmentOnRight ? "right" : "left" };
}

/**
 * Recheck crops (automatic or edited) before "Use both". `regions` may be
 * null for manual crops when detection failed; then only geometry is checked.
 */
export function validateCrops({ person, garment }, regions, width, height, cfg = CROP_CONFIG) {
  const problems = [];
  for (const [name, r] of [["person", person], ["garment", garment]]) {
    if (!r || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) {
      problems.push(`${name}_invalid`);
      continue;
    }
    if (r.x < 0 || r.y < 0 || r.x + r.w > width + 0.5 || r.y + r.h > height + 0.5) problems.push(`${name}_outside`);
    if (Math.min(r.w, r.h) < cfg.minShortEdge) problems.push(`${name}_too_small`);
  }
  if (problems.length) return { ok: false, problems };
  const ov = intersection(person, garment);
  if (ov && area(ov) / Math.min(area(person), area(garment)) > cfg.maxOverlap) problems.push("crops_overlap");
  if (regions) {
    for (const zone of [regions.torso, regions.head]) {
      const hit = intersection(garment, zone);
      if (hit && area(hit) / area(garment) > cfg.maxGarmentOnBody) problems.push("garment_on_body");
    }
    const headIn = intersection(person, regions.head);
    if (!headIn || area(headIn) / area(regions.head) < 0.85) problems.push("person_cuts_head");
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}

/**
 * Map a source rect to display pixels inside a contained (letterboxed),
 * optionally mirrored preview. Mirroring uses the transformed RIGHT edge.
 */
export function sourceToView(r, srcW, srcH, boxW, boxH, mirrored) {
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const offX = (boxW - srcW * scale) / 2;
  const offY = (boxH - srcH * scale) / 2;
  const x = mirrored ? srcW - (r.x + r.w) : r.x;
  return { x: offX + x * scale, y: offY + r.y * scale, w: r.w * scale, h: r.h * scale };
}

/** Inverse of sourceToView, for pointer edits. */
export function viewToSource(r, srcW, srcH, boxW, boxH, mirrored) {
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const offX = (boxW - srcW * scale) / 2;
  const offY = (boxH - srcH * scale) / 2;
  const w = r.w / scale;
  const h = r.h / scale;
  let x = (r.x - offX) / scale;
  if (mirrored) x = srcW - (x + w);
  return { x, y: (r.y - offY) / scale, w, h };
}

/** Clamp an edited crop into the frame with a minimum size, keeping it where the user put it. */
export function clampEdit(r, width, height, minEdge = 40) {
  const w = Math.min(width, Math.max(minEdge, r.w));
  const h = Math.min(height, Math.max(minEdge, r.h));
  const x = Math.min(width - w, Math.max(0, r.x));
  const y = Math.min(height - h, Math.max(0, r.y));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** Starting crops when detection failed: halves of the frame, clearly labelled manual. */
export function manualDefaultCrops(width, height, personSide = "left") {
  const half = Math.floor(width / 2);
  const left = { x: Math.round(width * 0.04), y: Math.round(height * 0.04), w: Math.round(half - width * 0.06), h: Math.round(height * 0.92) };
  const right = { x: half + Math.round(width * 0.02), y: Math.round(height * 0.04), w: Math.round(half - width * 0.06), h: Math.round(height * 0.92) };
  return personSide === "left" ? { person: left, garment: right } : { person: right, garment: left };
}
