const mongoose = require("mongoose");

// Stub for M7 (purchase orders). Not wired to any route yet.
const poSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceSupplier", required: true },
    status: { type: String, enum: ["draft", "sent", "received", "cancelled"], default: "draft" },
    lines: [
      {
        variantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceVariant", required: true },
        qty: { type: Number, required: true, min: 1 },
        unitCost: { type: Number, min: 0 }, // paise
        _id: false,
      },
    ],
    note: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: "commerce_purchase_orders" },
);
poSchema.index({ merchantId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.models.CommercePurchaseOrder || mongoose.model("CommercePurchaseOrder", poSchema);
