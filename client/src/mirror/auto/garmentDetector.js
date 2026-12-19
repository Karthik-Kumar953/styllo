/**
 * Apparel detector front end: letterboxes a frame on the main thread
 * (one cheap drawImage), sends pixels to a Web Worker running ONNX Runtime,
 * and maps boxes back to source pixels. Falls back to the main thread only
 * if the worker can't start. One request in flight at a time.
 */
import { ASSETS, AutoUnavailableError, fetchModelBytes } from "./modelAssets.js";
import { letterbox, unletterbox } from "./frameGeometry.js";

const DETECT_OPTIONS = { scoreThreshold: 0.5, iouThreshold: 0.45 };

function startWorker(modelBytes) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL("./garment.worker.js", import.meta.url), { type: "module" });
    } catch (err) {
      reject(err);
      return;
    }
    let nextId = 1;
    const pending = new Map();
    worker.onmessage = ({ data }) => {
      const entry = pending.get(data.id);
      if (!entry) return; // late reply for a cancelled request
      pending.delete(data.id);
      if (data.type === "error") entry.reject(new Error(data.message));
      else entry.resolve(data);
    };
    worker.onerror = (e) => {
      for (const entry of pending.values()) entry.reject(new Error(e.message || "Worker failed"));
      pending.clear();
    };
    const call = (msg, transfer = []) =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        worker.postMessage({ ...msg, id }, transfer);
      });
    const copy = modelBytes.slice().buffer;
    call({ type: "init", model: copy, wasmPaths: ASSETS.ortWasm() }, [copy])
      .then(({ size }) =>
        resolve({
          size,
          mode: "worker",
          detect: (pixels) => call({ type: "detect", pixels: pixels.buffer, options: DETECT_OPTIONS }, [pixels.buffer]).then((r) => r.boxes),
          dispose: () => {
            for (const entry of pending.values()) entry.reject(new Error("disposed"));
            pending.clear();
            worker.postMessage({ type: "dispose" });
            setTimeout(() => worker.terminate(), 500);
          },
        }),
      )
      .catch((err) => {
        worker.terminate();
        reject(err);
      });
  });
}

async function startMainThread(modelBytes) {
  const ort = await import("onnxruntime-web/wasm");
  const { createGarmentSession } = await import("./garmentRuntime.js");
  const session = await createGarmentSession(ort, modelBytes, ASSETS.ortWasm());
  return {
    size: session.size,
    mode: "main-thread",
    detect: (pixels) => session.detect(pixels, DETECT_OPTIONS),
    dispose: () => session.release(),
  };
}

export async function createGarmentDetector(signal) {
  const bytes = await fetchModelBytes(ASSETS.garment, signal);
  let backend;
  try {
    backend = await startWorker(bytes);
  } catch {
    try {
      backend = await startMainThread(bytes);
    } catch (err) {
      throw new AutoUnavailableError("The shirt detector couldn't start in this browser.", err);
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = backend.size;
  canvas.height = backend.size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  return {
    mode: backend.mode,
    /**
     * Apparel boxes (shirt/top only) in `source` pixel coordinates. An
     * optional `roi` ({x, y, w, h} in source pixels) analyses just that part
     * of the same frame at higher detail; boxes are mapped back to the source.
     */
    async detect(source, srcW, srcH, roi = null) {
      const r = roi ?? { x: 0, y: 0, w: srcW, h: srcH };
      const lb = letterbox(r.w, r.h, backend.size);
      ctx.fillStyle = "rgb(114,114,114)";
      ctx.fillRect(0, 0, backend.size, backend.size);
      ctx.drawImage(source, r.x, r.y, r.w, r.h, lb.padX, lb.padY, lb.w, lb.h);
      const pixels = ctx.getImageData(0, 0, backend.size, backend.size).data;
      const boxes = await backend.detect(pixels);
      return boxes.map((b) => {
        const m = unletterbox(b, lb, r.w, r.h);
        return { x: m.x + r.x, y: m.y + r.y, w: m.w, h: m.h, score: b.score, classId: b.classId };
      });
    },
    dispose() {
      backend.dispose();
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}
