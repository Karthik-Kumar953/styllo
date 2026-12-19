/**
 * Auto capture decisions. Pure and clock-injected: every function takes
 * timestamps from the caller, so tests drive them with synthetic samples.
 *
 *   evaluatePerson(poses)               → is this one well-framed person?
 *   evaluateGarment({...})              → is there one new shirt in the guide?
 *   autoReducer(state, event)           → stability, arming, countdown, fire once
 */
import { area, faceRect, insideFraction, intersection, iou, padRect, torsoRect } from "./frameGeometry.js";

export const AUTO_CONFIG = {
  minVisibility: 0.6,
  lowLightVisibility: 0.3,
  shoulderMin: 0.18,
  shoulderMax: 0.65,
  centerTolerance: 0.17,
  minHeadMargin: 0.02,
  minBelowShoulders: 0.28,
  personMotion: 0.06, // landmark shift per sample, relative to shoulder width
  garmentScore: 0.5,
  garmentInsideGuide: 0.8,
  garmentPlausibleInGuide: 0.4,
  garmentMinArea: 0.12, // of the frame
  garmentMaxTorsoOverlap: 0.2,
  garmentStableIou: 0.7,
  cropPadding: 0.1,
  stableMs: 1000,
  minStableSamples: 3,
  armMs: 800,
  minArmSamples: 3,
  countdownMs: 3000,
  maxGapMs: 1500, // longer without a fresh sample = stale
};

const vis = (p) => (p ? p.visibility ?? 1 : 0);

export const HINTS = {
  no_person: "Step into view so your head and shoulders show.",
  multiple: "Only one person in the frame, please.",
  low_light: "Face the light so Mirror can see you clearly.",
  too_far: "Move a little closer.",
  too_close: "Step back a little.",
  off_center: "Move to the middle of the frame.",
  head_clipped: "Step back or tilt the screen so your whole head fits.",
  moving: "Hold still.",
  g_no_person: "Stay in view so Mirror can tell the shirt apart from what you're wearing.",
  g_empty: "Hold up one shirt inside the guide, away from your body.",
  g_lower_first: "Lower the shirt, then bring it back into the guide.",
  g_multiple: "Hold up one shirt at a time.",
  g_partly_outside: "Move the shirt fully into the guide.",
  g_overlaps_body: "Hold the shirt further from your body.",
  g_too_small: "Bring the shirt a little closer.",
  g_edge: "Keep the collar, sleeves and hem away from the edge.",
  g_face: "Hold the shirt away from your face.",
  g_moving: "Hold the shirt still.",
};

/** One reliable, well-framed person. `poses` are MediaPipe landmark arrays (normalized). */
export function evaluatePerson(poses, cfg = AUTO_CONFIG) {
  const present = (p) => vis(p[0]) >= 0.4 && vis(p[11]) >= 0.4 && vis(p[12]) >= 0.4;
  const reliable = (poses || []).filter(present);
  if (reliable.length === 0) return { ok: false, code: "no_person", hint: HINTS.no_person };
  if (reliable.length > 1) return { ok: false, code: "multiple", hint: HINTS.multiple };
  const p = reliable[0];
  const key = [0, 2, 5, 11, 12].map((i) => p[i]);
  if (key.some((k) => vis(k) < cfg.minVisibility)) {
    const dim = key.every((k) => vis(k) >= cfg.lowLightVisibility);
    return { ok: false, code: dim ? "low_light" : "no_person", hint: dim ? HINTS.low_light : HINTS.no_person };
  }
  if (key.some((k) => k.x < 0.02 || k.x > 0.98)) return { ok: false, code: "off_center", hint: HINTS.off_center };

  const shoulderW = Math.abs(p[11].x - p[12].x);
  const shoulderY = (p[11].y + p[12].y) / 2;
  const eyeY = Math.min(p[2].y, p[5].y);
  if (shoulderW > cfg.shoulderMax) return { ok: false, code: "too_close", hint: HINTS.too_close };
  if (shoulderW < cfg.shoulderMin) return { ok: false, code: "too_far", hint: HINTS.too_far };
  const midX = (p[11].x + p[12].x) / 2;
  if (Math.abs(midX - 0.5) > cfg.centerTolerance) return { ok: false, code: "off_center", hint: HINTS.off_center };
  const headTop = eyeY - 0.75 * Math.max(0.01, shoulderY - eyeY);
  if (headTop < cfg.minHeadMargin) return { ok: false, code: "head_clipped", hint: HINTS.head_clipped };
  if (1 - shoulderY < cfg.minBelowShoulders) return { ok: false, code: "too_close", hint: HINTS.too_close };

  return {
    ok: true,
    code: "ready",
    hint: "Hold still.",
    signature: { points: [p[0], p[11], p[12]].map(({ x, y }) => ({ x, y })), scale: shoulderW },
  };
}

