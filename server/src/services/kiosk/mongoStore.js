const { ACTIVE_TRIAL_STATUSES } = require("./constants");

/**
 * Mongoose-backed kiosk store with the same contract as memoryStore. Models are
 * built lazily so requiring this file never touches mongoose in memory mode.
 * Ids are stored as plain strings (they are 24-hex ObjectId strings elsewhere).
 */
function buildModels(mongoose) {
  const S = mongoose.Schema;
  const kioskSchema = new S(
    {
      merchantId: { type: String, required: true, index: true },
      storeId: { type: String, required: true },
      startedBy: { type: String, required: true },
      label: { type: String, default: "" },
      createdAt: { type: Date, required: true },
      expiresAt: { type: Date, required: true },
      endedAt: { type: Date, default: null },
      // staff exit PIN lockout (per kiosk)
      pinFailCount: { type: Number, default: 0 },
      pinFailWindowStart: { type: Date, default: null },
      pinLockedAt: { type: Date, default: null },
    },
    { collection: "kiosk_devices", versionKey: false },
  );
  kioskSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });

  const handoffSchema = new S(
    {
      tokenHash: { type: String, required: true, unique: true },
      kioskId: { type: String, required: true, index: true },
      merchantId: { type: String, required: true },
      storeId: { type: String, required: true },
      items: [{ _id: false, productId: String, variantId: String }],
      createdAt: { type: Date, required: true },
      expiresAt: { type: Date, required: true },
      redeemedAt: { type: Date, default: null },
      revokedAt: { type: Date, default: null },
    },
    { collection: "kiosk_handoffs", versionKey: false },
  );
  handoffSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

  const pinSchema = new S(
    {
      merchantId: { type: String, required: true, unique: true },
      hash: { type: String, required: true }, // scrypt hash of the peppered PIN; the PIN itself is never stored
      updatedAt: { type: Date, required: true },
      updatedBy: String,
    },
    { collection: "kiosk_exit_pins", versionKey: false },
  );

  const trialSchema = new S(
    {
      kioskId: { type: String, required: true },
      merchantId: { type: String, required: true },
      storeId: { type: String, required: true },
      productId: String,
      variantId: String,
      productName: String,
      sku: String,
      size: String,
      color: String,
      ticket: String,
      status: { type: String, required: true },
      note: { type: String, default: "" },
      cancelledBy: String,
      updatedBy: String,
      createdAt: { type: Date, required: true },
      updatedAt: { type: Date, required: true },
    },
    { collection: "kiosk_trial_requests", versionKey: false },
  );
  trialSchema.index({ merchantId: 1, storeId: 1, status: 1, createdAt: 1 });
  trialSchema.index({ kioskId: 1, variantId: 1, status: 1 });
  trialSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

  const m = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
  return { Kiosk: m("KioskDevice", kioskSchema), Handoff: m("KioskHandoff", handoffSchema), Trial: m("KioskTrialRequest", trialSchema), Pin: m("KioskExitPin", pinSchema) };
}

const out = (doc) => {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { _id: String(_id), ...rest };
};

