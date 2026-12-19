/**
 * Person + upper-body landmarks with MediaPipe Pose Landmarker Lite
 * (VIDEO mode, up to 2 poses so a second person can be rejected).
 * Loaded on demand; the module is never imported in Manual mode.
 */
import { ASSETS, AutoUnavailableError, fetchModelBytes } from "./modelAssets.js";

export async function createPersonDetector(signal) {
  const bytes = await fetchModelBytes(ASSETS.pose, signal);
  let vision;
  try {
    vision = await import("@mediapipe/tasks-vision");
  } catch (err) {
    throw new AutoUnavailableError("The pose runtime couldn't load.", err);
  }
  const fileset = await vision.FilesetResolver.forVisionTasks(ASSETS.mediapipeWasm());
  const options = (delegate) => ({
    baseOptions: { modelAssetBuffer: bytes, delegate },
    runningMode: "VIDEO",
    numPoses: 2,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  });

  let landmarker;
  try {
    landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options("GPU"));
  } catch {
    try {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options("CPU"));
    } catch (err) {
      throw new AutoUnavailableError("The pose model couldn't start in this browser.", err);
    }
  }

  let lastTs = 0;
  let mode = "VIDEO";
  let queue = Promise.resolve();
  return {
    /**
     * Live preview: landmarks for every pose in `source` (VIDEO mode, tracked
     * across frames). Returns null while a still is being analysed.
     */
    detect(source, nowMs) {
      if (mode !== "VIDEO") return null;
      const ts = Math.max(lastTs + 1, Math.round(nowMs)); // strictly increasing
      lastTs = ts;
      const result = landmarker.detectForVideo(source, ts);
      return result?.landmarks ?? [];
    },
    /**
     * One independent still (frozen frame or upload): IMAGE mode on the same
     * instance, so no tracking state from earlier frames can leak in.
     * Serialized; the landmarker returns to VIDEO mode afterwards.
     */
    detectStill(source) {
      const run = async () => {
        mode = "IMAGE";
        try {
          await landmarker.setOptions({ runningMode: "IMAGE" });
          return landmarker.detect(source)?.landmarks ?? [];
        } finally {
          await landmarker.setOptions({ runningMode: "VIDEO" });
          mode = "VIDEO";
        }
      };
      const next = queue.then(run, run);
      queue = next.catch(() => {});
      return next;
    },
    close() {
      try {
        landmarker.close();
      } catch {
        /* already closed */
      }
    },
  };
}
