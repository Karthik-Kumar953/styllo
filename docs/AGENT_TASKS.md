# Styllo — agent task board, file ownership and contracts

Lead / orchestrator: main Claude Code session. Subagents: Sonnet (Claude Sonnet 5.5), effort high.
States: Pending · Ready · In Progress · Review · Testing · Completed · Verified Existing · Blocked · Needs Live Verification.

## Verified existing (do not rebuild)
| ID | Feature | Where |
|---|---|---|
| M0 | Read-only audit | conversation record |
| M1a | Mirror capture engine (camera hook, reducer, normalization, review, idle timeout) | `client/src/mirror/*` |
| M1b | Cloudflare FLUX.2 klein generation, consent, dedupe, compare, export | `server/src/routes/mirror.js`, `server/src/services/mirror/*`, `client/src/mirror/{GeneratePanel,LookViews,generationApi}` |
| M1c | Hands-free Auto capture (MediaPipe pose + Fashionpedia YOLOv8n ONNX in a worker) | `client/src/mirror/auto/*`, `client/scripts/setup-mirror-models.mjs` |
| M1d | One Shot: one frame → person + held shirt, editable crops, atomic commit | `client/src/mirror/oneShot/*` |

## Batch 1 (in progress)
| Task | Agent | Scope | Owns (exclusive write) |
|---|---|---|---|
| B1-SEC | Security & backend hardening | admin auth, CORS allowlist, rate limits, input validation, Groq retry bug, DB startup, model metadata, live-capture mode, central errors | `server/index.js`, `server/src/middleware/**`, `server/src/config/**`, `server/src/routes/{admin,analyze}.js`, `server/src/controllers/**`, `server/src/models/Session.js`, `server/src/services/groqService.js`, `client/src/components/AdminPanel.jsx` |
| B1-LEGACY | Styllo 1.0 integrity | remove fabricated scores/random ranks/LIVE claims, tone categories, undertone, regenerate on gender change, decoder disclosure + EXIF strip, honest privacy copy | `client/src/components/**` (not AdminPanel), `client/src/engine/**`, `client/src/hooks/**`, `client/src/utils/**`, `client/src/services/api.js` |
| B1-FID | M1e facial & garment fidelity | CIELAB ΔE, pattern check, region inspection, conservative face restore with rejection, reversible adjustments, comparison, benchmark report | `client/src/mirror/fidelity/**`, `client/src/mirror/LookViews.jsx`, `client/src/mirror/mirrorReducer.js` (look-adjust actions only), `client/scripts/setup-mirror-models.mjs`, `client/src/mirror/auto/modelAssets.js` (new asset entries only) |
| B1-STY | M2A stylist + M2B voice | chat API with deterministic constraints, intents, follow-ups, voice (en/te/hi) | `server/src/routes/stylist.js`, `server/src/services/stylist/**`, `client/src/stylist/**` |
| B1-COM | M4/M4B/M5 commerce backend | auth, merchants, stores, catalog, variants, inventory ledger, reservations, marketplace search, digitization drafts, CSV, analytics, demo seed | `server/src/models/commerce/**`, `server/src/routes/{auth,merchant,marketplace}.js`, `server/src/services/{auth,commerce}/**`, `server/scripts/**`, `server/package.json` + lock (only if unavoidable) |
| B1-UI | Commerce frontend | auth pages, merchant dashboard, catalog/inventory/reservations UI, marketplace, product pages, reserve flow | `client/src/platform/**`, `client/src/merchant/**`, `client/src/marketplace/**` |

**Lead-owned (nobody else edits):** `client/src/App.jsx`, `client/src/main.jsx`, `client/index.html`, `client/vite.config.js`, `client/package.json` + lock, `client/src/index.css`, `client/src/mirror/ui.jsx` (read-only shared UI kit), all other `client/src/mirror/*` not listed above, `.env*`, `docs/AGENT_TASKS.md`. Route mounting in `server/index.js` happens at integration, after B1-SEC finishes.

