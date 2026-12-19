const crypto = require("crypto");
const { E } = require("../commerce/errors");
const { str, int, isPlainObject } = require("../commerce/validate");
const { isId } = require("../commerce/util");
const C = require("./constants");

const RANDOM_BYTES = 24; // 192 bits of entropy per key

function generateKey(type) {
  const prefix = C.KEY_PREFIX[type];
  if (!prefix) throw new Error(`unknown key type ${type}`);
  return prefix + crypto.randomBytes(RANDOM_BYTES).toString("base64url");
}

/** Deterministic keyed hash so keys can be looked up by hash. Keys carry 192 bits of entropy, so a fast HMAC is sufficient. */
function hashKey(key, pepper) {
  if (!pepper) throw new Error("pepper required");
  return crypto.createHmac("sha256", pepper).update(String(key)).digest("hex");
}

function verifyKey(key, storedHash, pepper) {
  if (typeof key !== "string" || typeof storedHash !== "string") return false;
  const a = Buffer.from(hashKey(key, pepper), "hex");
  const b = Buffer.from(storedHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const keyType = (key) => (typeof key === "string" && key.startsWith(C.KEY_PREFIX.publishable) ? "publishable" : typeof key === "string" && key.startsWith(C.KEY_PREFIX.secret) ? "secret" : null);
const hintOf = (key) => `${key.slice(0, 8)}…${key.slice(-4)}`;

/** Normalize an origin string like https://shop.example.com (no path, no wildcard). */
function normalizeOrigin(value) {
  if (typeof value !== "string") throw E.badRequest("allowedOrigins entries must be strings.");
  const v = value.trim();
  if (v.includes("*")) throw E.badRequest("Wildcard origins are not allowed. List each origin explicitly.");
  let u;
  try {
    u = new URL(v);
  } catch {
    throw E.badRequest(`"${v}" is not a valid origin. Use a form like https://shop.example.com.`);
  }
  if (!["http:", "https:"].includes(u.protocol)) throw E.badRequest("Origins must start with http:// or https://.");
  if (u.username || u.password || (u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) {
    throw E.badRequest(`"${v}" must be an origin only (scheme, host and optional port).`);
  }
  return u.origin;
}

function normalizeOrigins(list) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list)) throw E.badRequest("allowedOrigins must be an array.");
  if (list.length > 20) throw E.badRequest("At most 20 allowed origins per key.");
  return [...new Set(list.map(normalizeOrigin))];
}

function normalizeScopes(type, scopes) {
  if (scopes === undefined) return undefined;
  if (!Array.isArray(scopes) || scopes.some((s) => typeof s !== "string")) throw E.badRequest("scopes must be an array of strings.");
  const unique = [...new Set(scopes)];
  const bad = unique.filter((s) => !C.SCOPES.includes(s));
  if (bad.length) throw E.badRequest(`Unknown scope: ${bad.join(", ")}. Valid scopes: ${C.SCOPES.join(", ")}.`);
  if (type === "publishable") {
    const notAllowed = unique.filter((s) => !C.PUBLISHABLE_SCOPES.includes(s));
    if (notAllowed.length) throw E.badRequest(`Publishable keys cannot hold: ${notAllowed.join(", ")}. Use a secret key for those.`);
  }
  if (unique.length === 0) throw E.badRequest("A key needs at least one scope.");
  return unique;
}

function publicKeyView(rec, { plaintext } = {}) {
  const out = {
    id: rec._id,
    type: rec.type,
    name: rec.name,
    hint: rec.hint,
    scopes: rec.scopes,
    allowedOrigins: rec.allowedOrigins,
    rateLimitPerMin: rec.rateLimitPerMin,
    status: rec.status,
    mode: "test",
    createdAt: rec.createdAt,
    lastUsedAt: rec.lastUsedAt || null,
    expiresAt: rec.expiresAt || null,
    revokedAt: rec.revokedAt || null,
  };
  if (rec.type === "publishable" && rec.publishable) out.key = rec.publishable;
  if (plaintext) out.key = plaintext;
  return out;
}

/** True when the record can authenticate right now. */
function isUsable(rec, nowMs) {
  if (!rec) return false;
  if (rec.status === "revoked") return rec.expiresAt ? new Date(rec.expiresAt).getTime() > nowMs : false; // rotated keys keep working through their grace window
  if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= nowMs) return false;
  return true;
}

