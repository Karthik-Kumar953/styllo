/**
 * Native answers of the intelligence pipeline (en / te / hi). Used for every turn the pipeline answers itself
 * (redisplay, versions, pending questions, preference proposals, try-on hand-off, time correction, garment removal).
 *
 * Telugu and Hindi are written in native script, short and plain. Product and store names stay as in the catalogue;
 * rupee amounts go through formatINR. Colour words reach this module only as the shopper's own raw words.
 */
const { formatINR } = require("../text");

const LANGS = ["en", "te", "hi"];
const pick = (lang) => (LANGS.includes(lang) ? lang : "en");

const OR = { en: " or ", te: " లేదా ", hi: " या " };
const AND = { en: " and ", te: " మరియు ", hi: " और " };
function joinOr(list, lang) {
  if (list.length <= 1) return list.join("");
  if (lang === "en" && list.length > 2) return `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`;
  return list.join(OR[lang]);
}
function joinAnd(list, lang) {
  if (list.length <= 1) return list.join("");
  if (lang === "en" && list.length > 2) return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return list.join(AND[lang]);
}

/** "a, b and c" / "a, b మరియు c" / "a, b और c" (the base joinAnd repeats the conjunction for 3+ items outside English). */
function listAnd(list, lang) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")}${AND[lang]}${list[list.length - 1]}`;
}
function listOr(list, lang) {
  if (list.length <= 1) return list.join("");
  return `${list.slice(0, -1).join(", ")}${OR[lang]}${list[list.length - 1]}`;
}
const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

const FIELD_WORD = {
  en: { color: "colour", avoid_color: "colour-to-avoid", material: "fabric", style: "style" },
  te: { color: "రంగు", avoid_color: "వద్దనే రంగు", material: "ఫాబ్రిక్", style: "స్టైల్" },
  hi: { color: "रंग", avoid_color: "बचने वाले रंग", material: "कपड़े", style: "स्टाइल" },
};

const LOOK_WORD = { en: "Look", te: "లుక్", hi: "लुक" };

const CHOICES = {
  apply_session: { en: "Apply for this chat", te: "ఈ చాట్‌కు వర్తింపజేయి", hi: "इस चैट के लिए लागू करें" },
  dismiss: { en: "No thanks", te: "వద్దు", hi: "रहने दें" },
};

const TIME_WORD = {
  en: { day: "daytime", evening: "evening" },
  te: { day: "పగటి సమయం", evening: "సాయంత్రం" },
  hi: { day: "दिन का समय", evening: "शाम" },
};

/** One clause describing a proposal, e.g. "that you like ivory" */
function prefClause(p, lang) {
  const vals = (p.values || []).map((v) => v.raw).join(", ");
  const f = FIELD_WORD[lang][p.field] || p.field;
  const forget = p.op === "remove" || p.op === "clear";
  if (lang === "en") {
    if (forget) return `Should I forget your ${f} preference${vals ? ` (${vals})` : ""}`;
    if (p.field === "avoid_color") return `Should I note that you want to avoid ${vals}`;
    if (p.field === "material") return `Should I note that you prefer ${vals} fabric`;
    if (p.field === "style") return `Should I note that you like the ${vals} style`;
    return `Should I note that you like ${vals}`;
  }
  if (lang === "te") {
    if (forget) return `మీ ${f} ఇష్టాన్ని${vals ? ` (${vals})` : ""} మర్చిపోవాలా`;
    if (p.field === "avoid_color") return `మీకు ${vals} వద్దని గుర్తుపెట్టుకోవాలా`;
    if (p.field === "material") return `మీకు ${vals} ఫాబ్రిక్ ఇష్టమని గుర్తుపెట్టుకోవాలా`;
    if (p.field === "style") return `మీకు ${vals} స్టైల్ ఇష్టమని గుర్తుపెట్టుకోవాలా`;
    return `మీకు ${vals} ఇష్టమని గుర్తుపెట్టుకోవాలా`;
  }
  if (forget) return `क्या मैं आपकी ${f} की पसंद${vals ? ` (${vals})` : ""} भूल जाऊँ`;
  if (p.field === "avoid_color") return `क्या मैं नोट कर लूँ कि आपको ${vals} नहीं चाहिए`;
  if (p.field === "material") return `क्या मैं नोट कर लूँ कि आपको ${vals} कपड़ा पसंद है`;
  if (p.field === "style") return `क्या मैं नोट कर लूँ कि आपको ${vals} स्टाइल पसंद है`;
  return `क्या मैं नोट कर लूँ कि आपको ${vals} पसंद है`;
}

