/**
 * Product categories the shopper can NAME ("sherwani", "saree", "shirts", "trousers", "jeans",
 * "jacket", "shoes", "tie", "belt"...). A named category is a HARD filter on the catalog, never a
 * hint: the parser detects it, the engine/composer restrict candidates to it, and when the catalog
 * has none the reply says so truthfully (`closest` names the nearest real alternative).
 *
 * Matching uses the product NAME and category text only (untrusted data, matched, never echoed
 * into a template position other than as the product name).
 */
const { matchText, matcher } = require("./text");

const txt = (it) => matchText(`${it.name || ""} ${it.category || ""}`);
const word = (re) => (it) => re.test(txt(it));

// key -> { slots, gender?, terms (parser), plural labels, test(item), loose?, closestSlots? }
const CATEGORIES = {
  sherwani: {
    slots: ["set"],
    gender: "men",
    terms: ["sherwani", "sherwanis", "jodhpuri", "bandhgala", "achkan", "శేర్వాణీ", "షేర్వాణీ", "షెర్వానీ", "शेरवानी", "जोधपुरी"],
    label: { en: "sherwanis", te: "శేర్వాణీలు", hi: "शेरवानी" },
    test: word(/(?<![a-z])(sherwani|jodhpuri|bandhgala|achkan)/),
  },
  saree: {
    slots: ["set"],
    gender: "women",
    terms: ["saree", "sarees", "sari", "saris", "చీర", "చీరలు", "साड़ी", "साडी", "साड़ियाँ"],
    label: { en: "sarees", te: "చీరలు", hi: "साड़ियाँ" },
    test: word(/(?<![a-z])(saree|sari)/),
  },
  kurta: {
    slots: ["top", "set"],
    terms: ["kurta", "kurtas", "kurti", "kurtis", "కుర్తా", "కుర్తీ", "कुर्ता", "कुर्ती"],
    label: { en: "kurtas", te: "కుర్తాలు", hi: "कुर्ते" },
    test: word(/(?<![a-z])(kurta|kurti)/),
  },
  shirt: {
    slots: ["top"],
    terms: ["shirt", "shirts", "t shirt", "tshirt", "tee", "polo", "షర్ట్", "షర్టు", "టీ షర్ట్", "शर्ट", "टीशर्ट"],
    label: { en: "shirts", te: "షర్టులు", hi: "शर्ट" },
    test: (it) => it.slot === "top" && /(?<![a-z])(shirt|tee|polo)/.test(txt(it)),
  },
  jeans: {
    slots: ["bottom"],
    terms: ["jeans", "jean", "denim pants", "జీన్స్", "जींस"],
    label: { en: "jeans", te: "జీన్స్", hi: "जींस" },
    test: (it) => it.slot === "bottom" && /(?<![a-z])(jeans?|denim)/.test(txt(it)),
    closest: ["trousers"],
  },
  trousers: {
    slots: ["bottom"],
    terms: ["pant", "pants", "trouser", "trousers", "chino", "chinos", "pyjama", "pajama", "bottoms", "ప్యాంట్", "ప్యాంటు", "ప్యాంట్లు", "పైజామా", "पैंट", "पेंट", "ट्राउजर", "पजामा"],
    label: { en: "trousers", te: "ప్యాంట్లు", hi: "पैंट" },
    test: (it) => it.slot === "bottom",
  },
  jacket: {
    slots: ["layer"],
    terms: ["jacket", "jackets", "blazer", "blazers", "coat", "waistcoat", "జాకెట్", "బ్లేజర్", "जैकेट", "ब्लेज़र", "ब्लेजर", "कोट"],
    label: { en: "jackets", te: "జాకెట్లు", hi: "जैकेट" },
    test: (it) => it.slot === "layer",
    loose: /(?<![a-z])(jacket|blazer|bandhgala|waistcoat|coat)/,
  },
  shoes: {
    slots: ["footwear"],
    terms: ["shoe", "shoes", "sneaker", "sneakers", "loafer", "loafers", "sandal", "sandals", "footwear", "mojari", "mojaris", "jutti", "juttis", "heels", "chappal", "చెప్పులు", "షూస్", "షూ", "जूते", "जूता", "चप्पल", "मोजड़ी"],
    label: { en: "shoes", te: "చెప్పులు", hi: "जूते" },
    test: (it) => it.slot === "footwear",
  },
  tie: {
    slots: ["accessory"],
    terms: ["tie", "ties", "necktie", "టై", "टाई"],
    label: { en: "ties", te: "టైలు", hi: "टाई" },
    test: (it) => it.slot === "accessory" && /(?<![a-z])tie(?![a-z])/.test(txt(it)),
  },
  belt: {
    slots: ["accessory"],
    terms: ["belt", "belts", "బెల్ట్", "बेल्ट"],
    label: { en: "belts", te: "బెల్టులు", hi: "बेल्ट" },
    test: (it) => it.slot === "accessory" && /(?<![a-z])belt/.test(txt(it)),
  },
  stole: {
    slots: ["accessory"],
    terms: ["stole", "stoles", "dupatta", "dupattas", "scarf", "చున్నీ", "दुपट्टा"],
    label: { en: "stoles", te: "స్టోల్స్", hi: "स्टोल" },
    test: (it) => it.slot === "accessory" && /(?<![a-z])(stole|dupatta|scarf)/.test(txt(it)),
  },
  watch: {
    slots: ["accessory"],
    terms: ["watch", "watches", "వాచ్", "घड़ी"],
    label: { en: "watches", te: "వాచీలు", hi: "घड़ियाँ" },
    test: (it) => it.slot === "accessory" && /(?<![a-z])watch/.test(txt(it)),
  },
};

