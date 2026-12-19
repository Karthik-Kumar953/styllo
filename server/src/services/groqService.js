const crypto = require("crypto");
const Groq = require("groq-sdk");
const { env } = require("../config/env");

/** Error raised when the AI provider cannot produce a usable answer. `status` is the HTTP status to expose. */
class AiServiceError extends Error {
  constructor(code, message, { status = 502, upstreamStatus, model, cause } = {}) {
    super(message);
    this.name = "AiServiceError";
    this.code = code;
    this.status = status;
    this.upstreamStatus = upstreamStatus;
    this.model = model;
    if (cause) this.cause = cause;
  }
}

/**
 * Parse JSON from LLM output (raw JSON, markdown fence, or embedded braces).
 * Only a plain JSON object is accepted (not arrays, strings, numbers or null).
 * Empty, truncated or malformed output is AI_BAD_RESPONSE. Never logs model output.
 */
function safeParseJSON(content, context = "LLM") {
  if (!content || typeof content !== "string" || !content.trim()) {
    throw new AiServiceError("AI_BAD_RESPONSE", `Empty response from ${context}`);
  }
  const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const attempt = (text) => {
    try {
      const parsed = JSON.parse(text);
      return isPlainObject(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  };

  const candidates = [content.trim()];
  const fence = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) candidates.push(fence[1].trim());
  const first = content.indexOf("{");
  const last = content.lastIndexOf("}");
  if (first !== -1 && last > first) candidates.push(content.substring(first, last + 1));

  for (const c of candidates) {
    const parsed = attempt(c);
    if (parsed) return parsed;
  }
  throw new AiServiceError("AI_BAD_RESPONSE", `Could not parse a JSON object from ${context}`);
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_RETRY_WAIT_MS = 10_000;

// ── error classification ──────────────────────────────────────────────────────

const upstreamCode = (err) => err?.code ?? err?.error?.error?.code ?? err?.error?.code;
const upstreamMessage = (err) => String(err?.error?.error?.message ?? err?.error?.message ?? err?.message ?? "");

function isAuthFailure(err) {
  return err?.status === 401 || err?.status === 403;
}
function isRateLimit(err) {
  return err?.status === 429 || upstreamCode(err) === "rate_limit_exceeded";
}
function isModelNotFound(err) {
  return err?.status === 404 || upstreamCode(err) === "model_not_found";
}
function isTimeout(err) {
  return err?.name === "APIConnectionTimeoutError" || err?.status === 408 || /timed? ?out/i.test(err?.message || "");
}
/** 400 saying the model cannot take images (as opposed to e.g. "image too large"). */
function isVisionCapabilityError(err) {
  if (err?.status !== 400 && err?.status !== 422) return false;
  const msg = upstreamMessage(err);
  return /vision|multimodal|multi-modal|image[^.]{0,40}(not supported|unsupported|not allowed)|(not support|unsupported|does not accept)[^.]{0,60}image/i.test(msg);
}
/** 400 about response_format / JSON mode, or the model failing to emit valid JSON in JSON mode. */
function isJsonModeError(err) {
  if (err?.status !== 400) return false;
  return upstreamCode(err) === "json_validate_failed" || /response_format|json[_ ]?mode|json_object/i.test(upstreamMessage(err));
}

/**
 * The structured route cannot be served: 404 (model/endpoint unknown) or a 400/422 that says the schema /
 * json_schema / response_format / structured outputs are unsupported or rejected.
 */
function isStructuredUnsupported(err) {
  if (err?.status === 404 || upstreamCode(err) === "model_not_found") return true;
  if (err?.status !== 400 && err?.status !== 422) return false;
  return /json_schema|response_format|structured[ _-]?output|strict/i.test(upstreamMessage(err));
}

/** Wait time for a 429: retry-after header (seconds), else the "try again in Xs" hint, else 2s; capped. */
function retryDelayMs(err) {
  const header = err?.headers?.["retry-after"] ?? err?.headers?.get?.("retry-after");
  let ms = Number.parseFloat(header) * 1000;
  if (!Number.isFinite(ms)) {
    const m = typeof err?.message === "string" && err.message.match(/try again in ([\d.]+)s/);
    ms = m ? Number.parseFloat(m[1]) * 1000 + 200 : 2000;
  }
  return Math.min(Math.max(ms, 0), MAX_RETRY_WAIT_MS);
}

/**
 * What the provider asked us to wait for a 429, in ms, UNCAPPED (retry-after header, else the "try again in Xs" hint),
 * or null when it said nothing. Callers that open a cooldown cap it themselves; retryDelayMs above is the bounded
 * in-request wait.
 */
function retryAfterMsOf(err) {
  const header = err?.headers?.["retry-after"] ?? err?.headers?.get?.("retry-after");
  let ms = Number.parseFloat(header) * 1000;
  if (!Number.isFinite(ms)) {
    const m = typeof err?.message === "string" && err.message.match(/try again in ([\d.]+)s/);
    ms = m ? Number.parseFloat(m[1]) * 1000 + 200 : NaN;
  }
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
}

/** Generic client-facing text: never says which model/key/provider failed. */
const GENERIC_UPSTREAM = "The AI service failed to respond.";

function toServiceError(err, model) {
  if (err instanceof AiServiceError) return err;
  const upstreamStatus = err?.status;
  if (isAuthFailure(err)) return new AiServiceError("AI_AUTH_FAILED", GENERIC_UPSTREAM, { status: 502, upstreamStatus, model, cause: err });
  if (isRateLimit(err)) {
    const e = new AiServiceError("AI_RATE_LIMITED", "The AI service is busy. Please try again in a moment.", { status: 429, upstreamStatus, model, cause: err });
    e.retryAfterMs = retryAfterMsOf(err); // lets a caller open a cooldown instead of hammering a throttled provider
    return e;
  }
  if (isTimeout(err)) return new AiServiceError("AI_TIMEOUT", "The AI service took too long to respond.", { status: 504, upstreamStatus, model, cause: err });
  if (isModelNotFound(err)) return new AiServiceError("AI_MODEL_UNAVAILABLE", "No AI model is currently available.", { status: 503, upstreamStatus, model, cause: err });
  return new AiServiceError("AI_UPSTREAM_ERROR", GENERIC_UPSTREAM, { status: 502, upstreamStatus, model, cause: err });
}

const abortedError = (model) => new AiServiceError("AI_ABORTED", "The AI request was cancelled.", { status: 499, model });

/**
 * Try `preferredModel`, then `fallbackModels`. Per model: at most ONE retry, only on 429, honoring retry-after (capped).
 * Resolves `{ result, model }` where `model` is the model that actually answered. Throws AiServiceError otherwise
 * (never resolves undefined). Logs status codes and model ids only (never keys, prompts or output).
 *
 * Error semantics:
 *   401/403        -> stop at once (AI_AUTH_FAILED); other models use the same key, so trying them only wastes calls.
 *   404 / model_not_found -> next model (AI_MODEL_UNAVAILABLE when all fail).
 *   429            -> one bounded retry, then next model.
 *   timeout        -> each attempt has its own AbortController; the request is really aborted, then next model.
 *   kind "vision"  -> model_not_found or a "model cannot take images" 400 stops with AI_VISION_UNAVAILABLE.
 *                     (Vision callers pass no fallbacks, so an image is never sent to a text-only model.)
 *   external `signal` -> aborts the in-flight request and stops (AI_ABORTED).
 *
 * `requestFn(model, signal)` receives the per-attempt AbortSignal; old one-argument functions keep working.
 */
async function callWithRetry(requestFn, preferredModel, fallbackModels = [], { sleep = defaultSleep, budgetMs, timeoutMs, signal, kind = "text" } = {}) {
  const models = [preferredModel, ...fallbackModels].filter((m, i, a) => m && a.indexOf(m) === i);
  const deadline = budgetMs ? Date.now() + budgetMs : Infinity;
  let lastErr;

  for (let mIndex = 0; mIndex < models.length; mIndex++) {
    const model = models[mIndex];
    const hasNext = mIndex < models.length - 1;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw abortedError(model);

      const ctl = new AbortController();
      const onExternalAbort = () => ctl.abort();
      signal?.addEventListener("abort", onExternalAbort, { once: true });
      let timedOut = false;
      let timer;
      const limit = Math.min(timeoutMs ?? Infinity, deadline - Date.now());
      if (Number.isFinite(limit)) {
        if (limit <= 0) {
          signal?.removeEventListener("abort", onExternalAbort);
          break;
        }
        timer = setTimeout(() => {
          timedOut = true;
          ctl.abort();
        }, limit);
      }

      try {
        // Race so a client that ignores the signal still cannot hold us past the timeout / cancellation.
        const aborted = new Promise((_, reject) => ctl.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
        const result = await Promise.race([Promise.resolve().then(() => requestFn(model, ctl.signal)), aborted]);
        return { result, model };
      } catch (err) {
        if (signal?.aborted) throw abortedError(model);
        if (err instanceof AiServiceError && err.code === "AI_NOT_CONFIGURED") throw err; // no point trying other models
        lastErr = timedOut
          ? new AiServiceError("AI_TIMEOUT", "The AI service took too long to respond.", { status: 504, model, cause: err })
          : toServiceError(err, model);
        const status = err?.status ?? lastErr.upstreamStatus ?? "n/a";

        if (lastErr.code === "AI_AUTH_FAILED") {
          console.error(`[Groq] authentication rejected (status ${status}, model ${model}); not trying other models`);
          throw lastErr;
        }
        if (kind === "vision" && !timedOut && (isModelNotFound(err) || isVisionCapabilityError(err))) {
          console.error(`[Groq] vision model ${model} cannot handle images (status ${status})`);
          throw new AiServiceError("AI_VISION_UNAVAILABLE", "Photo analysis is currently unavailable.", { status: 503, upstreamStatus: err?.status, model, cause: err });
        }

        if (!timedOut && isRateLimit(err) && attempt === 0) {
          const waitMs = retryDelayMs(err);
          if (Date.now() + waitMs < deadline) {
            console.warn(`[Groq] 429 on ${model}; retrying once in ${waitMs}ms`);
            // A cancelled caller should not sit out the whole wait.
            await Promise.race([sleep(waitMs), new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true }))]);
            continue;
          }
        }
        console.warn(`[Groq] ${model} failed (status ${status}, ${lastErr.code})${hasNext ? "; trying fallback model" : ""}`);
        break; // next model
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onExternalAbort);
      }
    }
    if (Date.now() >= deadline) break;
  }

  throw lastErr || new AiServiceError("AI_MODEL_UNAVAILABLE", "No AI model is currently available.", { status: 503 });
}

