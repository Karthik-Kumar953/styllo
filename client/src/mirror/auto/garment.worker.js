/* Apparel detection off the UI thread. Messages carry ids so late replies can be ignored. */
import * as ort from "onnxruntime-web/wasm";
import { createGarmentSession } from "./garmentRuntime.js";

let session = null;

self.onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === "init") {
      session = await createGarmentSession(ort, new Uint8Array(msg.model), msg.wasmPaths);
      self.postMessage({ type: "ready", id: msg.id, size: session.size });
    } else if (msg.type === "detect") {
      if (!session) throw new Error("Detector not ready");
      const boxes = await session.detect(new Uint8ClampedArray(msg.pixels), msg.options);
      self.postMessage({ type: "result", id: msg.id, boxes });
    } else if (msg.type === "dispose") {
      await session?.release();
      session = null;
      self.close();
    }
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: err?.message || String(err) });
  }
};
