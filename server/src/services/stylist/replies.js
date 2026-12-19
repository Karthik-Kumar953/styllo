/**
 * Templated replies (en / te / hi). Used whenever the LLM is unavailable or its
 * phrasing fails validation. Product names stay as in the catalog.
 */
const { formatINR } = require("./text");
const { CITIES } = require("./lexicon");
const { extraTemplates, COLOR_NAMES } = require("./repliesExtra");

const SLOT = {
  en: { top: "top", bottom: "bottoms", footwear: "footwear", layer: "jacket", accessory: "accessory", set: "outfit piece" },
  te: { top: "టాప్", bottom: "ప్యాంట్ / బాటమ్", footwear: "చెప్పులు", layer: "జాకెట్", accessory: "యాక్సెసరీ", set: "సెట్" },
  hi: { top: "टॉप", bottom: "बॉटम", footwear: "जूते", layer: "जैकेट", accessory: "एक्सेसरी", set: "सेट" },
};
const STYLE = {
  en: { traditional: "Traditional", formal: "Formal", "indo-western": "Indo-Western", casual: "Casual" },
  te: { traditional: "సంప్రదాయ", formal: "ఫార్మల్", "indo-western": "ఇండో-వెస్ట్రన్", casual: "కాజువల్" },
  hi: { traditional: "पारंपरिक", formal: "फॉर्मल", "indo-western": "इंडो-वेस्टर्न", casual: "कैज़ुअल" },
};
const OCCASION = {
  en: { wedding: "wedding", reception: "reception", sangeet: "sangeet", mehendi: "mehendi", festival: "festival", puja: "puja", party: "party", office: "office", interview: "interview", date: "date", college: "college", outing: "outing", "daytime event": "daytime event", "evening event": "evening event" },
  te: { wedding: "పెళ్లి", reception: "రిసెప్షన్", sangeet: "సంగీత్", mehendi: "మెహందీ", festival: "పండుగ", puja: "పూజ", party: "పార్టీ", office: "ఆఫీస్", interview: "ఇంటర్వ్యూ", date: "డేట్", college: "కాలేజ్", outing: "విహారం", "daytime event": "పగటి కార్యక్రమం", "evening event": "సాయంత్రం కార్యక్రమం" },
  hi: { wedding: "शादी", reception: "रिसेप्शन", sangeet: "संगीत", mehendi: "मेहंदी", festival: "त्योहार", puja: "पूजा", party: "पार्टी", office: "ऑफिस", interview: "इंटरव्यू", date: "डेट", college: "कॉलेज", outing: "घूमना", "daytime event": "दिन का कार्यक्रम", "evening event": "शाम का कार्यक्रम" },
};

const STYLE_KEYS = ["traditional", "formal", "indo-western", "casual"];

const stringsCache = new Map();
function strings(lang) {
  if (!stringsCache.has(lang)) stringsCache.set(lang, buildStrings(lang));
  return stringsCache.get(lang);
}

