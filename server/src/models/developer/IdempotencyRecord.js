const mongoose = require("mongoose");

const idemSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: { type: Number, required: true },
    response: { type: mongoose.Schema.Types.Mixed, required: true },
    createdAt: { type: Date, default: Date.now, expires: 24 * 3600 },
  },
  { collection: "developer_idempotency" },
);
idemSchema.index({ merchantId: 1, key: 1 }, { unique: true });

module.exports = mongoose.models.DeveloperIdempotency || mongoose.model("DeveloperIdempotency", idemSchema);
