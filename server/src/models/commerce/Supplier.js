const mongoose = require("mongoose");

// Stub for M7 (suppliers). Not wired to any route yet.
const supplierSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 30 },
    leadTimeDays: { type: Number, default: 7, min: 0, max: 180 },
    demo: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "commerce_suppliers" },
);
supplierSchema.index({ merchantId: 1, name: 1 });

module.exports = mongoose.models.CommerceSupplier || mongoose.model("CommerceSupplier", supplierSchema);
