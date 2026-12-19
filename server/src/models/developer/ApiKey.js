const mongoose = require("mongoose");

const apiKeySchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    type: { type: String, enum: ["publishable", "secret"], required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    // HMAC-SHA256 of the key (hex). The secret itself is never stored.
    keyHash: { type: String, required: true, unique: true },
    hint: { type: String, required: true }, // e.g. "sk_test_...a1b2"
    publishable: { type: String }, // publishable keys are public by design, kept for display
    scopes: { type: [String], default: [] },
    allowedOrigins: { type: [String], default: [] },
    rateLimitPerMin: { type: Number, default: 120 },
    status: { type: String, enum: ["active", "revoked"], default: "active" },
    expiresAt: { type: Date },
    revokedAt: { type: Date },
    rotatedFrom: { type: String },
    lastUsedAt: { type: Date },
  },
  { timestamps: true, collection: "developer_api_keys" },
);
apiKeySchema.index({ merchantId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.models.DeveloperApiKey || mongoose.model("DeveloperApiKey", apiKeySchema);
