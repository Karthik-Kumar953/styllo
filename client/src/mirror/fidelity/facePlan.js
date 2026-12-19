/**
 * Face-restore planning (pure). Turns two sets of FaceLandmarker landmarks
 * (normalized 0..1, 478 points per face) into either a reason to refuse or an
 * alignment plus the mask polygon. No pixels are touched here.
 */
import { evaluateAlignment } from "./similarity.js";
import { shrinkPolygon } from "./mask.js";

// MediaPipe face mesh topology (canonical indices).
export const FACE_POINTS = {
  rightEyeOuter: 33,
  rightEyeInner: 133,
  leftEyeInner: 362,
  leftEyeOuter: 263,
  nose: 1,
  mouthRight: 61,
  mouthLeft: 291,
};
// Extra points used for the expression check only (not for the transform fit).
export const EXPRESSION_POINTS = { lipUpper: 13, lipLower: 14 };

// FACEMESH_FACE_OVAL, in order around the face.
export const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132,
  93, 234, 127, 162, 21, 54, 103, 67, 109,
];

export const MIN_EYE_DISTANCE_PX = 28;
export const MASK_SHRINK = 0.9; // pull the oval in from the jaw, ears and hairline
export const MASK_TOP_BIAS = 0.12; // and push the forehead edge down off the hair

const toPx = (p, w, h) => [p.x * w, p.y * h];

export function facePointsPx(landmarks, width, height) {
  const pts = {};
  for (const [name, idx] of Object.entries(FACE_POINTS)) {
    const p = landmarks?.[idx];
    if (!p) return null;
    pts[name] = toPx(p, width, height);
  }
  for (const [name, idx] of Object.entries(EXPRESSION_POINTS)) {
    if (landmarks[idx]) pts[name] = toPx(landmarks[idx], width, height);
  }
  return pts;
}

export function faceOvalPx(landmarks, width, height) {
  const poly = [];
  for (const idx of FACE_OVAL) {
    const p = landmarks?.[idx];
    if (!p) return null;
    poly.push(toPx(p, width, height));
  }
  return poly;
}

/** Polygon (generated-image pixels) that bounds the blend: face skin only. */
export function blendPolygon(genLandmarks, width, height) {
  const oval = faceOvalPx(genLandmarks, width, height);
  return oval ? shrinkPolygon(oval, MASK_SHRINK, MASK_TOP_BIAS) : null;
}

/**
 * @param {{ orig: {faces: object[], width:number, height:number}, gen: {faces: object[], width:number, height:number} }} input
 *   faces: arrays of landmark arrays, one per detected face.
 * @returns {{ ok: boolean, code: string|null, reason: string|null, transform?: object, residual?: number|null,
 *             scale?: number|null, rotationDeg?: number|null, polygon?: number[][] }}
 */
export function planFaceRestore({ orig, gen }) {
  const no = (code, reason, extra = {}) => ({ ok: false, code, reason, ...extra });
  if (orig.faces.length === 0) return no("no_face_original", "No face was found in your original photo.");
  if (gen.faces.length === 0) return no("no_face_generated", "No face was found in the generated image.");
  if (orig.faces.length > 1) return no("multiple_faces_original", "More than one face was found in your original photo.");
  if (gen.faces.length > 1) return no("multiple_faces_generated", "More than one face was found in the generated image.");

  const po = facePointsPx(orig.faces[0], orig.width, orig.height);
  const pg = facePointsPx(gen.faces[0], gen.width, gen.height);
  if (!po || !pg) return no("bad_landmarks", "Face landmarks were incomplete.");

  const eye = Math.hypot(pg.rightEyeOuter[0] - pg.leftEyeOuter[0], pg.rightEyeOuter[1] - pg.leftEyeOuter[1]);
  if (eye < MIN_EYE_DISTANCE_PX) return no("face_too_small", "The face in the generated image is too small to restore.");

  const align = evaluateAlignment(po, pg);
  const detail = { residual: align.residual, scale: align.scale, rotationDeg: align.rotationDeg, yawDiff: align.yawDiff, pitchDiff: align.pitchDiff };
  if (!align.ok) return no(align.code, align.reason, detail);

  const polygon = blendPolygon(gen.faces[0], gen.width, gen.height);
  if (!polygon) return no("bad_landmarks", "Face outline landmarks were incomplete.", detail);
  return { ok: true, code: null, reason: null, transform: align.transform, polygon, ...detail };
}
