const { getStore } = require("./store");
const { getSubscription } = require("./subscriptionService");
const { getPlan } = require("./plans");
const { getMerchantConfig } = require("./configService");

/** Merchant usage dashboard: only recorded facts (orders, credit ledger, catalog counts). */
async function usageSummary(ctx, merchantId, credits) {
  const id = String(merchantId);
  const sub = await getSubscription(ctx, id);
  const plan = getPlan(sub.planId);
  const config = await getMerchantConfig(ctx, id);
  const { items: orders } = await getStore(ctx).find("orders", { merchantId: id }, { limit: 5000 });
  const byStatus = {};
  let paidRevenue = 0;
  let refunded = 0;
  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    if (o.paidAt) paidRevenue += o.pricing.totalPaise;
    refunded += o.refundedPaise || 0;
  }
  const { total: publishedProducts } = await ctx.repo.findProducts({ merchantId: id, status: "published" }, { limit: 1 });
  return {
    sandbox: true,
    plan: { id: plan.id, name: plan.name, monthlyAiCredits: plan.monthlyAiCredits, features: plan.features },
    subscription: { planId: sub.planId, status: sub.status, history: sub.history || [] },
    credits: await credits.summary(id),
    storefront: config ? { slug: config.slug, published: Boolean(config.published), sections: (config.sections || []).length, categories: (config.categories || []).length } : null,
    limits: config
      ? { sections: { used: (config.sections || []).length, max: plan.features.maxSections }, categories: { used: (config.categories || []).length, max: plan.features.maxCategories } }
      : null,
    catalog: { publishedProducts },
    orders: { total: orders.length, byStatus, paidRevenuePaise: paidRevenue, refundedPaise: refunded, netRevenuePaise: paidRevenue - refunded },
  };
}

module.exports = { usageSummary };
