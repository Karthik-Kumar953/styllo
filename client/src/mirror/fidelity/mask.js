/**
 * Soft masks for blending (pure, Float32Array alpha 0..1, row-major).
 */

/** Scale a polygon about its centroid (used to pull the mask in from hair and jaw edges). */
export function shrinkPolygon(poly, factor, yBias = 0) {
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
  const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  return poly.map(([x, y]) => {
    const ny = cy + (y - cy) * factor;
    // yBias > 0 pulls the upper half down extra, away from the hairline.
    const extra = y < cy ? yBias * (cy - y) : 0;
    return [cx + (x - cx) * factor, ny + extra];
  });
}

/** Even-odd scanline fill of a polygon at pixel centres. Binary 0/1. */
export function rasterizePolygon(poly, width, height) {
  const mask = new Float32Array(width * height);
  const n = poly.length;
  for (let y = 0; y < height; y++) {
    const yc = y + 0.5;
    const xs = [];
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yi > yc !== yj > yc) xs.push(xi + ((yc - yi) / (yj - yi)) * (xj - xi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[y * width + x] = 1;
    }
  }
  return mask;
}

/** One separable box blur pass with edge clamping. */
function boxBlur(src, width, height, radius) {
  if (radius < 1) return src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const size = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += src[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x++) {
      tmp[row + x] = acc / size;
      acc += src[row + Math.min(width - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) acc += tmp[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = acc / size;
      acc += tmp[Math.min(height - 1, y + radius + 1) * width + x] - tmp[Math.max(0, y - radius) * width + x];
    }
  }
  return out;
}

/**
 * Feather a binary mask: three box blurs approximate a Gaussian. The edge
 * ramps over roughly `radius * 2` pixels and deep inside stays exactly 1.
 */
export function featherMask(mask, width, height, radius) {
  let m = mask;
  for (let i = 0; i < 3; i++) m = boxBlur(m, width, height, radius);
  return m;
}

/** Zero the mask wherever `valid` (0/1 or alpha) is not fully covered. */
export function intersectMask(mask, valid) {
  const out = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] * (valid[i] >= 0.98 ? 1 : 0);
  return out;
}

export function maskBounds(mask, width, height, threshold = 0.5) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x] >= threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
