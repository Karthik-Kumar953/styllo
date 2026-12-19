/**
 * Pure aggregation helpers for the analytics dashboards. No I/O, no clocks:
 * everything takes its inputs as arguments so the math is directly testable.
 * All dates are bucketed by UTC day.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** Ratios are shown only when the denominator has at least this many events. */
const MIN_EVENTS = 10;
/** Latency percentiles are flagged "low sample" below this many measurements. */
const RELIABLE_SAMPLE = 20;

const toDate = (d) => (d instanceof Date ? d : new Date(d));
const validDate = (d) => {
  const t = toDate(d);
  return Number.isNaN(t.getTime()) ? null : t;
};

/** UTC calendar day, "YYYY-MM-DD". Returns null for invalid input. */
function dayKey(d) {
  const t = validDate(d);
  return t ? t.toISOString().slice(0, 10) : null;
}

/** The last `n` UTC day keys ending with the day of `now`, oldest first. */
function lastDays(now, n) {
  const end = validDate(now) || new Date();
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(dayKey(new Date(end.getTime() - i * DAY_MS)));
  return out;
}

/** Nearest-rank percentile of an unsorted numeric list. null when empty. */
function percentile(values, p) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!nums.length) return null;
  const rank = Math.max(1, Math.ceil((p / 100) * nums.length));
  return nums[Math.min(nums.length, rank) - 1];
}

function latencySummary(values) {
  const nums = values.filter((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
  if (!nums.length) return { sampleSize: 0, p50Ms: null, p95Ms: null, minMs: null, maxMs: null, reliable: false };
  return {
    sampleSize: nums.length,
    p50Ms: Math.round(percentile(nums, 50)),
    p95Ms: Math.round(percentile(nums, 95)),
    minMs: Math.round(Math.min(...nums)),
    maxMs: Math.round(Math.max(...nums)),
    reliable: nums.length >= RELIABLE_SAMPLE,
  };
}

/**
 * numerator / denominator with an explicit "insufficient data" status when the
 * denominator has fewer than `minEvents` events. Counts are always returned.
 */
function conversion(numerator, denominator, { minEvents = MIN_EVENTS } = {}) {
  const n = Number(numerator) || 0;
  const d = Number(denominator) || 0;
  if (d < minEvents) {
    return { numerator: n, denominator: d, ratio: null, status: "insufficient", minEvents };
  }
  return { numerator: n, denominator: d, ratio: n / d, status: "ok", minEvents };
}

/** Map<dayKey, count> from items; `getDate` returns the item's date. */
function countByDay(items, getDate) {
  const map = new Map();
  for (const it of items) {
    const k = dayKey(getDate(it));
    if (k) map.set(k, (map.get(k) || 0) + 1);
  }
  return map;
}

/** Map<dayKey, Set<id>> of distinct ids per day; items without an id are skipped. */
function distinctByDay(items, getDate, getId) {
  const map = new Map();
  for (const it of items) {
    const id = getId(it);
    const k = dayKey(getDate(it));
    if (!id || !k) continue;
    if (!map.has(k)) map.set(k, new Set());
    map.get(k).add(String(id));
  }
  return map;
}

/** Trailing simple moving average; null until a full window of days exists. */
function trailingAverage(values, window) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    out.push(i + 1 >= window ? Math.round((sum / window) * 100) / 100 : null);
  }
  return out;
}

/**
 * Daily series for the last `days` days with 7- and 30-day trailing averages.
 * Averages need up to 29 earlier days, so `perDay` should cover them; days
 * absent from `perDay` count as zero because no event was recorded that day.
 */
function dailySeries(perDay, now, days) {
  const lead = 29;
  const keys = lastDays(now, days + lead);
  const counts = keys.map((k) => perDay.get(k) || 0);
  const ma7 = trailingAverage(counts, 7);
  const ma30 = trailingAverage(counts, 30);
  return keys.slice(lead).map((date, i) => ({ date, count: counts[lead + i], ma7: ma7[lead + i], ma30: ma30[lead + i] }));
}

/** Fill a Map<dayKey,count> across the last `days` days. */
function fillDays(perDay, now, days, field = "count") {
  return lastDays(now, days).map((date) => ({ date, [field]: perDay.get(date) || 0 }));
}

const round2 = (n) => Math.round(n * 100) / 100;

module.exports = {
  DAY_MS,
  MIN_EVENTS,
  RELIABLE_SAMPLE,
  dayKey,
  lastDays,
  percentile,
  latencySummary,
  conversion,
  countByDay,
  distinctByDay,
  trailingAverage,
  dailySeries,
  fillDays,
  round2,
  validDate,
};
