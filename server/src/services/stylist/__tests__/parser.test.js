const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseMessage, extractOrdinalAny } = require("../parser");
const { numberRuns, tokenize, matchText, formatINR } = require("../text");

const budgetOf = (msg) => parseMessage(msg).slots.budget;

test("English wedding message extracts occasion, city and ₹5,000 budget", () => {
  const r = parseMessage("I have a wedding tomorrow in Hyderabad. My budget is ₹5,000.");
  assert.equal(r.intent, "recommend");
  assert.equal(r.slots.occasion, "wedding");
  assert.equal(r.slots.city, "Hyderabad");
  assert.equal(r.slots.budget, 5000);
  assert.equal(r.slots.style, undefined, "style must stay unknown so the stylist asks");
});

test("budget phrasings: under, Rs., k suffix, words, ranges", () => {
  assert.equal(budgetOf("show me shirts under 5000"), 5000);
  assert.equal(budgetOf("budget Rs. 4,500 please"), 4500);
  assert.equal(budgetOf("rs4500"), 4500);
  assert.equal(budgetOf("something in blue under 3k"), 3000);
  assert.equal(budgetOf("I can spend two thousand five hundred rupees"), 2500);
  assert.equal(budgetOf("between 3000 and 5000"), 5000);
  assert.equal(budgetOf("5000"), 5000, "a bare number is a budget");
  assert.equal(budgetOf("size 40 shirt"), undefined, "small numbers are not budgets");
  assert.equal(budgetOf("I need 2 shirts"), undefined);
});

test("Telugu: matching trousers for this shirt, with ZWNJ in the text", () => {
  const r = parseMessage("ఈ షర్ట్‌కి మ్యాచ్ అయ్యే ప్యాంట్ చూపించు");
  assert.equal(r.intent, "recommend");
  assert.equal(r.slots.needItem, "bottom");
  assert.equal(r.slots.matchWith, "top");
});

test("English matching request resolves needed vs anchor item", () => {
  const a = parseMessage("show pants that go with this shirt");
  assert.equal(a.slots.needItem, "bottom");
  assert.equal(a.slots.matchWith, "top");
  const b = parseMessage("which shirt matches these trousers");
  assert.equal(b.slots.needItem, "top");
  assert.equal(b.slots.matchWith, "bottom");
});

test("Telugu budget: రెండు వేల రూపాయలు = 2000", () => {
  assert.equal(budgetOf("నా బడ్జెట్ రెండు వేల రూపాయలు"), 2000);
  assert.equal(budgetOf("రెండు వేల ఐదు వందలు లోపు"), 2500);
  assert.equal(budgetOf("నా బడ్జెట్ ౫౦౦౦"), 5000, "Telugu digits");
  assert.equal(budgetOf("బడ్జెట్ రెండువేలు"), 2000, "joined number words");
});

test("Hindi budget: दो हज़ार = 2000 (nukta and non-nukta spellings)", () => {
  assert.equal(budgetOf("मेरा बजट दो हज़ार रुपये है"), 2000);
  assert.equal(budgetOf("मेरा बजट दो हजार रुपये है"), 2000);
  assert.equal(budgetOf("पाँच हज़ार में शादी के लिए कुर्ता"), 5000);
  assert.equal(budgetOf("डेढ़ हज़ार के अंदर"), 1500);
  assert.equal(budgetOf("बजट ₹५०००"), 5000, "Devanagari digits");
});

test("romanised Hindi and Telugu", () => {
  const h = parseMessage("paanch hazaar mein shaadi ke liye outfit");
  assert.equal(h.slots.budget, 5000);
  assert.equal(h.slots.occasion, "wedding");
  assert.equal(budgetOf("rendu veelu budget"), 2000);
});

test("number words engine", () => {
  const runs = numberRuns(tokenize(matchText("one lakh fifty thousand")));
  assert.equal(runs[0].value, 150000);
  assert.equal(formatINR(150000), "₹1,50,000");
});

