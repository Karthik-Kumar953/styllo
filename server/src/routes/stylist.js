const express = require("express");
const { LANGUAGES, MAX_MESSAGE } = require("../services/stylist/engine");

/**
 * Conversational stylist API (M2A, hardened in M9).
 *   POST   /api/stylist/chat                 { conversationId?, clientMessageId?, message, language?, context?, scope? }
 *   GET    /api/stylist/conversations/:id    restore a conversation after a refresh (owner only, M10.1)
 *   DELETE /api/stylist/conversations/:id    clear a conversation (owner only)
 *   GET    /api/stylist/config               languages + whether the optional LLM assist is on
 *
 * Messages are never logged. Legacy engine: conversations live in memory only. Intelligence engine with
 * STYLIST_STORE=mongo (M10.1): the conversation state, including the last 12 messages (each cut to 300
 * characters) and the last 20 replies, is stored for a sliding 30 minutes, then deleted by a TTL index.
 * Photos, image data, coordinates, credentials and provider payloads are never stored. Prices,
 * stock and totals come from the catalog, not from any language model.
 *
 * Conversations belong to whoever started them: a verified user (Bearer token),
 * else an anonymous client id (`clientId` in the body), else the connection's IP.
 * A conversationId presented by someone else (or under another shop scope) is not
 * resumed; the response starts a fresh conversation and says so.
 */
// Public responses carry only a coarse AI reason: provider failure details ("auth" = key rejected,
// "timeout", "error", breaker states) stay server-side. Engine results keep the detail for tests/logs.
const PUBLIC_AI_REASONS = new Set(["ok", "not_needed", "invalid_output", "disabled"]);
// M10.1: a model answer the server rejected is reported as invalid_output; a turn that skipped the model as not_needed.
const REJECTED_MODEL_REASONS = new Set(["uncorroborated_reset", "model_unclear", "no_pending_question", "answer_out_of_range", "uncorroborated_answer"]);
function publicAiStatus(data) {
  if (!data) return data;
  let out = data;
  if (data.ai) {
    const r = data.ai.reason;
    const reason = PUBLIC_AI_REASONS.has(r) ? r : REJECTED_MODEL_REASONS.has(r) ? "invalid_output" : r === "deterministic_explicit" ? "not_needed" : "unavailable";
    out = { ...out, ai: { ...data.ai, reason } };
  }
  // M10.1 security review L4: never tell a caller WHY a presented conversation id was not resumed
  // (owner_mismatch / scope_mismatch would confirm that someone else's conversation exists).
  if (data.conversation && data.conversation.reason) out = { ...out, conversation: { ...data.conversation, reason: "not_found" } };
  return out;
}

function fail(res, status, code, message) {
  return res.status(status).json({ success: false, error: { code, message } });
}

const MAX_RATE_KEYS = 5000;
/** Drop expired windows first, then the oldest ones: a flood of new keys never resets everyone else's counter. */
function evictRateKeys(hits, now, windowMs, maxKeys) {
  for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
  for (const k of hits.keys()) {
    if (hits.size < maxKeys) break;
    hits.delete(k);
  }
}

function createRateLimiter({ windowMs = 60_000, max = 40, maxKeys = MAX_RATE_KEYS } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || "unknown";
    const entry = hits.get(key);
    if (!entry || now - entry.start > windowMs) {
      if (hits.size >= maxKeys) evictRateKeys(hits, now, windowMs, maxKeys);
      hits.delete(key); // re-insert so Map order stays oldest-first
      hits.set(key, { start: now, n: 1 });
      return next();
    }
    entry.n += 1;
    if (entry.n > max) return fail(res, 429, "rate_limited", "Too many messages. Please wait a moment and try again.");
    return next();
  };
}

let tokenService = null;
/** Verify a Bearer token with the same secret the auth routes use; anything unverifiable is simply "anonymous". */
function verifiedUserId(req) {
  const h = req.headers.authorization;
  const m = typeof h === "string" ? /^Bearer\s+(\S+)$/i.exec(h) : null;
  if (!m) return null;
  try {
    if (!tokenService) {
      const { resolveAuthSecret, createTokenService } = require("../services/auth");
      tokenService = createTokenService({ secret: resolveAuthSecret() });
    }
    const claims = tokenService.verify(m[1]);
    return claims ? String(claims.sub) : null;
  } catch {
    return null;
  }
}

const CLIENT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
function defaultResolveOwner(req) {
  const uid = verifiedUserId(req);
  if (uid) return `u:${uid}`;
  // The anonymous id travels in the JSON body (a custom header would need a CORS allow-list entry); the header is accepted too.
  const raw = req.body && typeof req.body.clientId === "string" ? req.body.clientId : typeof req.query?.clientId === "string" ? req.query.clientId : req.get("x-styllo-client");
  if (raw && CLIENT_ID_RE.test(raw)) return `a:${raw}`;
  return `ip:${req.ip || "unknown"}`;
}

const SCOPE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function cleanScope(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = {};
  if (typeof raw.merchantId === "string" && SCOPE_ID_RE.test(raw.merchantId)) out.merchantId = raw.merchantId;
  if (typeof raw.storeId === "string" && SCOPE_ID_RE.test(raw.storeId)) out.storeId = raw.storeId;
  return out.merchantId || out.storeId ? out : undefined;
}

