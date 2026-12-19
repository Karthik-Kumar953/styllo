# M10.1 "Intelligence Foundation": implementation record

Status date: 2026-12-20. Scope: the first slice recommended by `docs/M10_DESIGN_REVIEW.md` section 3, built on the M9 stylist engine behind a flag. Companion documents:

- `docs/M10_1_ARCHITECTURE.md`: turn flow, state, store, trust boundaries.
- `docs/M10_1_CONVERSATION_EVALUATION.md`: the nine-turn before/after, language matrix, offline corpus, and what is not evaluated.
- `docs/M10_2_LANGGRAPH_READINESS.md`: what a LangGraph adoption would involve (LangGraph was not installed).
- `docs/PRD_IMPLEMENTATION_MATRIX.md`: requirement-by-requirement audit of the PRD against the code (written by the PRD audit lane, Lane E; read it for the status of every PRD ID, including the AI-01 to AI-06 rows).

Evidence labels used below: **lead-verified** (run by the lead, 2026-12-19/20), **lane-reported** (stated by an implementation lane, not re-run by the docs author), **observed** (run by the docs lane while writing), **placeholder** (a result that is not final yet is shown as a placeholder token, which the lead replaces after the final full run).

## 1. Honest summary

- M10.1 adds an **opt-in intelligence engine** to the stylist. The default is still the M9 engine (`STYLIST_ENGINE=legacy`).
- It fixes the defects the design review reproduced on M9: a lost count ("two looks"), a short answer such as "Shirt." starting a new search, "show the second look again" rebuilding looks and undoing an edit, a conversation lost on refresh or restart, and "remember I like ivory" silently adding cream.
- It works **without any AI model**. Interpretation is deterministic rules by default. A strict-schema model call (Groq `openai/gpt-oss-20b`) is implemented and switched on only when a key is configured and `STYLIST_LLM` is not `off`.
- **No live model call was made by M10.1 code or tests.** Live interpretation quality, latency and cost are unmeasured. The only paid path is `server/scripts/eval-stylist-live.js --live --i-understand-this-costs`, and it was not run.
- Permanent preference saving is **not** built. Accepted preferences apply to the current conversation only (deferred to the approval milestone).
- LangGraph was not installed and no experiment branch exists.

## 2. What changed, by module

### 2.1 Server: new files

| Path | What it is |
|---|---|
| `server/src/services/stylist/intelligence/contracts.js` | Shared contracts: intents, slots, edit ops, limits, `TurnPatch`, state additions, store interface, DTO additions |
| `server/src/services/stylist/intelligence/turnPatch.js` | Strict-schema `TURN_PATCH_SCHEMA`, `validateTurnPatch`, term normalisation, `fromParsed` (rules to patch), `toLegacyParsed` (patch to M9 request) |
| `server/src/services/stylist/intelligence/interpret.js` | `interpretMessage`: tapped chip, explicit rules, one strict-schema model call, validation, cross-checks, deterministic fallback, optional escalation (off) |
| `server/src/services/stylist/intelligence/pipeline.js` | `createIntelligence` (`before`, `after`, `view`) and the modular steps |
| `server/src/services/stylist/intelligence/looks.js` | Versioned look registry (immutable snapshots, previous version, compare, caps) |
| `server/src/services/stylist/intelligence/pending.js` | Typed pending question: create, answer, expire, public shape |
| `server/src/services/stylist/intelligence/preferences.js` | Preference proposals (propose, apply for this conversation, dismiss) |
| `server/src/services/stylist/intelligence/replies.js` | Native en/te/hi reply templates |
| `server/src/services/stylist/engineFactory.js` | `STYLIST_ENGINE` selection (legacy default) |
| `server/src/services/stylist/storeFactory.js` | `STYLIST_STORE` selection (memory or mongo) |
| `server/src/services/stylist/conversationStore.mongo.js` | Durable store: compare-and-set `save`, TTL, sanitiser, `store_unavailable` |
| `server/src/models/StylistConversation.js` | Mongoose model, collection `stylist_conversations`, TTL index on `expiresAt`, index on `owner` |
| `server/src/config/modelCapabilities.js` | Manifest for the structured route: documented strict-schema models, prices, roles, model picker, cost estimator |
| `server/scripts/eval-stylist-live.js` | Offline corpus evaluation (48 cases) and the guarded live evaluation |

