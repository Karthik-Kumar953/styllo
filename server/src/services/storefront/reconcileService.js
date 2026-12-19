const { getStore } = require("./store");

/**
 * Reconcile (DRY RUN ONLY): compares what the stock counters say with what the records say, and reports every
 * discrepancy. It never writes: it only calls read methods (list, get, find) and returns a report.
 *
 * Checks (finding codes):
 *   inventory        negative_inventory, reserved_exceeds_onhand
 *   holds            reserved_counter_mismatch: inventory.reserved vs the sum of active reservations + storefront
 *                    holds (pending_payment orders holding stock, orders being reserved, paid orders whose stock
 *                    conversion is still pending). Higher counter = leaked hold; lower = oversold.
 *                    expired_reservation_still_held, expired_order_hold_still_held, stale_reserving_order,
 *                    reservation_hold_release_failed
 *   ledger           ledger_onhand_mismatch (inventory.onHand vs the sum of applied movements; warn because seeds and
 *                    direct counter writes bypass the ledger), unapplied_movement (claim row whose stock change never completed)
 *   double deduction double_deduction (stock_out for one order/reservation exceeds what it sold), missing_sold_movement,
 *                    partial_sold_movement, stock_sync_pending (known, the sweeper will retry), restock_pending,
 *                    missing_collected_movement
 *   credits          credit_negative_balance, credit_balance_mismatch (account balance vs ledger sum),
 *                    credit_hold_stale (hold never settled/refunded), credit_refund_missing
 */
const PAGE = 500;
const MAX_ROWS = 50_000;
const ACTIVE_RESERVATION = ["held", "confirmed", "ready"];
const SOLD_ORDER_STATES = ["paid", "packed", "shipped", "delivered", "refunded"];
const STALE_MS = 15 * 60 * 1000;

const k2 = (variantId, storeId) => `${variantId}|${storeId}`;
const ts = (v) => (v ? new Date(v).getTime() : 0);

async function pageAll(fetchPage) {
  const items = [];
  let total = Infinity;
  while (items.length < Math.min(total, MAX_ROWS)) {
    const res = await fetchPage(items.length, Math.min(PAGE, MAX_ROWS - items.length));
    total = res.total;
    if (!res.items.length) break;
    items.push(...res.items);
  }
  return { items, truncated: total > items.length };
}

/** Read everything for one merchant (read-only). */
async function loadMerchantData(ctx, merchantId) {
  const id = String(merchantId);
  const sf = getStore(ctx);
  const inventory = await ctx.repo.listInventory({ merchantId: id });
  const mv = await pageAll((skip, limit) => ctx.repo.listMovements({ merchantId: id, skip, limit }));
  const rs = await pageAll((skip, limit) => ctx.repo.listReservations({ merchantId: id, skip, limit }));
  const orders = await pageAll((skip, limit) => sf.find("orders", { merchantId: id }, { skip, limit }));
  const creditAccount = await sf.get("creditAccounts", id);
  const creditLedger = await pageAll((skip, limit) => sf.find("creditLedger", { merchantId: id }, { skip, limit }));
  return {
    merchantId: id,
    inventory,
    movements: mv.items,
    reservations: rs.items,
    orders: orders.items,
    creditAccount,
    creditLedger: creditLedger.items,
    truncated: mv.truncated || rs.truncated || orders.truncated || creditLedger.truncated,
  };
}

