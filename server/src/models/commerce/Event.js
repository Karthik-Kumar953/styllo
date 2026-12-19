const mongoose = require("mongoose");

const TYPES = ["view", "try_on", "shortlist", "reservation", "collected"];

const eventSchema = new mongoose.Schema(
  {
    type: { type: String, enum: TYPES, required: true },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceProduct", required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceStore" },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser" },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { timestamps: false, collection: "commerce_events" },
);
eventSchema.index({ merchantId: 1, type: 1, createdAt: -1 });
eventSchema.index({ merchantId: 1, productId: 1, type: 1 });
eventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 24 * 3600 });

module.exports = mongoose.models.CommerceEvent || mongoose.model("CommerceEvent", eventSchema);
module.exports.TYPES = TYPES;
