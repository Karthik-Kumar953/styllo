const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

function outcomeOf(status) {
  if (status === 429) return "rateLimited";
  if (status >= 500) return "serverError";
  if (status >= 400) return "clientError";
  return "ok";
}

const empty = () => ({ total: 0, ok: 0, clientError: 0, rateLimited: 0, serverError: 0 });
const add = (a, r) => {
  a.total += r.total;
  a.ok += r.ok;
  a.clientError += r.clientError;
  a.rateLimited += r.rateLimited;
  a.serverError += r.serverError;
  return a;
};

/** Aggregate counter rows into per-day, per-route and per-key views. Counts only requests that reached an authenticated key. */
function summarize(rows, { days, nowMs }) {
  const byDay = new Map();
  for (let i = days - 1; i >= 0; i -= 1) byDay.set(dayOf(nowMs - i * 86_400_000), { day: dayOf(nowMs - i * 86_400_000), ...empty() });
  const byRoute = new Map();
  const byKey = new Map();
  const totals = empty();
  for (const r of rows) {
    const d = byDay.get(r.day);
    if (!d) continue;
    add(d, r);
    add(totals, r);
    add(byRoute.get(r.route) || byRoute.set(r.route, { route: r.route, ...empty() }).get(r.route), r);
    add(byKey.get(r.keyId) || byKey.set(r.keyId, { keyId: r.keyId, ...empty() }).get(r.keyId), r);
  }
  return {
    days,
    totals,
    byDay: [...byDay.values()],
    byRoute: [...byRoute.values()].sort((a, b) => b.total - a.total),
    byKey: [...byKey.values()].sort((a, b) => b.total - a.total),
  };
}

function createUsageService({ store, now = () => Date.now() }) {
  return {
    async record({ merchantId, keyId, route, status }) {
      await store.incUsage({ merchantId, keyId, day: dayOf(now()), route, outcome: outcomeOf(status) });
    },
    async summary(merchantId, { days = 7, keyId } = {}) {
      const n = Math.min(90, Math.max(1, Number.parseInt(days, 10) || 7));
      const t = now();
      const rows = await store.getUsage({ merchantId, sinceDay: dayOf(t - (n - 1) * 86_400_000), keyId });
      return summarize(rows, { days: n, nowMs: t });
    },
  };
}

module.exports = { dayOf, outcomeOf, summarize, createUsageService };
