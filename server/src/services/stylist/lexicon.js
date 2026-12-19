/**
 * Keyword tables (English, Hindi, Telugu, plus romanised Hindi/Telugu) used by
 * the rule-based parser. Matching is substring-based for Indic scripts (to
 * survive suffixes like "పెళ్లికి") and word-bounded for Latin text.
 */
const { matcher } = require("./text");

const OCCASIONS = {
  wedding: ["wedding", "marriage", "shaadi", "shadi", "pelli", "పెళ్లి", "పెళ్ళి", "వివాహ", "शादी", "विवाह", "शादि"],
  reception: ["reception", "రిసెప్షన్", "रिसेप्शन"],
  sangeet: ["sangeet", "sangeeth", "సంగీత్", "संगीत"],
  mehendi: ["mehendi", "mehndi", "haldi", "మెహందీ", "హల్దీ", "मेहंदी", "हल्दी"],
  festival: ["festival", "diwali", "deepavali", "eid", "ugadi", "sankranti", "pongal", "dussehra", "navratri", "holi", "rakhi", "onam", "పండుగ", "దీపావళి", "ఉగాది", "సంక్రాంతి", "दिवाली", "दीवाली", "त्योहार", "त्यौहार", "पर्व", "ईद", "होली"],
  puja: ["puja", "pooja", "temple", "పూజ", "గుడి", "पूजा", "मंदिर"],
  party: ["party", "birthday", "cocktail", "పార్టీ", "పుట్టినరోజు", "पार्टी", "जन्मदिन"],
  office: ["office", "workplace", "ఆఫీస్", "ఆఫీసు", "ऑफिस", "दफ्तर", "दफ्तर"],
  interview: ["interview", "ఇంటర్వ్యూ", "इंटरव्यू"],
  date: ["date night", "dinner date", "first date", "డేట్", "डेट"],
  college: ["college", "campus", "కాలేజ్", "కాలేజీ", "कॉलेज"],
  outing: ["outing", "brunch", "shopping trip", "hangout", "hang out", "trip", "విహారయాత్ర", "घूमने"],
};

/** Occasions where the style genuinely changes the choice, so we ask once. */
const ASK_STYLE_OCCASIONS = new Set(["wedding", "reception", "sangeet", "festival", "mehendi"]);

const OCCASION_DEFAULT_STYLE = {
  wedding: "traditional",
  mehendi: "traditional",
  sangeet: "traditional",
  festival: "traditional",
  puja: "traditional",
  office: "formal",
  interview: "formal",
  party: "indo-western",
  date: "casual",
  college: "casual",
  outing: "casual",
};

const TIME_OF_DAY = {
  day: ["daytime", "day time", "day event", "day function", "morning", "afternoon", "lunch", "udayam", "udhayam", "madhyahnam", "madhyaahnam", "subah", "subha", "dopahar", "din mein", "din me", "పగటి", "పగలు", "ఉదయం", "మధ్యాహ్నం", "दिन में", "दिन का", "सुबह", "दोपहर"],
  evening: ["evening", "night", "tonight", "dinner", "sayantram", "saayantram", "raatri", "ratri", "shaam", "raat", "సాయంత్రం", "రాత్రి", "शाम", "रात"],
};

const STYLES = {
  traditional: ["traditional", "ethnic", "sherwani", "శేర్వాణీ", "షేర్వాణీ", "షెర్వానీ", "शेरवानी", "शेरवानि", "తెలుగు సంప్రదాయ", "సంప్రదాయ", "సాంప్రదాయ", "ట్రెడిషనల్", "पारंपरिक", "पारम्परिक", "ट्रेडिशनल", "एथनिक"],
  formal: ["formal", "business", "professional", "ఫార్మల్", "फॉर्मल", "फार्मल"],
  "indo-western": ["indo western", "indowestern", "indo-western", "fusion", "ఇండో వెస్ట్రన్", "ఇండోవెస్ట్రన్", "ఇండో-వెస్ట్రన్", "इंडो वेस्टर्न", "इंडोवेस्टर्न", "इंडो-वेस्टर्न"],
  casual: ["casual", "relaxed", "everyday", "daily wear", "కాజువల్", "క్యాజువల్", "कैजुअल", "कैज़ुअल", "कैजुअल"],
};