/** Pure analysis of loaded data. Never touches a store. */
function analyze(data, { now = new Date(), staleMs = STALE_MS } = {}) {
  const findings = [];
  const add = (code, severity, message, details = {}) => findings.push({ code, severity, merchantId: data.merchantId, message, details });
  const nowMs = now.getTime();

  // ---- expected reserved units per (variant, store)
  const expected = new Map();
  const bump = (variantId, storeId, qty, source) => {
    const k = k2(variantId, storeId);
    const e = expected.get(k) || { total: 0, reservations: 0, orders: 0 };
    e.total += qty;
    e[source] += qty;
    expected.set(k, e);
  };
  for (const r of data.reservations) {
    if (ACTIVE_RESERVATION.includes(r.status)) {
      bump(r.variantId, r.storeId, r.qty, "reservations");
      if (ts(r.expiresAt) <= nowMs) add("expired_reservation_still_held", "warn", "Reservation is past its expiry but still holds stock (the sweeper has not released it).", { reservationId: String(r._id), expiresAt: r.expiresAt, qty: r.qty });
    }
    if (r.holdReleaseFailed) add("reservation_hold_release_failed", "error", "A reservation ended but its stock hold could not be released.", { reservationId: String(r._id), status: r.status, qty: r.qty });
  }
  for (const o of data.orders) {
    const state = o.reservation && o.reservation.state;
    if (o.status === "pending_payment" && state === "held") {
      for (const l of o.lines || []) bump(l.variantId, l.storeId, l.qty, "orders");
      if (o.reservation.holdExpiresAt && ts(o.reservation.holdExpiresAt) <= nowMs) add("expired_order_hold_still_held", "warn", "Unpaid order is past its payment window but still holds stock.", { orderId: String(o._id), orderNo: o.orderNo, holdExpiresAt: o.reservation.holdExpiresAt });
    } else if (o.status === "pending_payment" && state === "reserving") {
      for (const l of o.heldLines || []) bump(l.variantId, l.storeId, l.qty, "orders");
      if (nowMs - ts(o.createdAt) > staleMs) add("stale_reserving_order", "warn", "Checkout started but never finished reserving stock.", { orderId: String(o._id), orderNo: o.orderNo, createdAt: o.createdAt });
    } else if (o.stockSyncPending && SOLD_ORDER_STATES.includes(o.status)) {
      for (const l of o.lines || []) bump(l.variantId, l.storeId, l.qty, "orders"); // paid, units still reserved until converted
    }
  }

  // ---- ledger sums per (variant, store) and per reference
  const ledgerOnHand = new Map();
  const soldByRef = new Map(); // `${refType}|${refId}` -> units deducted by stock_out movements
  for (const m of data.movements) {
    if (m.applied === false) {
      if (nowMs - ts(m.createdAt) > staleMs) add("unapplied_movement", "error", "A ledger claim exists but the stock change was never applied.", { movementId: String(m._id), idempotencyKey: m.idempotencyKey, delta: m.delta });
      continue;
    }
    const k = k2(m.variantId, m.storeId);
    ledgerOnHand.set(k, (ledgerOnHand.get(k) || 0) + m.delta);
    if (m.refType && m.refId && m.reason === "stock_out") soldByRef.set(`${m.refType}|${m.refId}`, (soldByRef.get(`${m.refType}|${m.refId}`) || 0) + -m.delta);
  }

  // ---- inventory rows
  for (const row of data.inventory) {
    const k = k2(row.variantId, row.storeId);
    const loc = { variantId: String(row.variantId), storeId: String(row.storeId), onHand: row.onHand, reserved: row.reserved };
    if (row.onHand < 0 || row.reserved < 0) add("negative_inventory", "error", "Inventory counter is negative.", loc);
    if (row.reserved > row.onHand) add("reserved_exceeds_onhand", "error", "More units are reserved than are on hand.", loc);
    const exp = expected.get(k) || { total: 0, reservations: 0, orders: 0 };
    if (row.reserved !== exp.total) {
      add("reserved_counter_mismatch", "error", row.reserved > exp.total ? "Reserved counter is higher than the holds that exist (leaked hold)." : "Reserved counter is lower than the holds that exist (oversold).", { ...loc, expectedReserved: exp.total, fromReservations: exp.reservations, fromOrders: exp.orders, drift: row.reserved - exp.total });
    }
    const led = ledgerOnHand.get(k) || 0;
    if (led !== row.onHand) add("ledger_onhand_mismatch", "warn", "onHand differs from the sum of applied stock movements.", { ...loc, ledgerSum: led, drift: row.onHand - led });
  }
  for (const [k, exp] of expected) {
    if (!data.inventory.some((r) => k2(r.variantId, r.storeId) === k) && exp.total > 0) {
      const [variantId, storeId] = k.split("|");
      add("reserved_counter_mismatch", "error", "Holds exist for stock that has no inventory row.", { variantId, storeId, expectedReserved: exp.total, onHand: 0, reserved: 0 });
    }
  }

  // ---- double deductions / missing deductions
  for (const o of data.orders) {
    if (!SOLD_ORDER_STATES.includes(o.status) || !o.paidAt) continue;
    const want = (o.lines || []).reduce((s, l) => s + l.qty, 0);
    const got = soldByRef.get(`order|${o._id}`) || 0;
    const ref = { orderId: String(o._id), orderNo: o.orderNo, expectedUnits: want, deductedUnits: got };
    if (got > want) add("double_deduction", "error", "More units were deducted for this order than it contains.", ref);
    else if (got === 0 && o.stockSyncPending) add("stock_sync_pending", "warn", "Paid order whose stock conversion failed and is waiting for a retry.", { ...ref, error: o.stockSyncError });
    else if (got === 0) add("missing_sold_movement", "error", "Paid order has no stock deduction.", ref);
    else if (got < want) add(o.stockSyncPending ? "stock_sync_pending" : "partial_sold_movement", o.stockSyncPending ? "warn" : "error", "Only part of this paid order was deducted from stock.", ref);
    if (o.restockPending) add("restock_pending", "warn", "Fully refunded order whose units have not all been put back (waiting for a retry).", { orderId: String(o._id), orderNo: o.orderNo, error: o.restockError });
  }
  for (const r of data.reservations) {
    if (r.status !== "collected") continue;
    const got = soldByRef.get(`reservation|${r._id}`) || 0;
    const ref = { reservationId: String(r._id), expectedUnits: r.qty, deductedUnits: got };
    if (got > r.qty) add("double_deduction", "error", "More units were deducted for this collected reservation than it holds.", ref);
    else if (got === 0) add("missing_collected_movement", "error", "Collected reservation has no stock deduction.", ref);
  }

  // ---- credits
  if (data.creditAccount || data.creditLedger.length) {
    const acc = data.creditAccount;
    const sum = data.creditLedger.filter((e) => e.state !== "pending").reduce((s, e) => s + e.delta, 0);
    if (acc) {
      if (acc.balance < 0) add("credit_negative_balance", "error", "AI credit balance is negative.", { balance: acc.balance });
      if (acc.balance !== sum) add("credit_balance_mismatch", "error", "AI credit balance differs from the sum of ledger entries.", { balance: acc.balance, ledgerSum: sum, drift: acc.balance - sum });
    }
    const refunds = new Set(data.creditLedger.filter((e) => e.kind === "refund").map((e) => e.idempotencyKey));
    for (const e of data.creditLedger) {
      if (e.kind !== "spend") continue;
      if (e.hold === "held" && nowMs - ts(e.createdAt) > staleMs) add("credit_hold_stale", "warn", "A credit hold was never settled or refunded (job lost, e.g. process restart).", { idempotencyKey: e.idempotencyKey, amount: -e.delta, feature: e.feature });
      if (e.hold === "refunded" && !refunds.has(`refund:${e.idempotencyKey}`)) add("credit_refund_missing", "error", "A hold is marked refunded but no compensating ledger entry exists.", { idempotencyKey: e.idempotencyKey, amount: -e.delta });
    }
  }
  return findings;
}

