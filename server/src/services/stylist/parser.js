/**
 * Deterministic message understanding (English, Hindi, Telugu, romanised
 * Hindi/Telugu). This is the source of truth for slots; the optional LLM only
 * helps when this returns low confidence, and its output is re-validated.
 *
 * parseMessage(text) -> { intent, slots, confidence, mentions }
 */
const {
  matchText, matcher, tokenize, numberRuns, NUMBER_WORDS,
} = require("./text");
const L = require("./lexicon");
const C = require("./categories");

const MAX_BUDGET = 10_000_000;
const MIN_BUDGET = 100;

const slotRes = Object.fromEntries(
  Object.entries(L.ITEM_TERMS).map(([slot, words]) => [slot, new RegExp(matcher(words).source, "gu")]),
);
const colorRes = Object.entries(L.COLORS).map(([name, words]) => [name, new RegExp(matcher(words).source, "gu")]);
const occasionRes = Object.entries(L.OCCASIONS).map(([name, words]) => [name, matcher(words)]);
const styleRes = Object.entries(L.STYLES).map(([name, words]) => [name, matcher(words)]);
const cityRes = Object.entries(L.CITIES).map(([name, words]) => [name, matcher(words)]);
const genderRes = Object.entries(L.GENDERS).map(([name, words]) => [name, matcher(words)]);
const dayRe = matcher(L.TIME_OF_DAY.day);
const eveningRe = matcher(L.TIME_OF_DAY.evening);
const anyStyleRe = matcher(L.ANY_STYLE);

const NEG_BEFORE_RE = new RegExp(
  `(?:^|\\s)(?:${L.NEG_BEFORE.map((w) => w.replace(/'/g, "'?")).join("|")})(?:\\s+\\S+){0,2}\\s*$`,
  "u",
);
const NEG_AFTER_RE = new RegExp(`^\\s*(?:\\S+\\s+){0,2}?(?:${L.NEG_AFTER.map((w) => w.replace(/\./g, "")).join("|")})`, "u");

// Romanised "... nahi chahiye" / "... mat dikhao" / "... vaddu": at most ONE word between the negated word and the
// negation, no clause break between them, and not the verb of wanting ("casual chahiye black nahi" negates black, not
// casual); "nahi pata / malum / samajh" is "I do not know", not a negation of anything.
const NEG_AFTER_LATIN_RE = new RegExp(
  String.raw`^\s*(?:(?!(?:chahiye|chahiyen|chahie|chahiya|chahta|chahte|kavali|kaavali|want|need)(?![a-z0-9]))[^\s,.;!?]+\s+)?(?:${L.NEG_AFTER_LATIN.join("|")})(?![a-z0-9])(?!\s+(?:pata|pta|malum|maloom|samajh|samjh|idea|sure))`,
  "u",
);

function isNegated(text, index, length) {
  const before = text.slice(Math.max(0, index - 28), index);
  const after = text.slice(index + length, index + length + 24);
  return NEG_BEFORE_RE.test(before) || NEG_AFTER_RE.test(after) || NEG_AFTER_LATIN_RE.test(after);
}

function titleCase(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/* ------------------------------- budget -------------------------------- */

function extractBudget(tokens) {
  const runs = numberRuns(tokens).filter((r) => r.value >= MIN_BUDGET && r.value <= MAX_BUDGET);
  if (!runs.length) return undefined;
  const cued = runs.filter((r) => {
    const win = tokens.slice(Math.max(0, r.start - 3), r.end + 4).join(" ");
    return L.intentRe.currency.test(win) || L.intentRe.budgetCue.test(win);
  });
  if (cued.length) return Math.round(Math.max(...cued.map((r) => r.value)));
  // Spoken amounts ("paanch hazaar", "రెండు వేల") are money in this context even without a cue.
  const spoken = runs.filter((r) => r.words && r.value >= 1000);
  if (spoken.length) return Math.round(Math.max(...spoken.map((r) => r.value)));
  // A bare number is accepted only when it is the whole message ("5000").
  const only = runs.length === 1 && runs[0].start === 0 && runs[0].end === tokens.length;
  return only ? Math.round(runs[0].value) : undefined;
}

/* ---------------------------- item mentions ---------------------------- */

/** [{ slot, index, text }] in text order; a longer "set" hit swallows an overlapping "top" hit. */
function findItems(text) {
  const hits = [];
  for (const [slot, re] of Object.entries(slotRes)) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      hits.push({ slot, index: m.index, end: m.index + m[0].length, text: m[0] });
    }
  }
  const kept = hits.filter(
    (h) => !hits.some((o) => o !== h && o.slot !== h.slot && o.index <= h.index && o.end >= h.end && o.end - o.index > h.end - h.index),
  );
  return kept.sort((a, b) => a.index - b.index);
}

