/**
 * Mirror try-on preview API client. The only Mirror code that talks to the
 * network, and only after the user presses Generate (config is metadata only).
 */
import { prepareProviderImage } from "./imageUtils.js";
import { buildOptions, isDefaultStudio, studioKeySuffix } from "./studio/categories.js";
import { studioStore } from "./studio/studioStore.js";
import { attributionHeaders } from "./attribution.js";

const API_BASE = import.meta.env.VITE_API_URL || "";

export class GenerationError extends Error {
  constructor(code, message, { statusUnknown = false, retrySameKey = false } = {}) {
    super(message);
    this.name = "GenerationError";
    this.code = code;
    this.statusUnknown = statusUnknown;
    this.retrySameKey = retrySameKey;
  }
}

/** Provider name, availability and remaining live calls. Contains no photos. */
export async function fetchMirrorConfig(signal) {
  const res = await fetch(`${API_BASE}/api/mirror/config`, { signal, cache: "no-store" });
  if (!res.ok) throw new GenerationError("config_failed", `Preview service unavailable (HTTP ${res.status}).`);
  const body = await res.json();
  return body.config;
}

/** Garment categories, photo roles and which ones the active provider can do. Metadata only. */
export async function fetchMirrorCapabilities(signal) {
  const res = await fetch(`${API_BASE}/api/mirror/capabilities`, { signal, cache: "no-store" });
  if (!res.ok) throw new GenerationError("capabilities_failed", `Garment types unavailable (HTTP ${res.status}).`);
  return res.json();
}

/**
 * Same pair + same attempt → same key, so the server never bills twice for it.
 * The garment studio adds a suffix when a category, option or extra photo is
 * in play; the plain shirt request keeps exactly its original key.
 */
export function buildRequestKey(person, garment, attempt) {
  return `${person.id}@${person.version}|${garment.id}@${garment.version}|v1#${attempt}${studioKeySuffix(studioStore.getState())}`;
}

/**
 * Add the studio fields to the payload built by MirrorFlow. With the default
 * shirt selection the payload is returned untouched. Extra photos are
 * resized here, at send time, like the person and garment photos.
 */
async function withStudio(payload) {
  const s = studioStore.getState(); // read once, synchronously
  if (isDefaultStudio(s)) return payload;
  const extraReferences = await Promise.all(
    Object.entries(s.extras).map(async ([role, photo]) => {
      const prepared = await prepareProviderImage(photo.blob, s.inputMaxEdge);
      return { role, id: photo.id, version: photo.version, image: prepared.base64 };
    }),
  );
  const out = { ...payload, category: s.category, options: buildOptions(s), extraReferences };
  if (s.category === "text_to_wear") delete out.garment; // nothing but the person photo is sent
  return out;
}

export async function requestPreview(rawPayload, { signal }) {
  const payload = await withStudio(rawPayload);
  let res;
  try {
    res = await fetch(`${API_BASE}/api/mirror/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...attributionHeaders() },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new GenerationError(
      "network",
      "Couldn't reach the Styllo server. Check that it's running, then try again.",
      { statusUnknown: true, retrySameKey: true },
    );
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || !body?.success) {
    const unknown = Boolean(body?.statusUnknown);
    throw new GenerationError(
      body?.code || "server_error",
      body?.message || `The preview service failed (HTTP ${res.status}).`,
      { statusUnknown: unknown, retrySameKey: unknown },
    );
  }
  return body;
}

/**
 * Best effort: ask the server to forget finished results when the shopper ends
 * or leaves a session (they otherwise sit in server memory for ~15 minutes).
 * Never throws and never blocks: the page may be going away (keepalive).
 * The studio adds a suffix to server-side keys, so both spellings are tried.
 */
export function discardJobs(keys) {
  const unique = [...new Set((keys || []).filter((k) => typeof k === "string" && /^[\w@|#:.-]{8,260}$/.test(k)))];
  for (const key of unique.slice(0, 20)) {
    try {
      const p = fetch(`${API_BASE}/api/mirror/jobs/${encodeURIComponent(key)}`, { method: "DELETE", keepalive: true });
      if (p && typeof p.catch === "function") p.catch(() => {});
    } catch {
      /* ignore */
    }
  }
}
