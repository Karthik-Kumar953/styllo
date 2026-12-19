/**
 * Small fetch wrapper for the Styllo platform API.
 *
 * Envelope: success `{ success: true, data }`, failure
 * `{ success: false, error: { code, message } }`. Every failure is thrown as
 * an ApiError with a stable `code`, a human `message` and the HTTP `status`
 * (0 when no response was received).
 */
import { getToken } from "./session.js";

const ENV_BASE =
  (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.VITE_API_URL) || "";

export class ApiError extends Error {
  constructor(code, message, { status = 0, aborted = false, details } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.aborted = aborted;
    this.details = details;
  }
}

export function isAbortError(err) {
  return Boolean(err && (err.aborted === true || err.name === "AbortError"));
}

/** Build `?a=1&b=2`, skipping undefined / null / empty values. Arrays repeat. */
export function buildQuery(query) {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      for (const v of value) if (v !== undefined && v !== null && v !== "") params.append(key, String(v));
    } else {
      params.append(key, String(value));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

function statusMessage(status) {
  if (status === 401) return "Please sign in again.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "That item wasn't found.";
  if (status === 429) return "Too many requests. Wait a moment and try again.";
  if (status >= 500) return "The Styllo server had a problem. Try again shortly.";
  return `Request failed (HTTP ${status}).`;
}

/** Turn a parsed (or missing) body + status into either data or an ApiError. */
export function mapEnvelope(status, ok, body) {
  if (ok && body && body.success === true) return { data: body.data };
  if (body && body.success === false && body.error) {
    return {
      error: new ApiError(body.error.code || `http_${status}`, body.error.message || statusMessage(status), {
        status,
        details: body.error.details,
      }),
    };
  }
  if (ok) {
    return { error: new ApiError("bad_response", "The server sent an unexpected response.", { status }) };
  }
  return { error: new ApiError(`http_${status}`, statusMessage(status), { status }) };
}

export function createApiClient({
  baseUrl = ENV_BASE,
  fetchImpl,
  getToken: tokenGetter = getToken,
  onUnauthorized,
} = {}) {
  const doFetch = (...args) => (fetchImpl || globalThis.fetch)(...args);

  async function raw(method, path, { query, body, signal, headers, timeoutMs, auth = true } = {}) {
    const url = `${baseUrl}${path}${buildQuery(query)}`;
    const h = { Accept: "application/json", ...headers };
    if (body !== undefined && !h["Content-Type"]) h["Content-Type"] = "application/json";
    const token = auth ? tokenGetter() : null;
    if (token) h.Authorization = `Bearer ${token}`;

    let controller = null;
    let timer = null;
    let abortRelay = null;
    let timedOut = false;
    let effectiveSignal = signal;
    if (timeoutMs || signal) {
      controller = new AbortController();
      effectiveSignal = controller.signal;
      if (signal) {
        if (signal.aborted) controller.abort();
        else {
          abortRelay = () => controller.abort();
          signal.addEventListener("abort", abortRelay, { once: true });
        }
      }
      if (timeoutMs) {
        timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
      }
    }

    let res;
    try {
      res = await doFetch(url, {
        method,
        headers: h,
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        signal: effectiveSignal,
      });
    } catch (err) {
      if (timedOut) throw new ApiError("timeout", "The request took too long. Try again.", { aborted: false });
      if (err?.name === "AbortError") throw new ApiError("aborted", "Request cancelled.", { aborted: true });
      throw new ApiError("network_error", "Couldn't reach the Styllo server. Check your connection and try again.");
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && abortRelay) signal.removeEventListener("abort", abortRelay);
    }
    return res;
  }

  async function request(method, path, options = {}) {
    const res = await raw(method, path, options);
    let parsed = null;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
    const { data, error } = mapEnvelope(res.status, res.ok, parsed);
    if (error) {
      if (res.status === 401 && options.auth !== false && onUnauthorized) onUnauthorized(error);
      throw error;
    }
    return data;
  }

  /** For non-envelope text responses such as CSV export. */
  async function requestText(path, options = {}) {
    const res = await raw("GET", path, { ...options, headers: { Accept: "text/csv, text/plain, */*", ...options.headers } });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      const { error } = mapEnvelope(res.status, false, parsed);
      if (res.status === 401 && onUnauthorized) onUnauthorized(error);
      throw error;
    }
    // Some servers wrap CSV in the JSON envelope; unwrap when so.
    try {
      const j = JSON.parse(text);
      if (j && j.success === true) return typeof j.data === "string" ? j.data : j.data?.csv ?? "";
    } catch {
      /* plain CSV */
    }
    return text;
  }

  return {
    request,
    requestText,
    get: (path, options) => request("GET", path, options),
    post: (path, body, options) => request("POST", path, { ...options, body: body === undefined ? {} : body }),
    put: (path, body, options) => request("PUT", path, { ...options, body: body === undefined ? {} : body }),
    patch: (path, body, options) => request("PATCH", path, { ...options, body: body === undefined ? {} : body }),
    delete: (path, options) => request("DELETE", path, options),
  };
}

let sessionExpiredHandler = null;
/** auth.jsx registers a handler that clears the session on any 401. */
export function setUnauthorizedHandler(fn) {
  sessionExpiredHandler = fn;
}

export const api = createApiClient({ onUnauthorized: (err) => sessionExpiredHandler?.(err) });

/** Unique key for idempotent writes (reservations, stock adjustments). */
export function makeIdempotencyKey(prefix = "k") {
  const c = globalThis.crypto;
  if (c?.randomUUID) return `${prefix}-${c.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