/** Which slot is wanted vs. which is the thing to match against ("pants that go with this shirt"). */
function resolveMatch(text, items) {
  const main = items.filter((h) => ["top", "bottom", "footwear", "layer", "accessory", "set"].includes(h.slot));
  const distinct = [...new Map(main.map((h) => [h.slot, h])).values()];
  if (distinct.length === 0) return null;
  if (distinct.length === 1) {
    const have = distinct[0].slot;
    const need = have === "top" || have === "set" ? "bottom" : have === "bottom" ? "top" : "bottom";
    return { needItem: need, matchWith: have };
  }
  const demo = (h) => {
    const near = text.slice(Math.max(0, h.index - 12), h.index);
    return L.intentRe.demonstrative.test(near);
  };
  const anchored = distinct.find(demo);
  if (anchored) {
    const need = distinct.find((h) => h.slot !== anchored.slot);
    return { needItem: need.slot, matchWith: anchored.slot };
  }
  const indic = /[\u0900-\u097f\u0c00-\u0c7f]/.test(text);
  const need = indic ? distinct[distinct.length - 1] : distinct[0];
  const have = distinct.find((h) => h.slot !== need.slot);
  return { needItem: need.slot, matchWith: have.slot };
}

/* ------------------------------- ordinals ------------------------------ */

