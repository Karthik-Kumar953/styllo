const mongoose = require("mongoose");
const models = require("../../../models/wardrobe");
const { LIMITS } = require("../constants");

const MODEL = { items: models.Item, collections: models.Collection, outfits: models.Outfit };
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const validId = (id) => /^[a-f0-9]{24}$/.test(String(id));

/** ObjectIds anywhere in a lean doc -> strings (itemIds stay strings in the service layer). */
function deepId(v) {
  if (v === null || v === undefined) return v;
  if (v._bsontype === "ObjectId" || v._bsontype === "ObjectID") return String(v);
  if (Array.isArray(v)) return v.map(deepId);
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) if (k !== "__v") out[k] = deepId(v[k]);
    return out;
  }
  return v;
}
const conv = (d) => (d ? deepId(d) : null);

const projection = (kind, fields) => {
  if (kind !== "items" || fields === "full") return undefined;
  return fields === "meta" ? { image: 0, thumb: 0 } : { image: 0 };
};

/** Pipeline update stage: add `date` to a string-array field once, keep it sorted, optionally capped at `cap` entries. */
function sortedAdd(field, date, cap) {
  const ref = "$" + field;
  const d = { $literal: date };
  const has = { $in: [d, ref] };
  const skip = cap ? { $or: [has, { $gte: [{ $size: ref }, cap] }] } : has;
  return { $set: { [field]: { $cond: [skip, ref, { $sortArray: { input: { $concatArrays: [ref, [d]] }, sortBy: 1 } }] }, updatedAt: "$$NOW" } };
}

/** Mongoose-backed wardrobe repository; same contract as memoryRepo. Every filter includes userId. */
function createMongoWardrobeRepo() {
  const uid = (userId) => oid(userId);
  let indexes = null;
  const idsToOid = (ids) => ids.filter(validId).map(oid);

  return {
    kind: "mongo",
    ready() {
      if (!indexes) {
        indexes = Promise.all(Object.values(models).map((m) => m.init())).catch((e) => {
          indexes = null;
          throw e;
        });
      }
      return indexes;
    },

    async insert(kind, userId, doc) {
      const payload = { ...doc, userId: uid(userId) };
      if (payload.itemIds) payload.itemIds = idsToOid(payload.itemIds);
      return conv((await MODEL[kind].create(payload)).toObject());
    },
    async get(kind, userId, id, { fields = "full" } = {}) {
      if (!validId(id)) return null;
      return conv(await MODEL[kind].findOne({ _id: id, userId: uid(userId) }, projection(kind, fields)).lean());
    },
    async list(kind, userId, { fields = "meta" } = {}) {
      // Mongo-only list cap (the memory repo has none): at most 2000 documents of one kind per user per call, in creation order.
      return (await MODEL[kind].find({ userId: uid(userId) }, projection(kind, fields)).sort({ createdAt: 1, _id: 1 }).limit(2000).lean()).map(deepId);
    },
    count: (kind, userId) => MODEL[kind].countDocuments({ userId: uid(userId) }),
    async update(kind, userId, id, patch) {
      if (!validId(id)) return null;
      const set = { ...patch };
      delete set.userId;
      if (set.itemIds) set.itemIds = idsToOid(set.itemIds);
      return conv(await MODEL[kind].findOneAndUpdate({ _id: id, userId: uid(userId) }, { $set: set }, { new: true }).lean());
    },
    async remove(kind, userId, id) {
      if (!validId(id)) return false;
      return Boolean((await MODEL[kind].deleteOne({ _id: id, userId: uid(userId) })).deletedCount);
    },

    async addWear(userId, itemIds, date) {
      const ids = idsToOid(itemIds);
      const owned = await models.Item.find({ _id: { $in: ids }, userId: uid(userId) }, { _id: 1 }).lean();
      // Set semantics, capped, and kept sorted like the memory repo (a plain $addToSet appends in call order).
      await models.Item.updateMany({ _id: { $in: owned.map((o) => o._id) }, userId: uid(userId) }, [sortedAdd("wearLog", date, LIMITS.wearLog)]);
      return owned.map((o) => String(o._id));
    },
    async removeWear(userId, itemIds, date) {
      await models.Item.updateMany({ _id: { $in: idsToOid(itemIds) }, userId: uid(userId) }, { $pull: { wearLog: date } });
    },
    async addOutfitWorn(userId, outfitId, date) {
      if (!validId(outfitId)) return null;
      return conv(await models.Outfit.findOneAndUpdate({ _id: outfitId, userId: uid(userId) }, [sortedAdd("wornDates", date)], { new: true }).lean());
    },
    async removeOutfitWorn(userId, outfitId, date) {
      if (!validId(outfitId)) return null;
      return conv(await models.Outfit.findOneAndUpdate({ _id: outfitId, userId: uid(userId) }, { $pull: { wornDates: date } }, { new: true }).lean());
    },
    async pullItem(userId, itemId) {
      if (!validId(itemId)) return;
      await models.Collection.updateMany({ userId: uid(userId) }, { $pull: { itemIds: oid(itemId) } });
    },

    async getPlan(userId, week) {
      return conv(await models.Plan.findOne({ userId: uid(userId), week }).lean());
    },
    async putPlan(userId, week, days) {
      return conv(await models.Plan.findOneAndUpdate({ userId: uid(userId), week }, { $set: { days } }, { new: true, upsert: true }).lean());
    },
    async listPlans(userId) {
      return (await models.Plan.find({ userId: uid(userId) }).sort({ week: 1 }).limit(200).lean()).map(deepId);
    },

    async getDismissed(userId) {
      const m = await models.Meta.findOne({ userId: uid(userId) }).lean();
      return m ? m.dismissedDuplicates : [];
    },
    async addDismissed(userId, key) {
      await models.Meta.updateOne({ userId: uid(userId) }, { $addToSet: { dismissedDuplicates: key } }, { upsert: true });
    },

    async purgeUser(userId) {
      const u = uid(userId);
      const [items, collections, outfits, plans] = await Promise.all([
        models.Item.deleteMany({ userId: u }),
        models.Collection.deleteMany({ userId: u }),
        models.Outfit.deleteMany({ userId: u }),
        models.Plan.deleteMany({ userId: u }),
      ]);
      await models.Meta.deleteMany({ userId: u });
      return { items: items.deletedCount, collections: collections.deletedCount, outfits: outfits.deletedCount, plans: plans.deletedCount };
    },
  };
}

module.exports = { createMongoWardrobeRepo };
