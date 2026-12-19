# Styllo - Project status

Snapshot date: 2026-12-19 (pre-M9 text kept; **M9 update section at the end supersedes where marked**). Base commit: `b69f115` plus a large uncommitted working tree (see `git status`).
Source of truth for task ownership: `docs/AGENT_TASKS.md`. Test numbers: `docs/TEST_REPORT.md`.

## Read this first (honest scope)

- Styllo is a **hackathon-stage prototype. It is not production-ready.** Do not describe it as such.
- ~~All new commerce-side modules were verified **only in memory mode** (`COMMERCE_STORE=memory`) with Node's built-in test runner and injected fakes. **Every Mongo repository is untested against a real database.** The single Mongo parity test (`server/src/services/commerce/__tests__/mongo.test.js`) is skipped unless `COMMERCE_TEST_MONGO_URI` points at a localhost database whose name contains `test`, and it covers the commerce repo only.~~ **Superseded by M9:** Mongo parity now passes on a disposable local mongod (see M9 update).
- The **FASHN VTON adapter is unverified.** No HTTP wrapper for it exists in this repo (see header of `server/src/services/mirror/fashnProvider.js`). *Still true after M9.*
- ~~The UIs for **wardrobe, suppliers and analytics compile (vite build OK) but have not been browser-walked.** No UI has an automated browser test. The only recorded UI/browser verification is "smoke-tested in memory mode" for Batch 1 (AGENT_TASKS) and the user's own earlier live Cloudflare generation.~~ **Superseded by M9:** a Playwright browser harness (`e2e/`) now exercises the main journeys in Chrome.
- **Live Cloudflare generation** (M1b) was verified earlier **by the user only**; it is not re-run by any automated test (tests use fakes).
- ~~Two independent reviews (R-SEC security, R-QA API flow walk) are **pending**; nothing here should be read as having passed them.~~ **Superseded:** R-SEC and R-QA completed earlier (TEST_REPORT section 5); R-FINAL-SEC in M9 found no critical or high issues.

## Status legend

| Status | Meaning in this document |
|---|---|
| Completed | Implemented, mounted, automated tests pass in memory mode. Not claimed to be DB-verified or browser-walked unless stated. |
| Verified Existing | Existed before this effort (or was verified by the user earlier); do not rebuild. |
| Needs Live Verification | Code and unit tests exist, but a required real-world check (real DB, browser walk, live provider, device) has not been done. |
| Blocked | Cannot proceed without an external dependency or decision. |
| Pending | Not done / in progress. |

## Milestone table

Milestone-to-scope mapping for M4, M4B and M5 is inferred from the B1-COM task description in AGENT_TASKS ("auth, merchants, stores, catalog, variants, inventory ledger, reservations, marketplace search, digitization drafts, CSV, analytics, demo seed"); the board does not split them explicitly.

