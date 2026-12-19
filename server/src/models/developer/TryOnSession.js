const mongoose = require("mongoose");

// Holds product context only. Customer images are never sent to or stored by the API.
const sessionSchema = new mongoose.Schema(
  {
    sessionId: { type: String, required: true, unique: true },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    keyId: { type: String, required: true },
    origin: { type: String, default: "" },
    context: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true },
    // Generations started on this session (each is a paid, credit-held render); capped by the service via claimSessionUse().
    uses: { type: Number, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "developer_tryon_sessions" },
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 });

module.exports = mongoose.models.DeveloperTryOnSession || mongoose.model("DeveloperTryOnSession", sessionSchema);
