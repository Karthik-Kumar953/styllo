const mongoose = require("mongoose");

const usageSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    keyId: { type: String, required: true },
    day: { type: String, required: true }, // YYYY-MM-DD (UTC)
    route: { type: String, required: true },
    total: { type: Number, default: 0 },
    ok: { type: Number, default: 0 },
    clientError: { type: Number, default: 0 },
    rateLimited: { type: Number, default: 0 },
    serverError: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "developer_api_usage" },
);
usageSchema.index({ merchantId: 1, keyId: 1, day: 1, route: 1 }, { unique: true });
// Daily counters are only read for recent dashboards; keep them 400 days (same as commerce events), then let MongoDB drop them.
usageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 24 * 3600 });

module.exports = mongoose.models.DeveloperApiUsage || mongoose.model("DeveloperApiUsage", usageSchema);