/** gpt-oss models spend completion tokens on reasoning; keep it short so the JSON is not truncated. */
const extraParamsFor = (model) => (/^openai\/gpt-oss/.test(model) ? { reasoning_effort: "low" } : {});

/** Throws AI_BAD_RESPONSE for a missing, empty, truncated or non-object completion. */
function parseCompletion(completion, context) {
  const choice = completion?.choices?.[0];
  if (choice?.finish_reason === "length") {
    throw new AiServiceError("AI_BAD_RESPONSE", `Response from ${context} was cut off`);
  }
  return safeParseJSON(choice?.message?.content, context);
}

/**
 * Build a service around a Groq-compatible client. `client` can be injected for tests;
 * by default a real client is created lazily (maxRetries 0 so the SDK never multiplies our retries).
 */
function createGroqService({ client, sleep, getEnv = () => env } = {}) {
  let real;
  const getClient = () => {
    if (client) return client;
    const cfg = getEnv();
    if (!cfg.GROQ_API_KEY) {
      throw new AiServiceError("AI_NOT_CONFIGURED", "The AI service is not configured.", { status: 503 });
    }
    // Our per-attempt AbortController owns the timeout; the SDK's own is only a backstop.
    if (!real) real = new Groq({ apiKey: cfg.GROQ_API_KEY, maxRetries: 0, timeout: cfg.GROQ_TIMEOUT_MS + 5000 });
    return real;
  };

  const run = (requestFn, preferred, fallbacks, { signal, kind } = {}) => {
    const cfg = getEnv();
    return callWithRetry(requestFn, preferred, fallbacks, { sleep, budgetMs: cfg.GROQ_TIMEOUT_MS * 2, timeoutMs: cfg.GROQ_TIMEOUT_MS, signal, kind });
  };

  /** One chat call in JSON mode; if the model/endpoint rejects JSON mode, retry once without it (we parse leniently anyway). */
  async function createJson(body, signal) {
    const create = getClient().chat.completions.create.bind(getClient().chat.completions);
    try {
      return await create({ ...body, response_format: { type: "json_object" } }, { signal });
    } catch (err) {
      if (!isJsonModeError(err) || signal?.aborted) throw err;
      console.warn(`[Groq] ${body.model} rejected JSON mode (status ${err?.status}); retrying once without it`);
      return create(body, { signal });
    }
  }

  /** Text JSON call. Resolves `{ data, model }`. `options.signal` cancels the in-flight request. */
  async function generateText(systemPrompt, userPrompt, { signal } = {}) {
    const cfg = getEnv();
    const { result, model } = await run(
      async (modelName, attemptSignal) => {
        const completion = await createJson(
          {
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            model: modelName,
            temperature: 0.7,
            max_tokens: 4096,
            ...extraParamsFor(modelName),
          },
          attemptSignal
        );
        return parseCompletion(completion, `Text:${modelName}`);
      },
      cfg.GROQ_TEXT_MODEL,
      cfg.GROQ_FALLBACK_MODELS,
      { signal }
    );
    return { data: result, model };
  }

  /**
   * Vision JSON call. Resolves `{ data, model }`. Only GROQ_VISION_MODEL is used (default qwen/qwen3.8-27b is
   * UNVERIFIED for image input); there is deliberately no fallback to a text-only model.
   */
  async function generateVision(systemPrompt, userPrompt, imageBase64, mimeType = "image/jpeg", { signal } = {}) {
    const cfg = getEnv();
    const { result, model } = await run(
      async (modelName, attemptSignal) => {
        const completion = await createJson(
          {
            messages: [
              { role: "system", content: systemPrompt },
              {
                role: "user",
                content: [
                  { type: "text", text: userPrompt },
                  { type: "image_url", image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
                ],
              },
            ],
            model: modelName,
            temperature: 0.7,
            max_tokens: 1000,
            ...extraParamsFor(modelName),
          },
          attemptSignal
        );
        return parseCompletion(completion, `Vision:${modelName}`);
      },
      cfg.GROQ_VISION_MODEL,
      [],
      { signal, kind: "vision" }
    );
    return { data: result, model };
  }

  /**
   * Strict structured-output call (response_format json_schema, strict:true) against ONE explicit model.
   * Resolves `{ value, model, usage }`. This route deliberately has no fallback chain: a model that cannot take
   * the schema is reported (AI_STRUCTURED_UNSUPPORTED), never swapped for a different, possibly dearer one.
   *
   *   401/403            -> AI_AUTH_FAILED at once.
   *   404, or a 400/422 about json_schema / response_format / structured outputs -> AI_STRUCTURED_UNSUPPORTED.
   *   429                -> at most ONE retry, only when the remaining time budget exceeds the retry delay; callers whose
   *                         answer is optional (the stylist's interpretation call) pass retryOnRateLimit:false and fall
   *                         back at once instead (the error carries retryAfterMs for a cooldown).
   *   timeout            -> the request is really aborted (AI_TIMEOUT). External `signal` -> AI_ABORTED.
   *   truncated / non-JSON output -> AI_BAD_RESPONSE.
   * Logs status codes and the model id only (never keys, prompts, provider bodies or model output).
   */
  async function getStructuredJson({ model, system, user, schema, schemaName = "structured_output", signal, timeoutMs, maxTokens = 1200, retryOnRateLimit = true } = {}) {
    if (!model || !schema || typeof system !== "string" || typeof user !== "string") {
      throw new AiServiceError("AI_BAD_REQUEST", "Invalid structured request.", { status: 500, model });
    }
    const cfg = getEnv();
    const budget = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : cfg.GROQ_TIMEOUT_MS;
    const deadline = Date.now() + budget;
    const doSleep = sleep || defaultSleep;
    let lastErr;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) throw abortedError(model);
      const limit = deadline - Date.now();
      if (limit <= 0) break;
      const ctl = new AbortController();
      const onExternalAbort = () => ctl.abort();
      signal?.addEventListener("abort", onExternalAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctl.abort();
      }, limit);
      try {
        const aborted = new Promise((_, reject) => ctl.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
        const completion = await Promise.race([
          Promise.resolve().then(() => {
            const completions = getClient().chat.completions;
            return completions.create(
              {
                messages: [
                  { role: "system", content: system },
                  { role: "user", content: user },
                ],
                model,
                temperature: 0,
                max_tokens: maxTokens,
                response_format: { type: "json_schema", json_schema: { name: schemaName, strict: true, schema } },
                ...extraParamsFor(model),
              },
              { signal: ctl.signal }
            );
          }),
          aborted,
        ]);
        const value = parseCompletion(completion, `Structured:${model}`);
        return { value, model, usage: completion?.usage || null };
      } catch (err) {
        if (signal?.aborted) throw abortedError(model);
        if (err instanceof AiServiceError && err.code === "AI_NOT_CONFIGURED") throw err;
        if (err instanceof AiServiceError && err.code === "AI_BAD_RESPONSE") throw err; // our own parse failure: nothing to retry
        const status = err?.status ?? "n/a";
        if (timedOut) {
          lastErr = new AiServiceError("AI_TIMEOUT", "The AI service took too long to respond.", { status: 504, model, cause: err });
          console.warn(`[Groq] structured call on ${model} timed out`);
          throw lastErr;
        }
        if (isAuthFailure(err)) {
          console.error(`[Groq] authentication rejected (status ${status}, model ${model}); structured call not retried`);
          throw new AiServiceError("AI_AUTH_FAILED", GENERIC_UPSTREAM, { status: 502, upstreamStatus: err?.status, model, cause: err });
        }
        if (isStructuredUnsupported(err)) {
          console.warn(`[Groq] ${model} cannot take a strict json_schema (status ${status}); no fallback model is tried`);
          throw new AiServiceError("AI_STRUCTURED_UNSUPPORTED", "Structured output is not available for this model.", { status: 503, upstreamStatus: err?.status, model, cause: err });
        }
        if (upstreamCode(err) === "json_validate_failed" && err?.status === 400) {
          throw new AiServiceError("AI_BAD_RESPONSE", "The AI service returned output that did not match the schema.", { status: 502, upstreamStatus: 400, model, cause: err });
        }
        lastErr = toServiceError(err, model);
        if (isRateLimit(err) && attempt === 0 && retryOnRateLimit !== false) {
          const waitMs = retryDelayMs(err);
          if (Date.now() + waitMs < deadline) {
            console.warn(`[Groq] 429 on ${model} (structured); retrying once in ${waitMs}ms`);
            await Promise.race([doSleep(waitMs), new Promise((resolve) => signal?.addEventListener("abort", resolve, { once: true }))]);
            continue;
          }
        }
        console.warn(`[Groq] structured call on ${model} failed (status ${status}, ${lastErr.code})`);
        throw lastErr;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onExternalAbort);
      }
    }
    if (signal?.aborted) throw abortedError(model);
    throw lastErr || new AiServiceError("AI_TIMEOUT", "The AI service took too long to respond.", { status: 504, model });
  }

  return {
    generateText,
    generateVision,
    getStructuredJson,
    // Back-compat helpers that resolve the parsed object only. Trailing `opts` ({ signal }) is optional.
    getStyleRecommendations: async (s, u, opts) => (await generateText(s, u, opts)).data,
    analyzeImageWithVision: async (s, u, img, mime, opts) => (await generateVision(s, u, img, mime, opts)).data,
  };
}

