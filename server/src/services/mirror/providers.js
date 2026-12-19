/**
 * Image-editing providers behind one interface:
 *   generate({ person, garment, extras, category, options, width, height, prompt, config, fetchImpl })
 *     → { image, mimeType, sample }
 *   supports(category) → boolean
 * `image` is base64. Providers never log image data. There is no fallback
 * between providers: the configured one runs, or the request fails.
 */
const { MirrorError, sniffMime } = require("./imageInput");
const { TRY_ON_PROMPT } = require("./prompts");
const { fashnProvider } = require("./fashnProvider");

/** Fixture mode: no AI and no network. Returns the person photo, flagged as a sample. */
const fixtureProvider = {
  name: "fixture",
  supports: () => true,
  async generate({ person }) {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return { image: person.buffer.toString("base64"), mimeType: "image/jpeg", sample: true };
  },
};

function providerMessage(body) {
  const first = Array.isArray(body?.errors) ? body.errors[0] : null;
  const text = first?.message || body?.message || "";
  return String(text).replace(/\s+/g, " ").slice(0, 200);
}

/**
 * Multipart form for Workers AI FLUX.2: prompt, input_image_0 (person),
 * input_image_1.. (garment, then extra references), width, height.
 * For the plain shirt request this is exactly the original form.
 */
function buildCloudflareForm({ person, garment, extras = [], width, height, prompt }) {
  const form = new FormData();
  form.append("prompt", prompt);
  let i = 0;
  form.append(`input_image_${i++}`, new Blob([person.buffer], { type: "image/jpeg" }), "person.jpg");
  if (garment) form.append(`input_image_${i++}`, new Blob([garment.buffer], { type: "image/jpeg" }), "shirt.jpg");
  for (const extra of extras) {
    form.append(`input_image_${i++}`, new Blob([extra.buffer], { type: "image/jpeg" }), `${extra.role}.jpg`);
  }
  if (i > 4) throw new MirrorError("invalid_input", "Too many reference images for this provider.");
  form.append("width", String(width));
  form.append("height", String(height));
  return form;
}

/** Cloudflare Workers AI (FLUX.2 family): multipart form, base64 image in the JSON result. */
const cloudflareProvider = {
  name: "cloudflare",
  supports: () => true,
  async generate({ person, garment, extras, width, height, prompt, config, fetchImpl = fetch }) {
    const form = buildCloudflareForm({ person, garment, extras, width, height, prompt });

    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(config.accountId)}/ai/run/${config.model}`;

    let res;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.apiToken}` },
        body: form,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (err) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        throw new MirrorError(
          "provider_timeout",
          "Cloudflare didn't answer in time. It may still have processed (and billed) the request, so Mirror won't retry automatically.",
          504,
          { statusUnknown: true },
        );
      }
      throw new MirrorError("provider_unreachable", "Couldn't reach Cloudflare. Check the server's internet connection.", 502);
    }

    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }

    if (!res.ok || body?.success === false) {
      const detail = providerMessage(body);
      console.error(`[Mirror] Cloudflare error: HTTP ${res.status}${detail ? ` — ${detail}` : ""}`);
      if (res.status === 401 || res.status === 403) {
        throw new MirrorError(
          "provider_auth",
          "Cloudflare rejected the credentials. Check CLOUDFLARE_API_TOKEN (Workers AI Read and Edit permissions) and CLOUDFLARE_ACCOUNT_ID.",
          502,
        );
      }
      if (res.status === 404) {
        throw new MirrorError("provider_not_found", "Cloudflare couldn't find that account or model. Check CLOUDFLARE_ACCOUNT_ID and the model id.", 502);
      }
      if (res.status === 429) {
        throw new MirrorError("provider_quota", "Cloudflare's rate limit or daily allowance was reached. Try again later.", 429);
      }
      if (res.status >= 400 && res.status < 500) {
        throw new MirrorError(
          "provider_rejected",
          `Cloudflare rejected the photos${detail ? `: ${detail}` : "."} Try clearer photos.`,
          422,
        );
      }
      throw new MirrorError("provider_error", "Cloudflare had a problem generating the preview. Try again in a moment.", 502);
    }

    const image = body?.result?.image ?? body?.image;
    if (typeof image !== "string" || !image) {
      throw new MirrorError("provider_bad_response", "Cloudflare answered without an image.", 502);
    }
    const mimeType = sniffMime(Buffer.from(image.slice(0, 64), "base64"));
    if (!mimeType) throw new MirrorError("provider_bad_response", "Cloudflare returned data that isn't an image.", 502);
    return { image, mimeType, sample: false };
  },
};

const ADAPTERS = { fixture: fixtureProvider, cloudflare: cloudflareProvider, fashn: fashnProvider };

/** Exact lookup. An unknown name is an error, never a different provider. */
function getProvider(name) {
  const adapter = Object.prototype.hasOwnProperty.call(ADAPTERS, name) ? ADAPTERS[name] : null;
  if (!adapter) throw new MirrorError("unavailable", `Unknown image provider "${String(name).slice(0, 40)}".`, 503);
  return adapter;
}

module.exports = {
  getProvider,
  fixtureProvider,
  cloudflareProvider,
  fashnProvider,
  buildCloudflareForm,
  TRY_ON_PROMPT,
  PROVIDER_NAMES: Object.keys(ADAPTERS),
};
