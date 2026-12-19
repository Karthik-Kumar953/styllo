/**
 * Browser-only photo preparation for digitisation. The photo is decoded,
 * orientation-corrected, downscaled and re-encoded as JPEG (which also drops
 * EXIF/GPS). Dominant colours come from a small centre crop on a canvas.
 */
import { dominantColors } from "./colorExtract.js";

const MAX_EDGE = 1024;
const COLOR_EDGE = 64;

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode the photo."))), type, quality));
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** @returns {Promise<{ blob: Blob, base64: string, width: number, height: number, colors: ReturnType<typeof dominantColors> }>} */
export async function prepareProductPhoto(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error("Choose an image file (JPEG, PNG or WebP).");
  if (file.size > 25 * 1024 * 1024) throw new Error("That photo is larger than 25 MB. Try a smaller one.");
  let bitmap;
  try {
    bitmap = await decode(file);
  } catch {
    throw new Error("Couldn't read that photo. Try a JPEG or PNG.");
  }
  const sw = bitmap.width;
  const sh = bitmap.height;
  const scale = Math.min(1, MAX_EDGE / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, width, height);
  const blob = await toBlob(canvas, "image/jpeg", 0.85);

  // Colour sample: centre 60% crop, so edges/background count less.
  const small = document.createElement("canvas");
  small.width = COLOR_EDGE;
  small.height = COLOR_EDGE;
  const sctx = small.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(bitmap, sw * 0.2, sh * 0.2, sw * 0.6, sh * 0.6, 0, 0, COLOR_EDGE, COLOR_EDGE);
  const { data } = sctx.getImageData(0, 0, COLOR_EDGE, COLOR_EDGE);
  const colors = dominantColors(data, { k: 3 });
  bitmap.close?.();
  return { blob, base64: await blobToBase64(blob), width, height, colors };
}