## Shared rules for every agent
- Preserve all uncommitted work. No git checkout/reset/stash/commit/push, no branch switching, no deleting others' files.
- Write only files you own. Need a change elsewhere? Describe it in your report instead.
- No paid or external AI calls in tests, no real camera, no personal photos, no writes to the real MongoDB. Use in-memory fakes and synthetic fixtures.
- No new dependencies unless unavoidable; prefer Node/browser built-ins (`crypto.scrypt`, HMAC tokens, Web Speech API).
- Tests with Node's built-in runner (`node --test`), colocated in `__tests__/`. Client build check: `npx vite build --outDir <temp dir outside repo>` from `client/`.
- Reuse the UI kit in `client/src/mirror/ui.jsx` (MirrorButton, PanelCard, Notice, StudioLayout) and Tailwind tokens in `client/src/index.css` (primary/rose/accent/surface, `glass`). Dark theme, restrained, accessible, keyboard operable, no fabricated metrics.
- Never fabricate stock, prices, scores or analytics. Synthetic demo records carry `demo: true` and the UI labels them "Demo data".
- Report back in under 350 words: what's done, files, tests run + real results, what the lead must integrate (routes/mounts/env), open risks.

## Shared contracts
**HTTP envelope:** success `{ success: true, data }`; lists `data: { items, page, pageSize, total }`; failure `{ success: false, error: { code, message } }` with proper status.

**Auth (B1-COM implements, B1-UI consumes):** `Authorization: Bearer <token>`; HMAC-signed tokens (`AUTH_SECRET`), scrypt password hashes. Roles: `customer`, `merchant_owner`, `merchant_staff`, `admin`, `supplier`. Tokens carry `{ sub, role, merchantId? }`. Every merchant query is scoped by `merchantId` from the token (tenant isolation).
- `POST /api/auth/register {name,email,password,accountType:'customer'|'merchant', businessName?}` → `{token,user}`
- `POST /api/auth/login {email,password}` → `{token,user}` · `GET /api/auth/me`

**Merchant (merchant_owner / merchant_staff):**
- `GET|PUT /api/merchant/profile` · `GET|POST /api/merchant/stores` · `PUT /api/merchant/stores/:id` (address, lat/lng, hours)
- `GET|POST /api/merchant/staff` (owner only)
- `GET|POST /api/merchant/products` · `GET|PUT|DELETE /api/merchant/products/:id` — product `{name, brand, category, colors[], pattern, fabric, description, tags[], images[], status:'draft'|'published', variants:[{_id, sku, size, color, price}]}`
- `POST /api/merchant/products/import` (CSV text) · `GET /api/merchant/products/export` (CSV)
- `POST /api/merchant/drafts {imageBase64, hints?}` → editable draft (never auto-published)
- `GET /api/merchant/inventory?storeId&lowStock=1` → rows `{variantId, sku, productName, size, color, storeId, onHand, reserved, available, lowStockThreshold}`
- `POST /api/merchant/inventory/adjust {variantId, storeId, delta, reason:'stock_in'|'stock_out'|'adjustment'|'return'|'damaged'|'transfer_in'|'transfer_out', note?, idempotencyKey}` — never below zero
- `GET /api/merchant/inventory/movements` · `GET /api/merchant/reorder-suggestions`
- `GET /api/merchant/reservations` · `PATCH /api/merchant/reservations/:id {status:'confirmed'|'ready'|'collected'|'cancelled'}`
- `GET /api/merchant/analytics` (views, trials, reservations, collected; only recorded events)

**Marketplace (public reads, customer writes):**
- `GET /api/marketplace/stores?lat&lng&radiusKm` · `GET /api/marketplace/stores/:id`
- `GET /api/marketplace/products?q&category&color&size&minPrice&maxPrice&storeId&lat&lng&page` → items include `{productId, name, category, colors, priceFrom, images, demo, storeCount, nearestStore}`
- `GET /api/marketplace/products/:id` → product + variants with per-store `available`
- `POST /api/marketplace/reservations {variantId, storeId, qty, idempotencyKey}` (customer) — atomic hold, 24 h expiry
- `GET /api/marketplace/reservations` (mine) · `DELETE /api/marketplace/reservations/:id` (release)
- `POST /api/marketplace/events {type:'view'|'try_on'|'shortlist', productId}` (analytics)

**Catalog query for the stylist (B1-COM exports, B1-STY imports lazily):**
`server/src/services/commerce/catalogQuery.js` → `searchProducts({q, category, color, maxPrice, minPrice, size, lat, lng, limit}) → Promise<[{productId, variantId, name, category, color, price, storeId, storeName, available, image, demo}]>`. B1-STY must work without it (fallback demo catalog clearly labelled).

**Stylist:** `POST /api/stylist/chat {conversationId?, message, language:'en'|'te'|'hi', context:{budget?, occasion?, profile?, wardrobe?}}` → `{reply, intent, constraints, needsClarification, outfits:[{title, items:[{productId?, name, price?, storeName?, available?, source:'catalog'|'wardrobe'|'suggestion'}], total?}], actions:[{type:'try_on'|'reserve'|'compare'|'show_stores', ...}]}`.

