/**
 * Mirror metering: who pays for a live provider call, and how the charge is settled.
 *
 * POLICY (implemented server-side; the client cannot choose the price or skip it)
 *  - Only LIVE provider calls (config.live) are chargeable. Sample/fixture mode never charges, whoever asks.
 *  - A request is metered only when it is ATTRIBUTABLE to a merchant by a server-verified capability:
 *      * a developer try-on session id (`ts_...`, header X-Styllo-Tryon-Session or body.attribution.tryOnSessionId):
 *        unexpired, issued to an active merchant; or
 *      * a kiosk device token (header X-Styllo-Kiosk-Token or body.attribution.kioskToken): valid, not ended,
 *        store and merchant active (same checks as /api/kiosk).
 *    Both naming different merchants is a 400. A presented but invalid/expired capability is a 401/410 (never a
 *    silent free ride). Nothing is inferred from IP, origin or merchant ids sent by the client.
 *  - Unattributed (anonymous consumer) requests are not metered: they keep the global MIRROR_MAX_LIVE_CALLS cap, plus a
 *    per-IP daily cap (MIRROR_ANON_DAILY_PER_IP, default 5). MIRROR_REQUIRE_ATTRIBUTION=1 (default off) refuses them (403).
 *  - Caps on attributed calls (checked before the credit hold and any provider call; refunded when the job never ran or
 *    definitively failed): a try-on session may start DEVELOPER_TRYON_MAX_GENERATIONS renders (default 3), and a merchant
 *    at most MIRROR_MERCHANT_HOURLY_CAP live generations per rolling hour (default 30). Over a cap => 429.
 *  - Charge = provider calls the generation makes (liveCallCost, 1 or 2), taken from the merchant's AI credits as a
 *    HOLD keyed by (merchant, job key): same key => one charge, retries and duplicate submits never charge twice.
 *  - Insufficient credits => 402 before any provider call and before the live-call cap is touched.
 *  - Outcome: success => settled; definite provider failure => refunded (compensating ledger entry);
 *    unknown outcome (timeout; provider may have processed and billed) => the charge stands (settled, noted);
 *    never started (busy, cancelled before the call) => refunded. Settlement hangs off the job's promise, so it
 *    happens even if the shopper's connection dropped.
 *  - A job key is scoped to the merchant when attributed, so merchants never share jobs or results.
 *  Caveats: a try-on session id or kiosk token is a bearer capability: whoever holds it spends that merchant's
 *  credits until it expires (session: minutes; kiosk: until ended), bounded by one-render-at-a-time and the global cap.
 *  Rate limits and the cap are per process (see docs): several instances multiply them.
 */
const crypto = require("crypto");
const { MirrorError } = require("./imageInput");

const holdKey = (merchantId, jobKey) => "mirror:" + crypto.createHash("sha256").update(`${merchantId}|${jobKey}`).digest("hex").slice(0, 40);

const intEnv = (name, fallback) => {
  const n = Number.parseInt(process.env[name], 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 1_000_000) : fallback;
};
const HOUR_MS = 3600_000;

