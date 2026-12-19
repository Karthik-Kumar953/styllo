/**
 * Wardrobe intelligence. Pure functions over plain item objects; no I/O, no
 * randomness, no external data. Every id in every result is an id that was in
 * the input list (or the explicit `subject` for compatibility checks).
 */
const { ciede2000, round1 } = require("./colorMath");
const { roleOf, harmony, pairValid, overlap, primary } = require("./harmony");

const DAY_MS = 24 * 3600 * 1000;
const wearCount = (item) => (Array.isArray(item.wearLog) ? item.wearLog.length : 0);
const lastWorn = (item) => (wearCount(item) ? [...item.wearLog].sort().pop() : null);
const displayName = (item) => item.name || [item.colors?.[0]?.name, item.subtype || item.category].filter(Boolean).join(" ") || "Item";
const brief = (item) => ({ id: String(item._id), name: displayName(item), category: item.category, subtype: item.subtype || "", role: roleOf(item) });

/* ---------- cost per wear ---------- */

/** INR per recorded wear. null when cost is unknown or the item has no wears (no ratio at zero). */
function costPerWear(item) {
  const wears = wearCount(item);
  if (typeof item.costInr !== "number" || !Number.isFinite(item.costInr) || wears < 1) return null;
  return Math.round((item.costInr / wears) * 100) / 100;
}

function costSummary(items) {
  const withCost = items.filter((i) => typeof i.costInr === "number");
  const rows = items
    .map((i) => ({ ...brief(i), costInr: typeof i.costInr === "number" ? i.costInr : null, wears: wearCount(i), costPerWear: costPerWear(i) }))
    .filter((r) => r.costInr !== null)
    .sort((a, b) => (a.costPerWear === null) - (b.costPerWear === null) || (b.costPerWear ?? 0) - (a.costPerWear ?? 0) || a.id.localeCompare(b.id));
  return {
    itemsWithCost: withCost.length,
    itemsWithoutCost: items.length - withCost.length,
    totalSpendInr: Math.round(withCost.reduce((n, i) => n + i.costInr, 0) * 100) / 100,
    rows,
  };
}

/* ---------- duplicates ---------- */

const pairKey = (a, b) => [String(a), String(b)].sort().join("|");

/**
 * Same category + primary colour within CIEDE2000 < 5 + same pattern.
 * @param {Set<string>} dismissed pair keys the user has dismissed
 */
function findDuplicates(items, dismissed = new Set(), { threshold = 5 } = {}) {
  const out = [];
  const withColor = items.filter((i) => i.colors && i.colors[0] && i.colors[0].lab);
  for (let x = 0; x < withColor.length; x++) {
    for (let y = x + 1; y < withColor.length; y++) {
      const a = withColor[x];
      const b = withColor[y];
      if (a.category !== b.category || a.pattern !== b.pattern) continue;
      if (dismissed.has(pairKey(a._id, b._id))) continue;
      const dE = ciede2000(a.colors[0].lab, b.colors[0].lab);
      if (!(dE < threshold)) continue;
      const reasons = [`Same category (${a.category})`, `Colours are very close (CIEDE2000 difference ${round1(dE)}, under ${threshold})`];
      reasons.push(a.pattern === "unknown" ? "Pattern isn't set on either piece, so this match is weaker" : `Same pattern (${a.pattern})`);
      if (a.subtype && a.subtype === b.subtype) reasons.push(`Same type (${a.subtype})`);
      if (a.brand && a.brand.toLowerCase() === (b.brand || "").toLowerCase()) reasons.push(`Same brand (${a.brand})`);
      out.push({ key: pairKey(a._id, b._id), a: brief(a), b: brief(b), deltaE: round1(dE), reasons });
    }
  }
  return out.sort((p, q) => p.deltaE - q.deltaE || p.key.localeCompare(q.key));
}

/* ---------- combinations ---------- */

function byRole(items) {
  const r = { top: [], bottom: [], set: [], layer: [], footwear: [], accessory: [] };
  for (const i of items) r[roleOf(i)].push(i);
  return r;
}

/**
 * Every valid top x bottom pair (with the footwear that suits both) plus
 * complete sets (with footwear). Pairs are listed by item id; the list is
 * capped but the counts are exact.
 */
