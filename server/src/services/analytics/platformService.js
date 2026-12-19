/**
 * Platform (admin) dashboard. Every number is computed from recorded rows:
 * analyzer sessions, commerce events/reservations and AI usage events.
 * Missing sources are reported as unavailable, never as zero.
 */
const { fillDays, distinctByDay, latencySummary, lastDays, round2, DAY_MS } = require("./stats");
const { loadEvents, loadReservations } = require("./sources");
const { dbConnected } = require("../commerce/gate");

const PREVIEW_TYPE = "preview";

/** MIRROR_COST_PER_IMAGE_INR as a positive number, or null when not configured. */
function configuredCostPerImage(env = process.env) {
  const raw = env.MIRROR_COST_PER_IMAGE_INR;
  if (raw === undefined || String(raw).trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function summarizePreviews(events) {
  const previews = events.filter((e) => e.type === PREVIEW_TYPE);
  const by = (o) => previews.filter((e) => e.outcome === o).length;
  return {
    requested: previews.length,
    succeeded: by("success"),
    failed: by("failure"),
    rejected: by("rejected"),
    reused: by("reused"),
  };
}

function summarizeUsageByModel(events) {
  const map = new Map();
  for (const e of events) {
    const key = `${e.provider || "unknown"}\u0000${e.model || "unknown"}\u0000${e.type}`;
    const row = map.get(key) || { provider: e.provider || "unknown", model: e.model || "unknown", type: e.type, requests: 0, succeeded: 0, failed: 0 };
    row.requests += 1;
    if (e.outcome === "success") row.succeeded += 1;
    if (e.outcome === "failure") row.failed += 1;
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => b.requests - a.requests);
}

/**
 * Estimated inference spend: successful non-fixture images x cost per image.
 * A per-event costEstimateInr (set by the recorder) wins over the env value.
 * Without any configured price the answer is "not configured", not 0.
 */
function summarizeSpend(events, env = process.env) {
  const perImage = configuredCostPerImage(env);
  const billable = events.filter((e) => e.type === PREVIEW_TYPE && e.outcome === "success" && e.provider !== "fixture");
  let total = 0;
  let priced = 0;
  for (const e of billable) {
    const cost = typeof e.costEstimateInr === "number" ? e.costEstimateInr : perImage;
    if (cost === null || cost === undefined) continue;
    total += cost;
    priced += 1;
  }
  if (perImage === null && priced === 0) {
    return {
      configured: false,
      estimatedSpendInr: null,
      billableImages: billable.length,
      note: "Not configured. Set MIRROR_COST_PER_IMAGE_INR on the server to see an estimate.",
    };
  }
  return {
    configured: true,
    costPerImageInr: perImage,
    estimatedSpendInr: round2(total),
    billableImages: billable.length,
    pricedImages: priced,
    unpricedImages: billable.length - priced,
    note: "Estimate = successful live images x the configured cost per image. Failed, rejected, reused and sample-mode requests are not counted. It is not a provider invoice.",
  };
}

async function buildPlatformDashboard({ ctx, usageStore, sessionSource, days = 30, now = new Date() }) {
  const since = new Date(now.getTime() - days * DAY_MS);
  const notes = [];

  // Analyzer sessions
  let sessions;
  try {
    const agg = await sessionSource.aggregate({ since });
    if (!agg.available) {
      sessions = { available: false, reason: agg.reason || "Session data is unavailable." };
    } else {
      const perDay = new Map(agg.byDay.map((d) => [d.date, d.count]));
      sessions = {
        available: true,
        total: agg.total,
        byDay: fillDays(perDay, now, days, "sessions"),
        byMode: agg.byMode,
        byAiModel: agg.byAiModel,
        basis: "Analyzer sessions saved to the database (photo, live capture, text, form, decoder, trend radar).",
      };
    }
  } catch {
    sessions = { available: false, reason: "Session data could not be read." };
  }

  // Commerce events + reservations (distinct authenticated users)
  let commerceReady = true;
  let events = { items: [], truncated: false };
  let reservations = { items: [], truncated: false };
  if (!dbConnected(ctx)) {
    commerceReady = false;
  } else {
    try {
      [events, reservations] = await Promise.all([loadEvents(ctx, { since }), loadReservations(ctx)]);
    } catch {
      commerceReady = false;
    }
  }

  // AI usage events
  let usage;
  try {
    usage = await usageStore.list({ since });
  } catch {
    usage = { items: [], source: "memory", truncated: false };
  }
  const usageItems = usage.items;

  // Active users: distinct signed-in users with a recorded action that day
  const userActions = [
    ...events.items.map((e) => ({ at: e.createdAt, id: e.userId })),
    ...reservations.items.filter((r) => r.createdAt >= since).map((r) => ({ at: r.createdAt, id: r.customerId })),
    ...usageItems.map((e) => ({ at: e.createdAt, id: e.userId })),
  ];
  const perDayUsers = distinctByDay(userActions, (a) => a.at, (a) => a.id);
  const allUsers = new Set();
  for (const set of perDayUsers.values()) for (const id of set) allUsers.add(id);
  const periodKeys = new Set(lastDays(now, days));
  let activeUsers;
  if (!commerceReady && !usageItems.some((e) => e.userId)) {
    activeUsers = { available: false, reason: "The commerce database is not connected, so signed-in activity cannot be read." };
  } else {
    const periodUsers = new Set();
    for (const [k, set] of perDayUsers) if (periodKeys.has(k)) for (const id of set) periodUsers.add(id);
    activeUsers = {
      available: true,
      series: lastDays(now, days).map((date) => ({ date, users: perDayUsers.get(date)?.size || 0 })),
      distinctInPeriod: periodUsers.size,
      basis: "Distinct signed-in users who viewed, tried on or shortlisted a product, made a reservation, or requested a preview that day. Anonymous visits are not counted.",
    };
  }

  const previewCounts = summarizePreviews(usageItems);
  const successLatencies = usageItems
    .filter((e) => e.type === PREVIEW_TYPE && e.outcome === "success" && typeof e.durationMs === "number")
    .map((e) => e.durationMs);

  const retention = usage.source === "memory"
    ? "AI usage is held in server memory only (no database connection), so it resets when the server restarts."
    : "AI usage is read from the database.";
  if (usage.truncated) notes.push("AI usage reached its read limit; older rows in the period were left out.");
  if (events.truncated || reservations.truncated) notes.push("Commerce data reached its read limit; active-user counts may be low.");

  return {
    generatedAt: now.toISOString(),
    periodDays: days,
    since: since.toISOString(),
    timezone: "UTC",
    sessions,
    activeUsers,
    previews: { ...previewCounts, source: usage.source, retention, note: "Requested = every preview request recorded. Rejected = refused before generation (validation, consent, limits). Reused = served from an earlier identical request." },
    latency: {
      ...latencySummary(successLatencies),
      basis: "Provider time for successful new previews only (reused and failed requests excluded). Percentiles use the nearest-rank method.",
    },
    aiUsage: {
      byModel: summarizeUsageByModel(usageItems),
      source: usage.source,
      empty: usageItems.length === 0,
    },
    spend: summarizeSpend(usageItems),
    notes,
  };
}

module.exports = { buildPlatformDashboard, summarizePreviews, summarizeSpend, summarizeUsageByModel, configuredCostPerImage, PREVIEW_TYPE };
