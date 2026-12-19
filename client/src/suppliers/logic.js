/**
 * Pure helpers for the supplier network UI (no React, no network) so they can
 * be unit tested with node:test. The PO state machine here mirrors
 * server/src/services/suppliers/constants.js; the server is the authority and
 * these tables only decide which buttons to show.
 */

export const BASE = "/suppliers";
export const API = "/api/suppliers";

export const SUPPLIER_TYPES = [
  { value: "garment_manufacturer", label: "Garment manufacturer", kind: "garment" },
  { value: "tailoring_unit", label: "Tailoring unit", kind: "garment" },
  { value: "fabric_supplier", label: "Fabric supplier", kind: "material" },
  { value: "raw_material", label: "Raw material supplier", kind: "material" },
  { value: "accessories", label: "Accessories and trims", kind: "material" },
];
export const MATERIAL_KINDS = ["fabric", "yarn", "trim", "button", "zip", "label", "packaging", "other"];
export const MATERIAL_UNITS = ["meter", "yard", "kg", "piece", "roll"];

export const kindOfType = (type) => SUPPLIER_TYPES.find((t) => t.value === type)?.kind ?? null;
export const typeLabel = (type) => SUPPLIER_TYPES.find((t) => t.value === type)?.label ?? type ?? "Supplier";
export const kindLabel = (kind) => (kind === "garment" ? "Finished garments" : kind === "material" ? "Raw materials and fabrics" : "—");

