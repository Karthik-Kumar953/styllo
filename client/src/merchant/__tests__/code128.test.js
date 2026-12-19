import { test } from "node:test";
import assert from "node:assert/strict";
import { PATTERNS, code128Bars, code128Modules, code128Values, code128Widths } from "../code128.js";

test("pattern table integrity: 107 symbols, each 11 modules, even bar width, all distinct", () => {
  assert.equal(PATTERNS.length, 107);
  for (let v = 0; v < 106; v++) {
    const w = PATTERNS[v].split("").map(Number);
    assert.equal(w.length, 6, `symbol ${v}`);
    assert.equal(w.reduce((a, b) => a + b, 0), 11, `symbol ${v} width`);
    assert.equal((w[0] + w[2] + w[4]) % 2, 0, `symbol ${v} bar parity`);
  }
  assert.equal(PATTERNS[106].split("").map(Number).reduce((a, b) => a + b, 0), 13);
  assert.equal(new Set(PATTERNS).size, 107);
});

test('encodes "A" as start B, 33, checksum 34, stop', () => {
  assert.deepEqual(code128Values("A"), [104, 33, 34, 106]);
  assert.deepEqual(code128Widths("A").join(""), "211214" + "111323" + "131123" + "2331112");
});

test("checksum for a multi-character value", () => {
  // 104 + 'S'(51)*1 + 'K'(43)*2 + 'U'(53)*3 = 104+51+86+159 = 400 -> 400 % 103 = 91
  assert.deepEqual(code128Values("SKU"), [104, 51, 43, 53, 91, 106]);
});

test("total modules = 11 per symbol + 13 for stop; bars alternate starting with a bar", () => {
  const text = "LS-001-M";
  const symbols = text.length + 2; // start + data + checksum
  assert.equal(code128Modules(text), symbols * 11 + 13);
  const { bars, total } = code128Bars(text);
  assert.equal(total, code128Modules(text));
  assert.equal(bars[0].x, 0);
  assert.ok(bars.every((b) => b.w >= 1 && b.w <= 4));
});

test("rejects empty and non-ASCII input", () => {
  assert.throws(() => code128Values(""));
  assert.throws(() => code128Values("café"));
  assert.throws(() => code128Values("a\tb"));
});
