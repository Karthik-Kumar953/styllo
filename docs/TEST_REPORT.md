# Styllo - Test report

Snapshot: 2026-12-19 (pre-M9 text below is kept as historical evidence; **section 6 (M9) at the end is current**). Base commit `b69f115` plus an uncommitted working tree.

## 1. Lead-verified results (as supplied by the lead; not re-run by the docs author)

| Suite | Total | Pass | Fail | Skipped | Notes |
|---|---|---|---|---|---|
| Server (Node built-in test runner), final re-run after security + QA fixes (2026-12-19) | 295 | 294 | 0 | 1 | +19 regression tests from the fixes in section 5. Earlier run before fixes: 276 / 275 / 0 / 1. |
| Server, previous row kept for history | 276 | 275 | 0 | 1 | The skipped test is the MongoDB parity test (`server/src/services/commerce/__tests__/mongo.test.js`), which needs `COMMERCE_TEST_MONGO_URI` pointing at a **localhost** database whose name contains `test` |
| Client unit tests (Node built-in test runner) | 247 | 247 | 0 | 0 | Pure-logic modules only (no DOM, no browser) |
| Client production build | n/a | build succeeded | | | `npx vite build --outDir <temp dir outside repo>` from `client/`; AGENT_TASKS records 44 s (first run) and 21.8 s (after mounting) |

Cross-check by the docs author: counting `test(`/`it(` declarations statically in `*.test.js` files gives **276 server** and **247 client**, matching the lead's totals exactly (tests are not generated in loops). The static count cannot tell pass from fail.

### What these numbers do and do not show

- Everything ran against **in-memory fakes and repos**. No real MongoDB, no Groq, no Cloudflare, no FASHN, no camera, no personal photos, no paid calls (AGENT_TASKS shared rules).
- **Mongo repositories are untested** for commerce (parity test skipped), wardrobe, suppliers, kiosk, storefront, developer keys/webhooks and analytics.
- **No browser/UI automation.** The 247 client tests cover pure functions (reducers, geometry, colour math, CSV, cache policy, API client, form logic). UIs for wardrobe, suppliers and analytics were only compiled by the vite build.
- Live Cloudflare generation was verified by the user earlier, outside any automated test.
- This is a statement about a prototype; it is not a production-readiness claim.

## 2. How to run

Tests use Node's built-in runner and are colocated in `__tests__/` folders. The exact command lines the lead used are not recorded in the repo (there is no server `test` script and the client only defines `test:mirror`). Reasonable invocations from a PowerShell prompt:

```powershell
# Server (CommonJS)
cd server
node --test            # discovers **/*.test.js under the current directory

# Client (ESM). Node 21+ expands globs itself; on older Node pass directories
cd client
node --test "src/**/*.test.js"
# Mirror only (defined script):
npm run test:mirror

# Client build check without touching tracked output
npx vite build --outDir $env:TEMP\styllo-build-check

# Optional MongoDB parity test against a throwaway local database
$env:COMMERCE_TEST_MONGO_URI = "mongodb://127.0.0.1:27999/styllo_commerce_test"
node --test src/services/commerce/__tests__/mongo.test.js   # from server/
```

The parity test refuses any URI that is not localhost with `test` in the database name, and it drops that database before and after.

## 3. Per-module test inventory

Counts below are static counts of `test(`/`it(` declarations per file. Each file is listed once.

### Server (276)

