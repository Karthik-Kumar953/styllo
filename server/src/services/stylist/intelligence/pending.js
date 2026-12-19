/**
 * Typed pending question (M10.1).
 *
 *   state.pendingQuestion = { id, kind, lookId, version, choices, intent, askedRev, ...internal }
 *   kinds: "garment" | "look" | "anchorColor" | "style" | "occasion" | "preference"
 *
 * Internal choices keep server-side facts (productId / variantId / slot / color / lookId); the PUBLIC question
 * (publicQuestion) is only { id, kind, choices: [{ id, label }] } so ids never need to travel to the client for
 * the answer to be resolved: a tapped chip sends { questionId, choiceId } and the server finds the stored item.
 *
 * matchAnswer() resolves a typed answer WITHOUT a model: tapped choice, ordinal ("the first one"), garment words in
 * English / Telugu / Hindi (script and romanised), colours, yes/no for preference questions, cancel phrases and
 * corrections ("no, the trousers"). A message that carries other content is not an answer: it is a new request.
 */
const { matchText } = require("../text");
const { COLORS } = require("../lexicon");

const KINDS = Object.freeze(["garment", "look", "anchorColor", "style", "occasion", "preference"]);
const EXPIRES_AFTER_TURNS = 2;

/* ---------------------------------- lifecycle ----------------------------------- */

/**
 * New question stored on the state. `rev` is the revision this turn will commit (askedRev).
 * extra: any internal fields (resume payload, proposal id, legacy flag).
 */
function createQuestion(state, { kind, lookId = null, version = null, choices = [], intent = null, rev, extra = {} }) {
  if (!KINDS.includes(kind)) throw new Error(`unknown question kind: ${kind}`);
  const q = {
    id: `q${rev}`,
    kind,
    lookId,
    version,
    choices: choices.map((c, i) => ({ ...c, id: c.id || `c${i + 1}` })),
    intent,
    askedRev: rev,
    ...extra,
  };
  state.pendingQuestion = q;
  return q;
}

/** What the client may see: ids and labels only. */
function publicQuestion(q) {
  if (!q || typeof q !== "object") return null;
  return { id: q.id, kind: q.kind, choices: (q.choices || []).map((c) => ({ id: c.id, label: c.label })) };
}

/** A question is answerable for the turn after it was asked and one more; the third unrelated turn finds it expired. */
function isExpired(q, currentRev) {
  return !!q && Number.isInteger(q.askedRev) && currentRev - q.askedRev >= EXPIRES_AFTER_TURNS;
}

/** A well-formed question or null (old / corrupt documents never crash a turn). */
function sanitizeQuestion(q) {
  if (!q || typeof q !== "object" || typeof q.id !== "string" || !KINDS.includes(q.kind) || !Array.isArray(q.choices)) return null;
  return q;
}

/* ---------------------------------- word tables --------------------------------- */

const isIndic = (w) => /[^\u0000-\u007f]/.test(w);

/** slot -> words (English, romanised Telugu/Hindi, Telugu, Devanagari). */
const GARMENT_WORDS = {
  top: [
    "shirt", "shirts", "tshirt", "t shirt", "tee", "polo", "top", "blouse", "kurta", "kurti", "tunic", "kameez", "kamiz", "chokka", "chokkaa", "angi", "upper",
    "షర్ట్", "షర్టు", "చొక్కా", "చొక్కాను", "టాప్", "కుర్తా", "కుర్తీ", "టీ షర్ట్",
    "शर्ट", "कमीज", "कमीज़", "टीशर्ट", "टॉप", "कुर्ता", "कुर्ती", "ब्लाउज",
  ],
  bottom: [
    "pant", "pants", "trouser", "trousers", "jeans", "chino", "chinos", "pyjama", "pajama", "churidar", "salwar", "dhoti", "palazzo", "skirt", "bottom", "bottoms", "lower", "patloon", "pantu", "paijama",
    "ప్యాంట్", "ప్యాంటు", "పాంట్", "పాంటు", "పైజామా", "జీన్స్", "ప్యాంట్లు", "పంచె", "బాటమ్",
    "पैंट", "पेंट", "पतलून", "ट्राउज़र", "ट्राउजर", "पजामा", "जींस", "सलवार", "धोती", "बॉटम",
  ],
  set: ["sherwani", "saree", "sari", "lehenga", "anarkali", "suit", "set", "శేర్వాణీ", "చీర", "లెహంగా", "शेरवानी", "साड़ी", "साडी", "लहंगा", "अनारकली"],
  footwear: ["shoe", "shoes", "sandal", "sandals", "mojari", "jutti", "loafer", "loafers", "sneaker", "sneakers", "footwear", "chappal", "slipper", "చెప్పులు", "చెప్పు", "షూస్", "షూ", "जूते", "जूता", "चप्पल", "सैंडल", "मोजड़ी"],
  accessory: ["stole", "dupatta", "belt", "tie", "watch", "scarf", "accessory", "bag", "wallet", "స్టోల్", "చున్నీ", "బెల్ట్", "टाई", "दुपट्टा", "बेल्ट", "घड़ी"],
  layer: ["jacket", "blazer", "coat", "waistcoat", "జాకెట్", "బ్లేజర్", "जैकेट", "ब्लेज़र", "ब्लेजर"],
};

