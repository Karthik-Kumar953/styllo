const { newId, clone } = require("../../commerce/util");
const { SPECS } = require("../../../models/storefront");
const { matches, getPath } = require("./matcher");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });

/**
 * In-memory storefront store. Every method body runs without awaiting, so each
 * one is atomic with respect to the others, the same guarantee the Mongo store
 * gets from single-document conditional updates.
 *
 * Contract (shared with mongoStore):
 *   insert(coll, doc)            -> doc; throws {code:"duplicate"} on a unique key
 *   get(coll, id) / findOne(coll, filter) -> doc | null
 *   find(coll, filter, {sort, skip, limit}) -> { items, total }
 *   update(coll, filter, {set, inc, push}) -> updated doc | null (null = filter did not match: compare-and-set)
 *   remove(coll, id) -> boolean
 *   nextSeq(key) -> 1, 2, 3 ... (atomic counter)
 */
function createMemoryStore({ now = () => new Date() } = {}) {
  const T = Object.fromEntries(Object.keys(SPECS).map((k) => [k, new Map()]));
  const order = new Map();
  let seq = 0;
  const ord = (coll, id) => order.get(`${coll}:${id}`) || 0;
  const counters = new Map();

  const table = (coll) => {
    if (!T[coll]) throw new Error(`Unknown storefront collection ${coll}`);
    return T[coll];
  };

  function checkUnique(coll, doc, ignoreId) {
    const spec = SPECS[coll];
    const groups = [...(spec.unique || []), ...(spec.partialUnique || [])];
    for (const fields of groups) {
      const vals = fields.map((f) => getPath(doc, f));
      if (vals.some((v) => v === undefined || v === null)) continue;
      for (const other of table(coll).values()) {
        if (other._id === ignoreId) continue;
        if (fields.every((f, i) => getPath(other, f) === vals[i])) throw dup(fields.join("+"));
      }
    }
  }

  const sorter = (coll, sort = { createdAt: -1 }) => (a, b) => {
    for (const [k, dir] of Object.entries(sort)) {
      const av = getPath(a, k);
      const bv = getPath(b, k);
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
    }
    return (ord(coll, a._id) - ord(coll, b._id)) * (Object.values(sort)[0] || -1);
  };

  return {
    kind: "memory",
    async ready() {},
    async insert(coll, input) {
      const t = now();
      const doc = clone({ ...input, _id: input._id ? String(input._id) : newId(), createdAt: input.createdAt || t });
      if (table(coll).has(doc._id)) throw dup("_id");
      checkUnique(coll, doc, null);
      table(coll).set(doc._id, doc);
      order.set(`${coll}:${doc._id}`, ++seq);
      return clone(doc);
    },
    async get(coll, id) {
      const d = table(coll).get(String(id));
      return d ? clone(d) : null;
    },
    async findOne(coll, filter) {
      const items = [...table(coll).values()].filter((d) => matches(d, filter));
      items.sort(sorter(coll));
      return items[0] ? clone(items[0]) : null;
    },
    async find(coll, filter = {}, { sort, skip = 0, limit = 100 } = {}) {
      const all = [...table(coll).values()].filter((d) => matches(d, filter));
      all.sort(sorter(coll, sort));
      return { items: all.slice(skip, skip + limit).map(clone), total: all.length };
    },
    async update(coll, filter, { set = {}, inc = {}, push = {} } = {}) {
      const doc = [...table(coll).values()].find((d) => matches(d, filter));
      if (!doc) return null;
      const next = { ...doc, ...clone(set) };
      for (const [k, v] of Object.entries(inc)) next[k] = (doc[k] || 0) + v;
      for (const [k, v] of Object.entries(push)) next[k] = [...(doc[k] || []), clone(v)];
      next.updatedAt = now();
      checkUnique(coll, next, doc._id);
      table(coll).set(doc._id, next);
      return clone(next);
    },
    async remove(coll, id) {
      return table(coll).delete(String(id));
    },
    async nextSeq(key) {
      const n = (counters.get(key) || 0) + 1;
      counters.set(key, n);
      return n;
    },
    _tables: T,
  };
}

module.exports = { createMemoryStore };
