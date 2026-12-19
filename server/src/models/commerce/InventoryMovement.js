const mongoose = require("mongoose");

const REASONS = ["stock_in", "stock_out", "adjustment", "return", "damaged", "transfer_in", "transfer_out"];

// Ledger: rows are inserted once; the only later write is flipping `applied` to true after the stock change landed.
const movementSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceVariant", required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceStore", required: true },
    delta: { type: Number, required: true, validate: Number.isInteger },
    reason: { type: String, enum: REASONS, required: true },
    note: { type: String, trim: true, maxlength: 300, default: "" },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser" },
    idempotencyKey: { type: String, required: true, maxlength: 128 },
    refType: { type: String, maxlength: 30 },
    refId: { type: String, maxlength: 64 },
    // false = the idempotency key was claimed but the stock change may not have completed (see inventoryService.postMovement).
    // No default: rows written without the marker (older repositories) count as applied.
    applied: { type: Boolean },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { timestamps: false, collection: "commerce_inventory_movements" },
);
movementSchema.index({ merchantId: 1, idempotencyKey: 1 }, { unique: true });
movementSchema.index({ merchantId: 1, createdAt: -1 });
movementSchema.index({ merchantId: 1, variantId: 1, createdAt: -1 });

module.exports = mongoose.models.CommerceInventoryMovement || mongoose.model("CommerceInventoryMovement", movementSchema);
module.exports.REASONS = REASONS;