| Module | Test file(s) | Cases | What is covered (from file names/headers) |
|---|---|---|---|
| HTTP envelope / router basics | `server/src/__tests__/http.test.js` | 2 | Envelope, 404 behaviour |
| Admin auth | `middleware/__tests__/adminAuth.test.js` | 5 | Bearer token, production/dev behaviour |
| Error handling | `middleware/__tests__/errors.test.js` | 3 | Central errors, no leakage |
| Rate limiting | `middleware/__tests__/rateLimit.test.js` | 5 | Per-IP windows, AI vs general |
| Input validation | `middleware/__tests__/validateInput.test.js` | 8 | Analyze/text/form/decode validators, image sniffing |
| Analyze controller | `controllers/__tests__/analyzeController.test.js` | 6 | Handlers with injected fakes |
| Groq service | `services/__tests__/groqService.test.js` | 13 | Retry/timeout/fallback/JSON handling |
| Auth | `services/auth/__tests__/auth.test.js` | 4 | Register/login/tokens/roles |
| Commerce core | `services/commerce/__tests__/core.test.js` | 10 | Catalog, ledger, validation |
| Commerce flows | `services/commerce/__tests__/flows.test.js` | 12 | HTTP flows: reservations, marketplace, CSV, drafts |
| Commerce Mongo parity | `services/commerce/__tests__/mongo.test.js` | 1 | **Skipped** unless `COMMERCE_TEST_MONGO_URI` set |
| Mirror | `services/mirror/__tests__/mirror.test.js` | 9 | Config, consent, dedupe, budget, fake provider `fetch` |
| Mirror Studio / categories | `services/mirror/__tests__/studio.test.js` | 15 | Categories, extra references, FASHN plan, options |
| Stylist | `services/stylist/__tests__/stylist.test.js`, `parser.test.js` | 32 + 14 | Intents, constraints, languages, LLM guardrails |
| Wardrobe | `services/wardrobe/__tests__/wardrobe.test.js`, `analysis.test.js` | 11 + 12 | CRUD, wear log, insights, export/delete |
| Kiosk | `services/kiosk/__tests__/handoff.test.js`, `scope.test.js`, `trial.test.js` | 7 + 10 + 9 | Single-use handoff, token scope, trial queue |
| Storefront | `services/storefront/__tests__/storefront.test.js`, `credits.test.js`, `units.test.js` | 13 + 4 + 5 | Cart, checkout, sandbox pay, refunds, credits |
| Developer API | `services/developer/__tests__/api.test.js`, `units.test.js` | 17 + 11 | Keys, scopes, origins, idempotent sync, webhook signing/retry |
| Suppliers | `services/suppliers/__tests__/suppliers.test.js`, `quoteMath.test.js` | 13 + 4 | RFQ, quotes, PO state machine, milestones |
| Analytics | `services/analytics/__tests__/analytics.test.js`, `stats.test.js` | 15 + 6 | Dashboards from recorded events, stats helpers |
| **Total (static)** | | **276** | |

### Client (247)

| Module | Test file(s) | Cases |
|---|---|---|
| Skin classifier / tones (Styllo 1.0) | `engine/__tests__/skinClassifier.test.js`, `utils/__tests__/skinTones.test.js` | 5 + 7 |
| Image sanitize, affiliate links | `utils/__tests__/imageSanitize.test.js`, `affiliateLinks.test.js` | 3 + 5 |
| Mirror reducer, idle, headers | `mirror/__tests__/mirrorReducer.test.js`, `idleClock.test.js`, `imageHeaders.test.js` | 31 + 2 + 7 |
| Mirror Auto | `mirror/auto/__tests__/autoCore.test.js` | 17 |
| Mirror One Shot | `mirror/oneShot/__tests__/oneShotCore.test.js` | 11 |
| Mirror fidelity | `mirror/fidelity/__tests__/{color,lookAdjust,mask,pattern,similarity}.test.js` | 9 + 5 + 9 + 12 + 11 |
| Mirror Studio | `mirror/studio/__tests__/studio.test.js` | 5 |
| Platform API client | `platform/__tests__/apiClient.test.js` | 13 |
| PWA | `pwa/__tests__/{cachePolicy,cameraConstraints,share}.test.js` | 11 + 2 + 7 |
| Marketplace | `marketplace/__tests__/{geo,shopModel}.test.js` | 4 + 4 |
| Merchant | `merchant/__tests__/{code128,colorExtract,csv,hours,productForm}.test.js`, `merchant/kiosk/__tests__/trialFlow.test.js` | 5 + 5 + 6 + 3 + 5 + 3 |
| Kiosk | `kiosk/__tests__/kioskSession.test.js` | 11 |
| Wardrobe | `wardrobe/__tests__/helpers.test.js` | 5 |
| Suppliers | `suppliers/__tests__/logic.test.js` | 9 |
| Storefront | `storefront/__tests__/storefront.test.js` | 6 |
| Developers | `developers/__tests__/samples.test.js` | 5 |
| Analytics | `analytics/__tests__/csv.test.js` | 4 |
| **Total (static)** | | **247** |

