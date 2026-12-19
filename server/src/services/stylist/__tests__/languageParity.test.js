const test = require("node:test");
const assert = require("node:assert/strict");
const { createEngine } = require("../engine");

// Regression: "sherwani" set the traditional style in English only, so Hindi/Telugu asked for the
// occasion instead of recommending (found by the integration review). Same request, three languages.
test("sherwani under a budget recommends outfits in en, hi and te alike (rule-based, no LLM)", async () => {
  const prev = process.env.STYLIST_LLM;
  process.env.STYLIST_LLM = "off";
  try {
    const engine = createEngine({});
    const counts = {};
    for (const [language, message] of [
      ["en", "sherwani under 20000"],
      ["hi", "20000 से कम में शेरवानी"],
      ["te", "20000 లోపు శేర్వాణీ"],
    ]) {
      const res = await engine.chat({ message, language });
      counts[language] = (res.outfits || []).length;
      assert.equal(res.constraints.budget, 20000, `${language} budget`);
      assert.equal(res.constraints.style, "traditional", `${language} style`);
    }
    assert.ok(counts.en > 0, "English recommends");
    assert.equal(counts.hi, counts.en, "Hindi matches English");
    assert.equal(counts.te, counts.en, "Telugu matches English");
  } finally {
    if (prev === undefined) delete process.env.STYLIST_LLM;
    else process.env.STYLIST_LLM = prev;
  }
});
