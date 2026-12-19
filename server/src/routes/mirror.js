const express = require("express");
const { getMirrorConfig, publicConfig } = require("../services/mirror/mirrorConfig");
const { MirrorError, outputSize } = require("../services/mirror/imageInput");
const { getProvider } = require("../services/mirror/providers");
const { createJobStore } = require("../services/mirror/jobStore");
const { capabilities, resolveGeneration } = require("../services/mirror/categories");
const { recordUsageEvent } = require("../services/analytics"); // M8: outcome counts only, never images or prompts
const { createMirrorMeter } = require("../services/mirror/meter"); // credit metering for attributable live calls (see meter.js for the policy)

/**
 * Mirror try-on preview API.
 *   GET    /api/mirror/config          provider, availability, remaining live calls (no secrets)
 *   GET    /api/mirror/capabilities    garment categories, photo roles, support level
 *   POST   /api/mirror/generate        one edit per confirmed person + garment pair
 *   DELETE /api/mirror/jobs/:key       forget a finished job's result
 *
 * Images are validated, sent to the provider and dropped. Nothing is saved
 * to the database or logged.
 *
 * `generate` accepts the original body ({ requestKey, person, garment,
 * consent }) unchanged, plus optional `category`, `extraReferences` and
 * `options` (see services/mirror/categories.js).
 */