New and extended server tests (names; counts are in section 8):

- `server/src/services/stylist/__tests__/`: `intelligenceNineTurn`, `intelligenceVersions`, `intelligencePending`, `intelligencePreferences`, `intelligenceSafety`, `turnPatch`, `interpret`, `conversationStoreM10`, `conversationStore.mongo-parity`, `m10Route`, `m10EngineRestart.mongo-parity`, plus the shared kit `fixtures/intelligenceKit.js` and the synthetic catalogue fixture.
- `server/src/services/__tests__/`: `groqStructured`, `modelCapabilities`, `evalStylistLive`.

### 2.2 Server: modified files

| Path | Change |
|---|---|
| `server/src/services/stylist/engine.js` | `createEngine({ intelligence })`: three hooks (`before`, `after`, `view`); the lock-and-save path through `store.exclusive` and `store.save`; `engine.view()` for restore; `meta.engine` and `meta.persistence`; new optional DTO fields. Retrieval, composer, budget, stock and totals are unchanged M9 code. |
| `server/src/services/stylist/conversationStore.js` | Memory store gains `save`, `exclusive`, `kind`, `hydrateState` and the M10 state defaults; the legacy surface (including `conv.queue`) is kept |
| `server/src/services/stylist/llm.js` | `interpretR` (structured route with its own "unsupported" breaker; shares the enable flag, failure breaker and auth stop); the M9 `understandR` and `phraseR` are unchanged |
| `server/src/services/groqService.js` | `getStructuredJson`: one model, `response_format` strict `json_schema`, no fallback chain, timeouts, one bounded 429 retry, auth stop, `AI_STRUCTURED_UNSUPPORTED` |
| `server/src/routes/stylist.js` | `answer` request field, `GET /api/stylist/conversations/:id`, 409 `conversation_busy`, 503 `stylist_unavailable`, engine from `engineFactory` |
| `server/test-groq.js` | Exits immediately under the test runner (`NODE_TEST_CONTEXT`); see section 7 |
| `.env.example` | Documents the `STYLIST_*` variables (section 4) |
| `e2e/support/stack.js` | Passes `STYLIST_ENGINE` (from `E2E_STYLIST_ENGINE`, default legacy) and `STYLIST_STORE=memory` to the isolated API |

### 2.3 Client (`client/src/stylist/`)

- `stylistStorage.js`: the conversation id and the anonymous client id live in `sessionStorage` (`styllo.stylist.conversation` with a 30-minute client-side expiry, and `styllo.stylist.client`). Messages, photos and outfits are never stored in the browser. The kiosk wipe clears `styllo.*`, so both keys go with it.
- `stylistConversation.js`: reducer for turns, restore after refresh, clear; normalisers for the optional `pendingQuestion`, `proposals` and `comparison` fields; a ticket so a stale response never overwrites a newer one; `buildChipRequest` sends the tapped choice as `{ message: label, answer: { questionId, choiceId } }`.
- `stylistApi.js`: `answer` in the chat body, `fetchConversation` (GET restore), `clientId` in the query for GET and DELETE.
- `stylistView.js`, `StylistExtras.jsx`, `StylistApp.jsx`, `OutfitCard.jsx`, `strings.js`: choice chips for a pending question, a preference proposal card ("Remember ivory?" with the honest "this chat only" note), version badge and comparison view, restore on load. Texts in en/te/hi.
- Tests: `client/src/stylist/__tests__/` (`stylistStorage`, `stylistConversation`, `stylistState`, `strings`).
- Kiosk timers are unchanged: idle wipe 90 s with a 15 s warning, 150 s inside Mirror.

The whole `client/src/stylist/` directory is untracked in git in this working tree, so git cannot show which of its files predate M10.1.

## 2a. Fixes from the two independent reviews (2026-12-20)

