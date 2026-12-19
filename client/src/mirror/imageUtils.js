/**
 * Browser image normalization for Mirror references.
 *
 * Every reference, from a file or the camera, leaves here as a fresh JPEG:
 * orientation applied exactly once, long edge ≤ 1600 px (never upscaled),
 * transparency composited on white, and no EXIF or other metadata copied.
 * Nothing is sent anywhere; the result stays in memory in this tab.
 */
import {
  ACCEPTED_TYPES,
  HEADER_SCAN_BYTES,
  MAX_INPUT_BYTES,
  MAX_INPUT_PIXELS,
  MAX_OUTPUT_EDGE,
  OUTPUT_JPEG_QUALITY,
  fitWithin,
  readImageDimensions,
  sniffImageType,
} from "./imageHeaders.js";

export const IMAGE_ERROR_MESSAGES = {
  empty: "That file is empty. Choose a JPEG, PNG or WebP photo.",
  too_large: "That photo is over 10 MB. Choose a smaller JPEG, PNG or WebP file.",
  unsupported_type:
    "That file isn't a JPEG, PNG or WebP image. Renamed files are rejected, so choose another photo.",
  corrupt: "That image couldn't be opened. It may be damaged, so try another photo.",
  zero_dimensions: "That image has no visible pixels. Try another photo.",
  too_many_pixels:
    "That image is over 24 megapixels. Choose a smaller photo or resize it first.",
  encode_failed: "This browser couldn't prepare the photo. Try again or use another photo.",
  camera_not_ready: "The camera isn't ready yet. Wait for the preview, then capture.",
};

export class MirrorImageError extends Error {
  constructor(code) {
    super(IMAGE_ERROR_MESSAGES[code] || IMAGE_ERROR_MESSAGES.corrupt);
    this.name = "MirrorImageError";
    this.code = code;
  }
}

export function toMirrorError(err) {
  if (err instanceof MirrorImageError) return { code: err.code, message: err.message };
  return { code: "corrupt", message: IMAGE_ERROR_MESSAGES.corrupt };
}

export const FILE_INPUT_ACCEPT = ACCEPTED_TYPES.join(",");

/** Decode with EXIF orientation applied once. Returns a drawable plus a release(). */
async function decodeOriented(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return {
        image: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    } catch (err) {
      // A TypeError means the options aren't supported; fall back to <img>.
      // Anything else (InvalidStateError, EncodingError) means undecodable data.
      if (!(err instanceof TypeError)) throw new MirrorImageError("corrupt");
    }
  }

  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  try {
    await img.decode(); // browsers apply EXIF orientation to <img> by default
  } catch {
    URL.revokeObjectURL(url);
    throw new MirrorImageError("corrupt");
  }
  return {
    image: img,
    width: img.naturalWidth,
    height: img.naturalHeight,
    release: () => {
      img.removeAttribute("src");
      URL.revokeObjectURL(url);
    },
  };
}

/**
 * Draw a source onto a white canvas at most MAX_OUTPUT_EDGE on the long edge
 * and encode a new JPEG. The draw happens synchronously before the first
 * await, so a live video frame is grabbed at call time.
 */
async function encodeReference(source, sourceWidth, sourceHeight, maxEdge = MAX_OUTPUT_EDGE, label = null) {
  const { width, height } = fitWithin(sourceWidth, sourceHeight, maxEdge);
  if (!width || !height) throw new MirrorImageError("zero_dimensions");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new MirrorImageError("encode_failed");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  if (label) drawCornerLabel(ctx, width, height, label);

  const blob = await new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, "image/jpeg", OUTPUT_JPEG_QUALITY);
    } catch {
      resolve(null); // e.g. a tainted canvas
    }
  });
  // Release the backing store right away.
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new MirrorImageError("encode_failed");
  return { blob, width, height };
}

/**
 * Validate and normalize a user-chosen file. The original File is only read
 * here; callers should drop their reference to it afterwards.
 */
export async function normalizeImageFile(file) {
  if (!file || !file.size) throw new MirrorImageError("empty");
  if (file.size > MAX_INPUT_BYTES) throw new MirrorImageError("too_large");

  const head = new Uint8Array(
    await file.slice(0, Math.min(file.size, HEADER_SCAN_BYTES)).arrayBuffer(),
  );
  const type = sniffImageType(head);
  if (!type) throw new MirrorImageError("unsupported_type");

  // Check the pixel budget before a full decode when the header allows it.
  const headerDims = readImageDimensions(head, type);
  if (headerDims) {
    if (!headerDims.width || !headerDims.height) throw new MirrorImageError("zero_dimensions");
    if (headerDims.width * headerDims.height > MAX_INPUT_PIXELS) {
      throw new MirrorImageError("too_many_pixels");
    }
  }

  const decoded = await decodeOriented(file);
  try {
    if (!decoded.width || !decoded.height) throw new MirrorImageError("zero_dimensions");
    if (decoded.width * decoded.height > MAX_INPUT_PIXELS) {
      throw new MirrorImageError("too_many_pixels");
    }
    const out = await encodeReference(decoded.image, decoded.width, decoded.height);
    return {
      ...out,
      originalType: type,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
    };
  } finally {
    decoded.release();
  }
}