function combinations(items, { listCap = 2000 } = {}) {
  const r = byRole(items);
  const F = r.footwear;
  const fwIds = F.map((f) => String(f._id));
  // Footwear fit with every top / bottom / set, computed once as bitmaps.
  const fitMap = (list) => list.map((x) => Uint8Array.from(F, (f) => (pairValid(f, x) ? 1 : 0)));
  const fitTop = fitMap(r.top);
  const fitBottom = fitMap(r.bottom);
  const fitSet = fitMap(r.set);
  const combos = [];
  let pairs = 0;
  let withFootwear = 0;
  let truncated = false;
  let idBudget = 20000; // keeps the response small even with many footwear variants
  const push = (c) => {
    const cost = 2 + (c.footwearIds ? c.footwearIds.length : 0);
    if (combos.length < listCap && idBudget >= cost) {
      combos.push(c);
      idBudget -= cost;
    } else truncated = true;
  };
  r.top.forEach((t, ti) => {
    r.bottom.forEach((b, bi) => {
      if (!pairValid(t, b)) return;
      const fw = [];
      for (let k = 0; k < F.length; k++) if (fitTop[ti][k] && fitBottom[bi][k]) fw.push(fwIds[k]);
      pairs += 1;
      withFootwear += fw.length;
      push({ type: "pair", topId: String(t._id), bottomId: String(b._id), footwearIds: fw });
    });
  });
  r.set.forEach((s, si) => {
    const fw = [];
    for (let k = 0; k < F.length; k++) if (fitSet[si][k]) fw.push(fwIds[k]);
    pairs += 1;
    withFootwear += fw.length;
    push({ type: "set", setId: String(s._id), footwearIds: fw });
  });
  return {
    topBottomCombos: pairs,
    withFootwearCombos: withFootwear,
    counts: { tops: r.top.length, bottoms: r.bottom.length, sets: r.set.length, layers: r.layer.length, footwear: r.footwear.length, accessories: r.accessory.length },
    combos,
    truncated,
    note: "Colour rules and your occasion/season tags decide which pairs count; footwear variants are listed per pair.",
  };
}

/* ---------- missing essentials ---------- */

const NEUTRAL_DARK = new Set(["black", "navy", "grey", "brown", "beige", "olive"]);
const famOf = (i) => primary(i)?.family;

const ESSENTIALS = [
  {
    id: "white-top",
    label: "A plain white or off-white top",
    why: "A clean white or cream shirt or tee layers with almost everything.",
    test: (i) => roleOf(i) === "top" && ["white", "beige"].includes(famOf(i)) && ["solid", "unknown"].includes(i.pattern),
  },
  {
    id: "dark-bottom",
    label: "Dark jeans or trousers",
    why: "Dark bottoms (black, navy, charcoal) work for both casual and smarter looks.",
    test: (i) => roleOf(i) === "bottom" && ["jeans", "trousers", "chinos", ""].includes(i.subtype || "") && ["black", "navy", "grey", "brown"].includes(famOf(i)) && primary(i).L < 45,
  },
  {
    id: "neutral-bottom",
    label: "Neutral trousers or chinos",
    why: "Beige, grey, olive or navy trousers are the base of smart-casual outfits.",
    test: (i) => roleOf(i) === "bottom" && ["trousers", "chinos"].includes(i.subtype) && NEUTRAL_DARK.has(famOf(i)),
  },
  {
    id: "layer",
    label: "A layering piece (jacket, blazer or cardigan)",
    why: "One outer layer covers cool evenings, air conditioning and formal-ish settings.",
    test: (i) => i.category === "outerwear",
  },
  {
    id: "everyday-footwear",
    label: "Comfortable everyday footwear",
    why: "Sneakers, loafers or flats you can walk in all day.",
    test: (i) => ["sneakers", "loafers", "flats", "sandals", "juttis"].includes(i.subtype),
  },
  {
    id: "smart-footwear",
    label: "Smart footwear for formal occasions",
    why: "Formal shoes, loafers or heels for interviews, weddings and work events.",
    test: (i) => ["formal-shoes", "loafers", "heels", "juttis"].includes(i.subtype),
  },
  {
    id: "ethnic",
    label: "One festive or ethnic outfit",
    why: "Weddings and festivals come up often; one ready outfit saves a scramble.",
    optional: true,
    test: (i) => i.category === "ethnic" && roleOf(i) !== "accessory",
  },
];

