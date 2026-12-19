# Styllo - Decision log (ADR style)

Each entry records a decision that is visible in code or in `docs/AGENT_TASKS.md` / the PRD, with its reason and consequences. Status is "Accepted" for everything currently implemented. Snapshot 2026-12-19 (ADR-01 to ADR-21 are the original log; **ADR-22 onward were added in M9**). Where a decision's origin is inferred rather than stated, it says so.

---

## ADR-01 No new dependencies for crypto; use Node and browser built-ins
- **Decision:** Passwords use `crypto.scrypt`; tokens are HMAC-SHA256 signed strings; API keys are HMAC-hashed; webhook signatures are HMAC-SHA256; handoff/kiosk/order tokens are HMAC; voice uses the Web Speech API. Rule stated in AGENT_TASKS shared rules ("No new dependencies unless unavoidable").
- **Why:** Smaller attack surface, no supply-chain additions, easy to audit.
- **Consequences:** Tokens are a custom format (`v1.<claims>.<sig>`, `k1.` for kiosks), not standard JWT; no key rotation for `AUTH_SECRET` besides replacing it (all tokens invalid). Needs independent security review (R-SEC pending).

## ADR-02 Repository pattern with a first-class memory mode
- **Decision:** Services take `ctx = { repo, now }`; `COMMERCE_STORE=memory` runs everything without MongoDB; Mongo repos mirror the memory repos.
- **Why:** Tests and demos run offline with no database and no secrets; fake clock makes expiry testable.
- **Consequences:** ~~Everything is verified in memory mode only; Mongo parity is a documented gap (one skipped parity test).~~ **M9:** parity now runs against a disposable local mongod (ADR-23). Memory mode loses state on restart.

## ADR-03 Server must start without MongoDB
- **Decision:** `connectDB()` failure is caught at startup; DB-backed routes degrade (`503 unavailable` via `createGate`) instead of crashing.
- **Why:** PRD "reported issue: startup dependence on MongoDB".

## ADR-04 No silent provider fallback
- **Decision:** `MIRROR_PROVIDER` is exactly one of `fixture | cloudflare | fashn`. If it is unavailable or fails, the request fails with a clear code; the server never switches to another provider or to sample output.
- **Why:** Avoid unexpected spend/data transfer and avoid showing a fake result as real.
- **Consequences:** Misconfiguration surfaces as `503 unavailable` (`MirrorError`). Unknown provider names fall back to sample (`fixture`) with an explicit `reason` in `/api/mirror/config`.

## ADR-05 Live generation is opt-in, consented and capped
- **Decision:** Paid calls need `MIRROR_LIVE_ENABLED=true`, credentials, and per-request consent bound to the provider; `MIRROR_MAX_LIVE_CALLS` caps live calls per server run; identical request keys reuse a job; one active job at a time.
- **Why:** PRD cost control and consent requirements; PRD "No voice or gesture alone can authorize spending".

## ADR-06 Sample (fixture) mode is the default
- **Decision:** `MIRROR_PROVIDER=fixture` returns the person photo flagged `sample: true`, no AI, no network.
- **Why:** Demos and tests work with no keys; results are always labelled as samples.

## ADR-07 Sandbox-only payments with exactly two test cards
- **Decision:** The storefront provider accepts only `4242 4242 4242 4242` (succeeds) and `4000 0000 0000 0002` (declined); any other number is rejected before processing; only last four digits of a test card are kept; responses carry `X-Styllo-Sandbox: true`; plan changes never charge.
- **Why:** Real card data must never be accepted, stored or logged in a prototype.
- **Consequences:** Not a payments integration. A real PSP adapter, webhooks and reconciliation are future work.

## ADR-08 No fabricated analytics, stock, prices, scores or trends
- **Decision:** Dashboards compute from recorded events and rows; missing data is `unavailable`/`insufficient`; demo records carry `demo: true` and are labelled "Demo data"; stylist prices/stock/totals are computed from the catalog, never by the LLM; B1-LEGACY removed fabricated scores, random ranks and "LIVE" claims from Styllo 1.0.
- **Why:** AGENT_TASKS shared rules; PRD acceptance checks ("No uncalibrated accuracy percentage", "No fabricated rankings").