export const PO_STATUS_LABEL = {
  draft: "Draft",
  sent: "Sent to supplier",
  accepted: "Accepted",
  in_production: "In production",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
export const PO_STATUS_TONE = { draft: "neutral", sent: "info", accepted: "info", in_production: "warning", shipped: "info", delivered: "success", cancelled: "danger" };

export const REQUEST_STATUS_LABEL = { pending_approval: "Waiting for owner", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled", converted: "Ordered" };
export const REQUEST_STATUS_TONE = { pending_approval: "warning", approved: "success", rejected: "danger", cancelled: "neutral", converted: "info" };

export const QUOTE_ISSUE_LABEL = {
  incomplete: "Does not price every item",
  below_moq: "Requested quantity is below the minimum order",
  expired: "Validity has passed",
  withdrawn: "Withdrawn",
};

/* ---------- money ---------- */

/** Integer paise -> "₹1,234.50" (null/undefined -> em dash). */
export function rupees(paise) {
  if (typeof paise !== "number" || !Number.isFinite(paise)) return "—";
  const value = paise / 100;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value);
}

/** Text entered by a person -> a rupee number, or null when it is not a plain amount. */
export function parseRupees(text) {
  if (typeof text === "number") return Number.isFinite(text) ? text : null;
  const s = String(text ?? "").trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Number(s);
}

/* ---------- quotation preview (same formula as the server) ---------- */

export function pickTier(tiers, qty) {
  let best = null;
  for (const t of tiers || []) if (t.minQty <= qty && (!best || t.minQty > best.minQty)) best = t;
  return best;
}

/**
 * Preview a draft quotation for the supplier before submitting.
 * form: { lines: [{ itemId, moq, tiers:[{minQty, unitPrice}] }], shipping, taxPercent } in rupees.
 * Returns per-line results and a landed total in paise; unpriced lines are flagged.
 */
export function previewQuote(rfq, form) {
  const byItem = new Map((form.lines || []).map((l) => [l.itemId, l]));
  let subtotal = 0;
  const lines = rfq.items.map((item) => {
    const l = byItem.get(item._id);
    const tiers = (l?.tiers || [])
      .map((t) => ({ minQty: Number(t.minQty), unitPricePaise: Math.round((parseRupees(t.unitPrice) ?? NaN) * 100) }))
      .filter((t) => Number.isInteger(t.minQty) && t.minQty >= 1 && Number.isFinite(t.unitPricePaise));
    const tier = pickTier(tiers, item.qty);
    const moq = l?.moq ? Number(l.moq) : tiers.length ? Math.min(...tiers.map((t) => t.minQty)) : null;
    const issues = [];
    if (!l || !tiers.length) issues.push("no_line");
    else if (!tier) issues.push("no_tier");
    if (moq !== null && item.qty < moq) issues.push("below_moq");
    const lineTotalPaise = tier ? tier.unitPricePaise * item.qty : null;
    if (lineTotalPaise !== null) subtotal += lineTotalPaise;
    return { itemId: item._id, description: item.description, qty: item.qty, unitPricePaise: tier ? tier.unitPricePaise : null, lineTotalPaise, issues };
  });
  const shippingPaise = Math.round((parseRupees(form.shipping ?? 0) ?? 0) * 100);
  const taxPercent = Number(form.taxPercent) || 0;
  const taxable = subtotal + shippingPaise;
  const taxPaise = Math.round((taxable * taxPercent) / 100);
  return { lines, subtotalPaise: subtotal, shippingPaise, taxPaise, landedTotalPaise: taxable + taxPaise, complete: lines.every((l) => l.lineTotalPaise !== null) };
}

/** Quotation form -> API body. Returns { body } or { errors: { field: message } }. */
export function quoteFormToPayload(rfq, form, now = new Date()) {
  const errors = {};
  const lines = [];
  for (const item of rfq.items) {
    const l = (form.lines || []).find((x) => x.itemId === item._id);
    const rawTiers = (l?.tiers || []).filter((t) => String(t.minQty).trim() !== "" || String(t.unitPrice).trim() !== "");
    if (!rawTiers.length) {
      errors[`line-${item._id}`] = "Add at least one price tier or remove this line from the quotation.";
      continue;
    }
    const tiers = [];
    for (const t of rawTiers) {
      const minQty = Number(t.minQty);
      const unitPrice = parseRupees(t.unitPrice);
      if (!Number.isInteger(minQty) || minQty < 1) errors[`line-${item._id}`] = "Tier quantities must be whole numbers from 1.";
      else if (unitPrice === null || unitPrice <= 0) errors[`line-${item._id}`] = "Tier prices must be rupee amounts with at most 2 decimals.";
      else tiers.push({ minQty, unitPrice });
    }
    if (new Set(tiers.map((t) => t.minQty)).size !== tiers.length) errors[`line-${item._id}`] = "Each tier must start at a different quantity.";
    const entry = { itemId: item._id, tiers };
    if (String(l.moq ?? "").trim() !== "") {
      const moq = Number(l.moq);
      if (!Number.isInteger(moq) || moq < 1) errors[`line-${item._id}`] = "Minimum order must be a whole number from 1.";
      else entry.moq = moq;
    }
    lines.push(entry);
  }
  const shipping = form.shipping === "" || form.shipping === undefined ? 0 : parseRupees(form.shipping);
  if (shipping === null) errors.shipping = "Shipping must be a rupee amount.";
  const taxPercent = form.taxPercent === "" || form.taxPercent === undefined ? 0 : Number(form.taxPercent);
  if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 40) errors.taxPercent = "Tax must be between 0 and 40 percent.";
  const leadTimeDays = Number(form.leadTimeDays);
  if (form.leadTimeDays === "" || !Number.isInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365) errors.leadTimeDays = "Lead time must be a whole number of days (0 to 365).";
  const validUntil = String(form.validUntil || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) errors.validUntil = "Choose how long this quotation is valid.";
  else if (new Date(`${validUntil}T23:59:59Z`).getTime() < now.getTime()) errors.validUntil = "The validity date is in the past.";
  if (!lines.length && !errors.lines) errors.lines = "Quote at least one item.";
  if (Object.keys(errors).length) return { errors };
  return { body: { lines, shipping, taxPercent, leadTimeDays, validUntil, notes: String(form.notes || "").trim() } };
}

