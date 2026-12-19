const mongoose = require("mongoose");

/**
 * Durable stylist conversation (one document per conversation).
 *
 * Stores only what the stylist needs to continue a conversation: structured state, sanitised wardrobe
 * metadata and the last few client-message replies (idempotent replays after a restart).
 * Never stored: photographs, image bytes / data URLs, precise coordinates, provider payloads, credentials.
 * The store (conversationStore.mongo.js) sanitises everything before it reaches this model.
 *
 * Expiry: sliding. Every successful save moves expiresAt forward; the TTL index removes the document
 * once expiresAt has passed (MongoDB's TTL monitor runs about once a minute, so the store also checks
 * expiresAt on every read).
 */
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // 32 hex chars, same as the in-memory id
    owner: { type: String, default: null },
    scope: { type: String, default: "" },
    rev: { type: Number, required: true, default: 0 }, // compare-and-set counter; equals state.rev
    state: { type: mongoose.Schema.Types.Mixed, default: {} },
    wardrobe: { type: mongoose.Schema.Types.Mixed, default: [] },
    recent: {
      type: [new mongoose.Schema({ cmid: { type: String, required: true }, data: mongoose.Schema.Types.Mixed }, { _id: false })],
      default: [],
    },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "stylist_conversations", minimize: false, timestamps: false, versionKey: false },
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ owner: 1 });

module.exports = mongoose.models.StylistConversation || mongoose.model("StylistConversation", schema);