const KEYS = Object.keys(CATEGORIES);
const termRes = KEYS.map((k) => [k, new RegExp(matcher(CATEGORIES[k].terms).source, "gu")]);
const EXTRA_SLOTS = new Set(["footwear", "layer", "accessory"]);

const get = (key) => CATEGORIES[key] || null;
const label = (key, lang = "en") => CATEGORIES[key]?.label[lang] || CATEGORIES[key]?.label.en || key;
const matches = (item, key) => !!CATEGORIES[key] && CATEGORIES[key].test(item);
const matchesAny = (item, keys) => Array.isArray(keys) && keys.some((k) => matches(item, k));
const isExtraCategory = (key) => !!CATEGORIES[key] && CATEGORIES[key].slots.every((s) => EXTRA_SLOTS.has(s));

/** [{ key, index, end }] in text order. A longer hit swallows an overlapping shorter one ("t shirt" vs "shirt"). */
function findCategories(text) {
  const hits = [];
  for (const [key, re] of termRes) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      hits.push({ key, index: m.index, end: m.index + m[0].length, text: m[0] });
    }
  }
  const kept = hits.filter((h) => !hits.some((o) => o !== h && o.index <= h.index && o.end >= h.end && o.end - o.index > h.end - h.index));
  return kept.sort((a, b) => a.index - b.index);
}

/** What kind of one-piece look a set is, so "another saree" never swaps in a men's kurta set. */
function kindOf(item) {
  if (!item || item.slot !== "set") return null;
  for (const k of ["sherwani", "saree", "kurta"]) if (matches(item, k)) return k;
  return null;
}

/** Items nearest to a category the catalog does not stock: same-slot pieces, or named alike (a "jacket" in a kurta set's name). */
function closestItems(key, items) {
  const def = CATEGORIES[key];
  if (!def) return [];
  const own = (it) => def.test(it);
  const loose = def.loose ? items.filter((it) => !own(it) && def.loose.test(txt(it))) : [];
  const related = (def.closest || []).flatMap((k) => items.filter((it) => matches(it, k)));
  const sameSlot = items.filter((it) => !own(it) && def.slots.includes(it.slot));
  const seen = new Set();
  return [...loose, ...related, ...sameSlot].filter((it) => (seen.has(it.productId) ? false : (seen.add(it.productId), true)));
}

module.exports = { CATEGORIES, KEYS, EXTRA_SLOTS, get, label, matches, matchesAny, isExtraCategory, findCategories, kindOf, closestItems };
