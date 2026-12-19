/**
 * Local model assets for Auto capture (see public/mirror-models/README.md).
 * Fetched only after the shopper opts into Auto; verified before use so a
 * missing file (HTML fallback page, Git LFS pointer, wrong size) fails
 * clearly instead of half-loading.
 */

/** Rollback switch: build with VITE_MIRROR_AUTO=false to hide Auto and skip all model code. */
export const AUTO_FEATURE_ENABLED = import.meta.env.VITE_MIRROR_AUTO !== "false";
/** One Shot needs the same local models, so the global ML switch above also disables it. */
export const ONE_SHOT_FEATURE_ENABLED = AUTO_FEATURE_ENABLED && import.meta.env.VITE_MIRROR_ONE_SHOT !== "false";

const base = () => new URL("/mirror-models/", window.location.origin).href;

export const ASSETS = {
  mediapipeWasm: () => new URL("mediapipe", base()).href,
  ortWasm: () => base() + "ort/",
  pose: { path: "pose_landmarker_lite.task", size: 5_777_746, kind: "zip" },
  // M1e: loaded only when the shopper asks for a fidelity check
  face: { path: "face_landmarker.task", size: 3_758_596, kind: "zip" },
  garment: { path: "yolov8n-fashionpedia-1.onnx", size: 12_273_953, kind: "onnx" },
};

export class AutoUnavailableError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "AutoUnavailableError";
    this.cause = cause;
  }
}

const SETUP_HINT = "Auto capture's models aren't installed here. Run npm run setup:mirror-models in client/, then reload.";

export async function fetchModelBytes(asset, signal) {
  let res;
  try {
    res = await fetch(base() + asset.path, { signal, cache: "force-cache" });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new AutoUnavailableError(SETUP_HINT, err);
  }
  const type = res.headers.get("content-type") || "";
  if (!res.ok || type.includes("text/html")) throw new AutoUnavailableError(SETUP_HINT);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const head = new TextDecoder().decode(bytes.subarray(0, 40));
  if (head.startsWith("version https://git-lfs") || /^\s*</.test(head)) throw new AutoUnavailableError(SETUP_HINT);
  if (bytes.length !== asset.size) {
    throw new AutoUnavailableError(`${asset.path} has an unexpected size. Run npm run setup:mirror-models again.`);
  }
  if (asset.kind === "onnx" && bytes[0] !== 0x08) throw new AutoUnavailableError(`${asset.path} isn't an ONNX model.`);
  return bytes;
}