const ANSWER_ID_RE = /^[A-Za-z0-9_:.-]{1,64}$/;
/** Optional tapped choice ({ questionId, choiceId }); anything malformed is ignored, never echoed. */
function cleanAnswer(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { questionId, choiceId } = raw;
  if (typeof questionId !== "string" || typeof choiceId !== "string") return undefined;
  if (!ANSWER_ID_RE.test(questionId) || !ANSWER_ID_RE.test(choiceId)) return undefined;
  return { questionId, choiceId };
}

/** Default engine: chosen by STYLIST_ENGINE (legacy unless set to intelligence). */
function defaultEngine() {
  return require("../services/stylist/engineFactory").createStylistEngine();
}

function createStylistRouter({ engine = defaultEngine(), rateLimit = {}, resolveOwner = defaultResolveOwner } = {}) {
  const router = express.Router();
  router.use(express.json({ limit: "128kb" }));
  const limiter = rateLimit === false ? (_q, _s, n) => n() : createRateLimiter(rateLimit);

  router.get("/config", (_req, res) => {
    res.set("Cache-Control", "no-store");
    const status = typeof engine.llm?.status === "function" ? engine.llm.status() : { available: !!engine.llm?.enabled };
    // Public: only whether smart phrasing is available. The internal reason (auth, timeout...) is never exposed here.
    res.json({ success: true, data: { languages: LANGUAGES, maxMessageLength: MAX_MESSAGE, llmAssist: !!engine.llm?.enabled, ai: { available: !!status.available } } });
  });

  router.post("/chat", limiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const { message, language, conversationId, context, clientMessageId, scope } = body;
    if (typeof message !== "string" || !message.trim()) return fail(res, 400, "invalid_message", "Message is required.");
    if (message.length > MAX_MESSAGE) return fail(res, 400, "message_too_long", `Message must be at most ${MAX_MESSAGE} characters.`);
    if (language != null && (typeof language !== "string" || !LANGUAGES.includes(language))) return fail(res, 400, "invalid_language", `Language must be one of ${LANGUAGES.join(", ")}.`);
    if (conversationId != null && typeof conversationId !== "string") return fail(res, 400, "invalid_conversation", "conversationId must be a string.");
    if (context != null && (typeof context !== "object" || Array.isArray(context))) return fail(res, 400, "invalid_context", "context must be an object.");
    // A shopper who closes the tab / cancels must not leave work running or half-applied state behind.
    const ctl = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ctl.abort(Object.assign(new Error("client_closed"), { code: "aborted" }));
    };
    res.on("close", onClose);
    try {
      const data = await engine.chat({
        conversationId,
        message: message.trim(),
        language,
        context,
        owner: resolveOwner(req),
        scope: cleanScope(scope),
        clientMessageId: typeof clientMessageId === "string" ? clientMessageId : undefined,
        answer: cleanAnswer(body.answer),
        signal: ctl.signal,
      });
      if (res.writableEnded || ctl.signal.aborted) return undefined;
      return res.json({ success: true, data: publicAiStatus(data) });
    } catch (err) {
      if (res.writableEnded || res.destroyed) return undefined;
      // No message text in the error path on purpose.
      if (err && err.code === "timeout") return fail(res, 504, "stylist_timeout", "The stylist took too long. Please try again.");
      if (err && err.code === "aborted") return undefined;
      if (err && err.code === "conversation_conflict") return fail(res, 409, "conversation_busy", "Another message for this conversation was saved first. Please send it again.");
      if (err && err.code === "store_unavailable") return fail(res, 503, "stylist_unavailable", "The stylist is temporarily unavailable. Please try again shortly.");
      return fail(res, 500, "stylist_error", "The stylist could not answer right now. Please try again.");
    } finally {
      res.off("close", onClose);
    }
  });

  // M10.1 restore after a page refresh. Same owner/scope rules as chat; an id the caller may not see gets the
  // same neutral answer as an unknown one, so this cannot be used to probe for other people's conversations.
  router.get("/conversations/:id", limiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (typeof engine.view !== "function") return res.json({ success: true, data: { found: false } });
    try {
      const scope = cleanScope({ merchantId: req.query?.merchantId, storeId: req.query?.storeId });
      const data = await engine.view(req.params.id, { owner: resolveOwner(req), scope });
      return res.json({ success: true, data: data && data.found ? data : { found: false } });
    } catch (err) {
      if (err && err.code === "store_unavailable") return fail(res, 503, "stylist_unavailable", "The stylist is temporarily unavailable. Please try again shortly.");
      return res.json({ success: true, data: { found: false } });
    }
  });

  router.delete("/conversations/:id", limiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const store = engine.store;
    try {
      // Only the owner can clear a conversation; anyone else gets the same neutral answer.
      const existing = typeof store.get === "function" ? await store.get(req.params.id) : null;
      const found = typeof store.resume === "function" ? await store.resume(req.params.id, { owner: resolveOwner(req), scope: existing?.scope || "" }) : { conv: true };
      if (found && found.conv) await store.delete(req.params.id);
    } catch (err) {
      if (err && err.code === "store_unavailable") return fail(res, 503, "stylist_unavailable", "The stylist is temporarily unavailable. Please try again shortly.");
      // Never claim a conversation was cleared when the store failed (M10.1 review finding 5).
      return fail(res, 500, "stylist_error", "Could not clear the conversation. Please try again.");
    }
    res.json({ success: true, data: { cleared: true } });
  });

  return router;
}

module.exports = { createStylistRouter, createRateLimiter };
