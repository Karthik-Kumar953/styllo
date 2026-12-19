const mongoose = require("mongoose");

const staffSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    role: { type: String, enum: ["owner", "staff"], required: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "commerce_staff" },
);
staffSchema.index({ merchantId: 1, userId: 1 }, { unique: true });
staffSchema.index({ userId: 1 });

module.exports = mongoose.models.CommerceStaff || mongoose.model("CommerceStaff", staffSchema);
