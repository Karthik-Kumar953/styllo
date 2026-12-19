/**
 * Deterministic outfit composition. Takes a candidate pool (catalog or demo)
 * and the conversation constraints; enforces budget, availability, gender,
 * exclusions and COHERENCE in code. Totals are plain sums of item prices.
 * No LLM involved.
 *
 * Coherence rules (see composeBases / extrasFor):
 *   - exactly one set (sherwani, saree, kurta set...) OR one top plus one bottom;
 *     never a set with a bottom, never two tops;
 *   - garment families must agree (a kurta never pairs with an oxford shirt or jeans);
 *   - footwear / layer / accessory are optional extras, flagged `optional`;
 *     accessories are added automatically only for festive ethnic looks, and
 *     never when the shopper asked for a specific piece (`noExtras`).
 */
const { NEUTRAL_COLORS, LIGHT_COLORS, DARK_COLORS, OCCASION_DEFAULT_STYLE } = require("./lexicon");
const C = require("./categories");

const MAIN_SLOTS = ["set", "top", "bottom"];
const EXTRA_SLOTS = ["footwear", "layer", "accessory"];
const ORDER = ["set", "top", "bottom", "layer", "footwear", "accessory"];
const FESTIVE = new Set(["wedding", "reception", "sangeet", "mehendi", "festival", "puja"]);
const STRICT_CLOTHES = new Set([...FESTIVE, "office", "interview"]);

const FRIENDLY_PAIRS = [
  ["blue", "mustard"], ["maroon", "gold"], ["teal", "pink"], ["olive", "mustard"], ["red", "gold"],
  ["purple", "pink"], ["blue", "orange"], ["green", "cream"], ["maroon", "cream"], ["teal", "gold"],
  ["navy", "mustard"], ["pink", "gold"], ["olive", "cream"],
  ["green", "ivory"], ["maroon", "ivory"], ["olive", "ivory"], // ivory became its own colour in M10.1; same pairings as cream
];

/** 2 = neutral/classic or known pair, 1 = tonal/same, -1 = likely clash. */
function harmony(a, b) {
  if (!a || !b) return 0;
  if (NEUTRAL_COLORS.has(a) || NEUTRAL_COLORS.has(b)) return 2;
  if (a === b) return 1;
  if (FRIENDLY_PAIRS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) return 2;
  return -1;
}

const effectiveStyle = (state) => state.style || OCCASION_DEFAULT_STYLE[state.occasion] || null;

const compat = (a, b) => a === "unisex" || b === "unisex" || a === b;
const famOk = (a, b) => !a || !b || a === "neutral" || b === "neutral" || a === b;

const lc = (s) => String(s || "").trim().toLowerCase();
/** 'in' | 'out' | 'unknown' relative to the shopper's city. */
function cityState(it, city) {
  if (!city || !it.city) return "unknown";
  return lc(it.city) === lc(city) ? "in" : "out";
}

function itemScore(it, state, prefColors) {
  let s = 0;
  const style = effectiveStyle(state);
  if (style && it.styles?.length) s += it.styles.includes(style) ? 3 : it.family === "neutral" ? 0 : -4;
  if (state.occasion && it.occasions?.length) s += it.occasions.includes(state.occasion) ? 2 : -1;
  if (it.casualWear && STRICT_CLOTHES.has(state.occasion)) s -= 8;
  if (state.time === "day") s += LIGHT_COLORS.has(it.color) ? 3 : DARK_COLORS.has(it.color) ? -1 : 0;
  if (state.time === "evening") s += DARK_COLORS.has(it.color) ? 3 : LIGHT_COLORS.has(it.color) ? -1 : 0;
  if (prefColors?.length && prefColors.includes(it.color)) s += 4;
  if (state.city) s += cityState(it, state.city) === "in" ? 2 : cityState(it, state.city) === "out" ? -2 : 0;
  return s;
}

const isExcluded = (it, exclusions = []) => {
  if (!exclusions.length) return false;
  const hay = `${it.name} ${it.category} ${it.color}`.toLowerCase();
  return exclusions.some((e) => hay.includes(e));
};

