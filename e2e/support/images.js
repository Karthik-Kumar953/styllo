/* Synthetic images generated in memory: flat colours / gradients, never a photograph. */
const zlib = require("node:zlib");

function crc32(buf) {
  let c;
  let crc = ~0;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** A w x h PNG: a vertical gradient between two RGB colours with a darker "garment" block. */
function syntheticPng({ w = 240, h = 320, top = [70, 110, 190], bottom = [200, 90, 110] } = {}) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    const t = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const inBlock = x > w * 0.25 && x < w * 0.75 && y > h * 0.2 && y < h * 0.8;
      for (let c = 0; c < 3; c++) {
        let v = top[c] + (bottom[c] - top[c]) * t;
        if (inBlock) v *= 0.55;
        raw[row + 1 + x * 3 + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Playwright setInputFiles payload. */
function syntheticImageFile(name = "synthetic-shirt.png", opts) {
  return { name, mimeType: "image/png", buffer: syntheticPng(opts) };
}

module.exports = { syntheticPng, syntheticImageFile };
