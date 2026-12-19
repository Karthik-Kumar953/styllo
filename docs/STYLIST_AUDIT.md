# Styllo stylist audit (M9A)

Status: **diagnosis complete (2026-12-19); repaired and re-verified in M9 (2026-12-19)**. §3 and §4 keep the original diagnosis (struck through where resolved); the current provider facts, defect status and repair results are in the "M9 update" blocks and §8.
Evidence modes are labelled: **BROWSER** (real UI on an isolated stack), **API** (direct HTTP), **CODE** (read with file:line), **LIVE-FREE** (free provider endpoint, no generation).

## 1. Plain-language answer

The customer-facing stylist is a **rule-based program with an optional AI rewrite step**, not an AI agent.

1. Keyword rules read the shopper's message (occasion, budget, colour, city, language).
2. Code searches the product catalogue and assembles outfits with fixed rules.
3. The reply text comes from pre-written templates in English, Telugu and Hindi.
4. Two optional Groq calls exist:
   - `understand()`, only when the keyword rules can't parse a message.
   - `phrase()`, which rewords the outfit reply.

   Both are skipped when `GROQ_API_KEY` is empty or `STYLIST_LLM=off`.

**LangGraph / LangChain: not present.** There are none in any `package.json`, lockfile, `node_modules` or source file, and no tool-calling loop or graph exists. The Claude Code subagents that built this project are development tools and are not part of Styllo's runtime.

**The inappropriate replies come mainly from Styllo's own rules, not from Groq.** They reproduce with no AI key at all (§4).

## 2. Runtime diagram

```mermaid
flowchart TD
  UI["StylistApp.jsx<br/>text box / voice (browser Web Speech)"] -->|POST /api/stylist/chat| RL["AI rate limiter<br/>middleware/rateLimit.js:48"]
  RL --> R["routes/stylist.js:44<br/>validate, 40/min"]
  R --> E["engine.chat<br/>engine.js:203"]
  E --> S["conversationStore<br/>in-memory Map, 30 min TTL<br/>keyed by random id only"]
  E --> P["parseMessage<br/>parser.js:130 + lexicon.js"]
  P -->|confidence low AND llm enabled| U["llm.understand()<br/>llm.js:101"]
  U --> G["groqService.generateText<br/>model chain env.js:32-36"]
  P --> M["mergeSlots<br/>engine.js:56-81"]
  M --> C["loadPool → catalogQuery.searchProducts<br/>catalog.js:132 / catalogQuery.js:61"]
  C --> K["composer.compose<br/>composer.js:103"]
  K --> T["replies.js templates<br/>deliver engine.js:490"]
  T -->|recommend path AND llm enabled| PH["llm.phrase()<br/>engine.js:520-533"]
  PH --> G
  T --> OUT["JSON: reply, outfits, actions, meta"]
  PH --> OUT
  OUT --> UI
```

## 3. Provider facts (LIVE-FREE, 2026-12-19, status codes only)

