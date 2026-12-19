/**
 * Model capability manifest for the M10.1 structured-interpretation route.
 *
 * Facts here are NOT discovered at run time. They were read from the Groq documentation on `lastChecked`
 * (strict structured outputs and prices) and must be re-checked when that date gets old. `strictSchema`:
 *   "documented" - the Groq docs list the model for strict json_schema output
 *   "probed"     - verified by a live call on our account (none yet)
 *   "unknown"    - not verified; never used for interpretation
 *
 * The generic text fallback chain (20b -> 120b -> qwen) is deliberately NOT used for structured requests:
 * a strict-schema call goes to exactly one chosen model, so a 404 or "unsupported" answer is reported, not
 * silently retried on a model with a different price or behaviour.
 *
 * Prices are US dollars per 1M tokens (input / output).
 */

const LAST_CHECKED = "2026-12-19";

const MODELS = Object.freeze([
  Object.freeze({
    id: "openai/gpt-oss-20b",
    modalities: Object.freeze(["text"]),
    strictSchema: "documented",
    lastChecked: LAST_CHECKED,
    price: Object.freeze({ inPerM: 0.17, outPerM: 0.36 }),
    roles: Object.freeze(["interpretation", "text"]),
  }),
  Object.freeze({
    id: "openai/gpt-oss-120b",
    modalities: Object.freeze(["text"]),
    strictSchema: "documented",
    lastChecked: LAST_CHECKED,
    price: Object.freeze({ inPerM: 0.33, outPerM: 0.71 }),
    roles: Object.freeze(["interpretation", "text", "escalation"]),
  }),
  Object.freeze({
    id: "qwen/qwen3.8-27b",
    // Image input is UNVERIFIED (see env.js GROQ_VISION_MODEL); text is documented.
    modalities: Object.freeze(["text", "image?"]),
    strictSchema: "documented",
    lastChecked: LAST_CHECKED,
    price: Object.freeze({ inPerM: 0.8, outPerM: 4.0 }),
    roles: Object.freeze(["text", "vision?"]),
  }),
]);

const DEFAULT_INTERPRETATION_MODEL = "openai/gpt-oss-20b";
const ESCALATION_MODEL = "openai/gpt-oss-120b";
const CEILING_MODEL = "openai/gpt-oss-120b"; // an override may not cost more than this one unless explicitly allowed

const byId = new Map(MODELS.map((m) => [m.id, m]));
const getModel = (id) => byId.get(String(id || "").trim()) || null;
const strictOk = (m) => !!m && (m.strictSchema === "documented" || m.strictSchema === "probed");
const notDearer = (m, ref) => m.price.inPerM <= ref.price.inPerM && m.price.outPerM <= ref.price.outPerM;

/**
 * Which model interprets shopper messages with a strict schema?
 *   -> { id, source: "default"|"env", ignored: null | { id, reason } }
 * `STYLIST_INTERPRET_MODEL` may override only with a manifest model whose strictSchema is documented/probed and
 * that is not more expensive than 120b, unless `STYLIST_INTERPRET_ALLOW_EXPENSIVE=on`. Anything else is ignored
 * (the default is used and the reason is reported, never thrown).
 */
function pickInterpretationModel({ env = process.env, models = MODELS } = {}) {
  const requested = String(env.STYLIST_INTERPRET_MODEL || "").trim();
  const base = { id: DEFAULT_INTERPRETATION_MODEL, source: "default", ignored: null };
  if (!requested || requested === DEFAULT_INTERPRETATION_MODEL) return base;
  const m = models.find((x) => x.id === requested) || null;
  if (!m) return { ...base, ignored: { id: requested, reason: "not_in_manifest" } };
  if (!strictOk(m)) return { ...base, ignored: { id: requested, reason: "strict_schema_unverified" } };
  const allowExpensive = String(env.STYLIST_INTERPRET_ALLOW_EXPENSIVE || "").toLowerCase() === "on";
  if (!allowExpensive && !notDearer(m, models.find((x) => x.id === CEILING_MODEL) || getModel(CEILING_MODEL))) return { ...base, ignored: { id: requested, reason: "too_expensive" } };
  return { id: m.id, source: "env", ignored: null };
}

/** The one model an optional escalation may use (null when the manifest cannot vouch for it). */
function escalationModel() {
  const m = getModel(ESCALATION_MODEL);
  return strictOk(m) ? m.id : null;
}

/** Estimated dollars for one call from provider usage ({ prompt_tokens, completion_tokens }); null when unknown. */
function estimateCost(modelId, usage) {
  const m = getModel(modelId);
  if (!m || !usage) return null;
  const inTok = Number(usage.prompt_tokens ?? usage.input_tokens);
  const outTok = Number(usage.completion_tokens ?? usage.output_tokens);
  if (!Number.isFinite(inTok) || !Number.isFinite(outTok)) return null;
  return (inTok * m.price.inPerM + outTok * m.price.outPerM) / 1_000_000;
}

module.exports = { MODELS, LAST_CHECKED, DEFAULT_INTERPRETATION_MODEL, ESCALATION_MODEL, getModel, pickInterpretationModel, escalationModel, estimateCost };