function eligibleItems(pool, state, opts = {}) {
  const budget = opts.maxTotal ?? state.budget ?? Infinity;
  return pool.filter(
    (it) =>
      Number.isFinite(it.price) &&
      it.price > 0 &&
      it.price <= budget &&
      it.available !== false &&
      !isExcluded(it, state.exclusions) &&
      !C.matchesAny(it, state.exCats) &&
      !(opts.excludeIds && opts.excludeIds.has(it.productId)) &&
      !(opts.avoidColors && opts.avoidColors.includes(it.color)) &&
      (!state.gender || it.gender === "unisex" || it.gender === state.gender),
  );
}

const sumPrice = (items) => items.reduce((n, i) => n + (i.source === "wardrobe" || i.owned ? 0 : i.price || 0), 0);
/** The pieces that define a look (set / top / bottom); two looks with the same signature are duplicates. */
const mainSig = (outfit) =>
  outfit.items
    .filter((i) => MAIN_SLOTS.includes(i.slot))
    .map((i) => i.productId || i.name)
    .sort()
    .join("|");
const sortItems = (items) => [...items].sort((a, b) => ORDER.indexOf(a.slot) - ORDER.indexOf(b.slot));
const cmp = (a, b) => b.score - a.score || a.total - b.total || String(a.key).localeCompare(String(b.key));

function outfitGender(items) {
  return items.find((i) => i.gender && i.gender !== "unisex")?.gender || "unisex";
}

/** The family an outfit speaks: ethnic wins over western wins over neutral. */
function outfitFamily(items) {
  const main = items.filter((i) => MAIN_SLOTS.includes(i.slot));
  if (main.some((i) => i.family === "ethnic")) return "ethnic";
  if (main.some((i) => i.family === "western")) return "western";
  return "neutral";
}

function pairHarmony(items) {
  const main = items.filter((i) => i.slot === "top" || i.slot === "bottom");
  if (main.length === 2) return harmony(main[0].color, main[1].color);
  return 2;
}

function finalize(items, score) {
  const sorted = sortItems(items);
  const total = sumPrice(sorted);
  const main = sorted.filter((i) => MAIN_SLOTS.includes(i.slot));
  return {
    items: sorted,
    total,
    score,
    gender: outfitGender(sorted),
    title: main.length ? main.map((i) => i.name).join(" with ") : sorted.map((i) => i.name).join(" with "),
  };
}

/** Restrict `list` by predicate; if it would empty the list, keep the list and flag. */
function relax(list, pred, relaxed, flag) {
  const kept = list.filter(pred);
  if (kept.length || !list.length) return kept;
  relaxed.add(flag);
  return list;
}

/** Prefer in-city stock; keep out-of-city items only when a slot has nothing else. */
/** The city most of an outfit's pieces come from ("home" for a look when the shopper named no city). */
function homeCityOf(items) {
  const counts = new Map();
  for (const i of items) if (i.city && !(i.source === "wardrobe" || i.owned)) counts.set(lc(i.city), (counts.get(lc(i.city)) || 0) + 1);
  let best = null;
  for (const [c, n] of counts) if (!best || n > best.n) best = { c, n };
  return best ? best.c : null;
}

/** The one city every bought piece of an outfit comes from, or null when they are mixed / unknown. */
function soleCityOf(items) {
  const bought = items.filter((i) => i.city && !(i.source === "wardrobe" || i.owned));
  return new Set(bought.map((i) => lc(i.city))).size === 1 ? bought[0].city : null;
}

function preferCity(list, city) {
  if (!city || !list.length) return list;
  const near = list.filter((i) => cityState(i, city) !== "out");
  return near.length ? near : list;
}

