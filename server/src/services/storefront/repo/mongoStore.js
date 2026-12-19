const { getModels } = require("../../../models/storefront");
const { newId } = require("../../commerce/util");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });

async function guard(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err && err.code === 11000) throw dup(Object.keys(err.keyPattern || err.keyValue || {}).join(",") || "key");
    throw err;
  }
}
const strip = (d) => {
  if (!d) return null;
  const { __v, ...rest } = d;
  return rest;
};

/** Mongoose-backed storefront store. Same contract as memoryStore. */
function createMongoStore({ now = () => new Date() } = {}) {
  const M = getModels();
  let indexes = null;
  const model = (coll) => {
    if (!M[coll]) throw new Error(`Unknown storefront collection ${coll}`);
    return M[coll];
  };
  const ready = () => {
    if (!indexes) {
      indexes = Promise.all(Object.values(M).map((m) => m.init())).catch((e) => {
        indexes = null;
        throw e;
      });
    }
    return indexes;
  };
  return {
    kind: "mongo",
    // Unique indexes (idempotency keys, slugs, order numbers) are what make writes safe, so every write waits for them
    // instead of relying on the router having awaited ready() or on autoIndex timing.
    ready,
    insert: (coll, input) =>
      guard(async () => {
        await ready();
        return strip((await model(coll).create({ createdAt: now(), ...input, _id: input._id ? String(input._id) : newId() })).toObject());
      }),
    get: async (coll, id) => strip(await model(coll).findById(String(id)).lean()),
    findOne: async (coll, filter) => strip(await model(coll).findOne(filter).sort({ createdAt: -1 }).lean()),
    async find(coll, filter = {}, { sort = { createdAt: -1 }, skip = 0, limit = 100 } = {}) {
      const [items, total] = await Promise.all([model(coll).find(filter).sort(sort).skip(skip).limit(limit).lean(), model(coll).countDocuments(filter)]);
      return { items: items.map(strip), total };
    },
    update: (coll, filter, { set = {}, inc = {}, push = {} } = {}) => {
      const upd = { $set: { ...set, updatedAt: now() } };
      if (Object.keys(inc).length) upd.$inc = inc;
      if (Object.keys(push).length) upd.$push = push;
      return guard(async () => {
        await ready();
        return strip(await model(coll).findOneAndUpdate(filter, upd, { new: true }).lean());
      });
    },
    remove: async (coll, id) => Boolean((await model(coll).deleteOne({ _id: String(id) })).deletedCount),
    async nextSeq(key) {
      await ready();
      const d = await M.counters.findOneAndUpdate({ _id: String(key) }, { $inc: { seq: 1 } }, { new: true, upsert: true }).lean();
      return d.seq;
    },
  };
}

module.exports = { createMongoStore };
