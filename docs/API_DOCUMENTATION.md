# Styllo - API documentation

Snapshot: 2026-12-19. Derived from `server/index.js` and each file in `server/src/routes/`. Where this differs from the contracts in `docs/AGENT_TASKS.md`, this document follows the code. Base URL in development: `http://localhost:3001` (the Vite dev server proxies `/api` from `http://localhost:5173`). This is a prototype API; it has not been through an independent security review (R-SEC pending) and Mongo-backed behaviour is unverified.

## 1. Conventions

### Mount order (matters)

1. `/api/v1` (public developer API; has its own CORS and per-key limits, mounted before everything else)
2. First-party CORS allowlist (`CORS_ORIGINS`, default `http://localhost:5173`)
3. `/api` rate limits (per IP, in memory): general `RATE_LIMIT_GENERAL_PER_MIN`, stricter AI limiter for POSTs to analyze/decode/trends/mirror generate/stylist, admin limiter 30/min
4. `express.json` (10 MB) for the routes below, then each router (several routers set a smaller JSON limit of their own: auth 100 kb, marketplace 20 kb, kiosk 20 kb, stylist 128 kb, merchant 2 mb, wardrobe 1 mb, suppliers 300 kb, storefront 512 kb, developer 100 kb, `/api/v1` 1 mb)
5. Unknown `/api/*` -> `404 { success:false, message, error:{ code:"NOT_FOUND" } }`

### Envelopes

| Family | Success | Failure |
|---|---|---|
| New modules (auth, merchant, marketplace, analytics, kiosk, wardrobe, suppliers, developer, storefront, `/api/v1`, stylist) | `{ "success": true, "data": ... }`; lists `data: { items, page, pageSize, total }` | `{ "success": false, "error": { "code", "message", "details"? } }` |
| Styllo 1.0 (`/api/analyze*`, decode, trends, admin) | `{ success: true, ...fields }` | `{ success:false, message, error:{ code, message, details? } }` (validation also adds `errors: []`). Codes are UPPER_SNAKE (`VALIDATION_ERROR`, `RATE_LIMITED`, `AI_NOT_CONFIGURED`, `INTERNAL_ERROR`, ...) |
| Mirror (`/api/mirror/*`) | `{ success: true, config }` / generate result fields at top level | `{ success:false, code, message, statusUnknown, details? }` |

New-module error codes (lower snake): `invalid_input` (400), `invalid_json` (400), `unauthorized` / `invalid_token` / `invalid_kiosk_token` / `invalid_api_key` (401), `forbidden` and variants such as `insufficient_scope`, `secret_key_required`, `secret_key_in_browser`, `origin_not_allowed` (403), `not_found` (404), `conflict` family such as `key_limit`, `idempotency_key_reuse`, `trial_limit`, `quote_exists`, `request_not_approved` (409), `unprocessable` family such as `session_expired` (422; the SDK context call returns 410), `payload_too_large` (413), `rate_limited` (429, with `Retry-After`), `unavailable` (503, database not connected), `server_error` (500).

### Auth header

`Authorization: Bearer <token>`. Token kinds: user token (all roles), admin token (`ADMIN_TOKEN`), kiosk token (`k1.`), developer API key (`pk_test_` / `sk_test_`). See ARCHITECTURE section 5. Responses on private routers send `Cache-Control: no-store`.

### Idempotency

Where marked "idem", send a unique `idempotencyKey` (8-128 chars of `A-Za-z0-9:._-`). A repeat with the same key and body returns the original result (HTTP 200 with `duplicate: true` where the route reports it) instead of acting twice.

### Auth legend used below

Public = none. User = any signed-in user. Customer / Owner / Staff+Owner (merchant_owner or merchant_staff) / Supplier / Admin / Kiosk / Key as named.

## 2. Health

| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/api/health` | Public | `{ status: "ok", timestamp }` |

## 3. Styllo 1.0 (`routes/analyze.js`) - mounted at `/api`

All are `POST`, public, AI-rate-limited, require `GROQ_API_KEY` (otherwise `503 AI_NOT_CONFIGURED`). Validation: `middleware/validateInput.js`.

| Path | Body | Success response | Errors |
|---|---|---|---|
| `/api/analyze` | `skinTone` (string, required), `gender` (string, required), `confidence` (number 0-1, required), `undertone?`, `mode?` (`photo` \| `live-capture`) | `{ success, sessionId, skinTone, confidence, gender, recommendations }` | 400 `VALIDATION_ERROR`; 429; 503/504 AI errors |
| `/api/analyze-text` | `prompt` (10-2000 chars) | `{ success, sessionId, recommendations }` | same |
| `/api/analyze-form` | `gender, ageRange, skinTone, undertone, occasion, budget` (strings, required), `stylePreferences?` (<= 10 strings) | `{ success, sessionId, skinTone, gender, recommendations }` | same |
| `/api/decode-outfit` | `description` (15-2000 chars), `profile?` (`skinTone, undertone, gender, budget, ageRange, occasion, stylePreferences`) | `{ success, decoded }` | same |
| `/api/decode-outfit-image` | `image` (base64 or data URL, <= 6 MB, JPEG/PNG/WebP sniffed from bytes), `profile?` | `{ success, decoded }` | 400 for non-image/too large |
| `/api/trends` | `profile?` | `{ success, season, trends }` | same |

Session summaries are saved to MongoDB best-effort (never fails the request).

## 4. Admin (`routes/admin.js`) - `/api/admin`

Auth: `Authorization: Bearer <ADMIN_TOKEN>`. `ADMIN_TOKEN` unset: production -> 503 `ADMIN_DISABLED`; development -> allowed from loopback only. ~~(loopback shortcut)~~ **M9:** the loopback shortcut applies only when `NODE_ENV` is exactly `development`; with `NODE_ENV` unset and no token the answer is 401. A placeholder token is rejected in production with a startup warning.

| Method | Path | Response |
|---|---|---|
| GET | `/api/admin/ai-status` | **M9.** Groq key/model availability from a free model-list probe (no generation), cached 10 minutes, never contains the key: `{ success, status }`; failure `500 AI_STATUS_FAILED` |
| GET | `/api/admin/stats` | Aggregated Styllo 1.0 session statistics (modes, gender, tone, undertone, styles, trends, recent coarse sessions). Needs MongoDB |

## 5. Mirror (`routes/mirror.js`) - `/api/mirror`

Auth: public. Images are validated, sent to the configured provider and dropped; nothing is stored or logged.

| Method | Path | Notes |
|---|---|---|
| GET | `/config` | `{ success, config: { provider, providerName, model, live, available, reason, maxLiveCalls, remainingLiveCalls, timeoutMs, inputMaxEdge } }`. No secrets |
| GET | `/capabilities` | `{ success, provider, providerName, available, categories: [...] }` (garment categories: `shirt, tshirt, trousers, jacket, kurta, sherwani, full_outfit, saree, lehenga, salwar, color_variation, text_to_wear`, each with `support` supported/experimental and photo roles) |
| POST | `/generate` | Body: `requestKey` (8-200 chars `[\w@|#:.-]`), `person` `{ id, version, image }`, `garment` `{ id, version, image }` (base64 JPEG prepared by Mirror, long edge <= provider input edge), `consent` `{ accepted: true, provider }` (required when live), optional `category`, `extraReferences`, `options`. Success: `{ success, status:"ready", jobId, reused, image (base64), mimeType, sample, provider, model, category, support, conceptual, width, height, person, garment, extras, durationMs }`. Errors: `invalid_input` 400, `consent_required` 403, `unsupported_category` 422, `busy` 409, `budget_exhausted` 429, `unavailable` 503, provider errors with `statusUnknown` |
| DELETE | `/jobs/:key` | Forget a finished job's result (exact key). `{ success: true }` |

## 6. Stylist (`routes/stylist.js`) - `/api/stylist`

Auth: public. Rate limit 40/min/IP. Messages are processed in memory, not logged or persisted.

| Method | Path | Body / response |
|---|---|---|
| GET | `/config` | `{ success, data: { languages, maxMessageLength, llmAssist, ai: { available } } }` (**M9:** `ai.available` added; internal reasons are never exposed here) |
| POST | `/chat` | Body `{ message (non-empty, <= max), language ('en'\|'te'\|'hi', default en), conversationId?, context?: { budget?, occasion?, profile?, wardrobe? } }`. Response `data`: `{ reply, intent, constraints, needsClarification, outfits: [{ title, items: [{ productId?, name, price?, storeName?, available?, source: 'catalog'\|'wardrobe'\|'suggestion' }], total? }], actions: [{ type: 'try_on'\|'reserve'\|'compare'\|'show_stores', ... }] }`. Errors: `invalid_message`, `message_too_long`, `invalid_language`, `invalid_conversation`, `invalid_context` (400), `rate_limited` (429), `stylist_error` (500) |
| DELETE | `/conversations/:id` | `{ success, data: { cleared: true } }` |

## 7. Auth (`routes/auth.js`) - `/api/auth`

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| POST | `/register` | Public (20/h/IP) | `{ name, email, password, accountType: 'customer'\|'merchant', businessName? }` | 201 `{ token, user }` (merchant sign-up creates the merchant and owner) |
| POST | `/login` | Public (5 failed attempts per email+IP per 15 min) | `{ email, password }` | `{ token, user }`; 401 `invalid_credentials`; 429 |
| GET | `/me` | User | | `{ user, merchant? }` |

Supplier accounts register at `POST /api/suppliers/register`, then sign in here.

## 8. Merchant (`routes/merchant.js`) - `/api/merchant`

Auth: Staff+Owner for everything; the merchant comes from the token. **Owner-only:** `PUT /profile`, `POST /stores`, `PUT /stores/:id`, `GET|POST /staff`, `DELETE /staff/:userId`, `DELETE /products/:id`. All routes return 503 until the store is reachable.

| Method | Path | Notes |
|---|---|---|
| GET / PUT | `/profile` | Business profile |
| GET / POST / PUT | `/stores`, `/stores/:id` | Address, lat/lng, hours |
| GET / POST / DELETE | `/staff`, `/staff/:userId` | Add / deactivate staff (owner) |
| GET | `/products?...` | Paged list |
| POST | `/products` | `{ name, brand, category, colors[], pattern, fabric, description, tags[], images[], status: 'draft'\|'published', variants: [{ sku, size, color, price }] }` -> 201 |
| GET / PUT / DELETE | `/products/:id` | |
| DELETE | `/products/:id/variants/:variantId` | |
| POST | `/products/import` | CSV text (`text/csv`, `text/plain`, or JSON `{ csv }`), <= 2 MB; per-row results |
| GET | `/products/export` | `text/csv` attachment |
| POST | `/drafts` | `{ imageBase64, hints? }` -> 201 editable draft; never auto-published; Groq vision only if enabled |
| GET | `/inventory?storeId&lowStock=1` | Rows `{ variantId, sku, productName, size, color, storeId, onHand, reserved, available, lowStockThreshold }` |
| POST | `/inventory/adjust` | `{ variantId, storeId, delta, reason: 'stock_in'\|'stock_out'\|'adjustment'\|'return'\|'damaged'\|'transfer_in'\|'transfer_out', note?, idempotencyKey }` (idem; never below zero; 201, or 200 if duplicate) |
| PATCH | `/inventory` | Set low-stock threshold |
| GET | `/inventory/movements?variantId&storeId` | Paged ledger |
| GET | `/reorder-suggestions?leadTimeDays=7` | |
| GET | `/reservations?status&storeId` | Paged |
| PATCH | `/reservations/:id` | `{ status: 'confirmed'\|'ready'\|'collected'\|'cancelled' }` |
| GET | `/analytics?days` | Recorded events only |

## 9. Marketplace (`routes/marketplace.js`) - `/api/marketplace`

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/stores?lat&lng&radiusKm` | Public | Paged (<= 100) |
| GET | `/stores/:id` | Public | |
| GET | `/products?q&category&color&size&minPrice&maxPrice&storeId&lat&lng&page&pageSize` | Public | Items include `{ productId, name, category, colors, priceFrom, images, demo, storeCount, nearestStore }` |
| GET | `/products/:id` | Public | Product + variants with per-store `available` |
| GET | `/products/:id/image/:index` | Public | Image bytes, cacheable 5 min |
| POST | `/reservations` | Customer | `{ variantId, storeId, qty (default 1), idempotencyKey }` -> 201 (200 if duplicate). Atomic hold, 24 h expiry. 30 attempts / 10 min |
| GET | `/reservations` | Customer | Mine |
| DELETE | `/reservations/:id` | Customer | Release |
| POST | `/events` | Optional token | `{ type: 'view'\|'try_on'\|'shortlist', productId }` -> 201; 600/min/IP |

## 10. Analytics (`routes/analytics.js`) - `/api/analytics`

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/platform?days=30` | Admin token | Platform BI (1-180 days, default 30); computed from recorded rows; marks missing data unavailable |
| GET | `/merchant?days=30&storeId=` | Staff+Owner | Tenant from token; 400 `invalid_input` if `days` invalid |

## 11. Kiosk (`routes/kiosk.js`) - `/api/kiosk`

**Staff (Staff+Owner user token):**

| Method | Path | Notes |
|---|---|---|
| POST | `/staff/sessions` | `{ storeId, label? }` -> 201 `{ kiosk, token, expiresAt }` (token lasts 12 h; max 20 active kiosks per merchant) |
| GET | `/staff/sessions` | Active kiosks |
| DELETE | `/staff/sessions/:id` | End kiosk; revokes token and open handoffs |
| GET | `/staff/trial-requests?storeId&status` | Queue (no customer data exists on a request) |
| PATCH | `/staff/trial-requests/:id` | `{ status: ready\|collected\|unavailable\|cancelled, note? }` along allowed transitions (pending -> ready/unavailable/cancelled; ready -> collected/unavailable/cancelled) |

**Kiosk device (kiosk token only; user tokens rejected):** `GET /context`, `GET /catalog?q&category&page&pageSize&ids`, `GET /lookup?code`, `GET|POST /trial-requests` (max 6 open per kiosk), `DELETE /trial-requests/:id`, `POST /handoffs` `{ items: [{ productId, variantId? }] }` (<= 8, 10 minutes, single use) -> 201, `POST /events` `{ type: 'try_on'\|'shortlist', productId }`, `POST /reset` (revokes the kiosk's unredeemed handoffs; **does not remove trial requests**), `POST /end`.

**Public:** `POST /handoffs/redeem` `{ token }` -> product references; second redemption fails; 30 attempts / 10 min / IP.

## 12. Wardrobe (`routes/wardrobe.js`) - `/api/wardrobe`

Auth: User (any role). Data is scoped by `userId` from the token. JSON limit 1 MB (item images are small JPEGs, <= 250 KB decoded).

| Group | Endpoints |
|---|---|
| Vocabulary | `GET /options` |
| Items | `GET /items?q&category&subtype&color&pattern&occasion&season&brand&favorite=1&unworn=1&collection&sort&page&pageSize` (`compact=1` omits images, for stylist context), `POST /items` (201), `GET|PUT|PATCH|DELETE /items/:id`, `POST /items/:id/wear {date?}` (201), `DELETE /items/:id/wear/:date` |
| Collections | `GET|POST /collections`, `PUT|DELETE /collections/:id` |
| Outfits | `GET|POST /outfits`, `GET /outfits/history?limit`, `PUT|DELETE /outfits/:id`, `POST /outfits/:id/wear`, `DELETE /outfits/:id/wear/:date` |
| Planner | `GET /planner?week=YYYY-MM-DD`, `PUT /planner { week, days }` |
| Insights | `GET /insights/summary|duplicates|combinations|essentials`, `POST /insights/duplicates/dismiss {a,b}`, `POST /insights/compatibility {itemId}` or `{category, subtype?, colors:[hex], pattern?}`, `POST /insights/capsule {maxItems?, occasion?, season?}`, `POST /insights/packing {days, maxItems, laundry, occasions?, tempC?, rain?}`, `POST /insights/weather {tempC?, conditions?[]}` |
| Privacy | `GET /export` (attachment `styllo-wardrobe.json`), `DELETE /data?confirm=yes` (400 without `confirm=yes`) |

## 13. Suppliers (`routes/suppliers.js`) - `/api/suppliers`

Roles: `supplier` (own data only, `/me/*`), merchant owner/staff (tenant-scoped). Nothing places an external order: every transition is an explicit call by a signed-in user.

**Public:** `POST /register` (20/h/IP; supplier account + profile; **no email verification**) -> 201 `{ token, user, profile }`.

**Supplier (`/me/*`, role supplier):** `GET|PUT /me`; `GET|POST /me/garments`, `PUT|DELETE /me/garments/:id`; same for `/me/materials`; `GET /me/rfqs`, `GET /me/rfqs/:id`, `POST /me/rfqs/:id/quote` `{ lines: [{ itemId, tiers: [{ minQty, unitPrice }], moq? }], ... }` (201; one quote per RFQ, else 409 `quote_exists`); `GET /me/quotes`, `PUT /me/quotes/:id`, `POST /me/quotes/:id/withdraw`; `GET /me/orders`, `GET /me/orders/:id`, `POST /me/orders/:id/transition {to}`, `PATCH /me/orders/:id/milestones/:key`.

**Merchant (Staff+Owner):** `GET /directory`, `GET /directory/:id`, `GET /catalog/garments|materials`; `POST|GET /rfqs` (create body: `catalogType: garment|material`, `title`, `items[]`, `supplierIds[]` (real accounts only), `targetDate?`, `notes?`), `GET /rfqs/:id`, `GET /rfqs/:id/comparison`, `POST /rfqs/:id/close|cancel`; `GET /requests/prefill`, `POST|GET /requests` (purchase requests: from a quote `{ rfqId, quoteId, note? }`, from reorder suggestions `{ fromSuggestions: true }`, or manual), `GET /requests/:id`, `POST /requests/:id/approve|reject` (**owner**), `POST /requests/:id/cancel`; `POST /orders` (**owner**, `{ requestId }` of an **approved** request), `GET /orders`, `GET /orders/:id`, `POST /orders/:id/transition {to}`, `POST /orders/:id/deliver`, `POST /orders/:id/stock-in {lines}`; `GET /history?supplierId&status&from&to`.

State machines: RFQ `open -> awarded | closed | cancelled`; quote `submitted -> accepted | rejected | withdrawn`; request `pending_approval -> approved | rejected | cancelled -> converted`; purchase order `draft -> sent (owner) -> accepted (supplier) -> in_production (supplier) -> shipped (supplier) -> delivered (owner/staff)`, with `cancelled` from `draft`/`sent`/`accepted` by the allowed actors (`services/suppliers/constants.js`).

## 14. Storefront (`routes/storefront.js`) - `/api/storefront` (sandbox only)

Every response carries `X-Styllo-Sandbox: true`. No real payment is taken.

**Public plans:** `GET /plans` -> `{ plans, sandbox: true, notice }` (Free, Pro, Enterprise; sandbox pricing).

**Merchant admin (`/admin/*`, Staff+Owner; owner-only where noted):** `GET /admin/storefront`; `POST /admin/storefront` (owner, create `{ slug, name? }`); `PUT /admin/storefront` (owner; `published`, theme, sections, SEO, tax, shipping, business...); `GET /admin/domain`, `PUT|DELETE /admin/domain` (owner; custom domain needs a plan feature); `GET /admin/orders?status`, `GET /admin/orders/:id`, `PATCH /admin/orders/:id/status`, `POST /admin/orders/:id/refund` (idem, `{ idempotencyKey, reason?, amountPaise? }`), `GET /admin/orders/:id/invoice` (HTML); `GET /admin/plan`, `PUT /admin/plan` (owner), `GET /admin/usage`, `POST /admin/credits/topup` (owner).

**Public shopper (`/:slug/*`; tenant by slug; unpublished stores 404):** `GET /:slug`, `GET /:slug/sitemap.xml`, `GET /:slug/robots.txt`, `GET /:slug/products?...` (<= 48/page, with facets), `GET /:slug/products/:id`, `GET /:slug/cart`, `POST /:slug/cart/items {variantId, qty}`, `PATCH|DELETE /:slug/cart/items/:variantId` (cart id via `X-Cart-Id` header or HttpOnly cookie `sf_cart_<slug>`; client-sent prices are ignored), `POST /:slug/checkout` (idem; body `{ idempotencyKey, customer: { name, email, phone? }, shipping: { line1, city, state, pincode (6 digits), ... } }` -> 201 `{ order, orderToken, paymentIntent, duplicate, sandbox: true }` (200 on replay); send `orderToken` later as `X-Order-Token` or `?token=`; stock is held for `STOREFRONT_HOLD_MINUTES`), `GET /:slug/orders/:id?token=`, `POST /:slug/orders/:id/pay { card: { number, expMonth, expYear, cvc } }` (**accepts only `4242 4242 4242 4242` (succeeds) and `4000 0000 0000 0002` (declined)**; any other number -> 400 `invalid_test_card`), `POST /:slug/orders/:id/cancel`, `GET /:slug/orders/:id/invoice?token=`. Order status: `pending_payment -> paid -> packed -> shipped -> delivered`; `cancelled`, `refunded`.

## 15. Developer management (`routes/developer.js`) - `/api/developer`

Auth: **merchant_owner** only. Test mode only.

| Method | Path | Notes |
|---|---|---|
| GET | `/meta` | `{ apiVersion:"v1", scopes, publishableScopes, defaultScopes, events, limits, mode:"test" }` |
| GET / POST | `/keys` | Create `{ type: 'publishable'\|'secret', name, scopes?, allowedOrigins?, rateLimitPerMin? }` -> 201 with the **full key shown once** (`pk_test_...` / `sk_test_...`); max 20 active keys |
| PATCH / DELETE | `/keys/:id` | Update name/scopes/origins/limit; revoke |
| POST | `/keys/:id/rotate` | `{ graceSeconds? (<= 7 days) }` -> 201 new key; old key expires after the grace |
| GET | `/usage?days&keyId` | Request counts per route/status |
| GET / POST | `/webhooks` | Create `{ url, description?, events? (default ["*"]) }`; secret `whsec_...` returned on create; max 10 endpoints |
| PATCH / DELETE | `/webhooks/:id` | |
| POST | `/webhooks/:id/rotate-secret` | |
| POST | `/webhooks/:id/test` | 202 `{ eventId, deliveries }` (sends `webhook.test`) |
| GET | `/deliveries?endpointId&status` | Paged delivery log |
| POST | `/deliveries/:id/retry` | 202 |

## 16. Public developer API `/api/v1` (`createPublicApiRouter`)

Headers on every response: `Styllo-Api-Version: v1`, `Cache-Control: no-store`; CORS `Access-Control-Allow-Origin: *` (bearer tokens, no cookies) with real origin enforcement for publishable keys. A per-IP throttle runs before key lookup. Rate-limit headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `Retry-After`.

### Key types

| | Publishable `pk_test_...` | Secret `sk_test_...` |
|---|---|---|
| Use | Browser (SDK) | Server only |
| Allowed scopes | `catalog:read`, `tryon:create` | `catalog:read`, `catalog:write`, `tryon:create`, `webhooks` |
| Origin rule | If the request has an `Origin`, it must be in the key's `allowedOrigins` (or a first-party origin, or localhost in dev); else 403 `origin_not_allowed`. `POST /tryon-sessions` with a publishable key requires an `Origin` header | Rejected with 403 `secret_key_in_browser` if sent from a non-first-party browser origin |
| Catalog visibility | Published products only | `status=published` (default), `draft`, or `all` |
| Default rate limit | 120 requests/min/key (max 6000) | same |

All keys are test mode (`GET /me` returns `mode: "test"`).

### Endpoints

| Method | Path | Key / scope | Notes |
|---|---|---|---|
| GET | `/tryon-sessions/:id/context` | None (session id is the capability) | Product context for hosted Mirror; 404 unknown, 410/`session_expired` after expiry (default 900 s) |
| GET | `/me` | Any valid key | `{ keyId, type, mode, scopes, rateLimitPerMin, allowedOrigins, merchant:{ id, name } }` |
| GET | `/products?q&category&status&page&pageSize` | `catalog:read` | <= 100 per page |
| GET | `/products/:id` | `catalog:read` | |
| GET | `/variants?sku&productId&status` | `catalog:read` | <= 200 per page |
| GET | `/variants/:id` | `catalog:read` | |
| POST | `/catalog/sync` | Secret + `catalog:write` | Body `{ items: [{ sku, name?, brand?, category?, colors?, pattern?, fabric?, description?, tags?, status?, images?\|imageUrl? (http(s) URLs only), size?, color?, price? (rupees)\|pricePaise? }] }`, 1-200 items. Header `Idempotency-Key` (1-128 chars `[\w.:-]`) makes replays return the stored response with `Idempotent-Replay: true`; same key with a different body -> 409 `idempotency_key_reuse`. Response `{ summary:{ received, created, updated, unchanged, errors }, results[] }`. Emits `catalog.synced` when something changed |
| POST | `/tryon-sessions` | `tryon:create` (publishable or secret) | Body `{ productId (Styllo id or SKU), variantId?, product?: { name, brand?, category?, color?, imageUrl? } }` (external `product` used when the id is not in the catalog) -> 201 `{ sessionId (ts_...), expiresAt, expiresInSec, mirrorPath: "/mirror?session=ts_...", mirrorUrl?, product }`. Emits `tryon.session_created` |
| GET | `/usage?days` | Secret | |
| GET / POST / DELETE | `/webhooks`, `/webhooks/:id` | Secret + `webhooks` | Same shapes as the management API |

The hosted Mirror reads `?session=` and calls `GET /tryon-sessions/:id/context` to show the product being tried on; the shopper still photographs the garment and must consent before any generation.

### Webhooks

Events: `catalog.synced`, `tryon.session_created`, `webhook.test`, and `reservation.created` (emitted when a shopper creates a reservation; payload has ids, qty, status and expiry, never customer identity). Endpoints must be `https://` in production and may not resolve to private/loopback addresses (re-checked at delivery); `http://` only for localhost in development.

Delivery: `POST` JSON with headers

```
Content-Type: application/json
User-Agent: Styllo-Webhooks/1
Styllo-Timestamp: <unix seconds, fresh on every attempt>
Styllo-Signature: v1=<hex HMAC-SHA256>        (may contain several comma-separated v1=... values while a secret is rotating)
Styllo-Event-Id: evt_...
Styllo-Event-Type: <event>
Styllo-Delivery-Attempt: <n>
```

Signature = `HMAC_SHA256(secret, "<Styllo-Timestamp>.<raw request body>")`, hex-encoded, using the endpoint's `whsec_...` secret. Retries: exponential backoff from 10 s, capped at 1 h, up to 6 attempts; the retry timer lives in the server process (see MASTER_BACKLOG P1-3). Any 2xx acknowledges.

Verify in Node (use the **raw** body string, not re-serialised JSON):

```js
const crypto = require("crypto");
function verify({ secret, rawBody, timestamp, signatureHeader, toleranceSec = 300 }) {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest();
  return signatureHeader.split(",").some((part) => {
    const [ver, sig] = part.trim().split("=");
    if (ver !== "v1" || !/^[a-f0-9]{64}$/.test(sig || "")) return false;
    const given = Buffer.from(sig, "hex");
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}
```

Treat `Styllo-Event-Id` as an idempotency key on your side: the same event can be delivered more than once.

### SDK

`client/public/sdk/styllo.js` (served at `/sdk/styllo.js`): `Styllo.init({ publishableKey, apiBase?, mirrorBase?, mode?: 'modal'|'tab' })`, `Styllo.tryOn({ productId, variantId?, product? })`, `Styllo.on('ready'|'session'|'open'|'close'|'error', fn)`, `Styllo.close()`; `Styllo.tryOn` also accepts `mode: 'tab'|'modal'` per call. It rejects any key that does not start with `pk_`. Demo page: `/sdk/demo-store.html`. Portal docs: `/developers/docs`.


---

## M9 amendments (2026-12-19)

Test evidence: `docs/M9_VALIDATION.md`. Numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off). Original text above is kept; these amendments take precedence.

### Stylist (`/api/stylist`)

- `POST /chat` `data` now also carries `ai` (`{ available, used, reason }`), `replySource` and `conversation` (`{ resumed, reason? }`). Public `ai.reason` is one of `ok`, `not_needed`, `invalid_output`, `disabled`, or `unavailable`; provider detail (rejected key, timeout, breaker) is never returned.
- Conversations belong to whoever started them (verified user, else anonymous `clientId`, else IP). A `conversationId` from someone else, or under a different shop `scope`, is not resumed; a fresh conversation starts and the reply says so. Body may also carry `clientMessageId`, `scope`.
- The `reserve` action is a **confirmation-required** action only: the chat never creates a reservation. `try_on` carries the product (and variant where known) so Mirror can show it.
- Error code `rate_limited` / `RATE_LIMITED`: the client maps the server code.

### Admin

`GET /api/admin/ai-status`: see section 4. `server/scripts/smoke-providers.js` is the CLI counterpart (offline by default; `--live-free` lists Groq models and verifies the Cloudflare token; `--live-paid --i-understand-this-costs` makes two tiny paid Groq calls and was not run in M9).

### Mirror (`POST /api/mirror/generate`) metering

- Sample (fixture) results are never charged.
- Live **unattributed** requests are not charged but are capped (global `MIRROR_MAX_LIVE_CALLS` and per-IP daily `MIRROR_ANON_DAILY_PER_IP`, default 5). With `MIRROR_REQUIRE_ATTRIBUTION=1` they are refused with `403 attribution_required`.
- Live **attributed** requests carry `X-Styllo-Tryon-Session: <ts_...>` or `X-Styllo-Kiosk-Token: <k1...>` (set by `client/src/mirror/attribution.js`). The server holds store credits, settles on success and refunds on failure, idempotent per request key. `402 insufficient_credits` is returned **before** the provider is called; `409` if the key was already charged earlier.
- Caps: `DEVELOPER_TRYON_MAX_GENERATIONS` (default 3 per try-on session), `MIRROR_MERCHANT_HOURLY_CAP` (default 30). All caps and limiters are per process.

### Kiosk exit

`POST /api/kiosk/exit` and `POST /api/kiosk/end` (kiosk token) now require `{ pin }` matching the owner-provisioned PIN; they are rate limited per kiosk and the kiosk locks after 5 wrong PINs. Owner/staff endpoints (user token): `GET /staff/exit-pin` (status), `PUT /staff/exit-pin` `{ pin }` (owner), `DELETE /staff/exit-pin` (owner), `POST /staff/sessions/:id/unlock` (owner). Staff can still end a kiosk with `DELETE /staff/sessions/:id`. There is no default PIN.

### Webhooks (delivery semantics)

At-least-once: the same event can arrive more than once; dedupe on `Styllo-Event-Id` (stable across retries and identical to the body `id`). **Ordering across events is not guaranteed.** Six attempts with backoff `10 s x 2^(n-1)` capped at 1 h; pending retries are persisted and resume at server start; a lease claim prevents concurrent sending of one delivery. `reservation.created` is emitted once per reservation with ids, quantity, status and expiry only. ~~The retry timer lives in the server process~~ the timer is still per process, but state is persisted.

### Orders and reservations

- Storefront order tokens expire after 30 days. Only the invoice route accepts `?token=`; other routes need the `X-Order-Token` header.
- Merchant reservation lists show product and store names and the customer **display name only**: no email and no `customerId`.
- Online orders are recorded in merchant analytics once per transition (paid, declined, cancelled, full or partial refund; a partial refund counts money only).

### Mongo mode

Routes behind the storage gate return `503 unavailable` while Mongo is down, recover on demand, and never answer from memory. Mongo-mode list caps: stores 2000, inventory 20000, pending deliveries 5000, wardrobe 2000 per kind per user, kiosks 100.

## M10.1 amendments (2026-12-20)

Additive only: every field below is optional, and a client that ignores them keeps working. Test evidence and limits: `docs/M10_1_IMPLEMENTATION.md`; behaviour: `docs/M10_1_ARCHITECTURE.md`.

### Stylist (`/api/stylist`)

**`POST /chat` request, new optional field**

| Field | Shape | Meaning |
|---|---|---|
| `answer` | `{ questionId: string, choiceId: string }` (each `[A-Za-z0-9_:.-]{1,64}`) | A tapped choice chip. The server resolves it from the stored question without any model call. Malformed values are ignored, never echoed. Send the choice label as `message` as well. |

(`clientId`, `clientMessageId`, `scope` and `conversationId` are as in M9. `clientMessageId` makes a repeat idempotent: the first response is replayed.)

**`POST /chat` response `data`, new optional fields** (present with `STYLIST_ENGINE=intelligence`; `meta.engine` and `meta.persistence` are present in both engines)

| Field | Shape |
|---|---|
| `pendingQuestion` | `null` or `{ id, kind: 'garment'\|'look'\|'anchorColor'\|'style'\|'occasion'\|'preference', choices: [{ id, label }] }`. Labels are in the shopper's current language; no product or variant ids. A question expires after two further turns that do not answer it. |
| `proposals` | `[{ id, kind: 'preference', op: 'set'\|'add'\|'remove'\|'clear', field: 'color'\|'avoid_color'\|'material'\|'style', values: [{ raw, normalized }], status: 'proposed'\|'applied_session'\|'dismissed' }]`. `raw` is the shopper's word; `normalized` may be `null`. Accepting applies to this conversation only. |
| `outfits[i].version` | Current version number of that look. |
| `outfits[i].versions` | Highest version number so far (at most 6 versions are kept per look). |
| `comparison` | `null` or `{ lookId, from: { version, total, items: [name] }, to: { version, total, items: [name] }, added: [name], removed: [name], priceDelta }`. Whole rupees. |
| `meta.engine` | `'legacy'` or `'intelligence'`. |
| `meta.interpretation` | `'model'`, `'deterministic'` or `'ui'` (intelligence engine only). |
| `meta.persistence` | `'memory'` or `'mongo'`. |

The `try_on` action built by the intelligence engine carries `lookId`, `productId`, `variantId`, `label`, `requiresConfirmation: true`, `returnTo: '/stylist'` and `garments`. Nothing is generated or reserved by chat.

**New route: `GET /api/stylist/conversations/:id`** (anonymous callers send their client id in the `X-Styllo-Client` header, never in the URL; signed-in callers send `Authorization`. Rate-limited with the chat limiter. Since the 2026-12-20 review: a non-resumed conversation is always reported as `conversation.reason: "not_found"` in chat responses, and `DELETE /api/stylist/conversations/:id` returns 500/503 instead of `cleared: true` when the store fails.)

Restore after a refresh. Auth and scope as chat: a Bearer token, else the anonymous `clientId` (query parameter `clientId` or header `x-styllo-client`), else the IP; optional query `merchantId` and `storeId` for the shop scope. Never runs a turn and never changes state.

- Found: `{ success: true, data: { found: true, conversationId, rev, language, messages: [{ role, text }], constraints, outfits, actions, selectedOutfit, pendingQuestion, proposals, meta: { engine, persistence } } }`. `messages` are the last 12 history lines (shopper lines at most 300 characters, assistant lines at most 2,000).
- Unknown id, expired, another owner or another scope: the same neutral `{ success: true, data: { found: false } }` (no existence leak).
- `503 stylist_unavailable` while the conversation store is unavailable.

**New and changed error codes** (envelope as before)

| Status | Code | When |
|---|---|---|
| 409 | `conversation_busy` | Another message for the same conversation was saved first (revision check on the Mongo store). Nothing from this request was stored; send it again. |
| 503 | `stylist_unavailable` | The Mongo conversation store is not connected. It never falls back to memory. |

Existing codes (`invalid_message`, `message_too_long`, `invalid_language`, `invalid_conversation`, `invalid_context`, `rate_limited`, `stylist_timeout` 504, `stylist_error`) are unchanged. The chat rate limit (40 per minute per IP) applies to `POST /chat`; the restore and delete routes are covered only by the general `/api` limiter.

`DELETE /api/stylist/conversations/:id` is unchanged and now also returns 503 `stylist_unavailable` when the store is down.