/**
 * One newly presented upper garment inside the guide, clear of the torso and face.
 * `detections` are apparel boxes in source pixels; `pose` is the same frame's landmarks.
 */
export function evaluateGarment({ detections, pose, frame, guide }, cfg = AUTO_CONFIG) {
  const plausible = (detections || []).filter(
    (d) => d.score >= cfg.garmentScore && insideFraction(d, guide) >= cfg.garmentPlausibleInGuide,
  );
  const guideEmpty = plausible.length === 0;
  if (!pose) return { ok: false, code: "g_no_person", hint: HINTS.g_no_person, guideEmpty, personMissing: true };
  if (guideEmpty) return { ok: false, code: "g_empty", hint: HINTS.g_empty, guideEmpty };
  if (plausible.length > 1) return { ok: false, code: "g_multiple", hint: HINTS.g_multiple, guideEmpty };

  const c = plausible[0];
  const fail = (code) => ({ ok: false, code, hint: HINTS[code], guideEmpty, box: c });
  if (insideFraction(c, guide) < cfg.garmentInsideGuide) return fail("g_partly_outside");
  const torso = torsoRect(pose, frame.w, frame.h);
  if (torso) {
    const overlap = intersection(c, torso);
    if (overlap && area(overlap) / area(c) > cfg.garmentMaxTorsoOverlap) return fail("g_overlaps_body");
  }
  if (area(c) < cfg.garmentMinArea * frame.w * frame.h) return fail("g_too_small");
  const { rect: crop, clipped } = padRect(c, cfg.cropPadding, frame.w, frame.h);
  if (clipped) return fail("g_edge");
  const face = faceRect(pose, frame.w, frame.h);
  if (face && intersection(crop, face)) return fail("g_face");

  return { ok: true, code: "ready", hint: HINTS.g_moving, guideEmpty, box: c, crop, signature: { box: c } };
}

/* ── State machine ─────────────────────────────────────────────── */

export function createAutoState(stage = "person") {
  return {
    status: "off", // off | loading | unavailable | searching | stabilizing | countdown | captured | paused
    stage,
    armed: stage === "person",
    emptySince: null,
    emptyCount: 0,
    stableSince: null,
    stableCount: 0,
    last: null, // last ok signature
    lastT: null,
    countdownEndsAt: null,
    firedAt: null,
    code: null,
    hint: null,
    reason: null,
  };
}

function resetTracking(state, extra = {}) {
  return { ...state, stableSince: null, stableCount: 0, last: null, countdownEndsAt: null, ...extra };
}

function moved(stage, prev, next, cfg) {
  if (!prev) return false;
  if (stage === "garment") return iou(prev.box, next.box) < cfg.garmentStableIou;
  // One Shot: the person AND the held shirt must both stay still.
  if (stage === "oneShot" && iou(prev.box, next.box) < cfg.garmentStableIou) return true;
  const scale = Math.max(0.01, next.scale);
  const shift = next.points.reduce((sum, p, i) => sum + Math.hypot(p.x - prev.points[i].x, p.y - prev.points[i].y), 0) / next.points.length;
  return shift / scale > cfg.personMotion;
}

const ACTIVE = new Set(["searching", "stabilizing", "countdown"]);