test("intents", () => {
  assert.equal(parseMessage("make it cheaper").intent, "make_cheaper");
  assert.equal(parseMessage("make the second outfit cheaper").slots.targetIndex, 2);
  assert.equal(parseMessage("change the shirt").intent, "change_item");
  assert.equal(parseMessage("change the shirt").slots.targetSlot, "top");
  assert.equal(parseMessage("can you swap the shoes").slots.targetSlot, "footwear");
  assert.equal(parseMessage("show it in another colour").intent, "another_color");
  assert.equal(parseMessage("use my wardrobe").intent, "use_wardrobe");
  assert.equal(parseMessage("let me try it on").intent, "try_on");
  assert.equal(parseMessage("where can I buy these").intent, "show_stores");
  assert.equal(parseMessage("compare them").intent, "compare");
  assert.equal(parseMessage("start over").intent, "reset");
  assert.equal(parseMessage("why this shirt?").intent, "explain");
  assert.equal(parseMessage("I like the first one").intent, "select");
  assert.equal(parseMessage("hello").intent, "clarify");
  assert.equal(parseMessage("hello").confidence, "low");
});

test("Hindi / Telugu intents", () => {
  assert.equal(parseMessage("इसे सस्ता करो").intent, "make_cheaper");
  assert.equal(parseMessage("ధర తగ్గించు").intent, "make_cheaper");
  assert.equal(parseMessage("మళ్ళీ మొదలు").intent, "reset");
  assert.equal(parseMessage("मेरी अलमारी से आउटफिट").intent, "use_wardrobe");
  assert.equal(parseMessage("शादी के लिए कुर्ता दिखाओ").slots.occasion, "wedding");
});

test("style names in three languages", () => {
  assert.equal(parseMessage("Indo-Western").slots.style, "indo-western");
  assert.equal(parseMessage("ఇండో-వెస్ట్రన్").slots.style, "indo-western");
  assert.equal(parseMessage("इंडो-वेस्टर्न").slots.style, "indo-western");
  assert.equal(parseMessage("traditional please").slots.style, "traditional");
});

test("colours and exclusions, including postpositive negation", () => {
  const a = parseMessage("something in blue but no red");
  assert.deepEqual(a.slots.colors, ["blue"]);
  assert.deepEqual(a.slots.exclusions, ["red"]);
  assert.deepEqual(parseMessage("ఎరుపు వద్దు").slots.exclusions, ["red"]);
  assert.deepEqual(parseMessage("लाल नहीं चाहिए").slots.exclusions, ["red"]);
  assert.deepEqual(parseMessage("avoid black or maroon").slots.exclusions.sort(), ["black", "maroon"]);
});

test("daytime event sets time and occasion without touching budget", () => {
  const r = parseMessage("what about a daytime event");
  assert.equal(r.slots.time, "day");
  assert.equal(r.slots.occasion, "daytime event");
  assert.equal(r.slots.budget, undefined);
});

test("gender is only set when stated", () => {
  assert.equal(parseMessage("outfit for a wedding").slots.gender, undefined);
  assert.equal(parseMessage("outfit for my wife").slots.gender, "women");
  assert.equal(parseMessage("kurta for men").slots.gender, "men");
});

test("counts, 'each', keep, and colours that belong to a garment", () => {
  const a = parseMessage("I need two outfits for a Hyderabad wedding under ₹5,000 each.");
  assert.deepEqual([a.slots.count, a.slots.each, a.slots.budget, a.slots.city], [2, true, 5000, "Hyderabad"]);
  assert.equal(parseMessage("one office outfit").slots.count, 1);
  assert.equal(parseMessage("రెండు ఔట్‌ఫిట్లు కావాలి").slots.count, 2);
  assert.equal(parseMessage("दो आउटफिट दिखाओ").slots.count, 2);
  assert.equal(parseMessage("I have 2 shirts").slots.count, undefined, "a quantity of garments is not a look count");
  const k = parseMessage("Make the second one cheaper and keep the shirt.");
  assert.deepEqual([k.intent, k.slots.targetIndex, k.slots.keep], ["make_cheaper", 2, ["top"]]);
  assert.equal(parseMessage("keep the shirt").intent, "keep");
  const c = parseMessage("इस शर्ट के साथ काली पैंट दिखाओ");
  assert.deepEqual([c.slots.needItem, c.slots.matchWith, c.slots.colorFor], ["bottom", "top", { bottom: ["black"] }]);
  const r = parseMessage("Is shirt ke saath black pant dikhao");
  assert.deepEqual([r.slots.needItem, r.slots.matchWith, r.slots.colorFor], ["bottom", "top", { bottom: ["black"] }]);
  const n = parseMessage("pants for my navy shirt");
  assert.deepEqual(n.slots.colorFor, { top: ["navy"] });
  assert.equal(parseMessage("Ee shirt ki matching pant chupinchu").slots.matchWith, "top");
});