## ADR-09 On-device ML for skin, pose and garment; image-mode MediaPipe for stills
- **Decision:** Skin tone/undertone (face-api.js), pose/face landmarks (MediaPipe) and apparel detection (YOLOv8n ONNX) run in the browser; the pose landmarker runs in video mode for the live Auto preview and is switched to **image mode** (`setOptions({ runningMode: "IMAGE" })`, then back) for single still frames such as One Shot (`client/src/mirror/auto/personDetector.js`); model files are fetched once by `npm run setup:mirror-models`, hash-verified, git-ignored, and excluded from the service worker cache.
- **Why:** Privacy (photos stay in the tab until the user chooses to generate) and deterministic single-frame results.
- **Consequences:** Needs a model download and WASM runtimes; AGPL/CC licence review before redistribution.

## ADR-10 Tenant scope comes from the token, never from the request
- **Decision:** `req.merchantId` is read from the verified token; every merchant query is scoped; the user record is re-read each request so deactivation/role change applies immediately.
- **Why:** Tenant isolation (AGENT_TASKS auth contract).

## ADR-11 Kiosk devices hold a separate, store-scoped, revocable credential
- **Decision:** Kiosk tokens use a domain-separated HMAC key and a `k1.` prefix, bind one merchant and one store, are checked against a server record on every call, last 12 h, and can be revoked by staff.
- **Why:** A shared screen must not hold a staff login; user tokens are rejected on kiosk routes and vice versa.
- **Consequences:** ~~The on-screen "Staff" exit currently needs no staff credential (open risk P0-6).~~ **Superseded by ADR-26 (M9).**

## ADR-12 Single-use, short-lived, product-ID-only QR handoff
- **Decision:** Handoff codes expire in 10 minutes, carry at most 8 items, share product/variant IDs only, redeem once, and die when the shopper session is reset.
- **Why:** PRD BIZ-04 ("Default to product IDs only. Second redemption fails").

## ADR-13 Idempotency everywhere money, stock or credits move
- **Decision:** Stock movements, reservations, refunds, credit spend/top-up and catalog sync use idempotency keys with a unique-key claim; stock never goes below zero (conditional atomic updates); reservations hold stock for 24 h; storefront checkout holds for `STOREFRONT_HOLD_MINUTES` (default 15).
- **Why:** PRD CON-07 / T06 / T13.

## ADR-14 Two key types for the public API
- **Decision:** `pk_test_` publishable keys are browser-safe (origin allowlist, read + try-on scopes only); `sk_test_` secret keys are server-only and rejected when used from a third-party browser origin. Keys are shown once, stored hashed, and all keys are test mode.
- **Why:** PRD CON-03 ("Browser code has no server secret").

## ADR-15 Signed webhooks with a replay window
- **Decision:** `Styllo-Signature: v1=<HMAC-SHA256(secret, "<timestamp>.<raw body>")>`, a fresh timestamp per attempt, 5-minute tolerance, multiple `v1=` values accepted during secret rotation; HTTPS-only and no private/loopback targets in production, with a DNS-rebinding check at delivery.
- **Why:** SSRF and replay protection.

## ADR-16 Hardening defaults
- **Decision:** Admin routes need `ADMIN_TOKEN` (production without it = disabled; development without it = loopback only); CORS is an allowlist; rate limits run before body parsing; errors never leak stack traces; `/api/v1` has its own wildcard CORS because it uses bearer tokens, not cookies, with real origin enforcement per publishable key.
- **Why:** PRD release gate and B1-SEC.

## ADR-17 Service worker caches only an allow-list
- **Decision:** App shell and hashed build assets only; everything under `/api`, model files, user images and cross-origin requests are never cached.
- **Why:** Private/dynamic data and multi-megabyte models must not enter the SW cache.

## ADR-18 Deterministic first, LLM as optional assist
- **Decision:** The stylist engine parses and constrains with rules (en/te/hi); an LLM may parse a message the rules could not, or rephrase an already computed reply, but the rephrase is rejected if it adds any number not in the computed facts; failures fall back to rules, with a circuit breaker.
- **Why:** PRD AI-04 ("enforce budget and availability outside the LLM").

