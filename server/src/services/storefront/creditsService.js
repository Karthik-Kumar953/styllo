const { E } = require("../commerce/errors");
const { str, int, isPlainObject } = require("../commerce/validate");
const { getStore } = require("./store");
const { periodKeyOf, getSubscription } = require("./subscriptionService");
const { getPlan } = require("./plans");

const KEY_RE = /^[A-Za-z0-9:._-]{8,128}$/;
const MAX_SPEND = 1000;
const MAX_TOPUP = 1000;
const TOPUP_DAILY_CAP = 5000;
const MAX_ATTEMPTS = 6;

/**
 * AI usage credits, one account per merchant.
 *
 * Invariant: balance never goes below zero. Spending is a single conditional
 * atomic update ({balance >= amount} then $inc), never read-modify-write, so
 * concurrent spenders cannot overdraw. Each spend first claims a unique
 * idempotency key in the ledger (same pattern as the stock ledger), so a retry
 * with the same key deducts nothing twice.
 *
 * Each month the plan's quota is granted; unused credits carry over up to one
 * extra quota (anything above that expires).
 */
function createCredits(ctx) {
  const store = getStore(ctx);

  async function ledger(merchantId, entry) {
    return store.insert("creditLedger", { merchantId: String(merchantId), createdAt: ctx.now(), ...entry });
  }

  /** Create or roll the account to the current month. */
  async function account(merchantId) {
    const id = String(merchantId);
    const key = periodKeyOf(ctx.now());
    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      const sub = await getSubscription(ctx, id);
      const plan = getPlan(sub.planId);
      let acc = await store.get("creditAccounts", id);
      if (!acc) {
        try {
          acc = await store.insert("creditAccounts", { _id: id, merchantId: id, balance: plan.monthlyAiCredits, periodKey: key });
          await ledger(id, { kind: "grant", delta: plan.monthlyAiCredits, balanceAfter: plan.monthlyAiCredits, feature: "plan_quota", idempotencyKey: `grant:${key}`, note: `${plan.name} monthly quota` }).catch(ignoreDup);
          return acc;
        } catch (err) {
          if (err.code === "duplicate") continue;
          throw err;
        }
      }
      if (acc.periodKey === key) return acc;
      const carry = Math.min(acc.balance, plan.monthlyAiCredits);
      const next = carry + plan.monthlyAiCredits;
      const rolled = await store.update("creditAccounts", { _id: id, periodKey: acc.periodKey, balance: acc.balance }, { set: { balance: next, periodKey: key } });
      if (!rolled) continue; // balance or period moved under us: re-read
      if (acc.balance > carry) await ledger(id, { kind: "expire", delta: carry - acc.balance, balanceAfter: carry, feature: "rollover", idempotencyKey: `expire:${key}`, note: "Unused credits above one quota expired" }).catch(ignoreDup);
      await ledger(id, { kind: "grant", delta: plan.monthlyAiCredits, balanceAfter: next, feature: "plan_quota", idempotencyKey: `grant:${key}`, note: `${plan.name} monthly quota` }).catch(ignoreDup);
      return rolled;
    }
    throw E.conflict("credits_busy", "The credit account is busy. Try again.");
  }

  /**
   * Deduct `amount` credits. Returns { ok: true, balance, duplicate } or
   * { ok: false, code: "insufficient_credits", balance }. Never throws for a
   * lack of credits, so AI features can degrade gracefully.
   */
  const spendLocks = new Map(); // "merchantId|key" -> Promise: same-key spends run one after another inside this process

  /**
   * Same as before, plus: `hold: true` records the spend as a hold ("held") that must later be settled or
   * refunded. A ledger row is "pending" from the moment its key is claimed until the balance was actually
   * deducted ("posted"); a replay never reports success for a pending row (it waits its turn in-process, and
   * across processes gets a 409 credit_spend_in_progress), so a replay between claim and rollback cannot get a
   * free ride.
   */
  async function trySpend(merchantId, opts = {}) {
    const lockKey = `${merchantId}|${opts.idempotencyKey}`;
    const prev = spendLocks.get(lockKey) || Promise.resolve();
    const run = prev.catch(() => {}).then(() => trySpendOnce(merchantId, opts));
    spendLocks.set(lockKey, run);
    try {
      return await run;
    } finally {
      if (spendLocks.get(lockKey) === run) spendLocks.delete(lockKey);
    }
  }

  async function trySpendOnce(merchantId, { amount, feature, refId, idempotencyKey, note, hold = false } = {}) {
    const n = int(amount, { name: "amount", min: 1, max: MAX_SPEND, required: true });
    const f = str(feature, { name: "feature", required: true, max: 60 });
    const idem = str(idempotencyKey, { name: "idempotencyKey", required: true, max: 128, pattern: KEY_RE });
    const id = String(merchantId);
    const acc = await account(id);
    const sameRequest = (m) => m.kind === "spend" && m.delta === -n && m.feature === f;
    const replayOf = async (m) => {
      if (!sameRequest(m)) throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different credit spend.");
      if (m.state === "pending") throw E.conflict("credit_spend_in_progress", "This credit spend is still being processed. Retry shortly.");
      return { ok: true, duplicate: true, balance: (await store.get("creditAccounts", id)).balance, entry: m, hold: m.hold || null };
    };

    const prior = await store.findOne("creditLedger", { merchantId: id, idempotencyKey: idem });
    if (prior) return replayOf(prior);
    let entry;
    try {
      entry = await ledger(id, { kind: "spend", delta: -n, balanceAfter: null, state: "pending", ...(hold ? { hold: "held" } : {}), feature: f, refId: refId ? String(refId).slice(0, 80) : undefined, idempotencyKey: idem, note: note ? String(note).slice(0, 200) : undefined });
    } catch (err) {
      if (err.code === "duplicate") return replayOf(await store.findOne("creditLedger", { merchantId: id, idempotencyKey: idem }));
      throw err;
    }
    const after = await store.update("creditAccounts", { _id: id, balance: { $gte: n } }, { inc: { balance: -n } });
    if (!after) {
      await store.remove("creditLedger", entry._id);
      const cur = (await store.get("creditAccounts", id)) || acc;
      return { ok: false, code: "insufficient_credits", balance: cur.balance, required: n };
    }
    await store.update("creditLedger", { _id: entry._id }, { set: { balanceAfter: after.balance, state: "posted" } });
    return { ok: true, duplicate: false, balance: after.balance, entry: { ...entry, balanceAfter: after.balance, state: "posted" }, hold: hold ? "held" : null };
  }

  /** The spend row for a key (or null). */
  async function getSpend(merchantId, idempotencyKey) {
    const e = await store.findOne("creditLedger", { merchantId: String(merchantId), idempotencyKey });
    return e && e.kind === "spend" ? e : null;
  }

  /** held -> settled (the charge stands). Idempotent; false when the hold is not "held" any more. */
  async function settleHold(merchantId, idempotencyKey, { note } = {}) {
    const won = await store.update("creditLedger", { merchantId: String(merchantId), idempotencyKey, kind: "spend", hold: "held" }, { set: { hold: "settled", settledAt: ctx.now(), ...(note ? { settleNote: String(note).slice(0, 200) } : {}) } });
    return Boolean(won);
  }

  /**
   * held -> refunded: compensating ledger entry that gives the credits back. Exactly once (the status flip is a
   * compare-and-set; the compensating row has a unique key too). Returns { refunded, balance }.
   * If the process dies after the flip but before the credit lands, reconcile reports it (spend refunded, no refund row).
   */
  async function refundHold(merchantId, idempotencyKey, { reason } = {}) {
    const id = String(merchantId);
    const won = await store.update("creditLedger", { merchantId: id, idempotencyKey, kind: "spend", hold: "held" }, { set: { hold: "refunded", refundedAt: ctx.now() } });
    if (!won) {
      const acc = await store.get("creditAccounts", id);
      return { refunded: false, balance: acc ? acc.balance : null };
    }
    const n = -won.delta;
    const row = await ledger(id, { kind: "refund", delta: n, balanceAfter: null, state: "pending", feature: won.feature, refId: won.refId, idempotencyKey: `refund:${idempotencyKey}`, note: reason ? String(reason).slice(0, 200) : "Refund of an unused hold" }).catch(ignoreDup);
    if (!row) return { refunded: true, balance: (await store.get("creditAccounts", id)).balance };
    const after = await store.update("creditAccounts", { _id: id }, { inc: { balance: n } });
    await store.update("creditLedger", { _id: row._id }, { set: { balanceAfter: after.balance, state: "posted" } });
    return { refunded: true, balance: after.balance };
  }

  async function spend(merchantId, opts) {
    const r = await trySpend(merchantId, opts);
    if (!r.ok) throw E.conflict("insufficient_credits", "Not enough AI credits left. Upgrade the plan (sandbox) or add credits.", { balance: r.balance, required: r.required });
    return r;
  }

  /** Sandbox top-up: adds credits without any payment. */
  async function topUp(merchantId, body) {
    if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
    const n = int(body.credits, { name: "credits", min: 1, max: MAX_TOPUP, required: true });
    const idem = str(body.idempotencyKey, { name: "idempotencyKey", required: true, max: 128, pattern: KEY_RE });
    const id = String(merchantId);
    await account(id);
    const prior = await store.findOne("creditLedger", { merchantId: id, idempotencyKey: idem });
    if (prior) {
      if (prior.kind !== "topup" || prior.delta !== n) throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different top-up.");
      return { balance: (await store.get("creditAccounts", id)).balance, duplicate: true, sandbox: true };
    }
    // Sandbox guard: a merchant cannot mint unlimited credits per day (real purchases are not implemented).
    const dayStart = new Date(Date.UTC(ctx.now().getUTCFullYear(), ctx.now().getUTCMonth(), ctx.now().getUTCDate()));
    const { items: today } = await store.find("creditLedger", { merchantId: id, kind: "topup", createdAt: { $gte: dayStart } }, { limit: 5000 });
    const cap = Math.max(1, Number.parseInt(process.env.STOREFRONT_TOPUP_DAILY_CAP, 10) || TOPUP_DAILY_CAP);
    if (today.reduce((s, e) => s + e.delta, 0) + n > cap) throw E.conflict("topup_cap", `Sandbox top-ups are limited to ${cap} credits per day.`, { cap });
    let entry;
    try {
      entry = await ledger(id, { kind: "topup", delta: n, balanceAfter: null, feature: "topup", idempotencyKey: idem, note: "Sandbox top-up (no payment taken)" });
    } catch (err) {
      if (err.code === "duplicate") return { balance: (await store.get("creditAccounts", id)).balance, duplicate: true, sandbox: true };
      throw err;
    }
    const after = await store.update("creditAccounts", { _id: id }, { inc: { balance: n } });
    await store.update("creditLedger", { _id: entry._id }, { set: { balanceAfter: after.balance } });
    return { balance: after.balance, duplicate: false, sandbox: true };
  }

  /** On a plan change, top the balance up by the quota difference (never down), once per plan per month. */
  async function grantPlanChange(merchantId, fromPlan, toPlan) {
    const id = String(merchantId);
    await account(id);
    const diff = toPlan.monthlyAiCredits - fromPlan.monthlyAiCredits;
    if (diff <= 0) return null;
    const key = `plan:${periodKeyOf(ctx.now())}:${toPlan.id}`;
    let entry;
    try {
      entry = await ledger(id, { kind: "grant", delta: diff, balanceAfter: null, feature: "plan_change", idempotencyKey: key, note: `Upgrade to ${toPlan.name}` });
    } catch (err) {
      if (err.code === "duplicate") return null;
      throw err;
    }
    const after = await store.update("creditAccounts", { _id: id }, { inc: { balance: diff } });
    await store.update("creditLedger", { _id: entry._id }, { set: { balanceAfter: after.balance } });
    return after;
  }

  async function summary(merchantId, { recent = 20 } = {}) {
    const id = String(merchantId);
    const acc = await account(id);
    const sub = await getSubscription(ctx, id);
    const plan = getPlan(sub.planId);
    const monthStart = new Date(Date.UTC(ctx.now().getUTCFullYear(), ctx.now().getUTCMonth(), 1));
    const { items } = await store.find("creditLedger", { merchantId: id, createdAt: { $gte: monthStart } }, { limit: 5000 });
    const byFeature = {};
    let spent = 0;
    for (const e of items) {
      if (e.kind !== "spend" && e.kind !== "refund") continue; // a refund is a negative spend
      spent += -e.delta;
      byFeature[e.feature] = (byFeature[e.feature] || 0) + -e.delta;
    }
    const { items: latest } = await store.find("creditLedger", { merchantId: id }, { limit: recent });
    return { balance: acc.balance, periodKey: acc.periodKey, monthlyQuota: plan.monthlyAiCredits, spentThisPeriod: spent, byFeature, recent: latest, sandbox: true };
  }

  return { account, trySpend, spend, getSpend, settleHold, refundHold, topUp, grantPlanChange, summary };
}

function ignoreDup(err) {
  if (err && err.code === "duplicate") return null;
  throw err;
}

module.exports = { createCredits };
