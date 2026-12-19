/**
 * Central environment access. Values are read lazily (getters) so that dotenv
 * can load before first use and tests can change process.env between cases.
 */
const int = (value, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

const list = (value) =>
  String(value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const env = {
  get NODE_ENV() { return process.env.NODE_ENV || "development"; },
  get isProduction() { return this.NODE_ENV === "production"; },
  get PORT() { return int(process.env.PORT, 3001, { max: 65535 }); },

  // Comma-separated origins allowed to call the API from a browser.
  get CORS_ORIGINS() {
    const origins = list(process.env.CORS_ORIGINS);
    return origins.length ? origins : ["http://localhost:5173"];
  },

  // Bearer token required by /api/admin/*. Unset => denied in production.
  get ADMIN_TOKEN() { return process.env.ADMIN_TOKEN || ""; },

  // Groq
  get GROQ_API_KEY() { return process.env.GROQ_API_KEY || ""; },
  // Defaults are standard Groq chat models that the project's account lists (checked via GET /openai/v1/models).
  // groq/compound-mini and the llama-* ids used before are NOT available on this account (404).
  get GROQ_TEXT_MODEL() { return process.env.GROQ_TEXT_MODEL || "openai/gpt-oss-20b"; },
  // UNVERIFIED: this id is listed by Groq, but image input has not been confirmed. If it cannot take images,
  // vision calls fail with AI_VISION_UNAVAILABLE (they never fall back to a text-only model).
  get GROQ_VISION_MODEL() { return process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b"; },
  get GROQ_FALLBACK_MODELS() {
    const fromEnv = list(process.env.GROQ_FALLBACK_MODELS);
    return fromEnv.length ? fromEnv : ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"];
  },
  get GROQ_TIMEOUT_MS() { return int(process.env.GROQ_TIMEOUT_MS, 30000, { min: 1000, max: 300000 }); },

  // Rate limits (requests per minute per IP)
  get RATE_LIMIT_AI_PER_MIN() { return int(process.env.RATE_LIMIT_AI_PER_MIN, 20); },
  get RATE_LIMIT_GENERAL_PER_MIN() { return int(process.env.RATE_LIMIT_GENERAL_PER_MIN, 300); },
};

module.exports = { env };
