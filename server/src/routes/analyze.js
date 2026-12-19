const express = require("express");
const {
  validateAnalyzeInput, validateTextInput, validateFormInput,
  validateDecodeTextInput, validateDecodeImageInput, validateTrendInput,
} = require("../middleware/validateInput");
const { analyzeHandler, analyzeTextHandler, analyzeFormHandler, decodeOutfitHandler, decodeOutfitImageHandler, trendRadarHandler } = require("../controllers/analyzeController");

const router = express.Router();

// Photo / live-capture analysis (body: skinTone, confidence, gender, optional mode)
router.post("/analyze", validateAnalyzeInput, analyzeHandler);

// Text prompt analysis (no photo)
router.post("/analyze-text", validateTextInput, analyzeTextHandler);

// Form-based analysis (no photo)
router.post("/analyze-form", validateFormInput, analyzeFormHandler);

// Decode any outfit (text-based)
router.post("/decode-outfit", validateDecodeTextInput, decodeOutfitHandler);

// Decode any outfit (image-based — vision AI)
router.post("/decode-outfit-image", validateDecodeImageInput, decodeOutfitImageHandler);

// Personalized trend radar
router.post("/trends", validateTrendInput, trendRadarHandler);

module.exports = router;
