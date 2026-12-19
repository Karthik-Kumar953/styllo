import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, previewCsvImport } from "../csv.js";

test("parseCsv handles quotes, commas, escaped quotes, CRLF and BOM", () => {
  const rows = parseCsv('\uFEFFa,b\r\n"x, y","he said ""hi"""\r\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'he said "hi"']]);
});

test("parseCsv keeps newlines inside quotes and skips blank lines", () => {
  assert.deepEqual(parseCsv('a,b\n"l1\nl2",2\n\n'), [["a", "b"], ["l1\nl2", "2"]]);
});

test("preview flags missing required columns", () => {
  const p = previewCsvImport("name,price\nShirt,10\n");
  assert.ok(p.fileErrors.some((e) => /sku/.test(e)));
});

test("preview reports per-row errors with line numbers", () => {
  const csv = [
    "name,sku,price,status",
    "Linen shirt,LS-1,1499,draft",
    ",LS-2,100,draft",
    "Tee,LS-1,abc,live",
    "Hat,LS-4,,published",
  ].join("\n");
  const p = previewCsvImport(csv);
  assert.equal(p.rows.length, 4);
  assert.equal(p.validCount, 1);
  assert.equal(p.errorCount, 3);
  assert.deepEqual(p.rows[1].errors, ["Name is required."]);
  assert.equal(p.rows[1].line, 3);
  assert.ok(p.rows[2].errors.some((e) => /Duplicate SKU/.test(e)));
  assert.ok(p.rows[2].errors.some((e) => /Price must be/.test(e)));
  assert.ok(p.rows[2].errors.some((e) => /Status/.test(e)));
  assert.ok(p.rows[3].errors.some((e) => /Price is required/.test(e)));
});

test("preview handles empty input, header-only and unknown columns", () => {
  assert.ok(previewCsvImport("").fileErrors.length);
  assert.ok(previewCsvImport("name,sku,price\n").fileErrors.some((e) => /no product rows/.test(e)));
  assert.deepEqual(previewCsvImport("name,sku,price,wat\nA,1,2,x\n").unknownColumns, ["wat"]);
});

test("unterminated quote is reported", () => {
  assert.ok(previewCsvImport('name,sku,price\n"A,1,2\n').fileErrors.some((e) => /never closed/.test(e)));
});
