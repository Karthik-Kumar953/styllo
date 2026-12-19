#!/usr/bin/env node
/**
 * Provider smoke runner. Prints sanitized status and latency only: never keys, tokens, prompts or images.
 *
 *   node scripts/smoke-providers.js                      OFFLINE (default). No network. Config presence/length
 *                                                        as booleans, model ids, and request-shape construction
 *                                                        for Groq text/vision, Cloudflare FLUX.2 klein, FASHN.
 *   node scripts/smoke-providers.js --live-free          also calls FREE endpoints only: Groq model list and
 *                                                        Cloudflare token verify. No generation, no cost.
 *   node scripts/smoke-providers.js --live-paid --i-understand-this-costs
 *                                                        one tiny Groq text call and one tiny Groq vision call
 *                                                        with a synthetic image (may count against your quota).
 *                                                        Mirror image providers are deliberately NOT exercised
 *                                                        here: use the app's Mirror screen, which has a call cap.
 *
 * Synthetic data only; no personal photos are read.
 */
const path = require("path");
const zlib = require("zlib");

const GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models";

/** Minimal valid solid-colour PNG (no files, no personal data). */
function syntheticPng(size = 16, rgb = [200, 120, 90]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function createReporter(out) {
  const results = [];
  const add = (level, name, detail = "") => {
    results.push({ level, name, detail });
    out(`${level.padEnd(4)} ${name}${detail ? ` - ${detail}` : ""}`);
  };
  return { results, pass: (n, d) => add("PASS", n, d), fail: (n, d) => add("FAIL", n, d), info: (n, d) => add("INFO", n, d), warn: (n, d) => add("WARN", n, d) };
}

const yesNo = (v) => (v ? "yes" : "no");
const len = (v) => `${String(v || "").length} chars`;

/** Offline checks: config as booleans/lengths + request shapes built with fakes (no network). */
async function offlineChecks(r, { getEnv, getMirrorConfig, services }) {
  const cfg = getEnv();

  // ── configuration (booleans / lengths only)
  r.info("groq.key", `set=${yesNo(cfg.GROQ_API_KEY)} length=${len(cfg.GROQ_API_KEY)} gsk_prefix=${yesNo(String(cfg.GROQ_API_KEY).startsWith("gsk_"))}`);
  r.info("groq.models", `text=${cfg.GROQ_TEXT_MODEL} vision=${cfg.GROQ_VISION_MODEL} fallbacks=[${cfg.GROQ_FALLBACK_MODELS.join(", ")}] timeoutMs=${cfg.GROQ_TIMEOUT_MS}`);
  if (/^groq\/compound|^llama-3\.[13]-|^meta-llama\//.test(cfg.GROQ_TEXT_MODEL)) {
    r.warn("groq.text-model", "configured text model is one this project's account did not list; run with --live-free to verify");
  }
  r.info("auth", `AUTH_SECRET set=${yesNo(process.env.AUTH_SECRET)} (${len(process.env.AUTH_SECRET)}, need 32+ in production) ADMIN_TOKEN set=${yesNo(cfg.ADMIN_TOKEN)} NODE_ENV=${cfg.NODE_ENV}`);
  r.info("store", `COMMERCE_STORE=${process.env.COMMERCE_STORE || "(unset => mongo)"} MONGODB_URI set=${yesNo(process.env.MONGODB_URI)}`);

  const m = getMirrorConfig();
  r.info("mirror", `provider=${m.provider} live=${m.live} available=${m.available} model=${m.model} maxLiveCalls=${m.maxLiveCalls} timeoutMs=${m.timeoutMs}`);
  if (m.reason) r.info("mirror.reason", m.reason);
  r.info("cloudflare", `account_id valid=${yesNo(/^[0-9a-f]{32}$/i.test(m.accountId))} token set=${yesNo(m.apiToken)} (${len(m.apiToken)})`);
  r.info("fashn", `base_url set=${yesNo(m.fashnBaseUrl)} api_key set=${yesNo(m.fashnApiKey)} path=${m.fashnTryOnPath}`);

  // ── Groq request shapes, built by the real service against a recording fake client
  const png = syntheticPng();
  const seen = [];
  const fake = {
    chat: {
      completions: {
        create: async (body, opts) => {
          seen.push({ body, hasSignal: !!opts?.signal });
          return { choices: [{ finish_reason: "stop", message: { content: '{"ok":true}' } }] };
        },
      },
    },
  };
  const svc = services.createGroqService({ client: fake, getEnv });
  try {
    const t = await svc.generateText("Reply with JSON.", "Say ok.");
    const b = seen[0].body;
    const okShape = t.model === cfg.GROQ_TEXT_MODEL && b.model === cfg.GROQ_TEXT_MODEL && b.response_format?.type === "json_object" && b.messages?.length === 2 && seen[0].hasSignal;
    okShape ? r.pass("shape.groq-text", `model=${b.model} json_object=yes max_tokens=${b.max_tokens} reasoning_effort=${b.reasoning_effort ?? "n/a"} abort-signal=yes`) : r.fail("shape.groq-text", "unexpected request body");
  } catch (e) {
    r.fail("shape.groq-text", e.code || e.name);
  }
  try {
    await svc.generateVision("Reply with JSON.", "Describe.", png.toString("base64"), "image/png");
    const b = seen[1].body;
    const part = b.messages?.[1]?.content?.[1];
    const okShape = b.model === cfg.GROQ_VISION_MODEL && part?.type === "image_url" && /^data:image\/png;base64,/.test(part.image_url?.url || "");
    okShape ? r.pass("shape.groq-vision", `model=${b.model} image_url=data:image/png (${png.length} bytes synthetic) text-only-fallback=none`) : r.fail("shape.groq-vision", "unexpected request body");
  } catch (e) {
    r.fail("shape.groq-vision", e.code || e.name);
  }

  // ── Cloudflare FLUX.2 klein multipart shape (synthetic images)
  try {
    const { buildCloudflareForm } = services.providers;
    const form = buildCloudflareForm({ person: { buffer: png }, garment: { buffer: png }, extras: [], width: 512, height: 512, prompt: "smoke" });
    const keys = [...form.keys()];
    const expected = ["prompt", "input_image_0", "input_image_1", "width", "height"];
    keys.join() === expected.join() ? r.pass("shape.cloudflare-flux2", `multipart fields=${keys.join(",")} model=${m.model !== "fixture" ? m.model : services.DEFAULT_MODEL}`) : r.fail("shape.cloudflare-flux2", `fields=${keys.join(",")}`);
  } catch (e) {
    r.fail("shape.cloudflare-flux2", e.message);
  }

  // ── FASHN request shape (only when configured)
  if (m.provider === "fashn" || m.fashnBaseUrl) {
    try {
      let captured;
      const fakeFetch = async (url, init) => {
        captured = { url, init };
        return new Response(JSON.stringify({ image: png.toString("base64") }), { status: 200, headers: { "content-type": "application/json" } });
      };
      const fcfg = { ...m, fashnBaseUrl: m.fashnBaseUrl || "http://fashn.invalid", timeoutMs: 5000 };
      await services.providers.fashnProvider.generate({ person: { buffer: png }, garment: { buffer: png }, category: "shirt", config: fcfg, fetchImpl: fakeFetch });
      const body = JSON.parse(captured.init.body);
      const okShape = ["person_image", "garment_image", "category"].every((k) => k in body) && captured.init.method === "POST";
      okShape ? r.pass("shape.fashn", `POST ${new URL(captured.url).pathname} json fields=${Object.keys(body).join(",")} auth-header=${yesNo(captured.init.headers.Authorization)}`) : r.fail("shape.fashn", "unexpected request");
    } catch (e) {
      r.fail("shape.fashn", e.message);
    }
  } else {
    r.info("shape.fashn", "skipped (FASHN not configured)");
  }
}

/** Free endpoints only. */
async function liveFreeChecks(r, { getEnv, getMirrorConfig, fetchImpl, services }) {
  const cfg = getEnv();
  if (!cfg.GROQ_API_KEY) {
    r.warn("live.groq-models", "skipped: GROQ_API_KEY not set");
  } else {
    const t0 = Date.now();
    const probe = services.createGroqStatusProbe({ fetchImpl, getEnv });
    const s = await probe();
    const ms = Date.now() - t0;
    const level = s.keyValid === true ? "pass" : "fail";
    r[level]("live.groq-models", `keyValid=${s.keyValid} text(${s.textModel.id}) available=${s.textModel.available} vision(${s.visionModel.id}) available=${s.visionModel.available} ${ms}ms`);
    if (s.keyValid === true && (s.textModel.available === false || s.visionModel.available === false)) {
      r.warn("live.groq-models", "a configured model is not on this account's list; set GROQ_TEXT_MODEL / GROQ_VISION_MODEL");
    }
  }

  const m = getMirrorConfig();
  if (!m.apiToken) {
    r.warn("live.cloudflare-token", "skipped: CLOUDFLARE_API_TOKEN not set");
    return;
  }
  const urls = [];
  if (/^[0-9a-f]{32}$/i.test(m.accountId)) urls.push(`https://api.cloudflare.com/client/v4/accounts/${m.accountId}/tokens/verify`);
  urls.push("https://api.cloudflare.com/client/v4/user/tokens/verify");
  const t0 = Date.now();
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${m.apiToken}` }, signal: AbortSignal.timeout(8000) });
      const body = await res.json().catch(() => null);
      const state = body?.result?.status;
      if (res.ok && state === "active") {
        r.pass("live.cloudflare-token", `status=active (${url.includes("/accounts/") ? "account" : "user"} token) ${Date.now() - t0}ms`);
        return;
      }
      if (res.status !== 401 && res.status !== 403 && res.status !== 404) {
        r.fail("live.cloudflare-token", `http=${res.status} status=${state ?? "n/a"}`);
        return;
      }
    } catch (e) {
      r.fail("live.cloudflare-token", `request failed (${e?.name || "Error"})`);
      return;
    }
  }
  r.fail("live.cloudflare-token", "token not verified as active by account or user endpoint");
}

/** Paid: tiny Groq text + vision call. Requires both flags (checked in main). */
async function livePaidChecks(r, { getEnv, services }) {
  const cfg = getEnv();
  if (!cfg.GROQ_API_KEY) return r.warn("live.paid", "skipped: GROQ_API_KEY not set");
  const svc = services.createGroqService({ getEnv });
  const png = syntheticPng(32);
  for (const [name, call] of [
    ["live.groq-text", () => svc.generateText('Reply with JSON only: {"status":"ok"}', "ping")],
    ["live.groq-vision", () => svc.generateVision('Reply with JSON only: {"color":"<dominant colour>"}', "What colour is this image?", png.toString("base64"), "image/png")],
  ]) {
    const t0 = Date.now();
    try {
      const out = await call();
      r.pass(name, `model=${out.model} keys=[${Object.keys(out.data).join(",")}] ${Date.now() - t0}ms`);
    } catch (e) {
      r.fail(name, `${e.code || e.name} http=${e.upstreamStatus ?? "n/a"} model=${e.model ?? "n/a"} ${Date.now() - t0}ms`);
    }
  }
}

async function main(argv = process.argv.slice(2), { out = console.log, fetchImpl = (...a) => fetch(...a), loadEnv = true } = {}) {
  const flags = new Set(argv);
  if (flags.has("--live-paid") && !flags.has("--i-understand-this-costs")) {
    out("Refusing: --live-paid makes billable provider calls. Re-run with --i-understand-this-costs to confirm.");
    return 2;
  }
  if (loadEnv) {
    try {
      require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
    } catch {
      /* dotenv is optional for the smoke runner */
    }
  }
  const { env } = require("../src/config/env");
  const { getMirrorConfig, DEFAULT_MODEL } = require("../src/services/mirror/mirrorConfig");
  const providers = require("../src/services/mirror/providers");
  const { createGroqService, createGroqStatusProbe } = require("../src/services/groqService");
  const ctx = { getEnv: () => env, getMirrorConfig, fetchImpl, services: { createGroqService, createGroqStatusProbe, providers, DEFAULT_MODEL } };

  const mode = flags.has("--live-paid") ? "live-paid" : flags.has("--live-free") ? "live-free" : "offline";
  out(`Styllo provider smoke (mode: ${mode}; secrets are never printed)`);
  const r = createReporter(out);
  await offlineChecks(r, ctx);
  if (flags.has("--live-free") || flags.has("--live-paid")) await liveFreeChecks(r, ctx);
  if (flags.has("--live-paid")) await livePaidChecks(r, ctx);

  const failed = r.results.filter((x) => x.level === "FAIL").length;
  out(`Done: ${r.results.filter((x) => x.level === "PASS").length} passed, ${failed} failed.`);
  return failed ? 1 : 0;
}

module.exports = { main, syntheticPng, GROQ_MODELS_URL };

if (require.main === module) {
  main().then((code) => process.exit(code), (e) => {
    console.error(`Smoke runner crashed (${e?.name || "Error"})`);
    process.exit(1);
  });
}
