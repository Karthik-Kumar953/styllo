const { v4: uuidv4 } = require("uuid");
const { buildPrompt, buildTextPrompt, buildFormPrompt, buildDecodePrompt, buildDecodeImagePrompt, buildTrendPrompt } = require("../prompts/stylingPrompt");
const groqService = require("../services/groqService");
const { AiServiceError } = groqService;
const { connectDB } = require("../config/db");
const Session = require("../models/Session");

const FAIL_MESSAGE = {
  analyze: "Failed to generate recommendations. Please try again.",
  decode: "Failed to decode outfit. Please try again.",
  vision: "Failed to analyze outfit image. Please try a different photo or use text mode.",
  trends: "Failed to fetch trends. Please try again.",
};

function sendError(res, status, code, message) {
  return res.status(status).json({ success: false, message, error: { code, message } });
}

/** Map any failure to the response envelope. Logs codes only (never prompt or user text). */
function handleFailure(res, err, label, fallbackMessage) {
  if (err instanceof AiServiceError) {
    console.error(`[${label}] AI failure: ${err.code} (upstream status ${err.upstreamStatus ?? "n/a"}, model ${err.model ?? "n/a"})`);
    const message = err.status === 504 ? "AI is taking too long. Please try again."
      : err.status === 429 ? "The AI service is busy. Please try again in a moment."
      : err.status === 503 ? "The AI service is temporarily unavailable. Please try again later."
      : fallbackMessage;
    return sendError(res, err.status, err.code, message);
  }
  console.error(`[${label}] unexpected failure (${err?.name || "Error"})`);
  return sendError(res, 500, "INTERNAL_ERROR", fallbackMessage);
}

/**
 * Build the handlers around injectable collaborators (tests pass fakes).
 * `save(data)` is fire-and-forget: persistence failures never fail a request.
 */
