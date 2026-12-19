const mongoose = require("mongoose");

/** Small per-user preferences: which duplicate suggestions were dismissed. */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    dismissedDuplicates: { type: [String], default: [] },
  },
  { timestamps: true, collection: "wardrobe_meta" },
);
schema.index({ userId: 1 }, { unique: true });

module.exports = mongoose.models.WardrobeMeta || mongoose.model("WardrobeMeta", schema);
