/**
 * Server-side checks for the two reference images the browser sends.
 * Images arrive as base64 JPEGs already resized in the browser; the server
 * re-checks type, size and pixel dimensions and never logs or stores them.
 */

const MAX_BASE64_CHARS = 2_000_000; // ~1.5 MB decoded, far above a 500 px JPEG

class MirrorError extends Error {
  constructor(code, message, status = 400, extra = {}) {
    super(message);
    this.name = "MirrorError";
    this.code = code;
    this.status = status;
    Object.assign(this, extra);
  }
}

function sniffMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

function jpegDimensions(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = buf.readUInt16BE(i + 2);
    if (length < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

/** Validate one reference ({ id, version, image }) and return its decoded bytes. */
function parseReference(ref, label, maxEdge) {
  if (!ref || typeof ref !== "object") throw new MirrorError("invalid_input", `The ${label} photo is missing.`);
  if (typeof ref.id !== "string" || !ref.id || ref.id.length > 100) {
    throw new MirrorError("invalid_input", `The ${label} photo has no valid id.`);
  }
  if (!Number.isInteger(ref.version) || ref.version < 1) {
    throw new MirrorError("invalid_input", `The ${label} photo has no valid version.`);
  }
  if (typeof ref.image !== "string" || !ref.image || ref.image.length > MAX_BASE64_CHARS) {
    throw new MirrorError("invalid_input", `The ${label} photo is missing or too large.`);
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(ref.image)) {
    throw new MirrorError("invalid_input", `The ${label} photo isn't valid base64 data.`);
  }
  const buffer = Buffer.from(ref.image, "base64");
  if (sniffMime(buffer) !== "image/jpeg") {
    throw new MirrorError("invalid_input", `The ${label} photo must be a JPEG prepared by Mirror.`);
  }
  const dims = jpegDimensions(buffer);
  if (!dims || !dims.width || !dims.height) {
    throw new MirrorError("invalid_input", `The ${label} photo couldn't be read.`);
  }
  if (dims.width > maxEdge || dims.height > maxEdge) {
    throw new MirrorError("invalid_input", `The ${label} photo must be at most ${maxEdge} px on each side.`);
  }
  return { id: ref.id, version: ref.version, buffer, width: dims.width, height: dims.height };
}

/**
 * Output size for the edited photo: the person photo's aspect ratio, long
 * edge 1024 px, sides rounded to multiples of 16 within 256–1920.
 */
function outputSize(width, height, longEdge = 1024) {
  const scale = longEdge / Math.max(width, height);
  const round16 = (v) => Math.min(1920, Math.max(256, Math.round((v * scale) / 16) * 16));
  return { width: round16(width), height: round16(height) };
}

module.exports = { MirrorError, sniffMime, jpegDimensions, parseReference, outputSize };