function extractOrdinal(text) {
  let m;
  if ((m = /(?<![\p{L}\p{N}])(first|1st)(?![\p{L}\p{N}])/u.exec(text))) return 1;
  if ((m = /(?<![\p{L}\p{N}])(second|2nd)(?![\p{L}\p{N}])/u.exec(text))) return 2;
  if ((m = /(?<![\p{L}\p{N}])(third|3rd)(?![\p{L}\p{N}])/u.exec(text))) return 3;
  if ((m = /(?<![\p{L}\p{N}])(fourth|4th)(?![\p{L}\p{N}])/u.exec(text))) return 4;
  if ((m = /(?:outfit|look|option|number|no|#|ఔట్ఫిట్|అవుట్ఫిట్|లుక్|आउटफिट|विकल्प|ऑप्शन|लुक)\s*\.?\s*(\d)(?!\d)/u.exec(text))) return Number(m[1]);
  if ((m = /^\s*(\d)\s*[.!]?\s*$/u.exec(text))) return Number(m[1]);
  if ((m = /(?<!\d)(\d)(?:st|nd|rd|th)(?![\p{L}])/u.exec(text))) return Number(m[1]);
  if (/మొదటి/u.test(text)) return 1;
  if (/రెండవ|రెండో/u.test(text)) return 2;
  if (/మూడవ|మూడో/u.test(text)) return 3;
  if (/నాలుగవ|నాలుగో/u.test(text)) return 4;
  const hi = /(पहला|पहली|पहले|दूसरा|दूसरी|दूसरे|तीसरा|तीसरी|तीसरे)\s*(?:आउटफिट|लुक|ऑप्शन|विकल्प|वाला|वाली|वाले)/u.exec(text);
  if (hi) return /^पहल/u.test(hi[1]) ? 1 : /^दूस/u.test(hi[1]) ? 2 : 3;
  return undefined;
}

/* -------------------------- counts, colours, keep ----------------------- */

const COUNT_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, teen: 3, rendu: 2, moodu: 3, "ఒక": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "एक": 1, "दो": 2, "तीन": 3, "चार": 4 };
// Up to three words may sit between the number and the noun ("two Hyderabad wedding looks"). Words that
// are glue ("one OF THE looks") or money ("5 thousand rupees outfit", "5 hazaar ka outfit") break the match.
const COUNT_RE = new RegExp(
  "(?<![\\p{L}\\p{N}])(\\d|" + Object.keys(COUNT_WORDS).join("|") + ")\\s*(?:more\\s+|different\\s+|separate\\s+)?((?:[\\p{L}\\p{M}]+\\s+){0,3})(?:outfits?|looks?|options?|ideas?|combos?|combinations?|ఔట్ఫిట్(?:లు)?|అవుట్ఫిట్(?:లు)?|లుక్(?:స్|లు)?|ఆప్షన్(?:లు|స్)?|आउटफिट(?:्स)?|लुक(?:्स)?|ऑप्शन|विकल्प)",
  "gu",
);
const COUNT_GLUE = new Set([
  "of", "the", "these", "those", "this", "that", "my", "your", "from", "for", "in", "on", "with", "and", "or", "to", "at", "by", "is", "are",
  "rupees", "rupee", "rs", "inr", "budget", "price", "cost", "ka", "ki", "ke", "ఈ", "ఆ", "ఉన్న", "కోసం", "यह", "ये", "इस", "इन", "के", "का", "की", "में",
]);
function countGapOk(gap) {
  for (const w of gap.trim().split(/\s+/).filter(Boolean)) {
    if (COUNT_GLUE.has(w)) return false;
    if (NUMBER_WORDS.get(w)?.t === "mult") return false; // thousand / hazaar / వేల ...
  }
  return true;
}
// "each": English, Hindi (script and "har ek"), Telugu. The Telugu stems "ఒక్కో..." / "ఒక్కొక్క..." take suffixes
// (ఒక్కొక్కటి, ఒక్కోటి), so they match as prefixes; every other word needs a boundary ("हरा" is green, not "each").
const EACH_RE = /(?<![\p{L}\p{M}])(?:each|per\s+(?:outfit|look)|every\s+(?:outfit|look)|har(?:\s+(?:ek|look|outfit))?|pratyek|prati(?:\s+(?:look|outfit))?|okko[a-z]*|हर|प्रत्येक|ప్రతి)(?![\p{L}\p{M}])|ఒక్కో|ఒక్కొక్క/u;

// Romanised Hindi "do" (two): "do look dikhao". Only with a Hindi cue and directly before the noun, so the English
// verb ("how do looks work", "I do look good in blue") never becomes a count of two.
const DO_COUNT_RE = /(?<![\p{L}\p{N}])do\s+(?:more\s+|different\s+)?(?:outfits?|looks?|options?|ideas?|combos?)(?![\p{L}\p{M}])/u;
const HINDI_CUE_RE = /(?<![a-z])(?:dikha\w*|chahi\w*|batao|bataiye|liye|lie|andar|mujhe|ke\s+saath|ka|ki|ke)(?![a-z])/u;
const ENGLISH_DO_RE = /(?<![a-z])(?:how|what|why|when|where|who|i|we|you|they|to|please|can|will|would|should|does|did)\s+do(?![a-z])/u;

function extractCount(text) {
  COUNT_RE.lastIndex = 0;
  let m;
  while ((m = COUNT_RE.exec(text))) {
    if (!m[0]) {
      COUNT_RE.lastIndex++;
      continue;
    }
    if (!countGapOk(m[2] || "")) continue;
    const n = /^\d$/.test(m[1]) ? Number(m[1]) : COUNT_WORDS[m[1]];
    return n >= 1 && n <= 9 ? n : undefined;
  }
  if (DO_COUNT_RE.test(text) && HINDI_CUE_RE.test(text) && !ENGLISH_DO_RE.test(text)) return 2;
  return undefined;
}

const KEEP_AFTER_ROMAN_RE = /^\s*(?:same\s+(?:unchi|unchu|undali|ga\s+(?:unchu|undali)|rakh\w*|rahe\w*)|unchi|unchu|wahi\s+(?:rakh\w*|rahe\w*)|waise\s+hi\s+rakh\w*|aise\s+hi\s+rakh\w*|as\s+it\s+is|as\s+is)(?![a-z])/u;
const CLAUSE_BREAK_RE = /[.;!?]|(?<![\p{L}])(?:change|swap|replace|switch|but|instead)(?![\p{L}])/u;

/** "keep the shirt": slots the shopper wants left alone. English: keyword then item; Hindi/Telugu: item then verb. */
function extractKeep(text, items) {
  const out = [];
  const re = new RegExp(L.intentRe.keep.source, "gu");
  let m;
  while ((m = re.exec(text))) {
    const latin = /^[a-z' ]+$/.test(m[0]);
    for (const h of items) {
      let near = latin ? h.index >= m.index && h.index - (m.index + m[0].length) <= 26 : h.end <= m.index + 1 && m.index - h.end <= 26;
      // "keep the shirt, change the trousers": a sentence break or a change verb ends the keep clause.
      if (near && latin) near = !CLAUSE_BREAK_RE.test(text.slice(m.index + m[0].length, h.index));
      if (near && !out.includes(h.slot)) out.push(h.slot);
    }
    if (!m[0]) re.lastIndex++;
  }
  // Romanised Telugu / Hindi "shirt same unchi" / "shirt wahi rakho" / "pant as it is": the keep words FOLLOW the garment.
  for (const h of items) {
    if (!out.includes(h.slot) && KEEP_AFTER_ROMAN_RE.test(text.slice(h.end, h.end + 22))) out.push(h.slot);
  }
  return out;
}

/** Attach each colour to the garment it describes ("black pant", "काली पैंट", "pants in navy"). */
function colorsByItem(text, items) {
  const out = {};
  for (const [name, re] of colorRes) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      if (isNegated(text, m.index, m[0].length)) continue;
      const end = m.index + m[0].length;
      const next = items.filter((h) => h.index >= end).sort((a, b) => a.index - b.index)[0];
      let target = next && next.index - end <= 16 && !/[,.;!?]/u.test(text.slice(end, next.index)) ? next : null;
      if (!target) {
        const prev = items.filter((h) => h.end <= m.index).sort((a, b) => b.end - a.end)[0];
        if (prev && m.index - prev.end <= 10 && /\b(?:in|of)\s*$|^\s*$/u.test(text.slice(prev.end, m.index))) target = prev;
      }
      if (target) {
        out[target.slot] = out[target.slot] || [];
        if (!out[target.slot].includes(name)) out[target.slot].push(name);
      }
    }
  }
  return out;
}

/* ------------------------------- the parser ---------------------------- */

function parseMessage(message) {
  const text = matchText(message).replace(/(?<![\p{L}\p{N}])(?:rs|inr)\.?\s*(?=\d)/gu, "₹ ");
  const tokens = tokenize(text);
  const slots = { colors: [], exclusions: [] };
  const items = findItems(text);

  /* colours & exclusions */
  for (const [name, re] of colorRes) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      const neg = isNegated(text, m.index, m[0].length);
      const bucket = neg ? slots.exclusions : slots.colors;
      if (!bucket.includes(name)) bucket.push(name);
    }
  }
  slots.colors = slots.colors.filter((c) => !slots.exclusions.includes(c));
  for (const h of items) {
    if (isNegated(text, h.index, h.end - h.index)) {
      const term = h.text.replace(/s$/, "");
      if (term && !slots.exclusions.includes(term)) slots.exclusions.push(term);
    }
  }

  /* budget */
  const budget = extractBudget(tokens);
  if (budget !== undefined) slots.budget = budget;

  /* occasion, time, style, city, gender */
  let occasionHit = null;
  for (const [name, re] of occasionRes) {
    const m = re.exec(text);
    if (m && (!occasionHit || m.index < occasionHit.index)) occasionHit = { name, index: m.index };
  }
  if (occasionHit) slots.occasion = occasionHit.name;
  const day = dayRe.test(text);
  const evening = eveningRe.test(text);
  if (day && !evening) slots.time = "day";
  else if (evening && !day) slots.time = "evening";
  if (!slots.occasion && slots.time && /event|function|program|programme|occasion|కార్యక్రమ|ఫంక్షన్|कार्यक्रम|फंक्शन|समारोह/u.test(text)) {
    slots.occasion = slots.time === "day" ? "daytime event" : "evening event";
    slots.occasionInferred = true; // time-of-day only: the engine never lets it replace a real occasion
  }
  for (const [name, re] of styleRes) {
    const m = re.exec(text);
    if (m && !isNegated(text, m.index, m[0].length)) {
      slots.style = name;
      break;
    }
  }
  if (!slots.style && anyStyleRe.test(text)) slots.anyStyle = true;
  for (const [name, re] of cityRes) {
    if (re.test(text)) {
      slots.city = titleCase(name === "visakhapatnam" ? "Visakhapatnam" : name);
      break;
    }
  }
  const g = genderRes.filter(([, re]) => re.test(text)).map(([n]) => n);
  if (g.length === 1) slots.gender = g[0];

  /* ordinal ("make the second one cheaper") */
  const ordinal = extractOrdinal(text);
  if (ordinal) slots.targetIndex = ordinal;

  const count = extractCount(text);
  if (count) slots.count = count;
  if (EACH_RE.test(text)) slots.each = true;
  const keep = extractKeep(text, items);
  if (keep.length) slots.keep = keep;
  const byItem = colorsByItem(text, items);
  if (Object.keys(byItem).length) slots.colorFor = byItem;
  if (/(?<![\p{L}])(?:only|just)(?![\p{L}])|सिर्फ|केवल|మాత్రమే/u.test(text)) slots.only = true;

  /* named categories ("sherwani", "saree", "shirts", "jeans", "no tie") are hard filters downstream */
  const catHits = C.findCategories(text);
  const categories = [];
  const excludeCategories = [];
  for (const h of catHits) {
    const neg = isNegated(text, h.index, h.end - h.index);
    const list = neg ? excludeCategories : categories;
    if (!list.includes(h.key)) list.push(h.key);
  }
  // A negated category ("no belt", "no shirt") is an excluded CATEGORY, not a substring exclusion of the word.
  if (excludeCategories.length) {
    const words = new Set(excludeCategories.flatMap((k) => C.get(k).terms.map((w) => matchText(w))));
    slots.exclusions = slots.exclusions.filter((e) => !words.has(e) && !words.has(`${e}s`));
  }
  if (/(?<![\p{L}])(?:instead|rather)(?![\p{L}])|बजाय|की जगह|బదులు|badulu/u.test(text)) slots.instead = true;

  /* intent */
  const has = (k) => L.intentRe[k].test(text);
  const hasItems = items.length > 0;
  const slotCount =
    (slots.budget !== undefined) + !!slots.style + !!slots.city + !!slots.gender + !!slots.time +
    slots.colors.length + slots.exclusions.length + !!slots.anyStyle + !!slots.count;
  let intent = "clarify";
  let confidence = "high";

  const askLike = has("ask") && !has("offtopic");
  if (has("reset")) intent = "reset";
  else if (has("payment") && !has("show_stores") && !/where/.test(text) && /(?<![a-z])(?:charge|card|upi|checkout|check out|pay|payment|buy|purchase|order)(?![a-z])|भुगतान|पेमेंट|कार्ड|చెల్లింపు|పేమెంట్|కార్డ్/u.test(text)) intent = "payment";
  else if (has("reserve") && !has("show_stores")) intent = "reserve";
  else if (has("offtopic") && !items.length && !categories.length && !slots.occasion && slots.budget === undefined && !askLike) {
    intent = "scope";
    for (const k of ["city", "gender"]) delete slots[k];
  } else if (has("explain") && !has("make_cheaper")) {
    intent = "explain";
    const target = items.find((h) => h.slot !== "set") || items[0];
    if (target) slots.targetSlot = target.slot;
  }
  else if (has("select") && ordinal) intent = "select";
  else if (has("try_on")) intent = "try_on";
  else if (has("compare")) intent = "compare";
  else if (has("use_wardrobe")) intent = "use_wardrobe";
  else if (has("show_stores")) intent = "show_stores";
  else if (has("make_cheaper")) intent = "make_cheaper";
  else if (has("another_color")) intent = "another_color";
  else if (has("keep") && keep.length && !has("change") && !has("another_color") && !slots.occasion) intent = "keep";
  else if (has("change") && hasItems && !has("match") && items.some((h) => !keep.includes(h.slot))) {
    intent = "change_item";
    const target = items.find((h) => h.slot !== "set" && !keep.includes(h.slot)) || items.find((h) => !keep.includes(h.slot));
    slots.targetSlot = target.slot;
  } else if (has("match") && hasItems) {
    intent = "recommend";
    Object.assign(slots, resolveMatch(text, items) || {});
  } else if (has("more") && !slots.occasion) {
    intent = "recommend";
    slots.more = true;
  } else if (slots.occasion || has("ask") || (hasItems && !slotCount)) {
    intent = "recommend";
    if (hasItems && !slots.needItem) {
      const want = items.find((h) => ["top", "bottom", "footwear", "accessory", "layer"].includes(h.slot));
      if (want && !slots.occasion) slots.needItem = want.slot;
    }
  } else if (slotCount > 0) {
    intent = "set_preferences";
  } else {
    confidence = "low";
  }

  // Named categories: a request for a sherwani / saree / shirts is a recommendation (never "I did not catch that"),
  // "with a belt" adds an extra to the looks on screen, "no tie" removes one. Matching requests keep their own path.
  const editing = ["explain", "select", "try_on", "compare", "use_wardrobe", "show_stores", "make_cheaper", "another_color", "change_item", "keep", "reset", "payment", "reserve", "scope"].includes(intent);
  const isMatchRequest = !!(slots.needItem && slots.matchWith);
  if (categories.length && !isMatchRequest) slots.categories = categories;
  if (excludeCategories.length) slots.excludeCategories = excludeCategories;
  if (!editing && !isMatchRequest) {
    // An explicit "sherwani" / "saree" is a gender cue (unless the shopper said who it is for).
    const catGender = [...new Set(categories.map((k) => C.get(k).gender).filter(Boolean))];
    if (!slots.gender && catGender.length === 1) {
      slots.gender = catGender[0];
      slots.genderFromCategory = true;
    }
    if (categories.length) {
      confidence = "high";
      const wantsOutfit = /(?<![\p{L}])(?:outfit|outfits|look|looks|combo|combos|combination|ensemble)(?![\p{L}])|ఔట్ఫిట్|అవుట్ఫిట్|లుక్|आउटफिट|लुक/u.test(text);
      if (categories.every((k) => C.isExtraCategory(k)) && has("add") && !wantsOutfit) intent = "add_extra";
      else if (intent === "clarify" || intent === "set_preferences") intent = "recommend";
    } else if (excludeCategories.length && (intent === "clarify" || intent === "set_preferences")) {
      intent = "set_preferences";
      confidence = "high";
    }
  }
  if (slots.categories && (intent === "add_extra" || intent === "recommend")) slots.wantsOutfit = /(?<![\p{L}])(?:outfit|outfits|look|looks|combo|combos|combination|ensemble)(?![\p{L}])|ఔట్ఫిట్|అవుట్ఫిట్|లుక్|आउटफिट|लुक/u.test(text);

  // Bare "in blue" after outfits exist is decided by the engine (it knows state).
  return { intent, slots, confidence, mentions: items.map((h) => h.slot), normalized: text };
}