| Milestone | Scope | Status | Evidence (tests / files) | Gaps |
|---|---|---|---|---|
| Styllo 1.0 preservation (4.1-4.18) | See next section | Mixed (see section) | See section | See section |
| M1a | Mirror capture engine: camera hook, reducer, normalization, review, idle timeout | Verified Existing | `client/src/mirror/__tests__/mirrorReducer.test.js` (31), `idleClock.test.js`, `imageHeaders.test.js` | Real-camera behaviour is a manual hardware checklist (see `docs/Styllo-M1a-Implement.md`) |
| M1b | Cloudflare FLUX.2 klein generation, consent, dedupe, compare, export | Verified Existing | `server/src/services/mirror/__tests__/mirror.test.js` (fake `fetch`); live run verified by the user earlier | No automated live test; budget cap `MIRROR_MAX_LIVE_CALLS` is per server run |
| M1c | Hands-free Auto capture (MediaPipe pose + Fashionpedia YOLOv8n ONNX in a worker) | Verified Existing | `client/src/mirror/auto/__tests__/autoCore.test.js` (17) | Needs `npm run setup:mirror-models` first; model licences need review (YOLOv8 base is AGPL-3.0) |
| M1d | One Shot: one frame -> person + held shirt, editable crops, atomic commit | Verified Existing | `client/src/mirror/oneShot/__tests__/oneShotCore.test.js` (11) | Accuracy on real garments not benchmarked in this repo |
| M1e | Facial/garment fidelity: CIELAB dE, pattern check, region inspection, conservative face restore, reversible adjustments, comparison | Completed | `client/src/mirror/fidelity/__tests__/{color,lookAdjust,mask,pattern,similarity}.test.js` (46 total) | Synthetic fixtures only; no benchmark on real faces recorded here; optional face landmarker model loads on request |
| M2A | Conversational stylist: deterministic constraints, intents, follow-ups | Completed | `server/src/services/stylist/__tests__/{stylist,parser}.test.js` (46) | Optional Groq assist is not exercised with a real key in tests |
| M2B | Voice (en/te/hi) | Needs Live Verification | `client/src/stylist/voice.js` (Web Speech API); **no automated test** | Browser/OS speech support and Telugu/Hindi recognition not verified |
| M2C | Mobile / PWA: manifest, service worker, install prompt, offline banner, share, camera switch | Completed | `client/src/pwa/__tests__/{cachePolicy,share,cameraConstraints}.test.js`; `client/public/sw-policy.js` | Install/offline behaviour not walked on a real device |
| M3 | Digital wardrobe + intelligence (cost per wear, duplicates, capsule, packing, planner, export/delete) | Needs Live Verification | `server/src/services/wardrobe/__tests__/{wardrobe,analysis}.test.js` (23); `client/src/wardrobe/__tests__/helpers.test.js` | UI compiled, **not browser-walked**; wardrobe Mongo repo untested |
| M3B | Advanced generation: categories, extra references, Studio edits, optional FASHN adapter | Needs Live Verification | `server/src/services/mirror/__tests__/studio.test.js` (15); `client/src/mirror/studio/__tests__/studio.test.js` | **FASHN adapter unverified** (needs a wrapper you run); conceptual outputs are labelled |
| M4 | Accounts (scrypt + HMAC tokens), merchants, stores, catalog, marketplace search | Completed | `server/src/services/auth/__tests__/auth.test.js`; `commerce/__tests__/{core,flows}.test.js`; `client/src/platform/__tests__/apiClient.test.js`; `client/src/marketplace/__tests__/*` | Memory mode only; Mongo parity test skipped |
| M4B | Inventory ledger (idempotent, never below zero), atomic reservations with 24 h expiry | Completed | `commerce/__tests__/{core,flows}.test.js` | Atomicity on Mongo untested (parity test skipped) |
| M5 | Digitization drafts, CSV import/export, merchant analytics, demo seed | Completed | `commerce/__tests__/flows.test.js`; `client/src/merchant/__tests__/*` (csv, code128, colorExtract, hours, productForm) | Draft vision (Groq) optional and off by default (`COMMERCE_DRAFT_VISION=0`) |
| M5B | Smart-mirror kiosk, scan, shortlist, trial requests, single-use QR handoff | Completed | `server/src/services/kiosk/__tests__/{handoff,scope,trial}.test.js` (26); `client/src/kiosk/__tests__/kioskSession.test.js` (11); `client/src/merchant/kiosk/__tests__/trialFlow.test.js` | UI not browser-walked; known risks in MASTER_BACKLOG (staff exit button, trial persistence) |
| M6 | White-label storefront, cart, **sandbox** checkout, orders, invoices, refunds, plans, credits | Completed | `server/src/services/storefront/__tests__/{storefront,credits,units}.test.js` (22); `client/src/storefront/__tests__/storefront.test.js` | Sandbox only (2 test cards); no real payment provider; credits not wired to generation |
| M6B | Developer keys, `/api/v1`, signed webhooks, JS SDK, docs portal, demo store | Completed | `server/src/services/developer/__tests__/{api,units}.test.js` (28); `client/src/developers/__tests__/samples.test.js` | Mirror shows SDK/kiosk/stylist product context (TryOnContext.jsx); `reservation.created` emitted and verified end-to-end |
| M7 | Supplier network: directory, RFQ, quotes, purchase orders, milestones, procurement history | Needs Live Verification | `server/src/services/suppliers/__tests__/{suppliers,quoteMath}.test.js` (17); `client/src/suppliers/__tests__/logic.test.js` | UI compiled, **not browser-walked**; suppliers Mongo repo untested; no email verification on supplier signup |
| M8 | Platform + merchant BI from recorded events only | Needs Live Verification | `server/src/services/analytics/__tests__/{analytics,stats}.test.js` (21); `client/src/analytics/__tests__/csv.test.js` | UI compiled, **not browser-walked**; platform usage buffer is in-memory unless Mongo is connected |
| Security (B1-SEC) | Admin token, CORS allowlist, rate limits, input validation, Groq retry fix, DB-optional startup, central errors | Completed | `server/src/middleware/__tests__/*` (adminAuth, errors, rateLimit, validateInput), `server/src/services/__tests__/groqService.test.js`, `server/src/controllers/__tests__/analyzeController.test.js`, `server/src/__tests__/http.test.js` | **R-SEC independent review pending**; rate limiters are per-process in-memory |