test("'try the second one' is a try-on request; time-of-day is flagged as inferred", () => {
  const t = parseMessage("Try the second one");
  assert.deepEqual([t.intent, t.slots.targetIndex], ["try_on", 2]);
  assert.equal(parseMessage("2").slots.targetIndex, 2);
  assert.equal(parseMessage("Actually it's a daytime event.").slots.occasionInferred, true);
  assert.equal(parseMessage("Why this shirt?").slots.targetSlot, "top");
});

/* ---- M10.1 Lane A2: romanised Telugu / Hindi and Telugu-script "each" ---- */

test("romanised time-of-day words set only the time (udayam / subah / sayantram / shaam)", () => {
  for (const [m, time] of [["asalu adi udayam", "day"], ["asal mein yeh subah ka hai", "day"], ["adi sayantram", "evening"], ["yeh shaam ka hai", "evening"]]) {
    const p = parseMessage(m);
    assert.equal(p.slots.time, time, m);
    assert.equal(p.slots.occasion, undefined, `${m}: no occasion invented`);
    assert.notEqual(p.confidence, "low", m);
  }
  assert.equal(parseMessage("asalu adi").slots.time, undefined, "no time word, no time");
});

test("romanised try-on and why-that-colour phrases", () => {
  for (const m of ["try cheyyi", "try cheyandi", "isse try karo", "ise try karo", "try kar do"]) assert.equal(parseMessage(m).intent, "try_on", m);
  for (const m of ["aa rangu enduku?", "yeh rang kyun?", "ee rangu endhuku"]) assert.equal(parseMessage(m).intent, "explain", m);
  // near misses: the action word alone is not a try-on, and "try" in an English sentence stays what it was
  assert.notEqual(parseMessage("cheyyi").intent, "try_on");
  assert.notEqual(parseMessage("karo").intent, "try_on");
  assert.equal(parseMessage("aa rangu").intent, "clarify", "no question word, no explanation");
});

test("'each' in Telugu script (ఒక్కొక్కటి / ఒక్కోటి), Hindi (har ek / हर एक) and romanised Telugu (okkokkati)", () => {
  for (const m of [
    "హైదరాబాద్ పెళ్లికి రెండు లుక్స్ చూపించు, ఒక్కొక్కటి ₹4,000 లోపు.",
    "రెండు లుక్స్ చూపించు, ఒక్కోటి ₹4,000 లోపు",
    "हैदराबाद की शादी के लिए दो लुक दिखाओ, हर एक ₹4,000 के अंदर।",
    "दो लुक दिखाओ, प्रत्येक ₹4,000 के अंदर",
    "Hyderabad shaadi ke liye do look dikhao, har ek 4000 ke andar.",
    "Hyderabad pelli ki rendu looks chupinchu, okkokkati 4000 lopu.",
  ]) {
    const p = parseMessage(m);
    assert.deepEqual([p.slots.each, p.slots.count, p.slots.budget], [true, 2, 4000], m);
  }
  // near misses: "हरा" is green and "hara" is green, neither is "each"
  assert.equal(parseMessage("हरा शर्ट ₹4,000 के अंदर").slots.each, undefined);
  assert.equal(parseMessage("hara shirt dikhao").slots.each, undefined);
});

test("romanised 'do' is two only with a Hindi cue and directly before the look noun", () => {
  assert.equal(parseMessage("shaadi ke liye do look dikhao").slots.count, 2);
  assert.equal(parseMessage("do outfit chahiye").slots.count, 2);
  for (const m of ["how do looks work", "I do look good in blue", "what do outfits cost", "please do look at the first one"]) assert.equal(parseMessage(m).slots.count, undefined, m);
});

test("romanised ordinals dusre / teesre / chauthe, and romanised garment words (chokka, kameez, pantu)", () => {
  assert.equal(extractOrdinalAny("dusre look mein"), 2);
  assert.equal(extractOrdinalAny("teesre look mein"), 3);
  assert.equal(extractOrdinalAny("chauthe look mein"), 4);
  assert.equal(extractOrdinalAny("look mein"), undefined);
  assert.deepEqual(parseMessage("chokka").mentions, ["top"]);
  assert.deepEqual(parseMessage("kameez").mentions, ["top"]);
  assert.deepEqual(parseMessage("pantu").mentions, ["bottom"]);
  assert.deepEqual(parseMessage("something unrelated").mentions, []);
});
