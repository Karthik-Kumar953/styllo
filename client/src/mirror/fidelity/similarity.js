/**
 * 2-D similarity transform (uniform scale + rotation + translation) fitted
 * from corresponding points by least squares (Umeyama, 1991), plus the
 * sanity checks used to decide whether a face may be restored. Pure.
 *
 * Maps points in the source space (original photo) onto the target space
 * (generated image): target ≈ s·R·source + t.
 */

/** @returns {{ a:number, b:number, tx:number, ty:number, scale:number, rotationDeg:number }}
 *  x' = a·x − b·y + tx, y' = b·x + a·y + ty  (a = s·cosθ, b = s·sinθ) */
export function fitSimilarity(src, dst) {
  const n = src.length;
  if (n < 2 || dst.length !== n) throw new Error("fitSimilarity needs at least two matching point pairs");
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1];
  }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx;
    const py = src[i][1] - sy;
    const qx = dst[i][0] - dx;
    const qy = dst[i][1] - dy;
    num1 += px * qx + py * qy; // Σ p·q
    num2 += px * qy - py * qx; // Σ p×q
    den += px * px + py * py;
  }
  if (den < 1e-12) throw new Error("Source points are degenerate");
  const a = num1 / den;
  const b = num2 / den;
  return {
    a,
    b,
    tx: dx - (a * sx - b * sy),
    ty: dy - (b * sx + a * sy),
    scale: Math.hypot(a, b),
    rotationDeg: (Math.atan2(b, a) * 180) / Math.PI,
  };
}

export function applySimilarity(t, [x, y]) {
  return [t.a * x - t.b * y + t.tx, t.b * x + t.a * y + t.ty];
}

/** Canvas setTransform(a, b, c, d, e, f) arguments for the same mapping. */
export function toCanvasMatrix(t) {
  return [t.a, t.b, -t.b, t.a, t.tx, t.ty];
}

/** Root-mean-square distance between mapped source points and targets. */
export function residualRms(t, src, dst) {
  let s = 0;
  for (let i = 0; i < src.length; i++) {
    const [x, y] = applySimilarity(t, src[i]);
    s += (x - dst[i][0]) ** 2 + (y - dst[i][1]) ** 2;
  }
  return Math.sqrt(s / src.length);
}

export const ALIGN_LIMITS = {
  /** RMS residual as a fraction of the target inter-ocular distance. */
  maxResidual: 0.06,
  minScale: 0.25,
  maxScale: 2.5, // upscaling the original face more than this would insert a blurry face
  maxRotationDeg: 25,
  /** Difference in the yaw / pitch proxies between the two faces. */
  maxYawDiff: 0.12,
  maxPitchDiff: 0.15,
  /** Expression: mouth opening and width relative to inter-ocular distance. */
  maxMouthOpenDiff: 0.06,
  maxMouthWidthDiff: 0.1,
};

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/**
 * Cheap head-pose proxies from five stable points (all [x, y] in one space):
 *   yaw   ≈ asymmetry of nose distance to the outer eye corners
 *   pitch ≈ nose-to-mouth drop relative to the eye-to-nose drop
 */
export function poseProxies({ rightEyeOuter, leftEyeOuter, nose, mouthLeft, mouthRight }) {
  const dr = dist(nose, rightEyeOuter);
  const dl = dist(nose, leftEyeOuter);
  const yaw = (dl - dr) / (dl + dr || 1);
  const eyeMid = [(rightEyeOuter[0] + leftEyeOuter[0]) / 2, (rightEyeOuter[1] + leftEyeOuter[1]) / 2];
  const mouthMid = [(mouthLeft[0] + mouthRight[0]) / 2, (mouthLeft[1] + mouthRight[1]) / 2];
  const upper = dist(eyeMid, nose);
  const lower = dist(nose, mouthMid);
  const pitch = lower / (upper + lower || 1);
  return { yaw, pitch };
}

/**
 * Decide whether `orig` (original photo points) can be aligned to `gen`
 * (generated image points). Both are named point sets (see KEY_POINTS).
 * @returns {{ ok: boolean, reason: string|null, code: string|null, transform: object|null,
 *             residual: number|null, scale: number|null, rotationDeg: number|null, yawDiff: number|null, pitchDiff: number|null }}
 */
export function evaluateAlignment(orig, gen, limits = ALIGN_LIMITS) {
  const names = ["rightEyeOuter", "rightEyeInner", "leftEyeInner", "leftEyeOuter", "nose", "mouthRight", "mouthLeft"];
  const src = names.map((k) => orig[k]);
  const dst = names.map((k) => gen[k]);
  const fail = (code, reason, extra = {}) => ({
    ok: false, code, reason, transform: null, residual: null, scale: null, rotationDeg: null, yawDiff: null, pitchDiff: null, ...extra,
  });
  if ([...src, ...dst].some((p) => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) {
    return fail("bad_landmarks", "Face landmarks were incomplete.");
  }
  let t;
  try {
    t = fitSimilarity(src, dst);
  } catch {
    return fail("degenerate", "The face points were degenerate.");
  }
  const interOcular = dist(gen.rightEyeOuter, gen.leftEyeOuter);
  if (interOcular < 1) return fail("degenerate", "The generated face is too small to align.");
  const residual = residualRms(t, src, dst) / interOcular;
  const base = { transform: t, residual, scale: t.scale, rotationDeg: t.rotationDeg };

  if (t.scale < limits.minScale || t.scale > limits.maxScale) {
    return fail("scale", "The two faces differ too much in size to align safely.", base);
  }
  if (Math.abs(t.rotationDeg) > limits.maxRotationDeg) {
    return fail("rotation", "The head is tilted too differently between the two photos.", base);
  }
  const po = poseProxies(orig);
  const pg = poseProxies(gen);
  const yawDiff = Math.abs(po.yaw - pg.yaw);
  const pitchDiff = Math.abs(po.pitch - pg.pitch);
  const withPose = { ...base, yawDiff, pitchDiff };
  if (yawDiff > limits.maxYawDiff || pitchDiff > limits.maxPitchDiff) {
    return fail("pose", "The head is turned or tilted differently in the two photos, so the faces don't line up.", withPose);
  }
  if (orig.lipUpper && orig.lipLower && gen.lipUpper && gen.lipLower) {
    const ioO = dist(orig.rightEyeOuter, orig.leftEyeOuter) || 1;
    const open = Math.abs(dist(orig.lipUpper, orig.lipLower) / ioO - dist(gen.lipUpper, gen.lipLower) / interOcular);
    const width = Math.abs(dist(orig.mouthRight, orig.mouthLeft) / ioO - dist(gen.mouthRight, gen.mouthLeft) / interOcular);
    if (open > limits.maxMouthOpenDiff || width > limits.maxMouthWidthDiff) {
      return fail("expression", "The expression differs (mouth open or smiling differently), so the faces wouldn't match.", withPose);
    }
  }
  if (residual > limits.maxResidual) {
    return fail("residual", "The facial features don't line up closely enough (different expression or angle).", withPose);
  }
  return { ok: true, code: null, reason: null, ...withPose };
}
