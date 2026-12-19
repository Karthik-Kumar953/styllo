/**
 * Subscription plans. Feature flags and AI credit quotas are the only things a
 * plan changes. Billing is sandbox only: switching plans never charges anyone.
 */
const PLANS = {
  free: {
    id: "free",
    name: "Free",
    priceRupeesPerMonth: 0,
    monthlyAiCredits: 20,
    features: { customDomain: false, maxSections: 4, maxCategories: 6, seoPerPage: false, removeBranding: false, apiAccess: false },
  },
  pro: {
    id: "pro",
    name: "Pro",
    priceRupeesPerMonth: 999,
    monthlyAiCredits: 500,
    features: { customDomain: true, maxSections: 12, maxCategories: 30, seoPerPage: true, removeBranding: true, apiAccess: false },
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    priceRupeesPerMonth: 4999,
    monthlyAiCredits: 5000,
    features: { customDomain: true, maxSections: 12, maxCategories: 100, seoPerPage: true, removeBranding: true, apiAccess: true },
  },
};

const PLAN_IDS = Object.keys(PLANS);
const getPlan = (id) => PLANS[id] || PLANS.free;
const publicPlans = () => PLAN_IDS.map((id) => ({ ...PLANS[id], features: { ...PLANS[id].features }, sandbox: true }));

module.exports = { PLANS, PLAN_IDS, getPlan, publicPlans };
