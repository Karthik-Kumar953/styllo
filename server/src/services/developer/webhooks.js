/**
 * Webhook delivery semantics (keep docs/API_DOCUMENTATION.md "Webhooks" in step with this block).
 *
 *  - AT LEAST ONCE. An event can reach an endpoint more than once (a retry after a lost 2xx, a manual retry, a
 *    restart between the receiver's 2xx and our bookkeeping). Receivers must be idempotent.
 *  - EVENT ID. Every event has a stable id ("evt_..."), identical in the JSON body (`id`), the Styllo-Event-Id header
 *    and across every retry and every endpoint. Receivers dedupe on it: store processed ids (keep them at least as
 *    long as the retry window, about 1 day) and answer 2xx for ids already processed. The id is also the idempotency key.
 *  - ORDERING IS NOT GUARANTEED. Deliveries are independent; a retry of event A may arrive after event B. Use the
 *    payload's own state/timestamps (createdAt, status) rather than arrival order.
 *  - ACK. Any 2xx within the timeout (8 s) is success. Redirects are not followed. Anything else, a timeout or a
 *    network error is a failed attempt.
 *  - RETRIES. Up to 6 attempts; after failed attempt n the next one is due 10 s * 2^(n-1) later, capped at 1 h
 *    (10 s, 20 s, 40 s, 80 s, 160 s). The signature timestamp is fresh on every attempt.
 *  - PERSISTENCE. Each delivery is stored (attemptCount, nextAttemptAt, log) before it is attempted and updated after
 *    every attempt, so a restart resumes where it stopped: start() reloads pending deliveries and schedules each
 *    at its stored nextAttemptAt. Nothing is delivered while the process is down; due deliveries go out when it is back.
 *  - NON-BLOCKING. enqueue only writes delivery rows and arms timers; the HTTP request that produced the event
 *    never waits for the receiver (the caller does not await delivery, and emitWebhook never throws).
 *  - SINGLE WRITER. Inside one process a delivery is attempted by one runner at a time (in-flight guard). Across
 *    processes the store's optional claimDelivery lease provides compare-and-set (memory store: yes; the Mongo store needs
 *    a `leaseUntil` field and the equivalent findOneAndUpdate: until then run ONE instance).
 *  - SCOPE. Payloads carry ids, quantities, statuses and expiry only, never customer identity. A merchant only
 *    receives events for its own endpoints; endpoints receive only event types they subscribed to ("*" = all).
 */
const crypto = require("crypto");
const dns = require("dns").promises;
const net = require("net");
const { E } = require("../commerce/errors");
const { str, isPlainObject } = require("../commerce/validate");
const { isId } = require("../commerce/util");
const C = require("./constants");

const SIGNATURE_VERSION = "v1";
const DEFAULT_TOLERANCE_SEC = 300; // replay window
const BACKOFF_BASE_MS = 10_000;
const BACKOFF_CAP_MS = 60 * 60_000;
const DEFAULT_MAX_ATTEMPTS = 6;
const MAX_LOG_ENTRIES = 20;
const MAX_PAYLOAD_BYTES = 256 * 1024;

/* ---------- signing ---------- */

const newSecret = () => "whsec_" + crypto.randomBytes(24).toString("base64url");
const newEventId = () => "evt_" + crypto.randomBytes(12).toString("hex");

/** hex HMAC-SHA256 over `${timestampSec}.${rawBody}` */
function signPayload(secret, timestampSec, body) {
  return crypto.createHmac("sha256", secret).update(`${timestampSec}.${body}`).digest("hex");
}

function signatureHeaders({ secret, body, timestampSec, eventId, type, attempt }) {
  return {
    "Content-Type": "application/json",
    "User-Agent": "Styllo-Webhooks/1",
    "Styllo-Timestamp": String(timestampSec),
    "Styllo-Signature": `${SIGNATURE_VERSION}=${signPayload(secret, timestampSec, body)}`,
    "Styllo-Event-Id": eventId,
    "Styllo-Event-Type": type,
    "Styllo-Delivery-Attempt": String(attempt),
  };
}

/**
 * Verify a delivery. `body` must be the exact raw request body string.
 * Rejects stale or future timestamps (replay window) and bad signatures.
 * Returns { valid, reason }.
 */
