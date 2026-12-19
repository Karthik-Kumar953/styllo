const mongoose = require("mongoose");
const { OCCASIONS } = require("../../services/wardrobe/constants");

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    itemIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    occasion: { type: String, enum: [...OCCASIONS, ""], default: "" },
    notes: { type: String, default: "", maxlength: 500 },
    wornDates: { type: [String], default: [] }, // YYYY-MM-DD: the outfit history
  },
  { timestamps: true, collection: "wardrobe_outfits" },
);
schema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models.WardrobeOutfit || mongoose.model("WardrobeOutfit", schema);