/** Items of `slot` that may follow `outfitItems` as optional extras. */
function extrasFor(slot, outfitItems, bySlot, state, budgetLeft, opts) {
  // A piece the shopper NAMED ("with a belt") is not filtered by family/style fit: only by budget, gender and stock.
  const requested = (opts.cats || []).some((k) => C.get(k).slots.includes(slot));
  const fam = outfitFamily(outfitItems);
  const g = outfitGender(outfitItems);
  const mainColor = (outfitItems.find((i) => i.slot === "top" || i.slot === "set") || outfitItems[0]).color;
  const festive = FESTIVE.has(state.occasion);
  return bySlot[slot]
    // optional extras are never worth sending the shopper to another city
    .filter((i) => i.price <= budgetLeft && compat(g, i.gender) && (requested || famOk(fam, i.family)) && cityState(i, state.city) !== "out")
    .filter((i) => !(opts.excludeMainIds && opts.excludeMainIds.has(i.productId)))
    .filter((i) => !(i.casualWear && STRICT_CLOTHES.has(state.occasion)))
    .filter((i) => slot !== "accessory" || requested || opts.wantAccessory || (festive && fam === "ethnic" && i.family === "ethnic"))
    .map((i) => ({ i, s: itemScore(i, state, []) + harmony(mainColor, i.color) }))
    .filter(({ s }) => requested || s >= (slot === "footwear" ? -1 : 1))
    .sort((x, y) => y.s - x.s || x.i.price - y.i.price || x.i.productId.localeCompare(y.i.productId));
}

/**
 * Compose up to `max` outfits.
 * opts: { max, maxTotal, excludeIds:Set, avoidColors:[], anchor:{slot,item}, excludeMainIds:Set,
 *         noExtras, wantAccessory, needColors:[], pinned:[item] }
 * -> { outfits, relaxed:[...], cheapest, cheapestItem, elsewhere }
 */
