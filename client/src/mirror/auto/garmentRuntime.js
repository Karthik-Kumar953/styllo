/**
 * ONNX Runtime session for the apparel detector. Shared by the Web Worker
 * and the main-thread fallback so both behave identically.
 */
import { decodeYolo, rgbaToNchw } from "./yolo.js";

export async function createGarmentSession(ort, modelBytes, wasmPaths) {
  ort.env.wasm.wasmPaths = wasmPaths;
  ort.env.wasm.numThreads = 1; // no cross-origin isolation here, so no threads
  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const shape = session.inputMetadata?.[0]?.shape;
  const size = Array.isArray(shape) && typeof shape[2] === "number" ? shape[2] : 640;
  if (shape && (shape.length !== 4 || shape[1] !== 3 || shape[2] !== shape[3])) {
    throw new Error(`Unexpected detector input shape ${JSON.stringify(shape)}`);
  }

  return {
    size,
    /** RGBA pixels already letterboxed to size × size → boxes in model-input pixels. */
    async detect(rgba, options) {
      const input = new ort.Tensor("float32", rgbaToNchw(rgba, size), [1, 3, size, size]);
      const out = await session.run({ [inputName]: input });
      const tensor = out[outputName];
      const boxes = decodeYolo(tensor.data, tensor.dims, options);
      input.dispose?.();
      tensor.dispose?.();
      return boxes;
    },
    async release() {
      await session.release?.();
    },
  };
}