## Styllo 1.0 preservation

The repository docs do not contain a "4.1-4.18" numbering. `docs/Styllo-2.0-PRD.md` section 3 lists baseline journeys B01-B08 and a "Reported issues to verify" list. The rows below group those; **the lead should remap them to the 4.x numbers if a separate checklist exists.**

| Item | Status | Evidence | Gap |
|---|---|---|---|
| B01 Landing, nav, comparison, footer | Needs Live Verification | Components present in `client/src/components/landing/*`; builds | No browser walk recorded |
| B02 Live camera + selfie upload (on-device analysis) | Needs Live Verification | `client/src/engine/__tests__/skinClassifier.test.js`, `client/src/utils/__tests__/skinTones.test.js`, `imageSanitize.test.js` | Camera path not walked. face-api weights load from a public CDN at runtime (`client/src/engine/faceDetection.js`) |
| B03 Text prompt | Completed | `validateInput.test.js`, `analyzeController.test.js` | Needs `GROQ_API_KEY`; without it the API returns 503 `AI_NOT_CONFIGURED` |
| B04 Structured form | Completed | same as B03 | same as B03 |
| B05 Outfit decoder (text + image, disclosure, EXIF strip) | Needs Live Verification | `validateInput.test.js` (image type sniffing, 6 MB cap), `imageSanitize.test.js` | Vision model availability not verified (`GROQ_VISION_MODEL`) |
| B06 Trend Radar | Completed | `analyzeController.test.js` | AI-generated inspiration, not sourced trend data |
| B07 Results, Style DNA, share/export | Needs Live Verification | `affiliateLinks.test.js` | QR on Style DNA card is a hard-coded URL (`https://styllo.onrender.com/`) |
| B08 Admin reporting | Completed (auth) / Needs Live Verification (stats) | `adminAuth.test.js`, `rateLimit.test.js`, `server/src/services/analytics/__tests__/stats.test.js` | `/api/admin/stats` aggregates MongoDB sessions; untested against a real DB |
| Reported issue: public admin access | Completed | `adminAuth.test.js` | R-SEC pending |
| Reported issue: model IDs / partial JSON / retry bug / timeout | Completed | `groqService.test.js` (13) | Real Groq model IDs not live-checked |
| Reported issue: startup dependence on MongoDB | Completed | `server/index.js` catches `connectDB()` failure | Verified by reading code, not by an automated start-up test |
| Reported issue: tone category mismatch, unused undertone | Completed | `skinClassifier.test.js`, `skinTones.test.js` | |
| Reported issue: live capture recorded as upload | Completed | `validateInput.test.js` (`mode` photo/live-capture), `analyzeController.test.js` | |
| Reported issue: stale styling after preference change | Completed | Lead follow-ups in `App.jsx` (`onGenderChange`, `onDataChange`) | No automated UI test |
| Reported issue: unsupported percentiles / fabricated scores | Completed | B1-LEGACY removed them (AGENT_TASKS) | No automated test |
| Reported issue: fixed QR target | Pending | QR still points to a fixed production URL | Deliberate per commit `3a870e2`, but not configurable |
| Reported issue: external model-weight availability | Pending | face-api weights from jsDelivr CDN; Mirror models via `setup:mirror-models` | Offline Styllo 1.0 live capture fails without the CDN |

## What is demonstrable today (memory/sample mode, no external keys)

Mirror in sample mode, stylist (rule-based), marketplace + reservations, merchant console, kiosk + QR handoff, wardrobe, supplier RFQ -> PO, storefront sandbox checkout, developer keys + SDK demo page, analytics dashboards (from recorded events only). Styllo 1.0 AI advice needs a Groq key. Walk-through: `docs/HACKATHON_DEMO.md`.

## Pending verification work

| Item | Owner | State |
|---|---|---|
| R-SEC read-only security review | Reviewer | Pending (results to be added in TEST_REPORT) |
| R-QA API flow walk-through on throwaway port 3123 | Reviewer | Pending |
| Mongo repositories (commerce, wardrobe, suppliers, kiosk, storefront, developer, analytics) against a local test DB | Lead | Not started |
| Browser walk of wardrobe, suppliers, analytics (and, recommended, kiosk, storefront, developers) | Lead | Not started |
| FASHN wrapper + adapter test | Lead | Not started |

## Incident on record

