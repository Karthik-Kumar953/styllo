const mongoose = require("mongoose");
const { CATEGORIES, PATTERNS, PATTERN_SOURCES, CATEGORY_SOURCES, OCCASIONS, SEASONS } = require("../../services/wardrobe/constants");

const colorSchema = new mongoose.Schema(
  {
    hex: { type: String, required: true, match: /^#[0-9a-f]{6}$/ },
    name: { type: String, maxlength: 20 },
    lab: { type: [Number], validate: (v) => v.length === 3 },
    share: Number,
  },
  { _id: false },
);

/** One garment owned by one user. Every query is scoped by userId. */
const itemSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "CommerceUser", required: true },
    name: { type: String, trim: true, maxlength: 80, default: "" },
    category: { type: String, enum: Object.keys(CATEGORIES), required: true },
    subtype: { type: String, default: "" },
    categorySource: { type: String, enum: CATEGORY_SOURCES, default: "user" },
    colors: { type: [colorSchema], default: [] },
    pattern: { type: String, enum: PATTERNS, default: "unknown" },
    patternSource: { type: String, enum: PATTERN_SOURCES, default: "unknown" },
    occasions: { type: [{ type: String, enum: OCCASIONS }], default: [] },
    seasons: { type: [{ type: String, enum: SEASONS }], default: [] },
    fabric: { type: String, default: "unknown", maxlength: 40 },
    brand: { type: String, default: "", maxlength: 60 },
    costInr: { type: Number, min: 0, default: null },
    favorite: { type: Boolean, default: false },
    notes: { type: String, default: "", maxlength: 500 },
    wearLog: { type: [String], default: [] }, // YYYY-MM-DD
    hasImage: { type: Boolean, default: false },
    image: { type: String, default: null }, // base64 JPEG, <= 800 px, metadata stripped
    thumb: { type: String, default: null }, // base64 JPEG, <= 256 px
  },
  { timestamps: true, collection: "wardrobe_items" },
);
itemSchema.index({ userId: 1, createdAt: -1 });
itemSchema.index({ userId: 1, category: 1 });

module.exports = mongoose.models.WardrobeItem || mongoose.model("WardrobeItem", itemSchema);
