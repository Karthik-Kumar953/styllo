const mongoose = require("mongoose");

const STATUSES = ["held", "confirmed", "ready", "collected", "cancelled", "expired"];

const reservationSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceProduct", required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceVariant", required: true },
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceStore", required: true },
    qty: { type: Number, required: true, min: 1, validate: Number.isInteger },
    status: { type: String, enum: STATUSES, default: "held" },
    // Snapshot so lists need no joins and survive product edits.
    snapshot: {
      productName: String,
      sku: String,
      size: String,
      color: String,
      price: Number,
      storeName: String,
      customerName: String,
    },
    idempotencyKey: { type: String, required: true, maxlength: 128 },
    expiresAt: { type: Date, required: true },
    collectedAt: Date,
    cancelledAt: Date,
    cancelledBy: { type: String, enum: ["customer", "merchant", "expiry"] },
    demo: { type: Boolean, default: false },
    // Set when releasing the held stock of an expired/cancelled reservation failed and still needs a retry.
    holdReleaseFailed: { type: Boolean },
    // Set only on cancelled/expired rows: the TTL index below removes them
    // later. Live reservations are never auto-deleted; stock is released by
    // the expiry sweep instead.
    purgeAt: Date,
    createdAt: { type: Date, default: Date.now, immutable: true },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: false, collection: "commerce_reservations" },
);
reservationSchema.index({ customerId: 1, idempotencyKey: 1 }, { unique: true });
reservationSchema.index({ merchantId: 1, status: 1, createdAt: -1 });
reservationSchema.index({ status: 1, expiresAt: 1 });
reservationSchema.index({ customerId: 1, createdAt: -1 });
reservationSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.models.CommerceReservation || mongoose.model("CommerceReservation", reservationSchema);
module.exports.STATUSES = STATUSES;