export function autoReducer(state, event, cfg = AUTO_CONFIG) {
  switch (event.type) {
    case "ENABLE":
      return { ...createAutoState(event.stage ?? state.stage), status: "loading" };
    case "READY":
      return state.status === "loading" ? { ...resetTracking(state), status: "searching", hint: null } : state;
    case "UNAVAILABLE":
      return { ...createAutoState(state.stage), status: "unavailable", reason: event.reason };
    case "DISABLE":
      return createAutoState(state.stage);
    case "PAUSE":
      if (!ACTIVE.has(state.status) && state.status !== "loading") return state;
      return { ...resetTracking(state), status: "paused", armed: state.stage === "person", emptySince: null, emptyCount: 0 };
    case "RESUME":
    case "RESET":
      if (state.status === "off" || state.status === "unavailable" || state.status === "loading") return state;
      // A retake or resume always needs a fresh arming baseline for the shirt.
      return {
        ...createAutoState(event.stage ?? state.stage),
        status: "searching",
        lastT: state.lastT,
      };

    case "TICK": {
      if ((state.status === "stabilizing" || state.status === "countdown") && state.lastT !== null && event.t - state.lastT > cfg.maxGapMs) {
        return { ...resetTracking(state), status: "searching", code: "stale", hint: "Checking the camera…" };
      }
      return state;
    }

    case "SAMPLE": {
      if (!ACTIVE.has(state.status)) return state;
      const { t, result } = event;
      if (state.lastT !== null && t <= state.lastT) return state; // stale or duplicate frame
      let s = { ...state, lastT: t };
      if (state.lastT !== null && t - state.lastT > cfg.maxGapMs) s = resetTracking(s); // gap: start over

      // Garment arming: the guide must be seen empty first, so a shirt that's
      // already there (or the one being worn) never triggers by itself.
      if (s.stage === "garment" && !s.armed) {
        if (result.guideEmpty && !result.personMissing) {
          const emptySince = s.emptySince ?? t;
          const emptyCount = s.emptyCount + 1;
          const armed = emptyCount >= cfg.minArmSamples && t - emptySince >= cfg.armMs;
          return { ...s, status: "searching", emptySince, emptyCount, armed, code: armed ? "armed" : "arming", hint: armed ? HINTS.g_empty : "Keep the guide empty for a moment…" };
        }
        return {
          ...s,
          status: "searching",
          emptySince: null,
          emptyCount: 0,
          code: result.personMissing ? "g_no_person" : "g_lower_first",
          hint: result.personMissing ? HINTS.g_no_person : HINTS.g_lower_first,
        };
      }

      if (!result.ok) {
        return { ...resetTracking(s), status: "searching", code: result.code, hint: result.hint };
      }

      if (moved(s.stage, s.last, result.signature, cfg)) {
        return {
          ...resetTracking(s),
          status: "stabilizing",
          stableSince: t,
          stableCount: 1,
          last: result.signature,
          code: "moving",
          hint: s.stage === "garment" ? HINTS.g_moving : HINTS.moving,
        };
      }

      const stableSince = s.stableSince ?? t;
      const stableCount = s.stableCount + 1;
      s = { ...s, stableSince, stableCount, last: result.signature, code: "ready", hint: result.hint };

      if (s.status === "countdown") {
        // Fire exactly once, on a fresh, still-valid sample at or after zero.
        if (t >= s.countdownEndsAt) return { ...s, status: "captured", firedAt: t };
        return s;
      }
      if (stableCount >= cfg.minStableSamples && t - stableSince >= cfg.stableMs) {
        return { ...s, status: "countdown", countdownEndsAt: t + cfg.countdownMs };
      }
      return { ...s, status: "stabilizing" };
    }

    default:
      return state;
  }
}

/** 0..1 progress toward a stable view, for the progress ring. */
export function stabilityProgress(state, now, cfg = AUTO_CONFIG) {
  if (state.status !== "stabilizing" || state.stableSince === null) return 0;
  return Math.min(1, (now - state.stableSince) / cfg.stableMs);
}