function createMirrorMeter({ ctx, secret, now } = {}) {
  const merchantHits = new Map(); // merchantId -> [timestamps of live generations started in the last hour]
  const anonHits = new Map(); // ip -> { day, n }
  const clock = () => (typeof now === "function" ? now() : lazy().now().getTime());
  const lazy = () => {
    const c = ctx || require("../commerce/context").getDefaultContext();
    return c;
  };

  async function fromSession(sessionId) {
    const { SESSION_RE } = require("../developer/tryon");
    if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) throw new MirrorError("attribution_invalid", "The try-on session is not valid.", 401);
    const c = lazy();
    const { getDeveloperKit } = require("../developer/kit");
    const s = await getDeveloperKit(c).store.getSession(sessionId);
    if (!s) throw new MirrorError("attribution_invalid", "The try-on session is not valid.", 401);
    if (new Date(s.expiresAt).getTime() <= c.now().getTime()) throw new MirrorError("session_expired", "This try-on session has expired. Start a new one from the store page.", 410);
    const merchant = await c.repo.getMerchant(s.merchantId);
    if (!merchant || merchant.active === false) throw new MirrorError("attribution_invalid", "The try-on session is not valid.", 401);
    return { merchantId: String(s.merchantId), source: "tryon_session", sessionId, expiresAt: s.expiresAt };
  }

  async function fromKiosk(token) {
    const c = lazy();
    const { getKioskStore } = require("../kiosk");
    const { createKioskTokenService } = require("../kiosk/kioskTokens");
    const { authenticateKiosk } = require("../kiosk/kioskService");
    const { resolveAuthSecret } = require("../auth/tokens");
    const tokens = createKioskTokenService({ secret: secret || resolveAuthSecret(), now: () => c.now().getTime() });
    try {
      const k = await authenticateKiosk({ ctx: c, kstore: getKioskStore(c), tokens }, token);
      return { merchantId: String(k.merchantId), source: "kiosk", storeId: String(k.storeId) };
    } catch (err) {
      throw new MirrorError("attribution_invalid", "The kiosk session is invalid or has ended.", 401);
    }
  }

  return {
    /** Resolve the paying merchant, or null when the request carries no attribution. Throws MirrorError when it carries a bad one. */
    async attribute(req, body = {}) {
      const a = body && typeof body.attribution === "object" && body.attribution ? body.attribution : {};
      const present = (v) => v !== undefined && v !== null && v !== "";
      // Every presented capability is verified (header and body forms are both checked), so one cannot mask another.
      const found = [];
      for (const sessionId of new Set([req.get("x-styllo-tryon-session"), a.tryOnSessionId].filter(present))) found.push(await fromSession(sessionId));
      for (const kioskToken of new Set([req.get("x-styllo-kiosk-token"), a.kioskToken].filter(present))) found.push(await fromKiosk(kioskToken));
      if (!found.length) return null;
      if (new Set(found.map((f) => f.merchantId)).size > 1) throw new MirrorError("attribution_conflict", "The request names two different merchants.", 400);
      if (new Set(found.filter((f) => f.sessionId).map((f) => f.sessionId)).size > 1) throw new MirrorError("attribution_conflict", "The request names two different try-on sessions.", 400);
      return found.find((f) => f.sessionId) || found[0];
    },

    /** MIRROR_REQUIRE_ATTRIBUTION=1: live calls without a valid attribution are refused (403) before any provider call. */
    requireAttribution: () => String(process.env.MIRROR_REQUIRE_ATTRIBUTION || "").trim() === "1",

    /**
     * Reserve one live generation for an attributed request: the session allowance first, then the merchant's rolling
     * hour. Throws a 429 MirrorError when over a cap. Returns { release } (idempotent) to give the slot back when the
     * generation never ran or definitively failed.
     */
    async claimGeneration(attribution) {
      const sessionId = attribution.sessionId;
      if (sessionId) {
        const { getDeveloperKit } = require("../developer/kit");
        const tryon = getDeveloperKit(lazy()).tryon;
        if (!(await tryon.claimGeneration(sessionId, { expiresAt: attribution.expiresAt }))) {
          throw new MirrorError("session_generation_cap", "This try-on session has used all of its previews. Start a new one from the store page.", 429);
        }
      }
      const releaseSession = async () => {
        if (!sessionId) return;
        const { getDeveloperKit } = require("../developer/kit");
        await getDeveloperKit(lazy()).tryon.releaseGeneration(sessionId);
      };
      const cap = intEnv("MIRROR_MERCHANT_HOURLY_CAP", 30);
      const t = clock();
      const hits = (merchantHits.get(attribution.merchantId) || []).filter((x) => x > t - HOUR_MS);
      if (hits.length >= cap) {
        merchantHits.set(attribution.merchantId, hits);
        await releaseSession();
        throw new MirrorError("merchant_hourly_cap", "This store has reached its hourly limit of live previews. Try again later.", 429, { details: { retryAfterSec: Math.max(1, Math.ceil((hits[0] + HOUR_MS - t) / 1000)) } });
      }
      const stamp = t + hits.length / 1e6; // unique even when two claims share a millisecond
      hits.push(stamp);
      merchantHits.set(attribution.merchantId, hits);
      let done = false;
      return {
        async release() {
          if (done) return;
          done = true;
          const list = merchantHits.get(attribution.merchantId);
          const i = list ? list.indexOf(stamp) : -1;
          if (i >= 0) list.splice(i, 1);
          await releaseSession().catch(() => {});
        },
      };
    },

    /** Per-IP daily allowance for unattributed live generations (MIRROR_ANON_DAILY_PER_IP, default 5). Returns { ok, release }. */
    claimAnon(ip) {
      const cap = intEnv("MIRROR_ANON_DAILY_PER_IP", 5);
      const day = new Date(clock()).toISOString().slice(0, 10);
      const k = String(ip || "unknown");
      if (anonHits.size > 5000) for (const [key, v] of anonHits) if (v.day !== day) anonHits.delete(key);
      let u = anonHits.get(k);
      if (!u || u.day !== day) {
        u = { day, n: 0 };
        anonHits.set(k, u);
      }
      if (u.n >= cap) return { ok: false, release() {} };
      u.n += 1;
      let done = false;
      return {
        ok: true,
        release() {
          if (done) return;
          done = true;
          if (u.n > 0) u.n -= 1;
        },
      };
    },
    credits: () => require("../storefront"),
    ctx: () => lazy(),
    holdKey,
  };
}

module.exports = { createMirrorMeter, holdKey };