/** What an accepted proposal does, in the shopper's language. */
function prefApplied(p, lang, { noted = [] } = {}) {
  const vals = (p.values || []).map((v) => v.raw).join(", ");
  const forget = p.op === "remove" || p.op === "clear";
  const f = FIELD_WORD[lang][p.field] || p.field;
  const T = {
    en: {
      forget: `Done. I cleared your ${f} preference${vals ? ` (${vals})` : ""} for this chat.`,
      color: `Done. For this chat only, I'll favour ${vals} in new searches.`,
      avoid_color: `Done. For this chat only, I'll avoid ${vals} in new searches.`,
      material: `Noted: ${vals} fabric, for this chat only. I can't filter by fabric yet, so treat it as a note for now.`,
      style: `Done. For this chat only, I'll use the ${vals} style in new searches.`,
      tail: " Your current looks have not changed. Saving this permanently to your profile is not available yet; it will need your approval in a later step.",
    },
    te: {
      forget: `సరే. ఈ చాట్‌కు ${f} ఇష్టాన్ని${vals ? ` (${vals})` : ""} తీసేశాను.`,
      color: `సరే. ఈ చాట్‌కు మాత్రమే, కొత్త సెర్చ్‌లలో ${vals} కు ప్రాధాన్యం ఇస్తాను.`,
      avoid_color: `సరే. ఈ చాట్‌కు మాత్రమే, కొత్త సెర్చ్‌లలో ${vals} ను తప్పిస్తాను.`,
      material: `గుర్తుపెట్టుకున్నాను: ${vals} ఫాబ్రిక్, ఈ చాట్‌కు మాత్రమే. ఫాబ్రిక్‌తో ఫిల్టర్ చేయడం ఇంకా లేదు, కాబట్టి ఇది ఒక నోట్ మాత్రమే.`,
      style: `సరే. ఈ చాట్‌కు మాత్రమే, కొత్త సెర్చ్‌లలో ${vals} స్టైల్ వాడతాను.`,
      tail: " ప్రస్తుత లుక్స్ మారలేదు. ప్రొఫైల్‌లో శాశ్వతంగా సేవ్ చేయడం ఇంకా అందుబాటులో లేదు; అది తర్వాతి దశలో మీ అనుమతితో వస్తుంది.",
    },
    hi: {
      forget: `ठीक है। इस चैट के लिए आपकी ${f} की पसंद${vals ? ` (${vals})` : ""} हटा दी।`,
      color: `ठीक है। सिर्फ़ इस चैट के लिए, नई खोज में ${vals} को तरजीह दूँगा।`,
      avoid_color: `ठीक है। सिर्फ़ इस चैट के लिए, नई खोज में ${vals} से बचूँगा।`,
      material: `नोट कर लिया: ${vals} कपड़ा, सिर्फ़ इस चैट के लिए। कपड़े से फ़िल्टर करना अभी नहीं है, इसलिए यह बस एक नोट है।`,
      style: `ठीक है। सिर्फ़ इस चैट के लिए, नई खोज में ${vals} स्टाइल रखूँगा।`,
      tail: " आपके मौजूदा लुक नहीं बदले। प्रोफ़ाइल में हमेशा के लिए सेव करना अभी उपलब्ध नहीं है; वह आगे के चरण में आपकी मंज़ूरी से होगा।",
    },
  }[lang];
  const head = forget ? T.forget : T[p.field] || T.color;
  return `${head}${T.tail}`;
}

