/**
 * Remembers which Files came from the live camera capture so the API call can
 * send mode: "live-capture" instead of "photo". A WeakSet keeps this out of
 * App state and the File objects themselves.
 */
const liveFiles = new WeakSet();

export function markLiveCapture(file) {
  if (file && typeof file === "object") liveFiles.add(file);
  return file;
}

export function getCaptureMode(file) {
  return file && liveFiles.has(file) ? "live-capture" : "photo";
}
