/**
 * Fixed-window in-memory limiter. `hit(key)` counts an attempt; `check(key)`
 * only reads. Entries are swept lazily so memory stays bounded.
 */
function createRateLimiter({ max, windowMs, now = () => Date.now(), maxKeys = 50000 }) {
  const buckets = new Map();

  function sweep() {
    const t = now();
    for (const [k, b] of buckets) if (b.resetAt <= t) buckets.delete(k);
  }

  function get(key) {
    const t = now();
    let b = buckets.get(key);
    if (b && b.resetAt <= t) {
      buckets.delete(key);
      b = undefined;
    }
    return b;
  }

  return {
    /** { allowed, retryAfterSec } without counting. */
    check(key) {
      const b = get(key);
      if (!b || b.count < max) return { allowed: true, retryAfterSec: 0 };
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now()) / 1000)) };
    },
    /** Count one attempt. Returns the same shape as check(), evaluated before counting. */
    hit(key) {
      const before = this.check(key);
      if (!before.allowed) return before;
      if (buckets.size >= maxKeys) sweep();
      const b = get(key);
      if (b) b.count += 1;
      else buckets.set(key, { count: 1, resetAt: now() + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    },
    reset(key) {
      buckets.delete(key);
    },
    size: () => buckets.size,
  };
}

module.exports = { createRateLimiter };