/** Run the dry run for one merchant or several. Read-only. */
async function reconcile(ctx, { merchantIds, now = ctx.now() } = {}) {
  let ids = merchantIds && merchantIds.length ? merchantIds.map(String) : null;
  if (!ids) {
    const rows = await ctx.repo.listInventory({});
    const orders = await getStore(ctx).find("orders", {}, { limit: 5000 });
    ids = [...new Set([...rows.map((r) => String(r.merchantId)), ...orders.items.map((o) => String(o.merchantId))])];
  }
  const findings = [];
  const merchants = [];
  let truncated = false;
  for (const id of ids) {
    const data = await loadMerchantData(ctx, id);
    truncated = truncated || data.truncated;
    const f = analyze(data, { now });
    findings.push(...f);
    merchants.push({ merchantId: id, inventoryRows: data.inventory.length, movements: data.movements.length, reservations: data.reservations.length, orders: data.orders.length, findings: f.length });
  }
  const bySeverity = { error: 0, warn: 0, info: 0 };
  const byCode = {};
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byCode[f.code] = (byCode[f.code] || 0) + 1;
  }
  return { dryRun: true, generatedAt: now.toISOString(), truncated, merchants, summary: { total: findings.length, ...bySeverity, byCode }, findings };
}

/** Human-readable report. */
function formatReport(report) {
  const lines = [`RECONCILE DRY RUN (nothing was written)  ${report.generatedAt}`, `merchants checked: ${report.merchants.length}${report.truncated ? "  (some reads hit their cap)" : ""}`];
  for (const m of report.merchants) lines.push(`  merchant ${m.merchantId}: ${m.inventoryRows} inventory rows, ${m.movements} movements, ${m.reservations} reservations, ${m.orders} orders -> ${m.findings} finding(s)`);
  lines.push(`findings: ${report.summary.total}  (errors ${report.summary.error}, warnings ${report.summary.warn})`);
  for (const f of report.findings) lines.push(`  [${f.severity.toUpperCase()}] ${f.code}  merchant=${f.merchantId}  ${f.message}  ${JSON.stringify(f.details)}`);
  if (!report.findings.length) lines.push("  no discrepancies found");
  return lines.join("\n");
}

/**
 * Safety gate for the CLI. Memory data may always be examined. Anything backed by a database must come from an
 * explicit --uri that points at localhost AND names a database containing "test"; the environment's MONGODB_URI is never used.
 */
function checkTarget({ memory, uri }) {
  if (memory) return { ok: true, kind: "memory" };
  if (!uri) return { ok: false, reason: "Refusing to read a database without --uri=<mongodb://localhost/...test...>. Use --memory/--demo/--fixture to examine in-memory data." };
  const m = /^mongodb:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^/:?,]+)(?::\d+)?\/([^?]*)/i.exec(uri);
  if (!m) return { ok: false, reason: "--uri must be a plain mongodb://host/dbname URI (no SRV, no replica-set host lists)." };
  const host = m[1].toLowerCase();
  const db = decodeURIComponent(m[2] || "");
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) return { ok: false, reason: `Refusing host "${host}": only localhost is allowed.` };
  if (!/test/i.test(db)) return { ok: false, reason: `Refusing database "${db || "(default)"}": its name must contain "test".` };
  return { ok: true, kind: "mongo", host, db };
}

module.exports = { analyze, reconcile, loadMerchantData, formatReport, checkTarget };
