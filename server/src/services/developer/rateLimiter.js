/**
 * In-memory token bucket per key. Capacity equals the per-minute limit (burst
 * up to a full minute's allowance); tokens refill continuously. Single process.
 */
function createTokenBucketLimiter({ now = Date.now, idleMs = 10 * 60_000 } = {}) {
  const buckets = new Map(); // id -> { tokens, updatedAt, limit }
  let lastSweep = now();

  function sweep(t) {
    if (t - lastSweep < idleMs) return;
    lastSweep = t;
    for (const [id, b] of buckets) if (t - b.updatedAt > idleMs) buckets.delete(id);
  }

  /** Try to take one token. Returns { allowed, limit, remaining, retryAfterSec, resetSec }. */
  function take(id, limitPerMin) {
    const t = now();
    sweep(t);
    const limit = Math.max(1, Math.floor(limitPerMin));
    const ratePerMs = limit / 60_000;
    let b = buckets.get(id);
    if (!b) b = { tokens: limit, updatedAt: t, limit };
    else {
      b.tokens = Math.min(limit, b.tokens + (t - b.updatedAt) * ratePerMs);
      b.updatedAt = t;
      b.limit = limit;
    }
    buckets.set(id, b);
    const resetSec = Math.ceil((limit - b.tokens) / ratePerMs / 1000);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, limit, remaining: Math.floor(b.tokens), retryAfterSec: 0, resetSec };
    }
    const retryAfterSec = Math.max(1, Math.ceil((1 - b.tokens) / ratePerMs / 1000));
    return { allowed: false, limit, remaining: 0, retryAfterSec, resetSec };
  }

  return { take, size: () => buckets.size, reset: () => buckets.clear() };
}

module.exports = { createTokenBucketLimiter };
