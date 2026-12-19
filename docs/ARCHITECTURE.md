# Styllo - Architecture

Snapshot: 2026-12-19 (original text kept; **M9 amendments at the end supersede where noted**). Derived from `server/index.js`, `server/src/**`, `client/src/**`, `client/public/**` and `.env.example`. See `docs/DECISIONS.md` for why, and `docs/PROJECT_STATUS.md` for what is verified.

## 1. Overview

Single repository, two Node packages:

- `client/` - React 18 + Vite 6 + Tailwind 4 SPA (react-router 7). Heavy ML runs in the browser.
- `server/` - Express 4 API (CommonJS), Mongoose 8 for MongoDB, Groq SDK for text/vision LLM. No build step; `node index.js`.
- In production (`NODE_ENV=production`) the server also serves `client/dist` and falls back to `index.html` for non-API paths.

## 2. Component diagram

```
 BROWSER (React SPA, PWA service worker caches shell + hashed assets only)
 +-----------------------------------------------------------------------------------+
 |  /            landing         /analyze/*  Styllo 1.0 (live, upload, text, form,     |
 |                                           decode, trends)                           |
 |  /mirror      Mirror (capture, Auto, One Shot, fidelity, Studio)                    |
 |  /stylist     stylist chat + voice     /wardrobe/*   digital wardrobe               |
 |  /shop/*      marketplace              /login        auth                           |
 |  /merchant/*  merchant console         /analytics/*  BI dashboards                  |
 |  /kiosk/*     store kiosk + phone handoff    /suppliers/*  supplier network         |
 |  /developers/*  keys, webhooks, docs   /store/:slug/*  white-label storefront       |
 |  /merchant-store/*  storefront admin   /admin   legacy admin panel                  |
 |                                                                                     |
 |  ON-DEVICE ML:  face-api.js (skin tone / undertone / gender estimate, Styllo 1.0)   |
 |                 MediaPipe Pose + Face Landmarker, ONNX YOLOv8n (Mirror Auto/One Shot|
 |                 /fidelity), wardrobe colour + pattern heuristics, Web Speech (voice)|
 +---------------------------------+-------------------------------------------------+
                                   | HTTPS JSON (Bearer tokens, no cookies except
                                   | storefront cart id cookie)
 +---------------------------------v-------------------------------------------------+
 | EXPRESS API  (server/index.js)                                                     |
 |  /api/v1  public developer API (own CORS + per-key rate limit, mounted FIRST)      |
 |  cors allowlist -> /api rate limits -> json(10mb)                                  |
 |  /api/{analyze,analyze-text,analyze-form,decode-outfit,decode-outfit-image,trends} |
 |  /api/admin   /api/mirror   /api/stylist   /api/auth   /api/merchant              |
 |  /api/marketplace  /api/analytics  /api/kiosk  /api/wardrobe  /api/suppliers       |
 |  /api/developer  /api/storefront  /api/health  -> JSON 404 for unknown /api/*       |
 +--+----------------+-----------------+-------------------+-------------------+------+
    |                |                 |                   |                   |
    v                v                 v                   v                   v
 Groq (LLM)    Cloudflare Workers   FASHN wrapper      MongoDB (optional)   Webhook targets
 text+vision   AI FLUX.2 klein      (self-hosted,      Atlas/local          (merchant URLs,
 (optional)    (only when live &    unverified)        or in-memory repos   signed, https in
               consented)                                                    production)
```

Layers inside the server (commerce-style modules): `routes/*.js` (router factory, auth, validation of HTTP shape) -> `services/<module>/*Service.js` (business rules) -> repository (`memoryRepo` | `mongoRepo`) behind a `ctx`.

## 3. Data flows and privacy boundaries

### 3.1 What stays on the device

