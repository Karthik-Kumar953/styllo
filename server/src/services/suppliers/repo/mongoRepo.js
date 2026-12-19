const { newId } = require("../../commerce/util");
const { COLLECTIONS, UNIQUE } = require("./collections");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });

/** MongoDB-backed supply repository with the same surface as the memory repo. */
function createMongoRepo({ now = () => new Date() } = {}) {
  const models = require("../../../models/suppliers");
  const M = (coll) => {
    if (!COLLECTIONS.includes(coll)) throw new Error(`unknown collection ${coll}`);
    return models[coll];
  };
  let readyPromise = null;

  return {
    kind: "mongo",
    ready() {
      if (!readyPromise) readyPromise = Promise.all(COLLECTIONS.map((c) => M(c).createIndexes())).then(() => undefined);
      return readyPromise;
    },
    async insert(coll, doc) {
      const stamp = now();
      try {
        const created = await M(coll).create({ version: 0, ...doc, _id: doc._id || newId(), createdAt: doc.createdAt || stamp, updatedAt: stamp });
        return created.toObject();
      } catch (err) {
        if (err && err.code === 11000) throw dup((UNIQUE[coll] || [[]])[0].join("+"));
        throw err;
      }
    },
    async get(coll, id) {
      return M(coll).findById(String(id)).lean();
    },
    async find(coll, filter = {}, { sort, skip = 0, limit } = {}) {
      let q = M(coll).find(filter).sort(sort || { createdAt: -1, _id: -1 }).skip(skip);
      if (limit !== undefined) q = q.limit(limit);
      const [items, total] = await Promise.all([q.lean(), M(coll).countDocuments(filter)]);
      return { items, total };
    },
    count: (coll, filter = {}) => M(coll).countDocuments(filter),
    async update(coll, id, patch, { where } = {}) {
      return M(coll)
        .findOneAndUpdate({ _id: String(id), ...(where || {}) }, { $set: { ...patch, updatedAt: now() }, $inc: { version: 1 } }, { new: true })
        .lean();
    },
    async remove(coll, id, { where } = {}) {
      const r = await M(coll).deleteOne({ _id: String(id), ...(where || {}) });
      return r.deletedCount > 0;
    },
  };
}

module.exports = { createMongoRepo };
