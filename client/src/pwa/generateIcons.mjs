/* Generates the PWA icons with Node built-ins only (raw PNG via zlib) plus an SVG.
 * Run from client/:  node src/pwa/generateIcons.mjs
 * Output: public/icons/{icon-192,icon-512,maskable-192,maskable-512,apple-touch-icon}.png + icon.svg
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "icons");

// Palette from src/index.css
const BG_TOP = [0x15, 0x0f, 0x28]; // surface-800
const BG_BOTTOM = [0x06, 0x03, 0x0f]; // surface-950
const FG_TOP = [0x9333ea, 0xf43f5e]; // primary-600 -> rose-500 (as 24-bit ints)

const hex = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// The "S" is two stacked arcs of radius R, stroke W, in unit space (0..1).
const R = 0.115;
const W = 0.078;
function sPolyline() {
  const pts = [];
  const rad = (d) => (d * Math.PI) / 180;
  for (let d = -40; d >= -270; d -= 4) pts.push([R * Math.cos(rad(d)), -R + R * Math.sin(rad(d))]);
  for (let d = -90; d <= 140; d += 4) pts.push([R * Math.cos(rad(d)), R + R * Math.sin(rad(d))]);
  return pts;
}
const POLY = sPolyline();

function distToPolyline(x, y) {
  let best = Infinity;
  for (let i = 0; i < POLY.length - 1; i += 1) {
    const [ax, ay] = POLY[i];
    const [bx, by] = POLY[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    if (d < best) best = d;
  }
  return best;
}

function render(size, { maskable }) {
  const px = Buffer.alloc(size * size * 4);
  const fgA = hex(FG_TOP[0]);
  const fgB = hex(FG_TOP[1]);
  const cornerR = maskable ? 0 : 0.22; // maskable and apple icons are full-bleed
  const scale = maskable ? 0.9 : 1; // keep the glyph inside the maskable safe zone
  const aa = 1.5 / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      // rounded-square coverage
      let cover = 1;
      if (cornerR > 0) {
        const qx = Math.abs(u - 0.5) - (0.5 - cornerR);
        const qy = Math.abs(v - 0.5) - (0.5 - cornerR);
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cornerR;
        cover = 1 - smooth(-aa, aa, d);
      }
      const bg = mix(BG_TOP, BG_BOTTOM, v);
      // glyph
      const gx = (u - 0.5) / scale;
      const gy = (v - 0.5) / scale;
      const dist = distToPolyline(gx, gy) - W / 2;
      const ink = 1 - smooth(-aa, aa, dist);
      const fg = mix(fgA, fgB, Math.min(1, Math.max(0, gy / (4 * R) + 0.5)));
      const c = mix(bg, fg, ink);
      const i = (y * size + x) * 4;
      px[i] = Math.round(c[0]);
      px[i + 1] = Math.round(c[1]);
      px[i + 2] = Math.round(c[2]);
      px[i + 3] = Math.round(cover * 255);
    }
  }
  return px;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    rows[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function svg() {
  const f = (n) => Number(n.toFixed(2));
  const s = 512;
  const r = R * s;
  const c = s / 2;
  const top = `M ${f(c + r * Math.cos((-40 * Math.PI) / 180))} ${f(c - r + r * Math.sin((-40 * Math.PI) / 180))} A ${f(r)} ${f(r)} 0 1 0 ${f(c)} ${f(c)}`;
  const bottom = `A ${f(r)} ${f(r)} 0 1 1 ${f(c + r * Math.cos((140 * Math.PI) / 180))} ${f(c + r + r * Math.sin((140 * Math.PI) / 180))}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Styllo">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#150f28"/><stop offset="1" stop-color="#06030f"/></linearGradient>
    <linearGradient id="fg" x1="0" y1="0.25" x2="0" y2="0.75"><stop offset="0" stop-color="#9333ea"/><stop offset="1" stop-color="#f43f5e"/></linearGradient>
  </defs>
  <rect width="512" height="512" rx="113" fill="url(#bg)"/>
  <path d="${top} ${bottom}" fill="none" stroke="url(#fg)" stroke-width="${f(W * s)}" stroke-linecap="round"/>
</svg>
`;
}

mkdirSync(OUT, { recursive: true });
const jobs = [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["maskable-192.png", 192, true],
  ["maskable-512.png", 512, true],
  ["apple-touch-icon.png", 180, true],
];
for (const [name, size, maskable] of jobs) {
  writeFileSync(join(OUT, name), encodePng(size, render(size, { maskable })));
  console.log("wrote", name);
}
writeFileSync(join(OUT, "icon.svg"), svg());
console.log("wrote icon.svg");
