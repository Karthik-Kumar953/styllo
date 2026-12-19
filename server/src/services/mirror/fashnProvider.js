/**
 * Optional adapter for a SELF-HOSTED FASHN VTON v1.5 service.
 * Selected only with MIRROR_PROVIDER=fashn. It never falls back to, or from,
 * another provider.
 *
 * NEEDS LIVE VERIFICATION. The public repo (github.com/fashn-AI/fashn-vton-1.5)
 * ships a Python package (`TryOnPipeline(weights_dir)(person_image=,
 * garment_image=, category=)`, categories "tops" | "bottoms" | "one-pieces")
 * and a CLI, but NO HTTP server. This adapter therefore targets a thin HTTP
 * wrapper you run next to the model, with the contract below. Adjust
 * FASHN_TRYON_PATH or the wrapper if yours differs.
 *
 *   POST {FASHN_BASE_URL}{FASHN_TRYON_PATH default /v1/tryon}
 *   Authorization: Bearer <FASHN_API_KEY>        (only when the key is set)
 *   Content-Type: application/json
 *   { "person_image":  "<base64 JPEG, no data: prefix>",
 *     "garment_image": "<base64 JPEG>",
 *     "category":      "tops" | "bottoms" }
 *   200 → JSON { "image": "<base64>" }  (also accepted: { "result": { "image" } },
 *                                        { "images": ["<base64>"] }) or a raw image/* body
 *   4xx/5xx → JSON { "message" | "error" | "detail": "..." } (optional)
 *
 * Categories: shirt/tshirt → tops; trousers → bottoms; full_outfit → tops
 * first, then bottoms applied to that result (two calls, one shared timeout).
 * Everything else is rejected as unsupported.
 */
const { MirrorError, sniffMime } = require("./imageInput");

const CATEGORY_PLAN = {
  shirt: ["tops"],
  tshirt: ["tops"],
  trousers: ["bottoms"],
  full_outfit: ["tops", "bottoms"],
};

function errorDetail(body) {
  const text = body?.message || body?.error || body?.detail || "";
  return String(typeof text === "string" ? text : "").replace(/\s+/g, " ").slice(0, 200);
}

function endpoint(config) {
  const base = String(config.fashnBaseUrl || "").replace(/\/+$/, "");
  const path = String(config.fashnTryOnPath || "/v1/tryon");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

async function callOnce({ url, headers, personB64, garmentB64, category, signal, fetchImpl }) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ person_image: personB64, garment_image: garmentB64, category }),
      signal,
    });
  } catch (err) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      throw new MirrorError(
        "provider_timeout",
        "The FASHN service didn't answer in time. It may still be working on the request, so Mirror won't retry automatically.",
        504,
        { statusUnknown: true },
      );
    }
    throw new MirrorError("provider_unreachable", "Couldn't reach the FASHN service. Check FASHN_BASE_URL and that it is running.", 502);
  }

  const contentType = res.headers?.get?.("content-type") || "";
  if (res.ok && /^image\//i.test(contentType)) {
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!sniffMime(bytes)) throw new MirrorError("provider_bad_response", "The FASHN service returned data that isn't an image.", 502);
    return bytes.toString("base64");
  }

  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }

  if (!res.ok || body?.success === false) {
    const detail = errorDetail(body);
    console.error(`[Mirror] FASHN error: HTTP ${res.status}${detail ? ` — ${detail}` : ""}`);
    if (res.status === 401 || res.status === 403) {
      throw new MirrorError("provider_auth", "The FASHN service rejected the credentials. Check FASHN_API_KEY.", 502);
    }
    if (res.status === 404) {
      throw new MirrorError("provider_not_found", "The FASHN service has no try-on endpoint at that address. Check FASHN_BASE_URL.", 502);
    }
    if (res.status === 429) {
      throw new MirrorError("provider_quota", "The FASHN service is busy or rate-limited. Try again later.", 429);
    }
    if (res.status >= 400 && res.status < 500) {
      throw new MirrorError(
        "provider_rejected",
        `The FASHN service rejected the photos${detail ? `: ${detail}` : "."} Try clearer photos.`,
        422,
      );
    }
    throw new MirrorError("provider_error", "The FASHN service had a problem generating the preview. Try again in a moment.", 502);
  }

  const image = body?.image ?? body?.result?.image ?? (Array.isArray(body?.images) ? body.images[0] : undefined);
  if (typeof image !== "string" || !image) {
    throw new MirrorError("provider_bad_response", "The FASHN service answered without an image.", 502);
  }
  if (!sniffMime(Buffer.from(image.slice(0, 64), "base64"))) {
    throw new MirrorError("provider_bad_response", "The FASHN service returned data that isn't an image.", 502);
  }
  return image;
}

const fashnProvider = {
  name: "fashn",
  supports: (category) => Object.prototype.hasOwnProperty.call(CATEGORY_PLAN, category),
  /** Paid provider calls one generation makes (full_outfit is two: tops, then bottoms). The live-call cap counts these. */
  liveCallCost: (category) => (CATEGORY_PLAN[category] || [null]).length,
  async generate({ person, garment, extras = [], category = "shirt", config, fetchImpl = fetch }) {
    const plan = CATEGORY_PLAN[category];
    if (!plan) {
      throw new MirrorError("unsupported_category", "The FASHN service handles shirts, t-shirts, trousers and full outfits only.", 422);
    }
    if (!garment) throw new MirrorError("invalid_input", "A garment photo is required.");
    const bottom = extras.find((e) => e.role === "bottom");
    if (plan.length === 2 && !bottom) throw new MirrorError("missing_reference", "A full outfit needs the bottom photo.");

    const url = endpoint(config);
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (config.fashnApiKey) headers.Authorization = `Bearer ${config.fashnApiKey}`;
    const signal = AbortSignal.timeout(config.timeoutMs);

    let personB64 = person.buffer.toString("base64");
    const garments = [garment, bottom];
    let image = null;
    for (let i = 0; i < plan.length; i++) {
      image = await callOnce({
        url,
        headers,
        personB64,
        garmentB64: garments[i].buffer.toString("base64"),
        category: plan[i],
        signal,
        fetchImpl,
      });
      personB64 = image; // the next garment goes on the previous result
    }
    return { image, mimeType: sniffMime(Buffer.from(image.slice(0, 64), "base64")), sample: false };
  },
};

module.exports = { fashnProvider, CATEGORY_PLAN };
