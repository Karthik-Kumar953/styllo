/**
 * One shared Auto engine per page: the pose detector always, the garment
 * detector only once the shirt step needs it. Created on first opt-in and
 * released when Auto is turned off or Mirror closes, so repeated entry never
 * stacks workers or models.
 */
let pose = null; // Promise<detector>
let garment = null; // Promise<detector>
let controller = null;

export function loadPose() {
  if (!pose) {
    controller ??= new AbortController();
    pose = import("./personDetector.js").then((m) => m.createPersonDetector(controller.signal));
    pose.catch(() => {
      pose = null; // allow a later retry
    });
  }
  return pose;
}

export function loadGarment() {
  if (!garment) {
    controller ??= new AbortController();
    garment = import("./garmentDetector.js").then((m) => m.createGarmentDetector(controller.signal));
    garment.catch(() => {
      garment = null;
    });
  }
  return garment;
}

export function releaseAutoEngine() {
  controller?.abort();
  controller = null;
  const p = pose;
  const g = garment;
  pose = null;
  garment = null;
  p?.then((d) => d.close(), () => {});
  g?.then((d) => d.dispose(), () => {});
}

/** For tests and diagnostics. */
export function autoEngineLoaded() {
  return { pose: Boolean(pose), garment: Boolean(garment) };
}