function createMirrorRouter({ store = createJobStore(), configFn = getMirrorConfig, getProviderFn = getProvider, meter = createMirrorMeter() } = {}) {
  const router = express.Router();
  const gates = new Map(); // job key -> promise: serialises same-key requests so one hold/charge is made

  function gate(key, fn) {
    const prev = gates.get(key) || Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    gates.set(key, run);
    run.then(
      () => gates.get(key) === run && gates.delete(key),
      () => gates.get(key) === run && gates.delete(key),
    );
    return run;
  }

  /**
   * Metered start for an attributable live generation (the job key is already merchant-scoped).
   *   reuse (same key, job still known)  -> no new charge
   *   hold credits (idempotent per key)  -> 402 when short; 409 when the key was already charged earlier
   *   start the job; busy / failed to start / shopper already gone -> refund
   *   settle or refund when the job resolves (see meter.js policy), independent of this request
   */
  async function startMetered({ req, key, attribution, work, runOpts, liveCallCost }) {
    if (store.has(key)) return store.runOnce(key, work, runOpts);
    if (store.isBusy()) throw Object.assign(new Error("Another preview is being generated. Wait for it to finish."), { code: "busy" });
    // Per-session and per-merchant-hour caps: checked before the credit hold and any provider call (429).
    const claim = await meter.claimGeneration(attribution);
    const credits = meter.credits();
    const mctx = meter.ctx();
    const merchantId = attribution.merchantId;
    const idem = meter.holdKey(merchantId, key);
    const held = await credits.holdAiCredits(merchantId, { amount: liveCallCost, feature: "mirror_generate", refId: key.slice(0, 80), idempotencyKey: idem, note: `Mirror live generation via ${attribution.source}` }, { ctx: mctx });
    if (!held.ok) {
      await claim.release();
      throw new MirrorError("insufficient_credits", "This store has no AI credits left for live previews. Ask the store to add credits.", 402, { details: { balance: held.balance, required: held.required } });
    }
    if (held.duplicate) {
      await claim.release();
      // Charged before, but the job is gone (restart or expiry): never run a second provider call on the same charge.
      throw new MirrorError("request_key_used", "This request key was already used. Start a new preview with a new key.", 409);
    }
    const giveBack = async (reason) => {
      await claim.release();
      return credits.refundAiCredits(merchantId, idem, { reason }, { ctx: mctx }).catch((e) => console.error("[Mirror] credit refund failed:", e && e.message));
    };
    if (req.socket && req.socket.destroyed) {
      await giveBack("shopper left before the provider call");
      throw new MirrorError("cancelled", "The request was cancelled.", 499);
    }
    let started;
    try {
      started = store.runOnce(key, work, runOpts);
    } catch (err) {
      await giveBack(err.code === "busy" ? "another preview was running" : "job did not start");
      throw err;
    }
    if (started.reused) {
      await giveBack("job already existed");
      return started;
    }
    started.job.promise.then(async (job) => {
      try {
        if (job.state === "ready") await credits.settleAiCredits(merchantId, idem, {}, { ctx: mctx });
        else if (job.error && job.error.statusUnknown) await credits.settleAiCredits(merchantId, idem, { note: "unknown outcome: provider may have billed" }, { ctx: mctx });
        else await giveBack("provider call failed");
      } catch (e) {
        console.error("[Mirror] credit settlement failed:", e && e.message);
      }
    });
    return started;
  }

  router.get("/config", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ success: true, config: publicConfig(configFn(), store.liveCallsUsed()) });
  });

  router.get("/capabilities", (_req, res) => {
    res.set("Cache-Control", "no-store");
    const config = configFn();
    let provider = null;
    try {
      provider = getProviderFn(config.provider);
    } catch {
      provider = null;
    }
    const pub = publicConfig(config, store.liveCallsUsed());
    res.json({
      success: true,
      provider: pub.provider,
      providerName: pub.providerName,
      available: pub.available,
      ...capabilities(provider),
    });
  });

  router.post("/generate", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const config = configFn();
    try {
      if (!config.available) throw new MirrorError("unavailable", config.reason || "Generation is unavailable.", 503);

      const body = req.body || {};
      const { requestKey, consent } = body;
      if (typeof requestKey !== "string" || !/^[\w@|#:.-]{8,200}$/.test(requestKey)) {
        throw new MirrorError("invalid_input", "Missing or invalid request key.");
      }
      if (config.live && (consent?.accepted !== true || consent?.provider !== config.provider)) {
        throw new MirrorError("consent_required", "Confirm that the photos can be sent to the provider first.", 403);
      }
      const plan = resolveGeneration(body, config);
      // Metering: only live calls, only when the request is attributable to a merchant (see services/mirror/meter.js).
      const attribution = config.live ? await meter.attribute(req, body) : null;
      if (config.live && !attribution && meter.requireAttribution()) {
        throw new MirrorError("attribution_required", "Live previews need a store session. Start one from a store page or kiosk.", 403);
      }
      // A different garment type or option must never reuse another request's job. Attributed jobs are merchant-scoped.
      const key = (attribution ? `m:${attribution.merchantId}:` : "") + requestKey + plan.keySuffix;

      const provider = getProviderFn(config.provider);
      if (!provider.supports(plan.category)) {
        throw new MirrorError(
          "unsupported_category",
          `${config.provider === "fashn" ? "The FASHN service" : "This provider"} can't create that kind of preview. Choose Shirt, T-shirt, Trousers or Full outfit.`,
          422,
        );
      }

      // A repeated key reuses its job and costs nothing, so the cap doesn't apply.
      // A generation may make several paid calls (FASHN full_outfit makes two); the cap counts calls, not jobs.
      const liveCallCost = config.live && typeof provider.liveCallCost === "function" ? Math.max(1, provider.liveCallCost(plan.category)) : 1;
      if (config.live && !store.has(key) && store.liveCallsUsed() + liveCallCost > config.maxLiveCalls) {
        throw new MirrorError(
          "budget_exhausted",
          `The live preview limit for this server run (${config.maxLiveCalls}) has been used${liveCallCost > 1 ? `; this preview needs ${liveCallCost} provider calls` : ""}. Raise MIRROR_MAX_LIVE_CALLS and restart to allow more.`,
          429,
        );
      }

      const size = outputSize(plan.person.width, plan.person.height);
      const work = () =>
        provider.generate({
          person: plan.person,
          garment: plan.garment,
          extras: plan.extras,
          category: plan.category,
          options: plan.options,
          width: size.width,
          height: size.height,
          prompt: plan.prompt,
          config,
        });
      const runOpts = { countsAsLiveCall: config.live, liveCallCost };
      let job;
      let reused;
      let anon = null; // per-IP daily allowance for an unattributed live generation (a repeated key reuses its job and is free)
      try {
        if (attribution) {
          ({ job, reused } = await gate(key, () => startMetered({ req, key, attribution, work, runOpts, liveCallCost })));
        } else {
          if (config.live && !store.has(key)) {
            anon = meter.claimAnon(req.ip);
            if (!anon.ok) {
              throw new MirrorError("anon_daily_cap", "The daily limit of live previews for this connection has been reached. Try again tomorrow.", 429);
            }
          }
          try {
            ({ job, reused } = store.runOnce(key, work, runOpts));
          } catch (err) {
            if (anon) anon.release();
            throw err;
          }
          if (anon && reused) anon.release();
        }
      } catch (err) {
        if (err.code === "busy") throw new MirrorError("busy", err.message, 409);
        throw err;
      }

      const started = Date.now();
      const done = await job.promise;
      if (done.state === "failed") {
        if (anon && !reused && !(done.error && done.error.statusUnknown)) anon.release(); // definite failure: nothing was billed
        throw done.error;
      }

      recordUsageEvent({ type: "preview", provider: config.provider, model: config.model, durationMs: Date.now() - started, outcome: reused ? "reused" : "success" });
      return res.json({
        success: true,
        status: "ready",
        jobId: done.id,
        reused,
        image: done.result.image,
        mimeType: done.result.mimeType,
        sample: Boolean(done.result.sample),
        provider: config.provider,
        model: config.model,
        category: plan.category,
        support: plan.support,
        conceptual: plan.conceptual,
        width: size.width,
        height: size.height,
        person: { id: plan.person.id, version: plan.person.version },
        garment: plan.garment ? { id: plan.garment.id, version: plan.garment.version } : null,
        extras: plan.extras.map((e) => ({ role: e.role, id: e.id, version: e.version })),
        durationMs: Date.now() - started,
      });
    } catch (err) {
      const known = err instanceof MirrorError;
      if (!known) console.error("[Mirror] Unexpected error:", err?.message);
      recordUsageEvent({ type: "preview", provider: config.provider, model: config.model, outcome: known && err.status < 500 ? "rejected" : "failure" });
      return res.status(known ? err.status : 500).json({
        success: false,
        code: known ? err.code : "server_error",
        message: known ? err.message : "Something went wrong while generating the preview.",
        statusUnknown: Boolean(err?.statusUnknown),
        ...(known && err.details ? { details: err.details } : {}),
      });
    }
  });

  router.delete("/jobs/:key", async (req, res) => {
    // Exact key only. (Studio jobs are stored under key + suffix; the client doesn't call this.)
    store.discard(req.params.key);
    try {
      const a = configFn().live ? await meter.attribute(req, req.body || {}) : null;
      if (a) store.discard(`m:${a.merchantId}:${req.params.key}`);
    } catch {
      /* an unattributable delete only discards the plain key */
    }
    res.json({ success: true });
  });

  return router;
}

module.exports = { createMirrorRouter };