/** Only essentials that are absent are reported as missing. */
function missingEssentials(items) {
  const missing = [];
  const covered = [];
  for (const e of ESSENTIALS) {
    const hits = items.filter(e.test);
    if (hits.length) covered.push({ id: e.id, label: e.label, itemIds: hits.map((h) => String(h._id)).slice(0, 10) });
    else missing.push({ id: e.id, label: e.label, why: e.why, optional: Boolean(e.optional) });
  }
  return { missing, covered, basis: "Rule list of gender-neutral basics, checked against what you have recorded." };
}

/* ---------- compatibility ("what goes with this") ---------- */

const PARTNER_ROLES = {
  top: ["bottom", "layer", "footwear", "accessory"],
  bottom: ["top", "layer", "footwear", "accessory"],
  set: ["layer", "footwear", "accessory"],
  layer: ["top", "bottom", "set", "footwear"],
  footwear: ["top", "bottom", "set"],
  accessory: ["top", "bottom", "set"],
};

/**
 * Which of the user's actual items go with `subject` (an owned item or a new
 * garment described by category + colour). Returns ids from `items` only.
 */
function compatibility(items, subject, { perRole = 8 } = {}) {
  const sid = subject._id ? String(subject._id) : null;
  const pool = items.filter((i) => String(i._id) !== sid);
  const role = roleOf(subject);
  const wanted = PARTNER_ROLES[role] || [];
  const matches = {};
  const clashes = [];
  for (const i of pool) {
    const ir = roleOf(i);
    if (!wanted.includes(ir)) continue;
    const h = harmony(subject, i);
    const valid = pairValid(subject, i);
    if (!valid || h.score < 0.5) {
      if (h.clash) clashes.push({ ...brief(i), reasons: h.reasons });
      continue;
    }
    (matches[ir] ||= []).push({ ...brief(i), score: Math.round(h.score * 100) / 100, kind: h.kind, reasons: h.reasons, wears: wearCount(i) });
  }
  for (const k of Object.keys(matches)) {
    matches[k].sort((a, b) => b.score - a.score || b.wears - a.wears || a.id.localeCompare(b.id));
    matches[k] = matches[k].slice(0, perRole);
  }

  // Whole looks built only from owned pieces + the subject.
  const looks = [];
  const best = (list, ...mustFit) => (list || []).find((m) => mustFit.every((x) => !x || pairValid(pool.find((p) => String(p._id) === m.id), x)));
  const byId = (id) => pool.find((p) => String(p._id) === id);
  if (role === "top" || role === "bottom") {
    const partnerRole = role === "top" ? "bottom" : "top";
    for (const p of (matches[partnerRole] || []).slice(0, 4)) {
      const partner = byId(p.id);
      const fw = best(matches.footwear, partner);
      const layer = best(matches.layer, partner);
      looks.push({ itemIds: [p.id, fw && fw.id, layer && layer.id].filter(Boolean), score: p.score });
    }
  } else if (role !== "set") {
    const tops = pool.filter((i) => roleOf(i) === "top");
    const bottoms = pool.filter((i) => roleOf(i) === "bottom");
    const scored = [];
    for (const t of tops) for (const b of bottoms) if (pairValid(t, b) && pairValid(subject, t) && pairValid(subject, b)) scored.push({ ids: [String(t._id), String(b._id)], s: harmony(t, b).score + harmony(subject, t).score + harmony(subject, b).score });
    scored.sort((a, b) => b.s - a.s || a.ids.join().localeCompare(b.ids.join()));
    for (const s of scored.slice(0, 4)) looks.push({ itemIds: s.ids, score: Math.round((s.s / 3) * 100) / 100 });
  }
  const have = new Set(pool.map(roleOf));
  const missingRoles = wanted.filter((r) => ["top", "bottom", "footwear"].includes(r) && !have.has(r));
  return { subjectRole: role, matches, looks, avoid: clashes.slice(0, 5), missingRoles, basis: "Rule-based colour harmony (neutrals, tonal, analogous, complementary) and pattern checks; nothing here is a prediction of taste." };
}

