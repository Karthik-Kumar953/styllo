const mongoose = require("mongoose");

const merchantSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    description: { type: String, trim: true, maxlength: 1000, default: "" },
    phone: { type: String, trim: true, maxlength: 30, default: "" },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: "" },
    website: { type: String, trim: true, maxlength: 300, default: "" },
    gstin: { type: String, trim: true, maxlength: 20, default: "" },
    active: { type: Boolean, default: true },
    demo: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "commerce_merchants" },
);
merchantSchema.index({ ownerUserId: 1 });

module.exports = mongoose.models.CommerceMerchant || mongoose.model("CommerceMerchant", merchantSchema);
