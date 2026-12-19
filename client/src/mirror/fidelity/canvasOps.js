/**
 * Small browser canvas helpers for the fidelity checks. Everything stays in
 * this tab; canvases are released as soon as they have been read.
 */

/** Decode a blob (EXIF orientation applied once) onto a fresh canvas. */
export async function blobToCanvas(blob, maxEdge = 2048) {
  let source;
  let width;
  let height;
  let release = () => {};
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
      source = bmp;
      width = bmp.width;
      height = bmp.height;
      release = () => bmp.close();
    } catch {
      source = null;
    }
  }
  if (!source) {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } finally {
      release = () => URL.revokeObjectURL(url);
    }
    source = img;
    width = img.naturalWidth;
    height = img.naturalHeight;
  }
  try {
    if (!width || !height) throw new Error("The image has no pixels.");
    const k = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * k));
    canvas.height = Math.max(1, Math.round(height * k));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    release();
  }
}

export function freeCanvas(canvas) {
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Copy a rectangle (source pixels) into a new canvas no larger than maxEdge. */
export function cropCanvas(src, rect, maxEdge) {
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const w = Math.max(1, Math.min(src.width - x, Math.round(rect.w)));
  const h = Math.max(1, Math.min(src.height - y, Math.round(rect.h)));
  const k = Math.min(1, maxEdge / Math.max(w, h));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(w * k));
  out.height = Math.max(1, Math.round(h * k));
  const ctx = out.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, x, y, w, h, 0, 0, out.width, out.height);
  return out;
}

export const readPixels = (canvas) => canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);

/** Grayscale (Rec. 601) copy at a fixed analysis size, as { data, width, height }. */
export function toGray(canvas, size = 64) {
  const small = document.createElement("canvas");
  small.width = size;
  small.height = size;
  const ctx = small.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const gray = new Float32Array(size * size);
  for (let p = 0; p < gray.length; p++) gray[p] = 0.299 * data[p * 4] + 0.587 * data[p * 4 + 1] + 0.114 * data[p * 4 + 2];
  freeCanvas(small);
  return { data: gray, width: size, height: size };
}

export function canvasToJpeg(canvas, quality = 0.92) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode the image."))), "image/jpeg", quality);
    } catch (err) {
      reject(err);
    }
  });
}

export const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