const ORDINAL_WORDS = [
  [1, ["first", "1st", "one", "pehla", "pehli", "pahla", "pahli", "pehle", "modati", "modatidi", "okati", "మొదటి", "మొదటిది", "మొదటిదాన్ని", "ఒకటి", "पहला", "पहली", "पहले", "एक"]],
  [2, ["second", "2nd", "two", "doosra", "dusra", "doosri", "dusri", "rendo", "rendava", "rendu", "రెండవ", "రెండో", "రెండవది", "రెండోది", "రెండు", "दूसरा", "दूसरी", "दूसरे", "दो"]],
  [3, ["third", "3rd", "three", "teesra", "teesri", "moodo", "moodava", "moodu", "మూడవ", "మూడో", "మూడవది", "మూడోది", "మూడు", "तीसरा", "तीसरी", "तीसरे", "तीन"]],
  [4, ["fourth", "4th", "four", "chautha", "nalugo", "nalugava", "నాలుగవ", "నాలుగో", "నాలుగు", "चौथा", "चौथी", "चार"]],
];

const FILLER = new Set(
  [
    "the", "a", "an", "of", "this", "that", "it", "its", "one", "ones", "please", "pls", "plz", "kindly", "i", "me", "my", "mean", "meant", "want", "like", "take", "pick", "choose", "select", "go", "with", "for", "only", "just",
    "ok", "okay", "yes", "yeah", "yep", "yup", "sure", "option", "number", "no", "nope", "not", "nahi", "nahin", "kaadu", "kadu", "look", "piece", "item", "garment", "wala", "wali", "wale", "vala", "vali", "ka", "ki", "ke", "ko", "hai", "hi", "ye", "yeh", "woh", "wo", "vo", "ade", "adi", "idi", "ee", "aa", "nenu", "naaku", "naku", "kavali", "chahiye", "chaiye", "cheyyi", "karo", "do", "de",
    "ఆ", "ఈ", "అది", "ఇది", "అదే", "ఇదే", "మాత్రమే", "చాలు", "కావాలి", "నాకు", "అవును", "కాదు", "ఔను",
    "को", "का", "की", "के", "वाला", "वाली", "वाले", "वो", "वह", "यह", "ये", "वही", "आप", "कृपया", "मुझे", "चाहिए", "हाँ", "हां", "जी", "नहीं", "नही", "ही", "भी", "सिर्फ़", "सिर्फ",
  ].map((w) => matchText(w)),
);

const NEGATION = new Set(["no", "nope", "not", "nahi", "nahin", "kaadu", "kadu", "కాదు", "नहीं", "नही", "ना", "నో"].map((w) => matchText(w)));

/** whole-message cancel phrases: "cancel", "never mind", "vaddu", "rehne do" ... */
const CANCEL_RE = new RegExp(
  "^(?:(?:ok|okay|no|nahi|please|pls|haan|ahh?|hmm|oh)[ ,]+)*(?:cancel(?: it| that| this| karo| cheyyi| kar do)?|never ?mind|forget it|leave it|skip(?: it| this)?|stop|no thanks?|not now|vaddu|vaddhu|vaddandi|వద్దు|వద్దండి|రద్దు|రద్దు చేయి|ఆపండి|ఆపు|rehne do|rehne de|rehne dijiye|rehne dijiye|रहने दो|रहने दें|रहने दीजिए|छोड़ो|छोड़ दो|चलने दो|रद्द(?: करो| कर दो)?|radd karo|chhodo|chodo|jaane do|जाने दो)(?: please| pls| ji| ra| andi)?$",
  "u",
);