function createMongoKioskStore() {
  const mongoose = require("mongoose");
  const { Kiosk, Handoff, Trial, Pin } = buildModels(mongoose);
  let indexes = null;

  return {
    kind: "mongo",
    ready() {
      if (!indexes) {
        indexes = Promise.all([Kiosk.init(), Handoff.init(), Trial.init(), Pin.init()]).catch((e) => {
          indexes = null;
          throw e;
        });
      }
      return indexes;
    },

    async createKiosk(doc) {
      return out((await Kiosk.create({ endedAt: null, ...doc })).toObject());
    },
    async getKiosk(id) {
      return /^[a-f0-9]{24}$/.test(String(id)) ? out(await Kiosk.findById(id).lean()) : null;
    },
    async listKiosks({ merchantId, now, activeOnly = true }) {
      const q = { merchantId: String(merchantId) };
      if (activeOnly) Object.assign(q, { endedAt: null, expiresAt: { $gt: now } });
      // Mongo-only list cap (the memory store has none): at most 100 kiosks (newest first) per merchant list call.
      return (await Kiosk.find(q).sort({ createdAt: -1 }).limit(100).lean()).map(out);
    },
    async endKiosk(id, { merchantId, at }) {
      if (!/^[a-f0-9]{24}$/.test(String(id))) return null;
      const q = { _id: id };
      if (merchantId) q.merchantId = String(merchantId);
      const k = await Kiosk.findOne(q).lean();
      if (!k) return null;
      if (!k.endedAt) {
        await Kiosk.updateOne({ _id: id, endedAt: null }, { $set: { endedAt: at } });
        k.endedAt = at;
      }
      return out(k);
    },

    async getExitPin(merchantId) {
      return out(await Pin.findOne({ merchantId: String(merchantId) }).lean());
    },
    async setExitPin(merchantId, { hash, updatedAt, updatedBy }) {
      await Pin.updateOne({ merchantId: String(merchantId) }, { $set: { hash, updatedAt, updatedBy } }, { upsert: true });
    },
    async deleteExitPin(merchantId) {
      await Pin.deleteOne({ merchantId: String(merchantId) });
    },
    async recordPinFailure(kioskId, { now, max, windowMs }) {
      if (!/^[a-f0-9]{24}$/.test(String(kioskId))) return { count: 0, locked: false };
      const cutoff = new Date(now.getTime() - windowMs);
      // Start a fresh window when none is open or the old one is over (single atomic update)...
      const fresh = await Kiosk.findOneAndUpdate(
        { _id: kioskId, pinLockedAt: null, $or: [{ pinFailWindowStart: null }, { pinFailWindowStart: { $lte: cutoff } }] },
        { $set: { pinFailCount: 1, pinFailWindowStart: now } },
        { new: true },
      ).lean();
      let k = fresh;
      // ...otherwise count inside the open window (atomic $inc).
      if (!k) k = await Kiosk.findOneAndUpdate({ _id: kioskId, pinLockedAt: null }, { $inc: { pinFailCount: 1 } }, { new: true }).lean();
      if (!k) {
        const cur = await Kiosk.findById(kioskId).lean();
        return { count: cur ? cur.pinFailCount || max : 0, locked: Boolean(cur && cur.pinLockedAt) };
      }
      if ((k.pinFailCount || 0) >= max) {
        await Kiosk.updateOne({ _id: kioskId, pinLockedAt: null }, { $set: { pinLockedAt: now } });
        return { count: k.pinFailCount, locked: true };
      }
      return { count: k.pinFailCount || 0, locked: false };
    },
    async clearPinFailures(kioskId) {
      if (/^[a-f0-9]{24}$/.test(String(kioskId))) await Kiosk.updateOne({ _id: kioskId, pinLockedAt: null }, { $set: { pinFailCount: 0, pinFailWindowStart: null } });
    },
    async clearPinLocks(merchantId, kioskId) {
      const q = { merchantId: String(merchantId) };
      if (kioskId) q._id = kioskId;
      await Kiosk.updateMany(q, { $set: { pinLockedAt: null, pinFailCount: 0, pinFailWindowStart: null } });
    },

    async createHandoff(doc) {
      return out((await Handoff.create({ redeemedAt: null, revokedAt: null, ...doc })).toObject());
    },
    async redeemHandoff(tokenHash, now) {
      return out(
        await Handoff.findOneAndUpdate(
          { tokenHash, redeemedAt: null, revokedAt: null, expiresAt: { $gt: now } },
          { $set: { redeemedAt: now } },
          { new: true },
        ).lean(),
      );
    },
    async revokeHandoffsForKiosk(kioskId, now) {
      const r = await Handoff.updateMany({ kioskId: String(kioskId), redeemedAt: null, revokedAt: null, expiresAt: { $gt: now } }, { $set: { revokedAt: now } });
      return r.modifiedCount || 0;
    },
    async purgeHandoffs(now) {
      await Handoff.deleteMany({ expiresAt: { $lte: now } });
    },

    async createTrial(doc) {
      return out((await Trial.create(doc)).toObject());
    },
    async getTrial(id) {
      return /^[a-f0-9]{24}$/.test(String(id)) ? out(await Trial.findById(id).lean()) : null;
    },
    async findActiveTrial({ kioskId, variantId }) {
      return out(await Trial.findOne({ kioskId: String(kioskId), variantId: String(variantId), status: { $in: ACTIVE_TRIAL_STATUSES } }).lean());
    },
    async countActiveTrials({ kioskId }) {
      return Trial.countDocuments({ kioskId: String(kioskId), status: { $in: ACTIVE_TRIAL_STATUSES } });
    },
    async ticketInUse({ storeId, ticket }) {
      return Boolean(await Trial.exists({ storeId: String(storeId), ticket, status: { $in: ACTIVE_TRIAL_STATUSES } }));
    },
    async listTrials({ merchantId, storeId, kioskId, statuses, since, limit = 200 }) {
      const q = {};
      if (merchantId) q.merchantId = String(merchantId);
      if (storeId) q.storeId = String(storeId);
      if (kioskId) q.kioskId = String(kioskId);
      if (statuses) q.status = { $in: statuses };
      if (since) q.createdAt = { $gte: since };
      return (await Trial.find(q).sort({ createdAt: 1 }).limit(limit).lean()).map(out);
    },
    async transitionTrial(id, fromStatuses, patch) {
      if (!/^[a-f0-9]{24}$/.test(String(id))) return null;
      return out(await Trial.findOneAndUpdate({ _id: id, status: { $in: fromStatuses } }, { $set: patch }, { new: true }).lean());
    },
  };
}

module.exports = { createMongoKioskStore };