A security review and a correctness review ran after integration. Neither found a critical issue. Every confirmed finding was fixed and has a regression test (server: `intelligenceReviewFixes.test.js`, `conversationStore.mongo-fake.test.js`; client: `stylistRequest.test.js` and additions to the storage, state and conversation tests).

| Finding (severity) | Fix |
|---|---|
| An ordinal inside a short, unrelated message answered the open question, e.g. "why is look 1 good" accepted a pending preference (high) | A typed answer counts only when the message is essentially just the answer. A preference question accepts only a typed yes/no or a tapped chip, never an ordinal and never a model-made answer. |
| Model-proposed constraints were not checked against the message (medium) | A model value (gender, city, style, occasion, colours, exclusions, materials, categories, wardrobe-only, preference values) is kept only if the rules found it, the conversation already holds it, or the shopper's message contains the word. Dropped values are listed in `ai.notes`. |
| "Show previous version" after branching showed the abandoned branch (medium) | Each version records its parent; previous and compare follow the parent. |
| The anonymous client id travelled in the URL of restore and delete (medium) | It is sent in the `X-Styllo-Client` header (added to the CORS allow-list). |
| A rejected model answer showed "AI unavailable" (medium) | Only provider failures mark AI unavailable; rejected answers are reported publicly as `invalid_output`. |
| Restored transcripts were cut at 300 characters (low) | Assistant history lines are kept up to 2,000 characters. |
| Public `conversation.reason` said `owner_mismatch` / `scope_mismatch` (low) | Collapsed to `not_found` in responses; the engine keeps the detail internally. |
| Every message could make a paid call with no ceiling (low) | Daily per-process interpretation cap (`STYLIST_INTERPRET_DAILY_CAP`, default 2000). |
| Aborted first turns left empty Mongo documents (low) | The Mongo store inserts on the first successful save; a failed first turn leaves nothing. |
| "Forget my colour preference" also cleared colours the shopper asked for in the task (low) | It clears only values that came from accepted preferences. |
| DELETE answered "cleared" when the store failed (low) | Store errors now return 500/503. |
| Client id from `Math.random`, never rotated, created at app load (low) | `crypto.getRandomValues`; rotated on Clear and sign-out; created only on the first chat send. |
| Sending before the restore finished started a new conversation (low) | The composer waits for the restore (4 s fallback). |
| `server/test-groq.js` (a one-call paid script) ran under `node --test` (process) | It runs only when started directly; skipped in both test-runner isolation modes. |
| Restore and delete had only the general rate limit (low) | They use the stylist limiter too. |

## 3. What was preserved

- **Legacy engine is the default.** With `STYLIST_ENGINE` unset or `legacy`, none of the intelligence code runs and the in-memory store is used. An unknown value logs a warning and falls back to legacy.
- **M9 security and behaviour:** owner and scope binding of conversations; the neutral answer for foreign ids; per-IP rate limit on `POST /chat`; 128 kb body limit; the public AI-status collapse (`ok`, `not_needed`, `invalid_output`, `disabled`, `unavailable`); provider detail never in public responses; try-on and reserve are confirmation-required proposals only; payment is refused in chat; prices, stock and totals come from the catalogue, not from a model.
- **Public API is additive only.** Every M10.1 request and response field is optional; legacy fields keep their names and meaning. A client that ignores the new fields works as before.
- **User work in progress.** The working tree already held many uncommitted changes from earlier milestones and the user (`git status` lists them). Per the lead's brief those files were preserved; this docs lane made no git state change and edited only files under `docs/`.
- The existing hard rules (ADR-04 no silent fallback, ADR-05 live generation opt-in, ADR-18 deterministic first, ADR-24 Mongo never falls back to memory silently, ADR-29 chat can propose never commit) are unchanged and are what M10.1 builds on.

## 4. Configuration

Read from the process environment (the server loads `<repo>/.env` with `dotenv`, which never overrides a variable that is already set). Defaults are those in code; `.env.example` shows the same values.