function verifySignature({ secret, body, timestamp, signature, toleranceSec = DEFAULT_TOLERANCE_SEC, nowMs = Date.now() }) {
  const ts = Number(timestamp);
  if (!secret || typeof body !== "string" || !Number.isInteger(ts) || typeof signature !== "string") return { valid: false, reason: "malformed" };
  if (Math.abs(nowMs / 1000 - ts) > toleranceSec) return { valid: false, reason: "timestamp_outside_tolerance" };
  const expected = Buffer.from(signPayload(secret, ts, body), "hex");
  // The header may carry several comma-separated "v1=<hex>" values (e.g. during secret rotation).
  for (const part of signature.split(",")) {
    const [ver, sig] = part.trim().split("=");
    if (ver !== SIGNATURE_VERSION || !/^[a-f0-9]{64}$/.test(sig || "")) continue;
    const given = Buffer.from(sig, "hex");
    if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) return { valid: true };
  }
  return { valid: false, reason: "signature_mismatch" };
}

/* ---------- retry schedule ---------- */

/** Delay before the retry that follows failed attempt number `attempt` (1-based): 10s, 20s, 40s, 80s, 160s ... capped at 1h. */
function backoffMs(attempt) {
  return Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

/* ---------- URL safety ---------- */

const blocked = new net.BlockList();
for (const [addr, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.88.99.0", 24], // 6to4 relay anycast
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
]) blocked.addSubnet(addr, prefix, "ipv4");
for (const [addr, prefix] of [
  ["::", 96], // unspecified, loopback and the deprecated IPv4-compatible range
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // deprecated site-local
  ["ff00::", 8], // multicast
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // documentation
  ["64:ff9b::", 96], // NAT64: can reach any IPv4 address
  ["64:ff9b:1::", 48], // local-use NAT64
  ["2002::", 16], // 6to4
]) blocked.addSubnet(addr, prefix, "ipv6");

/** 16 bytes of an IPv6 literal (accepts `::` compression, a dotted-quad tail and a zone id), or null. */
function ipv6Bytes(ip) {
  let s = String(ip).split("%")[0].toLowerCase();
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    if (!net.isIPv4(tail[1])) return null;
    const o = tail[1].split(".").map(Number);
    s = s.slice(0, -tail[1].length) + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array(fill).fill("0"), ...rest];
  const bytes = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(groups[i] || "")) return null;
    bytes.writeUInt16BE(parseInt(groups[i], 16), i * 2);
  }
  return bytes;
}

