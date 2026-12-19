/**
 * Wardrobe helpers: sanitise client-supplied items and compose outfits from
 * owned pieces only (zero purchasable additions).
 */
const { slotOf, colorOf, familyOf } = require("./catalog");
const { harmony, itemScore, famOk } = require("./composer");

const MAX_ITEMS = 60;

function clean(s, n) {
  return typeof s === "string" ? s.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n) : "";
}

/** Accepts [{id?, name, category?, color?|colors?[], tags?[]}]; drops anything we cannot place in a slot. */
function sanitizeWardrobe(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const r of raw.slice(0, MAX_ITEMS)) {
    if (!r || typeof r !== "object") continue;
    const name = clean(r.name, 60);
    const category = clean(r.category, 40);
    const slot = slotOf(category, name);
    if (!slot || !(name || category)) continue;
    const color = colorOf(clean(Array.isArray(r.colors) ? r.colors[0] : r.color, 30), name);
    out.push({
      wardrobeId: clean(String(r.id ?? r.wardrobeId ?? `w${out.length}`), 64),
      name: name || category,
      category,
      slot,
      family: familyOf(`${name} ${category}`),
      color,
      styles: Array.isArray(r.styles) ? r.styles.filter((s) => typeof s === "string").slice(0, 3) : [],
      occasions: [],
      price: 0,
      owned: true,
      source: "wardrobe",
      gender: "unisex",
    });
  }
  return out;
}

const SUGGESTIONS = {
  bottom: "Neutral trousers or chinos (idea)",
  top: "A plain shirt or kurta in a neutral shade (idea)",
  footwear: "Comfortable closed footwear (idea)",
};

function composeFromWardrobe(items, state, max = 3) {
  const pref = state.colors || [];
  const usable = items.filter((i) => !(state.exclusions || []).some((e) => `${i.name} ${i.color}`.toLowerCase().includes(e)));
  const by = (slot) => usable.filter((i) => i.slot === slot);
  const bases = [];
  for (const s of by("set")) bases.push([s]);
  for (const t of by("top")) for (const b of by("bottom")) if (famOk(t.family, b.family)) bases.push([t, b]);
  const missing = new Set();
  if (!bases.length) {
    for (const t of by("top")) {
      bases.push([t, { slot: "bottom", name: SUGGESTIONS.bottom, source: "suggestion", color: null }]);
      missing.add("bottom");
    }
    for (const b of by("bottom")) {
      bases.push([b, { slot: "top", name: SUGGESTIONS.top, source: "suggestion", color: null }]);
      missing.add("top");
    }
  }
  const scored = bases
    .map((its) => {
      const real = its.filter((i) => i.source !== "suggestion");
      const score = real.reduce((n, i) => n + itemScore(i, state, pref), 0) + (its.length === 2 && real.length === 2 ? harmony(its[0].color, its[1].color) * 2 : 0);
      return { its, score, key: real.map((i) => i.wardrobeId).join("|") };
    })
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  const usedMain = new Set();
  const picked = [];
  for (const b of scored) {
    const main = b.its[0].wardrobeId;
    if (picked.length < max && !usedMain.has(main)) {
      picked.push(b);
      usedMain.add(main);
    }
  }
  for (const b of scored) if (picked.length < max && !picked.includes(b)) picked.push(b);

  const outfits = picked.slice(0, max).map((b) => {
    const items2 = [...b.its];
    const mainColor = b.its[0].color;
    for (const slot of ["footwear", "layer", "accessory"]) {
      const best = by(slot)
        .map((i) => ({ i, s: itemScore(i, state, []) + harmony(mainColor, i.color) }))
        .sort((x, y) => y.s - x.s || x.i.wardrobeId.localeCompare(y.i.wardrobeId))[0];
      if (best && best.s >= 0) items2.push(best.i);
    }
    const order = ["set", "top", "bottom", "layer", "footwear", "accessory"];
    items2.sort((a, b2) => order.indexOf(a.slot) - order.indexOf(b2.slot));
    return { items: items2, total: 0, score: b.score, gender: "unisex", title: items2.filter((i) => ["set", "top", "bottom"].includes(i.slot)).map((i) => i.name).join(" with ") };
  });
  return { outfits, missing: [...missing] };
}

module.exports = { sanitizeWardrobe, composeFromWardrobe, MAX_ITEMS };
