const mongoose = require("mongoose");
const models = require("../../../models/commerce");
const { escapeRegex, tokenize } = require("../util");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });
const oid = (id) => new mongoose.Types.ObjectId(String(id));

/** Convert ObjectIds anywhere in a lean document to strings. */
function deepId(v) {
  if (v === null || v === undefined) return v;
  if (v._bsontype === "ObjectId" || v._bsontype === "ObjectID") return String(v);
  if (Array.isArray(v)) return v.map(deepId);
  if (v instanceof Date || Buffer.isBuffer(v)) return v;
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) if (k !== "__v") out[k] = deepId(v[k]);
    return out;
  }
  return v;
}
const conv = (doc) => (doc ? deepId(doc) : null);
const convMany = (docs) => docs.map(deepId);

async function guard(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err && err.code === 11000) {
      const field = Object.keys(err.keyPattern || err.keyValue || {}).join(",") || "key";
      throw dup(field);
    }
    throw err;
  }
}

/** Mongoose-backed repository. Same contract as memoryRepo. */
function createMongoRepo({ now = () => new Date() } = {}) {
  const { User, Merchant, Store, Staff, Product, Variant, Inventory, InventoryMovement, Reservation, Event } = models;
  const create = async (Model, doc) => guard(async () => conv((await Model.create(doc)).toObject()));
  const byId = async (Model, id) => conv(await Model.findById(id).lean());
  let indexesReady = null;

  const repo = {
    kind: "mongo",
    /** Wait for unique indexes: duplicate detection relies on them. */
    ready() {
      if (!indexesReady) {
        indexesReady = Promise.all(Object.values(models).map((m) => m.init())).catch((e) => {
          indexesReady = null;
          throw e;
        });
      }
      return indexesReady;
    },

    createUser: (doc) => create(User, doc),
    getUserById: (id) => byId(User, id),
    getUserByEmail: async (email) => conv(await User.findOne({ email: String(email).toLowerCase() }).lean()),
    updateUser: async (id, patch) => conv(await User.findByIdAndUpdate(id, { $set: patch }, { new: true }).lean()),
    deleteUser: async (id) => Boolean((await User.deleteOne({ _id: id })).deletedCount),

    createMerchant: (doc) => create(Merchant, doc),
    getMerchant: (id) => byId(Merchant, id),
    getMerchantsByIds: async (ids) => (ids.length ? convMany(await Merchant.find({ _id: { $in: ids } }).lean()) : []),
    /** Compensation only (a registration that failed half way). Returns whether a row was removed. */
    deleteMerchant: async (id) => Boolean((await Merchant.deleteOne({ _id: id })).deletedCount),
    updateMerchant: async (id, patch) => conv(await Merchant.findByIdAndUpdate(id, { $set: patch }, { new: true }).lean()),

    createStore: (doc) => create(Store, doc),
    getStore: (id) => byId(Store, id),
    // Mongo-only list caps (the memory repo has none): listStores returns at most 2000 stores (name order) and
    // listInventory at most 20000 rows (no sort), and neither reports truncation. Anything above those sizes needs paging
    // added first; current shop and chain sizes are far below both.
    async listStores({ merchantId, ids, active } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (ids) f._id = { $in: ids };
      if (active !== undefined) f.active = active;
      // Case-insensitive collation = same order as the memory repo's localeCompare (a plain sort is binary: "Zeta" < "alpha").
      return convMany(await Store.find(f).collation({ locale: "en" }).sort({ name: 1 }).limit(2000).lean());
    },
    updateStore: async (id, merchantId, patch) =>
      conv(await Store.findOneAndUpdate({ _id: id, merchantId }, { $set: patch }, { new: true }).lean()),

    createStaff: (doc) => create(Staff, doc),
    /** Compensation only. Returns whether a membership was removed. */
    deleteStaff: async (merchantId, userId) => Boolean((await Staff.deleteOne({ merchantId, userId })).deletedCount),
    listStaff: async (merchantId) => convMany(await Staff.find({ merchantId }).lean()),
    updateStaff: async (merchantId, userId, patch) =>
      conv(await Staff.findOneAndUpdate({ merchantId, userId }, { $set: patch }, { new: true }).lean()),

    createProduct: (doc) => create(Product, doc),
    getProduct: (id) => byId(Product, id),
    async findProducts({ merchantId, status, ids, category, q, name, brand } = {}, { skip = 0, limit = 1000 } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (status) f.status = status;
      if (ids) f._id = { $in: ids };
      if (category) f.category = String(category).toLowerCase();
      const and = [];
      if (name !== undefined) and.push({ name: new RegExp(`^${escapeRegex(name)}$`, "i") });
      if (brand !== undefined) and.push(brand === "" ? { $or: [{ brand: "" }, { brand: { $exists: false } }] } : { brand: new RegExp(`^${escapeRegex(brand)}$`, "i") });
      const qTokens = tokenize(q);
      if (q && !qTokens.length) return { items: [], total: 0 };
      for (const t of qTokens) {
        const rx = new RegExp(escapeRegex(t), "i");
        and.push({ $or: [{ name: rx }, { brand: rx }, { category: rx }, { tags: rx }, { colors: rx }] });
      }
      if (and.length) f.$and = and;
      const [items, total] = await Promise.all([
        Product.find(f).sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
        Product.countDocuments(f),
      ]);
      return { items: convMany(items), total };
    },
    updateProduct: async (id, merchantId, patch) =>
      conv(await Product.findOneAndUpdate({ _id: id, merchantId }, { $set: patch }, { new: true }).lean()),
    deleteProduct: async (id, merchantId) => Boolean((await Product.deleteOne({ _id: id, merchantId })).deletedCount),

    createVariant: (doc) => create(Variant, doc),
    getVariant: (id) => byId(Variant, id),
    getVariantBySku: async (merchantId, sku) => conv(await Variant.findOne({ merchantId, sku }).lean()),
    async listVariants({ merchantId, productId, productIds, ids } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (productId) f.productId = productId;
      if (productIds) f.productId = { $in: productIds };
      if (ids) f._id = { $in: ids };
      if ((productIds && !productIds.length) || (ids && !ids.length)) return [];
      return convMany(await Variant.find(f).sort({ createdAt: 1, _id: 1 }).lean());
    },
    updateVariant: async (id, merchantId, patch) =>
      guard(async () => conv(await Variant.findOneAndUpdate({ _id: id, merchantId }, { $set: patch }, { new: true }).lean())),
    deleteVariant: async (id, merchantId) => Boolean((await Variant.deleteOne({ _id: id, merchantId })).deletedCount),

    /** See memoryRepo.applyInventoryDelta; here the guard is a conditional update. */
    async applyInventoryDelta({ merchantId, variantId, storeId, onHand = 0, reserved = 0 }) {
      const nextOn = { $add: ["$onHand", onHand] };
      const nextRes = { $add: ["$reserved", reserved] };
      const filter = {
        variantId,
        storeId,
        $expr: { $and: [{ $gte: [nextOn, 0] }, { $gte: [nextRes, 0] }, { $gte: [{ $subtract: [nextOn, nextRes] }, 0] }] },
      };
      const update = { $inc: { onHand, reserved } };
      const row = await Inventory.findOneAndUpdate(filter, update, { new: true }).lean();
      if (row) return conv(row);
      // The row exists: either the guard refused the change, or another writer created the row between our update and this
      // check. Running the conditional update once more tells the two apart (it is atomic, so it cannot over-apply).
      if (await Inventory.exists({ variantId, storeId })) return conv(await Inventory.findOneAndUpdate(filter, update, { new: true }).lean());
      if (onHand <= 0 || reserved < 0 || onHand < reserved) return null; // would be invalid or empty
      try {
        const created = await Inventory.create({ merchantId, variantId, storeId, onHand, reserved });
        return conv(created.toObject());
      } catch (err) {
        if (err && err.code === 11000) {
          // Lost a creation race: the row exists now, apply as a normal update.
          return conv(await Inventory.findOneAndUpdate(filter, update, { new: true }).lean());
        }
        throw err;
      }
    },
    getInventoryRow: async (variantId, storeId) => conv(await Inventory.findOne({ variantId, storeId }).lean()),
    async listInventory({ merchantId, storeId, variantIds, storeIds } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (storeId) f.storeId = storeId;
      if (variantIds) f.variantId = { $in: variantIds };
      if (storeIds) f.storeId = { $in: storeIds };
      return convMany(await Inventory.find(f).limit(20000).lean());
    },
    async upsertThreshold({ merchantId, variantId, storeId, lowStockThreshold }) {
      return guard(async () =>
        conv(
          await Inventory.findOneAndUpdate(
            { variantId, storeId },
            { $set: { lowStockThreshold }, $setOnInsert: { merchantId, onHand: 0, reserved: 0 } },
            { new: true, upsert: true },
          ).lean(),
        ),
      );
    },
    deleteInventoryForVariant: async (variantId) => {
      await Inventory.deleteMany({ variantId });
    },

    insertMovement: (doc) => create(InventoryMovement, doc),
    markMovementApplied: async (id) => conv(await InventoryMovement.findOneAndUpdate({ _id: id }, { $set: { applied: true } }, { new: true }).lean()),
    getMovementByKey: async (merchantId, key) => conv(await InventoryMovement.findOne({ merchantId, idempotencyKey: key }).lean()),
    deleteMovement: async (id) => Boolean((await InventoryMovement.deleteOne({ _id: id })).deletedCount),
    async listMovements({ merchantId, variantId, storeId, since, reasons, skip = 0, limit = 100 } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (variantId) f.variantId = variantId;
      if (storeId) f.storeId = storeId;
      if (since) f.createdAt = { $gte: since };
      if (reasons) f.reason = { $in: reasons };
      const [items, total] = await Promise.all([
        InventoryMovement.find(f).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
        InventoryMovement.countDocuments(f),
      ]);
      return { items: convMany(items), total };
    },
    async earliestMovementAt(merchantId) {
      const m = await InventoryMovement.findOne({ merchantId }).sort({ createdAt: 1 }).select("createdAt").lean();
      return m ? m.createdAt : null;
    },

    createReservation: (doc) => create(Reservation, doc),
    getReservation: (id) => byId(Reservation, id),
    getReservationByKey: async (customerId, key) => conv(await Reservation.findOne({ customerId, idempotencyKey: key }).lean()),
    transitionReservation: async (id, fromStatuses, patch) =>
      conv(await Reservation.findOneAndUpdate({ _id: id, status: { $in: fromStatuses } }, { $set: { ...patch, updatedAt: now() } }, { new: true }).lean()),
    async listReservations({ merchantId, customerId, statuses, expiresBefore, storeId, variantId, skip = 0, limit = 100 } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (customerId) f.customerId = customerId;
      if (storeId) f.storeId = storeId;
      if (variantId) f.variantId = variantId;
      if (statuses) f.status = { $in: statuses };
      if (expiresBefore) f.expiresAt = { $lte: expiresBefore };
      const [items, total] = await Promise.all([
        Reservation.find(f).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
        Reservation.countDocuments(f),
      ]);
      return { items: convMany(items), total };
    },
    async countReservations({ merchantId, statuses, createdSince, collectedSince } = {}) {
      const f = {};
      if (merchantId) f.merchantId = merchantId;
      if (statuses) f.status = { $in: statuses };
      if (createdSince) f.createdAt = { $gte: createdSince };
      if (collectedSince) f.collectedAt = { $gte: collectedSince };
      return Reservation.countDocuments(f);
    },

    insertEvent: (doc) => create(Event, doc),
    async countEventsByType({ merchantId, since }) {
      const match = { merchantId: oid(merchantId) };
      if (since) match.createdAt = { $gte: since };
      const rows = await Event.aggregate([{ $match: match }, { $group: { _id: "$type", n: { $sum: 1 } } }]);
      return Object.fromEntries(rows.map((r) => [r._id, r.n]));
    },
    async countEventsByProduct({ merchantId, since, types, limit = 10 }) {
      const match = { merchantId: oid(merchantId) };
      if (since) match.createdAt = { $gte: since };
      if (types) match.type = { $in: types };
      const rows = await Event.aggregate([
        { $match: match },
        { $group: { _id: { productId: "$productId", type: "$type" }, n: { $sum: 1 } } },
      ]);
      const map = new Map();
      for (const r of rows) {
        const id = String(r._id.productId);
        const row = map.get(id) || { productId: id, counts: {} };
        row.counts[r._id.type] = r.n;
        map.set(id, row);
      }
      const total = (r) => Object.values(r.counts).reduce((a, b) => a + b, 0);
      return [...map.values()].sort((a, b) => total(b) - total(a)).slice(0, limit);
    },
  };
  return repo;
}

module.exports = { createMongoRepo };