/** True for any address that must never be a webhook target. Unparseable input counts as private. */
function isPrivateIp(ip) {
  const v = String(ip).replace(/^\[|\]$/g, "");
  if (net.isIPv4(v)) return blocked.check(v, "ipv4");
  if (net.isIPv6(v)) {
    const b = ipv6Bytes(v);
    if (!b) return true;
    // IPv4-mapped (::ffff:a.b.c.d, which URL parsing rewrites to ::ffff:xxxx:xxxx): judge the embedded IPv4 address.
    if (b.subarray(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff) return isPrivateIp(`${b[12]}.${b[13]}.${b[14]}.${b[15]}`);
    return blocked.check(v, "ipv6");
  }
  return true;
}

function isBlockedHostname(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localdomain")) return true;
  return net.isIP(h) ? isPrivateIp(h) : false;
}

/**
 * Validate and normalize an endpoint URL. Private, loopback and link-local targets are rejected in every
 * mode; `allowPrivate` (local testing only, never honoured in production) lifts that, and then plain http://
 * is accepted for localhost only.
 */
function validateEndpointUrl(value, { production = false, allowPrivate = false } = {}) {
  const raw = str(value, { name: "url", max: 500, required: true });
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw E.badRequest("url is not a valid URL.");
  }
  if (u.username || u.password) throw E.badRequest("url must not contain credentials.");
  if (u.protocol !== "https:" && u.protocol !== "http:") throw E.badRequest("url must start with https://.");
  const local = allowPrivate && !production;
  if (u.protocol === "http:") {
    if (production) throw E.badRequest("Webhook endpoints must use https:// in production.");
    if (!local || !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw E.badRequest("Webhook endpoints must use https://.");
  }
  if (!local && isBlockedHostname(u.hostname)) throw E.badRequest("Webhook endpoints cannot point at localhost or private networks.");
  u.hash = "";
  return u.toString();
}

/**
 * Resolve the host and make sure no address is private (DNS rebinding guard). Throws on failure.
 * Returns the address to connect to ({ address, family }) so the caller can pin the checked IP for the
 * request itself; the connection must not resolve the name a second time.
 */
async function resolvePublicTarget(urlString, lookup = (h) => dns.lookup(h, { all: true })) {
  const u = new URL(urlString);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error("target resolves to a private address");
    return { address: host, family: net.isIPv6(host) ? 6 : 4 };
  }
  const addrs = await lookup(host);
  if (!addrs || !addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("target resolves to a private address");
  return { address: addrs[0].address, family: addrs[0].family || (net.isIPv6(addrs[0].address) ? 6 : 4) };
}
const assertPublicTarget = resolvePublicTarget;

/** POST over http(s) with the connection pinned to an already-checked address (SNI and Host keep the hostname). */
function pinnedRequest(urlString, { method = "POST", headers, body, signal, pinnedAddress }) {
  const u = new URL(urlString);
  const mod = u.protocol === "https:" ? require("https") : require("http");
  return new Promise((resolve, reject) => {
    const req = mod.request(
      u,
      {
        method,
        headers: { ...headers, "Content-Length": Buffer.byteLength(body || "") },
        signal,
        lookup: (_host, opts, cb) => {
          const cb2 = typeof opts === "function" ? opts : cb;
          const wantsAll = typeof opts === "object" && opts && opts.all;
          if (wantsAll) cb2(null, [{ address: pinnedAddress.address, family: pinnedAddress.family }]);
          else cb2(null, pinnedAddress.address, pinnedAddress.family);
        },
      },
      (res) => {
        res.destroy();
        resolve({ status: res.statusCode, body: null });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

/* ---------- endpoint management ---------- */

function normalizeEvents(events) {
  if (events === undefined) return ["*"];
  if (!Array.isArray(events) || events.length === 0 || events.length > 10) throw E.badRequest("events must be a non-empty array.");
  const out = [...new Set(events)];
  for (const e of out) if (e !== "*" && !C.WEBHOOK_EVENTS.includes(e)) throw E.badRequest(`Unknown event "${e}". Valid: ${C.WEBHOOK_EVENTS.join(", ")} or *.`);
  return out.includes("*") ? ["*"] : out;
}

const endpointView = (e, { withSecret = false } = {}) => ({
  id: e._id,
  url: e.url,
  description: e.description || "",
  events: e.events,
  status: e.status,
  createdAt: e.createdAt,
  ...(withSecret ? { secret: e.secret } : {}),
});

const deliveryView = (d) => ({
  id: d._id,
  endpointId: d.endpointId,
  eventId: d.eventId,
  type: d.type,
  status: d.status,
  attemptCount: d.attemptCount,
  maxAttempts: d.maxAttempts,
  nextAttemptAt: d.nextAttemptAt || null,
  payload: d.payload,
  lastStatus: d.lastStatus ?? null,
  lastError: d.lastError || "",
  deliveredAt: d.deliveredAt || null,
  createdAt: d.createdAt,
  log: d.log || [],
});

function createEndpointService({ store, production = false, allowPrivate = false }) {
  async function load(merchantId, id) {
    if (!isId(id)) throw E.notFound("Webhook endpoint");
    const e = await store.getEndpoint(id);
    if (!e || e.merchantId !== String(merchantId)) throw E.notFound("Webhook endpoint");
    return e;
  }
  return {
    async create(merchantId, body) {
      if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
      const existing = await store.listEndpoints(merchantId);
      if (existing.length >= C.MAX_ENDPOINTS_PER_MERCHANT) throw E.conflict("endpoint_limit", `At most ${C.MAX_ENDPOINTS_PER_MERCHANT} webhook endpoints.`);
      const e = await store.insertEndpoint({
        merchantId: String(merchantId),
        url: validateEndpointUrl(body.url, { production, allowPrivate }),
        description: str(body.description, { name: "description", max: 120 }) ?? "",
        events: normalizeEvents(body.events),
        secret: newSecret(),
        status: "active",
      });
      return endpointView(e, { withSecret: true });
    },
    async list(merchantId) {
      return (await store.listEndpoints(merchantId)).map((e) => endpointView(e));
    },
    async get(merchantId, id) {
      return endpointView(await load(merchantId, id));
    },
    async update(merchantId, id, body) {
      const e = await load(merchantId, id);
      const patch = {};
      if (body.url !== undefined) patch.url = validateEndpointUrl(body.url, { production, allowPrivate });
      if (body.description !== undefined) patch.description = str(body.description, { name: "description", max: 120 }) ?? "";
      if (body.events !== undefined) patch.events = normalizeEvents(body.events);
      if (body.status !== undefined) {
        if (!["active", "disabled"].includes(body.status)) throw E.badRequest("status must be active or disabled.");
        patch.status = body.status;
      }
      return endpointView(await store.updateEndpoint(e._id, merchantId, patch));
    },
    async rotateSecret(merchantId, id) {
      const e = await load(merchantId, id);
      return endpointView(await store.updateEndpoint(e._id, merchantId, { secret: newSecret() }), { withSecret: true });
    },
    async remove(merchantId, id) {
      const e = await load(merchantId, id);
      await store.deleteEndpoint(e._id, merchantId);
      return { deleted: true };
    },
    load,
  };
}

/* ---------- dispatcher (in-process queue) ---------- */

/**
 * Delivers events to subscribed endpoints. Each delivery is persisted, signed
 * with a fresh timestamp on every attempt, and retried with exponential backoff
 * up to maxAttempts. The queue lives in this process: pending deliveries are
 * reloaded from the store by start(), but nothing runs while the process is down.
 */
function createDispatcher({
  store,
  fetchImpl = (url, init) => {
    const { pinnedAddress, ...rest } = init || {};
    return pinnedAddress ? pinnedRequest(url, { ...rest, pinnedAddress }) : globalThis.fetch(url, rest);
  },
  now = () => Date.now(),
  setTimer = (fn, ms) => {
    const t = setTimeout(fn, ms);
    if (t.unref) t.unref();
    return t;
  },
  clearTimer = clearTimeout,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  timeoutMs = 8000,
  production = false,
  allowPrivate = false, // local testing only (DEVELOPER_WEBHOOK_ALLOW_PRIVATE=1); ignored in production
  lookup,
  log = console,
  pollMs = 0, // >0: also re-scan the store for due pending deliveries every pollMs (picks up rows another process wrote)
  leaseMs = timeoutMs + 5000,
} = {}) {
  const timers = new Map(); // deliveryId -> timer
  const inflight = new Set(); // deliveryIds being attempted by this dispatcher right now
  let stopped = false;
  let pollTimer = null;

  function schedule(delivery, delayMs) {
    if (stopped) return;
    const existing = timers.get(delivery._id);
    if (existing) clearTimer(existing);
    timers.set(
      delivery._id,
      setTimer(() => {
        timers.delete(delivery._id);
        attempt(delivery._id).catch((e) => log.error("[developer] webhook attempt crashed:", e && e.message));
      }, Math.max(0, delayMs)),
    );
  }

  async function attempt(deliveryId) {
    if (inflight.has(deliveryId)) return null; // another runner in this process already has it
    inflight.add(deliveryId);
    try {
      return await attemptOnce(deliveryId);
    } finally {
      inflight.delete(deliveryId);
    }
  }

  async function attemptOnce(deliveryId) {
    // Claim (compare-and-set lease) when the store supports it, so two dispatchers never send the same attempt.
    const d = typeof store.claimDelivery === "function" ? await store.claimDelivery(deliveryId, { now: new Date(now()), leaseMs }) : await store.getDelivery(deliveryId);
    if (!d || d.status !== "pending") return d;
    const endpoint = await store.getEndpoint(d.endpointId);
    const n = d.attemptCount + 1;
    const startedAt = now();
    let status = null;
    let error = "";
    if (!endpoint || endpoint.status !== "active") {
      error = "endpoint is missing or disabled";
    } else {
      const body = JSON.stringify(d.payload);
      const ts = Math.floor(startedAt / 1000);
      try {
        // Every mode: resolve, reject private addresses, then connect to exactly the address that was checked.
        const pinnedAddress = production || !allowPrivate ? await resolvePublicTarget(endpoint.url, lookup) : undefined;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
          const res = await fetchImpl(endpoint.url, {
            method: "POST",
            headers: signatureHeaders({ secret: endpoint.secret, body, timestampSec: ts, eventId: d.eventId, type: d.type, attempt: n }),
            body,
            redirect: "manual",
            signal: ctrl.signal,
            ...(pinnedAddress ? { pinnedAddress } : {}),
          });
          status = res.status;
          if (res.body && res.body.cancel) res.body.cancel().catch(() => {});
          if (status < 200 || status >= 300) error = `HTTP ${status}`;
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        error = e && e.name === "AbortError" ? "timeout" : String((e && e.message) || "network error").slice(0, 200);
      }
    }
    const ok = !error;
    const entry = { attempt: n, at: new Date(startedAt).toISOString(), ok, status, error, ms: Math.max(0, now() - startedAt) };
    const logEntries = [...(d.log || []), entry].slice(-MAX_LOG_ENTRIES);
    const patch = { attemptCount: n, lastStatus: status, lastError: error, log: logEntries, nextAttemptAt: null, ...(typeof store.claimDelivery === "function" ? { leaseUntil: null } : {}) };
    if (ok) {
      patch.status = "delivered";
      patch.deliveredAt = new Date(now());
    } else if (n >= (d.maxAttempts || maxAttempts)) {
      patch.status = "failed";
    } else {
      patch.nextAttemptAt = new Date(now() + backoffMs(n));
    }
    const updated = await store.updateDelivery(d._id, patch);
    if (updated && updated.status === "pending") schedule(updated, backoffMs(n));
    return updated;
  }

  async function enqueue(merchantId, type, data, { endpointIds, force = false } = {}) {
    const endpoints = (await store.listEndpoints(merchantId)).filter(
      (e) => e.status === "active" && (force || e.events.includes("*") || e.events.includes(type)) && (!endpointIds || endpointIds.includes(e._id)),
    );
    const eventId = newEventId();
    const payload = { id: eventId, type, apiVersion: C.API_VERSION, createdAt: new Date(now()).toISOString(), data };
    if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) throw new Error("webhook payload too large");
    const deliveries = [];
    for (const e of endpoints) {
      const d = await store.insertDelivery({
        merchantId: String(merchantId),
        endpointId: e._id,
        eventId,
        type,
        payload,
        status: "pending",
        attemptCount: 0,
        maxAttempts,
        nextAttemptAt: new Date(now()),
        lastStatus: null,
        lastError: "",
        log: [],
      });
      deliveries.push(d);
      schedule(d, 0);
    }
    return { eventId, deliveries };
  }

  return {
    enqueue,
    attempt,
    /** Reset a failed (or pending) delivery to a fresh chain of attempts. */
    async retry(merchantId, deliveryId) {
      const d = isId(deliveryId) ? await store.getDelivery(deliveryId) : null;
      if (!d || d.merchantId !== String(merchantId)) throw E.notFound("Delivery");
      if (d.status === "delivered") throw E.conflict("already_delivered", "This delivery already succeeded.");
      const updated = await store.updateDelivery(d._id, { status: "pending", attemptCount: 0, nextAttemptAt: new Date(now()) });
      schedule(updated, 0);
      return updated;
    },
    /** Reload pending deliveries after a restart. */
    async start() {
      stopped = false;
      const pending = await store.listPendingDeliveries();
      for (const d of pending) schedule(d, Math.max(0, new Date(d.nextAttemptAt || 0).getTime() - now()));
      if (pollMs > 0 && !pollTimer) {
        pollTimer = setInterval(() => {
          store
            .listPendingDeliveries()
            .then((rows) => {
              for (const d of rows) {
                const due = new Date(d.nextAttemptAt || 0).getTime() <= now();
                if (due && !timers.has(d._id) && !inflight.has(d._id)) schedule(d, 0);
              }
            })
            .catch((e) => log.error("[developer] webhook poll failed:", e && e.message));
        }, pollMs);
        if (pollTimer.unref) pollTimer.unref();
      }
      return pending.length;
    },
    stop() {
      stopped = true;
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
      for (const t of timers.values()) clearTimer(t);
      timers.clear();
    },
    pendingTimers: () => timers.size,
  };
}

module.exports = {
  DEFAULT_TOLERANCE_SEC,
  DEFAULT_MAX_ATTEMPTS,
  newSecret,
  signPayload,
  signatureHeaders,
  verifySignature,
  backoffMs,
  isPrivateIp,
  validateEndpointUrl,
  assertPublicTarget,
  resolvePublicTarget,
  pinnedRequest,
  normalizeEvents,
  endpointView,
  deliveryView,
  createEndpointService,
  createDispatcher,
};