## ADR-19 Wardrobe, suppliers and kiosk never take external actions on their own
- **Decision:** Supplier flows (RFQ, quote, request approval, PO transition) are explicit calls by signed-in users and place no external order; digitization drafts are never auto-published; wardrobe suggestions (category, pattern, material) are labelled suggestions, unknown stays unknown.
- **Why:** PRD BIZ-01 / WR-01.

## ADR-20 Standard envelope for new modules; legacy routes keep their shape
- **Decision:** New modules return `{ success, data }` / `{ success: false, error: { code, message } }`. Styllo 1.0 routes keep `message` plus `error`, and Mirror keeps its original flat shape (`success`, `config`, `code`, `message`) to avoid breaking the existing client.
- **Consequence:** Clients must handle three shapes; see API_DOCUMENTATION.

## ADR-21 File ownership per agent, lead integrates mounts
- **Decision:** Each agent owns an exclusive file set (AGENT_TASKS); route mounting and `App.jsx` are lead-owned; nobody commits, resets or deletes others' files.
- **Why:** Parallel work on a dirty tree without conflicts. Incident recorded when a kiosk agent killed processes on 3001.


---

# M9 decisions (2026-12-19)

## ADR-22 Keep the stylist deterministic; no LangGraph or LangChain
- **Decision:** The stylist stays a parser + retrieval + composer + templates pipeline with an optional, validated Groq phrasing step and an `understand()` fallback. No agent framework, tool-calling loop or graph is added. None exists in any manifest, lockfile, `node_modules` or source file today.
- **Why:** Every reproduced defect (D1 to D14, A1 to A3 in `docs/STYLIST_AUDIT.md`) was a rule, data or validation bug that a framework would not have fixed. Determinism keeps budget, stock and totals outside the model (extends ADR-18).
- **Consequences:** Revisit only for a demonstrated need such as resumable multi-step approvals across sessions (AI-06 group planning). The Claude Code subagents used to build the project are development tools, not part of the runtime.

## ADR-23 Disposable, local-only real-database tests
- **Decision:** `server/scripts/mongo-test-harness.js` starts a throwaway loopback mongod (replica set unless `--standalone`), hands out only `127.0.0.1`/`localhost` URIs whose database name contains `test`, stops only the PID it started and deletes only the directory it created. Repository parity is tested through shared contracts (`parityKit`) for commerce, auth, kiosk, wardrobe, suppliers, developer, storefront and analytics.
- **Why:** Prove the Mongo repositories behave like the memory ones (atomicity, idempotency, TTL, ordering) without any risk to real data. Atlas was never touched.
- **Consequences:** Needs a local `mongod`. A production Atlas run is still an unmet prerequisite.

## ADR-24 Mongo mode never falls back to memory silently
- **Decision:** While Mongo is down the storage gate answers 503 and recovers on demand; it never serves memory. Production refuses `COMMERCE_STORE=memory` unless `COMMERCE_ALLOW_MEMORY_IN_PRODUCTION=1`. Readiness waits for all stores and their indexes.
- **Why:** Silent fallback would show stale or empty data and lose writes on restart (same principle as ADR-04).
- **Consequences:** An outage is visible. Mongo-only list caps apply (stores 2000, inventory 20000, pending deliveries 5000, wardrobe 2000 per kind per user, kiosks 100).

## ADR-25 Provider error semantics
- **Decision:** 401/403 stop immediately (`AI_AUTH_FAILED`) and open the stylist breaker (two messages with a rejected key = one provider call); 404 tries the next model; 429 gets bounded retry; timeouts really abort the request; malformed JSON is `AI_BAD_RESPONSE`; a vision request never falls back to a text model. Defaults: text `openai/gpt-oss-20b`, fallbacks `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` (`allam-2-7b` dropped); vision `qwen/qwen3.8-27b` is **unverified for images**.
- **Why:** The old chain made a 404 on every call and retried an invalid key on three models.
- **Consequences:** `GET /api/admin/ai-status` and `server/scripts/smoke-providers.js` give a free health view; paid checks need `--live-paid --i-understand-this-costs` (not run in M9).

## ADR-26 Kiosk exit needs an owner-set PIN or staff sign-in
- **Decision:** `POST /api/kiosk/exit|end` verify an owner-provisioned PIN (scrypt + pepper, no default, serialized check, lock after 5 failures, owner unlock/reset). Staff may instead sign in and end the kiosk. A kiosk wipe clears `styllo.*` and `styllo_admin_token`.
- **Why:** Supersedes the open risk in ADR-11 / MASTER_BACKLOG P0-6.
- **Consequences:** An owner must set a PIN before staff can use the device exit.

