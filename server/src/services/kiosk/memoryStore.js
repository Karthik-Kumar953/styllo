const { newId, clone } = require("../commerce/util");
const { ACTIVE_TRIAL_STATUSES } = require("./constants");

/**
 * In-memory kiosk store (COMMERCE_STORE=memory and tests). Method bodies never
 * await, so each is atomic with respect to the others. Handoffs are keyed by
 * the SHA-256 of the token; the token itself is never stored.
 */
function createMemoryKioskStore() {
  const kiosks = new Map();
  const handoffs = new Map(); // tokenHash -> record
  const trials = new Map();
  const exitPins = new Map(); // merchantId -> { hash, updatedAt, updatedBy }
  let seq = 0;
  const ord = new Map();
  const touch = (doc) => ord.set(doc._id, ++seq);

  return {
    kind: "memory",
    async ready() {},

    // kiosk devices
    async createKiosk(doc) {
      const k = { endedAt: null, ...doc, _id: newId() };
      kiosks.set(k._id, k);
      return clone(k);
    },
    async getKiosk(id) {
      return kiosks.has(String(id)) ? clone(kiosks.get(String(id))) : null;
    },
    async listKiosks({ merchantId, now, activeOnly = true }) {
      return [...kiosks.values()]
        .filter((k) => k.merchantId === String(merchantId) && (!activeOnly || (!k.endedAt && k.expiresAt > now)))
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(clone);
    },
    /** Marks ended once; returns the kiosk, or null when unknown / owned by another merchant. */
    async endKiosk(id, { merchantId, at }) {
      const k = kiosks.get(String(id));
      if (!k || (merchantId && k.merchantId !== String(merchantId))) return null;
      if (!k.endedAt) k.endedAt = at;
      return clone(k);
    },

    // staff exit PIN (hash only) and per-kiosk lockout
    async getExitPin(merchantId) {
      return exitPins.has(String(merchantId)) ? clone(exitPins.get(String(merchantId))) : null;
    },
    async setExitPin(merchantId, { hash, updatedAt, updatedBy }) {
      exitPins.set(String(merchantId), { merchantId: String(merchantId), hash, updatedAt, updatedBy });
    },
    async deleteExitPin(merchantId) {
      exitPins.delete(String(merchantId));
    },
    /** Counts a wrong PIN inside a rolling window; locks the kiosk at `max`. Returns { count, locked }. */
    async recordPinFailure(kioskId, { now, max, windowMs }) {
      const k = kiosks.get(String(kioskId));
      if (!k) return { count: 0, locked: false };
      if (k.pinLockedAt) return { count: k.pinFailCount || max, locked: true };
      if (!k.pinFailWindowStart || now - k.pinFailWindowStart > windowMs) {
        k.pinFailWindowStart = now;
        k.pinFailCount = 0;
      }
      k.pinFailCount += 1;
      if (k.pinFailCount >= max) k.pinLockedAt = now;
      return { count: k.pinFailCount, locked: Boolean(k.pinLockedAt) };
    },
    async clearPinFailures(kioskId) {
      const k = kiosks.get(String(kioskId));
      if (k) {
        k.pinFailCount = 0;
        k.pinFailWindowStart = null;
      }
    },
    /** Lift lockouts for one kiosk, or every kiosk of the merchant. */
    async clearPinLocks(merchantId, kioskId) {
      for (const k of kiosks.values()) {
        if (k.merchantId !== String(merchantId) || (kioskId && k._id !== String(kioskId))) continue;
        k.pinLockedAt = null;
        k.pinFailCount = 0;
        k.pinFailWindowStart = null;
      }
    },

    // handoffs
    async createHandoff(doc) {
      const h = { redeemedAt: null, revokedAt: null, ...doc, _id: newId() };
      handoffs.set(h.tokenHash, h);
      return clone(h);
    },
    /** Atomic single use: returns the record only for the first valid call. */
    async redeemHandoff(tokenHash, now) {
      const h = handoffs.get(tokenHash);
      if (!h || h.redeemedAt || h.revokedAt || h.expiresAt <= now) return null;
      h.redeemedAt = now;
      return clone(h);
    },
    async revokeHandoffsForKiosk(kioskId, now) {
      let n = 0;
      for (const h of handoffs.values()) {
        if (h.kioskId === String(kioskId) && !h.redeemedAt && !h.revokedAt && h.expiresAt > now) {
          h.revokedAt = now;
          n += 1;
        }
      }
      return n;
    },
    async purgeHandoffs(now) {
      for (const [k, h] of handoffs) if (h.expiresAt <= now) handoffs.delete(k);
    },

    // trial requests
    async createTrial(doc) {
      const t = { ...doc, _id: newId() };
      trials.set(t._id, t);
      touch(t);
      return clone(t);
    },
    async getTrial(id) {
      return trials.has(String(id)) ? clone(trials.get(String(id))) : null;
    },
    async findActiveTrial({ kioskId, variantId }) {
      for (const t of trials.values()) if (t.kioskId === String(kioskId) && t.variantId === String(variantId) && ACTIVE_TRIAL_STATUSES.includes(t.status)) return clone(t);
      return null;
    },
    async countActiveTrials({ kioskId }) {
      let n = 0;
      for (const t of trials.values()) if (t.kioskId === String(kioskId) && ACTIVE_TRIAL_STATUSES.includes(t.status)) n += 1;
      return n;
    },
    async ticketInUse({ storeId, ticket }) {
      for (const t of trials.values()) if (t.storeId === String(storeId) && t.ticket === ticket && ACTIVE_TRIAL_STATUSES.includes(t.status)) return true;
      return false;
    },
    async listTrials({ merchantId, storeId, kioskId, statuses, since, limit = 200 }) {
      return [...trials.values()]
        .filter((t) => {
          if (merchantId && t.merchantId !== String(merchantId)) return false;
          if (storeId && t.storeId !== String(storeId)) return false;
          if (kioskId && t.kioskId !== String(kioskId)) return false;
          if (statuses && !statuses.includes(t.status)) return false;
          if (since && t.createdAt < since) return false;
          return true;
        })
        .sort((a, b) => a.createdAt - b.createdAt || ord.get(a._id) - ord.get(b._id))
        .slice(0, limit)
        .map(clone);
    },
    /** Compare-and-set on status; null when the status no longer matches. */
    async transitionTrial(id, fromStatuses, patch) {
      const t = trials.get(String(id));
      if (!t || !fromStatuses.includes(t.status)) return null;
      Object.assign(t, patch);
      return clone(t);
    },

    _tables: { kiosks, handoffs, trials, exitPins },
  };
}

module.exports = { createMemoryKioskStore };
