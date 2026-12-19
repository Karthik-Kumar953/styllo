const mongoose = require("mongoose");

/**
 * Storefront collections. Documents use string _ids and are schemaless on
 * purpose: validation lives in the services (services/storefront/*). What the
 * database must enforce is uniqueness, which the services rely on for tenant
 * slugs, custom domains, idempotency keys and sequential numbers.
 */
const SPECS = {
  configs: { unique: [["merchantId"], ["slug"]], partialUnique: [["domainName"]] },
  // carts carry expiresAt (the service already treats an expired cart as gone); the TTL index deletes them a day later.
  carts: { index: [["merchantId", "updatedAt"]], ttl: [["expiresAt", 24 * 3600]] },
  // The stock-recovery sweeps (orderService.recoverStockSync) look for orders flagged stockSyncPending / restockPending
  // (true only while a retry is owed, so the flagged set is tiny). Partial indexes hold just those orders and keep the sweep
  // from scanning every order; the filter must include `<flag>: true` for MongoDB to pick them.
  orders: {
    unique: [["merchantId", "idempotencyKey"], ["merchantId", "orderNo"]],
    index: [["merchantId", "createdAt"], ["merchantId", "status"]],
    partial: [
      { key: { stockSyncPending: 1, createdAt: -1 }, where: { stockSyncPending: true } },
      { key: { restockPending: 1, createdAt: -1 }, where: { restockPending: true } },
    ],
  },
  refunds: { unique: [["merchantId", "idempotencyKey"]] },
  subscriptions: {},
  creditAccounts: {},
  creditLedger: { unique: [["merchantId", "idempotencyKey"]], index: [["merchantId", "createdAt"]] },
  counters: {},
};

const keyOf = (fields) => Object.fromEntries(fields.map((f) => [f, 1]));

function buildModel(name, spec) {
  const modelName = `Storefront_${name}`;
  if (mongoose.models[modelName]) return mongoose.models[modelName];
  const schema = new mongoose.Schema({ _id: { type: String, required: true } }, { strict: false, versionKey: false, collection: `storefront_${name}` });
  for (const f of spec.unique || []) schema.index(keyOf(f), { unique: true });
  for (const f of spec.partialUnique || []) schema.index(keyOf(f), { unique: true, partialFilterExpression: { [f[0]]: { $type: "string" } } });
  for (const f of spec.index || []) schema.index(keyOf(f));
  for (const { key, where } of spec.partial || []) schema.index(key, { partialFilterExpression: where });
  for (const [field, seconds] of spec.ttl || []) schema.index({ [field]: 1 }, { expireAfterSeconds: seconds });
  return mongoose.model(modelName, schema);
}

function getModels() {
  const out = {};
  for (const [name, spec] of Object.entries(SPECS)) out[name] = buildModel(name, spec);
  return out;
}

module.exports = { SPECS, getModels };
