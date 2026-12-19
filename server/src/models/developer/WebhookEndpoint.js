const mongoose = require("mongoose");

const endpointSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    url: { type: String, required: true, maxlength: 500 },
    description: { type: String, trim: true, maxlength: 120, default: "" },
    events: { type: [String], default: ["*"] },
    secret: { type: String, required: true }, // whsec_..., needed to sign each delivery
    status: { type: String, enum: ["active", "disabled"], default: "active" },
  },
  { timestamps: true, collection: "developer_webhook_endpoints" },
);
endpointSchema.index({ merchantId: 1, status: 1 });

module.exports = mongoose.models.DeveloperWebhookEndpoint || mongoose.model("DeveloperWebhookEndpoint", endpointSchema);