/* ---------- capsule + packing ---------- */

const UPPER = (role) => role === "top" || role === "set";

/**
 * Greedy capsule: repeatedly add the piece that unlocks the most new valid
 * outfits. `quotas` caps how many of each group may be chosen
 * (upper = tops+sets, bottom, layer, footwear).
 */
function buildCapsule(items, { maxItems = 12, quotas = {} } = {}) {
  const pool = items.filter((i) => roleOf(i) !== "accessory");
  const ok = (() => {
    const cache = new Map();
    return (a, b) => {
      const k = String(a._id) < String(b._id) ? `${a._id}|${b._id}` : `${b._id}|${a._id}`;
      let v = cache.get(k);
      if (v === undefined) {
        v = pairValid(a, b);
        cache.set(k, v);
      }
      return v;
    };
  })();
  const sel = [];
  const chosen = new Set();
  const count = (pred) => sel.filter(pred).length;
  const quotaFor = (role) => {
    const g = UPPER(role) ? "upper" : role;
    return quotas[g] === undefined ? Infinity : quotas[g];
  };
  const used = (role) => count((i) => (UPPER(role) ? UPPER(roleOf(i)) : roleOf(i) === role));
  const tb = (i) => wearCount(i) * 0.001 + (i.favorite ? 0.0005 : 0) + (primary(i)?.neutral ? 0.0002 : 0);

  const gainOf = (c) => {
    const role = roleOf(c);
    const sT = sel.filter((i) => roleOf(i) === "top");
    const sB = sel.filter((i) => roleOf(i) === "bottom");
    const sF = sel.filter((i) => roleOf(i) === "footwear");
    const fwv = (x, y) => sF.filter((f) => ok(f, x) && (!y || ok(f, y))).length;
    let g = 0;
    if (role === "top") {
      for (const b of sB) if (ok(c, b)) g += 1 + fwv(c, b);
    } else if (role === "bottom") {
      for (const t of sT) if (ok(c, t)) g += 1 + fwv(c, t);
    }
    if (role === "set") g += 1 + fwv(c);
    if (role === "footwear") for (const t of sT) for (const b of sB) if (ok(t, b) && ok(c, t) && ok(c, b)) g += 1;
    if (role === "footwear") for (const s of sel.filter((i) => roleOf(i) === "set")) if (ok(c, s)) g += 1;
    if (role === "layer") g += 0.3 * sT.filter((t) => ok(c, t)).length;
    // seeding: the first top / bottom / footwear is worth a little even before pairs exist
    if (g === 0) {
      if (role === "top" && !sT.length) g = 0.01;
      if (role === "bottom" && !sB.length) g = 0.01;
      if (role === "footwear" && !sF.length && sT.length && sB.length) g = 0.005;
    }
    return g > 0 ? g + tb(c) : 0;
  };

  while (sel.length < maxItems) {
    let best = null;
    let bestG = 0;
    for (const c of pool) {
      if (chosen.has(String(c._id))) continue;
      if (used(roleOf(c)) >= quotaFor(roleOf(c))) continue;
      const g = gainOf(c);
      if (g > bestG + 1e-12 || (best && Math.abs(g - bestG) <= 1e-12 && g > 0 && String(c._id) < String(best._id))) {
        best = c;
        bestG = g;
      }
    }
    if (!best) break;
    sel.push(best);
    chosen.add(String(best._id));
  }
  const reasonFor = (i) => {
    const partners = sel.filter((o) => o !== i && ok(i, o)).length;
    return partners ? `Works with ${partners} of the other chosen pieces` : "Included to complete the set";
  };
  return {
    items: sel.map((i) => ({ ...brief(i), reason: reasonFor(i) })),
    itemIds: sel.map((i) => String(i._id)),
    outfits: combinations(sel, { listCap: 200 }),
  };
}