/** RFQ / purchase request item rows -> API items, with field errors. */
export function itemsToPayload(rows, catalogType) {
  const errors = [];
  const items = [];
  rows.forEach((r, i) => {
    if (!String(r.description || "").trim() && !String(r.qty || "").trim()) return;
    const qty = Number(r.qty);
    const e = {};
    if (String(r.description || "").trim().length < 2) e.description = "Describe the item.";
    if (!Number.isInteger(qty) || qty < 1) e.qty = "Whole number from 1.";
    if (catalogType === "material" && !r.unit) e.unit = "Choose a unit.";
    if (Object.keys(e).length) errors[i] = e;
    else {
      const it = { description: r.description.trim(), qty, specs: String(r.specs || "").trim() };
      if (catalogType === "material") it.unit = r.unit;
      if (r.variantId) it.variantId = r.variantId;
      items.push(it);
    }
  });
  return { items, errors, ok: items.length > 0 && errors.length === 0 };
}

/* ---------- order actions ---------- */

const TABLE = {
  draft: { sent: ["owner"], cancelled: ["owner"] },
  sent: { accepted: ["supplier"], cancelled: ["owner", "supplier"] },
  accepted: { in_production: ["supplier"], cancelled: ["owner", "supplier"] },
  in_production: { shipped: ["supplier"] },
  shipped: { delivered: ["owner", "staff"] },
  delivered: {},
  cancelled: {},
};
export const actorOf = (role) => (role === "merchant_owner" ? "owner" : role === "merchant_staff" ? "staff" : role === "supplier" ? "supplier" : null);

const ACTION_COPY = {
  sent: { label: "Send to supplier", confirm: "Send this purchase order to the supplier? They will be able to see and accept it. Nothing is ordered anywhere else.", tone: "primary" },
  accepted: { label: "Accept order", confirm: "Accept this order and start production planning?", tone: "primary" },
  in_production: { label: "Start production", confirm: "Mark this order as in production? It can no longer be cancelled afterwards.", tone: "primary" },
  shipped: { label: "Mark as shipped", confirm: "Record the shipment details you got from the carrier.", tone: "primary", shipment: true },
  delivered: { label: "Confirm delivery", confirm: "Confirm that this order was received.", tone: "primary", delivery: true },
  cancelled: { label: "Cancel order", confirm: "Cancel this order? This cannot be undone.", tone: "danger", needsNote: true },
};

/** Buttons the given actor may show for an order in `status`. */
export function orderActions(status, role) {
  const actor = actorOf(role);
  const row = TABLE[status] || {};
  return Object.entries(row)
    .filter(([, actors]) => actors.includes(actor))
    .map(([to]) => ({ to, ...ACTION_COPY[to], needsNote: Boolean(ACTION_COPY[to].needsNote) && status !== "draft" }));
}

export const canApproveRequests = (role) => role === "merchant_owner";
export const canCreateOrders = (role) => role === "merchant_owner";

/** Validate the manual shipment form. */
export function shipmentToPayload(form) {
  const errors = {};
  const carrier = String(form.carrier || "").trim();
  if (carrier.length < 2) errors.carrier = "Enter the carrier or courier name.";
  if (form.expectedDeliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(form.expectedDeliveryDate)) errors.expectedDeliveryDate = "Use a valid date.";
  if (Object.keys(errors).length) return { errors };
  const shipment = { carrier, reference: String(form.reference || "").trim(), note: String(form.note || "").trim() };
  if (form.expectedDeliveryDate) shipment.expectedDeliveryDate = form.expectedDeliveryDate;
  return { body: { shipment } };
}

export const STOCK_IN_LABEL = {
  posted: "Added to inventory",
  pending: "Stock-in pending: confirm the variant and store",
  not_requested: "Not added to inventory yet",
  not_applicable: "Raw materials are not added to sellable inventory",
  partial: "Partly added to inventory",
};

/** Milestone progress: counts of done / total, never an invented percentage of time. */
export function milestoneProgress(milestones) {
  const total = milestones?.length ?? 0;
  const done = (milestones || []).filter((m) => m.status === "done").length;
  return { done, total, label: total ? `${done} of ${total} milestones done` : "No milestones yet" };
}

export function dateLabel(value) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export const todayPlus = (days, from = new Date()) => new Date(from.getTime() + days * 86400000).toISOString().slice(0, 10);

/** Split "a, b ,c" into trimmed unique entries. */
export function splitList(text) {
  const out = [];
  for (const part of String(text || "").split(",")) {
    const s = part.trim();
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}
