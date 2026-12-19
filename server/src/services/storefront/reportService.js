const { getStore } = require("./store");

/**
 * Online (storefront) order reporting for merchant analytics.
 *
 * Read-only and derived from the order documents themselves (status timeline, paidAt, refunds[]), so there is no
 * separate event stream that could be double counted or drift: an order document holds each lifecycle fact once.
 * Tenant isolation: every query is filtered by merchantId.
 *
 * Transition semantics (each (orderId, transition) pair is counted at most once, keyed in a Set):
 *   created          an order document exists (checkout started), by createdAt
 *   paid             the order reached "paid" (paidAt). Gross revenue = pricing.totalPaise, units = sum of line qty
 *   declined         payment was declined (cancelReason "payment_declined"); no revenue, stock was released
 *   cancelled        cancelled before payment (customer_cancelled, merchant_cancelled, payment_timeout,
 *                    checkout_interrupted); no revenue
 *   refund           one per refund record (refunds[].id), by its own timestamp. Money only: amountPaise
 *   refunded_full    the order reached "refunded" (its refunds cover the whole total). Counted once
 *   refund_partial   an order that has refunds but is not fully refunded (money only, status unchanged)
 * Net revenue = gross revenue of orders paid in the period - refund money issued in the period.
 * Stock effects (sold units, restock) live in the inventory ledger, not here; partial refunds never restock.
 */
const MAX_ROWS = 20_000;
const PAGE = 500;

const PAID_STATES = ["paid", "packed", "shipped", "delivered", "refunded"];
const when = (v) => (v ? new Date(v) : null);

async function loadOrders(ctx, merchantId) {
  const store = getStore(ctx);
  const items = [];
  let total = Infinity;
  while (items.length < Math.min(total, MAX_ROWS)) {
    const res = await store.find("orders", { merchantId: String(merchantId) }, { skip: items.length, limit: Math.min(PAGE, MAX_ROWS - items.length) });
    total = res.total;
    if (!res.items.length) break;
    items.push(...res.items);
  }
  return { items, truncated: total > items.length };
}

/** Pure: order documents -> report. Exported for tests and reconcile. */
function summarizeOrders(orders, { since, until = new Date(8.64e15) } = {}) {
  const seen = new Set(); // `${orderId}:${transition}[:${refundId}]`
  const inPeriod = (d) => d && d >= since && d <= until;
  const count = (orderId, transition, extra = "") => {
    const k = `${orderId}:${transition}${extra ? `:${extra}` : ""}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const out = {
    orders: { created: 0, paid: 0, declined: 0, cancelled: 0, refundedFull: 0, partiallyRefunded: 0, unpaidOpen: 0 },
    cancelledByReason: {},
    revenue: { grossPaise: 0, refundedPaise: 0, netPaise: 0 },
    refunds: { count: 0, partialCount: 0 },
    units: { sold: 0 },
  };
  for (const o of orders) {
    const id = String(o._id);
    if (inPeriod(when(o.createdAt)) && count(id, "created")) out.orders.created += 1;
    if (o.status === "pending_payment") out.orders.unpaidOpen += 1;

    const paidAt = when(o.paidAt);
    if (paidAt && PAID_STATES.includes(o.status) && inPeriod(paidAt) && count(id, "paid")) {
      out.orders.paid += 1;
      out.revenue.grossPaise += Number(o.pricing && o.pricing.totalPaise) || 0;
      out.units.sold += (o.lines || []).reduce((s, l) => s + (Number(l.qty) || 0), 0);
    }
    if (o.status === "cancelled") {
      const cancelledAt = when((o.timeline || []).filter((t) => t.status === "cancelled").map((t) => t.at).pop()) || when(o.updatedAt);
      if (inPeriod(cancelledAt)) {
        if (o.cancelReason === "payment_declined") {
          if (count(id, "declined")) out.orders.declined += 1;
        } else if (count(id, "cancelled")) {
          out.orders.cancelled += 1;
          const r = o.cancelReason || "unknown";
          out.cancelledByReason[r] = (out.cancelledByReason[r] || 0) + 1;
        }
      }
    }
    for (const r of o.refunds || []) {
      if (inPeriod(when(r.at)) && count(id, "refund", String(r.id))) {
        out.refunds.count += 1;
        out.revenue.refundedPaise += Number(r.amountPaise) || 0;
      }
    }
    const totalPaise = Number(o.pricing && o.pricing.totalPaise) || 0;
    if ((o.refundedPaise || 0) > 0) {
      const lastRefundAt = when((o.refunds || []).map((r) => r.at).pop());
      if (inPeriod(lastRefundAt)) {
        if (o.status === "refunded" || o.refundedPaise >= totalPaise) {
          if (count(id, "refunded_full")) out.orders.refundedFull += 1;
        } else if (count(id, "refund_partial")) {
          out.orders.partiallyRefunded += 1;
          out.refunds.partialCount += 1;
        }
      }
    }
  }
  out.revenue.netPaise = out.revenue.grossPaise - out.revenue.refundedPaise;
  return out;
}

/** Online order report for one merchant over [since, now]. */
async function onlineOrderReport(ctx, { merchantId, since, until }) {
  if (!merchantId) throw new Error("merchantId is required");
  const { items, truncated } = await loadOrders(ctx, merchantId);
  const mine = items.filter((o) => String(o.merchantId) === String(merchantId)); // belt and braces
  return { ...summarizeOrders(mine, { since, until }), sandbox: true, truncated, orderRows: mine.length };
}

module.exports = { onlineOrderReport, summarizeOrders, loadOrders };
