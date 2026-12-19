/**
 * Defensive JPEG handling for wardrobe photos. The client re-encodes through a
 * canvas (which drops EXIF/GPS), but the server never trusts that: it accepts
 * baseline/progressive JPEG only, strips every metadata segment (APP1..APP15,
 * COM, non-JFIF APP0), and enforces byte and pixel caps.
 */
const { E } = require("../commerce/errors");

const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Accepts `data:image/jpeg;base64,...` or bare base64 and returns a Buffer. */
function decodeJpegInput(input, { maxBytes, label }) {
  if (typeof input !== "string" || !input) throw E.badRequest(`${label} must be a base64 JPEG.`);
  let b64 = input.trim();
  const m = /^data:image\/jpe?g;base64,/i.exec(b64);
  if (m) b64 = b64.slice(m[0].length);
  else if (/^data:/i.test(b64)) throw E.badRequest(`${label} must be a JPEG.`);
  if (b64.length > Math.ceil((maxBytes * 4) / 3) + 8) throw E.badRequest(`${label} is too large (limit ${Math.round(maxBytes / 1024)} KB).`);
  if (!B64_RE.test(b64) || b64.length % 4 === 1) throw E.badRequest(`${label} is not valid base64.`);
  const buf = Buffer.from(b64, "base64");
  if (buf.length > maxBytes) throw E.badRequest(`${label} is too large (limit ${Math.round(maxBytes / 1024)} KB).`);
  return buf;
}

/**
 * Walk the marker segments, dropping metadata. Throws invalid_input on
 * anything that is not a well-formed JPEG header.
 * @returns {{ buffer: Buffer, width: number, height: number }}
 */
function sanitizeJpeg(buf, { maxEdge, label }) {
  const bad = (msg) => E.badRequest(`${label} ${msg}`);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw bad("is not a JPEG image.");
  const parts = [buf.subarray(0, 2)];
  let i = 2;
  let width = 0;
  let height = 0;
  let sawScan = false;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw bad("is corrupt.");
    while (buf[i] === 0xff) i += 1; // fill bytes
    const marker = buf[i];
    i += 1;
    if (marker === undefined) throw bad("is truncated.");
    if (marker === 0xd9) {
      parts.push(Buffer.from([0xff, 0xd9]));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (i + 2 > buf.length) throw bad("is truncated.");
    const len = buf.readUInt16BE(i);
    if (len < 2 || i + len > buf.length) throw bad("is corrupt.");
    const seg = buf.subarray(i - 2, i + len); // includes FF xx and the length
    const payload = buf.subarray(i + 2, i + len);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (len < 8) throw bad("is corrupt.");
      height = payload.readUInt16BE(1);
      width = payload.readUInt16BE(3);
    }
    if (marker === 0xda) {
      // Start of scan: the rest is entropy-coded data up to EOI; keep verbatim.
      if (!width || !height) throw bad("is corrupt.");
      sawScan = true;
      parts.push(buf.subarray(i - 2));
      break;
    }
    const dropMeta = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe || (marker === 0xe0 && payload.subarray(0, 5).toString("latin1") !== "JFIF\0");
    if (!dropMeta) parts.push(seg);
    i += len;
  }
  if (!sawScan) throw bad("is incomplete.");
  if (Math.max(width, height) > maxEdge) throw bad(`is too large in pixels (longest side at most ${maxEdge}px).`);
  return { buffer: Buffer.concat(parts), width, height };
}

/** Full pipeline: decode, validate, strip. Returns base64 (no data: prefix). */
function cleanJpegBase64(input, { maxBytes, maxEdge, label }) {
  const raw = decodeJpegInput(input, { maxBytes, label });
  const { buffer, width, height } = sanitizeJpeg(raw, { maxEdge, label });
  return { base64: buffer.toString("base64"), bytes: buffer.length, width, height };
}

module.exports = { decodeJpegInput, sanitizeJpeg, cleanJpegBase64 };
