/**
 * Templates added in M9 (reference resolution, pins, item-level explanations,
 * honest budget / city / confirmation messages) plus overrides of older ones
 * that needed new parameters. Merged over the base tables in replies.js.
 * Every sentence exists in en / te / hi so non-English replies stay in one
 * language; only product names, store names and rupee figures are verbatim.
 */
const COLOR_NAMES = {
  te: { black: "నలుపు", white: "తెలుపు", grey: "బూడిద", navy: "నేవీ", blue: "నీలం", red: "ఎరుపు", maroon: "మెరూన్", green: "ఆకుపచ్చ", olive: "ఆలివ్", teal: "టీల్", yellow: "పసుపు", mustard: "మస్టర్డ్", orange: "నారింజ", pink: "గులాబీ", purple: "ఊదా", brown: "గోధుమ", beige: "బేజ్", cream: "క్రీమ్", ivory: "ఐవరీ", gold: "బంగారు" },
  hi: { black: "काला", white: "सफेद", grey: "ग्रे", navy: "नेवी", blue: "नीला", red: "लाल", maroon: "मरून", green: "हरा", olive: "ऑलिव", teal: "टील", yellow: "पीला", mustard: "सरसों", orange: "नारंगी", pink: "गुलाबी", purple: "बैंगनी", brown: "भूरा", beige: "बेज", cream: "क्रीम", ivory: "आइवरी", gold: "सुनहरा" },
};