| Capability | Where it runs | What leaves the device |
|---|---|---|
| Skin tone, undertone, gender estimate (Styllo 1.0 live/upload) | face-api.js in the browser (weights fetched from a public CDN at runtime) | Only `skinTone`, `confidence`, `gender`, optional `undertone`, `mode` -> `POST /api/analyze` |
| Mirror capture, review, replace, idle wipe | `client/src/mirror/*` (no storage, no history state) | Nothing until Generate |
| Mirror Auto capture / One Shot (person + garment detection) | MediaPipe Pose + YOLOv8n ONNX in a Web Worker, models served from `/mirror-models/*` | Nothing |
| Mirror fidelity checks (CIELAB dE, pattern, regions, face blend) | Canvas + optional Face Landmarker | Nothing |
| Wardrobe photo classification and colour/pattern suggestions | `client/src/wardrobe/{classify,colorTools,patternHeuristic,photo}.js` | The item (<= 250 KB JPEG + thumb) is saved to the user's wardrobe only when they save it |
| Kiosk barcode scan | Browser (`useBarcodeScanner.js`) | Code text -> `GET /api/kiosk/lookup` |
| Voice input/readback | Web Speech API (browser/OS implementation) | Depends on the browser vendor's speech service |

### 3.2 What is sent to servers, and when

| Data | Destination | Trigger / gate |
|---|---|---|
| Person + garment JPEGs (long edge <= 500 px for Cloudflare, `FASHN_INPUT_MAX_EDGE` for FASHN) | `POST /api/mirror/generate` -> provider | User presses Generate. Server rejects with `consent_required` if the provider is live and the request lacks `consent.accepted === true` and a matching `consent.provider`. In sample mode (`MIRROR_PROVIDER=fixture`) the request goes to **your own** server only and the provider returns the person photo flagged `sample: true` |
| Outfit photo for decoding | `POST /api/decode-outfit-image` -> Groq vision | After on-screen disclosure; EXIF stripped client-side; type sniffed server-side; 6 MB cap |
| Typed description / form / profile | `/api/analyze-text`, `/api/analyze-form`, `/api/decode-outfit`, `/api/trends` -> Groq | User submits |
| Stylist messages | `POST /api/stylist/chat`; optionally Groq for intent parsing/rephrasing | Only when `GROQ_API_KEY` set and `STYLIST_LLM` is not `off`. Prices/stock/totals come from the catalog, never the LLM |
| Merchant product photo for a draft | `POST /api/merchant/drafts`; Groq vision only if `COMMERCE_DRAFT_VISION` is not `0` and a key exists | Merchant action |
| Styllo 1.0 session summary (tone, gender, occasion etc., model, duration) | MongoDB `Session` (fire-and-forget) | Only if MongoDB is reachable. No photos, no free text in the admin view |
| Mirror usage event (provider, model, duration, outcome) | Usage store (memory buffer, plus Mongo when connected) | Each generate attempt. Never images or prompts |
| Commerce events (view, try_on, shortlist, reservation, collected) | `Event` table | Marketplace and kiosk calls; no PII beyond optional `userId` |

Never stored by the server: Mirror images (validated, sent, dropped), stylist message text, raw card data (sandbox keeps only last four digits of a test card).

### 3.3 Consent gates

- Mirror live generation: `MIRROR_LIVE_ENABLED=true` plus per-request consent bound to the provider; server hard cap `MIRROR_MAX_LIVE_CALLS` per run; a repeated request key reuses the job at no cost; `busy` (409) prevents concurrent jobs.
- No silent provider fallback: `MIRROR_PROVIDER` selects exactly one of `fixture | cloudflare | fashn`; a failing provider returns an error rather than switching.
- Kiosk handoff shares **product IDs only** by default; single-use code, 10-minute TTL, max 8 items.
- Wardrobe: `GET /api/wardrobe/export` and `DELETE /api/wardrobe/data?confirm=yes`.

### 3.4 Service worker cache policy (`client/public/sw-policy.js`, `sw.js`)

Allow-list only. Cached: HTML navigations (network-first, offline fallback to cached `/`), hashed `/assets/*.{js,css,woff2}` (cache-first), `/manifest.webmanifest` and `/icons/*.{png,svg}` (stale-while-revalidate). **Never cached:** `/api/*`, non-GET, `blob:`/`data:`/non-http(s), `/mirror-models/*` (left to the HTTP cache), cross-origin requests, uploaded/captured images, `/sw.js`, `/sw-policy.js`. No `skipWaiting` on install; an update waits until the page asks.

## 4. Storage modes