function compose(pool, state, opts = {}) {
  const max = opts.max ?? 3;
  const style = effectiveStyle(state);
  const pref = state.colors || [];
  const budget = opts.maxTotal ?? state.budget ?? Infinity;

  const base = eligibleItems(pool, state, { ...opts, maxTotal: Infinity });
  const cheapestItem = base.length ? base.reduce((m, i) => (i.price < m.price ? i : m), base[0]) : null;
  const stylePred = (it) => !style || it.family === "neutral" || !it.styles?.length || it.styles.includes(style);
  const strictPred = (it) => !(it.casualWear && STRICT_CLOTHES.has(state.occasion));
  const anchor = opts.anchor; // { slot, item }: a piece to build around
  const cats = opts.cats || [];
  const coveredExtra = (slot) => cats.some((k) => C.get(k).slots.includes(slot));

  /** One composition pass. Style is enforced strictly first; it is only relaxed (and flagged) when nothing fits. */
  const attempt = (relaxStyle) => {
    const relaxed = new Set();
    const bySlot = {};
    for (const slot of [...MAIN_SLOTS, ...EXTRA_SLOTS]) {
      let list = base.filter((i) => i.slot === slot);
      list = relax(list, strictPred, relaxed, "occasion");
      if (!relaxStyle) list = list.filter(stylePred);
      bySlot[slot] = preferCity(list, state.city);
    }
    // Colour preference applies to the main garment (top or set).
    if (pref.length && !anchor) {
      let any = false;
      for (const slot of ["top", "set"]) {
        const hit = bySlot[slot].filter((i) => pref.includes(i.color));
        if (hit.length) {
          bySlot[slot] = hit;
          any = true;
        }
      }
      if (!any && (bySlot.top.length || bySlot.set.length)) relaxed.add("colors");
      else if (any) {
        for (const slot of ["top", "set"]) if (!bySlot[slot].some((i) => pref.includes(i.color))) bySlot[slot] = [];
      }
    }
    // Named categories ("sherwani", "a black shirt", "trousers") are HARD filters on the slots they cover.
    if (cats.length) {
      for (const slot of [...MAIN_SLOTS, ...EXTRA_SLOTS]) {
        const forSlot = cats.filter((k) => C.get(k).slots.includes(slot));
        if (forSlot.length) bySlot[slot] = bySlot[slot].filter((it) => C.matchesAny(it, forSlot));
      }
      const covers = (slot) => cats.some((k) => C.get(k).slots.includes(slot));
      if (covers("set") && !covers("top") && !covers("bottom")) {
        bySlot.top = [];
        bySlot.bottom = [];
      } else if ((covers("top") || covers("bottom")) && !covers("set")) {
        bySlot.set = [];
      }
      for (const [slot, colors] of Object.entries(opts.slotColors || {})) {
        if (!colors?.length || !bySlot[slot]) continue;
        const hit = bySlot[slot].filter((i) => colors.includes(i.color));
        if (hit.length) bySlot[slot] = hit;
        else if (bySlot[slot].length) relaxed.add("colors");
      }
    }
    // Pinned pieces ("keep the shirt") fix their slot; a pinned top/bottom rules out one-piece sets.
    for (const p of opts.pinned || []) {
      if (p.slot === "set") {
        bySlot.set = [p];
        bySlot.top = [];
        bySlot.bottom = [];
      } else if (MAIN_SLOTS.includes(p.slot)) {
        bySlot[p.slot] = [p];
        bySlot.set = [];
      } else {
        bySlot[p.slot] = [p];
      }
    }
    const bases = [];
    const consider = (items) => {
      const price = sumPrice(items);
      if (price > budget) return;
      if (opts.excludeMainIds && items.some((i) => opts.excludeMainIds.has(i.productId))) return;
      const score = items.reduce((n, i) => n + (i.owned || i.source === "wardrobe" ? 0 : itemScore(i, state, pref)), 0) + pairHarmony(items) * 2;
      bases.push({ items, total: price, score, key: items.map((i) => i.productId || i.name).join("|") });
    };
    if (anchor) {
      const need = anchor.slot === "top" ? "bottom" : "top";
      let others = bySlot[need];
      if (opts.needColors?.length) {
        const hit = others.filter((i) => opts.needColors.includes(i.color));
        if (hit.length) others = hit;
        else if (others.length) relaxed.add("colors");
      }
      for (const it of others) if (compat(anchor.item.gender, it.gender) && famOk(anchor.item.family, it.family)) consider([anchor.item, it]);
    } else {
      for (const s of bySlot.set) consider([s]);
      for (const t of bySlot.top) for (const b of bySlot.bottom) if (compat(t.gender, b.gender) && famOk(t.family, b.family)) consider([t, b]);
    }
    return { bySlot, bases, relaxed };
  };

  let pass = attempt(false);
  let styleRelaxed = false;
  if (!pass.bases.length && style) {
    const loose = attempt(true);
    if (loose.bases.length) {
      pass = loose;
      styleRelaxed = true;
    }
  }
  const { bySlot, bases } = pass;
  const relaxed = pass.relaxed;
  if (styleRelaxed) relaxed.add("style");

  // cheapest feasible total, regardless of budget (for honest "no match" messages)
  let cheapest = null;
  if (!bases.length) {
    const prices = [];
    for (const s of bySlot.set) prices.push(s.price);
    const t = Math.min(...bySlot.top.map((i) => i.price));
    const b = Math.min(...bySlot.bottom.map((i) => i.price));
    if (Number.isFinite(t) && Number.isFinite(b)) prices.push(t + b);
    if (anchor) {
      const o = Math.min(...bySlot[anchor.slot === "top" ? "bottom" : "top"].map((i) => i.price));
      if (Number.isFinite(o)) prices.push(o);
    }
    if (prices.length) cheapest = Math.min(...prices);
  }

  bases.sort(cmp);
  const chosen = pickDiverse(bases, max, !state.gender);

  const outfits = chosen.map((b) => {
    let items = [...b.items];
    let score = b.score;
    if (!opts.noExtras && !anchor) {
      for (const slot of EXTRA_SLOTS) {
        // The shopper named what they want: no unrequested padding (extras only for slots they named).
        if (cats.length && !coveredExtra(slot)) continue;
        const left = budget - sumPrice(items);
        const pinnedHere = (opts.pinned || []).find((p) => p.slot === slot);
        const cands = pinnedHere ? [{ i: pinnedHere, s: 0 }] : extrasFor(slot, items, bySlot, state, left, opts);
        if (cands.length) {
          items.push({ ...cands[0].i, optional: true });
          score += cands[0].s;
        }
      }
    }
    return finalize(items, score);
  });

  const elsewhere = outfits.some((o) => o.items.some((i) => cityState(i, state.city) === "out"));
  return { outfits, relaxed: [...relaxed], cheapest, cheapestItem, elsewhere };
}

