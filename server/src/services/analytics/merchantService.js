/**
 * Merchant dashboard, always scoped to one merchantId taken from the verified
 * token. Views, try-ons and shortlists come from recorded events; reservations
 * and collected pickups come from reservation records; stock from inventory
 * rows. Views, try-ons, reservations and collected are never merged.
 */
const { DAY_MS, MIN_EVENTS, conversion, countByDay, dailySeries } = require("./stats");
const src = require("./sources");
const { onlineOrderReport } = require("../storefront/reportService");

const TOP_N = 10;
const LOW_STOCK_CAP = 100;
const HISTORY_LEAD = 29; // extra days needed for the 30-day average

const EVENT_LABELS = { view: "views", try_on: "tryOns", shortlist: "shortlists" };

function rankProducts(events, type) {
  const counts = new Map();
  for (const e of events) {
    if (e.type !== type || !e.productId) continue;
    counts.set(e.productId, (counts.get(e.productId) || 0) + 1);
  }
  return [...counts.entries()].map(([productId, count]) => ({ productId, count })).sort((a, b) => b.count - a.count || a.productId.localeCompare(b.productId));
}

async function buildMerchantDashboard({ ctx, merchantId, days = 30, storeId, now = new Date() }) {
  if (!merchantId) throw new Error("merchantId is required");
  const since = new Date(now.getTime() - days * DAY_MS);
  const historySince = new Date(now.getTime() - (days + HISTORY_LEAD) * DAY_MS);
  const notes = [];

  const [eventsRes, resvRes, stores, inventory, variants, returnsRes, hasDemoProducts] = await Promise.all([
    src.loadEvents(ctx, { merchantId, since: historySince }),
    src.loadReservations(ctx, { merchantId }),
    src.loadStores(ctx, merchantId),
    src.loadInventory(ctx, merchantId),
    src.loadVariants(ctx, merchantId),
    src.loadReturnMovements(ctx, { merchantId, since }),
    src.merchantHasDemoProducts(ctx, merchantId),
  ]);
  if (eventsRes.truncated || resvRes.truncated || returnsRes.truncated) {
    notes.push("Some data reached its read limit, so older rows may be missing from these numbers.");
  }

  // Online (storefront) orders: a separate section, never merged with reservations, collected pickups or try-ons.
  let online;
  try {
    const r = await onlineOrderReport(ctx, { merchantId, since, until: now });
    online = {
      available: r.orderRows > 0,
      sandbox: true,
      basis: "Storefront orders, counted once per order and lifecycle step (paid, declined, cancelled, refunded). Revenue is the order total including tax and shipping, in paise (sandbox payments, not settled money). Refunds are money only; partial refunds never return stock.",
      orders: r.orders,
      cancelledByReason: r.cancelledByReason,
      revenue: r.revenue,
      refunds: r.refunds,
      units: r.units,
      scope: "merchant",
    };
    if (r.truncated) notes.push("Online orders reached the read limit, so older orders may be missing.");
    if (!r.orderRows) online.reason = "No storefront orders have been placed yet.";
  } catch (err) {
    online = { available: false, reason: "Online order data could not be read." };
  }

  const storeIds = new Set(stores.map((s) => s.id));
  const scopedStore = storeId && storeIds.has(String(storeId)) ? String(storeId) : null;
  const inScopeStore = (id) => !scopedStore || id === scopedStore;

  // Events are only attributable to a store when the shopper's event carried one.
  const allEvents = eventsRes.items.filter((e) => e.merchantId === String(merchantId) && (!scopedStore || e.storeId === scopedStore));
  const periodEvents = allEvents.filter((e) => e.createdAt >= since);
  const reservations = resvRes.items.filter((r) => r.merchantId === String(merchantId) && inScopeStore(r.storeId));
  const resvInPeriod = reservations.filter((r) => r.createdAt >= since);
  const collectedInPeriod = reservations.filter((r) => r.status === "collected" && r.collectedAt && r.collectedAt >= since);

  const counts = { views: 0, tryOns: 0, shortlists: 0 };
  for (const e of periodEvents) if (EVENT_LABELS[e.type]) counts[EVENT_LABELS[e.type]] += 1;

  // Product rankings (names fetched only for the products shown)
  const ranks = { view: rankProducts(periodEvents, "view"), try_on: rankProducts(periodEvents, "try_on"), shortlist: rankProducts(periodEvents, "shortlist") };
  const lowStockRows = [];
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  for (const row of inventory) {
    if (!inScopeStore(row.storeId)) continue;
    const available = Math.max(0, row.onHand - row.reserved);
    const v = variantById.get(row.variantId);
    if (v && available <= row.lowStockThreshold) lowStockRows.push({ ...row, available, v });
  }
  lowStockRows.sort((a, b) => a.available - b.available || a.v.sku.localeCompare(b.v.sku));
  const shownLow = lowStockRows.slice(0, LOW_STOCK_CAP);

  const wantedIds = [
    ...ranks.view.slice(0, TOP_N).map((r) => r.productId),
    ...ranks.try_on.slice(0, TOP_N).map((r) => r.productId),
    ...ranks.shortlist.slice(0, TOP_N).map((r) => r.productId),
    ...shownLow.map((r) => r.v.productId),
  ];
  const { names, demo: shownDemo } = await src.loadProductNames(ctx, merchantId, wantedIds);
  const nameOf = (id) => names.get(id) || "(deleted product)";
  const top = (type) => ranks[type].slice(0, TOP_N).map((r) => ({ productId: r.productId, name: nameOf(r.productId), count: r.count }));

  // Funnel counts and ratios
  const reservedCount = resvInPeriod.length;
  const cohortCollected = resvInPeriod.filter((r) => r.status === "collected").length;
  const statusCounts = {};
  for (const r of resvInPeriod) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;

  const conversions = {
    trialToReservation: {
      ...conversion(reservedCount, counts.tryOns),
      label: "Reservations per try-on",
      basis: "Reservations created in the period divided by try-ons recorded in the period. It is a ratio of totals, not a per-shopper funnel: shoppers can reserve without using the mirror.",
    },
    reservationToCollected: {
      ...conversion(cohortCollected, reservedCount),
      label: "Reservations collected",
      basis: "Of the reservations created in the period, how many are now marked collected after a verified in-store pickup. Open reservations may still be collected later.",
    },
    minEvents: MIN_EVENTS,
  };

  // Returns only when return movements exist
  let returns;
  if (!returnsRes.items.length) {
    returns = { available: false, reason: "No return stock movements have been recorded in this period." };
  } else {
    const returnedUnits = returnsRes.items.filter((m) => inScopeStore(m.storeId)).reduce((s, m) => s + Math.abs(m.delta), 0);
    const collectedUnits = collectedInPeriod.reduce((s, r) => s + r.qty, 0);
    returns = {
      available: true,
      returnedUnits,
      collectedUnits,
      ...conversion(returnedUnits, collectedUnits),
      basis: "Units added back to stock with the reason \"return\" divided by units collected in the period.",
    };
  }

  // Demand trends from events (and reservation records for reservations)
  const trend = (perDay) => dailySeries(perDay, now, days);
  const evPerDay = (type) => countByDay(allEvents.filter((e) => e.type === type), (e) => e.createdAt);
  const trends = {
    timezone: "UTC",
    basis: "Daily counts of recorded events. 7-day and 30-day figures are trailing simple averages per day; they appear once a full window of days exists.",
    metrics: {
      views: trend(evPerDay("view")),
      tryOns: trend(evPerDay("try_on")),
      shortlists: trend(evPerDay("shortlist")),
      reservations: trend(countByDay(reservations, (r) => r.createdAt)),
    },
  };

  // Branch performance
  const branches = stores
    .filter((s) => inScopeStore(s.id))
    .map((s) => {
      const rs = resvInPeriod.filter((r) => r.storeId === s.id);
      const collected = rs.filter((r) => r.status === "collected").length;
      const stock = inventory.filter((i) => i.storeId === s.id);
      const evs = periodEvents.filter((e) => e.storeId === s.id);
      return {
        storeId: s.id,
        storeName: s.name,
        active: s.active,
        views: evs.filter((e) => e.type === "view").length,
        tryOns: evs.filter((e) => e.type === "try_on").length,
        reservations: rs.length,
        collected,
        collectedRatio: conversion(collected, rs.length),
        unitsOnHand: stock.reduce((n, i) => n + i.onHand, 0),
        unitsAvailable: stock.reduce((n, i) => n + Math.max(0, i.onHand - i.reserved), 0),
      };
    });

  const empty = periodEvents.length === 0 && resvInPeriod.length === 0 && !(online.available && online.orders.created > 0);
  const missing = [];
  if (!periodEvents.length) missing.push("No view, try-on or shortlist events have been recorded yet. They appear once shoppers browse your published products.");
  if (!resvInPeriod.length) missing.push("No reservations have been created in this period.");
  if (!stores.length) missing.push("No stores yet: add a store to see branch performance and stock.");

  return {
    generatedAt: now.toISOString(),
    periodDays: days,
    since: since.toISOString(),
    timezone: "UTC",
    storeId: scopedStore,
    includesDemoData: hasDemoProducts || shownDemo || reservations.some((r) => r.demo),
    empty,
    missing,
    totals: {
      views: counts.views,
      tryOns: counts.tryOns,
      shortlists: counts.shortlists,
      reservations: reservedCount,
      collected: collectedInPeriod.length,
      labels: {
        views: "Product views (page opened)",
        tryOns: "Mirror try-ons (preview started)",
        shortlists: "Shortlists (saved by shopper)",
        reservations: "Reservations (held for pickup)",
        collected: "Collected (verified in-store pickups)",
      },
    },
    reservationsByStatus: statusCounts,
    online: scopedStore ? { ...online, scope: "merchant", note: "Online orders are not attributed to a single store; these figures cover the whole merchant." } : online,
    topViewed: top("view"),
    topTriedOn: top("try_on"),
    topShortlisted: top("shortlist"),
    conversions,
    returns,
    lowStock: {
      total: lowStockRows.length,
      truncated: lowStockRows.length > shownLow.length,
      items: shownLow.map((r) => ({
        productId: r.v.productId,
        productName: nameOf(r.v.productId),
        sku: r.v.sku,
        size: r.v.size || "",
        color: r.v.color || "",
        storeId: r.storeId,
        storeName: storeName.get(r.storeId) || "Unknown store",
        onHand: r.onHand,
        reserved: r.reserved,
        available: r.available,
        threshold: r.lowStockThreshold,
      })),
    },
    trends,
    branches,
    notes,
  };
}

module.exports = { buildMerchantDashboard, rankProducts };