## ADR-27 Mirror metering: sample is free, unattributed live is capped, attributed live is credit-held
- **Decision:** Sample generations are never charged. Live unattributed requests are not charged but are limited by a global cap and a per-IP daily cap (default 5), optionally refused (`MIRROR_REQUIRE_ATTRIBUTION=1`). Live attributed requests (try-on session or kiosk token header) hold credits, settle or refund, are idempotent per key, and return 402 before the provider is called. Further caps: 3 generations per try-on session, 30 per merchant per hour. The stylist is not metered because it makes no paid generation.
- **Why:** Cost control with a clear owner of every paid call (extends ADR-05).
- **Consequences:** All counters are per process; multi-instance deployments multiply them.

## ADR-28 Webhooks are at-least-once and unordered
- **Decision:** Stable `Styllo-Event-Id` (also the body `id`), six attempts with backoff 10 s x 2^(n-1) capped at 1 h, retries persisted and resumed at boot by a dispatcher started from `server/index.js`, lease claim per delivery. Ordering across events is not promised. `reservation.created` is emitted once with ids, quantity, status and expiry only.
- **Why:** Honest delivery semantics; receivers dedupe on the event id.
- **Consequences:** Receivers must be idempotent and must not depend on order. Supersedes the in-process-only note in ADR-15's consequences and MASTER_BACKLOG P1-3.

## ADR-29 Chat can propose, never commit
- **Decision:** The stylist may return actions, but `reserve` is a confirmation-required action; payment and scope-changing intents are refused in chat; no voice or text alone can spend credits (extends ADR-05 and the PRD rule).
- **Why:** AI-05.
- **Consequences:** The client shows a confirm step; Cancel does nothing.

## ADR-30 Public AI status is coarse
- **Decision:** Public stylist responses and `/api/stylist/config` expose only `ok`, `not_needed`, `invalid_output`, `disabled` or `unavailable`; provider detail stays in server logs and the admin probe. Replies and the UI state when AI was not used, and the privacy line names Groq in en/te/hi.
- **Why:** Honesty to the shopper without leaking provider internals.

## ADR-31 Minimum personal data in merchant views
- **Decision:** Merchant reservation lists show product and store names and the customer display name only: no email, no `customerId`. Order capability tokens expire after 30 days and only the invoice route accepts `?token=`. A browser test asserts the email is absent.
- **Why:** Least privilege for tenant staff (R-FINAL-SEC).

## ADR-32 Isolated, keyless test and demo stacks
- **Decision:** The Playwright harness (`e2e/`) and the demo launcher (`scripts/demo-local.ps1`) start their own API with memory mode, fixture Mirror, blank provider keys and random secrets, refuse the developer's ports, and stop only processes they started. Tests are labelled `[no AI]`, `[simulated camera]`, `[simulated speech]`, `[sandbox]`.
- **Why:** Verify and demonstrate without touching `.env`, paid providers or the developer's own server (see the port-3001 incident in AGENT_TASKS).
- **Consequences:** Real-device behaviour (camera, microphone, PWA install, phone QR) still needs the manual checklist in `docs/HACKATHON_DEMO.md`.

# M10.1 decisions (2026-12-20)

## ADR-33 Build M10.1 on the existing engine; no LangGraph yet
- **Decision:** The intelligence foundation is a hook object (`createIntelligence`, hooks `before`, `after`, `view`) added to the M9 engine behind `STYLIST_ENGINE` (default `legacy`). Interpretation produces a validated `TurnPatch` of edits; a fixed table maps intent to step; native steps answer from stored state; search and edit turns still execute in the M9 flow. LangGraph and LangChain are not installed and no experiment branch exists.
- **Why:** The reproduced failures in `docs/M10_DESIGN_REVIEW.md` section 2 were rule and state bugs (typed pending question, redisplay regenerating looks, a non-durable thread, parser gaps) that a graph runtime does not fix by itself. Keeping the M9 flow keeps its security and its tests. Extends ADR-22.
- **Consequences:** `docs/M10_2_LANGGRAPH_READINESS.md` records which steps could become graph nodes and what the experiment would measure. The trigger to revisit stays the same as in ADR-22: durable approvals for actions that execute.