/** Take the best, then best-not-sharing a main piece; rotate genders when unknown. */
function pickDiverse(sorted, max, rotateGenders) {
  const out = [];
  const used = new Set();
  const key = (b) => b.items.filter((i) => ["set", "top"].includes(i.slot) || (i.slot === "bottom" && !b.items.some((x) => x.slot === "top"))).map((i) => i.productId || i.name).join("|");
  const take = (b) => {
    out.push(b);
    used.add(key(b));
  };
  if (rotateGenders) {
    const groups = new Map();
    for (const b of sorted) {
      const g = outfitGender(b.items) === "unisex" ? "men" : outfitGender(b.items);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(b);
    }
    const lists = [...groups.values()];
    let progress = true;
    while (out.length < max && progress) {
      progress = false;
      for (const list of lists) {
        if (out.length >= max) break;
        const idx = list.findIndex((b) => !used.has(key(b)));
        if (idx >= 0) {
          take(list.splice(idx, 1)[0]);
          progress = true;
        }
      }
    }
  } else {
    for (const b of sorted) {
      if (out.length >= max) break;
      if (!used.has(key(b))) take(b);
    }
  }
  // Fewer than `max` distinct mains: allow variations on the same main piece.
  for (const b of sorted) {
    if (out.length >= max) break;
    if (!out.includes(b)) out.push(b);
  }
  return out.slice(0, max);
}

/* ------------------------------- edits --------------------------------- */

function replaceSlot(outfit, slot, newItem) {
  const items = outfit.items.filter((i) => i.slot !== slot);
  if (newItem) items.push(newItem);
  return finalize(items, outfit.score);
}

/**
 * Swap one slot of an outfit for a different in-budget, family-compatible item.
 * -> { outfit, changed, reason? } ; reason: 'owned' | 'none' | 'pinned'
 * opts: { maxTotal, excludeIds, avoidColors, preferColors, pinnedIds:Set }
 */
function swapItem(outfit, slot, pool, state, opts = {}) {
  let target = slot;
  if (target === "top" && !outfit.items.some((i) => i.slot === "top") && outfit.items.some((i) => i.slot === "set")) target = "set";
  const current = outfit.items.find((i) => i.slot === target);
  if (current && (current.source === "wardrobe" || current.owned)) return { outfit, changed: false, reason: "owned" };
  if (current && opts.pinnedIds && opts.pinnedIds.has(current.productId)) return { outfit, changed: false, reason: "pinned" };
  const others = outfit.items.filter((i) => i !== current);
  const budget = opts.maxTotal ?? state.budget ?? Infinity;
  const left = budget - sumPrice(others);
  const pref = opts.preferColors || [];
  const g = outfitGender(others);
  const fam = outfitFamily(others);
  const colorsOthers = others.filter((i) => i.slot !== "layer").map((i) => i.color);
  const style = effectiveStyle(state);
  let cands = eligibleItems(pool, state, { excludeIds: new Set([current?.productId, ...(opts.excludeIds || [])]), avoidColors: opts.avoidColors, maxTotal: left }).filter(
    (i) => i.slot === target && compat(g, i.gender) && (!current || compat(current.gender, i.gender)) && famOk(fam, i.family),
  );
  const strict = cands.filter((i) => !(i.casualWear && STRICT_CLOTHES.has(state.occasion)));
  if (strict.length) cands = strict;
  const styled = cands.filter((i) => !style || i.family === "neutral" || !i.styles?.length || i.styles.includes(style));
  if (styled.length) cands = styled;
  // One-piece looks keep their kind: another saree for a saree, never a men's kurta set.
  const kind = current ? C.kindOf(current) : null;
  if (kind) {
    const same = cands.filter((i) => C.kindOf(i) === kind);
    if (same.length) cands = same;
  }
  cands = preferCity(cands, state.city || homeCityOf(outfit.items));
  if (pref.length) {
    const hit = cands.filter((i) => pref.includes(i.color));
    if (hit.length) cands = hit;
  }
  if (!cands.length) return { outfit, changed: false, reason: "none" };
  const scored = cands
    .map((i) => ({
      i,
      s: itemScore(i, state, pref) + (colorsOthers.length ? colorsOthers.reduce((n, c) => n + harmony(c, i.color), 0) / colorsOthers.length : 0) * 2,
    }))
    .sort((a, b) => b.s - a.s || a.i.price - b.i.price || a.i.productId.localeCompare(b.i.productId));
  // Never turn a look into a copy of another look on screen.
  let choice = null;
  let next = null;
  for (const cand of scored) {
    const picked = current?.optional ? { ...cand.i, optional: true } : cand.i;
    const trial = replaceSlot(outfit, target, picked);
    if (opts.avoidSigs && opts.avoidSigs.has(mainSig(trial))) continue;
    choice = cand;
    next = trial;
    break;
  }
  if (!choice) return { outfit, changed: false, reason: "none" };
  next.score = outfit.score;
  return { outfit: next, changed: true, slot: target, from: current, to: choice.i };
}

