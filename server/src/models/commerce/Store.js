const mongoose = require("mongoose");

const hoursSchema = new mongoose.Schema(
  {
    day: { type: Number, min: 0, max: 6, required: true }, // 0 = Sunday
    open: { type: String, default: "10:00" },
    close: { type: String, default: "21:00" },
    closed: { type: Boolean, default: false },
  },
  { _id: false },
);

const storeSchema = new mongoose.Schema(
  {
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceMerchant", required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 30, default: "" },
    address: {
      line1: { type: String, trim: true, maxlength: 200, default: "" },
      line2: { type: String, trim: true, maxlength: 200, default: "" },
      city: { type: String, trim: true, maxlength: 80, default: "" },
      state: { type: String, trim: true, maxlength: 80, default: "" },
      pincode: { type: String, trim: true, maxlength: 12, default: "" },
    },
    // GeoJSON point [lng, lat]. Left undefined when unknown: an empty
    // coordinates array would break the 2dsphere index.
    location: {
      type: { type: String, enum: ["Point"], default: undefined },
      coordinates: { type: [Number], default: undefined },
    },
    hours: { type: [hoursSchema], default: [] },
    active: { type: Boolean, default: true },
    demo: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "commerce_stores" },
);
storeSchema.index({ merchantId: 1 });
storeSchema.index({ location: "2dsphere" });
storeSchema.index({ active: 1 });

module.exports = mongoose.models.CommerceStore || mongoose.model("CommerceStore", storeSchema);