| Mode | Selected by | Behaviour |
|---|---|---|
| Memory | `COMMERCE_STORE=memory` | All commerce modules (auth, merchants, catalog, inventory, reservations, marketplace, kiosk, wardrobe, suppliers, storefront, developer keys/webhooks, analytics reads) use in-process repos. `COMMERCE_DEMO_SEED=1` seeds 4 demo merchants (Hyderabad/Bengaluru), products with stock, 1 demo customer; `SUPPLIERS_DEMO_SEED=1` (or the commerce flag) seeds 5 demo supplier directory entries with no accounts. Everything is lost on restart; dev auth secret regenerates (tokens invalid) |
| Mongo | anything other than `memory` | `mongoRepo` / `mongoStore` per module (Mongoose models in `server/src/models/*`). `connectDB()` failure at start does not stop the server; routes behind `createGate` return `503 unavailable` until connected. Demo data via `node server/scripts/seed-demo.js --dry-run|--confirm` |
| Styllo 1.0 sessions / admin stats | Always MongoDB (`Session` model) | Independent of `COMMERCE_STORE`. Analyze endpoints work without Mongo (save is best-effort); `/api/admin/stats` needs it |

Repository pattern: services take `ctx = { repo, now }` first, so tests inject a memory repo and a fake clock. ~~The Mongo implementations are **not verified** against a real database (see PROJECT_STATUS).~~ **M9:** verified against a disposable local mongod (lane-reported 564/564); Atlas never touched (see M9 amendments below).

## 5. Auth model

| Principal | Credential | Issued by | Scope | Lifetime |
|---|---|---|---|---|
| customer | `Authorization: Bearer v1.<claims>.<hmac>` (HMAC-SHA256 with `AUTH_SECRET`) | `POST /api/auth/register|login` | Own reservations, wardrobe (any role works there), events | 24 h |
| merchant_owner | same token, claim `merchantId` | register (`accountType: merchant`) | Whole merchant tenant; owner-only: profile PUT, stores, staff, product delete, storefront config/plan/domain/credits, developer portal, PO creation/approvals | 24 h |
| merchant_staff | same | created by owner (`POST /api/merchant/staff`) | Same tenant, no owner-only actions | 24 h |
| supplier | same, `role: supplier` | `POST /api/suppliers/register` | Own profile, catalogs, RFQs addressed to it, own quotes/orders | 24 h |
| admin (token) | `Authorization: Bearer <ADMIN_TOKEN>` (constant-time compare) | Operator sets env | `/api/admin/*`, `/api/analytics/platform`. Unset: 503 in production, loopback-only in development | static |
| kiosk device | `k1.<claims>.<hmac>` (separate HMAC key derived from `AUTH_SECRET` with domain separation) | `POST /api/kiosk/staff/sessions` (merchant staff/owner) | One merchant + one store; catalog/lookup, trial requests, handoffs, events. User tokens are rejected on kiosk routes and vice versa | 12 h, revocable by staff or `POST /api/kiosk/end` |
| developer keys | `Authorization: Bearer pk_test_...` or `sk_test_...` (stored as peppered hash; pepper `DEVELOPER_KEY_SECRET` or `AUTH_SECRET`) | Merchant owner via `/api/developer/keys` | `/api/v1/*`: publishable = browser-safe, origin-allowlisted, scopes limited to `catalog:read`, `tryon:create`; secret = server-only, rejected when sent from a non-first-party browser origin | until revoked/rotated; per-key rate limit (default 120/min) |
| storefront shopper | Order capability token (HMAC of order id, 32 chars) via `X-Order-Token` or `?token=`; cart id in `X-Cart-Id` header or `sf_cart_<slug>` HttpOnly cookie | `POST /api/storefront/:slug/checkout` | One order / one cart | order-lifetime / 30 days cookie |
| webhook receiver | `Styllo-Signature: v1=<hex HMAC-SHA256 over "<ts>.<raw body>">` | Server signs with the endpoint's `whsec_...` secret | Verify per `API_DOCUMENTATION.md` | 5-minute replay window |

Passwords: scrypt (`services/auth/passwords.js`). Every authenticated request re-reads the user, so deactivation and role changes take effect immediately. Tenant scope (`req.merchantId`) always comes from the verified token, never from the request body.