function extraTemplates(lang, h) {
  const { fmt, slotName, occ, where, colorName, cityName } = h;
  const list = (slots) => slots.map(slotName).join(lang === "en" ? " and " : " / ");
  const extrasText = (extras) => extras.map((e) => `${slotName(e.slot)} (${fmt(e.price)})`).join(", ");
  const timeText = {
    en: { day: " for the daytime", evening: " for the evening" },
    te: { day: " పగటి సమయానికి", evening: " సాయంత్రానికి" },
    hi: { day: " दिन के समय के लिए", evening: " शाम के लिए" },
  }[lang];
  const genderWord = (g) => ({ en: { men: "men", women: "women" }, te: { men: "పురుషుల", women: "మహిళల" }, hi: { men: "पुरुषों", women: "महिलाओं" } })[lang]?.[g] || g;
  const cap = (x) => (lang === "en" && x ? x[0].toUpperCase() + x.slice(1) : x);

  const en = {
    titleJoin: " with ",
    intro: ({ n, budget, occasion, city, noBudget, each, time }) =>
      `Here ${n === 1 ? "is 1 outfit" : `are ${n} outfits`}${occasion ? ` for your ${occ(occasion)}${where(city)}` : ""}${time && timeText[time] ? timeText[time] : ""}${budget ? ` within ${fmt(budget)}${each && n > 1 ? " each" : ""}` : ""}. Totals add up the listed item prices.${noBudget ? " Tell me a budget and I will filter by it." : ""}`,
    line: ({ i, outfit, extras = [] }) =>
      `Look ${i}: ${outfit.title}, ${outfit.total ? fmt(outfit.total) : "nothing to buy"}.${extras.length ? ` The total includes optional ${extrasText(extras)}.` : ""}`,
    elsewhere: ({ city, names }) => `Not in stock in ${cityName(city)}: ${names.join(", ")} ${names.length === 1 ? "is" : "are"} only available in other cities.`,
    noneUnder: ({ budget, name, price }) => `Nothing in the catalog is priced under ${fmt(budget)}. The lowest-priced item I can see is ${name} at ${fmt(price)}. Would you like to raise the budget?`,
    askLook: () => "Which look do you mean?",
    kept: ({ n, slots }) => `Noted. I will keep the ${list(slots)} in look ${n} whenever I change it.`,
    keepNone: () => "Show me some looks first, then tell me which piece to keep.",
    cheaperDone: ({ n, from, to, notes, kept = [] }) =>
      `I made look ${n} cheaper: ${fmt(to)} instead of ${fmt(from)}.${notes.length ? ` ${notes.join(" ")}` : ""}${kept.length ? ` The ${list(kept)} stays exactly as it was.` : ""} Your occasion, style and other preferences are unchanged.`,
    cheaperPinned: ({ n, total, kept }) => `I cannot make look ${n} cheaper while keeping the ${list(kept)}: at ${fmt(total)} it is already the lowest-priced version I can build around it.`,
    newConversation: () => "I could not find your earlier conversation, so we are starting fresh.",
    tryOn: ({ n, name }) => `Ready to try look ${n} (${name}) in Mirror. Please confirm below. Nothing is generated here; Mirror asks for your photo and consent first.`,
    wardrobeSignedOut: () => "Please sign in to use your wardrobe. Until then I can suggest outfits from the store catalog.",
    wardrobeError: () => "I could not load your wardrobe right now. Please try again, or ask me for outfits from the store catalog.",
    wardrobeScopeOff: () => "Wardrobe items have no price, so for a budget I am looking at store items instead.",
    ownedItem: ({ color, slot }) => `Your ${colorName(color) ? `${colorName(color)} ` : ""}${slotName(slot)}`,
    setComplete: () => "That piece is a complete outfit on its own, so there is nothing to match it with.",
    capCount: ({ n }) => `I can show up to ${n} looks at a time.`,
    noSlotInLook: ({ slot }) => `That look has no ${slotName(slot)}.`,
    explainItem: ({ n, name, facts, alt }) =>
      `About the ${name} in look ${n}: ${facts.join(" ")}${alt ? ` One alternative is ${alt.name} at ${fmt(alt.price)}.` : ""} That is my styling view, not a measurement.`,
    factItem: ({ color, price, store }) => `It is${colorName(color) ? ` ${colorName(color)} and` : ""} listed at ${fmt(price)}${store ? ` at ${store}` : ""}.`,
    factPair: ({ a, b, kind, neutral, accent }) =>
      ({
        tonal: `${cap(colorName(a))} on ${colorName(b)} keeps the look tonal.`,
        neutrals: `${cap(colorName(a))} and ${colorName(b)} are both neutrals, so they are easy to combine.`,
        neutral: `${cap(colorName(accent))} pairs easily with neutral ${colorName(neutral)}.`,
        pair: `${cap(colorName(a))} with ${colorName(b)} is a well-known colour pairing.`,
        contrast: `${cap(colorName(a))} with ${colorName(b)} is a bolder contrast.`,
      })[kind],
    scope: () => "I can suggest outfits from the in-stock catalog, make them cheaper, compare them and open one in Mirror. I cannot help with that topic. Reserving or buying happens only through the Reserve button or checkout.",
    payment: () => "I cannot take payments or charge a card. Reserving or buying happens only through the Reserve button and checkout, where you confirm each step yourself.",
    reserveNone: () => "Show me some outfits first, then I can set up a reservation for you to confirm.",
    reserveAsk: ({ n, names }) => `To reserve look ${n} (${names.join(", ")}), press Reserve below and confirm. Nothing is reserved until you confirm.`,
    addedExtra: ({ parts }) => `Added optional extras: ${parts.map((p) => `look ${p.n} gets ${p.name} (${fmt(p.price)}), new total ${fmt(p.total)}`).join("; ")}.`,
    addNoRoom: ({ ns, budget }) => `${ns.map((n) => `Look ${n}`).join(", ")} ${budget ? `would go over your ${fmt(budget)} budget` : "has no room"} with that extra, so I left ${ns.length === 1 ? "it" : "them"} unchanged.`,
    addHas: ({ ns }) => `${ns.map((n) => `Look ${n}`).join(", ")} already ${ns.length === 1 ? "has" : "have"} one.`,
    noCategory: ({ names, gender }) => `The catalog has no ${names.join(" or ")}${gender ? ` for ${genderWord(gender)}` : ""} in stock right now.`,
    noCategoryUnder: ({ label, budget, name, price }) => `No ${label} fit ${fmt(budget)}. The lowest-priced one I have is ${name} at ${fmt(price)}. Would you like to raise the budget?`,
    closestTo: ({ label, looks, names }) => `The nearest alternative to ${label}, which is not the same thing: ${looks.map((n, i) => `look ${n} (${names[i]})`).join(" and ")}.`,
    relaxedOccasion: () => "I could not find anything more formal in stock, so these include casual pieces.",
    genderUnisex: ({ gender }) => `Nothing in this selection is specifically labelled for ${genderWord(gender)}; the catalog lists these pieces as unisex.`,
    removedExtra: ({ label, parts }) => `Removed ${label} from ${parts.map((p) => `look ${p.n} (new total ${fmt(p.total)})`).join(", ")}. I will keep it out of new looks too.`,
    removeNone: ({ label }) => `None of the looks has ${label}. I will keep it out of new looks.`,
    noLookHas: ({ slot }) => `None of the looks has a ${slotName(slot)}.`,
    replacedLook: ({ n, title, total }) => `Look ${n} is now ${title}, ${fmt(total)}. The other looks are unchanged.`,
    factFamily: ({ slot }) => `It is chosen to stay in the same style family as the rest of the ${slotName(slot)} pairing.`,
  };

  const te = {
    titleJoin: " తో ",
    intro: ({ n, budget, occasion, city, noBudget, each, time }) =>
      `${occasion ? `మీ ${occ(occasion)}${where(city)} కోసం ` : ""}${time && timeText[time] ? `${timeText[time].trim()} ` : ""}${n} ఔట్‌ఫిట్${n === 1 ? "" : "లు"} ఇక్కడ ఉన్నాయి${budget ? `, ${each && n > 1 ? "ఒక్కోదానికి " : ""}${fmt(budget)} లోపు` : ""}. మొత్తం అంటే చూపిన వస్తువుల ధరల మొత్తం.${noBudget ? " బడ్జెట్ చెబితే దానికి తగ్గట్టు ఫిల్టర్ చేస్తాను." : ""}`,
    line: ({ i, outfit, extras = [] }) =>
      `లుక్ ${i}: ${outfit.title}, ${outfit.total ? fmt(outfit.total) : "కొనాల్సింది ఏమీ లేదు"}.${extras.length ? ` మొత్తంలో ఐచ్ఛిక ${extrasText(extras)} కలిసి ఉన్నాయి.` : ""}`,
    elsewhere: ({ city, names }) => `${cityName(city)}లో స్టాక్ లేదు: ${names.join(", ")} ఇతర నగరాల్లో మాత్రమే దొరుకుతాయి.`,
    noneUnder: ({ budget, name, price }) => `కేటలాగ్‌లో ${fmt(budget)} లోపు ధర ఉన్న వస్తువు ఏదీ లేదు. నాకు కనిపిస్తున్న అతి తక్కువ ధర వస్తువు ${name}, ${fmt(price)}. బడ్జెట్ పెంచుతారా?`,
    askLook: () => "ఏ లుక్ గురించి చెబుతున్నారు?",
    kept: ({ n, slots }) => `సరే. లుక్ ${n} ను మార్చినప్పుడల్లా ${list(slots)} అలాగే ఉంచుతాను.`,
    keepNone: () => "ముందు కొన్ని లుక్స్ చూపించమని అడగండి, తర్వాత ఏది ఉంచాలో చెప్పండి.",
    cheaperDone: ({ n, from, to, notes, kept = [] }) =>
      `లుక్ ${n} ను తక్కువ ధరకు మార్చాను: ${fmt(from)} బదులు ${fmt(to)}.${notes.length ? ` ${notes.join(" ")}` : ""}${kept.length ? ` ${list(kept)} యథాతథంగా ఉంది.` : ""} మీ సందర్భం, స్టైల్, ఇతర ఇష్టాలు మారలేదు.`,
    cheaperPinned: ({ n, total, kept }) => `${list(kept)} ను ఉంచుతూ లుక్ ${n} ను ఇంకా తక్కువ చేయలేను: ${fmt(total)} వద్ద ఇది నేను చేయగల అతి తక్కువ ధర.`,
    newConversation: () => "మీ ముందటి సంభాషణ దొరకలేదు, కాబట్టి కొత్తగా మొదలుపెడుతున్నాం.",
    tryOn: ({ n, name }) => `లుక్ ${n} (${name}) ను మిర్రర్‌లో ప్రయత్నించడానికి సిద్ధం. కింద నిర్ధారించండి. ఇక్కడ ఏదీ తయారు కాదు; మిర్రర్ ముందు మీ ఫోటో, అనుమతి అడుగుతుంది.`,
    wardrobeSignedOut: () => "మీ వార్డ్‌రోబ్ వాడాలంటే దయచేసి సైన్ ఇన్ చేయండి. అప్పటివరకు స్టోర్ కేటలాగ్ నుంచి ఔట్‌ఫిట్‌లు సూచిస్తాను.",
    wardrobeError: () => "ఇప్పుడు మీ వార్డ్‌రోబ్ లోడ్ కాలేదు. మళ్లీ ప్రయత్నించండి, లేదా స్టోర్ కేటలాగ్ నుంచి ఔట్‌ఫిట్‌లు అడగండి.",
    wardrobeScopeOff: () => "వార్డ్‌రోబ్ వస్తువులకు ధర ఉండదు, కాబట్టి బడ్జెట్ కోసం స్టోర్ వస్తువులను చూస్తున్నాను.",
    ownedItem: ({ color, slot }) => `మీ ${colorName(color) ? `${colorName(color)} ` : ""}${slotName(slot)}`,
    setComplete: () => "ఆ వస్తువు ఒక్కటే పూర్తి ఔట్‌ఫిట్, కాబట్టి దానికి జతచేయాల్సింది ఏమీ లేదు.",
    capCount: ({ n }) => `ఒకేసారి గరిష్టంగా ${n} లుక్స్ చూపించగలను.`,
    noSlotInLook: ({ slot }) => `ఆ లుక్‌లో ${slotName(slot)} లేదు.`,
    explainItem: ({ n, name, facts, alt }) =>
      `లుక్ ${n} లోని ${name} గురించి: ${facts.join(" ")}${alt ? ` ఒక ప్రత్యామ్నాయం ${alt.name}, ${fmt(alt.price)}.` : ""} ఇది నా స్టైలింగ్ అభిప్రాయం, కొలత కాదు.`,
    factItem: ({ color, price, store }) => `ఇది${colorName(color) ? ` ${colorName(color)} రంగులో,` : ""} ${fmt(price)} ధరతో${store ? ` ${store} లో` : ""} ఉంది.`,
    factPair: ({ a, b, kind, neutral, accent }) =>
      ({
        tonal: `${colorName(a)}, ${colorName(b)} ఒకే రంగు ఛాయలో ఉంటాయి.`,
        neutrals: `${colorName(a)}, ${colorName(b)} రెండూ న్యూట్రల్ రంగులు, కాబట్టి సులభంగా కలుస్తాయి.`,
        neutral: `${colorName(accent)} రంగు న్యూట్రల్ ${colorName(neutral)} తో సులభంగా సరిపోతుంది.`,
        pair: `${colorName(a)}, ${colorName(b)} ప్రసిద్ధ రంగుల జోడీ.`,
        contrast: `${colorName(a)}, ${colorName(b)} బలమైన కాంట్రాస్ట్.`,
      })[kind],
    scope: () => "స్టాక్‌లో ఉన్న కేటలాగ్ నుంచి ఔట్‌ఫిట్‌లు సూచించడం, ధర తగ్గించడం, పోల్చడం, మిర్రర్‌లో తెరవడం చేయగలను. ఆ అంశంలో సహాయం చేయలేను. రిజర్వ్ చేయడం, కొనడం రిజర్వ్ బటన్ లేదా చెక్అవుట్ ద్వారానే జరుగుతుంది.",
    payment: () => "నేను చెల్లింపులు తీసుకోలేను, కార్డ్ చార్జ్ చేయలేను. రిజర్వ్ చేయడం, కొనడం రిజర్వ్ బటన్, చెక్అవుట్ ద్వారానే జరుగుతుంది; ప్రతి దశను మీరే నిర్ధారిస్తారు.",
    reserveNone: () => "ముందు కొన్ని ఔట్‌ఫిట్‌లు చూపించమని అడగండి, తర్వాత మీరు నిర్ధారించేలా రిజర్వేషన్ సిద్ధం చేస్తాను.",
    reserveAsk: ({ n, names }) => `లుక్ ${n} (${names.join(", ")}) ను రిజర్వ్ చేయడానికి కింద రిజర్వ్ నొక్కి నిర్ధారించండి. మీరు నిర్ధారించే వరకు ఏదీ రిజర్వ్ కాదు.`,
    addedExtra: ({ parts }) => `ఐచ్ఛిక అదనపు వస్తువులు జోడించాను: ${parts.map((p) => `లుక్ ${p.n} కు ${p.name} (${fmt(p.price)}), కొత్త మొత్తం ${fmt(p.total)}`).join("; ")}.`,
    addNoRoom: ({ ns, budget }) => `${ns.map((n) => `లుక్ ${n}`).join(", ")} ${budget ? `ఆ అదనపు వస్తువుతో మీ ${fmt(budget)} బడ్జెట్ దాటుతుంది` : "కు చోటు లేదు"}, కాబట్టి మార్చలేదు.`,
    addHas: ({ ns }) => `${ns.map((n) => `లుక్ ${n}`).join(", ")} లో ఇప్పటికే ఉంది.`,
    noCategory: ({ names, gender }) => `కేటలాగ్‌లో ప్రస్తుతం ${names.join(" / ")}${gender ? ` (${genderWord(gender)})` : ""} స్టాక్‌లో లేవు.`,
    noCategoryUnder: ({ label, budget, name, price }) => `${fmt(budget)} లోపు ${label} లేవు. నా దగ్గర అతి తక్కువ ధర ఉన్నది ${name}, ${fmt(price)}. బడ్జెట్ పెంచుతారా?`,
    closestTo: ({ label, looks, names }) => `${label} కు దగ్గరి ప్రత్యామ్నాయం (అవే కాదు): ${looks.map((n, i) => `లుక్ ${n} (${names[i]})`).join(", ")}.`,
    relaxedOccasion: () => "ఇంకా ఫార్మల్ వస్తువులు స్టాక్‌లో దొరకలేదు, కాబట్టి ఇందులో కాజువల్ వస్తువులు ఉన్నాయి.",
    genderUnisex: ({ gender }) => `ఈ ఎంపికలో ${genderWord(gender)} కోసం ప్రత్యేకంగా గుర్తించిన వస్తువు లేదు; కేటలాగ్ వీటిని యూనిసెక్స్‌గా చూపిస్తోంది.`,
    removedExtra: ({ label, parts }) => `${parts.map((p) => `లుక్ ${p.n} (కొత్త మొత్తం ${fmt(p.total)})`).join(", ")} నుంచి ${label} తీసేశాను. కొత్త లుక్స్‌లో కూడా ఉంచను.`,
    removeNone: ({ label }) => `ఏ లుక్‌లోనూ ${label} లేదు. కొత్త లుక్స్‌లో కూడా ఉంచను.`,
    noLookHas: ({ slot }) => `ఏ లుక్‌లోనూ ${slotName(slot)} లేదు.`,
    replacedLook: ({ n, title, total }) => `లుక్ ${n} ఇప్పుడు ${title}, ${fmt(total)}. మిగతా లుక్స్ మారలేదు.`,
    factFamily: ({ slot }) => `${slotName(slot)} జతకు తగ్గ స్టైల్ కుటుంబంలోనే ఇది ఎంచుకున్నాను.`,
  };

  const hi = {
    titleJoin: " के साथ ",
    intro: ({ n, budget, occasion, city, noBudget, each, time }) =>
      `${occasion ? `आपकी ${occ(occasion)}${where(city)} के लिए ` : ""}${time && timeText[time] ? `${timeText[time].trim()} ` : ""}${n} आउटफिट${budget ? ` ${each && n > 1 ? "हर एक " : ""}${fmt(budget)} के अंदर` : ""} ये रहे। कुल राशि दिखाई गई चीज़ों की कीमतों का जोड़ है।${noBudget ? " बजट बताइए तो उसी के हिसाब से छाँटूँगा।" : ""}`,
    line: ({ i, outfit, extras = [] }) =>
      `लुक ${i}: ${outfit.title}, ${outfit.total ? fmt(outfit.total) : "कुछ खरीदना नहीं"}।${extras.length ? ` कुल में वैकल्पिक ${extrasText(extras)} शामिल है।` : ""}`,
    elsewhere: ({ city, names }) => `${cityName(city)} में स्टॉक नहीं: ${names.join(", ")} सिर्फ़ दूसरे शहरों में मिलते हैं।`,
    noneUnder: ({ budget, name, price }) => `कैटलॉग में ${fmt(budget)} से कम कीमत की कोई चीज़ नहीं है। मुझे सबसे कम कीमत की चीज़ ${name} दिखती है, ${fmt(price)}।`,
    askLook: () => "आप किस लुक की बात कर रहे हैं?",
    kept: ({ n, slots }) => `ठीक है। लुक ${n} बदलते समय ${list(slots)} वैसा ही रखूँगा।`,
    keepNone: () => "पहले कुछ लुक दिखाने को कहिए, फिर बताइए कौन सी चीज़ रखनी है।",
    cheaperDone: ({ n, from, to, notes, kept = [] }) =>
      `लुक ${n} को सस्ता कर दिया: ${fmt(from)} की जगह ${fmt(to)}।${notes.length ? ` ${notes.join(" ")}` : ""}${kept.length ? ` ${list(kept)} वैसा ही रखा।` : ""} आपका मौका, स्टाइल और बाकी पसंद वैसी ही हैं।`,
    cheaperPinned: ({ n, total, kept }) => `${list(kept)} रखते हुए लुक ${n} और सस्ता नहीं बना सकता: ${fmt(total)} पर यह मेरा बनाया सबसे सस्ता विकल्प है।`,
    newConversation: () => "आपकी पिछली बातचीत नहीं मिली, इसलिए नए सिरे से शुरू कर रहे हैं।",
    tryOn: ({ n, name }) => `लुक ${n} (${name}) को मिरर में आज़माने के लिए तैयार। नीचे पुष्टि कीजिए। यहाँ कुछ नहीं बनता; मिरर पहले आपकी फ़ोटो और सहमति माँगता है।`,
    wardrobeSignedOut: () => "अपनी अलमारी इस्तेमाल करने के लिए कृपया साइन इन कीजिए। तब तक मैं स्टोर कैटलॉग से आउटफिट सुझा सकता हूँ।",
    wardrobeError: () => "अभी आपकी अलमारी लोड नहीं हो पाई। दोबारा कोशिश कीजिए, या स्टोर कैटलॉग से आउटफिट माँगिए।",
    wardrobeScopeOff: () => "अलमारी की चीज़ों की कीमत नहीं होती, इसलिए बजट के लिए मैं स्टोर की चीज़ें देख रहा हूँ।",
    ownedItem: ({ color, slot }) => `आपका ${colorName(color) ? `${colorName(color)} ` : ""}${slotName(slot)}`,
    setComplete: () => "वह चीज़ अपने आप में पूरा आउटफिट है, इसलिए उसके साथ मिलाने को कुछ नहीं है।",
    capCount: ({ n }) => `मैं एक बार में ज़्यादा से ज़्यादा ${n} लुक दिखा सकता हूँ।`,
    noSlotInLook: ({ slot }) => `उस लुक में ${slotName(slot)} नहीं है।`,
    explainItem: ({ n, name, facts, alt }) =>
      `लुक ${n} के ${name} के बारे में: ${facts.join(" ")}${alt ? ` एक विकल्प ${alt.name} है, ${fmt(alt.price)}।` : ""} यह मेरी स्टाइलिंग राय है, माप नहीं।`,
    factItem: ({ color, price, store }) => `यह${colorName(color) ? ` ${colorName(color)} रंग में,` : ""} ${fmt(price)} की कीमत पर${store ? ` ${store} में` : ""} है।`,
    factPair: ({ a, b, kind, neutral, accent }) =>
      ({
        tonal: `${colorName(a)} और ${colorName(b)} एक ही रंग-परिवार में हैं।`,
        neutrals: `${colorName(a)} और ${colorName(b)} दोनों न्यूट्रल रंग हैं, इसलिए आसानी से मेल खाते हैं।`,
        neutral: `${colorName(accent)} रंग न्यूट्रल ${colorName(neutral)} के साथ आसानी से जंचता है।`,
        pair: `${colorName(a)} और ${colorName(b)} जानी-मानी रंग जोड़ी है।`,
        contrast: `${colorName(a)} और ${colorName(b)} का कंट्रास्ट थोड़ा बोल्ड है।`,
      })[kind],
    scope: () => "मैं स्टॉक वाले कैटलॉग से आउटफिट सुझा सकता हूँ, उन्हें सस्ता कर सकता हूँ, तुलना कर सकता हूँ और मिरर में खोल सकता हूँ। इस विषय में मदद नहीं कर सकता। रिज़र्व या खरीदारी सिर्फ़ रिज़र्व बटन या चेकआउट से होती है।",
    payment: () => "मैं भुगतान नहीं ले सकता और कार्ड चार्ज नहीं कर सकता। रिज़र्व या खरीदारी सिर्फ़ रिज़र्व बटन और चेकआउट से होती है, जहाँ हर कदम आप खुद पुष्ट करते हैं।",
    reserveNone: () => "पहले कुछ आउटफिट दिखाने को कहिए, फिर मैं रिज़र्वेशन तैयार कर दूँगा जिसे आप पुष्ट करेंगे।",
    reserveAsk: ({ n, names }) => `लुक ${n} (${names.join(", ")}) रिज़र्व करने के लिए नीचे रिज़र्व दबाकर पुष्टि कीजिए। आपके पुष्टि करने तक कुछ भी रिज़र्व नहीं होता।`,
    addedExtra: ({ parts }) => `वैकल्पिक एक्स्ट्रा जोड़े: ${parts.map((p) => `लुक ${p.n} में ${p.name} (${fmt(p.price)}), नया कुल ${fmt(p.total)}`).join("; ")}।`,
    addNoRoom: ({ ns, budget }) => `${ns.map((n) => `लुक ${n}`).join(", ")} ${budget ? `में वह एक्स्ट्रा जोड़ने पर आपका ${fmt(budget)} बजट पार हो जाएगा` : "में जगह नहीं है"}, इसलिए नहीं बदला।`,
    addHas: ({ ns }) => `${ns.map((n) => `लुक ${n}`).join(", ")} में पहले से है।`,
    noCategory: ({ names, gender }) => `कैटलॉग में अभी ${names.join(" / ")}${gender ? ` (${genderWord(gender)})` : ""} स्टॉक में नहीं हैं।`,
    noCategoryUnder: ({ label, budget, name, price }) => `${fmt(budget)} के अंदर ${label} नहीं हैं। मेरे पास सबसे कम कीमत वाला ${name} है, ${fmt(price)}। क्या बजट बढ़ाएँगे?`,
    closestTo: ({ label, looks, names }) => `${label} का सबसे करीबी विकल्प (वही चीज़ नहीं): ${looks.map((n, i) => `लुक ${n} (${names[i]})`).join(", ")}।`,
    relaxedOccasion: () => "इससे ज़्यादा फॉर्मल कुछ स्टॉक में नहीं मिला, इसलिए इनमें कैज़ुअल चीज़ें शामिल हैं।",
    genderUnisex: ({ gender }) => `इस चुनाव में ${genderWord(gender)} के लिए खास तौर पर लेबल की गई कोई चीज़ नहीं है; कैटलॉग इन्हें यूनिसेक्स बताता है।`,
    removedExtra: ({ label, parts }) => `${parts.map((p) => `लुक ${p.n} (नया कुल ${fmt(p.total)})`).join(", ")} से ${label} हटा दिया। नए लुक में भी नहीं रखूँगा।`,
    removeNone: ({ label }) => `किसी भी लुक में ${label} नहीं है। नए लुक में भी नहीं रखूँगा।`,
    noLookHas: ({ slot }) => `किसी भी लुक में ${slotName(slot)} नहीं है।`,
    replacedLook: ({ n, title, total }) => `लुक ${n} अब ${title} है, ${fmt(total)}। बाकी लुक वैसे ही हैं।`,
    factFamily: ({ slot }) => `इसे ${slotName(slot)} जोड़ी के साथ एक ही स्टाइल परिवार में रखकर चुना है।`,
  };

  return { en, te, hi }[lang] || en;
}

module.exports = { extraTemplates, COLOR_NAMES };
