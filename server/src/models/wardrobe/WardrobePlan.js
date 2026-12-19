const mongoose = require("mongoose");

/** One weekly plan per user and Monday date. `days` maps YYYY-MM-DD -> { outfitId?, itemIds[], note }. */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    week: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    days: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, collection: "wardrobe_plans", minimize: false },
);
schema.index({ userId: 1, week: 1 }, { unique: true });

module.exports = mongoose.models.WardrobePlan || mongoose.model("WardrobePlan", schema);