/**
 * Grab the current frame of a playing <video> at its natural resolution,
 * unmirrored (true orientation, so printed text reads correctly).
 */
export function captureVideoFrame(video) {
  const w = video?.videoWidth;
  const h = video?.videoHeight;
  if (!w || !h) return Promise.reject(new MirrorImageError("camera_not_ready"));
  return encodeReference(video, w, h).then((out) => ({
    ...out,
    originalType: "camera",
    originalWidth: w,
    originalHeight: h,
  }));
}

function drawCornerLabel(ctx, width, height, text) {
  const size = Math.max(14, Math.round(Math.min(width, height) * 0.035));
  ctx.font = `600 ${size}px Inter, system-ui, sans-serif`;
  const pad = Math.round(size * 0.6);
  const boxW = Math.ceil(ctx.measureText(text).width) + pad * 2;
  const boxH = size + pad * 1.4;
  const x = width - boxW - pad;
  const y = height - boxH - pad;
  ctx.fillStyle = "rgba(6, 3, 15, 0.72)";
  ctx.fillRect(x, y, boxW, boxH);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + pad, y + boxH / 2);
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new MirrorImageError("encode_failed"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Smaller copy of a confirmed reference for the image provider (FLUX.2 on
 * Workers AI expects inputs under 512 × 512). Returns base64 JPEG.
 */
export async function prepareProviderImage(blob, maxEdge) {
  const decoded = await decodeOriented(blob);
  try {
    const out = await encodeReference(decoded.image, decoded.width, decoded.height, maxEdge);
    return { base64: await blobToBase64(out.blob), width: out.width, height: out.height };
  } finally {
    decoded.release();
  }
}

/** Decode a base64 image from the server into a Blob. */
export function base64ToBlob(base64, mimeType) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/**
 * Download copy of a generated look (MIR-08): re-encoded as a new JPEG, so no
 * metadata, with a visible "AI preview" label in the corner.
 */
export async function exportLabelledPreview(blob, label) {
  const decoded = await decodeOriented(blob);
  try {
    const out = await encodeReference(decoded.image, decoded.width, decoded.height, 4096, label);
    return out.blob;
  } finally {
    decoded.release();
  }
}

/**
 * One Shot upload: validate like normalizeImageFile, apply EXIF orientation
 * once, and keep the FULL-resolution pixels on a canvas (no downscale) so
 * both crops come from original pixels. The canvas stays local.
 */
export async function loadImageFileFull(file) {
  if (!file || !file.size) throw new MirrorImageError("empty");
  if (file.size > MAX_INPUT_BYTES) throw new MirrorImageError("too_large");
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, HEADER_SCAN_BYTES)).arrayBuffer());
  const type = sniffImageType(head);
  if (!type) throw new MirrorImageError("unsupported_type");
  const dims = readImageDimensions(head, type);
  if (dims) {
    if (!dims.width || !dims.height) throw new MirrorImageError("zero_dimensions");
    if (dims.width * dims.height > MAX_INPUT_PIXELS) throw new MirrorImageError("too_many_pixels");
  }
  const decoded = await decodeOriented(file);
  try {
    const { width, height } = decoded;
    if (!width || !height) throw new MirrorImageError("zero_dimensions");
    if (width * height > MAX_INPUT_PIXELS) throw new MirrorImageError("too_many_pixels");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new MirrorImageError("encode_failed");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.image, 0, 0, width, height);
    return { canvas, width, height, originalType: type };
  } finally {
    decoded.release();
  }
}

/** Copy a frame once into a new canvas that later frames can't overwrite. */
export function freezeFrame(source, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d", { alpha: false }).drawImage(source, 0, 0, width, height);
  return canvas;
}

/**
 * Auto capture: encode an already-grabbed frame (the exact frame the final
 * check ran on). Same encoder and limits as captureVideoFrame.
 */
export function captureFrameSource(source, width, height) {
  if (!width || !height) return Promise.reject(new MirrorImageError("camera_not_ready"));
  return encodeReference(source, width, height).then((out) => ({
    ...out,
    originalType: "camera",
    originalWidth: width,
    originalHeight: height,
  }));
}

/** Auto capture: crop a region of a grabbed frame (source pixels), then encode as usual. */
export function captureFrameCrop(source, rect) {
  const w = Math.round(rect.w);
  const h = Math.round(rect.h);
  if (w < 2 || h < 2) return Promise.reject(new MirrorImageError("zero_dimensions"));
  const crop = document.createElement("canvas");
  crop.width = w;
  crop.height = h;
  const ctx = crop.getContext("2d", { alpha: false });
  if (!ctx) return Promise.reject(new MirrorImageError("encode_failed"));
  ctx.drawImage(source, Math.round(rect.x), Math.round(rect.y), w, h, 0, 0, w, h);
  return encodeReference(crop, w, h)
    .then((out) => ({ ...out, originalType: "camera", originalWidth: w, originalHeight: h }))
    .finally(() => {
      crop.width = 0;
      crop.height = 0;
    });
}

/** Opaque local id for a reference. Never derived from image content. */
export function createReferenceId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