const ANY_STYLE = ["any style", "any", "whatever", "anything", "you decide", "you choose", "surprise me", "no preference", "ఏదైనా", "మీ ఇష్టం", "कोई भी", "कुछ भी", "आप तय करो"];

const CITIES = {
  hyderabad: ["hyderabad", "hyd", "హైదరాబాద్", "हैदराबाद"],
  secunderabad: ["secunderabad", "సికింద్రాబాద్"],
  mumbai: ["mumbai", "bombay", "ముంబై", "मुंबई"],
  delhi: ["delhi", "new delhi", "ఢిల్లీ", "दिल्ली"],
  bengaluru: ["bengaluru", "bangalore", "బెంగళూరు", "बेंगलुरु", "बैंगलोर"],
  chennai: ["chennai", "madras", "చెన్నై", "चेन्नई"],
  kolkata: ["kolkata", "calcutta", "కోల్‌కతా", "కోల్కతా", "कोलकाता"],
  pune: ["pune", "పూణె", "पुणे"],
  vijayawada: ["vijayawada", "bezawada", "విజయవాడ"],
  visakhapatnam: ["visakhapatnam", "vizag", "vishakhapatnam", "విశాఖపట్నం", "విశాఖ"],
  warangal: ["warangal", "వరంగల్"],
  tirupati: ["tirupati", "తిరుపతి"],
  guntur: ["guntur", "గుంటూరు"],
  jaipur: ["jaipur", "जयपुर"],
  ahmedabad: ["ahmedabad", "अहमदाबाद"],
  lucknow: ["lucknow", "लखनऊ"],
  kochi: ["kochi", "cochin"],
  nagpur: ["nagpur", "नागपुर"],
  indore: ["indore", "इंदौर"],
  bhopal: ["bhopal", "भोपाल"],
};

const GENDERS = {
  men: ["men", "man", "male", "boy", "gents", "husband", "boyfriend", "brother", "father", "son", "dad", "papa", "uncle", "groom", "him", "పురుష", "అబ్బాయి", "మగ", "पुरुष", "लड़का", "आदमी", "मर्द"],
  women: ["women", "woman", "female", "girl", "ladies", "lady", "wife", "girlfriend", "sister", "mother", "daughter", "mom", "mum", "aunt", "bride", "didi", "bhabhi", "her", "మహిళ", "అమ్మాయి", "ఆడ", "महिला", "लड़की", "औरत"],
};

/** Canonical colour -> words. */
const COLORS = {
  black: ["black", "నలుపు", "నల్ల", "काला", "काले", "काली", "kala"],
  white: ["white", "తెలుపు", "తెల్ల", "सफेद", "सफ़ेद", "safed"],
  grey: ["grey", "gray", "charcoal", "బూడిద", "ग्रे", "स्लेटी"],
  navy: ["navy", "నేవీ", "नेवी"],
  blue: ["blue", "indigo", "నీలం", "నీలి", "नीला", "नीले", "नीली", "neela"],
  red: ["red", "ఎరుపు", "ఎర్ర", "लाल", "laal", "lal"],
  maroon: ["maroon", "burgundy", "మెరూన్", "मरून"],
  green: ["green", "ఆకుపచ్చ", "పచ్చ", "हरा", "हरे", "हरी", "hara"],
  olive: ["olive", "ఆలివ్", "ऑलिव"],
  teal: ["teal"],
  yellow: ["yellow", "పసుపు", "పసుపు", "पीला", "पीले", "पीली", "peela"],
  mustard: ["mustard", "మస్టర్డ్", "सरसों"],
  orange: ["orange", "నారింజ", "నారింజ", "केसरिया", "नारंगी", "saffron"],
  pink: ["pink", "గులాబీ", "గులాబి", "गुलाबी", "gulabi"],
  purple: ["purple", "violet", "ఊదా", "बैंगनी", "जामुनी"],
  brown: ["brown", "tan", "coffee", "గోధుమ", "భూరా", "भूरा", "भूरे"],
  beige: ["beige", "khaki", "sand", "camel", "బేజ్", "बेज"],
  cream: ["cream", "off white", "క్రీమ్", "क्रीम"],
  // Ivory is its own colour: "remember I like ivory" must never turn into "cream" (M10 design review, section 2).
  ivory: ["ivory", "ఐవరీ", "आइवरी"],
  gold: ["gold", "golden", "బంగారు", "सुनहरा", "सुनहरी"],
};

