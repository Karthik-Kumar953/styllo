import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rupees,
  parseRupees,
  pickTier,
  previewQuote,
  quoteFormToPayload,
  itemsToPayload,
  orderActions,
  shipmentToPayload,
  milestoneProgress,
  splitList,
  kindOfType,
  canApproveRequests,
} from "../logic.js";

const rfq = { items: [{ _id: "i1", description: "Shirt", qty: 120, unit: "pcs" }, { _id: "i2", description: "Trouser", qty: 40, unit: "pcs" }] };

test("rupees formats integer paise and refuses to invent a value", () => {
  assert.match(rupees(1880000), /18,800/);
  assert.match(rupees(1050), /10\.50/);
  assert.equal(rupees(null), "—");
  assert.equal(rupees(undefined), "—");
});

test("parseRupees accepts plain amounts only", () => {
  assert.equal(parseRupees("1,250.5"), 1250.5);
  assert.equal(parseRupees("90"), 90);
  assert.equal(parseRupees("12.345"), null);
  assert.equal(parseRupees("abc"), null);
  assert.equal(parseRupees(""), null);
});

test("previewQuote matches the server formula (tiers, shipping, tax on both)", () => {
  const form = {
    lines: [
      { itemId: "i1", moq: "50", tiers: [{ minQty: "100", unitPrice: "90" }, { minQty: "50", unitPrice: "100" }] },
      { itemId: "i2", tiers: [{ minQty: "10", unitPrice: "200" }] },
    ],
    shipping: "500",
    taxPercent: "5",
  };
  const p = previewQuote(rfq, form);
  assert.equal(p.subtotalPaise, 1880000);
  assert.equal(p.taxPaise, 96500);
  assert.equal(p.landedTotalPaise, 1880000 + 50000 + 96500);
  assert.equal(p.complete, true);
  assert.equal(pickTier([{ minQty: 10, unitPricePaise: 1 }], 9), null);
});

test("previewQuote flags missing and below-minimum lines", () => {
  const p = previewQuote(rfq, { lines: [{ itemId: "i1", moq: "500", tiers: [{ minQty: "1", unitPrice: "10" }] }], shipping: "", taxPercent: "" });
  assert.equal(p.complete, false);
  assert.deepEqual(p.lines[0].issues, ["below_moq"]);
  assert.deepEqual(p.lines[1].issues, ["no_line"]);
  assert.equal(p.lines[1].lineTotalPaise, null);
});

test("quoteFormToPayload validates and converts", () => {
  const good = quoteFormToPayload(rfq, {
    lines: [
      { itemId: "i1", moq: "", tiers: [{ minQty: "1", unitPrice: "200" }, { minQty: "100", unitPrice: "180" }] },
      { itemId: "i2", moq: "10", tiers: [{ minQty: "10", unitPrice: "250" }] },
    ],
    shipping: "1,000",
    taxPercent: "12",
    leadTimeDays: "20",
    validUntil: "2999-01-01",
    notes: " ok ",
  });
  assert.equal(good.errors, undefined);
  assert.deepEqual(good.body.lines[0], { itemId: "i1", tiers: [{ minQty: 1, unitPrice: 200 }, { minQty: 100, unitPrice: 180 }] });
  assert.equal(good.body.lines[1].moq, 10);
  assert.equal(good.body.shipping, 1000);
  assert.equal(good.body.notes, "ok");

  const bad = quoteFormToPayload(rfq, { lines: [{ itemId: "i1", tiers: [{ minQty: "0", unitPrice: "x" }] }], shipping: "-5", taxPercent: "90", leadTimeDays: "", validUntil: "2001-01-01" });
  assert.ok(bad.errors["line-i1"]);
  assert.ok(bad.errors["line-i2"]);
  assert.ok(bad.errors.shipping && bad.errors.taxPercent && bad.errors.leadTimeDays && bad.errors.validUntil);
  const dupTier = quoteFormToPayload({ items: [rfq.items[0]] }, { lines: [{ itemId: "i1", tiers: [{ minQty: "5", unitPrice: "1" }, { minQty: "5", unitPrice: "2" }] }], leadTimeDays: "1", validUntil: "2999-01-01" });
  assert.match(dupTier.errors["line-i1"], /different quantity/);
});

test("itemsToPayload requires units for materials and skips blank rows", () => {
  const r = itemsToPayload([{ description: "Poplin", qty: "200", unit: "meter" }, { description: "", qty: "" }], "material");
  assert.equal(r.ok, true);
  assert.deepEqual(r.items, [{ description: "Poplin", qty: 200, specs: "", unit: "meter" }]);
  const bad = itemsToPayload([{ description: "Poplin", qty: "2.5" }], "material");
  assert.equal(bad.ok, false);
  assert.ok(bad.errors[0].qty && bad.errors[0].unit);
  assert.equal(itemsToPayload([{ description: "Shirt", qty: "5", variantId: "v1", unit: "meter" }], "garment").items[0].unit, undefined, "garments are always pieces");
});

test("orderActions mirror the state machine by actor", () => {
  const to = (status, role) => orderActions(status, role).map((a) => a.to);
  assert.deepEqual(to("draft", "merchant_owner"), ["sent", "cancelled"]);
  assert.deepEqual(to("draft", "merchant_staff"), []);
  assert.deepEqual(to("draft", "supplier"), []);
  assert.deepEqual(to("sent", "supplier"), ["accepted", "cancelled"]);
  assert.deepEqual(to("sent", "merchant_owner"), ["cancelled"]);
  assert.deepEqual(to("accepted", "supplier"), ["in_production", "cancelled"]);
  assert.deepEqual(to("in_production", "supplier"), ["shipped"]);
  assert.deepEqual(to("in_production", "merchant_owner"), []);
  assert.deepEqual(to("shipped", "merchant_staff"), ["delivered"]);
  assert.deepEqual(to("shipped", "supplier"), []);
  assert.deepEqual(to("delivered", "merchant_owner"), []);
  assert.deepEqual(to("cancelled", "supplier"), []);
  assert.equal(orderActions("draft", "merchant_owner").find((a) => a.to === "cancelled").needsNote, false);
  assert.equal(orderActions("sent", "supplier").find((a) => a.to === "cancelled").needsNote, true);
  assert.equal(orderActions("in_production", "supplier")[0].shipment, true);
  assert.equal(canApproveRequests("merchant_staff"), false);
  assert.equal(canApproveRequests("merchant_owner"), true);
});

test("shipmentToPayload keeps carrier and reference as typed", () => {
  assert.ok(shipmentToPayload({ carrier: " " }).errors.carrier);
  assert.deepEqual(shipmentToPayload({ carrier: "BlueDart", reference: " BD1 ", note: "", expectedDeliveryDate: "2026-03-01" }).body, {
    shipment: { carrier: "BlueDart", reference: "BD1", note: "", expectedDeliveryDate: "2026-03-01" },
  });
});

test("small helpers", () => {
  assert.equal(milestoneProgress([{ status: "done" }, { status: "pending" }]).label, "1 of 2 milestones done");
  assert.equal(milestoneProgress([]).label, "No milestones yet");
  assert.deepEqual(splitList("cotton, Cotton ,  poplin,,"), ["cotton", "poplin"]);
  assert.equal(kindOfType("accessories"), "material");
  assert.equal(kindOfType("tailoring_unit"), "garment");
});
