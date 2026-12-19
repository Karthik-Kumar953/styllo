/**
 * Run BOTH detectors on one frozen frame (camera snapshot or uploaded
 * photo) using the shared M1c model instances, then decide and derive crops.
 * No video reads, no temporal state: a still is judged on its own.
 */
import { loadGarment, loadPose } from "../auto/autoEngine.js";
import { selectPair } from "./selectPair.js";
import { deriveCrops } from "./deriveCrops.js";

const POSE_MAX_EDGE = 1600; // pose input copy; landmarks are normalized so they map back exactly

function poseInput(canvas, width, height) {
  const scale = Math.min(1, POSE_MAX_EDGE / Math.max(width, height));
  if (scale === 1) return { input: canvas, release() {} };
  const c = document.createElement("canvas");
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
  return {
    input: c,
    release() {
      c.width = 0;
      c.height = 0;
    },
  };
}

/**
 * @returns {Promise<{ sourceId, decision, crops, observations }>}
 * `isCurrent()` lets the caller drop a result that belongs to an earlier attempt.
 */
export async function analyzeStill({ canvas, width, height, sourceId, isCurrent = () => true }) {
  const [pose, garment] = await Promise.all([loadPose(), loadGarment()]);
  if (!isCurrent()) return null;

  const copy = poseInput(canvas, width, height);
  let poses;
  try {
    poses = await pose.detectStill(copy.input); // IMAGE mode: no tracking carried over from other frames
  } finally {
    copy.release();
  }
  let boxes = await garment.detect(canvas, width, height);
  if (!isCurrent()) return null;

  let decision = selectPair({ poses, boxes, width, height, sourceId, observationSourceId: sourceId });

  // A wide frame shrunk to 640 px can lose a held shirt. One extra pass over
  // the free side of the SAME frame, mapped back to source pixels.
  if ((decision.code === "NO_SEPARATE_TOP" || decision.code === "LOW_DETAIL") && decision.regions && width > height * 1.15) {
    const t = decision.regions.torso;
    const leftFree = t.x;
    const rightFree = width - (t.x + t.w);
    const roi = rightFree >= leftFree ? { x: t.x + t.w, y: 0, w: rightFree, h: height } : { x: 0, y: 0, w: leftFree, h: height };
    if (roi.w > width * 0.25) {
      const extra = await garment.detect(canvas, width, height, roi);
      if (!isCurrent()) return null;
      boxes = [...boxes, ...extra];
      decision = selectPair({ poses, boxes, width, height, sourceId, observationSourceId: sourceId });
    }
  }

  let crops = null;
  if (decision.status === "accept") {
    crops = deriveCrops(decision, width, height);
    if (crops.status !== "accept") decision = { ...decision, status: "reject", code: crops.code, hint: crops.hint };
  }
  return { sourceId, decision, crops, observations: { poses, boxes } };
}
