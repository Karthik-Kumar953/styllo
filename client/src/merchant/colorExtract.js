/** Client-side dominant colour maths. Works on RGBA bytes (canvas ImageData). */

const NAMED = [
  ["black", [20, 20, 20]], ["white", [240, 240, 240]], ["grey", [128, 128, 128]],
  ["red", [200, 35, 40]], ["orange", [240, 130, 30]], ["yellow", [235, 210, 50]],
  ["green", [50, 150, 70]], ["teal", [30, 140, 140]], ["blue", [50, 90, 200]],
  ["navy", [25, 35, 100]], ["purple", [120, 60, 160]], ["pink", [235, 130, 170]],
  ["brown", [110, 70, 40]], ["beige", [215, 195, 160]], ["maroon", [110, 25, 40]],
  ["olive", [110, 115, 45]],
];

export function rgbToHex([r, g, b]) {
  return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

function dist2(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

export function nearestColorName(rgb) {
  let best = NAMED[0][0];
  let bestD = Infinity;
  for (const [name, ref] of NAMED) {
    const d = dist2(rgb, ref);
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}

/**
 * Dominant colours by 4-bit-per-channel histogram, merging buckets that are
 * perceptually close. Transparent pixels are ignored. Share = fraction of
 * counted pixels.
 * @param {Uint8ClampedArray|number[]} data RGBA bytes
 * @returns {{hex:string, name:string, share:number, rgb:number[]}[]}
 */
export function dominantColors(data, { k = 3, mergeDistance = 48, step = 1 } = {}) {
  const buckets = new Map();
  let counted = 0;
  const stride = 4 * Math.max(1, step);
  for (let i = 0; i + 3 < data.length; i += stride) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let e = buckets.get(key);
    if (!e) buckets.set(key, (e = { n: 0, r: 0, g: 0, b: 0 }));
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    counted++;
  }
  if (!counted) return [];
  const list = [...buckets.values()]
    .map((e) => ({ n: e.n, rgb: [e.r / e.n, e.g / e.n, e.b / e.n] }))
    .sort((a, b) => b.n - a.n);
  const merged = [];
  for (const c of list) {
    const near = merged.find((m) => Math.sqrt(dist2(m.rgb, c.rgb)) < mergeDistance);
    if (near) {
      const total = near.n + c.n;
      near.rgb = near.rgb.map((v, i) => (v * near.n + c.rgb[i] * c.n) / total);
      near.n = total;
    } else {
      merged.push({ n: c.n, rgb: [...c.rgb] });
    }
  }
  return merged
    .sort((a, b) => b.n - a.n)
    .slice(0, k)
    .map((m) => {
      const rgb = m.rgb.map(Math.round);
      return { hex: rgbToHex(rgb), name: nearestColorName(rgb), share: m.n / counted, rgb };
    });
}