From AGENT_TASKS: B2-KIOSK stopped processes on port 3001 that may have included the user's dev server; `node --watch` restarted it on the next edit. Agents should not kill processes they did not start.


---

## M9 update (2026-12-19)

Test numbers for this update: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off). Baseline before M9 (for comparison): server 295 / 294 pass / 0 fail / 1 skipped; client 247 / 247; build OK; no lint script configured (**NOT RUN**). Full evidence, traceability and rollback are in `docs/M9_VALIDATION.md`. It is still a **hackathon-stage prototype, not production-ready**.

### What M9 changed (lane-reported; see M9_VALIDATION for files)

| Area | Result | Label |
|---|---|---|
| Stylist | Root causes D1 to D14 fixed; second pass on the real demo seed; script-aware replies; reserve is confirmation-only; honest AI disclosure. No LangGraph/LangChain exists or was added | `[memory][no AI]`, browser-verified on an isolated stack |
| Providers | Groq key valid; defaults now `openai/gpt-oss-20b` with fallbacks `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`; 401/403 stop at once; real abort; `GET /api/admin/ai-status`; `server/scripts/smoke-providers.js` | `[LIVE-FREE]`; live output **NOT RUN** |
| MongoDB | Disposable harness `server/scripts/mongo-test-harness.js`; parity for commerce, auth, kiosk, wardrobe, suppliers, developer, storefront, analytics; gate reconnect (503 while down, never serves memory); lane-reported full suite on real Mongo **564/564** | `[real Mongo, local]`; Atlas untouched |
| Commerce | Online orders counted in merchant analytics once per transition; reconcile dry-run script; checkout/refund/ledger/credit recovery; production refuses `COMMERCE_STORE=memory` unless explicitly allowed | `[memory]` + `[real Mongo, local]`, `[sandbox]` |
| Webhooks | At-least-once, stable `Styllo-Event-Id`, 6 attempts, persisted retry resumes at boot, lease claim; `reservation.created` once | local receiver only |
| Mirror metering | Sample never charged; live unattributed not charged but capped (global + `MIRROR_ANON_DAILY_PER_IP`=5); attributed live uses a credit hold, settles/refunds, idempotent, 402 before the provider; caps `DEVELOPER_TRYON_MAX_GENERATIONS`=3, `MIRROR_MERCHANT_HOURLY_CAP`=30 | no paid generation was run |
| Mirror/kiosk | Product garment photo auto-preload (never auto-generates); safe Exit; kiosk wipe; consent resets per photo; kiosk staff exit needs an owner-set PIN or staff sign-in | `[browser]` |
| Security | R-FINAL-SEC: no critical or high findings; fixes listed in M9_VALIDATION section 3.3 | review |
| UX / PWA | Landing nav links the platform; AppShell per role; service worker no longer reloads on first install, offline banner above bottom bars; camera needs an explicit Start | `[browser]`, Chrome only |
| Browser harness | `e2e/` Playwright: legacy, consumer, merchant, commerce, kiosk, platform, pwa, mirror, stylist specs, desktop + mobile viewport emulation | `[browser]`; simulated camera and speech |

### Milestone status after M9

| Milestone | Status | What is still not proven |
|---|---|---|
| M1a to M1e Mirror | Verified Existing / Completed | Physical camera; real-garment accuracy; live generation **NOT RUN** in M9 |
| M2A stylist | Completed | Live LLM quality **NOT RUN** |
| M2B voice | Needs Live Verification | Simulated speech only; real microphone and Telugu/Hindi recognition unverified |
| M2C PWA | Completed (Chrome) | Real phone install/offline unverified |
| M3 wardrobe | Completed on local Mongo + browser add/closet | Real photos not used |
| M3B advanced generation | Needs Live Verification | FASHN unverified; live **NOT RUN** |
| M4, M4B, M5 | Completed | Atlas untouched; real merchant catalogs not used |
| M5B kiosk | Completed | Phone QR scan not on a physical phone; P0-7 (trial requests surviving a wipe) not confirmed fixed |
| M6 storefront | Completed (sandbox) | No real PSP |
| M6B developer API/webhooks | Completed | Webhook ordering not guaranteed (documented); receiver is local |
| M7 suppliers | Completed at API and basic browser level | RFQ to PO is not covered by a UI e2e test; no supplier email verification |
| M8 analytics | Completed | Single-process usage buffer unless Mongo is connected |
| Security (B1-SEC + M9) | Completed | Rate limits and caps are per process; no multi-instance test |

### Pending verification work after M9

