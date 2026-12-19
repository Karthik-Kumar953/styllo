const { splitInclusive } = require("./pricing");

const SANDBOX_LABEL = "Sandbox — no real payments";
const esc = (v) =>
  String(v === undefined || v === null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const norm = (s) => String(s || "").trim().toLowerCase();

const rupees = (paise) =>
  `₹${(Math.round(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Split a tax amount into CGST+SGST (same state) or IGST (different state). */
function splitGst(gstPaise, intraState) {
  if (!intraState) return { cgstPaise: 0, sgstPaise: 0, igstPaise: gstPaise };
  const cgst = Math.floor(gstPaise / 2);
  return { cgstPaise: cgst, sgstPaise: gstPaise - cgst, igstPaise: 0 };
}

/** Frozen copy of everything an invoice shows, so later edits to the catalog or settings never rewrite it. */
function buildInvoice(order, config, { number, issuedAt }) {
  const sellerState = (config.tax && config.tax.state) || (config.business && config.business.state) || "";
  const intraState = Boolean(norm(sellerState) && norm(sellerState) === norm(order.shipping && order.shipping.state));
  const rate = order.pricing.ratePercent;
  const lines = order.lines.map((l) => ({
    description: [l.name, l.size, l.color].filter(Boolean).join(" · "),
    sku: l.sku,
    qty: l.qty,
    unitPricePaise: l.unitPricePaise,
    taxableValuePaise: l.taxableValuePaise,
    ratePercent: l.ratePercent,
    ...splitGst(l.gstPaise, intraState),
    totalPaise: l.linePaise,
  }));
  if (order.pricing.shippingPaise > 0) {
    const s = splitInclusive(order.pricing.shippingPaise, rate);
    lines.push({ description: "Shipping", sku: "", qty: 1, unitPricePaise: order.pricing.shippingPaise, taxableValuePaise: s.taxableValuePaise, ratePercent: rate, ...splitGst(s.gstPaise, intraState), totalPaise: order.pricing.shippingPaise });
  }
  const sum = (k) => lines.reduce((t, l) => t + l[k], 0);
  const b = config.business || {};
  return {
    number,
    issuedAt,
    orderNo: order.orderNo,
    seller: { name: config.name, legalName: b.legalName || config.name, gstin: (config.tax && config.tax.gstin) || "", line1: b.line1 || "", city: b.city || "", state: sellerState, pincode: b.pincode || "", phone: b.phone || "", email: b.email || "" },
    buyer: { name: order.customer.name, email: order.customer.email, phone: order.customer.phone || "", shipping: order.shipping },
    placeOfSupply: (order.shipping && order.shipping.state) || "",
    intraState,
    lines,
    totals: { taxableValuePaise: sum("taxableValuePaise"), cgstPaise: sum("cgstPaise"), sgstPaise: sum("sgstPaise"), igstPaise: sum("igstPaise"), totalPaise: order.pricing.totalPaise },
    logo: config.logo || "",
    sandbox: true,
  };
}

function renderInvoiceHtml(order) {
  const inv = order.invoice;
  const cur = (p) => esc(rupees(p));
  const taxCols = inv.intraState ? "<th>CGST</th><th>SGST</th>" : "<th>IGST</th>";
  const rows = inv.lines
    .map(
      (l) => `<tr><td>${esc(l.description)}${l.sku ? `<br><small>${esc(l.sku)}</small>` : ""}</td><td class="n">${esc(l.qty)}</td><td class="n">${cur(l.taxableValuePaise)}</td><td class="n">${esc(l.ratePercent)}%</td>${
        inv.intraState ? `<td class="n">${cur(l.cgstPaise)}</td><td class="n">${cur(l.sgstPaise)}</td>` : `<td class="n">${cur(l.igstPaise)}</td>`
      }<td class="n">${cur(l.totalPaise)}</td></tr>`,
    )
    .join("");
  const taxTotals = inv.intraState
    ? `<tr><td>CGST</td><td class="n">${cur(inv.totals.cgstPaise)}</td></tr><tr><td>SGST</td><td class="n">${cur(inv.totals.sgstPaise)}</td></tr>`
    : `<tr><td>IGST</td><td class="n">${cur(inv.totals.igstPaise)}</td></tr>`;
  const s = inv.seller;
  const ship = inv.buyer.shipping || {};
  const refunded = order.refundedPaise || 0;
  const logo = inv.logo && /^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+|https:\/\/[^\s"'<>]+)$/.test(inv.logo) ? `<img src="${esc(inv.logo)}" alt="" class="logo">` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Invoice ${esc(inv.number)}</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;color:#111;margin:0;padding:24px;background:#fff}
.sheet{max-width:820px;margin:0 auto}
.banner{background:#fef3c7;border:1px solid #b45309;color:#78350f;padding:8px 12px;border-radius:6px;font-weight:600;margin-bottom:16px}
header{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-bottom:16px}
.logo{max-height:56px;max-width:180px;display:block;margin-bottom:6px}
h1{font-size:20px;margin:0 0 4px}
.cols{display:flex;gap:24px;flex-wrap:wrap;margin-bottom:16px}.cols>div{flex:1 1 240px}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
.n{text-align:right;white-space:nowrap}.totals{width:320px;margin:12px 0 0 auto}.totals td{border:0;padding:3px 8px}.grand td{border-top:2px solid #111;font-weight:700}
small{color:#555}.foot{margin-top:24px;font-size:12px;color:#555}
@media print{body{padding:0}.banner{border-color:#000}}
</style></head><body><div class="sheet">
<div class="banner" role="note">${esc(SANDBOX_LABEL)}. This is a test invoice and not a valid tax invoice.</div>
<header><div>${logo}<h1>${esc(s.legalName)}</h1>${s.gstin ? `<div>GSTIN: ${esc(s.gstin)}</div>` : ""}<div>${esc([s.line1, s.city, s.state, s.pincode].filter(Boolean).join(", "))}</div>${s.phone || s.email ? `<div>${esc([s.phone, s.email].filter(Boolean).join(" · "))}</div>` : ""}</div>
<div style="text-align:right"><h1>Tax invoice</h1><div><strong>${esc(inv.number)}</strong></div><div>Date: ${esc(new Date(inv.issuedAt).toISOString().slice(0, 10))}</div><div>Order: ${esc(inv.orderNo)}</div></div></header>
<div class="cols"><div><strong>Bill to</strong><br>${esc(inv.buyer.name)}<br>${esc(inv.buyer.email)}${inv.buyer.phone ? `<br>${esc(inv.buyer.phone)}` : ""}</div>
<div><strong>Ship to / place of supply</strong><br>${esc(ship.name || inv.buyer.name)}<br>${esc([ship.line1, ship.line2, ship.city, ship.state, ship.pincode].filter(Boolean).join(", "))}</div></div>
<table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Taxable value</th><th class="n">GST</th>${taxCols}<th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<table class="totals"><tbody><tr><td>Taxable value</td><td class="n">${cur(inv.totals.taxableValuePaise)}</td></tr>${taxTotals}<tr class="grand"><td>Total (incl. GST)</td><td class="n">${cur(inv.totals.totalPaise)}</td></tr>${refunded ? `<tr><td>Refunded (sandbox)</td><td class="n">- ${cur(refunded)}</td></tr>` : ""}</tbody></table>
<p class="foot">Prices include GST. Payment: ${esc(order.payment && order.payment.provider)} test payment${order.payment && order.payment.last4 ? ` (card ending ${esc(order.payment.last4)})` : ""}. ${esc(SANDBOX_LABEL)}.</p>
</div></body></html>`;
}

module.exports = { SANDBOX_LABEL, buildInvoice, renderInvoiceHtml, splitGst, rupees, esc };
