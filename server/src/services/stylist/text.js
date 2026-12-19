/**
 * Text helpers for the stylist's rule-based understanding: normalisation of
 * English / Hindi / Telugu input, keyword matchers, number words in all three
 * languages and money formatting. No I/O.
 */

/** Lower-case, strip invisible joiners/nukta, map Indic digits to ASCII. */
function normalize(input) {
  let t = String(input ?? "").normalize("NFC");
  t = t.replace(/[\u200b-\u200d\u2060\ufeff]/g, ""); // zero-width (Telugu "షర్ట్‌కి" etc.)
  t = t.replace(/\u093c/g, ""); // Devanagari nukta: हज़ार == हजार
  t = t.replace(/\u0901/g, "\u0902"); // chandrabindu -> anusvara: पाँच == पांच
  t = t.replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x0966));
  t = t.replace(/[\u0c66-\u0c6f]/g, (d) => String(d.charCodeAt(0) - 0x0c66));
  t = t.toLowerCase();
  t = t.replace(/[\u2010-\u2015]/g, "-");
  return t;
}

/** Matching text: also folds hyphens/underscores into spaces ("indo-western"). */
function matchText(input) {
  return normalize(input).replace(/[-_/]+/g, " ").replace(/\s+/g, " ").trim();
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isLatin = (s) => /^[a-z0-9' .]+$/.test(s);

/**
 * RegExp that matches any of the words. Latin words share one boundary-checked
 * group (cheap to compile); Indic words match as substrings so suffixes work.
 */
function matcher(words) {
  const latin = [];
  const other = [];
  for (const w of words) {
    const n = matchText(w);
    if (!n) continue;
    (isLatin(n) ? latin : other).push(esc(n));
  }
  const byLen = (x, y) => y.length - x.length;
  const parts = [];
  if (latin.length) parts.push(`(?<![a-z0-9])(?:${latin.sort(byLen).join("|")})s?(?![a-z0-9])`);
  if (other.length) parts.push(other.sort(byLen).join("|"));
  return new RegExp(parts.join("|"), "u");
}

/** All keys whose matcher hits `text`, with first index. */
function firstHit(re, text) {
  const m = re.exec(text);
  return m ? { index: m.index, text: m[0] } : null;
}

function tokenize(text) {
  return text.match(/[\p{L}\p{M}\p{N}]+(?:[.,]\p{N}+)*|₹/gu) || [];
}

/* ---------------------------- number words ----------------------------- */

const U = (v) => ({ t: "unit", v });
const M = (v) => ({ t: "mult", v });

const NUMBER_WORDS = new Map();
function addWords(map) {
  for (const [w, def] of Object.entries(map)) NUMBER_WORDS.set(normalize(w), def);
}

addWords({
  // English
  zero: U(0), one: U(1), two: U(2), three: U(3), four: U(4), five: U(5), six: U(6), seven: U(7),
  eight: U(8), nine: U(9), ten: U(10), eleven: U(11), twelve: U(12), thirteen: U(13), fourteen: U(14),
  fifteen: U(15), sixteen: U(16), seventeen: U(17), eighteen: U(18), nineteen: U(19), twenty: U(20),
  thirty: U(30), forty: U(40), fifty: U(50), sixty: U(60), seventy: U(70), eighty: U(80), ninety: U(90),
  hundred: M(100), hundreds: M(100), thousand: M(1000), thousands: M(1000), lakh: M(100000),
  lakhs: M(100000), lac: M(100000), lacs: M(100000),
  // Hindi (Devanagari)
  "एक": U(1), "दो": U(2), "तीन": U(3), "चार": U(4), "पांच": U(5), "पाँच": U(5), "छह": U(6), "छः": U(6),
  "छे": U(6), "सात": U(7), "आठ": U(8), "नौ": U(9), "दस": U(10), "ग्यारह": U(11), "बारह": U(12), "तेरह": U(13),
  "चौदह": U(14), "पंद्रह": U(15), "पन्द्रह": U(15), "सोलह": U(16), "सत्रह": U(17), "अठारह": U(18),
  "उन्नीस": U(19), "बीस": U(20), "तीस": U(30), "चालीस": U(40), "पचास": U(50), "साठ": U(60),
  "सत्तर": U(70), "अस्सी": U(80), "नब्बे": U(90), "डेढ़": U(1.5), "ढाई": U(2.5),
  "सौ": M(100), "हज़ार": M(1000), "हजार": M(1000), "लाख": M(100000),
  // Hindi (romanised)
  ek: U(1), do: U(2), teen: U(3), char: U(4), paanch: U(5), panch: U(5), chhe: U(6), chhah: U(6), saat: U(7),
  aath: U(8), nau: U(9), das: U(10), bees: U(20), tees: U(30), chalis: U(40), pachas: U(50), dedh: U(1.5),
  dhai: U(2.5), sau: M(100), hazaar: M(1000), hazar: M(1000), hajar: M(1000), hajaar: M(1000),
  // Telugu (script)
  "ఒక": U(1), "ఒకటి": U(1), "రెండు": U(2), "మూడు": U(3), "నాలుగు": U(4), "ఐదు": U(5), "ఆరు": U(6), "ఏడు": U(7),
  "ఎనిమిది": U(8), "తొమ్మిది": U(9), "పది": U(10), "పదకొండు": U(11), "పన్నెండు": U(12), "ఇరవై": U(20),
  "ముప్పై": U(30), "నలభై": U(40), "యాభై": U(50), "యాబై": U(50), "అరవై": U(60), "డెబ్బై": U(70), "ఎనభై": U(80),
  "తొంభై": U(90), "వంద": M(100), "వందల": M(100), "వందలు": M(100), "నూరు": M(100), "వేయి": M(1000),
  "వెయ్యి": M(1000), "వేల": M(1000), "వేలు": M(1000), "లక్ష": M(100000), "లక్షలు": M(100000),
  // Telugu (romanised)
  rendu: U(2), moodu: U(3), nalugu: U(4), aidu: U(5), aaru: U(6), edu: U(7), enimidi: U(8), tommidi: U(9),
  padi: U(10), iravai: U(20), muppai: U(30), vanda: M(100), veyyi: M(1000), vela: M(1000), velu: M(1000),
  veelu: M(1000), laksha: M(100000),
});

const NUMBER_SUFFIXES = ["లు", "ల", "కు", "లో", "ల్లో", "లోపు", "లోపల", "ది", "रु", "ों"];
const MAX_WORD_LEN = Math.max(...[...NUMBER_WORDS.keys()].map((k) => k.length));

/** Expand a token into number-word definitions, or null if it isn't one. */
function expandToken(tok) {
  const direct = NUMBER_WORDS.get(tok);
  if (direct) return [direct];
  if (!/[^\u0000-\u007f]/.test(tok)) return null; // joined words only for Indic scripts
  const out = [];
  let rest = tok;
  while (rest) {
    let hit = null;
    for (let len = Math.min(MAX_WORD_LEN, rest.length); len > 0; len--) {
      const def = NUMBER_WORDS.get(rest.slice(0, len));
      if (def) {
        hit = { def, len };
        break;
      }
    }
    if (hit) {
      out.push(hit.def);
      rest = rest.slice(hit.len);
    } else if (out.length && NUMBER_SUFFIXES.includes(rest)) {
      rest = "";
    } else {
      return null;
    }
  }
  return out.length ? out : null;
}

function parseDigits(tok) {
  let m;
  if (/^\d+(\.\d+)?$/.test(tok)) return Number(tok);
  if (/^\d{1,3}(,\d{2,3})+(\.\d+)?$/.test(tok)) return Number(tok.replace(/,/g, ""));
  if (/^\d{1,3}(\.\d{3})+$/.test(tok)) return Number(tok.replace(/\./g, ""));
  if ((m = /^(\d+(?:\.\d+)?)k$/.exec(tok))) return Number(m[1]) * 1000;
  if ((m = /^(\d+(?:\.\d+)?)(?:lakh|lakhs|lac|lacs)$/.exec(tok))) return Number(m[1]) * 100000;
  return null;
}

/**
 * Find runs of consecutive number tokens. Returns
 * [{ value, start, end, words: bool }] with token indexes (end exclusive).
 */
function numberRuns(tokens) {
  const runs = [];
  let cur = null;
  const push = () => {
    if (cur) runs.push(cur);
    cur = null;
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const digits = parseDigits(tok);
    const defs = digits === null ? expandToken(tok) : null;
    if (digits === null && !defs) {
      // English "two thousand and five hundred": "and" joins only after a multiplier word.
      const prev = tokens[i - 1];
      const nextDefs = tokens[i + 1] ? expandToken(tokens[i + 1]) : null;
      if (tok === "and" && cur && NUMBER_WORDS.get(prev)?.t === "mult" && nextDefs?.[0]?.t === "unit") continue;
      push();
      continue;
    }
    // "₹3,000 two outfits" / "3000 2 looks": a separate number never extends a digit run (digits + a unit word,
    // or two digit tokens) - only a multiplier ("5 hazaar", "2 lakh") may follow digits.
    if (cur && cur.digitsSeen && (digits !== null || defs[0].t === "unit")) push();
    if (cur && !cur.digitsSeen && cur.words && digits !== null) push();
    if (!cur) cur = { total: 0, part: 0, start: i, end: i + 1, words: false, seen: false, digitsSeen: false };
    cur.end = i + 1;
    if (digits !== null) {
      cur.part += digits;
      cur.digitsSeen = true;
      cur.seen = true;
    } else {
      cur.words = true;
      for (const d of defs) {
        if (d.t === "unit") cur.part += d.v;
        else if (d.v === 100) cur.part = (cur.part || 1) * 100;
        else {
          cur.total += (cur.part || 1) * d.v;
          cur.part = 0;
        }
        cur.seen = true;
      }
    }
    cur.value = cur.total + cur.part;
  }
  push();
  return runs.map((r) => ({ value: r.total + r.part, start: r.start, end: r.end, words: r.words }));
}

/* -------------------------------- money -------------------------------- */

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
function formatINR(n) {
  return `₹${inr.format(Math.round(Number(n) || 0))}`;
}

module.exports = { normalize, matchText, matcher, firstHit, tokenize, numberRuns, parseDigits, formatINR, NUMBER_WORDS };