const NEUTRAL_COLORS = new Set(["black", "white", "grey", "navy", "beige", "cream", "ivory", "brown"]);
const LIGHT_COLORS = new Set(["white", "cream", "ivory", "beige", "yellow", "pink", "mustard", "gold", "green"]);
const DARK_COLORS = new Set(["black", "navy", "maroon", "brown", "olive", "purple", "teal", "red"]);

/**
 * Fabrics a shopper may name (canonical -> words). Used by the M10 interpretation layer to normalise
 * material terms and by the remember/forget preference detectors. The catalogue has no material field yet,
 * so a normalised material is a search hint, never a guarantee that stock exists.
 */
const MATERIALS = {
  cotton: ["cotton", "కాటన్", "कॉटन", "सूती", "kapas"],
  silk: ["silk", "pattu", "సిల్క్", "పట్టు", "सिल्क", "रेशम", "रेशमी"],
  linen: ["linen", "లినెన్", "लिनन"],
  wool: ["wool", "woollen", "woolen", "ఉన్ని", "ऊन", "ऊनी"],
  denim: ["denim", "డెనిమ్", "डेनिम"],
  polyester: ["polyester", "పాలిస్టర్", "पॉलिएस्टर"],
  velvet: ["velvet", "వెల్వెట్", "वेलवेट", "मखमल"],
  brocade: ["brocade", "ब्रोकेड"],
  georgette: ["georgette", "జార్జెట్", "जॉर्जेट"],
  chiffon: ["chiffon", "షిఫాన్", "शिफॉन"],
  khadi: ["khadi", "ఖాదీ", "खादी"],
  rayon: ["rayon", "viscose", "రేయాన్", "रेयान"],
  satin: ["satin", "సాటిన్", "साटन"],
  leather: ["leather", "లెదర్", "चमड़ा", "लेदर"],
  crepe: ["crepe", "క్రేప్", "क्रेप"],
};

/** Negation words placed before (English) or after (Hindi/Telugu) a colour/item. */
const NEG_BEFORE = ["no", "not", "avoid", "without", "except", "dont", "don't", "never", "hate", "dislike", "skip", "exclude", "minus"];
const NEG_AFTER = ["వద్దు", "వద్దండి", "వద్దు.", "नहीं", "नही", "मत", "नको", "వద్దని"];
/**
 * Romanised Hindi / Telugu / Marathi negation placed AFTER the word it negates ("black nahi chahiye", "red mat dikhana",
 * "neela vaddu"). Latin, so the parser matches them as whole words only ("mat" is not "matching"), and never when the
 * negation is only "I do not know" ("nahi pata").
 */
const NEG_AFTER_LATIN = ["nahi", "nahin", "nahee", "mat", "vaddu", "vaddhu", "nako"];

const ITEM_TERMS = {
  top: ["shirt", "t shirt", "tshirt", "tee", "polo", "kurta", "kurti", "top", "blouse", "tunic", "chokka", "chokkaa", "kameez", "kamiz", "షర్ట్", "షర్టు", "టీ షర్ట్", "కుర్తా", "కుర్తీ", "టాప్", "शर्ट", "टीशर्ट", "कुर्ता", "कुर्ती", "टॉप", "ब्लाउज"],
  bottom: ["pant", "pants", "trouser", "trousers", "jeans", "chino", "pyjama", "pajama", "churidar", "dhoti", "palazzo", "skirt", "bottom", "bottoms", "pantu", "patloon", "paijama", "ప్యాంట్", "ప్యాంటు", "ప్యాంట్లు", "జీన్స్", "పైజామా", "ప్యాలాజో", "पैंट", "पेंट", "ट्राउजर", "जींस", "पजामा", "धोती", "पलाज़ो", "पलाजो", "स्कर्ट"],
  footwear: ["shoe", "shoes", "sandal", "sandals", "mojari", "mojaris", "jutti", "juttis", "loafer", "loafers", "sneaker", "sneakers", "footwear", "heels", "slipper", "slippers", "chappal", "joote", "joota", "cheppulu", "షూస్", "షూ", "చెప్పులు", "చెప్పు", "చెప్పుల", "జోళ్ళు", "जूते", "जूता", "चप्पल", "सैंडल", "मोजड़ी"],
  accessory: ["watch", "belt", "dupatta", "stole", "accessory", "accessories", "scarf", "jewellery", "jewelry", "earrings", "wallet", "bag", "చున్నీ", "వాచ్", "బెల్ట్", "యాక్సెసరీ", "दुपट्टा", "घड़ी", "बेल्ट", "गहने", "ज्वेलरी"],
  layer: ["jacket", "blazer", "waistcoat", "nehru jacket", "bandi", "coat", "shrug", "జాకెట్", "బ్లేజర్", "जैकेट", "ब्लेज़र", "ब्लेजर", "कोट"],
  set: ["sherwani", "saree", "sari", "lehenga", "anarkali", "kurta set", "suit", "శేర్వాణీ", "చీర", "లెహంగా", "शेरवानी", "साड़ी", "साडी", "लहंगा", "अनारकली"],
};