Not covered by any automated test: the React components themselves, the service worker runtime (`sw.js`; only the pure `sw-policy.js` is tested), voice (`stylist/voice.js`), the real camera/MediaPipe/ONNX runtimes, the SDK file `client/public/sdk/styllo.js` (only sample payloads are tested), and the legacy admin panel UI.

## 4. Known verification gaps (carried from AGENT_TASKS)

1. Every Mongo repository (only memory mode tested).
2. FASHN adapter (needs a wrapper service that does not exist in this repo).
3. Browser walk-through of wardrobe, suppliers and analytics UIs (and no recorded walk of kiosk, storefront, developers).
4. Live Cloudflare generation re-test (verified by the user only, earlier).
5. Real-device PWA install/offline and speech recognition.

## 5. Independent review results (filled by the lead, 2026-12-19)

| Review | Scope | Status | Findings / severity | Fixed? |
|---|---|---|---|---|
| R-SEC | Read-only security review of the mounted API and client | Completed | 1 high, 5 medium, 5 low (below) | All fixed by F-SEC with a regression test each |
| R-QA | Read-only API flow walk-through on throwaway port 3123, memory mode, demo data, fixture Mirror | Completed | All flows PASS (reservation lifecycle + analytics, kiosk + single-use handoff, storefront sandbox pay/decline/refund, developer keys/scopes/origins, supplier RFQ→PO, wardrobe CRUD/export/delete, error envelope). Stylist hi/te returned 0 outfits. 4 integration bugs | All fixed (below) |
| Lead webhook check | Throwaway ports 3124/3125: register webhook, create reservation | Completed | `reservation.created` delivered, `Styllo-Signature` header present, payload has ids/qty/status/expiry only (no customer fields) | n/a |
| Mongo parity run | All repositories vs local `*test*` database | ~~Not started~~ **Done in M9** (section 6) | | |
| Browser walk | Wardrobe, suppliers, analytics, kiosk, storefront, developers | ~~Partial~~ **Superseded in M9** by the `e2e/` suite (section 6) | Kiosk and storefront walked in a browser by their builders on scratch servers; wardrobe, suppliers, analytics, developers compiled + server-rendered only | |
| Final re-run | | Completed | Server 295 / 294 pass / 0 fail / 1 skipped; client 247 / 247; full client build OK. Nothing committed. | |

**R-SEC findings and fixes**
| Sev | Finding | Fix |
|---|---|---|
| High | Webhook SSRF: `https://[::ffff:127.0.0.1]` normalised to `[::ffff:7f00:1]` and bypassed the private-IP check; dev mode skipped it entirely | `net.BlockList` over all private/reserved v4+v6 ranges incl. IPv4-mapped/NAT64/6to4, checked in every mode, DNS resolved once and the checked IP pinned for the request; `DEVELOPER_WEBHOOK_ALLOW_PRIVATE=1` local-only opt-in |
| Med | Supplier could list draft POs via `?status=draft` / `status[$ne]` | Status allowlist, drafts always excluded |
| Med | Global 10 MB JSON parser overrode every per-router limit | 200 kb default; 10 MB only for photo routes; routers keep their own parsers (`middleware/httpHardening.js`) |
| Med | Login limiter keyed only by email+IP | Added per-IP (20/15 min) and per-email (10/15 min) failure buckets |
| Med | Merchant draft vision (Groq) unmetered | Added to AI limiter + per-merchant daily cap `COMMERCE_DRAFT_VISION_DAILY` (default 50) |
| Med | Admin loopback shortcut when `ADMIN_TOKEN` unset could open behind a proxy | Only with `NODE_ENV=development` exactly, no forwarding headers, `TRUST_PROXY` unset; admin limiter covers `/api/analytics/platform` |
| Low | No clickjacking headers | nosniff + referrer policy everywhere; `frame-ancestors 'self'` + `X-Frame-Options` on the SPA except `/mirror?embed=1` |
| Low | Public `POST /marketplace/events` inflatable | 60/min/IP + 60 s dedupe |
| Low | FASHN `full_outfit` made 2 calls, counted 1 | Counts 2 against the live-call cap |
| Low | Query objects reaching Mongo filters | Supplier list params validated; other modules already rejected them (tests added) |
| Low | Unbounded in-memory growth (memory mode only), free credits top-up | Documented in MASTER_BACKLOG; credits not yet used to gate paid AI |

