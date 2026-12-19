import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyForm, emptyVariant, hasErrors, parseList, toForm, toPayload, validateProduct, variantStocks } from "../productForm.js";

test("parseList splits on commas, semicolons and newlines", () => {
  assert.deepEqual(parseList("blue; white,\n navy "), ["blue", "white", "navy"]);
  assert.deepEqual(parseList(""), []);
});

test("validateProduct: required fields and per-variant errors keyed by row", () => {
  const f = emptyForm();
  f.variants = [{ ...emptyVariant(), sku: "A", price: "12x" }, emptyVariant(), { ...emptyVariant(), sku: "a", price: "10" }];
  const e = validateProduct(f);
  assert.ok(e.name && e.category);
  assert.ok(e.variants[0].price);
  assert.equal(e.variants[1], undefined); // blank rows ignored
  assert.equal(e.variants[2].sku, "Duplicate SKU.");
});

test("publish requires a variant with a size", () => {
  const f = { ...emptyForm(), name: "Tee", category: "tee" };
  assert.ok(validateProduct(f, { publish: true }).variantsEmpty);
  f.variants = [{ ...emptyVariant(), sku: "T1", price: "499" }];
  assert.ok(validateProduct(f, { publish: true }).variants[0].size);
  assert.equal(hasErrors(validateProduct(f)), false);
});

test("requireAll (digitised drafts) demands brand, fabric, size and stock", () => {
  const f = { ...emptyForm(), name: "Tee", category: "tee", variants: [{ ...emptyVariant(), sku: "T1", price: "499", size: "M" }] };
  const e = validateProduct(f, { requireAll: true });
  assert.ok(e.brand && e.fabric && e.variants[0].stock);
  f.brand = "B"; f.fabric = "cotton"; f.variants[0].stock = "5";
  assert.equal(hasErrors(validateProduct(f, { requireAll: true })), false);
});

test("toPayload converts types and keeps variant ids; stock stays out", () => {
  const f = toForm({ name: "Tee", category: "tee", colors: ["red"], variants: [{ _id: "v1", sku: "T1", size: "M", color: "red", price: 499 }] });
  f.variants[0].stock = "7";
  const p = toPayload(f, "published");
  assert.equal(p.status, "published");
  assert.deepEqual(p.variants, [{ _id: "v1", sku: "T1", size: "M", color: "red", price: 499 }]);
  assert.deepEqual(p.colors, ["red"]);
  assert.deepEqual(variantStocks(f), [{ sku: "T1", qty: 7 }]);
});