## 6. Cross-cutting rules

- **Envelope:** `{ success: true, data }`, lists `{ items, page, pageSize, total }`, errors `{ success: false, error: { code, message } }`. Legacy Styllo 1.0 and Mirror routes keep older shapes (see API_DOCUMENTATION).
- **Rate limits:** global per-IP (AI paths stricter), plus per-feature limiters (login 5 failures/15 min, register 20/h, reservations 30/10 min, kiosk, storefront, per-key API). All in-memory.
- **Never fabricate:** stock, prices, scores and analytics come from recorded rows; unknowns return `unavailable`/`insufficient`. Demo rows carry `demo: true` and the UI labels them "Demo data".
- **Payments:** sandbox only (header `X-Styllo-Sandbox: true` on storefront responses).

## 7. Client structure

`client/src/App.jsx` lazily loads each module; each platform module mounts its own `AppShell` + `AuthProvider` (`client/src/platform/*`). Shared UI kit: `client/src/mirror/ui.jsx` and `client/src/platform/ui`. The public SDK is `client/public/sdk/styllo.js` (no dependencies) with a static demo page `client/public/sdk/demo-store.html`; the SDK opens `/mirror?session=ts_...` in a modal iframe or tab (Mirror reads the session through `TryOnContext.jsx` and shows the product context).


---

## 8. M9 amendments (2026-12-19)

Evidence and labels: `docs/M9_VALIDATION.md`. Test numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off).

### 8.1 Stylist runtime (deterministic first)

```
message -> parser (en/te/hi, romanised, script-aware) -> slot merge (accumulate, never replace)
        -> catalogue retrieval (full pool, category hard filters, budget, city, gender coherence)
        -> composer (complete looks, exact count, edits, no duplicates) -> reply templates
        -> optional Groq phrase() (validated, rejected on any change of looks, products, numbers or claims)
        -> optional Groq understand() only when the parser has low confidence
```

- There is **no LangGraph, LangChain, agent loop or tool-calling** anywhere. Rationale: `docs/STYLIST_AUDIT.md` section 7.
- Actions are explicit. `reserve` returns a **confirmation-required** action; the shopper confirms in the UI. Payment and scope intents refuse. The stylist never spends credits and is not metered.
- Public `GET /api/stylist/config` and chat responses expose only a coarse AI reason (`ok`, `not_needed`, `invalid_output`, `disabled`, else `unavailable`). Detail (auth, timeout, breaker) stays server-side. The privacy line names Groq in en/te/hi.
- Groq seam (`server/src/services/groqService.js`): 401/403 stop at once (`AI_AUTH_FAILED`) and open the stylist breaker; 404 tries the next model; 429 bounded retry; abort signal reaches the SDK; malformed JSON is `AI_BAD_RESPONSE`; vision never falls back to a text model. Text chain `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`; vision `qwen/qwen3.8-27b` (unverified for images).
- Operator probe: `GET /api/admin/ai-status` (admin only, free model-list probe, never returns the key).

### 8.2 Storage gate and Mongo mode

`createGate` returns 503 while Mongo is down, reconnects on demand, and **never serves memory** in Mongo mode. Production refuses `COMMERCE_STORE=memory` unless `COMMERCE_ALLOW_MEMORY_IN_PRODUCTION=1`. Store readiness (`ready()`) waits for the developer and storefront stores and their indexes. TTL indexes expire short-lived records; partial indexes serve order sweeps. Mongo list caps: stores 2000, inventory 20000, pending deliveries 5000, wardrobe 2000 per kind per user, kiosks 100. The session generation counter is persisted. Test-only harness: `server/scripts/mongo-test-harness.js`.

### 8.3 Mirror metering and attribution

| Case | Charged? | Controls |
|---|---|---|
| Sample (fixture) | Never | none needed |
| Live, unattributed | No | global `MIRROR_MAX_LIVE_CALLS`, per-IP daily `MIRROR_ANON_DAILY_PER_IP` (5); optional `MIRROR_REQUIRE_ATTRIBUTION=1` refuses it |
| Live, attributed (`X-Styllo-Tryon-Session` or `X-Styllo-Kiosk-Token`, set by `client/src/mirror/attribution.js`) | Credit hold, settle on success, refund on failure, idempotent per key; 402 before the provider is called | `DEVELOPER_TRYON_MAX_GENERATIONS` (3 per session), `MIRROR_MERCHANT_HOURLY_CAP` (30) |