function createAnalyzeController({ groq = groqService, save } = {}) {
  const saveSession = save || (async (data) => {
    try {
      await connectDB();
      await Session.create(data);
    } catch (err) {
      console.error(`MongoDB save failed (${err?.name || "Error"})`);
    }
  });

  const profileSummary = (p, keys) => {
    if (!p) return undefined;
    const out = {};
    for (const k of keys) if (p[k] !== undefined) out[k] = p[k];
    return out;
  };

  async function timed(promise) {
    const start = Date.now();
    const out = await promise;
    return { ...out, durationMs: Date.now() - start };
  }

  /** POST /api/analyze — photo / live-capture analysis (skin tone already detected on the client) */
  async function analyzeHandler(req, res) {
    const { skinTone, confidence, gender } = req.body;
    const undertone = req.body.undertone && req.body.undertone !== "Unspecified" ? req.body.undertone : undefined;
    const mode = req.body.mode === "live-capture" ? "live-capture" : "photo";
    try {
      const built = buildPrompt(skinTone, gender, confidence);
      // stylingPrompt.js is not ours to edit: append the optional undertone here.
      const userPrompt = undertone ? `${built.userPrompt}\n\nThe client's undertone is ${undertone}; factor it into color choices.` : built.userPrompt;
      const { data: recommendations, model, durationMs } = await timed(groq.generateText(built.systemPrompt, userPrompt));
      const sessionId = uuidv4();
      saveSession({ sessionId, mode, userProfile: { skinTone, gender, ...(undertone ? { undertone } : {}) }, input: { confidence }, result: recommendations, aiModel: model, durationMs });
      return res.status(200).json({ success: true, sessionId, skinTone, confidence, gender, recommendations });
    } catch (err) {
      return handleFailure(res, err, "analyze", FAIL_MESSAGE.analyze);
    }
  }

  /** POST /api/analyze-text */
  async function analyzeTextHandler(req, res) {
    const { prompt } = req.body;
    try {
      const { systemPrompt, userPrompt } = buildTextPrompt(prompt);
      const { data: recommendations, model, durationMs } = await timed(groq.generateText(systemPrompt, userPrompt));
      const sessionId = uuidv4();
      saveSession({ sessionId, mode: "text", input: { textPrompt: prompt }, result: recommendations, aiModel: model, durationMs });
      return res.status(200).json({ success: true, sessionId, recommendations });
    } catch (err) {
      return handleFailure(res, err, "analyze-text", FAIL_MESSAGE.analyze);
    }
  }

  /** POST /api/analyze-form */
  async function analyzeFormHandler(req, res) {
    const { gender, ageRange, skinTone, undertone, stylePreferences, occasion, budget } = req.body;
    try {
      const formData = { gender, ageRange, skinTone, undertone, stylePreferences: stylePreferences || [], occasion, budget };
      const { systemPrompt, userPrompt } = buildFormPrompt(formData);
      const { data: recommendations, model, durationMs } = await timed(groq.generateText(systemPrompt, userPrompt));
      const sessionId = uuidv4();
      saveSession({ sessionId, mode: "form", userProfile: formData, result: recommendations, aiModel: model, durationMs });
      return res.status(200).json({ success: true, sessionId, skinTone, gender, recommendations });
    } catch (err) {
      return handleFailure(res, err, "analyze-form", FAIL_MESSAGE.analyze);
    }
  }

  /** POST /api/decode-outfit */
  async function decodeOutfitHandler(req, res) {
    const { description, profile } = req.body;
    try {
      const { systemPrompt, userPrompt } = buildDecodePrompt(description, profile || null);
      const { data: decoded, model, durationMs } = await timed(groq.generateText(systemPrompt, userPrompt));
      const sessionId = uuidv4();
      saveSession({
        sessionId, mode: "decode-text",
        userProfile: profileSummary(profile, ["skinTone", "gender", "budget"]),
        input: { outfitDescription: description }, result: decoded, aiModel: model, durationMs,
      });
      return res.status(200).json({ success: true, decoded });
    } catch (err) {
      return handleFailure(res, err, "decode-outfit", FAIL_MESSAGE.decode);
    }
  }

  /** POST /api/decode-outfit-image — body already validated: { image: cleanBase64, mimeType: detected, profile } */
  async function decodeOutfitImageHandler(req, res) {
    const { image, mimeType, profile } = req.body;
    try {
      const { systemPrompt, userPrompt } = buildDecodeImagePrompt(profile || null);
      const { data: decoded, model, durationMs } = await timed(groq.generateVision(systemPrompt, userPrompt, image, mimeType));
      const sessionId = uuidv4();
      saveSession({
        sessionId, mode: "decode-image",
        userProfile: profileSummary(profile, ["skinTone", "gender", "budget"]),
        result: decoded, aiModel: model, durationMs,
      });
      return res.status(200).json({ success: true, decoded });
    } catch (err) {
      return handleFailure(res, err, "decode-outfit-image", FAIL_MESSAGE.vision);
    }
  }

  /** POST /api/trends */
  async function trendRadarHandler(req, res) {
    const profile = req.body?.profile || null;
    const month = new Date().getMonth();
    const seasons = ["Winter", "Winter", "Spring", "Spring", "Spring", "Summer", "Summer", "Summer", "Autumn", "Autumn", "Autumn", "Winter"];
    const season = `${seasons[month]} ${new Date().getFullYear()}`;
    try {
      const { systemPrompt, userPrompt } = buildTrendPrompt(season, profile);
      const { data: trends, model, durationMs } = await timed(groq.generateText(systemPrompt, userPrompt));
      const sessionId = uuidv4();
      saveSession({
        sessionId, mode: "trend-radar",
        userProfile: profileSummary(profile, ["skinTone", "undertone", "gender", "stylePreferences"]),
        input: { season }, result: trends, aiModel: model, durationMs,
      });
      return res.status(200).json({ success: true, season, trends });
    } catch (err) {
      return handleFailure(res, err, "trends", FAIL_MESSAGE.trends);
    }
  }

  return { analyzeHandler, analyzeTextHandler, analyzeFormHandler, decodeOutfitHandler, decodeOutfitImageHandler, trendRadarHandler };
}

module.exports = { createAnalyzeController, ...createAnalyzeController() };
