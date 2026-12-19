const mongoose = require("mongoose");

const deliverySchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    endpointId: { type: mongoose.Schema.Types.ObjectId, ref: "DeveloperWebhookEndpoint", required: true },
    eventId: { type: String, required: true },
    type: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    status: { type: String, enum: ["pending", "delivered", "failed"], default: "pending" },
    attemptCount: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 6 },
    nextAttemptAt: { type: Date, default: null },
    // Lease for one delivery attempt (claimDelivery): another dispatcher skips the row until it lapses.
    leaseUntil: { type: Date, default: null },
    lastStatus: { type: Number, default: null },
    lastError: { type: String, default: "" },
    deliveredAt: { type: Date },
    log: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: true, collection: "developer_webhook_deliveries" },
);
deliverySchema.index({ merchantId: 1, createdAt: -1 });
deliverySchema.index({ status: 1, nextAttemptAt: 1 });
deliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

module.exports = mongoose.models.DeveloperWebhookDelivery || mongoose.model("DeveloperWebhookDelivery", deliverySchema);