function buildStrings(lang) {
  const slotName = (s) => SLOT[lang]?.[s] || SLOT.en[s] || s;
  const occ = (o) => OCCASION[lang]?.[o] || o;
  const styleName = (s) => STYLE[lang]?.[s] || s;
  const fmt = formatINR;
  const cityName = (city) => {
    if (!city || lang === "en") return city || "";
    const key = String(city).toLowerCase();
    const re = lang === "te" ? /[\u0c00-\u0c7f]/ : /[\u0900-\u097f]/;
    const alias = (CITIES[key] || []).find((w) => re.test(w));
    return alias || city;
  };
  // Colours the catalog reports that we have no word for are left out of non-English replies rather than leaking English.
  const colorName = (c) => (!c ? "" : lang === "en" ? c : COLOR_NAMES[lang]?.[c] || "");
  const where = (city) => (city ? { en: ` in ${cityName(city)}`, te: ` (${cityName(city)})`, hi: ` (${cityName(city)})` }[lang] : "");

  const T = {
    en: {
      needOccasion: () => "Happy to help. What is the occasion: a wedding, office, party, festival or something casual? You can also tell me your budget in rupees.",
      askStyle: ({ occasion, city }) => `For your ${occ(occasion)}${where(city)}, which style do you prefer?`,
      askAnchorColor: ({ slot }) => `What colour is the ${slotName(slot)} you want to match? I will build around it.`,
      ack: ({ parts }) => `Noted: ${parts.join(", ")}. ${"What is the occasion, so I can pick outfits?"}`,
      intro: ({ n, budget, occasion, city, noBudget }) =>
        `Here ${n === 1 ? "is 1 outfit" : `are ${n} outfits`}${occasion ? ` for your ${occ(occasion)}${where(city)}` : ""}${budget ? ` within ${fmt(budget)}` : ""}. Totals add up the listed item prices.${noBudget ? " Tell me a budget and I will filter by it." : ""}`,
      line: ({ i, outfit }) => `Look ${i}: ${outfit.title}, ${outfit.total ? fmt(outfit.total) : "nothing to buy"}.`,
      noMatch: ({ budget, cheapest, empty }) =>
        empty
          ? "I could not find matching items in stock right now, so I have nothing to show. I will not make up products."
          : `Nothing in stock fits ${fmt(budget)} with your preferences.${cheapest ? ` The lowest total I can build is ${fmt(cheapest)}.` : ""} Would you like to raise the budget?`,
      relaxedStyle: () => "I could not match the style exactly, so these are the closest options.",
      relaxedColors: () => "I could not find your colour in stock, so these are the closest options.",
      demo: () => "These are demo items, not real stock.",
      demoDown: () => "The live catalog is unavailable, so these are demo items, not real stock.",
      cheaperDone: ({ n, from, to, notes }) => `I made look ${n} cheaper: ${fmt(to)} instead of ${fmt(from)}.${notes.length ? ` ${notes.join(" ")}` : ""} Your occasion, style and other preferences are unchanged.`,
      cheaperNone: ({ n, total }) => `Look ${n} (${fmt(total)}) is already the lowest-priced version I can build with your preferences.`,
      cheaperNoOutfit: () => "Tell me the occasion first and I will keep prices low from the start.",
      noteSwap: ({ slot, from, to }) => `Swapped the ${slotName(slot)}: ${from} became ${to}.`,
      noteRemove: ({ slot, from }) => `Left out the optional ${slotName(slot)} (${from}).`,
      noteRecompose: () => "I rebuilt this look with lower-priced pieces.",
      changeDone: ({ n, slot, from, to, total }) => `Look ${n}: swapped the ${slotName(slot)}${from ? ` (${from})` : ""} for ${to.name} at ${fmt(to.price)}. New total ${fmt(total)}.`,
      changeNone: ({ slot }) => `I could not find another ${slotName(slot)} in stock that fits your budget and preferences.`,
      changeOwned: ({ slot }) => `That ${slotName(slot)} is from your own wardrobe, so I left it as it is.`,
      noOutfit: () => "I do not have an outfit yet. Tell me the occasion and budget and I will suggest some.",
      colorDone: ({ n, color, to, total }) => `Look ${n}: switched to ${to.name}${color ? ` in ${color}` : ""}. New total ${fmt(total)}.`,
      wardrobeDone: ({ n }) => `Here ${n === 1 ? "is 1 outfit" : `are ${n} outfits`} from your own wardrobe. Nothing to buy.`,
      wardrobeEmpty: () => "I do not see any items in your wardrobe yet. Add some first, or ask me for new outfit ideas.",
      wardrobeMissing: ({ slots }) => `Your wardrobe has no ${slots.map(slotName).join(" or ")} for this. Ideas are listed as suggestions, not products.`,
      tryOn: ({ n }) => `Opening Mirror for look ${n}. You confirm your photos there before anything is generated.`,
      tryOnNone: () => "Pick an outfit first, then I can open it in Mirror.",
      stores: ({ stores, demo }) => (demo ? "These are demo items, so there are no real stores to show." : `You can find these at: ${stores.map((s) => s.storeName).join(", ")}. Availability is as last reported by each store.`),
      storesNone: () => "I have no store information for the current outfits yet.",
      compare: ({ rows }) => rows.map((r) => `Look ${r.n}: ${fmt(r.total)}, ${r.pieces} pieces${r.colors ? `, ${r.colors}` : ""}.`).join(" "),
      compareDiff: ({ a, b, diff }) => ` Look ${a} costs ${fmt(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than look ${b}.`,
      compareNeed: () => "I need at least two outfits to compare. Ask for recommendations first.",
      reset: () => "Cleared. We are starting fresh. What would you like to wear?",
      selected: ({ n }) => `Got it, look ${n} is selected. I can make it cheaper, change one item, show it in another colour or open it in Mirror.`,
      selectNone: () => "I do not have that look. Pick one of the outfits shown.",
      explain: ({ n, title, facts, second }) =>
        `From the item data, look ${n} is ${title}. ${facts.join(" ")} That is my styling view, not a measurement.${second ? ` A second option is look ${second}.` : ""}`,
      factPair: ({ a, b, kind }) => ({ neutral: `${a} and ${b} work together because one of them is a neutral.`, tonal: `${a} on ${b} keeps the look tonal.`, pair: `${a} with ${b} is a well-known colour pairing.`, contrast: `${a} with ${b} is a bolder contrast.` })[kind],
      factStyle: ({ style, occasion }) => `It matches the ${styleName(style)} style${occasion ? ` suited to a ${occ(occasion)}` : ""}.`,
      factBudget: ({ total, budget }) => `The total is ${fmt(total)}${budget ? ` against your ${fmt(budget)} budget` : ""}.`,
      clarify: () => "I did not quite catch that. Tell me the occasion, your budget in rupees, or the style you like.",
      budgetOnly: ({ budget }) => `Budget set to ${fmt(budget)}.`,
    },
    te: {
      needOccasion: () => "తప్పకుండా. ఏ సందర్భం కోసం: పెళ్లి, ఆఫీస్, పార్టీ, పండుగ లేదా కాజువల్? మీ బడ్జెట్ కూడా రూపాయల్లో చెప్పండి.",
      askStyle: ({ occasion, city }) => `మీ ${occ(occasion)}${where(city)} కోసం ఏ స్టైల్ కావాలి?`,
      askAnchorColor: ({ slot }) => `మీరు మ్యాచ్ చేయాలనుకుంటున్న ${slotName(slot)} రంగు ఏమిటి? దానికి తగ్గట్టు సూచిస్తాను.`,
      ack: ({ parts }) => `సరే: ${parts.join(", ")}. ఏ సందర్భం కోసం కావాలి?`,
      intro: ({ n, budget, occasion, city, noBudget }) =>
        `${occasion ? `మీ ${occ(occasion)}${where(city)} కోసం ` : ""}${n} ఔట్‌ఫిట్${n === 1 ? "" : "లు"} ఇక్కడ ఉన్నాయి${budget ? `, ${fmt(budget)} లోపు` : ""}. మొత్తం అంటే చూపిన వస్తువుల ధరల మొత్తం.${noBudget ? " బడ్జెట్ చెబితే దానికి తగ్గట్టు ఫిల్టర్ చేస్తాను." : ""}`,
      line: ({ i, outfit }) => `లుక్ ${i}: ${outfit.title}, ${outfit.total ? fmt(outfit.total) : "కొనాల్సింది ఏమీ లేదు"}.`,
      noMatch: ({ budget, cheapest, empty }) =>
        empty
          ? "ప్రస్తుతం స్టాక్‌లో సరిపోయే వస్తువులు కనిపించలేదు. నేను ఉత్పత్తులను కల్పించను."
          : `${fmt(budget)} లోపు మీ ఇష్టాలకు సరిపోయేవి స్టాక్‌లో లేవు.${cheapest ? ` నేను చేయగల అతి తక్కువ మొత్తం ${fmt(cheapest)}.` : ""} బడ్జెట్ పెంచుతారా?`,
      relaxedStyle: () => "స్టైల్ పూర్తిగా సరిపోలేదు, కాబట్టి దగ్గరి ఎంపికలు ఇవి.",
      relaxedColors: () => "మీ రంగు స్టాక్‌లో లేదు, కాబట్టి దగ్గరి ఎంపికలు ఇవి.",
      demo: () => "ఇవి డెమో వస్తువులు, నిజమైన స్టాక్ కాదు.",
      demoDown: () => "లైవ్ కేటలాగ్ అందుబాటులో లేదు, కాబట్టి ఇవి డెమో వస్తువులు, నిజమైన స్టాక్ కాదు.",
      cheaperDone: ({ n, from, to, notes }) => `లుక్ ${n} ను తక్కువ ధరకు మార్చాను: ${fmt(from)} బదులు ${fmt(to)}.${notes.length ? ` ${notes.join(" ")}` : ""} మీ సందర్భం, స్టైల్, ఇతర ఇష్టాలు మారలేదు.`,
      cheaperNone: ({ n, total }) => `లుక్ ${n} (${fmt(total)}) ఇప్పటికే మీ ఇష్టాలతో నేను చేయగల అతి తక్కువ ధర.`,
      cheaperNoOutfit: () => "ముందు సందర్భం చెప్పండి, మొదటినుంచే తక్కువ ధరల్లో సూచిస్తాను.",
      noteSwap: ({ slot, from, to }) => `${slotName(slot)} మార్చాను: ${from} బదులు ${to}.`,
      noteRemove: ({ slot, from }) => `ఐచ్ఛిక ${slotName(slot)} (${from}) తీసేశాను.`,
      noteRecompose: () => "తక్కువ ధర వస్తువులతో ఈ లుక్ మళ్లీ రూపొందించాను.",
      changeDone: ({ n, slot, from, to, total }) => `లుక్ ${n}: ${slotName(slot)}${from ? ` (${from})` : ""} బదులు ${to.name} (${fmt(to.price)}). కొత్త మొత్తం ${fmt(total)}.`,
      changeNone: ({ slot }) => `మీ బడ్జెట్‌కు, ఇష్టాలకు సరిపోయే మరో ${slotName(slot)} స్టాక్‌లో దొరకలేదు.`,
      changeOwned: ({ slot }) => `ఆ ${slotName(slot)} మీ వార్డ్‌రోబ్‌లోనిది, కాబట్టి మార్చలేదు.`,
      noOutfit: () => "ఇంకా ఔట్‌ఫిట్ లేదు. సందర్భం, బడ్జెట్ చెప్పండి, సూచిస్తాను.",
      colorDone: ({ n, color, to, total }) => `లుక్ ${n}: ${to.name}${color ? ` (${color})` : ""} కు మార్చాను. కొత్త మొత్తం ${fmt(total)}.`,
      wardrobeDone: ({ n }) => `మీ వార్డ్‌రోబ్ నుంచే ${n} ఔట్‌ఫిట్${n === 1 ? "" : "లు"} ఇక్కడ ఉన్నాయి. కొనాల్సింది ఏమీ లేదు.`,
      wardrobeEmpty: () => "మీ వార్డ్‌రోబ్‌లో ఇంకా వస్తువులు కనిపించలేదు. ముందు జోడించండి, లేదా కొత్త ఐడియాలు అడగండి.",
      wardrobeMissing: ({ slots }) => `మీ వార్డ్‌రోబ్‌లో ${slots.map(slotName).join(" / ")} లేదు. సూచనలు ఉత్పత్తులు కావు, ఐడియాలు మాత్రమే.`,
      tryOn: ({ n }) => `లుక్ ${n} కోసం మిర్రర్ తెరుస్తున్నాను. ఏదైనా తయారు చేసే ముందు అక్కడ మీ ఫోటోలను ధృవీకరిస్తారు.`,
      tryOnNone: () => "ముందు ఒక ఔట్‌ఫిట్ ఎంచుకోండి, తర్వాత మిర్రర్‌లో తెరుస్తాను.",
      stores: ({ stores, demo }) => (demo ? "ఇవి డెమో వస్తువులు, కాబట్టి నిజమైన స్టోర్లు లేవు." : `ఇవి ఇక్కడ దొరుకుతాయి: ${stores.map((s) => s.storeName).join(", ")}. లభ్యత ప్రతి స్టోర్ చివరిగా చెప్పినదే.`),
      storesNone: () => "ప్రస్తుత ఔట్‌ఫిట్‌లకు స్టోర్ సమాచారం లేదు.",
      compare: ({ rows }) => rows.map((r) => `లుక్ ${r.n}: ${fmt(r.total)}, ${r.pieces} వస్తువులు${r.colors ? `, ${r.colors}` : ""}.`).join(" "),
      compareDiff: ({ a, b, diff }) => ` లుక్ ${a}, లుక్ ${b} కంటే ${fmt(Math.abs(diff))} ${diff > 0 ? "ఎక్కువ" : "తక్కువ"}.`,
      compareNeed: () => "పోల్చడానికి కనీసం రెండు ఔట్‌ఫిట్‌లు కావాలి. ముందు సూచనలు అడగండి.",
      reset: () => "క్లియర్ చేశాను. మళ్లీ మొదలుపెడదాం. ఏం వేసుకోవాలనుకుంటున్నారు?",
      selected: ({ n }) => `సరే, లుక్ ${n} ఎంచుకున్నాను. ధర తగ్గించడం, ఒక వస్తువు మార్చడం, వేరే రంగు లేదా మిర్రర్‌లో చూడటం చేయగలను.`,
      selectNone: () => "ఆ లుక్ నా దగ్గర లేదు. చూపిన వాటిలో ఒకటి ఎంచుకోండి.",
      explain: ({ n, title, facts, second }) => `వస్తువుల వివరాల ప్రకారం లుక్ ${n}: ${title}. ${facts.join(" ")} ఇది నా స్టైలింగ్ అభిప్రాయం, కొలత కాదు.${second ? ` రెండో ఎంపిక లుక్ ${second}.` : ""}`,
      factPair: ({ a, b, kind }) => ({ neutral: `${a}, ${b} బాగా సరిపోతాయి, ఎందుకంటే ఒకటి న్యూట్రల్ రంగు.`, tonal: `${a}, ${b} ఒకే రంగు ఛాయలో ఉంటాయి.`, pair: `${a}, ${b} ప్రసిద్ధ రంగుల జోడీ.`, contrast: `${a}, ${b} బలమైన కాంట్రాస్ట్.` })[kind],
      factStyle: ({ style, occasion }) => `ఇది ${styleName(style)} స్టైల్‌కు సరిపోతుంది${occasion ? `, ${occ(occasion)} కు తగినది` : ""}.`,
      factBudget: ({ total, budget }) => `మొత్తం ${fmt(total)}${budget ? `, మీ ${fmt(budget)} బడ్జెట్‌లో` : ""}.`,
      clarify: () => "నాకు సరిగా అర్థం కాలేదు. సందర్భం, రూపాయల్లో బడ్జెట్ లేదా మీకు నచ్చిన స్టైల్ చెప్పండి.",
      budgetOnly: ({ budget }) => `బడ్జెట్ ${fmt(budget)} గా పెట్టాను.`,
    },
    hi: {
      needOccasion: () => "ज़रूर। किस मौके के लिए चाहिए: शादी, ऑफिस, पार्टी, त्योहार या कैज़ुअल? अपना बजट रुपयों में भी बताइए।",
      askStyle: ({ occasion, city }) => `आपकी ${occ(occasion)}${where(city)} के लिए कौन सा स्टाइल पसंद है?`,
      askAnchorColor: ({ slot }) => `जिस ${slotName(slot)} से मैच करना है उसका रंग क्या है? मैं उसी के हिसाब से सुझाऊँगा।`,
      ack: ({ parts }) => `ठीक है: ${parts.join(", ")}। किस मौके के लिए चाहिए?`,
      intro: ({ n, budget, occasion, city, noBudget }) =>
        `${occasion ? `आपकी ${occ(occasion)}${where(city)} के लिए ` : ""}${n} आउटफिट${n === 1 ? "" : " "}${budget ? ` ${fmt(budget)} के अंदर` : ""} ये रहे। कुल राशि दिखाई गई चीज़ों की कीमतों का जोड़ है।${noBudget ? " बजट बताइए तो उसी के हिसाब से छाँटूँगा।" : ""}`,
      line: ({ i, outfit }) => `लुक ${i}: ${outfit.title}, ${outfit.total ? fmt(outfit.total) : "कुछ खरीदना नहीं"}।`,
      noMatch: ({ budget, cheapest, empty }) =>
        empty
          ? "अभी स्टॉक में मेल खाती चीज़ें नहीं मिलीं, इसलिए दिखाने को कुछ नहीं है। मैं प्रोडक्ट गढ़ूँगा नहीं।"
          : `${fmt(budget)} के अंदर आपकी पसंद का कुछ स्टॉक में नहीं है।${cheapest ? ` सबसे कम कुल राशि ${fmt(cheapest)} बनती है।` : ""} क्या बजट बढ़ाएँगे?`,
      relaxedStyle: () => "स्टाइल पूरी तरह मेल नहीं खाया, इसलिए ये सबसे करीबी विकल्प हैं।",
      relaxedColors: () => "आपका रंग स्टॉक में नहीं मिला, इसलिए ये सबसे करीबी विकल्प हैं।",
      demo: () => "ये डेमो आइटम हैं, असली स्टॉक नहीं।",
      demoDown: () => "लाइव कैटलॉग उपलब्ध नहीं है, इसलिए ये डेमो आइटम हैं, असली स्टॉक नहीं।",
      cheaperDone: ({ n, from, to, notes }) => `लुक ${n} को सस्ता कर दिया: ${fmt(from)} की जगह ${fmt(to)}।${notes.length ? ` ${notes.join(" ")}` : ""} आपका मौका, स्टाइल और बाकी पसंद वैसी ही हैं।`,
      cheaperNone: ({ n, total }) => `लुक ${n} (${fmt(total)}) आपकी पसंद में मेरा बनाया सबसे सस्ता विकल्प है।`,
      cheaperNoOutfit: () => "पहले मौका बताइए, मैं शुरू से कम कीमत वाले सुझाव दूँगा।",
      noteSwap: ({ slot, from, to }) => `${slotName(slot)} बदला: ${from} की जगह ${to}।`,
      noteRemove: ({ slot, from }) => `वैकल्पिक ${slotName(slot)} (${from}) हटा दिया।`,
      noteRecompose: () => "कम कीमत वाली चीज़ों से यह लुक दोबारा बनाया।",
      changeDone: ({ n, slot, from, to, total }) => `लुक ${n}: ${slotName(slot)}${from ? ` (${from})` : ""} की जगह ${to.name} (${fmt(to.price)}) लिया। नया कुल ${fmt(total)}।`,
      changeNone: ({ slot }) => `आपके बजट और पसंद में फिट होने वाला दूसरा ${slotName(slot)} स्टॉक में नहीं मिला।`,
      changeOwned: ({ slot }) => `वह ${slotName(slot)} आपकी अपनी अलमारी का है, इसलिए नहीं बदला।`,
      noOutfit: () => "अभी कोई आउटफिट नहीं है। मौका और बजट बताइए, मैं सुझाऊँगा।",
      colorDone: ({ n, color, to, total }) => `लुक ${n}: ${to.name}${color ? ` (${color})` : ""} में बदला। नया कुल ${fmt(total)}।`,
      wardrobeDone: ({ n }) => `आपकी अपनी अलमारी से ${n} आउटफिट ये रहे। कुछ खरीदना नहीं है।`,
      wardrobeEmpty: () => "आपकी अलमारी में अभी कोई आइटम नहीं दिखा। पहले जोड़िए, या नए आउटफिट आइडिया माँगिए।",
      wardrobeMissing: ({ slots }) => `आपकी अलमारी में ${slots.map(slotName).join(" / ")} नहीं है। सुझाव सिर्फ़ आइडिया हैं, प्रोडक्ट नहीं।`,
      tryOn: ({ n }) => `लुक ${n} के लिए मिरर खोल रहा हूँ। कुछ भी बनने से पहले आप वहाँ अपनी फ़ोटो की पुष्टि करेंगे।`,
      tryOnNone: () => "पहले एक आउटफिट चुनिए, फिर मिरर में खोलूँगा।",
      stores: ({ stores, demo }) => (demo ? "ये डेमो आइटम हैं, इसलिए दिखाने को असली दुकानें नहीं हैं।" : `ये यहाँ मिलेंगे: ${stores.map((s) => s.storeName).join(", ")}। उपलब्धता हर दुकान की आख़िरी जानकारी के अनुसार है।`),
      storesNone: () => "मौजूदा आउटफिट के लिए अभी दुकान की जानकारी नहीं है।",
      compare: ({ rows }) => rows.map((r) => `लुक ${r.n}: ${fmt(r.total)}, ${r.pieces} चीज़ें${r.colors ? `, ${r.colors}` : ""}।`).join(" "),
      compareDiff: ({ a, b, diff }) => ` लुक ${a}, लुक ${b} से ${fmt(Math.abs(diff))} ${diff > 0 ? "महँगा" : "सस्ता"} है।`,
      compareNeed: () => "तुलना के लिए कम से कम दो आउटफिट चाहिए। पहले सुझाव माँगिए।",
      reset: () => "साफ़ कर दिया। नए सिरे से शुरू करते हैं। आप क्या पहनना चाहेंगे?",
      selected: ({ n }) => `ठीक है, लुक ${n} चुना गया। मैं इसे सस्ता कर सकता हूँ, एक आइटम बदल सकता हूँ, दूसरा रंग दिखा सकता हूँ या मिरर में खोल सकता हूँ।`,
      selectNone: () => "वह लुक मेरे पास नहीं है। दिखाए गए आउटफिट में से चुनिए।",
      explain: ({ n, title, facts, second }) => `आइटम की जानकारी के अनुसार लुक ${n}: ${title}। ${facts.join(" ")} यह मेरी स्टाइलिंग राय है, माप नहीं।${second ? ` दूसरा विकल्प लुक ${second} है।` : ""}`,
      factPair: ({ a, b, kind }) => ({ neutral: `${a} और ${b} अच्छे लगते हैं क्योंकि एक रंग न्यूट्रल है।`, tonal: `${a} और ${b} एक ही रंग-परिवार में हैं।`, pair: `${a} और ${b} जानी-मानी रंग जोड़ी है।`, contrast: `${a} और ${b} का कंट्रास्ट गहरा है।` })[kind],
      factStyle: ({ style, occasion }) => `यह ${styleName(style)} स्टाइल से मेल खाता है${occasion ? `, ${occ(occasion)} के लिए सही` : ""}।`,
      factBudget: ({ total, budget }) => `कुल ${fmt(total)}${budget ? `, आपके ${fmt(budget)} बजट में` : ""}।`,
      clarify: () => "मैं ठीक से समझ नहीं पाया। मौका, रुपयों में बजट या पसंदीदा स्टाइल बताइए।",
      budgetOnly: ({ budget }) => `बजट ${fmt(budget)} रखा।`,
    },
  };
  const helpers = { fmt, slotName, styleName, occ, where, colorName, cityName };
  const t = { ...(T[lang] || T.en), ...extraTemplates(lang in T ? lang : "en", helpers) };
  return { t, slotName, styleName, occ, fmt, colorName, cityName };
}

function styleOptions(lang) {
  return STYLE_KEYS.map((k) => ({ value: k, label: STYLE[lang]?.[k] || STYLE.en[k] }));
}

module.exports = { strings, styleOptions, STYLE_KEYS };
