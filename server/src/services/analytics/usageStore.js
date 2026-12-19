/**
 * Usage events: one row per AI generation request (virtual preview, etc.).
 * Never stores images, prompts or personal text: only the provider/model
 * label, duration, outcome, an optional per-request cost and an optional
 * authenticated user id.
 *
 * Writes go to a bounded in-memory buffer always, and to MongoDB too when a
 * connection is open. Reads prefer MongoDB when connected (durable), otherwise
 * the in-memory buffer (which resets when the server restarts; the dashboard
 * says which one it used).
 */
const mongoose = require("mongoose");

const OUTCOMES = ["success", "failure", "rejected", "reused"];
const MAX_MEMORY = 5000;
const MAX_READ = 100_000;
const TTL_DAYS = 400;

const text = (v, max = 80) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
const nonNegative = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** Validate and trim an event. Returns null when it has no usable type. */
function normalizeUsageEvent(evt, now = new Date()) {
  if (!evt || typeof evt !== "object") return null;
  const type = text(evt.type, 40);
  if (!type) return null;
  if (!OUTCOMES.includes(evt.outcome)) return null;
  const outcome = evt.outcome;
  const out = { type, outcome, createdAt: now };
  const provider = text(evt.provider, 60);
  const model = text(evt.model, 120);
  const userId = text(evt.userId, 64);
  const durationMs = nonNegative(evt.durationMs);
  const costEstimateInr = nonNegative(evt.costEstimateInr);
  if (provider) out.provider = provider;
  if (model) out.model = model;
  if (userId) out.userId = userId;
  if (durationMs !== undefined) out.durationMs = durationMs;
  if (costEstimateInr !== undefined) out.costEstimateInr = costEstimateInr;
  return out;
}

let UsageModel = null;
function getModel() {
  if (!UsageModel) {
    const schema = new mongoose.Schema(
      {
        type: { type: String, required: true, maxlength: 40 },
        outcome: { type: String, enum: OUTCOMES, required: true },
        provider: { type: String, maxlength: 60 },
        model: { type: String, maxlength: 120 },
        userId: { type: String, maxlength: 64 },
        durationMs: { type: Number, min: 0 },
        costEstimateInr: { type: Number, min: 0 },
        createdAt: { type: Date, default: Date.now, immutable: true },
      },
      { timestamps: false, collection: "analytics_usage_events" },
    );
    schema.index({ type: 1, createdAt: -1 });
    schema.index({ createdAt: 1 }, { expireAfterSeconds: TTL_DAYS * 24 * 3600 });
    UsageModel = mongoose.models.AnalyticsUsageEvent || mongoose.model("AnalyticsUsageEvent", schema);
  }
  return UsageModel;
}

const dbReady = () => mongoose.connection.readyState === 1;

/**
 * @param {{ maxMemory?: number, useMongo?: boolean, now?: () => Date, isDbReady?: () => boolean, model?: any }} opts
 */
function createUsageStore({ maxMemory = MAX_MEMORY, useMongo = true, now = () => new Date(), isDbReady = dbReady, model } = {}) {
  const buffer = [];

  function record(evt) {
    const doc = normalizeUsageEvent(evt, now());
    if (!doc) return false;
    buffer.push(doc);
    if (buffer.length > maxMemory) buffer.splice(0, buffer.length - maxMemory);
    if (useMongo && isDbReady()) {
      try {
        const M = model || getModel();
        Promise.resolve(M.create({ ...doc })).catch(() => {});
      } catch {
        /* analytics must never break the request that produced the event */
      }
    }
    return true;
  }

  /** @returns {Promise<{items: object[], source: "database"|"memory", truncated: boolean}>} */
  async function list({ since } = {}) {
    if (useMongo && isDbReady()) {
      try {
        const M = model || getModel();
        const q = since ? { createdAt: { $gte: since } } : {};
        const rows = await M.find(q).sort({ createdAt: -1 }).limit(MAX_READ).lean();
        return { items: rows.map(({ _id, __v, ...r }) => r), source: "database", truncated: rows.length >= MAX_READ };
      } catch {
        /* fall back to memory below */
      }
    }
    const items = buffer.filter((e) => !since || e.createdAt >= since).map((e) => ({ ...e }));
    return { items, source: "memory", truncated: buffer.length >= maxMemory };
  }

  return { record, list, size: () => buffer.length };
}

let defaultStore = null;
function getDefaultUsageStore() {
  if (!defaultStore) defaultStore = createUsageStore();
  return defaultStore;
}
function setDefaultUsageStore(store) {
  defaultStore = store;
}

/**
 * Record one AI usage event. Safe to call from any request path: it never
 * throws and never waits.
 * @param {{type: string, provider?: string, model?: string, durationMs?: number,
 *          outcome: "success"|"failure"|"rejected"|"reused", costEstimateInr?: number, userId?: string}} evt
 */
function recordUsageEvent(evt) {
  try {
    return getDefaultUsageStore().record(evt);
  } catch {
    return false;
  }
}

module.exports = { createUsageStore, getDefaultUsageStore, setDefaultUsageStore, recordUsageEvent, normalizeUsageEvent, OUTCOMES };
