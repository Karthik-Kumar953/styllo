# Styllo - Master backlog and known risks

Snapshot: 2026-12-19 (original text kept; items resolved in M9 are struck through in the ID column and explained in the "M9 update" section at the end). This list covers (1) verification debt, (2) risks found in the modules, (3) integration gaps, and (4) product work from the PRD/backlog that is not built. It is derived from `docs/AGENT_TASKS.md`, the code, and `docs/Styllo-Implementation-Backlog.md`. Priorities: **P0** = must happen before any use with real people/data; **P1** = fix before a pilot; **P2** = next iteration; **P3** = later / optional.

## P0 - Verification debt and blockers to any real use

| ID | Item | Why it matters | Evidence |
|---|---|---|---|
| ~~P0-1~~ *(resolved M9 (local mongod))* | Run every Mongo repository against a real local test database | Only memory mode is tested. Atomic reservations, idempotent ledgers, credits and handoff single-use rely on conditional updates that have not run on Mongo outside one commerce parity test (skipped by default) | `commerce/__tests__/mongo.test.js` needs `COMMERCE_TEST_MONGO_URI`; no parity tests exist for wardrobe, suppliers, kiosk, storefront, developer, analytics stores |
| ~~P0-2~~ *(resolved M9 (Chrome e2e))* | Browser-walk wardrobe, suppliers and analytics UIs (also kiosk, storefront, developers) | Compiled and unit-tested helpers only | AGENT_TASKS "Needs Live Verification" |
| ~~P0-3~~ *(resolved M9)* | Collect R-SEC (security review) and R-QA (API walk, port 3123) results and fix findings | Reviews are pending | AGENT_TASKS Batch 3 |
| P0-4 | Production config checklist: `AUTH_SECRET` (32+ chars), `ADMIN_TOKEN`, `CORS_ORIGINS`, `TRUST_PROXY`, `COMMERCE_STORE=mongo`, `MONGODB_URI`; never ship with `COMMERCE_DEMO_SEED=1` | Dev mode uses a random per-process auth secret and allows loopback-only admin without a token | `services/auth/tokens.js`, `middleware/adminAuth.js` |
| P0-5 | Supplier signup has no email verification | Anyone can register as a supplier and appear in the merchant directory (rate limit only: 20 sign-ups/hour/IP) | `routes/suppliers.js` `POST /register`, `services/suppliers/profileService.js` |
| ~~P0-6~~ *(resolved M9 (exit PIN))* | Kiosk "Staff" exit button needs no staff credential | Any shopper at the kiosk can open the confirm dialog and stop the kiosk, which revokes it server-side (`POST /api/kiosk/end`) and clears the device. Needs a staff PIN or sign-in | `client/src/kiosk/KioskRun.jsx` (`staffExit`, `staffEnd`) |
| P0-7 | Trial requests persist after the shopper session is wiped | `POST /api/kiosk/reset` revokes handoff codes only; trial-room requests stay (24 h list window, up to 6 active per kiosk) | `routes/kiosk.js` `/reset`; `services/kiosk/constants.js` |

## P1 - Integration gaps found in code

| ID | Item | Detail |
|---|---|---|
| P1-1 | ~~Mirror ignores kiosk, stylist and SDK context~~ **Resolved 2026-12-19** | `client/src/mirror/TryOnContext.jsx` reads router state (`productId`, `returnTo`) and `?session=` (via `GET /api/v1/tryon-sessions/:id/context`) and shows the product plus a same-app Back link. **Still open:** the product photo is not used as the garment reference automatically; the shopper photographs the garment |
| P1-2 | ~~Webhook `reservation.created` never emitted~~ **Resolved 2026-12-19** | Emitted from `POST /api/marketplace/reservations` (ids/qty/status/expiry only, no customer identity); verified end-to-end on throwaway ports |
| ~~P1-3~~ *(mostly resolved M9)* | Webhook retries are in-process | Backoff (10 s base, 1 h cap, 6 attempts) runs in a timer in the server process; deliveries are persisted and reloaded on start, but nothing retries while the process is down. Not horizontally safe |
| ~~P1-4~~ *(resolved M9)* | Storefront orders are not written as commerce events | Merchant analytics shows reservation-based funnel only; storefront orders/revenue do not appear in `/api/analytics/merchant` (no `Event` rows are created in `services/storefront/*`) |
| ~~P1-5~~ *(resolved M9 (dry-run))* | No reconcile job | Nothing compares storefront orders vs inventory ledger, credit ledger vs generation jobs, or webhook deliveries vs events. Stock release on expiry relies on the sweeper and lazy sweep |
| ~~P1-6~~ *(resolved M9)* | AI credit ledger is not connected to Mirror generation | `kit.credits.spend()` exists and is exported (`services/storefront/index.js`) but no route calls it; plan "AI credits" are display/ledger only |
| P1-7 | Rate limiters are per-process, in memory | `middleware/rateLimit.js`, `services/auth/rateLimiter.js`, `services/developer/rateLimiter.js`, stylist limiter. Restart resets them; multiple instances multiply limits |
| P1-8 | Usage events for Mirror are buffered in memory unless Mongo is connected | `services/analytics/usageStore.js` (max 5000 in memory); dashboard says which source it used |
| P1-9 | Sandbox payments only | `services/storefront/payments/sandboxProvider.js` accepts two test cards; no real PSP, webhooks from a PSP, or settlement. Invoices are for demonstration, not legal tax invoices |
| P1-10 | ~~`.env.example` vs code mismatches~~ **Resolved 2026-12-19** | `STYLIST_LLM=off` documented; rate-limit examples match code defaults (20/300) |
| P1-11 | No single test command | `client/package.json` only has `test:mirror`; server has no `test` script. Tests are run with `node --test` (see TEST_REPORT). Add scripts and CI |