**R-QA bugs and fixes**
| Bug | Fix |
|---|---|
| CORS preflight rejected storefront `X-Cart-Id` / `X-Order-Token` | Added to `allowedHeaders` (`middleware/cors.js`) |
| Per-router body limits ineffective | Fixed with R-SEC medium #3 |
| Mirror ignored kiosk/stylist router state and SDK `?session=` | New `client/src/mirror/TryOnContext.jsx`: shows the product (name, brand, image, demo tag) and a same-app-only Back link; capture flow unchanged |
| New modules reachable only by typed URL | Merchant tabs link Analytics, Online store, Kiosk, Suppliers, Developers (owner); main nav links Wardrobe |
| Stylist hi/te "sherwani" → 0 outfits | Lexicon: शेरवानी / శేర్వాణీ set the traditional style; `stylist/__tests__/languageParity.test.js` |


---

## 6. M9 results (2026-12-19)

Everything in sections 1 to 5 above is the pre-M9 record and is not edited. This section adds M9. **Final numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off).** Evidence map and rollback: `docs/M9_VALIDATION.md`.

### 6.1 Baseline before M9 (from the rollback snapshot state)

| Suite | Total | Pass | Fail | Skipped |
|---|---|---|---|---|
| Server | 295 | 294 | 0 | 1 |
| Client | 247 | 247 | 0 | 0 |
| Client build | OK | | | |
| Lint | No lint script is configured: **NOT RUN** | | | |

### 6.2 Final run (filled by the parent)

| Suite | Command | Result |
|---|---|---|
| Server (memory) | `cd server; node --test` | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) |
| Server on real local Mongo | `cd server; node scripts/mongo-test-harness.js -- node --test` | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off). **Lane-reported:** 564 / 564 pass on a disposable local mongod (not re-run by the documentation lane) |
| Client unit | `cd client; node --test "src/**/*.test.js"` | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) |
| Client build | `cd client; npx vite build --outDir $env:TEMP\styllo-build-check` | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) |
| Browser e2e | `cd e2e; $env:E2E_WORK_DIR="$env:TEMP\styllo-e2e"; npx playwright test` | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) |
| Lint | none configured | NOT RUN |

### 6.3 Browser harness inventory (`e2e/`, static count of `test(` declarations)

| Spec | Titles | Covers |
|---|---|---|
| `legacy.spec.js` | 12 | Landing nav, analyzer modes, `[no AI]` error handling, results redirect, `[stubbed AI]` Style DNA with QR, `[simulated camera]` start/denied/unsupported |
| `consumer.spec.js` | 7 | Sign in/out error, browse + variant, reserve and "My reservations" names product and store, wardrobe add with a synthetic image, `[no AI]` stylist turn |
| `merchant.spec.js` | 7 | Console links, products, inventory adjust and validation, reservation lifecycle + analytics, display name |
| `commerce.spec.js` | 5 | Storefront publish, `[sandbox]` approve, decline, double click charges once, refund |
| `kiosk.spec.js` | 4 | Start kiosk, shortlist, single-use handoff and replay, unknown code, `[fake clock]` idle wipe, guest barred |
| `platform.spec.js` | 7 | Supplier signup/inbox, retailer directory, developer key shown once, SDK demo page, role boundaries, admin panel prompt |
| `pwa.spec.js` | 5 | Manifest, service worker control without reload, offline shell + notice, cache contents, notice above the mobile tab bar |
| `mirror.spec.js` | 4 | Product context, `[simulated camera]` request only after choice, denial fallback to file, `[fixture]` SAMPLE badge after consent |
| `stylist.spec.js` | 11 | S1 to S10b scenarios `[no AI]`, S8 `[simulated speech]` |
| `e2e/support/__tests__/insideRoot.test.js` | 1 | Static server path-escape guard |
| **Total (static)** | **63** | Each browser test runs in the projects configured in `e2e/playwright.config.js` (desktop-chrome, mobile-chrome for `@mobile`-tagged tests, desktop-edge as configured) |

