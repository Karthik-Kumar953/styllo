/**
 * Pure helpers for validating image files before decoding them.
 * No DOM access, so they run under Node's test runner as well as the browser.
 */

export const MAX_INPUT_BYTES = 10 * 1024 * 1024; // 10 MiB per input file
/**
 * Decoded-work bound. 24 MP covers every common phone and laptop camera
 * (a 6000 × 4000 photo) while keeping a full RGBA decode under ~100 MB.
 */
export const MAX_INPUT_PIXELS = 24_000_000;
export const MAX_OUTPUT_EDGE = 1600; // long edge of the normalized reference
export const OUTPUT_JPEG_QUALITY = 0.92;
/** How much of the file to read when looking for dimensions before decoding. */
export const HEADER_SCAN_BYTES = 512 * 1024;

export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];

function ascii(bytes, start, length) {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/** Identify JPEG, PNG or WebP from the file signature; anything else is null. */
export function sniffImageType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  return null;
}

function readJpegDimensions(bytes) {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xff) {
      i++; // fill byte
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2; // markers without a length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return null;
    const isStartOfFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isStartOfFrame) {
      return {
        height: (bytes[i + 5] << 8) | bytes[i + 6],
        width: (bytes[i + 7] << 8) | bytes[i + 8],
      };
    }
    i += 2 + length;
  }
  return null;
}

function readPngDimensions(bytes) {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== "IHDR") return null;
  const u32 = (o) =>
    ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

function readWebpDimensions(bytes) {
  if (bytes.length < 30) return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8 ") {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return {
      width: (bytes[26] | (bytes[27] << 8)) & 0x3fff,
      height: (bytes[28] | (bytes[29] << 8)) & 0x3fff,
    };
  }
  if (chunk === "VP8L") {
    if (bytes[20] !== 0x2f) return null;
    const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    return {
      width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
      height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
    };
  }
  return null;
}

/**
 * Read pixel dimensions from the header without decoding. Returns null when
 * they can't be found in the bytes provided (the caller then checks after
 * decoding). EXIF rotation may swap width and height but never changes the
 * pixel count, so the pixel limit is unaffected.
 */
export function readImageDimensions(bytes, type) {
  if (!bytes) return null;
  if (type === "image/jpeg") return readJpegDimensions(bytes);
  if (type === "image/png") return readPngDimensions(bytes);
  if (type === "image/webp") return readWebpDimensions(bytes);
  return null;
}

/** Scale proportionally so the long edge is at most maxEdge. Never upscales. */
export function fitWithin(width, height, maxEdge = MAX_OUTPUT_EDGE) {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Largest box with the content's aspect ratio that fits inside the container. */
export function containRect(boxWidth, boxHeight, contentWidth, contentHeight) {
  if (!(boxWidth > 0) || !(boxHeight > 0) || !(contentWidth > 0) || !(contentHeight > 0)) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(boxWidth / contentWidth, boxHeight / contentHeight);
  return {
    width: Math.floor(contentWidth * scale),
    height: Math.floor(contentHeight * scale),
  };
}