## P2 - Privacy, licensing and dependency risks

| ID | Item | Detail |
|---|---|---|
| P2-1 | Styllo 1.0 live capture depends on a public CDN | face-api weights are loaded from `cdn.jsdelivr.net` at runtime (`client/src/engine/faceDetection.js`); Google Fonts are loaded from `fonts.googleapis.com` (`client/index.html`). Offline or blocked CDNs break analysis/typography. Self-host for a privacy-strict deployment |
| P2-2 | Mirror model licences | `setup-mirror-models.mjs` downloads Fashionpedia YOLOv8n; the base model (Ultralytics YOLOv8) is AGPL-3.0, dataset CC BY 4.0. Review before redistribution or commercial use. Weights are git-ignored and not shipped |
| P2-3 | Stylist LLM assist sends message text to Groq when `GROQ_API_KEY` is set | Optional (`STYLIST_LLM=off` disables). Prices/stock/totals are never taken from the LLM. Make this visible in UI copy if a key is configured |
| P2-4 | Merchant draft vision sends the product photo to Groq | Off by default (`COMMERCE_DRAFT_VISION=0`); enable only with merchant consent |
| P2-5 | Wardrobe stores a JPEG per item server-side (<= 250 KB, thumbnail <= 30 KB) | Needs retention/deletion policy beyond the provided `GET /export` and `DELETE /data?confirm=yes` if used with real users |
| ~~P2-6~~ *(resolved M9)* | Groq model defaults unverified | `GROQ_TEXT_MODEL` default `groq/compound-mini`, `GROQ_VISION_MODEL` default `qwen/qwen3.8-27b`; availability is not checked by any test. Override in `.env` |
| P2-7 | Fixed QR target on Style DNA card | `https://styllo.onrender.com/` hard-coded in `client/src/components/StyleDNACard.jsx`; make configurable |
| P2-8 | Memory mode loses all state on restart | Accounts, catalog, reservations, wardrobe, storefront, API keys, kiosks, suppliers are all in process memory; dev auth secret is also regenerated, invalidating tokens |
| P2-9 | No admin UI for demo-data purge | Demo rows are flagged `demo: true`; Mongo seeding is manual via `server/scripts/seed-demo.js` (dry-run/confirm flags) |

## P2 - Product gaps vs PRD/backlog

Built or partly built are tracked in PROJECT_STATUS. Not built (from `docs/Styllo-Implementation-Backlog.md`, "Later" and optional):

- STU-07 multi-reference outfit composition beyond the current category set; STU-08 Saree Studio; STU-09 broader garment categories (each needs its own evaluation); STU-10 size suggestion.
- ID-06 face-shape/hair guidance; ID-07 private saved profiles with sharing.
- AI-06 group/wedding planning with separate consenting profiles.
- WR-04 partially covered (cost per wear exists); WR-05 weather-aware packing uses manually supplied conditions, no weather feed; WR-06 duplicates exist; collaborative voting (DIS-06) not built.
- DIS-05 trend evidence with sources/dates (Trend Radar is AI-generated inspiration and must stay labelled so).
- BIZ-07 generated catalog/lifestyle images for merchants; BIZ-08 multi-branch permissions beyond owner/staff roles.
- CON-04 inventory sync from external systems; CON-06 real payments, cancellations with PSP, support tooling; CON-07 metered credits tied to generation (see P1-6).
- T12 paired model evaluation with raw counts and spend (provider choice not benchmarked; FASHN unverified).
- Release gate: confirm hackathon prior-project reuse rules and document new work separately (`Styllo-Implementation-Backlog.md`).

## P3 - Nice to have

- Replace polling/lazy sweeps with a proper job runner; persistent webhook queue (see P1-3).
- Structured logging and metrics; no raw prompt/image logging exists today by design.
- Accessibility audit with screen readers (keyboard and focus work was a stated requirement in each module; no automated a11y test exists).
- Internationalisation beyond stylist en/te/hi.
- Optional experiments listed in the implementation backlog (historical concepts, invitation planning, tailoring guidance).


---

## M9 update (2026-12-19)

Final test numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off). Evidence and files: `docs/M9_VALIDATION.md`.

### Resolved in M9