Labels you will see in titles: `[no AI]`, `[stubbed AI]`, `[simulated camera]`, `[simulated speech]`, `[fake clock]`, `[fixture]`, `[sandbox]`. None of these reaches a real provider, camera, microphone or payment network.

### 6.4 New and extended server test files (names only)

Stylist: `scenarios`, `realSeed`, `scriptLanguage`, `languageParity`, `parser`, `stylist`. Providers: `services/__tests__/{groqResilience,smokeProviders}.test.js`. Commerce/storefront: `commerce/__tests__/{hardening,reservationDisplay,gate.reconnect.mongo-parity,commerce.mongo-parity}.test.js`, `storefront/__tests__/{credits-hold,lifecycle,orderToken,reconcile,storefront.mongo-parity}.test.js`. Mirror: `mirror/__tests__/{caps,metering}.test.js`. Developer: `developer/__tests__/{tryonImage,webhook-delivery,developer.mongo-parity}.test.js`. Kiosk: `kiosk/__tests__/{exitPin,kiosk.mongo-parity}.test.js`. Others: `auth.mongo-parity`, `wardrobe.mongo-parity`, `suppliers.mongo-parity`, `analytics.mongo-parity`, `analytics/commerce-confirm`. Client: `stylist/__tests__/{stylistState,strings}`, `mirror/__tests__/{attribution,productPreload,productPreloadReducer,studioSession}`, `kiosk/__tests__/{kioskWipe,staffExit}`, `pwa/__tests__/{controllerReload,bottomInset}`.

Static counts of `test(`/`it(` declarations in `*.test.js` (indicative only; the runner totals above prevail): server 448, client 305. The server static count is **lower** than the lane-reported 564 real-Mongo total, which is consistent with the parity kit generating tests from shared contracts in loops; the runner total, not the static count, is the number to quote.

### 6.5 Mode labels and what the numbers do not show

- Memory-mode runs use in-process repositories. Real-Mongo runs use a disposable local mongod through the harness (loopback only, database name contains `test`; **Atlas was never touched**).
- Browser tests run in Chrome (and Edge if installed) with desktop and mobile *viewport emulation* on an isolated stack. They do not show behaviour on a real phone, real camera, real microphone or real speech engine.
- No test calls Groq, Cloudflare or FASHN with a paid request. `GET /models` (Groq) and token verify (Cloudflare) were free probes only. Live LLM output quality, Groq vision and live Mirror generation were **NOT RUN**.
- Payments are sandbox only.
- No multi-instance, load, or long-running soak test was run. Rate limits and caps are per process.
- No lint run (none configured).

## 7. M10.1 results (2026-12-20)

Sections 1 to 6 are the earlier record and are not edited. This section adds M10.1. **Results that are not final yet are shown as a placeholder token; the lead replaces each one after the final full run.** Evidence labels: lead-verified, lane-reported, observed (docs lane, 2026-12-20).

### 7.1 Commands

| Suite | Command |
|---|---|
| Server (memory) | `cd server; node --test "src/**/*.test.js"` (quote the glob; plain `node --test` also discovers `test-groq.js`, a manual one-call Groq script, which now exits under the runner) |
| Server on real local MongoDB | `cd server; node scripts/mongo-test-harness.js -- node --test --test-concurrency=1 "src/**/*.test.js"` (one file at a time: each parity file drops the shared test database) |
| One suite | `cd server; node --test src/services/stylist/__tests__/intelligenceNineTurn.test.js` |
| Offline interpretation corpus | `cd server; node scripts/eval-stylist-live.js --offline` |
| Client unit | `cd client; node --test "src/**/*.test.js"` |
| Client build | `cd client; npx vite build --outDir $env:TEMP\styllo-build-check` |
| Browser, legacy engine | `cd e2e; $env:E2E_WORK_DIR="$env:TEMP\styllo-e2e"; npx playwright test` |
| Browser, intelligence engine | same, with `$env:E2E_STYLIST_ENGINE="intelligence"` |