/** Builders: each returns a string. data fields documented per kind. */
function build(lang) {
  const fmt = formatINR;
  const E = {
    en: {
      redisplayAll: ({ n }) => `Here ${n === 1 ? "is your look" : `are your ${n} looks`} again, exactly as before.`,
      redisplayOne: ({ n, title, total, version }) => `Here is look ${n} again${version > 1 ? ` (version ${version})` : ""}: ${title}${total != null ? `, ${fmt(total)}` : ""}.`,
      previousShown: ({ n, version, title, total }) => `Here is look ${n} as it was before (version ${version}): ${title}${total != null ? `, ${fmt(total)}` : ""}. Your newer version is still saved.`,
      previousNone: ({ n }) => `Look ${n} has no earlier version, so this is the first one.`,
      compareHead: ({ n, a, ta, b, tb }) => `Look ${n}: version ${a} was ${ta != null ? fmt(ta) : "nothing to buy"}, version ${b} is ${tb != null ? fmt(tb) : "nothing to buy"}.`,
      compareDelta: ({ delta }) => (delta === 0 ? " The price is unchanged." : ` That is ${fmt(Math.abs(delta))} ${delta < 0 ? "less" : "more"}.`),
      compareRemoved: ({ names }) => ` Removed: ${names.join(", ")}.`,
      compareAdded: ({ names }) => ` Added: ${names.join(", ")}.`,
      compareSame: () => " The pieces are the same.",
      compareNone: ({ n }) => `Look ${n} has only one version so far, so there is nothing to compare yet.`,
      askGarment: ({ names }) => `Which piece do you want to try on: ${joinOr(names, "en")}?`,
      askGarmentAgain: ({ names }) => `I'm not sure which one you mean. Which piece: ${joinOr(names, "en")}?`,
      askLookFor: () => "Which look do you mean?",
      removeDone: ({ n, name, total, label }) => `Look ${n}: took out the ${name}. New total ${fmt(total)}.${label ? ` I'll leave ${label} out of new searches in this chat.` : ""} Your other looks are unchanged.`,
      removeLast: ({ n }) => `The piece you named is the main garment of look ${n}, so removing it would leave nothing to wear. I can swap it for another one instead.`,
      timeNoted: ({ time }) => `Noted, ${TIME_WORD.en[time]}. Your looks, budget and city stay as they are, and new searches will use it.`,
      prefAsk: (p) => `${prefClause(p, "en")}? This would apply to this conversation only. Saving it permanently to your profile is not available yet; that will need your approval in a later step.`,
      prefApplied: (p, o) => prefApplied(p, "en", o),
      prefDismissed: () => "No problem, I haven't changed anything.",
      prefInvalid: () => "I can only note colours you like or want to avoid, fabrics and styles, so I did not save that.",
      cancelled: () => "Okay, cancelled. Your looks are unchanged.",
      nothingToCancel: () => "There is nothing to cancel right now.",
      reask: () => "I still need your answer to my last question.",
      countShort: ({ shown, wanted }) => `You asked for ${wanted}, but only ${shown} ${shown === 1 ? "look fits" : "looks fit"} your budget and filters here.`,
      oneChange: () => "I make one change at a time, so tell me the next change when you are ready.",
      overBudget: ({ budget, version }) => `That change would go over your ${fmt(budget)} budget, so I kept version ${version}.`,
      addWhich: () => "Tell me which piece to add, like a belt or a stole.",
      editedLook: ({ n, title, total, version }) => `Look ${n} is updated (version ${version}): ${title}${total != null ? `, ${fmt(total)}` : ""}.`,
      staleChoice: () => "That look changed since I asked, so please pick again.",
      editBlocked: ({ n, version }) => `I could not make that change to look ${n} without touching other pieces, so it stays at version ${version}.`,
      // general_advice (no search, looks untouched). Colour pairings come from the app's own colour tables (composer / lexicon).
      adviceColor: ({ color, neutrals = [], accents = [], hasLooks }) =>
        `${capFirst(color)} pairs easily with ${listAnd(neutrals, "en")}.${accents.length ? ` For a bolder contrast, a well-known pairing is ${listOr(accents, "en")}.` : ""} That is my styling view, not a rule.${hasLooks ? " Your current looks are unchanged." : ""} Want to see outfits in ${color}? Tell me the occasion and your budget in rupees.`,
      adviceColorUnknown: ({ raw }) => `I do not have pairing notes for "${raw}", so I will not guess. I can suggest pairings for the colours in the catalogue, like navy, maroon or olive, or show outfits if you tell me the occasion and your budget in rupees.`,
      adviceGeneral: () => "I am a shopping stylist, so beyond colour pairings I cannot give general fashion advice. What I can do: find outfits by occasion, budget and city, change a look on screen (cheaper, another colour, swap or keep a piece), explain why a look works, and open one in Mirror. Tell me the occasion to start.",
    },
    te: {
      redisplayAll: ({ n }) => `మీ ${n} లుక్స్ మళ్లీ ఇక్కడ ఉన్నాయి, ముందు చూపినవే.`,
      redisplayOne: ({ n, title, total, version }) => `లుక్ ${n} మళ్లీ ఇదిగో${version > 1 ? ` (వెర్షన్ ${version})` : ""}: ${title}${total != null ? `, ${fmt(total)}` : ""}.`,
      previousShown: ({ n, version, title, total }) => `లుక్ ${n} ముందు ఎలా ఉండేదో ఇదిగో (వెర్షన్ ${version}): ${title}${total != null ? `, ${fmt(total)}` : ""}. కొత్త వెర్షన్ కూడా భద్రంగా ఉంది.`,
      previousNone: ({ n }) => `లుక్ ${n} కు ముందు వెర్షన్ లేదు, ఇదే మొదటిది.`,
      compareHead: ({ n, a, ta, b, tb }) => `లుక్ ${n}: వెర్షన్ ${a} ${ta != null ? fmt(ta) : "కొనాల్సింది ఏమీ లేదు"}, వెర్షన్ ${b} ${tb != null ? fmt(tb) : "కొనాల్సింది ఏమీ లేదు"}.`,
      compareDelta: ({ delta }) => (delta === 0 ? " ధర మారలేదు." : ` అది ${fmt(Math.abs(delta))} ${delta < 0 ? "తక్కువ" : "ఎక్కువ"}.`),
      compareRemoved: ({ names }) => ` తీసేసినవి: ${names.join(", ")}.`,
      compareAdded: ({ names }) => ` చేర్చినవి: ${names.join(", ")}.`,
      compareSame: () => " వస్తువులు అవే.",
      compareNone: ({ n }) => `లుక్ ${n} కు ఇప్పటివరకు ఒక్క వెర్షనే ఉంది, పోల్చడానికి ఏమీ లేదు.`,
      askGarment: ({ names }) => `ఏ వస్తువును ట్రై చేయాలి: ${joinOr(names, "te")}?`,
      askGarmentAgain: ({ names }) => `ఏది అని నాకు స్పష్టంగా తెలియలేదు. ఏ వస్తువు: ${joinOr(names, "te")}?`,
      askLookFor: () => "ఏ లుక్ గురించి చెబుతున్నారు?",
      removeDone: ({ n, name, total, label }) => `లుక్ ${n}: ${name} తీసేశాను. కొత్త మొత్తం ${fmt(total)}.${label ? ` ఈ చాట్‌లో కొత్త సెర్చ్‌లలో ${label} ఉంచను.` : ""} మిగతా లుక్స్ మారలేదు.`,
      removeLast: ({ n }) => `మీరు చెప్పిన వస్తువే లుక్ ${n} లో ప్రధాన వస్త్రం, తీసేస్తే ధరించడానికి ఏమీ మిగలదు. బదులుగా మరొకటి మార్చగలను.`,
      timeNoted: ({ time }) => `సరే, ${TIME_WORD.te[time]}. మీ లుక్స్, బడ్జెట్, నగరం మారలేదు; కొత్త సెర్చ్‌లకు ఇది వర్తిస్తుంది.`,
      prefAsk: (p) => `${prefClause(p, "te")}? ఇది ఈ సంభాషణకు మాత్రమే వర్తిస్తుంది. ప్రొఫైల్‌లో శాశ్వతంగా సేవ్ చేయడం ఇంకా అందుబాటులో లేదు; అది తర్వాతి దశలో మీ అనుమతితో వస్తుంది.`,
      prefApplied: (p, o) => prefApplied(p, "te", o),
      prefDismissed: () => "సరే, ఏమీ మార్చలేదు.",
      prefInvalid: () => "నచ్చిన లేదా వద్దనుకునే రంగులు, ఫాబ్రిక్‌లు, స్టైల్స్ మాత్రమే నోట్ చేయగలను, కాబట్టి ఇది సేవ్ చేయలేదు.",
      cancelled: () => "సరే, రద్దు చేశాను. మీ లుక్స్ మారలేదు.",
      nothingToCancel: () => "ఇప్పుడు రద్దు చేయడానికి ఏమీ లేదు.",
      reask: () => "నా చివరి ప్రశ్నకు మీ సమాధానం ఇంకా కావాలి.",
      countShort: ({ shown, wanted }) => `మీరు ${wanted} అడిగారు, కానీ మీ బడ్జెట్‌కు, ఫిల్టర్లకు ${shown} లుక్${shown === 1 ? "" : "స్"} మాత్రమే సరిపోయాయి.`,
      oneChange: () => "నేను ఒక్కసారికి ఒక మార్పే చేస్తాను; తర్వాతి మార్పు చెప్పండి.",
      overBudget: ({ budget, version }) => `ఆ మార్పు మీ ${fmt(budget)} బడ్జెట్ దాటుతుంది, కాబట్టి వెర్షన్ ${version} నే ఉంచాను.`,
      addWhich: () => "ఏ వస్తువు జోడించాలో చెప్పండి, ఉదా. బెల్ట్ లేదా స్టోల్.",
      editedLook: ({ n, title, total, version }) => `లుక్ ${n} అప్డేట్ అయింది (వెర్షన్ ${version}): ${title}${total != null ? `, ${fmt(total)}` : ""}.`,
      staleChoice: () => "నేను అడిగినప్పటినుంచి ఆ లుక్ మారింది, దయచేసి మళ్లీ ఎంచుకోండి.",
      editBlocked: ({ n, version }) => `ఇతర వస్తువులను మార్చకుండా లుక్ ${n} లో ఆ మార్పు చేయలేకపోయాను, కాబట్టి అది వెర్షన్ ${version} లోనే ఉంది.`,
      adviceColor: ({ color, neutrals = [], accents = [], hasLooks }) =>
        `${color} రంగు ${listAnd(neutrals, "te")} రంగులతో బాగా సరిపోతుంది.${accents.length ? ` బలమైన కాంట్రాస్ట్ కోసం ప్రసిద్ధ జోడీ: ${listOr(accents, "te")}.` : ""} ఇది నా స్టైలింగ్ అభిప్రాయం మాత్రమే, నియమం కాదు.${hasLooks ? " మీ ప్రస్తుత లుక్స్ మారలేదు." : ""} ${color} లో ఔట్‌ఫిట్లు చూడాలంటే సందర్భం, రూపాయల్లో బడ్జెట్ చెప్పండి.`,
      adviceColorUnknown: ({ raw }) => `"${raw}" కు జోడీ వివరాలు నా దగ్గర లేవు, కాబట్టి ఊహించను. క్యాటలాగ్‌లో ఉన్న రంగులకు (నేవీ, మెరూన్, ఆలివ్ లాంటివి) జోడీలు చెప్పగలను, లేదా సందర్భం, బడ్జెట్ చెబితే ఔట్‌ఫిట్లు చూపిస్తాను.`,
      adviceGeneral: () => "నేను షాపింగ్ స్టైలిస్ట్‌ను, కాబట్టి రంగుల జోడీలకు మించి సాధారణ ఫ్యాషన్ సలహా ఇవ్వలేను. నేను చేయగలిగేవి: సందర్భం, బడ్జెట్, నగరం ప్రకారం ఔట్‌ఫిట్లు వెతకడం, స్క్రీన్‌పై ఉన్న లుక్‌ను మార్చడం (తక్కువ ధర, వేరే రంగు, ఒక వస్తువు మార్పు లేదా అలాగే ఉంచడం), ఒక లుక్ ఎందుకు బాగుందో చెప్పడం, Mirror లో ట్రై చేయడానికి తెరవడం. సందర్భం చెప్పి మొదలుపెట్టండి.",
    },
    hi: {
      redisplayAll: ({ n }) => `आपके ${n} लुक फिर से ये रहे, बिल्कुल पहले जैसे।`,
      redisplayOne: ({ n, title, total, version }) => `लुक ${n} फिर से ये रहा${version > 1 ? ` (वर्ज़न ${version})` : ""}: ${title}${total != null ? `, ${fmt(total)}` : ""}।`,
      previousShown: ({ n, version, title, total }) => `लुक ${n} पहले जैसा था (वर्ज़न ${version}): ${title}${total != null ? `, ${fmt(total)}` : ""}। नया वर्ज़न भी सुरक्षित है।`,
      previousNone: ({ n }) => `लुक ${n} का कोई पुराना वर्ज़न नहीं है, यही पहला है।`,
      compareHead: ({ n, a, ta, b, tb }) => `लुक ${n}: वर्ज़न ${a} ${ta != null ? fmt(ta) : "कुछ खरीदना नहीं"}, वर्ज़न ${b} ${tb != null ? fmt(tb) : "कुछ खरीदना नहीं"}।`,
      compareDelta: ({ delta }) => (delta === 0 ? " कीमत वही है।" : ` यह ${fmt(Math.abs(delta))} ${delta < 0 ? "कम" : "ज़्यादा"} है।`),
      compareRemoved: ({ names }) => ` हटाया: ${names.join(", ")}।`,
      compareAdded: ({ names }) => ` जोड़ा: ${names.join(", ")}।`,
      compareSame: () => " पीस वही हैं।",
      compareNone: ({ n }) => `लुक ${n} का अभी एक ही वर्ज़न है, तुलना के लिए कुछ नहीं है।`,
      askGarment: ({ names }) => `कौन सा पीस आज़माना है: ${joinOr(names, "hi")}?`,
      askGarmentAgain: ({ names }) => `मैं पक्का नहीं समझ पाया कि कौन सा। कौन सा पीस: ${joinOr(names, "hi")}?`,
      askLookFor: () => "आप किस लुक की बात कर रहे हैं?",
      removeDone: ({ n, name, total, label }) => `लुक ${n}: ${name} हटा दिया। नया कुल ${fmt(total)}।${label ? ` इस चैट में नई खोज में ${label} नहीं रखूँगा।` : ""} बाकी लुक वैसे ही हैं।`,
      removeLast: ({ n }) => `आपने जो पीस बताया वही लुक ${n} का मुख्य कपड़ा है, उसे हटाने पर पहनने को कुछ नहीं बचेगा। इसकी जगह दूसरा लगा सकता हूँ।`,
      timeNoted: ({ time }) => `ठीक है, ${TIME_WORD.hi[time]}। आपके लुक, बजट और शहर वैसे ही हैं; नई खोज में यह लागू होगा।`,
      prefAsk: (p) => `${prefClause(p, "hi")}? यह सिर्फ़ इसी बातचीत के लिए होगा। प्रोफ़ाइल में हमेशा के लिए सेव करना अभी उपलब्ध नहीं है; वह आगे के चरण में आपकी मंज़ूरी से होगा।`,
      prefApplied: (p, o) => prefApplied(p, "hi", o),
      prefDismissed: () => "ठीक है, कुछ नहीं बदला।",
      prefInvalid: () => "मैं सिर्फ़ पसंदीदा या बचने वाले रंग, कपड़े और स्टाइल नोट कर सकता हूँ, इसलिए यह सेव नहीं किया।",
      cancelled: () => "ठीक है, रद्द कर दिया। आपके लुक वैसे ही हैं।",
      nothingToCancel: () => "अभी रद्द करने के लिए कुछ नहीं है।",
      reask: () => "मेरे पिछले सवाल का जवाब अभी चाहिए।",
      countShort: ({ shown, wanted }) => `आपने ${wanted} माँगे थे, लेकिन आपके बजट और फ़िल्टर में सिर्फ़ ${shown} लुक ही फिट बैठे।`,
      oneChange: () => "मैं एक बार में एक ही बदलाव करता हूँ; अगला बदलाव बताइए।",
      overBudget: ({ budget, version }) => `वह बदलाव आपके ${fmt(budget)} बजट से ऊपर जाता, इसलिए वर्ज़न ${version} ही रखा।`,
      addWhich: () => "कौन सा पीस जोड़ना है बताइए, जैसे बेल्ट या स्टोल।",
      editedLook: ({ n, title, total, version }) => `लुक ${n} अपडेट हो गया (वर्ज़न ${version}): ${title}${total != null ? `, ${fmt(total)}` : ""}।`,
      staleChoice: () => "मेरे पूछने के बाद वह लुक बदल गया है, कृपया फिर से चुनिए।",
      editBlocked: ({ n, version }) => `दूसरे पीस छुए बिना लुक ${n} में वह बदलाव नहीं हो सका, इसलिए वह वर्ज़न ${version} पर ही है।`,
      adviceColor: ({ color, neutrals = [], accents = [], hasLooks }) =>
        `${color} रंग ${listAnd(neutrals, "hi")} रंगों के साथ आसानी से जँचता है।${accents.length ? ` गहरे कंट्रास्ट के लिए जानी-मानी जोड़ी: ${listOr(accents, "hi")}।` : ""} यह मेरा स्टाइलिंग नज़रिया है, कोई नियम नहीं।${hasLooks ? " आपके मौजूदा लुक वैसे ही हैं।" : ""} ${color} में आउटफिट देखने हैं तो मौक़ा और रुपयों में बजट बताइए।`,
      adviceColorUnknown: ({ raw }) => `"${raw}" की जोड़ियों की जानकारी मेरे पास नहीं है, इसलिए अंदाज़ा नहीं लगाऊँगा। कैटलॉग के रंगों (जैसे नेवी, मरून, ऑलिव) की जोड़ियाँ बता सकता हूँ, या मौक़ा और बजट बताएँ तो आउटफिट दिखाता हूँ।`,
      adviceGeneral: () => "मैं शॉपिंग स्टाइलिस्ट हूँ, इसलिए रंगों की जोड़ी से आगे की सामान्य फ़ैशन सलाह नहीं दे सकता। मैं मौक़े, बजट और शहर के हिसाब से आउटफिट ढूँढ सकता हूँ, स्क्रीन पर दिख रहे लुक में बदलाव (सस्ता, दूसरा रंग, कोई पीस बदलना या वही रखना) कर सकता हूँ, बता सकता हूँ कि कोई लुक क्यों जँचता है, और Mirror में आज़माने के लिए खोल सकता हूँ। मौक़ा बताकर शुरू कीजिए।",
    },
  };
  return E[lang];
}

const cache = new Map();
/** Template table for a language. */
function templates(lang) {
  const l = pick(lang);
  if (!cache.has(l)) cache.set(l, build(l));
  return cache.get(l);
}

/** Text for a native answer. kind = a key of templates(); data = its parameters. Unknown kinds return "". */
function reply(kind, data, lang) {
  const fn = templates(lang)[kind];
  return typeof fn === "function" ? fn(data || {}) : "";
}

/** Labels for the two preference choices. */
const choiceLabel = (id, lang) => (CHOICES[id] ? CHOICES[id][pick(lang)] : id);
const lookLabel = (i, lang) => `${LOOK_WORD[pick(lang)]} ${i}`;

module.exports = { reply, templates, choiceLabel, lookLabel, prefClause, prefApplied, joinOr, joinAnd, listAnd, listOr, LANGS };