### Batch 1 status
| Task | State | Notes |
|---|---|---|
| B1-SEC | Completed (Review) | 51/51 server tests; new env: ADMIN_TOKEN, CORS_ORIGINS, GROQ_TIMEOUT_MS, GROQ_FALLBACK_MODELS, RATE_LIMIT_AI_PER_MIN, RATE_LIMIT_GENERAL_PER_MIN, TRUST_PROXY. Mount new routers BEFORE `apiNotFound` in server/index.js. |
| B1-LEGACY | Completed (Review) | 20 new tests; App.jsx follow-ups applied by lead (privacy copy, onDataChange, no leaked object URL). |
| B1-FID, B1-STY, B1-COM, B1-UI | In Progress | |

### Batch 2 (started early, independent of commerce)
| Task | Agent | Owns |
|---|---|---|
| B2-PWA | M2C mobile/PWA | `client/index.html`, `client/public/manifest.webmanifest`, `client/public/sw.js`, `client/public/icons/**`, `client/src/pwa/**`, `client/src/main.jsx` (SW registration only), `client/src/mirror/useCameraStream.js`, `client/src/mirror/CaptureStage.jsx` (camera switch only) |
| B2-GEN | M3B advanced generation | `server/src/services/mirror/**`, `server/src/routes/mirror.js`, `client/src/mirror/{PairReview,GeneratePanel}.jsx`, `client/src/mirror/generationApi.js`, `client/src/mirror/studio/**` |