### 7.2 Results

| Suite | Total | Pass | Fail | Skipped | Source |
|---|---|---|---|---|---|
| Server, memory | 845 | 756 | 0 | 89 (Mongo-only tests) | Final run (2026-12-20, lead, final tree) |
| Server, real Mongo harness (--test-concurrency=1) | 845 | 845 | 0 | 0 | Final run (2026-12-20, lead, final tree) |
| Client unit | 345 | 345 | 0 | 0 | Final run (2026-12-20, lead, final tree) |
| Client build | n/a | OK | | | Final run (2026-12-20, lead, final tree) |
| Playwright, legacy engine | 88 | 74 | 0 | 14 (12 intelligence-spec self-skips, 2 M9 baseline) | Final run (2026-12-20, lead, final tree) |
| Playwright, intelligence engine | 88 | 86 | 0 | 2 (M9 baseline) | Final run (2026-12-20, lead, final tree) |

Specific results already known:

| Check | Result | Label |
|---|---|---|
| Engine restart (`m10EngineRestart.mongo-parity.test.js`) | 7/7: memory 3 pass, real Mongo 4 pass | Lead-verified |
| Route and factory (`m10Route.test.js`) | 5/5 | Lead-verified |
| Nine-turn conversation tests (`intelligenceNineTurn.test.js`) | 12/12 (six languages x deterministic and scripted) | Observed |
| Offline corpus (48 cases) | deterministic 46/48, scripted 48/48 (`mx14`, `mx15` need a model) | Observed |
| Interpretation lane | 97 new tests | Lane-reported |
| Pipeline lane | 91 new tests | Lane-reported |
| Store contract on real Mongo (`conversationStore.mongo-parity.test.js`) | 32/32 | Lane-reported |
| Final numbers for all of the above | Final run (2026-12-20, lead, final tree): server 845 tests: in-memory 756 pass / 0 fail / 89 skipped (Mongo-only tests); real MongoDB 8.2 via the disposable harness (files one at a time, --test-concurrency=1) 845 / 845 pass; client 345 / 345; production build OK; Playwright legacy engine 74 passed / 0 failed / 14 skipped (12 = the intelligence spec skipping itself, 2 = M9 baseline skips); Playwright intelligence engine 86 passed / 0 failed / 2 skipped; offline evaluation deterministic 46/48, scripted model 48/48; no live model call | |

### 7.3 New and extended test files (names only)

Server, `services/stylist/__tests__/`: `intelligenceNineTurn`, `intelligenceVersions`, `intelligencePending`, `intelligencePreferences`, `intelligenceSafety`, `turnPatch`, `interpret`, `conversationStoreM10`, `conversationStore.mongo-parity`, `m10Route`, `m10EngineRestart.mongo-parity` (kit: `fixtures/intelligenceKit.js`). Server, `services/__tests__/`: `groqStructured` (strict-schema request body, errors, no fallback model, abort), `modelCapabilities` (manifest, model picker, cost estimator), `evalStylistLive` (the evaluation script's guards). Client, `client/src/stylist/__tests__/`: `stylistStorage`, `stylistConversation`, `stylistState`, `strings`.

### 7.4 What the M10.1 numbers do not show

- **No live model call was made.** Interpretation with a real Groq model (accuracy, latency, tokens, cost) is NOT RUN. The scripted model is a stand-in that returns the ideal answer.
- Telugu and Hindi reply quality was checked for script and structure by tests, not by a speaker.
- Real MongoDB means a disposable local `mongod` through the harness; Atlas was never touched.
- Browser runs use emulated viewports, simulated camera and simulated speech; real devices were not tested.
- No multi-instance, load or soak test. The 409 `conversation_busy` path was exercised with a simulated second writer on one database.
- No lint script is configured (not run).
