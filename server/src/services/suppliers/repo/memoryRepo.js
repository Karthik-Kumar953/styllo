const { newId, clone } = require("../../commerce/util");
const { COLLECTIONS, UNIQUE } = require("./collections");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });

const isOperator = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && Object.keys(v).some((k) => k.startsWith("$"));

function matchValue(actual, cond) {
  if (isOperator(cond)) {
    for (const [op, arg] of Object.entries(cond)) {
      if (op === "$in" && !(Array.isArray(arg) && arg.some((a) => matchValue(actual, a)))) return false;
      if (op === "$nin" && Array.isArray(arg) && arg.some((a) => matchValue(actual, a))) return false;
      if (op === "$ne" && matchValue(actual, arg)) return false;
      if (op === "$gte" && !(actual >= arg)) return false;
      if (op === "$lte" && !(actual <= arg)) return false;
    }
    return true;
  }
  if (Array.isArray(actual)) return actual.includes(cond);
  if (cond === null) return actual === null || actual === undefined;
  return actual === cond;
}

const matches = (doc, filter) => Object.entries(filter || {}).every(([k, cond]) => matchValue(doc[k], cond));

/**
 * In-memory supply repository. Every method body runs without awaiting, so each
 * one is atomic (single-threaded JS), which mirrors the conditional updates the
 * Mongo repository relies on. `update` with `where` is a compare-and-set.
 */
function createMemoryRepo({ now = () => new Date() } = {}) {
  const T = Object.fromEntries(COLLECTIONS.map((c) => [c, new Map()]));
  const order = new Map();
  let seq = 0;
  const table = (coll) => {
    if (!T[coll]) throw new Error(`unknown collection ${coll}`);
    return T[coll];
  };

  return {
    kind: "memory",
    async ready() {},

    async insert(coll, doc) {
      const t = table(coll);
      for (const fields of UNIQUE[coll] || []) {
        if (fields.some((f) => doc[f] === undefined || doc[f] === null)) continue;
        for (const other of t.values()) if (fields.every((f) => other[f] === doc[f])) throw dup(fields.join("+"));
      }
      const stamp = now();
      const row = { version: 0, ...doc, _id: doc._id || newId(), createdAt: doc.createdAt || stamp, updatedAt: stamp };
      order.set(row._id, ++seq);
      t.set(row._id, row);
      return clone(row);
    },

    async get(coll, id) {
      const row = table(coll).get(String(id));
      return row ? clone(row) : null;
    },

    async find(coll, filter = {}, { sort, skip = 0, limit } = {}) {
      let rows = [...table(coll).values()].filter((d) => matches(d, filter));
      const [field, dir] = sort ? Object.entries(sort)[0] : ["createdAt", -1];
      rows.sort((a, b) => {
        const av = a[field] instanceof Date ? a[field].getTime() : a[field];
        const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
        if (av < bv) return -dir;
        if (av > bv) return dir;
        return (order.get(a._id) - order.get(b._id)) * dir;
      });
      const total = rows.length;
      rows = rows.slice(skip, limit === undefined ? undefined : skip + limit);
      return { items: rows.map(clone), total };
    },

    async count(coll, filter = {}) {
      let n = 0;
      for (const d of table(coll).values()) if (matches(d, filter)) n += 1;
      return n;
    },

    /** Compare-and-set: applies `patch` only when every `where` field still matches. */
    async update(coll, id, patch, { where } = {}) {
      const row = table(coll).get(String(id));
      if (!row) return null;
      if (where && !matches(row, where)) return null;
      Object.assign(row, clone(patch), { version: (row.version || 0) + 1, updatedAt: now() });
      return clone(row);
    },

    async remove(coll, id, { where } = {}) {
      const row = table(coll).get(String(id));
      if (!row || (where && !matches(row, where))) return false;
      return table(coll).delete(String(id));
    },
  };
}

module.exports = { createMemoryRepo, matches };
