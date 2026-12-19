const { int } = require("./validate");
const { DAY_MS } = require("./util");

/**
 * Merchant analytics from recorded data only: Event rows (view, try_on,
 * shortlist) and Reservation rows. Nothing is estimated or extrapolated.
 */
async function getAnalytics(ctx, merchantId, { days }) {
  const d = int(days === undefined ? 30 : days, { name: "days", min: 1, max: 365 });
  const since = new Date(ctx.now().getTime() - d * DAY_MS);
  const [events, top] = await Promise.all([
    ctx.repo.countEventsByType({ merchantId, since }),
    ctx.repo.countEventsByProduct({ merchantId, since, types: ["view", "try_on", "shortlist"], limit: 10 }),
  ]);
  const statuses = ["held", "confirmed", "ready", "collected", "cancelled", "expired"];
  const [created, collected, ...byStatus] = await Promise.all([
    ctx.repo.countReservations({ merchantId, createdSince: since }),
    ctx.repo.countReservations({ merchantId, statuses: ["collected"], collectedSince: since }),
    ...statuses.map((s) => ctx.repo.countReservations({ merchantId, statuses: [s], createdSince: since })),
  ]);
  const { items: products } = await ctx.repo.findProducts({ merchantId, ids: top.map((t) => t.productId) }, { limit: 50 });
  const names = new Map(products.map((p) => [p._id, p.name]));
  return {
    periodDays: d,
    since,
    views: events.view || 0,
    tryOns: events.try_on || 0,
    shortlists: events.shortlist || 0,
    reservations: created,
    reservationsByStatus: Object.fromEntries(statuses.map((s, i) => [s, byStatus[i]])),
    collected,
    topProducts: top.map((t) => ({
      productId: t.productId,
      name: names.get(t.productId) || "(deleted product)",
      views: t.counts.view || 0,
      tryOns: t.counts.try_on || 0,
      shortlists: t.counts.shortlist || 0,
    })),
    basis: "Counts come only from recorded view, try-on and shortlist events and from reservation records.",
  };
}

module.exports = { getAnalytics };
