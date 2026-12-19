# Styllo - M9 validation record

M9 (2026-12-19). Base commit `b69f115` plus a large uncommitted working tree. Written by the documentation lane (D-M9) from facts reported by the lanes and verified by the parent. This is a **prototype** validation record, not a production-readiness claim.

**Final run numbers:** Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off)

Conventions used in this file:

- **lane-reported** = a number or result stated by a lane and not re-run by the documentation lane.
- **Mode labels:** `[memory]` in-process stores; `[real Mongo, local]` disposable local mongod via `server/scripts/mongo-test-harness.js`; `[browser]` Playwright with installed Chrome (`e2e/`), desktop and mobile *viewport emulation*; `[no AI]` no provider key; `[sample]` Mirror fixture output; `[sandbox]` payment test cards; `[simulated camera]` / `[simulated speech]` browser stubs; `[LIVE-FREE]` free provider endpoint, no generation; `[NOT RUN]` deliberately not executed (cost, device or credentials).
- Code is frozen for this lane. Nothing here was changed in `client/`, `server/`, `.env*` or package files by the documentation lane.

## 1. Baseline before M9 (for rollback comparison)

| Item | Value |
|---|---|
| Server tests | 295 total, 294 pass, 0 fail, 1 skipped (the Mongo parity test) |
| Client tests | 247 / 247 |
| Client build | OK |
| Lint | No lint script is configured. **NOT RUN** |
| Snapshot | `C:\Users\Prakash\AppData\Local\Temp\claude\s\701136361438\scratchpad\m9-snapshot\` : `worktree.tar` (507 files), `tracked.diff`, sha256 file, `state.txt`. Restore was verified in isolation |

## 2. PRD traceability

Source requirements: `docs/Styllo-2.0-PRD.md` (kept untouched). Test file paths are relative to the repo root; e2e names are the `test(...)` titles in `e2e/tests/*.spec.js`.

### 2.1 AI requirements

| Req | Implementation | Server tests | Client tests | Browser (e2e) | Mode | Residual gap |
|---|---|---|---|---|---|---|
| AI-01 editable session context | `server/src/services/stylist/{engine,parser,conversationStore,composer}.js` (merge keeps wedding when "daytime" is added; edits keep X / change Y; no duplicate looks) | `stylist/__tests__/{stylist,parser,scenarios,realSeed}.test.js` | `client/src/stylist/__tests__/stylistState.test.js` | `stylist.spec.js` S1, S2, S3 | `[memory][no AI]` | Conversations are in-process, 30 min TTL |
| AI-02 explain, alternatives, observed vs subjective | `engine.js` explain path, `replies.js`, `repliesExtra.js`; relaxations of colour/city/gender are disclosed | `stylist.test.js`, `scenarios.test.js` | `strings.test.js` | S6, S10b (honest "nothing fits the budget/style") | `[memory][no AI]` | Live LLM phrasing quality **NOT RUN** |
| AI-03 en/te/hi text, speech, transcript correction | `lexicon.js`, `replies*.js`, script-to-language mapping (Telugu/Devanagari script sets the reply language), `client/src/stylist/voice.js` | `languageParity.test.js`, `scriptLanguage.test.js`, `parser.test.js` | `strings.test.js` | S4 (romanised Hindi), S8 `[simulated speech]` | `[memory][no AI]` | **Real microphone and real Telugu/Hindi recognition not verified** (see section 8) |
| AI-04 real stock, budget, availability outside the LLM | `catalog.js`, `catalogQuery`, `composer.js`; category hard filters, budget parsing (`N ke andar`, `N lopu`, raise to N), city/stock disclosure; `llm.js` validator | `stylist.test.js`, `realSeed.test.js`, `scenarios.test.js` | n/a | S1, S6, S7, S10, S10b | `[memory][no AI]` | Validator effect on real model output **NOT RUN** |
| AI-05 explicit actions; chat cannot pay or spend credits | `engine.js` actions; `reserve` returns a **confirmation-required** action only; scope/payment intents refuse; stylist is not metered (no paid generation) | `scenarios.test.js`, `stylist.test.js` | `stylistState.test.js` | S5 (try the second one), browser check by parent (confirmation + Cancel does nothing) | `[memory][no AI]` | None known for the sample catalog |
| AI-06 group planning | Not built | | | | | Out of M9 scope (see `docs/MASTER_BACKLOG.md`) |

Provider/guard seams that support AI-04/AI-05 (lane L2 and parent): `server/src/config/env.js` (model chains), `server/src/services/groqService.js` (401/403 stop at once with `AI_AUTH_FAILED`, 404 next model, 429 bounded retry, real abort, malformed JSON `AI_BAD_RESPONSE`, vision never falls back to text), `server/src/routes/stylist.js` (public `/config` and chat expose only coarse AI reasons). Tests: `server/src/services/__tests__/{groqService,groqResilience,smokeProviders}.test.js`.

### 2.2 Milestones M1 to M8

| Milestone | Code (main areas) | Automated tests | Browser | Mode / what is not proven |
|---|---|---|---|---|
| M1a Mirror capture | `client/src/mirror/*` | `mirror/__tests__/{mirrorReducer,idleClock,imageHeaders,attribution,studioSession}.test.js` | `mirror.spec.js`: "the camera is requested only after 'Use camera' is chosen", "permission denial offers the file fallback" | `[simulated camera]`; physical camera **not verified** |
| M1b generation, consent, cap | `server/src/services/mirror/*`, `routes/mirror.js` | `mirror/__tests__/{mirror,studio,caps,metering}.test.js` | `mirror.spec.js`: "[fixture] generate shows a SAMPLE badge only after the shopper presses generate" | `[sample]`. Live Cloudflare generation **NOT RUN in M9** (verified earlier by the user only) |
| M1c Auto / M1d One Shot / M1e fidelity | `client/src/mirror/{auto,oneShot,fidelity}` | unchanged from baseline (autoCore 17, oneShotCore 11, fidelity 46) | none | Synthetic fixtures only; real-garment accuracy not benchmarked |
| M2A stylist | see 2.1 | see 2.1 | `stylist.spec.js` S1 to S10b | `[no AI]` |
| M2B voice | `client/src/stylist/voice.js` | none (browser API) | S8 `[simulated speech]` | Real speech engines **not verified** |
| M2C PWA | `client/public/{sw.js,sw-policy.js}`, `client/src/pwa/*` | `pwa/__tests__/{cachePolicy,cameraConstraints,share,controllerReload,bottomInset}.test.js` | `pwa.spec.js`: manifest, SW takes control without reload, offline shell + notice, caches hold only shell/hashed assets, notice above the mobile tab bar | Chrome only; **real phone install/offline not verified** |
| M3 wardrobe | `server/src/services/wardrobe/*`, `client/src/wardrobe/*` | `wardrobe/__tests__/{wardrobe,analysis,wardrobe.mongo-parity}.test.js` | `consumer.spec.js`: "wardrobe: add an item with a SYNTHETIC image, then see it in the closet" | `[memory]` + `[real Mongo, local]`; real photos not used |
| M3B advanced generation | `mirror/categories.js`, `fashnProvider.js` | `mirror/__tests__/studio.test.js` | none | FASHN **unverified** (no wrapper); live **NOT RUN** |
| M4 accounts, catalog, marketplace | `services/auth/*`, `services/commerce/*` | `auth/__tests__/{auth,auth.mongo-parity}.test.js`, `commerce/__tests__/{core,flows,hardening,reservationDisplay,commerce.mongo-parity,gate.reconnect.mongo-parity}.test.js` | `consumer.spec.js` (sign in, wrong password, browse, variant), `platform.spec.js` role boundaries | `[memory]` + `[real Mongo, local]` |
| M4B inventory + reservations | `commerce/inventoryService` | same as M4 | `consumer.spec.js`: reserve and "My reservations names the product and the store"; `merchant.spec.js`: inventory adjust, reservations lifecycle | Atomic reservation replay on real Mongo: lane-reported pass |
| M5 drafts, CSV, analytics | `commerce/*`, `client/src/merchant/*` | `commerce/__tests__/flows.test.js`, `client/src/merchant/__tests__/*` | `merchant.spec.js` (products, console links) | Draft vision off by default |
| M5B kiosk + QR handoff | `services/kiosk/*`, `routes/kiosk.js`, `client/src/kiosk/*` | `kiosk/__tests__/{handoff,scope,trial,exitPin,kiosk.mongo-parity}.test.js`; client `kiosk/__tests__/{kioskSession,kioskWipe,staffExit}.test.js` | `kiosk.spec.js`: start kiosk, shortlist, single-use handoff and replay fails; unknown code refused; `[fake clock]` idle wipe; guest cannot reach staff set-up | 2 to 3 isolated browser contexts stand in for a phone; **no physical phone scan** |
| M6 storefront (sandbox) | `services/storefront/*` | `storefront/__tests__/{storefront,credits,credits-hold,lifecycle,orderToken,reconcile,units,storefront.mongo-parity}.test.js` | `commerce.spec.js`: publish, 4242 approve, 4000...0002 decline, double-click charges once, refund | `[sandbox]` only |
| M6B developer API, webhooks, SDK | `services/developer/*`, `client/public/sdk/*` | `developer/__tests__/{api,units,tryonImage,webhook-delivery,developer.mongo-parity}.test.js` | `platform.spec.js`: publishable key shown once, SDK demo page opens the try-on modal | Receiver is a local fixture; ordering across events not guaranteed (documented) |
| M7 suppliers | `services/suppliers/*`, `client/src/suppliers/*` | `suppliers/__tests__/{suppliers,quoteMath,suppliers.mongo-parity}.test.js` | `platform.spec.js`: supplier registers and reaches the inbox; retailer reaches the directory | RFQ to PO through the **UI** is not in the e2e suite (API level only); no email verification on supplier signup |
| M8 analytics | `services/analytics/*`, `client/src/analytics/*` | `analytics/__tests__/{analytics,stats,commerce-confirm,analytics.mongo-parity}.test.js` | `merchant.spec.js`: "reservations: confirm, ready, collected; then analytics counts it" | Online orders counted once per transition (lane L4) |

## 3. Original defects and status

Evidence class as in `docs/STYLIST_AUDIT.md`. "Fixed" is the lane/parent report. The test file named per row is the suite that covers that area (attribution derived from file contents, not from a per-test mapping); `docs/STYLIST_AUDIT.md` section 8 is authoritative for before/after.

### 3.1 Stylist (docs/STYLIST_AUDIT.md section 4)

| ID | Defect | Status | Evidence of fix |
|---|---|---|---|
| D1 | Sarees/sherwanis/kurta sets never suggested (retrieval limit over price-sorted variants) | Fixed (L1, L1b) | `realSeed.test.js`, e2e S1 |
| D2 | Wedding returned two tops and no bottom ("short" read as bottoms) | Fixed | `stylist.test.js`, e2e S1; parent browser check: 2 coherent looks in Hyderabad stores |
| D3 | Office looks paired with pyjamas/tie | Fixed | e2e S10 |
| D4 | "Actually daytime" replaced the wedding | Fixed | e2e S2; parent browser check |
| D5 | "Two outfits" gave three; "keep the shirt" ignored | Fixed | e2e S3, `scenarios.test.js` |
| D6 | Romanised Hindi returned black shirts; mixed scripts | Fixed (+ parent: script sets reply language) | e2e S4, `scriptLanguage.test.js` |
| D7 | "Try the second one" not understood | Fixed | e2e S5 |
| D8 | "Why this shirt?" explained the outfit | Fixed; parent: "this shirt" with no shirt shown asks the colour | `scenarios.test.js` |
| D9 | "Use only my wardrobe" always empty | Fixed (scope intent, client sends wardrobe) | `stylistState.test.js`, `scenarios.test.js` |
| D10 | Ties/shoes added when only trousers asked | Fixed | `scenarios.test.js` |
| D11 | "Below 300" said out of stock | Fixed | e2e S6 |
| D12 | Rate limit showed a generic error | Fixed | `client/src/stylist/__tests__/stylistState.test.js` |
| D13 | Expired conversation silently restarted; id not tied to a user | Fixed (owner-bound conversations; response says a fresh one started) | `stylist.test.js` |
| D14 | Hyderabad request showed Bengaluru stores | Fixed | e2e S7 |
| A1 | AI failure was silent | Fixed (UI and reply disclose "AI not used") | e2e S9 |
| A2 | Rewrite validator only compared ASCII numbers | Fixed (stronger validation) | `stylist.test.js` |
| A3 | A 401 tried every model; timeout did not abort | Fixed (401/403 stop, real abort; 2 messages with a rejected key = 1 provider call) | `groqService.test.js`, `groqResilience.test.js` |
| A4 | "Label not linked to the text box" | **Not a defect.** The label already has `htmlFor`; the finding was an artifact of the accessibility-tree tool | Corrected in STYLIST_AUDIT |

Second pass on the real demo seed (L1b): category hard filters, budget parsing (the 3,002 merge bug), disclosure of colour/city/gender relaxations, focused-look resolution, reserve confirmation-only.

### 3.2 Providers

| Defect | Status |
|---|---|
| Default text model not offered to the account (every call began with a 404) | Fixed: defaults are now `openai/gpt-oss-20b`, fallbacks `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`; `allam-2-7b` dropped |
| `test-groq.js` printed a key prefix | Fixed: prints no key material |
| No way to check provider health without cost | Added `GET /api/admin/ai-status` (admin only, free probe) and `server/scripts/smoke-providers.js` (offline default; `--live-free`; `--live-paid` needs `--i-understand-this-costs`, **NOT RUN**) |

### 3.3 Security and commerce reviews

| Source | Finding | Status |
|---|---|---|
| R-SEC (earlier) | 1 high, 5 medium, 5 low | All fixed with regression tests (see `docs/TEST_REPORT.md` section 5) |
| R-FINAL-SEC (M9) | No critical or high findings | Fixed: per-session/merchant/IP caps, admin token placeholder rejected in production with a startup warning, order tokens expire in 30 days and only the invoice accepts `?token=`, `customerId` removed from merchant reservation views, e2e static-server path check |
| R-QA (earlier) | 4 integration bugs | Fixed earlier |
| Backlog P1-4, P1-5, P1-6 | Orders absent from analytics; no reconcile; credits not connected | Resolved in M9 (lane L4, F-FINAL): see `docs/MASTER_BACKLOG.md` |
| Backlog P0-1 | Mongo repositories untested | Resolved on a local mongod (lanes L3/L8); Atlas never touched |
| Backlog P0-2 | UIs not browser-walked | Resolved for the e2e-covered journeys (Chrome only); gaps in section 8 |
| Backlog P0-6 | Kiosk staff exit needed no credential | Resolved: owner-set PIN (scrypt + pepper, no default, lock after 5, owner unlock/reset) or staff sign-in; PIN check serialized in F-FINAL |
| Mongo parity defects (L3/L8) | concurrent first stock-in, `listStores` collation, injected clock, wear-log order, `ready()`/index waits for developer + storefront stores, TTL indexes, concurrent same-key reservation replay, register rollback leaving an orphan merchant, session generation counter persisted, partial indexes for order sweeps, memory first-writer-wins | All fixed |
| Still open (not claimed fixed in M9) | Supplier signup has no email verification; trial requests survive a shopper wipe (P0-7: not confirmed fixed, parent to verify); Style DNA QR is a fixed production URL; no single `npm test` command | Open |

## 4. Changed files by lane

Indicative directory-level list assembled from the lane reports; the **authoritative per-file rollback lists are the lanes' own** (held by the parent). `git status` is the final source.

| Lane | Area | Directories / files |
|---|---|---|
| L1, L1b | Stylist | `server/src/services/stylist/*` (engine, parser, lexicon, composer, catalog, replies, repliesExtra, llm, categories, demoCatalog, `__tests__/*`), `server/src/routes/stylist.js`, `client/src/stylist/*`, `docs/STYLIST_AUDIT.md` |
| Parent (stylist seams) | Script language, "this shirt" prompt, stylist to groqService seams | `server/src/services/stylist/*`, `server/src/services/groqService.js` |
| L2 | Providers | `server/src/config/env.js`, `server/src/services/groqService.js`, `server/src/routes/admin.js`, `server/scripts/smoke-providers.js`, `server/test-groq.js`, `server/src/services/__tests__/{groqResilience,smokeProviders}.test.js`, `.env.example` |
| L3, L8 | Mongo parity | `server/scripts/mongo-test-harness.js`, `server/src/services/*/mongo*` repos and stores, `server/src/models/*`, `*.mongo-parity.test.js`, `*/__tests__/harness.js`, `commerce/__tests__/{parityKit,mongoSeam,gateReconnectScenario}.js` |
| L4, F-FINAL | Commerce, webhooks, metering | `server/src/services/storefront/*`, `server/src/services/developer/*` (webhook dispatcher), `server/src/services/mirror/meter.js`, `server/src/routes/{storefront,developer,mirror}.js`, `server/scripts/reconcile-dry-run.js`, `server/index.js` (dispatcher start), `client/src/mirror/attribution.js` |
| L5 | Mirror and kiosk | `client/src/mirror/*` (product preload, attribution, studio session), `client/src/kiosk/*`, `server/src/services/kiosk/*` (exit PIN), `server/src/routes/kiosk.js` |
| L6 | UX and PWA | `client/src/components/landing/Navbar.jsx`, `client/src/platform/AppShell*`, `client/public/{sw.js,sw-policy.js}`, `client/src/pwa/*`, `client/src/components/LiveCapture.jsx`, `client/src/hooks/useSkinToneDetection.js` |
| L7 | Reservation display | merchant and shopper reservation views, `server/src/services/commerce/*` (product and store names), `commerce/__tests__/reservationDisplay.test.js` |
| F-SEC, R-FINAL-SEC | Security | `server/src/middleware/{adminAuth,rateLimit,cors,httpHardening,errorHandler}.js`, `server/src/services/auth/*`, `e2e/support/stack.js` |
| Parent | Routing and small fixes | `client/src/App.jsx` (`/analyze/results` redirect, Choose Mode links), favicon |
| E2E | Browser harness | `e2e/` (own `package.json`; `global-setup.js`, `playwright.config.js`, `support/*`, `tests/*.spec.js`) |
| D-M9 (this lane) | Documentation and launcher | `docs/{M9_VALIDATION,STYLIST_AUDIT,PROJECT_STATUS,MASTER_BACKLOG,ARCHITECTURE,API_DOCUMENTATION,SETUP_GUIDE,HACKATHON_DEMO,TEST_REPORT,DECISIONS}.md`, `scripts/{demo-local.ps1,demo-static-server.js,README-demo.md}` |

## 5. Rollback procedure

1. Stop any server you started for testing (only your own processes).
2. Locate the snapshot folder (section 1). Verify `worktree.tar` against the sha256 file before using it.
3. **Whole tree:** extract `worktree.tar` over the repo root (it contains the 507 pre-M9 working-tree files); apply `tracked.diff` only if you need to reconstruct tracked-file modifications. Files created during M9 that were not in the snapshot (for example `e2e/`, `scripts/`, new test files) remain and can be deleted by hand if the full revert is wanted.
4. **Per file:** extract just that path from the tar, or `git checkout -- <path>` for tracked files that had no pre-M9 edits.
5. After restoring, run the baseline commands in `docs/TEST_REPORT.md` and compare with section 1 (server 295/294/0/1, client 247/247).
6. Nothing in M9 touched `.env`, the PRD or `docs/AGENT_TASKS.md`.

## 6. Unresolved external prerequisites

| Prerequisite | Needed for |
|---|---|
| A budget and consent decision to run live paid generation | Mirror live quality, Groq vision, `--live-paid` smoke |
| A confirmed vision-capable Groq model (`qwen/qwen3.8-27b` is **unverified** for images) | Outfit decoder from a photo, merchant draft vision |
| FASHN wrapper service | M3B FASHN path |
| Real devices (phone, microphone, camera) | Section 8 checklist |
| A staging Mongo (Atlas) that the team is willing to test against | Multi-instance and production data behaviour. **Atlas was never touched in M9** |
| A real payment provider | Anything beyond sandbox |
| Multi-instance deployment with shared state | Rate limits, webhook leases and caps are per process |
| Owner decisions on the user's own `.env`: `MIRROR_LIVE_ENABLED=true` with cap 10, `NODE_ENV` unset, `ADMIN_TOKEN` unset, `AUTH_SECRET` unset | See section 7 |

## 7. User's own configuration (booleans only, as reported)

`MIRROR_PROVIDER=cloudflare` and `MIRROR_LIVE_ENABLED=true` (live paid Mirror **on**, cap 10); `NODE_ENV` unset; `ADMIN_TOKEN` unset (admin returns 401 locally unless `NODE_ENV=development` or a token is set); `AUTH_SECRET` unset (logins reset on every restart); `COMMERCE_STORE` unset (Mongo mode). Do not run a public demo on this configuration; use `scripts/demo-local.ps1`.

## 8. Real versus sample matrix

| Capability | Status in M9 | Label |
|---|---|---|
| Groq text | Key **valid** (free `GET /models` returned 200); chosen models are listed. Live output quality **NOT RUN** | `[LIVE-FREE]`, `[NOT RUN]` |
| Groq vision | **Unverified** for images | `[NOT RUN]` |
| Cloudflare image generation | Token active (verify only). **No generation run in M9** | `[LIVE-FREE]`, `[NOT RUN]` |
| FASHN | **Unverified** (no wrapper) | not run |
| Payments | Sandbox only (two test cards) | `[sandbox]` |
| MongoDB | Real **local mongod** parity: PASS, lane-reported 564/564 on the full suite. **Atlas untouched** | `[real Mongo, local]` |
| Browser | Chrome desktop and mobile *viewport emulation* through Playwright; no physical device | `[browser]` |
| Microphone / speech | Simulated only | `[simulated speech]` |
| Camera | Simulated only | `[simulated camera]` |
| Phone QR scan, PWA install | Not done on a real phone | not verified |
| Real merchant catalogs | Not used; demo seed only | not verified |
| Multi-instance deployment | Not tested | not verified |

Test counts for this run: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off)

### Real-device checklist (not verifiable by automation)

See `docs/HACKATHON_DEMO.md` section "Real-device checklist".
