const { getDefaultContext } = require("../commerce/context");
const { createCredits } = require("./creditsService");

const kits = new WeakMap();

/** Per-context bundle of the stateful storefront services. */
function getStorefrontKit(ctx = getDefaultContext()) {
  let kit = kits.get(ctx);
  if (!kit) {
    kit = { ctx, credits: createCredits(ctx) };
    kits.set(ctx, kit);
  }
  return kit;
}

/**
 * Hook for AI features (mirror try-on, stylist) to charge a merchant's credit
 * ledger. Never goes below zero. Resolves { ok: true, balance, duplicate } or
 * { ok: false, code: "insufficient_credits", balance } and does not throw for
 * a lack of credits, so callers can fall back gracefully.
 *
 *   const r = await spendAiCredits(merchantId, { amount: 1, feature: "mirror_generate", refId: jobId, idempotencyKey: `gen:${jobId}` });
 *   if (!r.ok) return fallback();
 */
function spendAiCredits(merchantId, opts, { ctx } = {}) {
  return getStorefrontKit(ctx).credits.trySpend(merchantId, opts);
}

/** Same as spendAiCredits but throws a 409 ApiError (insufficient_credits) when short. */
function requireAiCredits(merchantId, opts, { ctx } = {}) {
  return getStorefrontKit(ctx).credits.spend(merchantId, opts);
}

/**
 * Metering helpers (hold -> settle | refund), used by the Mirror route for live provider calls.
 *   holdAiCredits   charges now, keyed by idempotencyKey (same key = one charge); ok:false/insufficient_credits when short
 *   settleAiCredits the call happened (or its outcome is unknown): the charge stands
 *   refundAiCredits the call definitely did not happen/failed: compensating ledger entry, exactly once
 */
const holdAiCredits = (merchantId, opts, { ctx } = {}) => getStorefrontKit(ctx).credits.trySpend(merchantId, { ...opts, hold: true });
const settleAiCredits = (merchantId, idempotencyKey, opts, { ctx } = {}) => getStorefrontKit(ctx).credits.settleHold(merchantId, idempotencyKey, opts);
const refundAiCredits = (merchantId, idempotencyKey, opts, { ctx } = {}) => getStorefrontKit(ctx).credits.refundHold(merchantId, idempotencyKey, opts);
const getAiCreditSpend = (merchantId, idempotencyKey, { ctx } = {}) => getStorefrontKit(ctx).credits.getSpend(merchantId, idempotencyKey);

const getAiCreditBalance = async (merchantId, { ctx } = {}) => (await getStorefrontKit(ctx).credits.account(merchantId)).balance;

module.exports = { getStorefrontKit, spendAiCredits, requireAiCredits, getAiCreditBalance, holdAiCredits, settleAiCredits, refundAiCredits, getAiCreditSpend };
module.exports.onlineOrderReport = require("./reportService").onlineOrderReport;