function createKeyService({ store, pepper, now = () => Date.now() }) {
  async function create(merchantId, body, { rotatedFrom } = {}) {
    if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
    const type = body.type;
    if (type !== "publishable" && type !== "secret") throw E.badRequest("type must be publishable or secret.");
    const name = str(body.name, { name: "name", max: 60, required: true });
    const scopes = normalizeScopes(type, body.scopes) || [...C.DEFAULT_SCOPES[type]];
    const allowedOrigins = normalizeOrigins(body.allowedOrigins) || [];
    const rateLimitPerMin = int(body.rateLimitPerMin, { name: "rateLimitPerMin", min: 1, max: C.MAX_RATE_LIMIT_PER_MIN }) ?? C.DEFAULT_RATE_LIMIT_PER_MIN;
    const active = (await store.listKeys(merchantId)).filter((k) => k.status === "active");
    if (active.length >= C.MAX_KEYS_PER_MERCHANT) throw E.conflict("key_limit", `You can have at most ${C.MAX_KEYS_PER_MERCHANT} active keys. Revoke one first.`);
    const key = generateKey(type);
    const rec = await store.insertKey({
      merchantId: String(merchantId),
      type,
      name,
      keyHash: hashKey(key, pepper),
      hint: hintOf(key),
      publishable: type === "publishable" ? key : undefined,
      scopes,
      allowedOrigins,
      rateLimitPerMin,
      status: "active",
      rotatedFrom,
    });
    return { key, record: publicKeyView(rec, { plaintext: key }) };
  }

  async function loadOwned(merchantId, id) {
    if (!isId(id)) throw E.notFound("API key");
    const rec = await store.getKey(id);
    if (!rec || rec.merchantId !== String(merchantId)) throw E.notFound("API key");
    return rec;
  }

  return {
    create,
    async list(merchantId) {
      return (await store.listKeys(merchantId)).map((k) => publicKeyView(k));
    },
    async update(merchantId, id, body) {
      const rec = await loadOwned(merchantId, id);
      if (rec.status !== "active") throw E.conflict("key_revoked", "A revoked key cannot be edited.");
      const patch = {};
      if (body.name !== undefined) patch.name = str(body.name, { name: "name", max: 60, required: true });
      const scopes = normalizeScopes(rec.type, body.scopes);
      if (scopes) patch.scopes = scopes;
      const origins = normalizeOrigins(body.allowedOrigins);
      if (origins) patch.allowedOrigins = origins;
      if (body.rateLimitPerMin !== undefined) patch.rateLimitPerMin = int(body.rateLimitPerMin, { name: "rateLimitPerMin", min: 1, max: C.MAX_RATE_LIMIT_PER_MIN, required: true });
      return publicKeyView(await store.updateKey(rec._id, merchantId, patch));
    },
    async revoke(merchantId, id) {
      const rec = await loadOwned(merchantId, id);
      if (rec.status === "revoked") return publicKeyView(rec);
      return publicKeyView(await store.updateKey(rec._id, merchantId, { status: "revoked", revokedAt: new Date(now()), expiresAt: undefined }));
    },
    /** New key with the same settings; the old one stops working after graceSeconds (default: immediately). */
    async rotate(merchantId, id, { graceSeconds = 0 } = {}) {
      const rec = await loadOwned(merchantId, id);
      if (rec.status !== "active") throw E.conflict("key_revoked", "A revoked key cannot be rotated.");
      const grace = int(graceSeconds, { name: "graceSeconds", min: 0, max: 7 * 24 * 3600 }) ?? 0;
      const created = await create(merchantId, { type: rec.type, name: rec.name, scopes: rec.scopes, allowedOrigins: rec.allowedOrigins, rateLimitPerMin: rec.rateLimitPerMin }, { rotatedFrom: rec._id });
      const t = now();
      await store.updateKey(rec._id, merchantId, { status: "revoked", revokedAt: new Date(t), expiresAt: grace > 0 ? new Date(t + grace * 1000) : undefined });
      return created;
    },
    /** Resolve a presented key to its record, or null. Never throws for unknown keys. */
    async authenticate(presented) {
      if (!keyType(presented) || presented.length > 120) return null;
      const rec = await store.getKeyByHash(hashKey(presented, pepper));
      if (!rec || !verifyKey(presented, rec.keyHash, pepper)) return null;
      if (!isUsable(rec, now())) return null;
      return rec;
    },
  };
}

module.exports = { generateKey, hashKey, verifyKey, keyType, hintOf, normalizeOrigin, normalizeOrigins, normalizeScopes, publicKeyView, isUsable, createKeyService };
