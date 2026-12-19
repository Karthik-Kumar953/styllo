const mongoose = require("mongoose");

const ROLES = ["customer", "merchant_owner", "merchant_staff", "admin", "supplier"];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ROLES, required: true },
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant" },
    active: { type: Boolean, default: true },
    demo: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "commerce_users" },
);
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ merchantId: 1 });

module.exports = mongoose.models.CommerceUser || mongoose.model("CommerceUser", userSchema);
module.exports.ROLES = ROLES;
