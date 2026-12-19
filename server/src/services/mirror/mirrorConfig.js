/**
 * Mirror (try-on preview) configuration, read from the environment on each
 * call so a restarted server picks up .env changes. Never returns secrets
 * to callers outside the server: use publicConfig() for the browser.
 */

const DEFAULT_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
const DEFAULT_MAX_LIVE_CALLS = 10;
const DEFAULT_TIMEOUT_MS = 120_000;
const PROVIDERS = ["fixture", "cloudflare", "fashn"];
const FASHN_MODEL_LABEL = "fashn-vton-1.5 (self-hosted)";
const FASHN_DEFAULT_INPUT_EDGE = 864;

/** Reference images sent to the provider: long edge at most this many pixels. */
const INPUT_MAX_EDGE = 500; // FLUX.2 on Workers AI expects inputs under 512 × 512

function intFromEnv(name, fallback, min, max) {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function getMirrorConfig() {
  const rawProvider = (process.env.MIRROR_PROVIDER || "fixture").trim().toLowerCase();
  const provider = PROVIDERS.includes(rawProvider) ? rawProvider : "fixture";
  const live = (process.env.MIRROR_LIVE_ENABLED || "").trim().toLowerCase() === "true";
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  const model = (process.env.CLOUDFLARE_IMAGE_MODEL || DEFAULT_MODEL).trim();

  let available = true;
  let reason = null;

  if (!PROVIDERS.includes(rawProvider)) {
    reason = `Unknown MIRROR_PROVIDER "${rawProvider}". Using fixture (sample) mode.`;
  }

  if (provider === "cloudflare") {
    if (!live) {
      available = false;
      reason = "Live generation is switched off. Set MIRROR_LIVE_ENABLED=true and restart the server.";
    } else if (!/^[0-9a-f]{32}$/i.test(accountId)) {
      available = false;
      reason =
        "CLOUDFLARE_ACCOUNT_ID doesn't look like a Cloudflare account ID (32 hex characters). Copy it from the Cloudflare dashboard sidebar.";
    } else if (!apiToken) {
      available = false;
      reason = "CLOUDFLARE_API_TOKEN is missing.";
    } else if (!/^@cf\/[\w.-]+\/[\w.-]+$/.test(model)) {
      available = false;
      reason = "CLOUDFLARE_IMAGE_MODEL must look like @cf/<vendor>/<model>.";
    }
  }

  // Self-hosted FASHN VTON (optional, only when MIRROR_PROVIDER=fashn).
  const fashnBaseUrl = (process.env.FASHN_BASE_URL || "").trim();
  const fashnApiKey = (process.env.FASHN_API_KEY || "").trim();
  const fashnTryOnPath = (process.env.FASHN_TRYON_PATH || "/v1/tryon").trim();
  if (provider === "fashn") {
    let validUrl = false;
    try {
      const u = new URL(fashnBaseUrl);
      validUrl = u.protocol === "http:" || u.protocol === "https:";
    } catch {
      validUrl = false;
    }
    if (!live) {
      available = false;
      reason = "Live generation is switched off. Set MIRROR_LIVE_ENABLED=true and restart the server.";
    } else if (!validUrl) {
      available = false;
      reason = "FASHN_BASE_URL must be the http(s) address of your FASHN VTON service.";
    }
  }

  return {
    provider,
    live: (provider === "cloudflare" || provider === "fashn") && live,
    available,
    reason,
    accountId,
    apiToken,
    fashnBaseUrl,
    fashnApiKey,
    fashnTryOnPath,
    model: provider === "cloudflare" ? model : provider === "fashn" ? FASHN_MODEL_LABEL : "fixture",
    maxLiveCalls: intFromEnv("MIRROR_MAX_LIVE_CALLS", DEFAULT_MAX_LIVE_CALLS, 0, 10_000),
    timeoutMs: intFromEnv("MIRROR_TIMEOUT_MS", DEFAULT_TIMEOUT_MS, 5_000, 300_000),
    inputMaxEdge: provider === "fashn" ? intFromEnv("FASHN_INPUT_MAX_EDGE", FASHN_DEFAULT_INPUT_EDGE, 256, 1536) : INPUT_MAX_EDGE,
  };
}

/** Safe subset for the browser: no account ID, no token. */
function publicConfig(config, liveCallsUsed) {
  return {
    provider: config.provider,
    providerName:
      config.provider === "cloudflare"
        ? "Cloudflare Workers AI"
        : config.provider === "fashn"
          ? "FASHN VTON (self-hosted)"
          : "Sample mode (no AI)",
    model: config.model,
    live: config.live,
    available: config.available,
    reason: config.reason,
    maxLiveCalls: config.maxLiveCalls,
    remainingLiveCalls: config.live ? Math.max(0, config.maxLiveCalls - liveCallsUsed) : null,
    timeoutMs: config.timeoutMs,
    inputMaxEdge: config.inputMaxEdge,
  };
}

module.exports = { getMirrorConfig, publicConfig, DEFAULT_MODEL, INPUT_MAX_EDGE };
