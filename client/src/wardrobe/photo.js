/**
 * Browser-only photo preparation. The photo is decoded (EXIF orientation
 * applied), drawn onto a canvas and re-encoded as JPEG, which drops EXIF/GPS
 * and every other metadata block. The server strips metadata again anyway.
 */
import { fitWithin } from "./wardrobeMath.js";

export const IMAGE_EDGE = 800;
export const THUMB_EDGE = 240;
const SAMPLE_EDGE = 96;
const IMAGE_MAX_BYTES = 240 * 1024;
const THUMB_MAX_BYTES = 28 * 1024;

async function decode(file) {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* fall back to <img> */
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

function drawn(bitmap, edge, willRead = false) {
  const { width, height } = fitWithin(bitmap.width, bitmap.height, edge);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", willRead ? { willReadFrequently: true } : undefined);
  ctx.drawImage(bitmap, 0, 0, width, height);
  return { canvas, ctx, width, height };
}

const toBlob = (canvas, quality) =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode the photo."))), "image/jpeg", quality));

/** Lower the quality until the JPEG fits the byte budget. */
async function encode(canvas, maxBytes, qualities) {
  let blob = null;
  for (const q of qualities) {
    blob = await toBlob(canvas, q);
    if (blob.size <= maxBytes) return blob;
  }
  throw new Error("That photo is too detailed to store. Try a simpler or smaller one.");
}

async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * @returns {Promise<{ image: string, thumb: string, width: number, height: number, canvas: HTMLCanvasElement,
 *   sample: { rgba: Uint8ClampedArray, w: number, h: number } }>}
 *   `canvas` is the 800 px copy for on-device detection; `sample` is a 96 px RGBA copy for colour and pattern.
 */
export async function prepareWardrobePhoto(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error("Choose an image file (JPEG, PNG or WebP).");
  if (file.size > 25 * 1024 * 1024) throw new Error("That photo is larger than 25 MB. Try a smaller one.");
  let bitmap;
  try {
    bitmap = await decode(file);
  } catch {
    throw new Error("Couldn't read that photo. Try a JPEG or PNG.");
  }
  try {
    const main = drawn(bitmap, IMAGE_EDGE);
    const thumb = drawn(bitmap, THUMB_EDGE);
    const small = drawn(bitmap, SAMPLE_EDGE, true);
    const [imageBlob, thumbBlob] = await Promise.all([encode(main.canvas, IMAGE_MAX_BYTES, [0.82, 0.7, 0.58]), encode(thumb.canvas, THUMB_MAX_BYTES, [0.72, 0.6, 0.45])]);
    const { data } = small.ctx.getImageData(0, 0, small.width, small.height);
    return {
      image: await toBase64(imageBlob),
      thumb: await toBase64(thumbBlob),
      width: main.width,
      height: main.height,
      canvas: main.canvas,
      sample: { rgba: data, w: small.width, h: small.height },
    };
  } finally {
    bitmap.close?.();
  }
}
