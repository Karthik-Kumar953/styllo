const mongoose = require("mongoose");

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, default: "", maxlength: 200 },
    itemIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  },
  { timestamps: true, collection: "wardrobe_collections" },
);
schema.index({ userId: 1, name: 1 });

module.exports = mongoose.models.WardrobeCollection || mongoose.model("WardrobeCollection", schema);
