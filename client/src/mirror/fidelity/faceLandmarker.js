/**
 * MediaPipe Face Landmarker, IMAGE mode. Loaded lazily, only when the shopper
 * asks to restore face detail, and released with the result screen. Own
 * instance: the shared pose model is never reconfigured.
 */
import { ASSETS, AutoUnavailableError, fetchModelBytes } from "../auto/modelAssets.js";

let landmarker = null; // Promise<{ detect(canvas) -> landmark arrays, close() }>
let controller = null;

export function loadFaceLandmarker() {
  if (!landmarker) {
    controller = new AbortController();
    landmarker = create(controller.signal);
    landmarker.catch(() => {
      landmarker = null; // allow a retry
    });
  }
  return landmarker;
}

async function create(signal) {
  const bytes = await fetchModelBytes(ASSETS.face, signal);
  let vision;
  try {
    vision = await import("@mediapipe/tasks-vision");
  } catch (err) {
    throw new AutoUnavailableError("The face runtime couldn't load.", err);
  }
  const fileset = await vision.FilesetResolver.forVisionTasks(ASSETS.mediapipeWasm());
  const options = (delegate) => ({
    baseOptions: { modelAssetBuffer: bytes, delegate },
    runningMode: "IMAGE",
    numFaces: 2, // a second face must be detected so it can be refused
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false,
  });
  let lm;
  try {
    lm = await vision.FaceLandmarker.createFromOptions(fileset, options("GPU"));
  } catch {
    try {
      lm = await vision.FaceLandmarker.createFromOptions(fileset, options("CPU"));
    } catch (err) {
      throw new AutoUnavailableError("The face model couldn't start in this browser.", err);
    }
  }
  return {
    detect: (canvas) => lm.detect(canvas)?.faceLandmarks ?? [],
    close() {
      try {
        lm.close();
      } catch {
        /* already closed */
      }
    },
  };
}

export function releaseFaceLandmarker() {
  controller?.abort();
  controller = null;
  const p = landmarker;
  landmarker = null;
  p?.then((d) => d.close(), () => {});
}