| Variable | Default | Meaning |
|---|---|---|
| `STYLIST_ENGINE` | `legacy` | `legacy` = M9 engine (also the rollback setting). `intelligence` = M9 engine plus the pipeline. Unknown value = legacy with a warning. |
| `STYLIST_STORE` | unset | `memory` or `mongo`, used by the intelligence engine. Unset: memory when `COMMERCE_STORE=memory`, otherwise mongo. The legacy engine always uses its in-memory store. |
| `STYLIST_LLM` | `on` | `off` disables every stylist model call (text and structured) even when a key exists. |
| `STYLIST_INTERPRET_MODEL` | unset (`openai/gpt-oss-20b`) | Override for the structured route. Accepted only for a manifest model with a documented or probed strict-schema status and a price not above `openai/gpt-oss-120b`; otherwise ignored and the default is used. |
| `STYLIST_INTERPRET_TIMEOUT_MS` | `6000` | Budget for the one interpretation call (accepted range 500 to 60000). |
| `STYLIST_INTERPRET_ALLOW_EXPENSIVE` | unset | `on` allows a model dearer than 120b (for example `qwen/qwen3.8-27b`, $0.80 in and $4.00 out per 1M tokens). |
| `STYLIST_INTERPRET_ESCALATION` | `off` | `on` allows one retry on `openai/gpt-oss-120b` after invalid or unclear output. |
| `STYLIST_INTERPRET_ESCALATION_MAX` | `0` | Maximum escalations per server process. Escalation needs `on` and a value above 0. |
| `STYLIST_INTERPRET_DAILY_CAP` | `2000` | Interpretation calls per server process per UTC day, escalations included. `0` = no model calls. When spent, the rules answer and `ai.reason` is `budget` (public: `unavailable`). |
| `GROQ_API_KEY` | unset | Needed for any model call. Never printed or stored. |
| `COMMERCE_STORE` | see `.env.example` | `memory` also makes `STYLIST_STORE` default to memory. |
| `MONGODB_URI` | see `.env.example` | Needed for `STYLIST_STORE=mongo`. The stylist store never connects by itself; the server's existing connection is used. |
| `E2E_STYLIST_ENGINE` | unset | Test harness only: `intelligence` makes the Playwright stack run the intelligence engine. |
| `STYLLO_TEST_MONGO_URI` | unset | Tests only: a loopback database whose name contains `test` (set by `scripts/mongo-test-harness.js`). |

Fixed in code, not configurable: conversation TTL 30 minutes (sliding), memory cap 500 conversations, history 12 entries (shopper text at most 300 characters, assistant text at most 2,000), replay list 20, turn deadline 25 s, looks per conversation 12, versions per look 6, proposals 4, failure breaker 3 failures / 60 s, auth stop 10 minutes.

## 5. How to enable (PowerShell)

Warning first: a normal local start reads the repository `.env`. The project status document records that the user's own `.env` can enable live Mirror generation (`MIRROR_PROVIDER=cloudflare`, `MIRROR_LIVE_ENABLED=true`). Set the overrides below in the same shell so a test start cannot spend money, or use the isolated launchers (`scripts/demo-local.ps1`, the Playwright stack), which blank provider keys.

**Intelligence engine, memory store, no model (safest first run):**

```powershell
cd D:\Karthik\Karthik\Projects\styllo\server
$env:STYLIST_ENGINE = "intelligence"
$env:STYLIST_STORE = "memory"
$env:STYLIST_LLM = "off"
$env:MIRROR_LIVE_ENABLED = "false"
node index.js
```

**Intelligence engine with durable conversations (needs a reachable MongoDB):**

```powershell
$env:STYLIST_ENGINE = "intelligence"
$env:STYLIST_STORE = "mongo"
$env:STYLIST_LLM = "off"
$env:MIRROR_LIVE_ENABLED = "false"
node index.js
```

While MongoDB is disconnected, stylist requests return 503 `stylist_unavailable`; they do not fall back to memory.

**Add model interpretation** (not verified live): configure `GROQ_API_KEY` and remove `$env:STYLIST_LLM = "off"`. Every free-form message that the rules do not settle then makes one strict-schema call (default `openai/gpt-oss-20b`). Run the guarded live evaluation first (see `M10_1_CONVERSATION_EVALUATION.md` section 5) so you know accuracy and cost before real shoppers use it.

