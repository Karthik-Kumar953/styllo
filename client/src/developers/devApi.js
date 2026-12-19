import { api } from "../platform/apiClient.js";

/** Management API (merchant owner session). */
export const devApi = {
  meta: (signal) => api.get("/api/developer/meta", { signal }),
  listKeys: (signal) => api.get("/api/developer/keys", { signal }),
  createKey: (body) => api.post("/api/developer/keys", body),
  updateKey: (id, body) => api.patch(`/api/developer/keys/${id}`, body),
  rotateKey: (id, graceSeconds) => api.post(`/api/developer/keys/${id}/rotate`, { graceSeconds }),
  revokeKey: (id) => api.delete(`/api/developer/keys/${id}`),
  usage: (days, signal) => api.get("/api/developer/usage", { query: { days }, signal }),
  listWebhooks: (signal) => api.get("/api/developer/webhooks", { signal }),
  createWebhook: (body) => api.post("/api/developer/webhooks", body),
  updateWebhook: (id, body) => api.patch(`/api/developer/webhooks/${id}`, body),
  rotateWebhookSecret: (id) => api.post(`/api/developer/webhooks/${id}/rotate-secret`),
  deleteWebhook: (id) => api.delete(`/api/developer/webhooks/${id}`),
  testWebhook: (id) => api.post(`/api/developer/webhooks/${id}/test`),
  listDeliveries: (query, signal) => api.get("/api/developer/deliveries", { query, signal }),
  retryDelivery: (id) => api.post(`/api/developer/deliveries/${id}/retry`),
};

/** Default API base for the tester: the Vite env URL, else this page's origin. */
export function defaultApiBase() {
  const env = (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_API_URL) || "";
  return env || (typeof window !== "undefined" ? window.location.origin : "");
}

/**
 * Call /api/v1 directly with a key the user typed. Never stores or logs the key.
 * Resolves with { status, ms, headers, json, text } even for error statuses.
 */
export async function callPublicApi({ url, method, key, body, idempotencyKey, signal }) {
  const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  if (body !== undefined && method !== "GET") headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const started = performance.now();
  const res = await fetch(url, { method, headers, body: body !== undefined && method !== "GET" ? JSON.stringify(body) : undefined, signal });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  const pick = ["x-ratelimit-limit", "x-ratelimit-remaining", "retry-after", "idempotent-replay"];
  const h = {};
  for (const name of pick) if (res.headers.get(name) !== null) h[name] = res.headers.get(name);
  return { status: res.status, ms: Math.round(performance.now() - started), headers: h, json, text };
}
