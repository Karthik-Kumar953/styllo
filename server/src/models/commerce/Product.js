const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    brand: { type: String, trim: true, maxlength: 80, default: "" },
    category: { type: String, trim: true, lowercase: true, maxlength: 40, default: "" },
    colors: { type: [String], default: [] },
    pattern: { type: String, trim: true, maxlength: 60, default: "" },
    fabric: { type: String, trim: true, maxlength: 60, default: "" },
    description: { type: String, trim: true, maxlength: 2000, default: "" },
    tags: { type: [String], default: [] },
    images: { type: [String], default: [] }, // https URLs or small data:image URLs
    status: { type: String, enum: ["draft", "published"], default: "draft" },
    source: { type: String, enum: ["manual", "csv", "draft"], default: "manual" },
    // Fields filled by AI/detection that the merchant has not yet edited.
    suggestedFields: { type: [String], default: [] },
    demo: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "commerce_products" },
);
productSchema.index({ merchantId: 1, status: 1, updatedAt: -1 });
productSchema.index({ status: 1, category: 1 });
productSchema.index({ merchantId: 1, name: 1, brand: 1 });

module.exports = mongoose.models.CommerceProduct || mongoose.model("CommerceProduct", productSchema);