| Item | Finding |
|---|---|
| Groq key in the user's `.env` | **Valid**: `GET /openai/v1/models` returned 200. The earlier 401 no longer applies. |
| ~~Code default text model `groq/compound-mini` (`env.js:32`)~~ **superseded in M9, see below** | **Not offered to this account**, so every text call started with a 404. |
| ~~Fallbacks `qwen/qwen3.8-27b`, `allam-2-7b` (`env.js:34-36`)~~ **superseded in M9, see below** | Both offered. `allam-2-7b` is a small Arabic-focused model, unsuitable for English, Telugu or Hindi fashion advice. |
| Chat models the account offers | `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, `allam-2-7b` |
| Model overrides in the user's `.env` | None (`GROQ_TEXT_MODEL`, `GROQ_VISION_MODEL` and `GROQ_FALLBACK_MODELS` are unset) |
| Cloudflare token | Active (token verify). No image generated. |
| Real Groq output quality | **NOT RUN**: a generation could incur cost |

On the user's running server the stylist reports `llmAssist:true`. Each AI attempt therefore makes a 404 call first and then runs on `qwen/qwen3.8-27b`. This is CODE + LIVE-FREE evidence. No message was sent to it.

**M9 update (2026-12-19), provider facts after repair (lane L2; `server/src/config/env.js`, `server/src/services/groqService.js`):**

| Item | Now |
|---|---|
| Groq key | Still **valid** (free `GET /models` 200). Evidence class LIVE-FREE |
| Text default | `openai/gpt-oss-20b` |
| Text fallbacks | `openai/gpt-oss-120b`, then `qwen/qwen3.8-27b`. `allam-2-7b` is **dropped** |
| Vision default | `qwen/qwen3.8-27b`, **UNVERIFIED for images**. Vision never falls back to a text model |
| Error handling | 401/403 stop immediately (`AI_AUTH_FAILED`, stylist breaker opens: two messages with a rejected key = one provider call); 404 tries the next model; 429 bounded retry; the request is really aborted on timeout; malformed JSON becomes `AI_BAD_RESPONSE` |
| Admin visibility | `GET /api/admin/ai-status` (admin only, free probe, no key in the response) |
| Smoke runner | `server/scripts/smoke-providers.js` (offline by default; `--live-free`; `--live-paid` needs `--i-understand-this-costs` and was **NOT RUN**) |
| Cloudflare | Token active (verify only). **No generation was run in M9** |
| FASHN | Unverified |
| Live LLM output quality | **NOT RUN** (cost). The stylist is verified in `[no AI]` mode only |

## 4. Reproduced defects (no AI involved unless stated)

| # | Severity | Symptom (synthetic input) | First wrong layer | Evidence |
|---|---|---|---|---|
| D1 | Critical | Sarees, sherwanis and kurta sets are never suggested | Retrieval: `limit:50` over price-sorted **variant** rows means only the cheapest ~16 of 40 products are considered | CODE `catalog.js:136`, `catalogQuery.js:61-66`; API |
| D2 | Critical | "Traditional Hyderabad wedding" returns *Mandarin Collar Shirt with Everyday Short Kurta* plus mojari: two tops and no bottom | Slot rules: "short" counts as a bottoms word | **BROWSER**; CODE `catalog.js:11-18` |
| D3 | High | Office looks pair an oxford shirt with pyjama trousers and a tie | Style inferred from keywords ("trouser" = formal) | CODE `catalog.js:54-60`; API |
| D4 | High | "Actually it's a daytime event" replaces *wedding* with *daytime event* | Parser and merge | CODE `parser.js:173-175`, `engine.js:64`; API |
| D5 | High | "Two outfits" gives three; "keep the shirt" is ignored | Parser and composer | CODE `engine.js:21`, `composer.js:290-295`; API |
| D6 | High | "Is shirt ke saath black pant dikhao" returns **black shirts**; Telugu and Hindi replies mix scripts | Romanised Hindi/Telugu missing from the lexicon; anchor logic | API; CODE `parser.js:103-105`, `engine.js:245-250,402-404` |
| D7 | Medium | "Try the second one" gets "I did not quite catch that" | Lexicon | CODE `lexicon.js:122`; API |
| D8 | Medium | "Why this shirt?" explains the outfit, sometimes wrongly | Template | CODE `engine.js:98-116`; API |
| D9 | Medium | "Use only my wardrobe" always says the wardrobe is empty | Client never sends the wardrobe | CODE `App.jsx:73`; API |
| D10 | Medium | Ties, shoes and pocket squares are added when only trousers were asked for | Composer | API |
| D11 | Medium | "Below ₹300" says items are out of stock | Template | CODE `replies.js:41-44`; API |
| D12 | Low-Med | Rate limit shows a generic error | Client checks `rate_limited`, server sends `RATE_LIMITED` | CODE `StylistApp.jsx:90`, `rateLimit.js:34` |
| D13 | Low | Expired conversation silently restarts; a conversation id isn't tied to a user | Store | CODE `conversationStore.js:31-52` |
| D14 | Medium | Store city ignored: Hyderabad request shows Bengaluru stores | Composer and ranking | **BROWSER** |
| A1 | High | AI failure returns 200 with template text, and the UI never says the AI wasn't used | Engine and client ignore `meta` | CODE `llm.js:98`, `engine.js:516-533` |
| A2 | High | The AI rewrite check only compares ASCII numbers, so a rewrite can drop looks, rename products or add claims | Validator | CODE `llm.js:64-73` |
| A3 | Medium | A 401 tries all three models; the 6 s stylist timeout doesn't abort the request | groqService and stylist | CODE `groqService.js:101-115`, `llm.js:90` |
| A4 | Medium | Accessibility: the visible "Message to your stylist" label isn't linked to the text box | Client | **BROWSER** (accessibility tree) |

**M9 status of the defects above (2026-12-19):** the table is the original diagnosis and is kept as evidence. Current status:

| # | Status | Notes |
|---|---|---|
| ~~D1~~ | **Fixed** (L1, L1b) | Retrieval no longer limited to the cheapest variant rows; real demo seed returns sherwani/saree/kurta looks. Category hard filters ("sherwani", "saree", "only", "instead"); unstocked categories say so |
| ~~D2~~ | **Fixed** | Wedding returns coherent looks (browser-verified by the parent: 2 looks, Hyderabad stores) |
| ~~D3~~ | **Fixed** | Office looks are built from office wear |
| ~~D4~~ | **Fixed** | A daytime follow-up keeps the wedding (browser-verified) |
| ~~D5~~ | **Fixed** | Exact look count; "keep X change Y"; no duplicate looks; "with a belt" adds a belt |
| ~~D6~~ | **Fixed** (+ parent) | Romanised Hindi/Telugu in the lexicon; Telugu/Devanagari script sets the reply language (browser-verified: romanised Hindi black trousers, Telugu anchored) |
| ~~D7~~ | **Fixed** | "Try the second one" resolves the focused look; reserve returns a confirmation-required action only (Cancel does nothing, browser-verified) |
| ~~D8~~ | **Fixed** (+ parent) | "This shirt" with no shirt shown asks the colour instead of "which look" |
| ~~D9~~ | **Fixed** | Wardrobe scope reaches the engine |
| ~~D10~~ | **Fixed** | No unrequested accessories |
| ~~D11~~ | **Fixed** | Budget parsing corrected (the "₹3,002" merge bug, "N ke andar / lopu / tak", "raise to N", sasta/takkuva); honest "nothing fits the budget/style" reply |
| ~~D12~~ | **Fixed** | Client maps the server `RATE_LIMITED` code |
| ~~D13~~ | **Fixed** | Conversations belong to their starter; another caller or scope gets a fresh conversation and is told so |
| ~~D14~~ | **Fixed** | Store city honoured; relaxation of colour/city/gender is disclosed |
| ~~A1~~ | **Fixed** | Replies and UI say when AI was not used; public responses expose only coarse reasons (`ok`, `not_needed`, `invalid_output`, `disabled`, else `unavailable`); the privacy line mentions Groq in en/te/hi |
| ~~A2~~ | **Fixed** | Stronger rewrite validation (a rewrite that changes looks, products or claims is rejected). Behaviour on real model output **NOT RUN** |
| ~~A3~~ | **Fixed** | Auth errors stop the chain and open the breaker; abort signal reaches the SDK |
| A4 | **Not a defect (tool artifact)** | The visible label **already had `htmlFor`** linking it to the text box. The original finding came from how the accessibility-tree tool reported the control. No client change was needed or made |

Evidence modes for the fixes: server unit/scenario tests on a synthetic catalogue and on the real demo seed (`realSeed.test.js`), browser scenarios S1 to S10b in `e2e/tests/stylist.spec.js` (`[no AI]`, isolated stack), and the parent's manual browser verification on an isolated stack. Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off)

## 5. Synthetic trace (API, no AI)

Turn 2 of the wedding flow, request `{message:"Actually it's a daytime event", language:"en", conversationId:<id>}`:

| Step | Result |
|---|---|
| Parser | intent `recommend`; slots `{occasion:"daytime event", time:"day"}` |
| Merge | occasion changes from *wedding* to *daytime event* (wrong); budget 5000 and city Hyderabad kept |
| Retrieval | `maxPrice 5000, limit 50` returns 16 products, source `catalog` |
| Composer | 3 looks |
| `meta` | `{catalog:"catalog", llm:{understanding:false, phrasing:false}}` |
| Reply | "Here are 3 outfits for your daytime event in Hyderabad within ₹5,000 … Look 1: Pastel Pink Shirt with Cotton Pyjama Trousers, ₹4,796" (with a silk tie and mojari) |

The arithmetic is correct (1299 + 899 + 1799 + 799 = 4796). The styling is not.

## 6. PRD AI-01 to AI-05 mapping (before repair)

| Req | Code | Tests before M9 | Gap |
|---|---|---|---|
| AI-01 editable session context | `engine.js` mergeSlots, conversationStore | parser.test, stylist.test | D4, D5, D13; "the second outfit" references unreliable |
| AI-02 explain, alternatives, subjective vs observed | `engine.js:98-116`, replies | stylist.test (basic) | D8 |
| AI-03 en/te/hi text, speech, transcript correction | lexicon, replies, `client/src/stylist/voice.js` | languageParity.test (one case) | D6; voice only code-reviewed |
| AI-04 real stock, budget and availability outside the LLM | catalogQuery, composer | stylist.test | D1, D2, D3, D11, D14; LLM rewrite unvalidated (A2) |
| AI-05 explicit actions; chat can't pay or spend credits | actions in engine, StylistApp try_on/reserve | — | D7; try-on passes one item without variant or return path |
| AI-06 (future) group planning | — | — | Out of M9 scope |

## 7. Framework decision

A **small deterministic controller, a structured session state, an optional LLM limited to phrasing with strict validation, and read-only catalogue lookups** is adequate for AI-01 to AI-05. Every defect above is a rule, data or validation bug that LangGraph would not fix. LangGraph would earn its place only for a demonstrated need such as resumable multi-step approvals across sessions (group planning, AI-06). **No framework migration in M9**; revisit with AI-06.

## 8. Repair results

M9 (2026-12-19). Lane L1 (root causes D1 to D14), lane L1b (second pass on the **real demo seed**) and parent seams. Architecture is unchanged: deterministic parser + retrieval + composer + templates, optional Groq phrasing (validated) and `understand()` fallback. **No LangGraph or LangChain was added**, and none exists in any manifest, lockfile, `node_modules` or source file (decision in §7 stands).

### 8.1 What changed

| Area | Before | After |
|---|---|---|
| Retrieval | Cheapest ~16 of 40 products considered | Full pool; category hard filters; unstocked categories are stated |
| Budget | "₹3,002" merge bug; Hindi/Telugu forms unparsed | `N ke andar`, `N lopu`, `N tak`, raise to N, sasta/takkuva |
| Disclosure | Silent relaxation of colour/city/gender | Each relaxation named in the reply |
| Edits | "Keep the shirt" ignored; duplicates; no belt | Keep X change Y, no tie, with a belt, no duplicate looks, exact count |
| Context | Wedding replaced by "daytime event" | Slots accumulate; focused look resolved for "the second one" and "why this" |
| Language | Mixed scripts; romanised Hindi unparsed | Script sets reply language; romanised lexicon |
| Intents | Reserve ambiguous; payment/scope unclear | Reserve returns a **confirmation-required** action only; payment and scope intents refuse politely; chat never pays or spends credits; stylist is not metered |
| AI honesty | Silent template fallback | "AI not used" disclosure; coarse public reasons; privacy line mentions Groq (en/te/hi) |
| Provider seam | 401 tried every model; timeout did not abort | 401/403 stop and open the breaker; real abort; two messages with a rejected key = one provider call |

### 8.2 Verification results

| Check | Result | Label |
|---|---|---|
| Server stylist suites (`stylist`, `parser`, `scenarios`, `realSeed`, `languageParity`, `scriptLanguage`) | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) | `[memory][no AI]` |
| Client stylist tests (`stylistState`, `strings`) | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) | unit |
| Browser scenarios S1 to S10b (`e2e/tests/stylist.spec.js`) | Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off) | `[browser][no AI]`, `[simulated speech]` for S8 |
| Parent manual browser check on an isolated stack | Wedding gives 2 coherent looks in Hyderabad stores; the daytime follow-up preserves the wedding; "cheaper" is honest; "try the second one" asks for confirmation and Cancel does nothing; romanised Hindi "black trousers" returns trousers; Telugu is anchored | BROWSER |
| Live LLM phrasing / understanding quality | **NOT RUN** (cost) | not verified |
| Real microphone, Telugu/Hindi speech recognition | **Not verified** | needs a real device |

### 8.3 Remaining limits

- The stylist is verified without any AI. How the validated Groq phrasing reads on real model output has not been observed.
- Conversation state is in process memory with a 30 minute TTL; the rate limiter is per process.
- Catalogue quality limits what can be suggested: for example, under ₹3,000 the demo seed has no office shirt-plus-trousers pair (cheapest ₹3,198), and the reply says so (S10b).

## 9. M10.1 status note (2026-12-20)

This audit describes the M9 stylist and is kept as written. M10.1 added an opt-in intelligence engine (`STYLIST_ENGINE=intelligence`, default `legacy`) that closes the conversation defects the M10 design review reproduced on M9: a lost count, a one-word answer starting a new search, "show again" regenerating looks and undoing an edit, a conversation lost on refresh or restart, and a silent wrong colour on "remember". The nine-turn before and after is in `docs/M10_1_CONVERSATION_EVALUATION.md`; what changed, flags and rollback in `docs/M10_1_IMPLEMENTATION.md`; the design in `docs/M10_1_ARCHITECTURE.md`.

Still true from section 8.3 for the legacy engine: conversation state is in process memory with a 30-minute TTL and the rate limiter is per process. With the intelligence engine and `STYLIST_STORE=mongo` the conversation is durable for 30 minutes after the last turn. Still not observed: live model output (no live Groq call was made by M10.1), real-device behaviour, Telugu and Hindi reply quality as judged by a speaker.