**Check what is running:** a chat response carries `meta.engine` (`legacy` or `intelligence`), `meta.persistence` (`memory` or `mongo`) and, for the intelligence engine, `meta.interpretation` (`model`, `deterministic` or `ui`).

**Run the browser suite against the intelligence engine:** `$env:E2E_STYLIST_ENGINE = "intelligence"` before `npx playwright test` in `e2e/` (the default is legacy).

## 6. Rollback

1. Set `STYLIST_ENGINE=legacy` (or remove the variable) and restart the server. This is the whole rollback; no data migration and no code change.
2. Conversations written by the intelligence engine stay in the `stylist_conversations` collection until they expire (30 minutes after their last save; MongoDB's TTL monitor deletes them about once a minute). The legacy engine uses its own in-memory store and does not read that collection.
3. A browser that still holds an intelligence conversation id gets the `not_found` notice and a fresh conversation from the legacy engine. Nothing breaks.
4. Documents written by M9 or by an earlier M10.1 build load into the intelligence engine without error (`hydrateState` supplies every new field).
5. To remove the collection immediately, an operator can delete `stylist_conversations`; it holds only expiring conversation state (section 8 of the architecture document lists what is stored).

## 7. Safety notes

- **`server/test-groq.js` is a manual one-call Groq script.** Plain `node --test` run from `server/` used to discover and execute it, so a real call may have happened during an earlier baseline run. It now exits immediately under the test runner (`NODE_TEST_CONTEXT`). Always run the server suite as `node --test "src/**/*.test.js"` from `server/`.
- **No live Groq call was made by M10.1 code or tests.** All structured-route tests use injected fakes or a stubbed `fetch`. The offline stubbed-fetch probe showed that groq-sdk 0.9.1 forwards a `json_schema` body with `strict: true` unchanged, so no SDK upgrade is needed to try it.
- The live evaluation script refuses to run without `--i-understand-this-costs`, caps calls (default 12, hard cap 40) and never prints the key.
- Real-MongoDB tests run only through `server/scripts/mongo-test-harness.js` against a disposable loopback `mongod` and a database whose name contains `test`. Atlas was never touched.
- Privacy: with the Mongo store, the last 12 chat lines (shopper up to 300 characters, assistant up to 2,000) and look snapshots are stored for up to 30 minutes after the last turn. Photos, image data, coordinates, provider payloads and credentials are never written. Details in `M10_1_ARCHITECTURE.md` section 8.

## 8. Test results

Run the server suite with the quoted glob (section 7).

| Suite | Command | Result |
|---|---|---|
| Server, memory store | `cd server; node --test "src/**/*.test.js"` | Final run (2026-12-20, lead, final tree): 845 tests, 756 pass, 0 fail, 89 skipped (Mongo-only) |
| Server on real local MongoDB | `cd server; node scripts/mongo-test-harness.js -- node --test --test-concurrency=1 "src/**/*.test.js"` | Final run (2026-12-20, lead, final tree): 845 / 845 pass, 0 skipped. Run files one at a time: every parity file drops the shared test database. |
| Engine restart test | `m10EngineRestart.mongo-parity.test.js` | Final: 7/7 on the harness; 3 pass + 4 Mongo-only skipped without it |
| Route and factory tests | `m10Route.test.js` | Final: 5/5 |
| Nine-turn conversation tests | `intelligenceNineTurn.test.js` | Final: 12/12 (six language forms, deterministic and scripted) |
| Store contract on real Mongo | `conversationStore.mongo-parity.test.js` | Final: 26/26 on the harness (9 memory pass + 17 Mongo-only skipped without it) |
| Interpretation lane tests | `turnPatch`, `interpret` | Final: 81/81 (turnPatch + interpret after review fixes; the lane total of 97 also counted the Groq, capability and eval tests) |
| Pipeline lane tests | `intelligence*.test.js` | Final: 111/111 (including the 18 review-fix tests) |
| Offline evaluation | `node scripts/eval-stylist-live.js --offline` | Final: deterministic 46/48, scripted 48/48 |
| Client unit | `cd client; node --test "src/**/*.test.js"` | Final: 345 / 345 |
| Client build | `cd client; npx vite build --outDir $env:TEMP\styllo-build-check` | Final: OK (`npx vite build`, built in 19.6 s) |
| Browser e2e, legacy engine | `cd e2e; npx playwright test` | Final: 74 passed, 0 failed, 14 skipped (12 = intelligence spec self-skips, 2 = M9 baseline skips) |
| Browser e2e, intelligence engine | `$env:E2E_STYLIST_ENGINE="intelligence"; npx playwright test` | Final: 86 passed, 0 failed, 2 skipped (desktop + mobile Chrome) |

The numbers prove the code behaves as the tests describe on the synthetic catalogue with deterministic or scripted interpretation. They do not prove live model behaviour, Telugu or Hindi reply quality as judged by a speaker, behaviour on a real device, or multi-instance operation.

## 9. Live versus simulated

| Capability | Mode in tests and the default run | Status |
|---|---|---|
| Interpretation by rules (en, te, hi; script and Roman) | Real code, no AI | Tested offline (48-case corpus: 46 pass; two cases need a model) |
| Interpretation by a model (Groq strict schema) | **Not run.** Tests use a scripted stand-in that returns the ideal patch, or injected fakes | Implemented; capability `documented` from Groq docs on 2026-12-19, never `probed` |
| Reply text | Native templates (en/te/hi) | Template quality not reviewed by a Telugu or Hindi speaker |
| LLM phrasing of replies (M9 `phraseR`) | Unchanged from M9, off without a key | Not re-tested live |
| Conversation persistence, memory store | Real | Tested |
| Conversation persistence, Mongo store | Real MongoDB through the disposable harness | Tested locally; **Atlas not tested** |
| Catalogue | Synthetic Hyderabad fixture in tests; demo seed in memory mode | Real merchant catalogues not used |
| Try-on hand-off | Proposal with `requiresConfirmation`; Mirror owns photo and consent | Mirror default provider is the fixture (sample) provider |
| Reserve | Proposal only, never executed in chat | Unchanged from M9 |
| Preference saving | This conversation only | Permanent saving deferred |
| Browser, camera, microphone, phone | Playwright with emulation, simulated camera and speech | Real devices not tested |

## 10. Known limitations

- No live model evidence (see above). Do not describe the intelligence engine as AI-verified.
- With a key configured, every free-form message that the rules do not settle makes one paid call. No cost has been measured.
- `mx14` ("more royal") and `mx15` ("lighter, maybe pastel") are intentionally model-only; without a working model they end in a clarification.
- Search, composition and budget enforcement are still the M9 code inside `engine.js` `execute()`. The modular names in `pipeline.js` for retrieval and composition are thin wrappers that production does not call.
- Materials are recorded and disclosed but the catalogue cannot filter by fabric yet.
- A pending question expires after two further turns. An unanswered preference proposal is then dismissed.
- An in-process lock serialises turns of one conversation in one process; across processes a stale writer gets 409 `conversation_busy` and must resend. A conversation created by a request without an id is not locked (nothing exists to race on).
- Hindi and Telugu replies are templates; catalogue names and store names stay as in the catalogue.
- Rate limits, breakers and the escalation budget are per process.
- The comment at the top of `server/src/routes/stylist.js` still says messages are "never logged or persisted"; that is true for the legacy store and not for the Mongo store (section 7).
- `GET /api/stylist/conversations/:id` is not behind the chat limiter (the general `/api` limiter applies).
- The client has no dedicated message for 409 `conversation_busy` or 503 `stylist_unavailable`: `StylistApp.jsx` maps only rate limit, message too long and timeout, and shows the generic "Couldn't reach the stylist" notice for everything else.
- Open items for later milestones: the approval flow and permanent preferences, live evaluation, a larger independent corpus, bilingual review, real-device checks, multi-instance tests (see `PRD_IMPLEMENTATION_MATRIX.md` for the PRD-level view and `M10_2_LANGGRAPH_READINESS.md` for the graph question).
