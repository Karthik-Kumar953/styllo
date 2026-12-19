const test = require("node:test");
const assert = require("node:assert/strict");
const evalScript = require("../../../scripts/eval-stylist-live");

const capture = async (argv, io = {}) => {
  const lines = [];
  const code = await evalScript.main(argv, { log: (s) => lines.push(String(s)), ...io });
  return { code, out: lines.join("\n") };
};

test("without flags it prints usage, exits 0 and does no work", async () => {
  const { code, out } = await capture([]);
  assert.equal(code, 0);
  assert.match(out, /--offline/);
  assert.match(out, /--live --i-understand-this-costs/);
  assert.doesNotMatch(out, /PASS|FAIL/);
});

test("--live without the explicit cost flag is refused before anything can be sent", async () => {
  let ran = false;
  const { code, out } = await capture(["--live"], { runLive: async () => { ran = true; return { code: 0 }; } });
  assert.equal(code, 2);
  assert.equal(ran, false, "the live runner must not start");
  assert.match(out, /Refusing to run/);
  assert.match(out, /--i-understand-this-costs/);
});

test("--live with the cost flag reaches the live runner with a capped number of calls", async () => {
  const seen = [];
  const live = async (_log, max) => { seen.push(max); return { code: 0 }; };
  assert.equal((await capture(["--live", "--i-understand-this-costs"], { runLive: live })).code, 0);
  await capture(["--live", "--i-understand-this-costs", "--max-calls", "5"], { runLive: live });
  await capture(["--live", "--i-understand-this-costs", "--max-calls", "5000"], { runLive: live });
  await capture(["--live", "--i-understand-this-costs", "--max-calls", "nonsense"], { runLive: live });
  assert.deepEqual(seen, [12, 5, 40, 12]);
});

test("unknown arguments print usage and fail without running anything", async () => {
  const { code, out } = await capture(["--wat"]);
  assert.equal(code, 2);
  assert.match(out, /Unknown arguments/);
});

test("--offline runs the multilingual corpus without the network and reports exact pass counts", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("network must not be used in offline mode"); };
  try {
    const { code, out } = await capture(["--offline"]);
    assert.equal(code, 0);
    const total = evalScript.CORPUS.length;
    const det = /deterministic interpretation: (\d+)\/(\d+) passed/.exec(out);
    const mod = /scripted-model interpretation: (\d+)\/(\d+) passed/.exec(out);
    assert.ok(det && mod, out);
    assert.equal(Number(det[2]), total);
    assert.equal(Number(mod[2]), total);
    assert.equal(Number(mod[1]), total, "the scripted model must satisfy every expectation:\n" + out.split("\n").filter((l) => /FAIL|expected/.test(l)).join("\n"));
    assert.ok(Number(det[1]) >= Math.floor(total * 0.9), "the rules alone should pass at least 90% of the corpus");
    assert.ok(Number(det[1]) < total, "the corpus must contain cases only a model gets right, so the comparison is honest");
    // per-case expected vs actual lines are printed for failures
    // (the ivory / off white and "make the first look blue" cases used to be the examples; the rules now pass them, so
    // the printed example is one of the model-only cases)
    assert.match(out, /expected intent = "edit_look", got "unclear"/);
    assert.match(out, /FAIL mx14 /);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the corpus covers English, Telugu, Hindi, romanized and mixed messages and the nine-turn conversation", () => {
  const langs = new Set(evalScript.CORPUS.map((c) => c.lang));
  for (const l of ["en", "te", "hi", "te-rom", "hi-rom", "mixed"]) assert.ok(langs.has(l), l);
  for (const id of ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t9"]) assert.ok(evalScript.CORPUS.some((c) => c.id === id), id);
  assert.ok(evalScript.CORPUS.some((c) => /[\u0c00-\u0c7f]/.test(c.message)));
  assert.ok(evalScript.CORPUS.some((c) => /[\u0900-\u097f]/.test(c.message)));
  assert.equal(new Set(evalScript.CORPUS.map((c) => c.id)).size, evalScript.CORPUS.length, "case ids are unique");
});

test("mismatches reports path, expected and actual", () => {
  const bad = evalScript.mismatches({ patch: { intent: "recommend", constraints: { count: 3 } }, source: "model" }, { intent: "recommend", "constraints.count": 2, source: "ui" });
  assert.deepEqual(bad, [{ path: "constraints.count", expected: 2, actual: 3 }, { path: "source", expected: "ui", actual: "model" }]);
});
