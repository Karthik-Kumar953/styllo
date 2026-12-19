/* Code samples and request presets shown in the developer docs and API tester.
   Kept as plain data so they can be unit tested and never drift from the UI. */

export const API_PREFIX = "/api/v1";

export const SCOPE_HELP = {
  "catalog:read": "Read products and variants.",
  "catalog:write": "Upsert your catalog by SKU (secret keys only).",
  "tryon:create": "Create virtual try-on sessions.",
  webhooks: "Register webhook endpoints through the API (secret keys only).",
};

export const EVENT_HELP = {
  "catalog.synced": "A catalog sync created or updated products.",
  "tryon.session_created": "A shopper started a try-on from your storefront.",
  "reservation.created": "A customer reserved an item in one of your stores.",
  "webhook.test": "Sent when you press Send test event.",
};

/** The webhook verification sample, shown verbatim in the docs. */
export const WEBHOOK_VERIFY_JS = `// Node 18+ / Express. Verify before you trust the event.
import crypto from "node:crypto";
import express from "express";

const SECRET = process.env.STYLLO_WEBHOOK_SECRET;     // whsec_...
const TOLERANCE_SEC = 300;                             // replay window
const seen = new Set();                                // use Redis/DB in production

function verify(rawBody, headers) {
  const ts = Number(headers["styllo-timestamp"]);
  const sig = String(headers["styllo-signature"] || "");
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > TOLERANCE_SEC) return false;
  const expected = crypto.createHmac("sha256", SECRET).update(ts + "." + rawBody).digest("hex");
  return sig.split(",").some((part) => {
    const [version, value = ""] = part.trim().split("=");
    if (version !== "v1" || value.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(value, "hex"), Buffer.from(expected, "hex"));
  });
}

const app = express();
// Use the RAW body: re-serialising parsed JSON changes the bytes and breaks the signature.
app.post("/styllo/webhooks", express.raw({ type: "application/json" }), (req, res) => {
  const raw = req.body.toString("utf8");
  if (!verify(raw, req.headers)) return res.sendStatus(400);
  const event = JSON.parse(raw);
  if (seen.has(event.id)) return res.sendStatus(200);  // already processed (retries reuse the id)
  seen.add(event.id);
  // handle event.type here
  res.sendStatus(200);                                  // any 2xx marks it delivered
});
app.listen(4000);`;

export const SDK_EMBED_HTML = `<script src="https://YOUR-STYLLO-HOST/sdk/styllo.js"></script>
<script>
  Styllo.init({
    publishableKey: "pk_test_...",          // safe in the browser
    apiBase: "https://YOUR-STYLLO-API-HOST" // where /api/v1 lives
  });
  Styllo.on("session", (s) => console.log("session", s.sessionId));
  Styllo.on("error", (e) => console.warn(e.code, e.message));

  document.querySelector("#try-on").addEventListener("click", () => {
    Styllo.tryOn({ productId: "SKU-123", variantId: "optional" });
  });
</script>`;

export const SYNC_BODY_EXAMPLE = {
  items: [
    { sku: "TEE-S-BLK", name: "Basic Tee", brand: "Acme", category: "tshirt", size: "S", color: "black", price: 499, images: ["https://cdn.example.com/tee.jpg"] },
    { sku: "TEE-M-BLK", name: "Basic Tee", brand: "Acme", size: "M", color: "black", price: 499 },
  ],
};

/** Presets for the API tester. `needs` says which key type makes sense. */
export const PRESETS = [
  { id: "me", label: "GET /me - who am I", method: "GET", path: "/me", needs: "any" },
  { id: "products", label: "GET /products", method: "GET", path: "/products", query: { pageSize: "5" }, needs: "catalog:read" },
  { id: "product", label: "GET /products/:id", method: "GET", path: "/products/{id}", params: ["id"], needs: "catalog:read" },
  { id: "variants", label: "GET /variants?sku=", method: "GET", path: "/variants", query: { sku: "" }, needs: "catalog:read" },
  { id: "sync", label: "POST /catalog/sync (secret key)", method: "POST", path: "/catalog/sync", body: SYNC_BODY_EXAMPLE, needs: "secret", idempotent: true },
  { id: "tryon", label: "POST /tryon-sessions", method: "POST", path: "/tryon-sessions", body: { productId: "SKU-123" }, needs: "tryon:create" },
  { id: "usage", label: "GET /usage (secret key)", method: "GET", path: "/usage", query: { days: "7" }, needs: "secret" },
];

/** Resolve `{id}` placeholders and the query string. Returns { method, url, path }. */
export function buildRequest({ base, preset, params = {}, query = {} }) {
  let path = preset.path;
  for (const name of preset.params || []) {
    const v = String(params[name] ?? "").trim();
    if (!v) throw new Error(`${name} is required for this request.`);
    path = path.replace(`{${name}}`, encodeURIComponent(v));
  }
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && String(v) !== "") qs.set(k, String(v));
  const q = qs.toString();
  const full = `${API_PREFIX}${path}${q ? `?${q}` : ""}`;
  const root = String(base || "").replace(/\/+$/, "");
  return { method: preset.method, path: full, url: `${root}${full}` };
}

/** A curl command for the same request. The key is replaced with a placeholder, never echoed. */
export function toCurl({ method, url, body, keyPlaceholder = "$STYLLO_KEY", idempotencyKey }) {
  const parts = [`curl -X ${method} '${url}'`, `  -H 'Authorization: Bearer ${keyPlaceholder}'`];
  if (idempotencyKey) parts.push(`  -H 'Idempotency-Key: ${idempotencyKey}'`);
  if (body !== undefined && method !== "GET") {
    parts.push(`  -H 'Content-Type: application/json'`);
    parts.push(`  -d '${JSON.stringify(body).replace(/'/g, "'\\''")}'`);
  }
  return parts.join(" \\\n");
}

/** Keys look like pk_test_... / sk_test_...; anything else is a typo or a user token. */
export function classifyKey(value) {
  const v = String(value || "").trim();
  if (/^pk_test_[A-Za-z0-9_-]{16,}$/.test(v)) return "publishable";
  if (/^sk_test_[A-Za-z0-9_-]{16,}$/.test(v)) return "secret";
  return null;
}

/** One origin per line (or comma separated) -> array. Server does the real validation. */
export function parseOrigins(text) {
  return [...new Set(String(text || "").split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
}
