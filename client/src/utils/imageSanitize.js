/**
 * Client-side re-encoding for images that are sent to our server / Groq.
 * Drawing to a canvas and exporting JPEG drops EXIF/GPS and any other
 * embedded metadata, and caps the size of what leaves the device.
 */

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_LONG_EDGE = 1600;
export const JPEG_QUALITY = 0.85;

/** Scale (w,h) down so the long edge is <= max. Never upscales. */
export function fitWithin(width, height, max = MAX_LONG_EDGE) {
  const long = Math.max(width, height);
  if (!(long > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, max / long);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Detects the real image type from the first bytes (not the file name/type). */
export function sniffImageType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  return null;
}

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return { source: await createImageBitmap(file, { imageOrientation: "from-image" }), release() {} };
    } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("IMAGE_LOAD_FAILED"));
      el.src = url;
    });
    return { source: img, release: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Validates and re-encodes a user image. Returns { base64, mimeType, width, height }
 * where base64 has no data: prefix. Throws Error with a user-readable message.
 */
export async function sanitizeImageForUpload(file) {
  if (!file || !ACCEPTED_IMAGE_TYPES.includes(file.type)) {
    throw new Error("Please choose a JPG, PNG or WebP image.");
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const real = sniffImageType(head);
  if (!real || !ACCEPTED_IMAGE_TYPES.includes(real)) {
    throw new Error("That file does not look like a valid JPG, PNG or WebP image.");
  }

  const { source, release } = await decode(file);
  try {
    const sw = source.naturalWidth || source.width;
    const sh = source.naturalHeight || source.height;
    const { width, height } = fitWithin(sw, sh);
    if (!width || !height) throw new Error("Could not read that image.");

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; // flatten transparency before JPEG
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);

    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const base64 = dataUrl.split(",")[1] || "";
    if (!base64) throw new Error("Could not prepare the image for upload.");
    return { base64, mimeType: "image/jpeg", width, height };
  } finally {
    release();
    if (typeof source.close === "function") source.close();
  }
}