// ── provider status (free: GET /models) ───────────────────────────────────────

const GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models";
const STATUS_TTL_MS = 10 * 60 * 1000;
const STATUS_TIMEOUT_MS = 5000;

/**
 * Cached, free availability probe. Lists models with the configured key (no generation, no cost) at most once per
 * `ttlMs`. Never throws, never logs or returns the key. Not called at import time.
 *   getGroqStatus() -> { configured, keyValid: true|false|"unknown", textModel:{id,available}, visionModel:{id,available}, checkedAt }
 * `available` is true/false when the model list was read, otherwise null (unknown).
 */
function createGroqStatusProbe({ fetchImpl, getEnv = () => env, now = () => Date.now(), ttlMs = STATUS_TTL_MS, timeoutMs = STATUS_TIMEOUT_MS } = {}) {
  let cache = null; // { fingerprint, at, value }
  let inflight = null; // { fingerprint, promise }
  const fingerprint = (key) => crypto.createHash("sha256").update(key).digest("hex");

  async function probe(cfg, key) {
    const base = {
      configured: true,
      keyValid: "unknown",
      textModel: { id: cfg.GROQ_TEXT_MODEL, available: null },
      visionModel: { id: cfg.GROQ_VISION_MODEL, available: null },
      checkedAt: new Date(now()).toISOString(),
    };
    try {
      const doFetch = fetchImpl || ((...a) => fetch(...a));
      const res = await doFetch(GROQ_MODELS_URL, {
        method: "GET",
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 401 || res.status === 403) {
        console.warn(`[Groq] status probe: key rejected (status ${res.status})`);
        return { ...base, keyValid: false };
      }
      if (!res.ok) {
        console.warn(`[Groq] status probe: unexpected status ${res.status}`);
        return base;
      }
      const body = await res.json();
      const ids = new Set((Array.isArray(body?.data) ? body.data : []).map((m) => m?.id).filter((id) => typeof id === "string"));
      return {
        ...base,
        keyValid: true,
        textModel: { id: cfg.GROQ_TEXT_MODEL, available: ids.has(cfg.GROQ_TEXT_MODEL) },
        visionModel: { id: cfg.GROQ_VISION_MODEL, available: ids.has(cfg.GROQ_VISION_MODEL) },
      };
    } catch (err) {
      console.warn(`[Groq] status probe failed (${err?.name || "Error"})`);
      return base;
    }
  }

  return async function getGroqStatus() {
    const cfg = getEnv();
    const key = cfg.GROQ_API_KEY || "";
    if (!key) {
      return {
        configured: false,
        keyValid: false,
        textModel: { id: cfg.GROQ_TEXT_MODEL, available: null },
        visionModel: { id: cfg.GROQ_VISION_MODEL, available: null },
        checkedAt: null,
      };
    }
    const fp = fingerprint(`${key}|${cfg.GROQ_TEXT_MODEL}|${cfg.GROQ_VISION_MODEL}`);
    if (cache && cache.fingerprint === fp && now() - cache.at < ttlMs) return structuredClone(cache.value);
    if (!inflight || inflight.fingerprint !== fp) {
      const p = probe(cfg, key).then((value) => {
        cache = { fingerprint: fp, at: now(), value };
        return value;
      });
      inflight = { fingerprint: fp, promise: p };
      p.finally(() => {
        if (inflight?.promise === p) inflight = null;
      });
    }
    return structuredClone(await inflight.promise);
  };
}

const getGroqStatus = createGroqStatusProbe();
const defaultService = createGroqService();

module.exports = {
  ...defaultService,
  createGroqService,
  AiServiceError,
  getGroqStatus,
  createGroqStatusProbe,
  // exported for tests
  callWithRetry,
  safeParseJSON,
  retryDelayMs,
  retryAfterMsOf,
};