function capsule(items, { maxItems = 12, occasion, season } = {}) {
  const pool = items.filter((i) => (!occasion || overlap(i.occasions, [occasion])) && (!season || overlap(i.seasons, [season])));
  const max = Math.max(2, Math.min(40, Math.floor(maxItems)));
  const res = buildCapsule(pool, { maxItems: max, quotas: { upper: Math.ceil(max * 0.4), bottom: Math.ceil(max * 0.3), layer: Math.floor(max * 0.15), footwear: Math.max(1, Math.floor(max * 0.15)) } });
  const roles = new Set(res.items.map((i) => i.role));
  const gaps = [];
  if (!roles.has("top") && !roles.has("set")) gaps.push("a top");
  if (!roles.has("bottom") && !roles.has("set")) gaps.push("a bottom");
  return { maxItems: max, filters: { occasion: occasion || null, season: season || null }, ...res, gaps, considered: pool.length };
}

const SEASON_BY_CLIMATE = { cold: ["winter", "autumn"], cool: ["autumn", "spring", "winter"], warm: ["spring", "summer", "monsoon"], hot: ["summer", "monsoon"] };

function climateOf(tempC) {
  if (typeof tempC !== "number" || !Number.isFinite(tempC)) return null;
  if (tempC < 12) return "cold";
  if (tempC < 20) return "cool";
  if (tempC < 28) return "warm";
  return "hot";
}

/**
 * Travel packing within an item limit. Stated assumptions: every top is worn
 * once between washes, a bottom is re-worn up to 3 times, and a wash on the
 * trip halves the number of clean outfits needed.
 */
function packingPlan(items, { days = 3, maxItems = 10, laundry = false, occasions = [], tempC, rain = false } = {}) {
  const d = Math.max(1, Math.min(30, Math.floor(days)));
  const max = Math.max(1, Math.min(40, Math.floor(maxItems)));
  const climate = climateOf(tempC);
  const seasons = climate ? [...new Set([...SEASON_BY_CLIMATE[climate], ...(rain ? ["monsoon"] : [])])] : [];
  const pool = items.filter((i) => {
    if (roleOf(i) === "accessory") return false;
    if (occasions.length && !(i.occasions || []).some((o) => occasions.includes(o)) && (i.occasions || []).length) return false;
    if (seasons.length && !overlap(i.seasons, seasons)) return false;
    return true;
  });
  const needed = laundry ? Math.ceil(d / 2) : d;
  const wantLayer = climate === "cold" ? 2 : climate === "cool" || rain ? 1 : 0;
  const wantFw = d <= 3 ? 1 : 2;
  let tops = needed;
  let bottoms = Math.max(1, Math.ceil(tops / 3));
  let layers = wantLayer;
  let fw = wantFw;
  const warnings = [];
  // Fit inside the item limit: keep footwear and (if cold) a layer, then split the rest 3:1.
  if (tops + bottoms + layers + fw > max) {
    fw = Math.min(fw, Math.max(0, max >= 4 ? 1 : 0));
    layers = Math.min(layers, climate === "cold" && max >= 4 ? 1 : 0);
    const rem = Math.max(0, max - fw - layers);
    bottoms = rem >= 2 ? Math.max(1, rem - Math.floor(rem * 0.75)) : rem;
    tops = Math.max(0, rem - bottoms);
  }
  const quotas = { upper: tops, bottom: bottoms, layer: layers, footwear: fw };
  const res = buildCapsule(pool, { maxItems: max, quotas });
  const chosen = res.items;
  const roleCount = (r) => chosen.filter((i) => i.role === r).length;
  const haveUpper = roleCount("top") + roleCount("set");
  const shortfalls = [];
  const avail = (r) => pool.filter((i) => roleOf(i) === r).length;
  if (haveUpper < tops) shortfalls.push({ role: "top", wanted: tops, packed: haveUpper, available: avail("top") + avail("set") });
  if (layers && roleCount("layer") < layers) shortfalls.push({ role: "layer", wanted: layers, packed: roleCount("layer"), available: avail("layer") });
  if (roleCount("footwear") < fw) shortfalls.push({ role: "footwear", wanted: fw, packed: roleCount("footwear"), available: avail("footwear") });
  const covered = Math.min(needed, haveUpper);
  if (tops < needed) warnings.push(`An item limit of ${max} leaves room for ${tops} top(s), but ${needed} clean outfit(s) are needed. Raise the limit${laundry ? "" : " or plan to wash once"}.`);
  for (const s of shortfalls) warnings.push(`You own ${s.available} suitable ${s.role}${s.available === 1 ? "" : "s"} for this trip; ${s.wanted} would be ideal.`);

  // Day-by-day pairing, strictly from packed items.
  const packed = chosen.map((c) => pool.find((p) => String(p._id) === c.id));
  const pT = packed.filter((i) => roleOf(i) === "top");
  const pS = packed.filter((i) => roleOf(i) === "set");
  const pB = packed.filter((i) => roleOf(i) === "bottom");
  const pF = packed.filter((i) => roleOf(i) === "footwear");
  const pL = packed.filter((i) => roleOf(i) === "layer");
  const outfits = [];
  const usedBottom = new Map();
  for (const t of pT) {
    if (outfits.length >= needed) break;
    const b = pB.filter((x) => pairValid(t, x)).sort((p, q) => (usedBottom.get(String(p._id)) || 0) - (usedBottom.get(String(q._id)) || 0) || String(p._id).localeCompare(String(q._id)))[0];
    if (!b) continue;
    usedBottom.set(String(b._id), (usedBottom.get(String(b._id)) || 0) + 1);
    const f = pF.find((x) => pairValid(x, t) && pairValid(x, b));
    const l = pL.find((x) => pairValid(x, t));
    outfits.push({ itemIds: [t, b, f, l].filter(Boolean).map((x) => String(x._id)) });
  }
  for (const s of pS) {
    if (outfits.length >= needed) break;
    const f = pF.find((x) => pairValid(x, s));
    outfits.push({ itemIds: [s, f].filter(Boolean).map((x) => String(x._id)) });
  }
  return {
    days: d,
    maxItems: max,
    laundry: Boolean(laundry),
    climate,
    seasonsUsed: seasons,
    outfitsNeeded: needed,
    outfitsPlanned: outfits.length,
    outfitsCovered: covered,
    items: chosen,
    itemIds: res.itemIds,
    outfits,
    shortfalls,
    warnings,
    assumptions: [
      "Each top is worn once between washes.",
      "A bottom is re-worn up to 3 times.",
      laundry ? "You can wash once during the trip, so only half the days need fresh tops." : "No laundry during the trip, so every day needs a fresh top.",
      "Underwear, socks and toiletries are not tracked here.",
    ],
  };
}

