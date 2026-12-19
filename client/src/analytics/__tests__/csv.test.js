import { test } from "node:test";
import assert from "node:assert/strict";
import { csvCell, toCsv } from "../csv.js";
import { describeConversion, fmtMs, fmtPct, fmtInr } from "../format.js";

test("csvCell quotes, escapes and defuses spreadsheet formulas", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(csvCell("line\nbreak"), '"line\nbreak"');
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
  assert.equal(csvCell(-4), "-4"); // real negative numbers stay numeric
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell("+91 98765"), "'+91 98765");
  assert.equal(csvCell("@cmd"), "'@cmd");
});

test("toCsv writes a header and one line per row, honouring custom cell getters", () => {
  const csv = toCsv(
    [
      { key: "name", header: "Product" },
      { key: "count", header: "Views" },
      { key: "ratio", header: "Ratio", csv: (r) => (r.ratio === null ? "" : r.ratio) },
    ],
    [
      { name: "Linen, blue", count: 5, ratio: 0.5 },
      { name: "Denim", count: 0, ratio: null },
    ],
  );
  assert.equal(csv, 'Product,Views,Ratio\r\n"Linen, blue",5,0.5\r\nDenim,0,\r\n');
  assert.equal(toCsv([{ key: "a", header: "A" }], []), "A\r\n");
});

test("conversion text never shows a ratio without enough data", () => {
  const low = describeConversion({ numerator: 3, denominator: 9, ratio: null, status: "insufficient", minEvents: 10 });
  assert.equal(low.insufficient, true);
  assert.equal(low.counts, "3 of 9");
  assert.match(low.ratio, /Insufficient data/);
  const ok = describeConversion({ numerator: 5, denominator: 20, ratio: 0.25, status: "ok", minEvents: 10 });
  assert.equal(ok.ratio, "25.0%");
  assert.equal(describeConversion(null).insufficient, true);
});

test("formatters handle missing values", () => {
  assert.equal(fmtPct(null), null);
  assert.equal(fmtMs(null), "—");
  assert.equal(fmtMs(850), "850 ms");
  assert.equal(fmtMs(2500), "2.50 s");
  assert.equal(fmtInr(undefined), "—");
  assert.match(fmtInr(12.5), /12\.50/);
});
