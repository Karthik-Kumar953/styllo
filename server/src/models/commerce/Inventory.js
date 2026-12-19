const mongoose = require("mongoose");

// One row per variant x store. available = onHand - reserved. Every change is
// a conditional atomic update (see mongoRepo.applyInventoryDelta).
const inventorySchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceVariant", required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceStore", required: true },
    onHand: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    reserved: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    lowStockThreshold: { type: Number, default: 3, min: 0, validate: Number.isInteger },
  },
  { timestamps: true, collection: "commerce_inventory" },
);
inventorySchema.index({ variantId: 1, storeId: 1 }, { unique: true });
inventorySchema.index({ merchantId: 1, storeId: 1 });

module.exports = mongoose.models.CommerceInventory || mongoose.model("CommerceInventory", inventorySchema);