const INTENT_TERMS = {
  reset: ["start over", "reset", "clear all", "clear everything", "clear chat", "clear conversation", "new conversation", "forget everything", "forget it", "from scratch", "మళ్లీ మొదలు", "మళ్ళీ మొదలు", "రీసెట్", "క్లియర్", "फिर से शुरू", "दोबारा शुरू", "नए सिरे", "रीसेट", "सब साफ"],
  explain: ["why", "how come", "explain", "ఎందుకు", "क्यों", "kyun", "kyon", "kyu", "enduku", "endhuku", "yenduku", "enduko"],
  select: ["i like", "i love", "i prefer", "i choose", "i pick", "i'll take", "i will take", "go with", "go for", "choose", "select", "pick", "take the", "నచ్చింది", "ఎంచుకో", "ఎంచుకుంటా", "पसंद", "चुनो", "चुनता", "चुनती"],
  try_on: ["try on", "try it", "try this", "try them", "try the", "try look", "try outfit", "try option", "try number", "try that", "try-on", "tryon", "try cheyyi", "try cheyi", "try cheyandi", "try chey", "try karo", "try kar", "try karna", "try karne", "try karni", "try kijiye", "try cheyali", "try cheyyali", "try cheyalani", "isse try", "ise try", "virtual try", "mirror", "see it on me", "on me", "ట్రై", "ట్రయల్", "నా మీద", "మిర్రర్", "आजमा", "ट्राई", "मिरर", "पहनकर देख"],
  show_stores: ["store", "stores", "shop near", "shops near", "nearby", "near me", "nearest", "where can i buy", "where can i get", "where to buy", "where do i find", "availability", "దుకాణ", "స్టోర్", "షాప్", "ఎక్కడ దొరుకు", "ఎక్కడ కొన", "दुकान", "स्टोर", "कहां मिलेगा", "कहाँ मिलेगा", "कहां से खरीद", "पास में"],
  compare: ["compare", "comparison", "difference between", "which is better", "which one is better", "versus", " vs ", "పోల్చ", "తేడా", "तुलना", "फर्क", "कौन सा बेहतर", "कौन सा अच्छा"],
  use_wardrobe: ["my wardrobe", "my closet", "from my clothes", "what i own", "what i have", "already have", "already own", "owned", "from my wardrobe", "నా వార్డ్రోబ్", "వార్డ్రోబ్", "నా బట్టల", "నా దగ్గర ఉన్న", "मेरी अलमारी", "वार्डरोब", "मेरे कपड़ों", "मेरे पास जो"],
  make_cheaper: ["cheaper", "cheap", "less expensive", "lower price", "lower the price", "reduce the price", "reduce price", "reduce the cost", "lower cost", "too expensive", "too costly", "costly", "affordable", "economical", "more affordable", "sasta", "sastha", "sasti", "kam price", "kam daam", "kam kimat", "takkuva", "thakkuva", "తక్కువ ధర", "తక్కువ", "చవక", "ధర తగ్గ", "తగ్గించు", "सस्ता", "सस्ती", "सस्ते", "कम कीमत", "कम दाम", "कम बजट", "किफायती"],
  another_color: ["another colour", "another color", "different colour", "different color", "other colours", "other colors", "change the colour", "change the color", "change color", "change colour", "other colour", "other color", "వేరే రంగు", "ఇంకో రంగు", "మరో రంగు", "రంగు మార్చు", "రంగు మారు", "दूसरा रंग", "दूसरे रंग", "अलग रंग", "रंग बदल", "कोई और रंग"],
  change: ["change", "swap", "replace", "switch", "different", "another", "other", "new", "మార్చు", "మార్చండి", "వేరే", "ఇంకొక", "మరొక", "बदल", "दूसरा", "दूसरी", "दूसरे", "अलग", "और कोई"],
  match: ["match", "matching", "matches", "ke saath", "ke sath", "ke saath me", "ki match", "ki saripoye", "ki sari poye", "go with", "goes with", "pair with", "pairs with", "coordinate", "మ్యాచ్", "మ్యాచింగ్", "సూట్ అయ్యే", "జతగా", "మ్యాచ్ అయ్యే", "मैच", "मैचिंग", "साथ में जाने", "के साथ"],
  ask: ["need", "want", "dikhao", "dikhaiye", "dikha", "chupinchu", "chupinchandi", "chahiye", "kavali", "kaavali", "looking", "show", "suggest", "recommend", "outfit", "wear", "dress for", "help me", "find me", "find", "something", "ideas", "options", "కావాలి", "కావాలి", "చూపించు", "చూపించండి", "సూచించు", "సలహా", "ధరించ", "వేసుకో", "चाहिए", "चाहिये", "दिखाओ", "दिखाइए", "दिखा", "सुझाव", "पहन", "बताओ"],
  keep: ["keep", "retain", "stick with", "stay with", "dont change", "don't change", "do not change", "without changing", "रखो", "रखें", "रखना", "रखिए", "वही", "ఉంచు", "ఉంచండి", "అలాగే ఉంచ", "మార్చకుండా", "మార్చవద్దు"],
  more: ["more options", "other options", "more outfits", "something else", "show more", "more ideas", "ఇంకా చూపించు", "మరిన్ని", "और दिखाओ", "और विकल्प"],
  reserve: ["reserve", "book it", "book this", "book the", "hold it", "hold this", "hold the", "रिज़र्व", "रिजर्व", "రిజర్వ్"],
  payment: ["pay", "payment", "charge my", "my card", "credit card", "debit card", "upi", "checkout", "check out", "net banking", "cash on delivery", "place the order", "place order", "buy it", "buy this", "buy that", "buy these", "buy them", "buy the first", "buy the second", "buy the third", "buy the one", "buy look", "purchase it", "purchase this", "order it", "भुगतान", "पेमेंट", "कार्ड", "చెల్లింపు", "పేమెంట్", "కార్డ్"],
  offtopic: ["weather", "forecast", "joke", "jokes", "riddle", "poem", "song", "story", "news", "cricket", "recipe", "movie", "who are you", "what can you do", "your name", "mausam", "मौसम", "चुटकुला", "వాతావరణం", "జోక్"],
  add: ["add", "with a", "with an", "with the", "along with", "also", "plus", "include", "including", "jodo", "జోడించు", "కూడా", "जोड़ो", "भी चाहिए"],
  instead: ["instead", "rather", "बजाय", "की जगह", "బదులు", "badulu"],
  currency: ["₹", "rs", "inr", "rupee", "rupees", "rupaye", "rupayalu", "రూపాయ", "रुपये", "रुपए", "रूपये", "रुपया"],
  budgetCue: ["budget", "under", "below", "within", "upto", "up to", "max", "maximum", "around", "about", "less than", "not more than", "at most", "between", "range", "raise", "increase", "bump", "stretch", "andar", "tak", "lopu", "loopu", "lopala", "se kam", "kam se kam", "बजट", "बढ़ा", "के अंदर", "अंदर", "तक", "से कम", "బడ్జెట్", "లోపు", "లోపల", "లో"],
  demonstrative: ["this", "that", "my", "these", "those", "ee", "ye", "yeh", "is", "iss", "ఈ", "ఆ", "నా", "यह", "ये", "इस", "इन", "मेरी", "मेरा", "मेरे"],
};

const compiled = {};
for (const [k, words] of Object.entries(INTENT_TERMS)) compiled[k] = matcher(words);

module.exports = {
  OCCASIONS, ASK_STYLE_OCCASIONS, OCCASION_DEFAULT_STYLE, TIME_OF_DAY, STYLES, ANY_STYLE, CITIES, GENDERS,
  COLORS, MATERIALS, NEUTRAL_COLORS, LIGHT_COLORS, DARK_COLORS, NEG_BEFORE, NEG_AFTER, NEG_AFTER_LATIN, ITEM_TERMS, INTENT_TERMS, intentRe: compiled,
};
