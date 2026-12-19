const test = require("node:test");
const assert = require("node:assert/strict");
const { createEngine } = require("../engine");

// Browser-verified regression (M9): with the UI selector on English, a Telugu-script message got an
// English reply. The reply language must follow the script the shopper wrote in.
test("Telugu or Devanagari script overrides an English selector; romanised text keeps it", async () => {
  const prev = process.env.STYLIST_LLM;
  process.env.STYLIST_LLM = "off";
  try {
    const engine = createEngine({});
    const te = await engine.chat({ message: "పెళ్లికి 5000 లోపు డ్రెస్ చూపించు", language: "en" });
    assert.match(te.reply, /[\u0c00-\u0c7f]/u, "Telugu reply expected");
    const hi = await engine.chat({ message: "शादी के लिए 5000 के अंदर कपड़े दिखाओ", language: "en" });
    assert.match(hi.reply, /[\u0900-\u097f]/u, "Hindi reply expected");
    const roman = await engine.chat({ message: "shaadi ke liye 5000 ke andar kapde dikhao", language: "en" });
    assert.doesNotMatch(roman.reply, /[\u0900-\u097f\u0c00-\u0c7f]/u, "romanised text keeps the English selector");
  } finally {
    if (prev === undefined) delete process.env.STYLIST_LLM;
    else process.env.STYLIST_LLM = prev;
  }
});
