const { E } = require("../commerce/errors");
const { oneOf, isPlainObject } = require("../commerce/validate");
const { getStore } = require("./store");
const { getPlan, PLAN_IDS } = require("./plans");

const periodKeyOf = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;

/** The merchant's subscription, created on the Free plan the first time it is read. */
async function getSubscription(ctx, merchantId) {
  const store = getStore(ctx);
  const id = String(merchantId);
  const found = await store.get("subscriptions", id);
  if (found) return found;
  try {
    return await store.insert("subscriptions", { _id: id, merchantId: id, planId: "free", status: "active", sandbox: true, history: [{ planId: "free", at: ctx.now() }] });
  } catch (err) {
    if (err.code === "duplicate") return store.get("subscriptions", id);
    throw err;
  }
}

async function getPlanFor(ctx, merchantId) {
  const sub = await getSubscription(ctx, merchantId);
  return getPlan(sub.planId);
}

/**
 * Sandbox plan change: no payment is taken. Credits are topped up (never
 * reduced) to the new plan's monthly quota, once per plan per month.
 */
async function changePlan(ctx, merchantId, body, credits) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const planId = oneOf(body.plan, PLAN_IDS, { name: "plan", required: true });
  await credits.account(merchantId); // roll to this month under the OLD plan first, so the new quota is not granted twice
  const sub = await getSubscription(ctx, merchantId);
  if (sub.planId === planId) return { subscription: sub, plan: getPlan(planId), changed: false };
  const updated = await getStore(ctx).update("subscriptions", { _id: sub._id, planId: sub.planId }, { set: { planId }, push: { history: { planId, at: ctx.now() } } });
  if (!updated) return changePlan(ctx, merchantId, body, credits); // lost a race with another change: retry on fresh state
  await credits.grantPlanChange(merchantId, getPlan(sub.planId), getPlan(planId));
  return { subscription: updated, plan: getPlan(planId), changed: true };
}

module.exports = { periodKeyOf, getSubscription, getPlanFor, changePlan };