### Batch 1 + early batch 2 — all Completed and integrated
B1-SEC, B1-LEGACY, B1-FID, B1-STY, B1-COM, B1-UI, B2-PWA, B2-GEN. Mounted: /api/stylist, /api/auth, /api/merchant, /api/marketplace. Client routes: /login, /shop/*, /merchant/*, /stylist. Smoke-tested in memory mode.
Conventions to follow (read before coding): auth middleware in `server/src/services/auth/**`, repository pattern + memory mode (`COMMERCE_STORE=memory`) in `server/src/services/commerce/**`, router factories like `server/src/routes/merchant.js`, client shell/auth/api in `client/src/platform/**`.

### Batch 2b status (2026-12-19)
- Completed + mounted: B2-ANALYTICS (/api/analytics, /analytics/*, mirror.js usage hook), B2-KIOSK (/api/kiosk, /kiosk/*), B2-WARD (/api/wardrobe, /wardrobe/*), B2-SUPPLY (/api/suppliers, /suppliers/*, supplier → /suppliers in homeForRole), B2-SDK (/api/v1 before CORS, /api/developer, /developers/*, /sdk/styllo.js, /sdk/demo-store.html).
- Completed + mounted: B2-STORE (/api/storefront, /store/:slug/*, /merchant-store/*). `.env.example` extended with all new variables (placeholders only).
- Lead verification with everything mounted: server 276/275 pass/0 fail/1 skipped; client unit tests 247/247; full client build OK (44 s).
- R-SEC Completed: 1 high (webhook SSRF via IPv4-mapped IPv6), 5 medium (supplier draft-PO list leak, global 10 MB JSON parser overriding per-router limits, login brute force, unmetered merchant draft vision calls, admin loopback bypass when ADMIN_TOKEN unset), 5 low. F-SEC (In Progress) owns the fixes: server/index.js, middleware/{rateLimit,adminAuth}.js, routes/{auth,merchant,marketplace,suppliers,storefront,mirror}.js, developer/webhooks.js, suppliers/**, storefront/** (query validation), mirror/fashnProvider.js, auth limiter. Lead does not edit these until F-SEC reports.
- R-QA Completed: every API flow PASS in memory mode except stylist hi/te (0 outfits). Bugs: storefront CORS headers, body limits (→ F-SEC), Mirror ignored try-on context, no nav to new modules.
- Lead fixes: CORS allows X-Cart-Id/X-Order-Token; new client/src/mirror/TryOnContext.jsx (reads router state productId/returnTo and ?session=, shows product + safe Back link; capture flow unchanged); MerchantApp tabs + AppShell nav link every module; stylist lexicon: शेरवानी/శేర్వాణీ set traditional style (+ languageParity.test.js); .env.example STYLIST_LLM=off semantics and real rate-limit defaults. Client build OK, client 247/247.
- B3-DOCS Completed: 8 docs written. Open from its review: reservation.created webhook not emitted; kiosk Staff exit needs no credential; credits ledger not yet called by mirror/stylist.
- F-SEC Completed: all 9 security fixes + regression tests (new middleware/httpHardening.js). Lead wired reservation.created webhook (marketplace.js) and verified it end-to-end on throwaway ports 3124/3125; `.env.example` gained COMMERCE_DRAFT_VISION_DAILY and DEVELOPER_WEBHOOK_ALLOW_PRIVATE. Docs updated (TEST_REPORT §5 filled; resolved backlog items struck).
- FINAL (2026-12-19): server 295 / 294 pass / 0 fail / 1 skipped; client 247/247; full client build OK. All tasks Completed except those marked Needs Live Verification in PROJECT_STATUS.md. Nothing committed.
- Batch 3 (originally): R-SEC (read-only security review), R-QA (read-only API flow walk-through on a throwaway port 3123), B3-DOCS (owns the 8 new docs/*.md; not AGENT_TASKS.md, PRD, backlog, M1a).
- Lead verification after mounting: server 276 tests / 275 pass / 0 fail / 1 skipped (Mongo parity); full client vite build OK (21.8 s).
- Needs Live Verification: every Mongo repository (only memory mode tested), FASHN adapter, browser walk-through of wardrobe/suppliers/analytics UIs.
- Incident: B2-KIOSK stopped processes on port 3001 that may have included the user's dev server; node --watch restarted it on the next edit (port 3001 listening again).

### Batch 2b ownership
| Task | Scope | Owns |
|---|---|---|
| B2-WARD | M3 digital wardrobe + intelligence | `server/src/routes/wardrobe.js`, `server/src/services/wardrobe/**`, `server/src/models/wardrobe/**`, `client/src/wardrobe/**` |
| B2-KIOSK | M5B smart-mirror kiosk, scan, shortlist, trial requests, single-use QR handoff | `server/src/routes/kiosk.js`, `server/src/services/kiosk/**`, `client/src/kiosk/**`, `client/src/merchant/MerchantApp.jsx` + new `client/src/merchant/kiosk/**` (trial-request tab only) |
| B2-STORE | M6 white-label storefront, cart, sandbox checkout, orders, invoices, refunds, plans, credits | `server/src/routes/storefront.js`, `server/src/services/storefront/**`, `server/src/models/storefront/**`, `client/src/storefront/**` |
| B2-SDK | M6B developer keys, versioned API, webhooks, JS SDK, docs portal, demo integration | `server/src/routes/developer.js`, `server/src/services/developer/**`, `server/src/models/developer/**`, `client/src/developers/**`, `client/public/sdk/**` |
| B2-SUPPLY | M7 supplier/manufacturer network, RFQ, quotes, POs, milestones | `server/src/routes/suppliers.js`, `server/src/services/suppliers/**`, `server/src/models/suppliers/**`, `client/src/suppliers/**` |
| B2-ANALYTICS | M8 platform + merchant BI from recorded events only | `server/src/routes/analytics.js`, `server/src/services/analytics/**`, `client/src/analytics/**` |

## Batch 2 (queued)
M3 wardrobe · M2C PWA/mobile · M5B kiosk + QR handoff · M6 storefront/checkout sandbox · M6B SDK + demo store · M7 suppliers · M8 analytics · M3B advanced generation adapters (FASHN optional) · docs set.

## M9 (2026-12-19) — diagnosis, repair, validation (parent-integrated)
- Snapshot before edits: scratchpad m9-snapshot (507 files + tracked.diff, restore verified). Nothing staged before or after; HEAD unchanged (main b69f115); no commits.
- Read-only investigations: INV-RUNTIME, INV-ARCH (no LangGraph/LangChain), INV-DATA, INV-MIRROR, INV-UX; parent did the browser conversation repro.
- Repair lanes (Sonnet, high effort): L1 + L1b stylist (real-seed tests), L2 providers/config (Groq defaults openai/gpt-oss-20b → 120b → qwen), L3 + L8 real-Mongo parity harness and fixes, L4 commerce/webhooks/metering, L5 Mirror product preload + kiosk PIN, L6 Playwright harness + UX/PWA, L7 reservation names, F-FINAL security-review fixes, D-M9 docs + scripts/demo-local.ps1.
- Final reviews: R-FINAL-SEC (no critical/high; all confirmed findings fixed), R-FINAL-PRD (stylist real-seed gaps → L1b).
- Parent fixes: lane seams (stylist↔groqService auth/abort), script-language replies, "this shirt" resolution, public AI reason collapse, CORS headers, metering attribution client, webhook dispatcher at boot, results redirect, favicon + SW precache, Choose Mode links, tablet nav, e2e assertions (privacy: merchants see customer name, never email).
- FINAL (parent re-run): server 564 — memory 496/0 fail/68 skipped, real Mongo 564/564; client 305/305; build OK; Playwright 74 passed/0 failed/2 skipped; demo launcher verified. Evidence: docs/M9_VALIDATION.md, docs/STYLIST_AUDIT.md.
- NOT RUN (cost/hardware): live Groq output quality and vision capability, live Cloudflare/FASHN generation, physical phone/mic/camera, real payments, Atlas.

## M10.1 (2026-12-20): Intelligence Foundation (lead-integrated)

- **Brief:** build the first slice recommended by `docs/M10_DESIGN_REVIEW.md` on the M9 engine behind `STYLIST_ENGINE`, with a durable store, typed interpretation, versioned looks, typed pending questions and preference proposals. Do not install LangGraph or create the experiment branch. No live Groq call without explicit approval.
- **Lanes:** A (interpretation: `turnPatch.js`, `interpret.js`), A2 (deterministic gaps: Romanised Telugu and Hindi, Telugu-script "each"), B (durable conversation store: `conversationStore.js` extensions, `conversationStore.mongo.js`, `models/StylistConversation.js`, `storeFactory.js`), C (intelligence pipeline: `pipeline.js`, `looks.js`, `pending.js`, `preferences.js`, `replies.js`), D (stylist client: refresh restore, choice chips, proposal cards, version badges, stale-response guard), E (read-only PRD audit, wrote `docs/PRD_IMPLEMENTATION_MATRIX.md`), F (Playwright journeys for the intelligence UI, `e2e/tests/stylist-intelligence.spec.js`), R-SEC (security review), R-CORRECT (correctness review), S-FIX (server review fixes: pending-answer bug, version parents, model-constraint corroboration, daily interpretation cap, lazy Mongo insert, offline fake-Mongo tests), C-FIX (client review fixes: client id in a header, crypto ids, rotation, lazy id, restore gate), D-M10 (documentation lane). All lanes were Sonnet subagents at high effort. The lead wrote the contracts, the engine hooks, the engine factory, the routes (restore, answer, 409/503), the route/factory and engine-restart tests, the test-groq.js guard and the review fixes in engine.js and routes/stylist.js.
- **Lead-integrated (not delegated):** the engine hooks in `engine.js`, the stylist routes (`answer`, restore, 409 and 503 mapping), `engineFactory.js` and `storeFactory.js`, `contracts.js`, the engine restart tests and the route and factory tests.
- **Results by area:** interpretation 97 new tests (lane-reported); Romanised gaps closed, all six nine-turn runs pass with real deterministic interpretation and with scripted model patches (lane-reported; docs lane observed 12/12); pipeline 91 new tests (lane-reported); store contract 32/32 on the disposable Mongo harness (lane-reported); client 333 tests and a successful build (lane-reported); offline evaluation 46/48 deterministic and 48/48 scripted (observed, `mx14` and `mx15` are model-only by design); lead-run: server suite 0 failures, engine restart 7/7 on real MongoDB, route and factory 5/5. Final numbers: Final run (2026-12-20, lead, final tree): server 845 tests: in-memory 756 pass / 0 fail / 89 skipped (Mongo-only tests); real MongoDB 8.2 via the disposable harness (files one at a time, --test-concurrency=1) 845 / 845 pass; client 345 / 345; production build OK; Playwright legacy engine 74 passed / 0 failed / 14 skipped (12 = the intelligence spec skipping itself, 2 = M9 baseline skips); Playwright intelligence engine 86 passed / 0 failed / 2 skipped; offline evaluation deterministic 46/48, scripted model 48/48; no live model call.
- **Safety:** `server/test-groq.js` (manual Groq script) is now skipped under the test runner; always run `node --test "src/**/*.test.js"`. No live Groq call was made by M10.1 code or tests; the guarded `eval-stylist-live.js --live --i-understand-this-costs` was not run. User work-in-progress files were preserved; nothing was committed or staged by the documentation lane.
- **NOT RUN:** live model interpretation (quality, latency, cost), Telugu and Hindi reply review by a speaker, real devices, Atlas, multi-instance behaviour, permanent preference saving (deferred), LangGraph (assessed only: `docs/M10_2_LANGGRAPH_READINESS.md`).
- **Decisions:** ADR-33 to ADR-38 in `docs/DECISIONS.md`.