/* ---------- weather tips (user-entered conditions only) ---------- */

const CONDITIONS = ["rain", "humid", "windy", "snow", "dry", "sunny"];

function weatherTips(items, { tempC, conditions = [] } = {}) {
  const tips = [];
  const hasTemp = typeof tempC === "number" && Number.isFinite(tempC);
  const conds = conditions.filter((c) => CONDITIONS.includes(c));
  if (!hasTemp && !conds.length) return { source: "user-entered", tips: [], message: "Enter a temperature and/or conditions to get tips. No weather service is contacted." };
  const ids = (pred, n = 5) => items.filter(pred).slice(0, n).map((i) => String(i._id));
  const fabricHas = (i, ...w) => w.some((x) => String(i.fabric || "").includes(x));
  const seasonFit = (i, ...s) => !(i.seasons || []).length || s.some((x) => i.seasons.includes(x));
  const add = (id, text, itemIds, basis) => tips.push({ id, text, itemIds, basis });

  if (hasTemp) {
    const basis = `You entered ${tempC} °C.`;
    if (tempC <= 10) {
      add("cold", "Cold: layer a warm top under an outer layer.", ids((i) => i.category === "outerwear" && seasonFit(i, "winter", "autumn")), basis);
      add("cold-tops", "Warmer tops you own (knitwear or fabric entered as wool or fleece).", ids((i) => roleOf(i) === "top" && (["sweater", "hoodie"].includes(i.subtype) || fabricHas(i, "wool", "fleece", "thermal"))), basis);
    } else if (tempC <= 18) {
      add("cool", "Cool: add a light layer such as a jacket, blazer or cardigan.", ids((i) => i.category === "outerwear" && seasonFit(i, "autumn", "spring", "winter")), basis);
    } else if (tempC <= 28) {
      add("mild", "Mild: most of your wardrobe works; carry a light layer if the evening cools.", ids((i) => i.category === "outerwear" && seasonFit(i, "spring", "autumn")), basis);
    } else {
      add("hot", "Hot: choose light colours and breathable fabrics (cotton or linen, if you recorded them).", ids((i) => ["top", "bottom"].includes(i.category) && (fabricHas(i, "cotton", "linen", "rayon") || (primary(i) && primary(i).L > 70)) && seasonFit(i, "summer", "monsoon")), basis);
    }
  }
  const cb = "You entered these conditions.";
  if (conds.includes("rain")) {
    add("rain-shoes", "Rain: closed shoes or sandals that handle water; avoid suede or fabric entered as suede.", ids((i) => i.category === "footwear" && !fabricHas(i, "suede", "canvas") && i.subtype !== "heels"), cb);
    add("rain-layer", "Rain: a jacket or layer you can wear over your outfit.", ids((i) => i.category === "outerwear"), cb);
  }
  if (conds.includes("humid")) add("humid", "Humid: breathable fabrics (cotton, linen) and looser fits.", ids((i) => fabricHas(i, "cotton", "linen", "rayon")), cb);
  if (conds.includes("windy")) add("windy", "Windy: a layer helps; skip loose scarves or very light pieces.", ids((i) => i.category === "outerwear"), cb);
  if (conds.includes("snow")) add("snow", "Snow: boots and warm layers.", ids((i) => i.subtype === "boots" || i.category === "outerwear"), cb);
  if (conds.includes("sunny")) add("sunny", "Sunny: light colours, plus a cap or sunglasses if you own them.", ids((i) => ["cap", "sunglasses"].includes(i.subtype)), cb);
  if (conds.includes("dry")) add("dry", "Dry: no special rain gear needed.", [], cb);
  return { source: "user-entered", tips, message: "Tips are based only on the conditions you entered." };
}