| ID | Resolution | Evidence label |
|---|---|---|
| P0-1 | Disposable harness `server/scripts/mongo-test-harness.js` (loopback replica set, refuses non-test URIs, cleans only its own mongod and directory). Parity contracts for commerce, auth, kiosk, wardrobe, suppliers, developer, storefront, analytics. Gate reconnect: 503 while down, recovers on demand, never serves memory. Lane-reported full suite on real Mongo **564/564**. Defects found and fixed: concurrent first stock-in, `listStores` collation, injected clock, wear-log order, `ready()` waits for developer and storefront stores, TTL indexes, concurrent same-key reservation replay, register rollback orphan merchant, persisted session generation counter, partial indexes for order sweeps, memory first-writer-wins | `[real Mongo, local]`. **Atlas never touched** |
| P0-2 | `e2e/` Playwright harness (isolated stack, Chrome, desktop + mobile viewport emulation). Specs: legacy, consumer, merchant, commerce, kiosk (2 to 3 contexts), platform, pwa, mirror, stylist | `[browser]`, simulated camera/speech, `[sandbox]` |
| P0-3 | R-SEC and R-QA were completed earlier; R-FINAL-SEC (M9) found no critical or high issues | review |
| P0-6 | Kiosk staff exit needs an owner-set PIN (scrypt + pepper, no default, lock after 5, owner unlock/reset) or staff sign-in; the PIN check is serialized; the kiosk wipe also clears `styllo.*` and `styllo_admin_token` | `kiosk/__tests__/exitPin.test.js`, `[browser]` |
| P1-3 | Webhook retry: at-least-once, stable `Styllo-Event-Id`, ordering not guaranteed, 6 attempts with backoff 10 s x 2^(n-1) capped at 1 h, persisted retry resumes at boot (dispatcher started in `server/index.js`), lease claim. Still per-process timers: not proven across several instances | `developer/__tests__/webhook-delivery.test.js` |
| P1-4 | Online orders appear in merchant analytics once per transition (paid, declined, cancelled, full/partial refund; partial refund counts money only); restock reason "adjustment" | `analytics/__tests__/commerce-confirm.test.js` |
| P1-5 | `server/scripts/reconcile-dry-run.js` (`--demo`, `--memory`, `--fixture`, `--uri` local test DB only). It never writes | `storefront/__tests__/reconcile.test.js` |
| P1-6 | Mirror generation is metered. Sample is never charged. Live **unattributed** is not charged but capped (global cap + `MIRROR_ANON_DAILY_PER_IP`=5; optional `MIRROR_REQUIRE_ATTRIBUTION=1`). Live **attributed** (header `X-Styllo-Tryon-Session` or `X-Styllo-Kiosk-Token`) uses a credit hold, settles or refunds, idempotent per key, and returns 402 before calling the provider. Caps: `DEVELOPER_TRYON_MAX_GENERATIONS`=3 per session, `MIRROR_MERCHANT_HOURLY_CAP`=30. The stylist is not metered (no paid generation) | `mirror/__tests__/{metering,caps}.test.js`; live path **NOT RUN** |
| P2-6 | Groq defaults changed to `openai/gpt-oss-20b` (fallbacks `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`); availability of text models checked with the free models endpoint. Vision default `qwen/qwen3.8-27b` remains **unverified for images** | `[LIVE-FREE]` |
| P1-1 (follow-up) | The product photo is now preloaded as the garment reference when the product's same-origin image route is used (jpeg/png/webp, <= 700 KB, sanitized; never auto-generates; fallbacks exist) | `mirror/__tests__/productPreload*.test.js` |

### Still open or new after M9

| Priority | Item | Detail |
|---|---|---|
| P0 | Live paid generation never exercised in M9 | Cloudflare generation, Groq vision and `--live-paid` smoke are **NOT RUN**. Needs an explicit budget decision |
| P0 | The user's `.env` can spend money by default | `MIRROR_PROVIDER=cloudflare`, `MIRROR_LIVE_ENABLED=true`, cap 10. Use `scripts/demo-local.ps1` for demos. Also `NODE_ENV`/`ADMIN_TOKEN`/`AUTH_SECRET` unset |
| P0 | P0-5 supplier signup has no email verification | Unchanged |
| P0 | P0-7 trial requests after the shopper wipe | Not confirmed fixed by any M9 lane report; parent to verify |
| P1 | Rate limits, caps, webhook leases are per process | Multi-instance behaviour untested |
| P1 | Real-device verification | Microphone, camera, PWA install, phone QR scan (checklist in HACKATHON_DEMO) |
| P1 | Mongo list caps (Mongo mode only) | Stores 2000, inventory 20000, pending deliveries 5000, wardrobe 2000 per kind per user, kiosks 100. Beyond these the lists are truncated |
| P1 | No lint script | Not configured, **NOT RUN** |
| P1 | P1-11 single test command | Server and client still have no `npm test`; `e2e/` has its own scripts (`cd e2e; $env:E2E_WORK_DIR="$env:TEMP\styllo-e2e"; npx playwright test`) |
| P2 | P2-7 fixed QR target on the Style DNA card | Unchanged |
| P2 | Stylist AI-06 group planning, LangGraph decision | Revisit only with a demonstrated need (STYLIST_AUDIT section 7) |
| P2 | FASHN wrapper | Not built; unverified |