Counters and caps are per process.

### 8.4 Commerce events, reconcile and webhooks

- Online (storefront) orders are written once per transition (paid, declined, cancelled, full or partial refund; partial = money only) so merchant analytics include them; restock uses reason `adjustment`.
- Recovery paths for checkout, refund, ledger and credits after a crash. `server/scripts/reconcile-dry-run.js` reports discrepancies and never writes.
- Webhooks: at-least-once with stable `Styllo-Event-Id`; ordering across events is **not** guaranteed; 6 attempts, backoff 10 s x 2^(n-1) capped at 1 h; pending retries persist and resume at boot (dispatcher started from `server/index.js`); a lease claim prevents double sending within one store. `reservation.created` is emitted once with ids, quantity, status and expiry only.
- Order tokens expire after 30 days; only the invoice route accepts `?token=`. Merchant reservation lists carry a customer display name, never an email or `customerId`.

### 8.5 Mirror, kiosk and PWA

- Product photo preload: only the same product's same-origin image route, jpeg/png/webp up to 700 KB, sanitized; it never starts generation.
- Exit honours a safe `returnTo`; a kiosk activity bus stops the idle wipe mid-render; consent resets for each photo; studio text is cleared between shoppers; server-side results are deleted on exit.
- Kiosk staff exit needs an owner-set PIN (scrypt + pepper, no default, locked after 5 failures, owner unlock/reset via `/api/kiosk/staff/exit-pin` and `/staff/sessions/:id/unlock`) or a staff sign-in. A wipe clears `styllo.*` and `styllo_admin_token`.
- Service worker: no reload on first install; only SPA navigations are cached; first-visit chunks are cached for offline; the offline banner sits above bottom bars. LiveCapture needs an explicit "Start camera" and shows distinct error states.

### 8.6 Test and demo infrastructure

- `e2e/` (own `package.json`): global setup builds the client, starts an isolated API (memory, fixture Mirror, no keys, random `AUTH_SECRET`/`ADMIN_TOKEN`, minimal inherited environment) and an SPA static server; forbidden ports 3001, 5173, 3152, 4152.
- `scripts/demo-local.ps1`: isolated sample-mode demo for people (API 3401, web 4401 by default); see `scripts/README-demo.md`.
- Admin access: with `ADMIN_TOKEN` unset the admin API is 401 unless `NODE_ENV=development` (loopback only); a placeholder token is rejected in production with a startup warning.

## 9. M10.1 amendments (2026-12-20)

The stylist can now run as the M9 engine plus an intelligence pipeline (`STYLIST_ENGINE=intelligence`; default `legacy`). The pipeline interprets each message into a validated `TurnPatch` (rules first, optional strict-schema model), routes it through a fixed intent-to-step table, answers native steps (redisplay, version history, compare, try-on hand-off, explain, preference proposals, pending-question answers) from stored state, and hands search and edit turns to the unchanged M9 flow. Looks are versioned, one pending question is typed, and conversations can live in MongoDB with a compare-and-set revision. Turn flow diagram, module responsibilities, state, store interface, DTO additions, model routing, trust boundaries, persistence rules and the concurrency model are in `docs/M10_1_ARCHITECTURE.md`. What changed and how to enable or roll back: `docs/M10_1_IMPLEMENTATION.md`. Whether a graph runtime would fit: `docs/M10_2_LANGGRAPH_READINESS.md`.

Relation to section 8.1 above: it still holds. There is still no LangGraph, LangChain, agent loop or tool-calling; the pipeline is plain functions called by three hooks. With the intelligence engine, a typed interpretation step (rules first, at most one strict-schema model call per free-form message) sits in front of the parser box in the diagram, and the parser, retrieval, composer and templates run as before for search and edit turns. Conversation state can now be durable (MongoDB, 30-minute sliding TTL, the last 12 chat lines stored), which `docs/STYLIST_AUDIT.md` section 8.3 describes as in-process memory for the legacy engine.