/* ---------- sustainability (facts only) ---------- */

function sustainability(items, now = new Date(), { minAgeDays = 60, windowDays = 90 } = {}) {
  const total = items.reduce((n, i) => n + wearCount(i), 0);
  const cutoff = new Date(now.getTime() - windowDays * DAY_MS).toISOString().slice(0, 10);
  const underused = [];
  for (const i of items) {
    const ageDays = Math.floor((now.getTime() - new Date(i.createdAt || now).getTime()) / DAY_MS);
    if (ageDays < minAgeDays) continue;
    const recent = (i.wearLog || []).filter((d) => d >= cutoff).length;
    if (recent === 0) underused.push({ ...brief(i), wears: wearCount(i), lastWorn: lastWorn(i), daysSinceAdded: ageDays });
  }
  underused.sort((a, b) => a.wears - b.wears || b.daysSinceAdded - a.daysSinceAdded || a.id.localeCompare(b.id));
  const mostWorn = items
    .filter((i) => wearCount(i) > 0)
    .sort((a, b) => wearCount(b) - wearCount(a) || String(a._id).localeCompare(String(b._id)))
    .slice(0, 5)
    .map((i) => ({ ...brief(i), wears: wearCount(i) }));
  return {
    totalItems: items.length,
    totalWears: total,
    itemsNeverWorn: items.filter((i) => wearCount(i) === 0).length,
    averageWearsPerItem: items.length ? round1(total / items.length) : 0,
    mostWorn,
    underused,
    definitions: { underused: `Added at least ${minAgeDays} days ago with no wear logged in the last ${windowDays} days.` },
    note: "Counts reflect only the wears you logged.",
  };
}

module.exports = {
  wearCount,
  lastWorn,
  displayName,
  brief,
  costPerWear,
  costSummary,
  pairKey,
  findDuplicates,
  combinations,
  missingEssentials,
  compatibility,
  buildCapsule,
  capsule,
  packingPlan,
  weatherTips,
  sustainability,
  climateOf,
  CONDITIONS,
  ESSENTIALS,
};