| Item | State |
|---|---|
| ~~Mongo repositories against a local test DB~~ | Done (local mongod, lane-reported 564/564); **Atlas not tested** |
| ~~Browser walk of wardrobe, suppliers, analytics, kiosk, storefront, developers~~ | Done for the e2e journeys; real-device checklist in HACKATHON_DEMO remains |
| ~~R-SEC / R-QA~~ | Done |
| Live paid generation (Cloudflare, Groq vision, `--live-paid` smoke) | **NOT RUN** (needs budget approval) |
| FASHN wrapper + adapter test | Not started |
| Real-device checks (microphone, camera, PWA install, phone QR scan) | Not done |
| Multi-instance deployment and real merchant catalogs | Not done |

### Configuration warning (the user's own `.env`, booleans only)

`MIRROR_PROVIDER=cloudflare` with `MIRROR_LIVE_ENABLED=true` (cap 10) means a normal local start can spend money. `NODE_ENV`, `ADMIN_TOKEN` and `AUTH_SECRET` are unset (admin returns 401 locally; logins reset on restart); `COMMERCE_STORE` unset means Mongo mode. For demos use `scripts/demo-local.ps1`.

## M10.1 (2026-12-20): Intelligence Foundation

Added on top of the M9 text above; nothing earlier is rewritten. Full record: `docs/M10_1_IMPLEMENTATION.md`. Requirement-level view: `docs/PRD_IMPLEMENTATION_MATRIX.md`.

- **What exists now:** an opt-in stylist engine (`STYLIST_ENGINE=intelligence`) that adds typed interpretation (rules first, optional Groq strict-schema model), versioned looks, typed pending questions, preference proposals, a durable MongoDB conversation store (`STYLIST_STORE=mongo`, compare-and-set, 30-minute sliding TTL), a restore endpoint (`GET /api/stylist/conversations/:id`) and client restore after a refresh. The default stays the M9 engine (`STYLIST_ENGINE=legacy`); rollback is that setting plus a restart.
- **Evidence (lead-verified 2026-12-19/20):** server suite 0 failures; engine restart test 7/7 on real MongoDB (3 memory plus 4 Mongo); route and factory tests 5/5. Lane-reported: 97 interpretation tests, 91 pipeline tests, store contract 32/32 on the disposable Mongo harness, client 333 tests and a successful build. Observed by the docs lane: offline evaluation 46/48 deterministic and 48/48 scripted; nine-turn tests 12/12. Final full-run numbers: Final run (2026-12-20, lead, final tree): server 845 tests: in-memory 756 pass / 0 fail / 89 skipped (Mongo-only tests); real MongoDB 8.2 via the disposable harness (files one at a time, --test-concurrency=1) 845 / 845 pass; client 345 / 345; production build OK; Playwright legacy engine 74 passed / 0 failed / 14 skipped (12 = the intelligence spec skipping itself, 2 = M9 baseline skips); Playwright intelligence engine 86 passed / 0 failed / 2 skipped; offline evaluation deterministic 46/48, scripted model 48/48; no live model call (see `docs/TEST_REPORT.md` section 7).
- **The nine-turn conversation** that failed on M9 in six places now passes in English, Telugu (script and Roman), Hindi (script and Roman) and a mixed run, with deterministic interpretation and with scripted model patches (`docs/M10_1_CONVERSATION_EVALUATION.md`).
- **NOT verified:** any live model call (none was made by M10.1 code or tests; live interpretation quality, latency and cost are unknown); Telugu and Hindi reply quality by a speaker; real devices; Atlas; multi-instance operation.
- **Not built:** permanent preference saving (accepted preferences apply to the current conversation only; deferred to the approval milestone), an approval flow, LangGraph (not installed, no branch; see `docs/M10_2_LANGGRAPH_READINESS.md`).
- **Safety note:** run the server suite as `node --test "src/**/*.test.js"` from `server/`. Plain `node --test` used to discover `server/test-groq.js`, a manual one-call Groq script; it now exits immediately under the test runner.

| Item | State after M10.1 |
|---|---|
| M10.1 intelligence engine (flag) | Completed, opt-in, memory and local-Mongo verified; **live model path NOT RUN** |
| Mongo stylist conversation store | Completed on a local disposable `mongod`; **Atlas not tested** |
| Live evaluation (`eval-stylist-live.js --live --i-understand-this-costs`) | **NOT RUN** (needs approval of cost) |
| Bilingual human review of Telugu and Hindi replies | Not done |
| LangGraph | Not adopted (readiness assessed only) |