## ADR-34 The structured-output route is separate from the generic text route
- **Decision:** Strict-schema calls (`llm.interpretR`, `groqService.getStructuredJson`) go to exactly one model chosen from `server/src/config/modelCapabilities.js` (default `openai/gpt-oss-20b`). There is no fallback chain: 404, "model not found" or a schema rejection is `AI_STRUCTURED_UNSUPPORTED` and is reported, not retried elsewhere. An override model needs a documented or probed strict-schema status and a price not above `openai/gpt-oss-120b` unless explicitly allowed. Escalation to 120b is off unless `STYLIST_INTERPRET_ESCALATION=on` with a positive `STYLIST_INTERPRET_ESCALATION_MAX`. The route shares the enable flag, failure breaker and auth stop with the text calls and has its own "unsupported" breaker.
- **Why:** The generic text chain would reach `qwen/qwen3.8-27b` ($0.80 in, $4.00 out per 1M tokens, about ten times the output price of 20b) and models with different structured-output behaviour. A silent switch changes cost and behaviour (extends ADR-04 and ADR-25).
- **Consequences:** `strictSchema: "documented"` comes from the Groq docs read on 2026-12-19; it becomes `probed` only after an approved live call. Groq documents that structured outputs do not support streaming or tool use.

## ADR-35 Durable conversations use a revision compare-and-set; locks are per process
- **Decision:** `StylistConversation` documents (collection `stylist_conversations`) are written with `updateOne({ _id, rev: prevRev, owner, scope })`; a stale writer gets `conversation_conflict`, which the route returns as 409 `conversation_busy`. In-process turns of one conversation are serialised by `store.exclusive`. Sliding 30-minute TTL (index plus a check on every read). The store never connects by itself and never falls back to memory: while disconnected it throws `store_unavailable` (503). A sanitiser drops coordinates, photos, data URLs, provider payloads and credentials before any write.
- **Why:** The M9 queue serialised turns only inside one process and the store was lost on restart. Extends ADR-24.
- **Consequences:** Chat text (last 12 lines: shopper lines up to 300 characters, assistant lines up to 2,000) is stored for up to 30 minutes after the last turn in Mongo mode; privacy notices must say so. Atlas and multi-instance behaviour are not tested.

## ADR-36 Preferences are proposals; permanent saving is deferred
- **Decision:** "Remember" and "forget" produce a proposal and a typed question. Only an accepted proposal changes anything, and only for the current conversation (`sessionPrefs`, the next search's constraints). The shopper's own word is kept next to the normalised value; "ivory" is never turned into "cream". No profile write exists.
- **Why:** The M9 engine silently added a wrong colour and rebuilt the looks. Saving to a profile is a consent and approval question for the later approval milestone (extends ADR-29).
- **Consequences:** The reply says plainly that permanent saving is not available yet.

## ADR-37 The anonymous stylist client id persists in sessionStorage
- **Decision:** The browser keeps the random anonymous client id (`styllo.stylist.client`) and the conversation pointer (`styllo.stylist.conversation`, 30-minute expiry) in `sessionStorage`; never messages, photos or outfits. The kiosk wipe clears every `styllo.*` key. The id travels in the body for chat and in the query for GET and DELETE.
- **Why:** Without a stable id an anonymous conversation could not be resumed after a refresh, because ownership is bound to that id (the store binds a conversation to its owner, so a stable owner id is required).
- **Consequences:** Closing the tab ends the session. The id is not personal data but can appear in access logs because of the query string.

## ADR-38 The manual Groq script must not run under the test runner; quote the test glob
- **Decision:** `server/test-groq.js` exits immediately when `NODE_TEST_CONTEXT` is set. The supported server test command is `node --test "src/**/*.test.js"` from `server/`.
- **Why:** Plain `node --test` discovered and ran that file, which makes a real Groq call when a key is configured; a baseline run may have done so. No automated test may spend money.
- **Consequences:** Documentation and scripts use the quoted glob. The only paid path in M10.1 is `eval-stylist-live.js --live --i-understand-this-costs`, and it was not run.