/**
 * Find a cheaper version of an outfit that keeps its character: try single
 * swaps/removals, then a fresh composition. Pinned pieces ("keep the shirt")
 * are never swapped, removed or recomposed away. Returns the new outfit or null.
 */
function cheaperOutfit(outfit, pool, state, { minSaving = 0.15, pinnedIds = new Set(), avoidSigs = new Set() } = {}) {
  const prev = outfit.total;
  if (!(prev > 0)) return null;
  const target = Math.floor(prev * (1 - minSaving));
  const options = [];
  const isPinned = (it) => pinnedIds.has(it.productId);
  for (const it of outfit.items) {
    if (it.source === "wardrobe" || it.owned || isPinned(it)) continue;
    const swap = swapItem(outfit, it.slot, pool, state, { maxTotal: prev - 1, pinnedIds, avoidSigs });
    if (swap.changed && swap.outfit.total < prev) {
      options.push({ outfit: swap.outfit, loss: itemScore(it, state, state.colors) - itemScore(swap.to, state, state.colors), note: { type: "swap", slot: it.slot, from: it, to: swap.to } });
    }
    if (EXTRA_SLOTS.includes(it.slot)) {
      const rest = replaceSlot(outfit, it.slot, null);
      if (!avoidSigs.has(mainSig(rest))) options.push({ outfit: rest, loss: 2, note: { type: "remove", slot: it.slot, from: it } });
    }
  }
  const pick = (list) =>
    list.sort((a, b) => a.loss - b.loss || a.outfit.total - b.outfit.total || String(a.outfit.title).localeCompare(String(b.outfit.title)))[0];
  const good = options.filter((o) => o.outfit.total <= target);
  if (good.length) return pick(good);
  // Stack a second change if a single one is not enough.
  let best = options.sort((a, b) => a.outfit.total - b.outfit.total)[0];
  if (best) {
    for (const it of best.outfit.items) {
      if (best.outfit.total <= target || it.source === "wardrobe" || isPinned(it)) continue;
      const swap = swapItem(best.outfit, it.slot, pool, state, { maxTotal: best.outfit.total - 1, pinnedIds, avoidSigs });
      if (swap.changed && swap.outfit.total < best.outfit.total) best = { outfit: swap.outfit, loss: best.loss + 1, note: { type: "swap", slot: it.slot, from: it, to: swap.to } };
    }
    if (best.outfit.total < prev && !avoidSigs.has(mainSig(best.outfit))) return best;
  }
  const pinnedItems = outfit.items.filter(isPinned);
  const fresh = compose(pool, state, { max: 3, maxTotal: prev - 1, pinned: pinnedItems }).outfits.find((o) => !avoidSigs.has(mainSig(o)));
  if (fresh && fresh.total < prev && pinnedItems.every((p) => fresh.items.some((i) => i.productId === p.productId))) return { outfit: fresh, loss: 3, note: { type: "recompose" } };
  return null;
}

module.exports = {
  FRIENDLY_PAIRS, // read-only table: the colour-pairing advice (M10.1 pipeline) reuses it instead of keeping its own
  compose, swapItem, cheaperOutfit, replaceSlot, finalize, harmony, itemScore, effectiveStyle, eligibleItems, sumPrice, sortItems, compat, famOk, cityState, outfitFamily, mainSig, homeCityOf, soleCityOf,
};
