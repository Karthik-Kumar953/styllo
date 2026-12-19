const mongoose = require("mongoose");

const variantSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceProduct", required: true },
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    size: { type: String, trim: true, maxlength: 20, default: "" },
    color: { type: String, trim: true, lowercase: true, maxlength: 30, default: "" },
    price: { type: Number, required: true, min: 1, validate: Number.isInteger }, // paise
    demo: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "commerce_variants" },
);
variantSchema.index({ merchantId: 1, sku: 1 }, { unique: true });
variantSchema.index({ productId: 1 });

module.exports = mongoose.models.CommerceVariant || mongoose.model("CommerceVariant", variantSchema);