const YES_RE = /^(?:(?:ok|okay|please|haan|haa|ha|ji|ante|sare)[ ,]+)*(?:yes|yeah|yep|yup|sure|apply|apply it|do it|go ahead|ok|okay|alright|fine|save it|please do|avunu|aunu|sare|sarey|ante|అవును|సరే|ఔను|సరే అలాగే|haan|haa|han|theek hai|thik hai|ठीक है|हाँ|हां|जी हाँ|जी हां|कर दो|लागू करो)(?: please| ji| andi)?$/u;
const NO_RE = /^(?:(?:ok|okay|no|please)[ ,]+)*(?:no|nope|no thanks?|not now|dismiss|don'?t|dont|nahi|nahin|na|vaddu|vaddhu|kaadu|kadu|వద్దు|కాదు|వద్దండి|నో|नहीं|नही|ना|मत करो|रहने दो|रहने दें|rehne do)(?: thanks| please| ji| andi)?$/u;

/* ----------------------------------- tokens ------------------------------------- */

const tokensOf = (text) => matchText(text).match(/[\p{L}\p{M}\p{N}]+/gu) || [];

const tokEq = (tok, word) => {
  const w = matchText(word);
  if (tok === w) return true;
  if (isIndic(w)) return tok.startsWith(w); // suffixes: చొక్కాని, ప్యాంట్‌ని, शर्ट को
  return tok === `${w}s` || tok === `${w}es`;
};

function slotsOfTokens(tokens) {
  const found = new Set();
  const used = new Set();
  // multi-word entries first ("t shirt")
  const joined = ` ${tokens.join(" ")} `;
  for (const [slot, words] of Object.entries(GARMENT_WORDS)) {
    for (const w of words) {
      const m = matchText(w);
      if (m.includes(" ") && joined.includes(` ${m} `)) {
        found.add(slot);
        for (const p of m.split(" ")) used.add(p);
      }
    }
  }
  tokens.forEach((tok, i) => {
    if (used.has(tok)) return;
    for (const [slot, words] of Object.entries(GARMENT_WORDS)) {
      if (words.some((w) => !matchText(w).includes(" ") && tokEq(tok, w))) {
        found.add(slot);
        used.add(i);
        // "set" as a garment word only counts when nothing more specific was said
      }
    }
  });
  return found;
}

function ordinalOfTokens(tokens) {
  for (const tok of tokens) {
    if (/^\d$/.test(tok)) return Number(tok);
  }
  for (const tok of tokens) {
    for (const [n, words] of ORDINAL_WORDS) {
      // "one"/"two"/"three" as bare words are only ordinals when the message is nothing but that word (handled by caller)
      if (words.some((w) => !/^(one|two|three|four|ek|do|teen|char)$/.test(w) && tokEq(tok, w))) return n;
    }
  }
  return null;
}

const COLOR_RES = Object.entries(COLORS).map(([name, words]) => [name, words.map((w) => matchText(w))]);
function colorsOfTokens(tokens) {
  const out = new Set();
  for (const tok of tokens) {
    for (const [name, words] of COLOR_RES) {
      if (words.some((w) => !w.includes(" ") && (tok === w || (isIndic(w) && tok.startsWith(w))))) out.add(name);
    }
  }
  return out;
}

/** Does this token belong to something that can answer a question? */
function isAnswerToken(tok) {
  if (/^\d$/.test(tok) || tok === "last") return true;
  if (FILLER.has(tok)) return true;
  for (const words of Object.values(GARMENT_WORDS)) if (words.some((w) => !matchText(w).includes(" ") && tokEq(tok, w))) return true;
  for (const [, words] of ORDINAL_WORDS) if (words.some((w) => tokEq(tok, w))) return true;
  for (const [, words] of COLOR_RES) if (words.some((w) => !w.includes(" ") && (tok === w || (isIndic(w) && tok.startsWith(w))))) return true;
  return false;
}

/** words of a stored item name, for "the Mustard one" style answers */
const labelTokens = (label) => tokensOf(label).filter((t) => t.length >= 3 && !["with", "and", "the", "set"].includes(t));

/* ----------------------------------- matching ----------------------------------- */

/**
 * Resolve a typed or tapped answer against the pending question.
 *   input: { message?: string, answer?: { questionId, choiceId } }
 * -> { type: "choice", choice, via }          resolved to exactly one stored choice
 *  | { type: "ambiguous", choices }           several stored choices fit the words (ask again, narrowed)
 *  | { type: "cancel" }                        the shopper backed out
 *  | { type: "stale" }                         a tapped answer for another / expired question
 *  | { type: "none" }                          not an answer (a new request, or noise)
 */
function matchAnswer(q, { message = "", answer = null } = {}) {
  if (!q || !Array.isArray(q.choices)) return { type: "none" };
  if (answer && typeof answer === "object") {
    if (typeof answer.questionId !== "string" || typeof answer.choiceId !== "string" || answer.questionId !== q.id) return { type: "stale" };
    const choice = q.choices.find((c) => c.id === answer.choiceId);
    return choice ? { type: "choice", choice, via: "tap" } : { type: "stale" };
  }
  const text = matchText(message).replace(/[.!?,;:"'`]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return { type: "none" };
  if (CANCEL_RE.test(text)) return { type: "cancel" };

  const tokens = tokensOf(text);
  if (!tokens.length) return { type: "none" };

  if (q.kind === "preference") {
    if (YES_RE.test(text)) return { type: "choice", choice: q.choices.find((c) => c.id === "apply_session") || q.choices[0], via: "text" };
    if (NO_RE.test(text)) return { type: "choice", choice: q.choices.find((c) => c.id === "dismiss") || q.choices[q.choices.length - 1], via: "text" };
    return { type: "none" };
  }

  // Anything beyond answer words (verbs, constraints, numbers with units) means a new request, not an answer.
  // Words of the stored choice labels ("Nehru", "Mustard") are answer words too.
  const labelWords = new Set((q.choices || []).flatMap((c) => labelTokens(c.label || "")));
  if (tokens.some((t) => !isAnswerToken(t) && !labelWords.has(t))) return { type: "none" };
  const meaningful = tokens.filter((t) => !FILLER.has(t) || /^(one|two|three|four)$/.test(t));
  if (!meaningful.length) return { type: "none" };

  const choices = q.choices;
  if (!choices.length) return { type: "none" };

  // 1) a garment word names a slot
  const slots = q.kind === "garment" ? slotsOfTokens(tokens) : new Set();
  if (slots.size) {
    const hit = choices.filter((c) => c.slot && (slots.has(c.slot) || (slots.has("top") && c.slot === "set")));
    if (hit.length === 1) return { type: "choice", choice: hit[0], via: "word" };
    if (hit.length > 1) return { type: "ambiguous", choices: hit };
    return { type: "none" };
  }
  // 2) an ordinal picks by position ("the first one", "2", "रेंडो")
  const bare = tokens.filter((t) => !FILLER.has(t) || /^(one|two|three|four)$/.test(t));
  let n = ordinalOfTokens(tokens);
  if (n == null && bare.length === 1 && /^(one|two|three|four)$/.test(bare[0])) n = { one: 1, two: 2, three: 3, four: 4 }[bare[0]];
  if (n == null && tokens.includes("last")) n = choices.length;
  if (n != null) return n >= 1 && n <= choices.length ? { type: "choice", choice: choices[n - 1], via: "ordinal" } : { type: "none" };
  // 3) a colour picks the item of that colour
  const colors = colorsOfTokens(tokens);
  if (colors.size && choices.some((c) => c.color)) {
    const hit = choices.filter((c) => colors.has(c.color));
    if (hit.length === 1) return { type: "choice", choice: hit[0], via: "color" };
    if (hit.length > 1) return { type: "ambiguous", choices: hit };
  }
  // 4) words of the stored label
  const wanted = tokens.filter((t) => !FILLER.has(t));
  const byLabel = choices.filter((c) => {
    const lt = labelTokens(c.label || "");
    return wanted.some((t) => lt.includes(t));
  });
  if (byLabel.length === 1) return { type: "choice", choice: byLabel[0], via: "label" };
  if (byLabel.length > 1) return { type: "ambiguous", choices: byLabel };
  return { type: "none" };
}

/** "no, the trousers" / "nahi, pant" / "కాదు, ప్యాంట్": did the shopper correct an earlier pick? */
function isCorrection(message) {
  const tokens = tokensOf(message);
  return tokens.length > 1 && NEGATION.has(tokens[0]);
}

/**
 * A garment word named in a short message ("Shirt.", "no, the trousers") -> slot or null.
 * Used when no question is pending but the previous turn was a try-on.
 */
function garmentSlotOf(message) {
  const text = matchText(message).replace(/[.!?,;:"'`]+/g, " ").replace(/\s+/g, " ").trim();
  const tokens = tokensOf(text);
  if (!tokens.length || tokens.length > 5 || tokens.some((t) => !isAnswerToken(t))) return null;
  const slots = [...slotsOfTokens(tokens)];
  return slots.length === 1 ? slots[0] : null;
}

module.exports = {
  KINDS,
  EXPIRES_AFTER_TURNS,
  GARMENT_WORDS,
  createQuestion,
  publicQuestion,
  isExpired,
  sanitizeQuestion,
  matchAnswer,
  isCorrection,
  garmentSlotOf,
  CANCEL_RE,
};