/* ------------- M10 deterministic detectors: preferences, redisplay, ordinals ------------- */

const materialRes = Object.entries(L.MATERIALS).map(([name, words]) => [name, new RegExp(matcher(words).source, "gu")]);

/** [{ key, raw, index }] for every hit of any entry, in text order (raw = the matched words). */
function termHits(text, entries) {
  const hits = [];
  for (const [key, re] of entries) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      hits.push({ key, raw: m[0], index: m.index, end: m.index + m[0].length });
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/** Give a lower-cased match back the case the shopper typed ("Ivory"), when it can be located. */
function restoreCase(message, raw) {
  const i = String(message).toLowerCase().indexOf(raw);
  return i >= 0 ? String(message).slice(i, i + raw.length) : raw;
}

const PREF_RE = {
  remember: /(?<![a-z])(?:remember|keep in mind|bear in mind|note that|make a note|yaad rakh\w*|gurt?h?u\s*pett\w*|gurt?h?unchu\w*|gurtupett\w*)(?![a-z])|याद रख|గుర్తు పెట్టుకో|గుర్తుంచుకో|గుర్తుపెట్టుకో/u,
  habit: /(?<![a-z])i\s+(?:usually|always|generally|normally|mostly|typically|often)\s+(?:prefer|like|love|wear|choose|go for|pick)(?![a-z])|(?<![a-z])(?:mujhe|main)\s+(?:aksar|hamesha|zyadatar)(?![a-z])|(?<![a-z])(?:naaku|nenu)\s+(?:ekkuvaga|eppudu\w*)|मुझे\s+(?:अक्सर|हमेशा|ज्यादातर)|నేను\s+(?:ఎక్కువగా|ఎప్పుడూ)|నాకు\s+ఎప్పుడూ/u,
  avoid: /(?<![a-z])(?:(?:don'?t|do not|never|stop)\s+(?:recommend|suggest)(?:ing)?|never\s+(?:show|wear)|i\s+never\s+wear)(?![a-z])|(?<![a-z])(?:hamesha|kabhi)\s+[^.]{0,30}\b(?:mat|na)\s+(?:dikha\w*|suggest\w*|batao)|कभी\s+[^.]{0,30}मत\s+(?:दिखाओ|सुझाओ)|ఎప్పుడూ\s+[^.]{0,30}(?:చూపించకు|చూపించకండి|సూచించకు)|(?<![a-z])(?:recommend|suggest|chupinch)\w*\s*(?:mat|aku|akandi)/u,
  forget: /(?<![a-z])(?:forget|unlearn|stop remembering|clear|remove|delete|drop|reset)(?![a-z])|bhool\w*|bhul\w*|marchip\w*|hata\s*do|hatao|भूल\s*जा|भूलो|हटा\s*दो|हटाओ|మర్చిపో|మరచిపో|తీసేయ్|తీసివేయ్/u,
  prefWord: /(?<![a-z])(?:preference|preferences|pref|prefs|saved|remembered)(?![a-z])|pasand|ishtam|पसंद|ఇష్టం|ఇష్టాలు/u,
  thatILike: /(?<![a-z])(?:that\s+)?i\s+(?:like|love|prefer)(?![a-z])|मुझे\s+\S+\s+पसंद|నాకు\s+\S+\s+ఇష్టం/u,
  fieldColor: /colou?r|(?<![a-z])rang(?![a-z])|రంగు|रंग/u,
  fieldMaterial: /material|fabric|kapda|(?<![a-z])cloth\w*|బట్ట|कपड़ा|कपड़े/u,
  fieldStyle: /(?<![a-z])style(?![a-z])|శైలి|स्टाइल/u,
};
const AVOID_COLOR_WORD_STOP = new Set(["any", "other", "these", "those", "the", "this", "that", "more", "same", "different", "another", "all", "my", "your", "such", "which", "what", "some"]);

/**
 * Remember / forget a standing preference. Returns null when the message is not one.
 *   { type: "remember"|"forget", op: "add"|"set"|"remove"|"clear", field: "color"|"avoid_color"|"material"|"style"|null, values: string[] }
 * A proposal only: nothing here changes any state. "I like the second one" is NOT a preference, and neither is
 * "I like blue" without a remember / habit cue (that is an ordinary request).
 */
function detectPreference(message) {
  const text = matchText(message);
  if (!text || text.length > 400) return null;
  const colors = termHits(text, colorRes);
  const materials = termHits(text, materialRes);
  const styles = termHits(text, styleRes.map(([n, re]) => [n, new RegExp(re.source, "gu")]));
  const raws = (hits) => [...new Set(hits.map((h) => restoreCase(message, h.raw)))];
  const fieldWord = PREF_RE.fieldColor.test(text) ? "color" : PREF_RE.fieldMaterial.test(text) ? "material" : PREF_RE.fieldStyle.test(text) ? "style" : null;

  if (PREF_RE.forget.test(text) && (PREF_RE.prefWord.test(text) || PREF_RE.thatILike.test(text)) && !L.intentRe.reset.test(text)) {
    const field = colors.length ? "color" : materials.length ? "material" : styles.length && !fieldWord ? "style" : fieldWord;
    const values = field === "color" ? raws(colors) : field === "material" ? raws(materials) : field === "style" ? raws(styles) : [];
    return { type: "forget", op: values.length ? "remove" : "clear", field, values };
  }

  if (PREF_RE.avoid.test(text)) {
    const values = raws(colors);
    // "don't recommend neon colours": the word in front of "colours" is the value even when the catalogue has no such colour.
    const m = /([\p{L}\p{M}]+)\s+(?:colou?rs?|rang|रंग|రంగు[\p{L}\p{M}]*)/u.exec(text);
    if (m && !AVOID_COLOR_WORD_STOP.has(m[1]) && !colors.some((h) => h.raw === m[1])) values.push(restoreCase(message, m[1]));
    if (!values.length) return null;
    return { type: "remember", op: "add", field: "avoid_color", values: values.slice(0, 8) };
  }

  const cue = PREF_RE.remember.test(text) || PREF_RE.habit.test(text);
  if (!cue) return null;
  const likesNeg = (h) => isNegated(text, h.index, h.end - h.index);
  const posColors = colors.filter((h) => !likesNeg(h));
  const posMaterials = materials.filter((h) => !likesNeg(h));
  if (posColors.length) return { type: "remember", op: "add", field: "color", values: raws(posColors).slice(0, 8) };
  if (posMaterials.length) return { type: "remember", op: "add", field: "material", values: raws(posMaterials).slice(0, 8) };
  if (styles.length && !likesNeg(styles[0])) return { type: "remember", op: "set", field: "style", values: raws(styles).slice(0, 1) };
  const negColors = colors.filter(likesNeg);
  if (negColors.length) return { type: "remember", op: "add", field: "avoid_color", values: raws(negColors).slice(0, 8) };
  return null;
}

/* ------------------- colour-pairing questions ("what goes with navy?") ------------------- */

const PAIR_VERBS = "go|goes|going|match|matches|pair|pairs|work|works|suit|suits|complement|complements";
const COLOR_PAIR_Q_RES = [
  // English
  new RegExp(String.raw`(?<![a-z])(?:what|which)\s+(?:[a-z]+\s+){0,2}?(?:colou?rs?|shades?)\s+(?:[a-z]+\s+){0,2}?(?:${PAIR_VERBS})\s+(?:well\s+)?(?:with|on|alongside)(?![a-z])`, "u"),
  new RegExp(String.raw`(?<![a-z])(?:what|which)\s+(?:${PAIR_VERBS})\s+(?:well\s+)?(?:with|on|alongside)(?![a-z])`, "u"),
  /(?<![a-z])(?:what|which)\s+colou?rs?\s+(?:should|can|could|do|would)\s+i\s+(?:pair|wear|match|combine|team)\s+(?:it\s+)?with(?![a-z])/u,
  /(?<![a-z])colou?rs?\s+(?:that|which)\s+(?:go|match|pair|work)\s+(?:well\s+)?with(?![a-z])/u,
  // Romanised Hindi: "navy ke saath kaunsa rang", "kaun sa rang navy ke saath achha lagega"
  /(?:ke\s+saath|ke\s+sath|k\s+saath|ke\s+upar|par|pe)\s+(?:kaun\s*sa|kaun\s*si|kaun\s*se|konsa|konsi|kaunsa|kaunsi|kaunse)\s+(?:rang|colou?rs?)(?![a-z])/u,
  /(?<![a-z])(?:kaun\s*sa|kaun\s*si|kaun\s*se|konsa|konsi|kaunsa|kaunsi|kaunse)\s+(?:rang|colou?rs?)\s+(?:[a-z]+\s+){0,2}(?:ke\s+saath|ke\s+sath)(?![a-z])/u,
  // Devanagari Hindi
  /(?:के\s+साथ|पर)\s+(?:कौन\s*सा|कौन\s*सी|कौन\s*से|कौनसा|कौनसी|कौनसे)\s+(?:रंग|कलर)/u,
  /(?:कौन\s*सा|कौन\s*सी|कौन\s*से|कौनसा|कौनसी|कौनसे)\s+(?:रंग|कलर)\s+(?:\S+\s+){0,2}के\s+साथ/u,
  // Telugu script: "నేవీకి ఏ రంగు బాగుంటుంది", "నేవీతో ఏ రంగు"
  /(?:తో|కి|కు|పై|మీద)\s+(?:ఏ|ఏది|ఎలాంటి)\s+(?:రంగు|కలర్)/u,
  /(?:ఏ|ఏది)\s+(?:రంగు|కలర్)\s+(?:\S+\s+){0,2}(?:తో|కి|కు)(?![\p{L}\p{M}])/u,
  // Romanised Telugu: "navy ki ye rangu baguntundi"
  /(?<![a-z])(?:ki|ku|tho|to|toh|meeda)\s+(?:ye|e|em|ae)\s+(?:rangu|rang|colou?rs?|kalar)(?![a-z])/u,
  /(?<![a-z])(?:ye|em|ae)\s+(?:rangu|rang|colou?rs?|kalar)\s+(?:[a-z]+\s+){0,2}(?:ki|ku|tho|toh)(?![a-z])/u,
];

/**
 * A colour-pairing QUESTION ("what colours go well with navy?", "navy ke saath kaunsa rang", "which colour goes with
 * maroon"): advice, not a shopping request. Needs a colour the lexicon knows, a pairing-question wording, and no
 * garment, budget or look reference (those are requests: "what goes with this shirt", "pants with this shirt under 2000").
 * -> { colors: string[] } (lexicon keys, in the order the shopper said them) | null
 */
function detectColorQuestion(message) {
  const text = matchText(message);
  if (!text || text.length > 200) return null;
  if (!COLOR_PAIR_Q_RES.some((re) => re.test(text))) return null;
  const p = parseMessage(message);
  const s = p.slots;
  if (!s.colors.length || p.mentions.length || s.budget !== undefined || s.targetIndex || (s.categories && s.categories.length)) return null;
  return { colors: [...s.colors] };
}

const ORDINAL_ROMAN = [
  [1, /(?<![a-z])(?:pehla|pehli|pahla|pahli|modati|modatidi|modata)(?![a-z])/u],
  [2, /(?<![a-z])(?:dusra|doosra|dusri|doosri|dusre|doosre|dooja|rendava|randava|rendo|rendovadi)(?![a-z])/u],
  [3, /(?<![a-z])(?:teesra|teesri|teesre|tisra|tisri|moodava|moodo|mudava)(?![a-z])/u],
  [4, /(?<![a-z])(?:chautha|chauthi|chauthe|naalugava|nalugava|naalugo)(?![a-z])/u],
];

/** Ordinal named in the message (1-based), including romanised Hindi/Telugu ("dusra look", "rendo look"). */
function extractOrdinalAny(message) {
  const text = matchText(message);
  const base = extractOrdinal(text);
  if (base) return base;
  for (const [n, re] of ORDINAL_ROMAN) if (re.test(text)) return n;
  return undefined;
}

const AGAIN_RE = /(?<![a-z])(?:again|once more|one more time|back again|phir\s*se|fir\s*se|dobara|dubara|dubaara|malli|marala)(?![a-z])|మళ్ళీ|మళ్లీ|మరోసారి|మరల|फिर से|फिरसे|दोबारा|एक बार और/u;
const SHOW_VERB_RE = /(?<![a-z])(?:show|display|see|bring|pull|open|view|repeat|dikha\w*|chupinch\w*|chupinchu|choopinchu\w*)(?![a-z])|చూపించ|చూపిం|చూడ|दिखा|देखना|देखें/u;
const LOOK_WORD_RE = /(?<![a-z])(?:look|looks|outfit|outfits|option|options)(?![a-z])|లుక్|ఔట్ఫిట్|అవుట్ఫిట్|लुक|आउटफिट|ऑप्शन|विकल्प/u;
const EDIT_WORD_RE = /(?<![a-z])(?:cheaper|cheap|change|swap|replace|switch|keep|remove|add|reduce|lower|try|buy|reserve|compare|why)(?![a-z])|మార్చ|తక్కువ|सस्ता|बदल|रखो|हटा|खरीद|क्यों|ఎందుకు/u;

/** "Show the second look again" / "phir se dikhao" / "malli chupinchu": re-render stored looks. -> { ordinal: number|null } | null */
function detectRedisplay(message) {
  const text = matchText(message);
  if (!text || text.length > 300 || !AGAIN_RE.test(text) || L.intentRe.reset.test(text)) return null;
  const ordinal = extractOrdinalAny(text) || null;
  const showVerb = SHOW_VERB_RE.test(text);
  if (showVerb && !/(?<![a-z])(?:try|buy|reserve)(?![a-z])/u.test(text)) return { ordinal };
  if ((ordinal || LOOK_WORD_RE.test(text)) && !EDIT_WORD_RE.test(text)) return { ordinal };
  return null;
}

module.exports = { parseMessage, extractBudget, MAX_BUDGET, MIN_BUDGET, detectPreference, detectRedisplay, detectColorQuestion, extractOrdinalAny };
