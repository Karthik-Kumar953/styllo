/**
 * Chooses the stylist conversation store.
 *
 *   STYLIST_STORE=memory|mongo    explicit choice
 *   (unset) and COMMERCE_STORE=memory  -> memory (isolated demonstrations and tests stay database-free)
 *   anything else                      -> mongo
 *
 * The Mongo store never connects itself; while the connection is down its methods throw code "store_unavailable".
 */
const { createConversationStore } = require("./conversationStore");
const { createMongoConversationStore } = require("./conversationStore.mongo");

const norm = (v) => String(v == null ? "" : v).trim().toLowerCase();

/** "memory" | "mongo" for an environment. */
function resolveMode(env = process.env) {
  const explicit = norm(env.STYLIST_STORE);
  if (explicit === "memory" || explicit === "mongo") return explicit;
  if (!explicit && norm(env.COMMERCE_STORE) === "memory") return "memory";
  return "mongo";
}

function createStylistStore({ env = process.env, mongoose, ttlMs, now, max, maxRecent } = {}) {
  if (resolveMode(env) === "memory") return createConversationStore({ ...(ttlMs ? { ttlMs } : {}), ...(max ? { max } : {}), ...(now ? { now } : {}) });
  let Model = require("../../models/StylistConversation");
  if (mongoose && mongoose !== require("mongoose")) {
    // an injected mongoose instance gets its own model built from the same schema
    Model = mongoose.models.StylistConversation || mongoose.model("StylistConversation", Model.schema);
  }
  return createMongoConversationStore({ Model, ...(ttlMs ? { ttlMs } : {}), ...(now ? { now } : {}), ...(maxRecent ? { maxRecent } : {}) });
}

/** Value for meta.persistence: "memory" | "mongo". */
function describe(store) {
  return store && store.kind === "mongo" ? "mongo" : "memory";
}

module.exports = { createStylistStore, describe, resolveMode };
