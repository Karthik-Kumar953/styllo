/**
 * Dominant colour of a garment photo, reusing Mirror's CIELAB k-means. Pure
 * (works on packed RGBA bytes) so it can be tested without a canvas.
 */
import { dominantLab } from "../mirror/fidelity/dominantColor.js";
import { labToRgb } from "../mirror/fidelity/color.js";

export const rgbToHex = ([r, g, b]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;

/** Copy the box region (clamped to the image) out of packed RGBA. */
export function cropRgba(rgba, w, h, box) {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(w, Math.ceil(box.x + box.w));
  const y1 = Math.min(h, Math.ceil(box.y + box.h));
  const cw = x1 - x0;
  const ch = y1 - y0;
  if (cw < 4 || ch < 4) return null;
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) out.set(rgba.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1) * 4), y * cw * 4);
  return { rgba: out, w: cw, h: ch };
}

/**
 * @returns {{ hex: string, lab: number[], share: number } | null}
 *   `box` (in the same pixel space) restricts the search to the detected garment.
 */
export function dominantHex(rgba, w, h, { box = null } = {}) {
  let data = rgba;
  let cw = w;
  let ch = h;
  if (box) {
    const c = cropRgba(rgba, w, h, box);
    if (c) {
      data = c.rgba;
      cw = c.w;
      ch = c.h;
    }
  }
  const res = dominantLab(data, { ignoreNearWhite: true, centerFraction: 0.6, width: cw, height: ch, k: 3 });
  if (!res) return null;
  return { hex: rgbToHex(labToRgb(...res.lab)), lab: res.lab, share: Math.round(res.share * 100) / 100 };
}
