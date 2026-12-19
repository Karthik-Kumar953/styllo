/** Tiny subset of Mongo's query language shared by the memory store: equality, $in, $nin, $gte, $lte, $gt, $lt, $ne, $exists. */
const getPath = (doc, path) => path.split(".").reduce((v, k) => (v === undefined || v === null ? undefined : v[k]), doc);
const isOps = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && Object.keys(v).some((k) => k.startsWith("$"));
const same = (a, b) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b);

function matchOne(actual, cond) {
  if (!isOps(cond)) return same(actual, cond);
  return Object.entries(cond).every(([op, val]) => {
    switch (op) {
      case "$in": return val.some((x) => same(actual, x));
      case "$nin": return !val.some((x) => same(actual, x));
      case "$ne": return !same(actual, val);
      case "$gte": return actual !== undefined && actual !== null && actual >= val;
      case "$gt": return actual !== undefined && actual !== null && actual > val;
      case "$lte": return actual !== undefined && actual !== null && actual <= val;
      case "$lt": return actual !== undefined && actual !== null && actual < val;
      case "$exists": return (actual !== undefined) === Boolean(val);
      default: throw new Error(`Unsupported operator ${op}`);
    }
  });
}

const matches = (doc, filter = {}) => Object.entries(filter).every(([path, cond]) => matchOne(getPath(doc, path), cond));

module.exports = { matches, getPath };
