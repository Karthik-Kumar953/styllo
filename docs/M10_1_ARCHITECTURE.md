# M10.1 architecture: the intelligence engine

Status date: 2026-12-20. This document describes what the code does today (read from `server/src/services/stylist/**`, `server/src/routes/stylist.js`, `server/src/models/StylistConversation.js`, `server/src/config/modelCapabilities.js` and `server/src/services/groqService.js`). It does not describe plans. Plans are in `docs/M10_2_LANGGRAPH_READINESS.md`. What changed and how to switch it on is in `docs/M10_1_IMPLEMENTATION.md`.

The intelligence engine is **the M9 engine plus a hook object**, not a new engine. `createEngine({ intelligence })` in `engine.js` calls three hooks (`before`, `after`, `view`). With `intelligence = null` (the default, `STYLIST_ENGINE=legacy`) none of the new code runs.

## 1. Turn flow

```mermaid
flowchart TD
  A["POST /api/stylist/chat<br/>routes/stylist.js: validate body,<br/>resolve owner and scope, cleanAnswer"] --> B["engine.chat(req)"]
  B --> C{"conversation id given?"}
  C -- yes --> D["store.exclusive(id, work)<br/>one turn at a time per conversation, this process"]
  C -- no --> E["work() without a lock<br/>nothing exists yet to race on"]
  D --> F["store.resume(id, binding)<br/>owner and scope checked, else store.create"]
  E --> F
  F --> G{"clientMessageId already in conv.recent?"}
  G -- yes --> R["return the remembered response<br/>no work, no save"]
  G -- no --> H["runTurn: 25 s deadline plus client abort signal"]
  H --> I["execute: clone state, pick language,<br/>apply request context"]
  I --> J["intelligence.before"]
  subgraph PIPE ["intelligence.before in pipeline.js"]
    J --> J1["ensureState and looks.syncFromBoard<br/>old M9 states get a registry"]
    J1 --> J2{"pending question open?"}
    J2 -- "yes: tapped chip, ordinal, garment word,<br/>yes/no, cancel" --> J3["resolveChoice or cancel<br/>no model call"]
    J2 -- no or not an answer --> J4["interpretMessage<br/>interpret.js"]
    J4 --> J5["TurnPatch: model or deterministic<br/>failure means patch null"]
    J5 --> J6["determineNextStep<br/>fixed intent to step table"]
    J6 --> J7["resolveReferences<br/>ordinal, selection, slot"]
    J7 --> J8["applyTurnPatch on native steps<br/>delegate steps pass values to legacy"]
  end
  J3 --> K
  J8 --> K{"outcome"}
  J5 -- "patch null" --> L
  K -- "native step: redisplay, previous version,<br/>compare, try-on, explain, remove,<br/>time-only, proposal, cancel, ask" --> M["pre.respond"]
  K -- "search, edit, other" --> L["legacy execute with pre.parsed<br/>retrieval, composer, budget, stock, totals<br/>(own parse if pre.parsed is absent)"]
  M --> N["done(): shape reply, outfits, actions"]
  L --> N
  N --> O["finish(): history, state.rev = prevRev + 1"]
  O --> P["intelligence.after"]
  subgraph AFT ["intelligence.after"]
    P --> P1["enforceTarget: only the targeted look may change,<br/>others restored from stored versions, order kept"]
    P1 --> P2["validateRecommendation on new looks<br/>over budget or bad item: not shown"]
    P2 --> P3["looks.syncFromBoard: versions, reasons"]
    P3 --> P4["expire stale question, mirror legacy question,<br/>proposals, comparison, count-short note"]
  end
  P4 --> S["store.save(conv, prevRev)<br/>memory: in place. Mongo: compare-and-set on rev"]
  S -- ok --> T["200 with DTO"]
  S -- "conversation_conflict" --> U["409 conversation_busy"]
  S -- "store_unavailable" --> V["503 stylist_unavailable"]
```

Notes on the diagram, each checked in code:

- **The hooks run inside the lock.** `store.resume` is called inside `store.exclusive`, so a queued turn always loads what the previous turn saved (`engine.js`, `chat`).
- **The lock only exists when the client sent a conversation id.** A first message creates the conversation and has nothing to race with.
- **Replay.** `conv.recent` holds the last 20 responses keyed by `clientMessageId` (Mongo keeps the same 20 in the document). A repeat returns the first answer without re-running anything or saving.
- **Failure of interpretation is not failure of the turn.** `before()` catches everything except abort and timeout. On any other error, or when no valid patch exists, `pre.respond` and `pre.parsed` stay empty and the M9 engine parses and answers the turn itself (it may still use its own text-model `understandR` assist exactly as in M9).
- **`pre.parsed`.** For search and edit intents the pipeline converts the patch into the M9 `{ intent, slots, confidence }` shape (`turnPatch.toLegacyParsed`) and the legacy flow executes it. Retrieval, composition, stock, budget and totals therefore remain the M9 code.
- **Abort and timeout.** `execute` checks `guard()` after interpretation and again in `finish()`. A client disconnect or the 25 s turn deadline discards the turn: nothing is saved.

## 2. Module responsibilities

| File | Responsibility |
|---|---|
| `intelligence/contracts.js` | Single source of truth: `INTENTS` (21), `SLOTS` (6), `EDIT_OPS`, preference fields and ops, `LIMITS`, the `TurnPatch` type, the state additions, the store interface and the DTO additions (as comments plus frozen constants). No runtime dependencies. |
| `intelligence/turnPatch.js` | `TURN_PATCH_SCHEMA` (strict-compatible JSON Schema), `validateTurnPatch` (drops unknown keys, clips text, bounds numbers), `normalizeTerms` (server-side colour, material, style, city normalisation), `fromParsed` (M9 parser output to patch, the deterministic producer), `toLegacyParsed` (patch back to the M9 shape), script and language detection. |
| `intelligence/interpret.js` | `interpretMessage`: tapped chip (source `ui`), explicit deterministic intents (`reset`, `payment`, `cancel`, `answer_pending`), otherwise one strict-schema model call when the route is available, then validation and cross-checks; any failure returns the deterministic patch with `ai.reason`. Builds the prompt: shopper message plus delimited, JSON-encoded, untrusted data blocks. |
| `intelligence/pipeline.js` | `createIntelligence` returns `{ before, after, view }`. Also exports the modular steps (section 2 of `M10_2_LANGGRAPH_READINESS.md` lists them with their real coupling). |
| `intelligence/looks.js` | Versioned look registry: signatures, immutable frozen snapshots, `syncFromBoard`, `restoreOutfit`, previous/latest/compare, caps. |
| `intelligence/pending.js` | Typed pending question: create, expire (askedRev + 2 turns), public shape, `matchAnswer` (tap, ordinal, garment words in en/te/hi script and Roman, yes/no, cancel, correction), sanitise. |
| `intelligence/preferences.js` | Preference proposals: `buildProposal`, apply for this conversation only, dismiss, `publicProposals`. Keeps the shopper's raw word; "ivory" stays "ivory". |
| `intelligence/replies.js` | Native en/te/hi templates for every turn the pipeline answers itself. Catalogue names are never translated. |
| `engine.js` | Hook points (`before`, `after`, `view`), `view()` for restore, `meta.engine`, `meta.persistence`, `store.exclusive`/`save` path. Retrieval, composer, budget, stock and totals are unchanged M9 code. |
| `engineFactory.js` | `STYLIST_ENGINE` selection (`legacy` default; unknown value warns and falls back to legacy). |
| `storeFactory.js` | `STYLIST_STORE` selection (`memory` or `mongo`; unset means memory when `COMMERCE_STORE=memory`, otherwise mongo). |
| `conversationStore.js` | Memory store: sliding 30 min TTL, cap 500, `save` (in place), `exclusive` (promise chain per id), `hydrateState` (old states load with defaults). |
| `conversationStore.mongo.js` | Mongo store: same interface, compare-and-set `save`, TTL on read plus TTL index, sanitiser, `store_unavailable` while disconnected. Never connects by itself. |
| `models/StylistConversation.js` | One document per conversation in `stylist_conversations`. |
| `llm.js` | `interpretR`: the structured route (own breaker, shared enable flag, failure breaker and auth stop). The M9 `understandR` and `phraseR` text calls are unchanged. |
| `config/modelCapabilities.js` | Manifest of models allowed on the structured route, with documented strict-schema status, prices and roles. |
| `services/groqService.js` `getStructuredJson` | The one function that sends `response_format: json_schema, strict: true`. |
| `routes/stylist.js` | `answer` field, `GET /conversations/:id`, 409 and 503 mapping. |

## 3. Conversation state

`conv = { id, state, wardrobe, owner, scope, recent: Map<clientMessageId, response>, createdAt, updatedAt }`. `conv.state` is `emptyState()` in `conversationStore.js`. M9 fields are unchanged (occasion, style, budget, city, gender, time, colors, exclusions, exCats, selectedOutfit, history, pending, askedStyle, anchor, lastOutfits, shownIds, rev, count, each, wardrobeScope, pins, nextLookId, chosen, pendingIntent, language). M10.1 adds:

| Field | Shape | Notes |
|---|---|---|
| `looks` | `{ [lookId]: { versions: [{ v, items, total, rev, reason }], current } }` | Registry of every look shown. A look keeps its id for life; a real change makes version `max + 1`. `current` is a pointer, so "previous version" only moves the pointer. Items are frozen deep copies of the engine's internal items (productId, variantId, price in whole rupees, storeId, name, slot, colour). Caps: 6 versions per look, 12 looks (oldest off-screen look evicted). |
| `lastOutfits` | list of internal looks | Display order of the current versions. Order never follows retrieval order after a look is shown. |
| `pendingQuestion` | `null` or `{ id, kind, lookId, version, choices, intent, askedRev, legacy?, resume? }` | Kinds: `garment`, `look`, `anchorColor`, `style`, `occasion`, `preference`. Ids are `q<rev>`; choices `c1..`. A native question expires when two further turns do not answer it. A `legacy` question mirrors an M9 question (`pendingIntent` or `pending`) and keeps the M9 lifecycle. |
| `proposals` | `[{ id, kind: "preference", op, field, values: [{ raw, normalized }], status, askedRev }]` | `status`: `proposed`, `applied_session`, `dismissed`. Max 4 (`LIMITS.maxProposals`). |
| `sessionPrefs` | `{ colors, avoidColors, materials }` | Applied for this conversation only, after the shopper accepted. Materials are recorded and disclosed but the catalogue cannot filter by fabric yet. |
| `rev` | integer | Increments once per committed turn; the Mongo store's compare-and-set counter (equal to the document `rev`). |

`hydrateState()` fills every field of the current `emptyState()` on load, so documents written by M9 or by an older M10.1 build load without error. `ensureState()` repeats this inside the pipeline and also repairs a registry whose `current` points at a missing version.

The `TurnPatch` (what interpretation returns for one message) is a set of edits: `intent`, `targetOrdinal` (1-based among the looks on screen), `targetSlot`, `edits[{ op, slot, color }]`, `constraints` (only what the message changes), `preference`, `pendingAnswer`, `language`, `script`, `source` (`model`, `deterministic`, `ui`; set by the server). Full type in `contracts.js`.

## 4. Store interface

Every method may return a value or a promise; the engine always awaits.

| Method | Contract |
|---|---|
| `create(binding)` | New conversation bound to `{ owner, scope }`. |
| `resume(id, binding)` | `{ conv }` or `{ conv: null, reason }` with reason `invalid`, `not_found`, `owner_mismatch`, `scope_mismatch` or `null` (no id given). |
| `get(id)` | Conversation or null; enforces TTL on read. |
| `save(conv, { prevRev })` | Memory: in place, always ok. Mongo: atomic compare-and-set on `{ _id, rev: prevRev, owner, scope }`; a stale writer throws code `conversation_conflict`. |
| `exclusive(id, fn)` | Runs `fn` after every earlier `exclusive` for the same id has settled, in this process only. |
| `delete(id)`, `reset(id)` | Remove, or empty state and remembered replies (Mongo `reset` retries the compare-and-set up to 3 times). |
| `kind` | `"memory"` or `"mongo"` (reported as `meta.persistence`). |

The memory store satisfies the same interface, which is why the M9 default (`legacy`) also goes through `exclusive` and `save`. Behaviour for the shopper is the same as before.

## 5. Response additions (all optional; legacy fields are unchanged)

| Field | Meaning |
|---|---|
| `pendingQuestion` | `null` or `{ id, kind, choices: [{ id, label }] }`. Labels are in the shopper's current language. Product and variant ids never leave the server in a question. |
| `proposals` | `[{ id, kind: "preference", op, field, values: [{ raw, normalized }], status }]`. |
| `outfits[i].version`, `outfits[i].versions` | Current version, and highest version number so far. |
| `comparison` | `null` or `{ lookId, from: { version, total, items }, to: { version, total, items }, added, removed, priceDelta }`. |
| `meta.engine` | `legacy` or `intelligence`. |
| `meta.interpretation` | `model`, `deterministic` or `ui` (intelligence engine only). |
| `meta.persistence` | `memory` or `mongo`. |

Request addition: `answer: { questionId, choiceId }`, a tapped chip, resolved by the server from stored choices without any model call. New route: `GET /api/stylist/conversations/:id`. Details are in `docs/API_DOCUMENTATION.md` (M10.1 section).

## 6. Model routing

```
interpretMessage
  tapped chip ........................ source "ui", no model
  parser says reset/payment/cancel/answer_pending ... source "deterministic", no model
  llm unavailable (off, key missing, breaker open) .. deterministic patch, ai.reason says why
  otherwise: ONE strict-schema call, then validate, normalise, cross-check
      invalid / timeout / auth / unsupported / uncorroborated -> deterministic patch
```

- **Structured route is separate from the generic text route.** `llm.interpretR` calls `groqService.getStructuredJson` with exactly one model. The generic text chain (20b, then 120b, then qwen) is never used for structured calls. A 404, "model not found" or schema-unsupported answer is reported as `AI_STRUCTURED_UNSUPPORTED`, not retried on another model. A provider `json_validate_failed` answer becomes `AI_BAD_RESPONSE` and is not retried.
- **Request shape.** `temperature: 0`, `max_tokens: 1200`, `response_format: { type: "json_schema", json_schema: { name: "turn_patch", strict: true, schema } }`. No streaming and no tools (Groq documents that structured outputs do not support them).
- **Capability manifest.** `config/modelCapabilities.js` lists `openai/gpt-oss-20b` (default), `openai/gpt-oss-120b` and `qwen/qwen3.8-27b`, all `strictSchema: "documented"` as read from the Groq docs on 2026-12-19. None is `"probed"` yet because no live call was made. `STYLIST_INTERPRET_MODEL` may select another manifest model only if its strict-schema status is documented or probed and it is not dearer than 120b, unless `STYLIST_INTERPRET_ALLOW_EXPENSIVE=on`. Anything else is ignored and the default is used.
- **Prices in the manifest** (US dollars per 1M tokens, input/output): 20b 0.17/0.36, 120b 0.33/0.71, qwen3.8-27b 0.80/4.00. `estimateCost(model, usage)` computes dollars from provider usage.
- **Timeouts.** Interpretation call: `STYLIST_INTERPRET_TIMEOUT_MS`, default 6000, accepted range 500 to 60000. The whole turn: 25 s (`timeoutMs` in `createEngine`). One retry is allowed only for HTTP 429, and only if the provider's wait fits inside the remaining budget.
- **Breakers.** The structured route shares the enable flag, the failure breaker (3 consecutive failures open it for 60 s) and the auth stop (a 401 or 403 stops all calls for 10 minutes) with the text calls. It also has its own "unsupported" breaker (10 minutes) so a schema problem on the structured route does not disable plain text.
- **Escalation is off.** A second attempt on `openai/gpt-oss-120b` after invalid or unclear output happens only when `STYLIST_INTERPRET_ESCALATION=on` and `STYLIST_INTERPRET_ESCALATION_MAX` is a positive number; the budget is per process. Default max is 0.
- **Cost shape.** With a key and `STYLIST_LLM` on, every free-form message that is not one of the four explicit intents makes one call. Messages that answer a pending question or tap a chip make none.
- **"AI used" is truthful.** `ai.used` is true only when the returned patch is the model's. A model patch that is rejected by validation or cross-checks reports `ai.attempted: true, used: false` and the turn continues with the deterministic patch.

## 7. Trust boundaries

1. **The patch is never trusted for facts.** `validateTurnPatch` keeps only known keys, so a model (or an injected catalogue name) cannot smuggle `productId`, `variantId`, `price`, `stock`, `storeId` or permissions into a patch. A patch names a look by displayed ordinal, a garment by slot or words, a colour by the shopper's word.
2. **The model never names a step.** `determineNextStep` is a fixed table from intent to step. An unknown intent is `unclear`. `answer_pending` with nothing pending is `unclear`.
3. **Cross-checks against the message.** A budget the parser read from digits overrides the model's number; a budget or count with no digit in the message is dropped; `reset` needs the rules to agree; an `answer_pending` index outside the choices is rejected.
4. **Prompt data is untrusted.** Look names, item names and choice labels reach the prompt only inside JSON-encoded blocks between `<<<` and `>>>`, with control characters and delimiter look-alikes removed and lengths capped. The system prompt says they are data. This reduces prompt-injection risk; it does not prove immunity, and no live model has been tried against it.
5. **Every product, variant, price and store in a response** comes from stored state (registry or `lastOutfits`) or from the M9 retrieval. Totals are recomputed by the server (`validateRecommendation`: `total_mismatch`, `over_budget`, `bad_item`, `untrusted_item`, `other_look_changed`, `order_changed`). In `after()` the pipeline acts on `over_budget` and `bad_item` for new looks (the look is not shown); `other_look_changed` and order are handled by `enforceTarget`, which restores every non-target look from its stored version.
6. **Try-on and reserve are proposals.** `prepareAction` builds them from stored items only, with `requiresConfirmation: true`. Nothing is generated or reserved in chat; Mirror still asks for the photo and consent. `payment` intents are directed to checkout (no payment tool exists).
7. **Preferences are proposals.** `remember_preference` and `forget_preference` create a proposal and a typed question. Only an accepted proposal changes anything, and only for this conversation. Permanent saving is deferred to the approval milestone, and the reply says so.
8. **Ownership.** Conversations bind to the owner (verified user, else anonymous client id, else IP) and to the shop scope. `GET /conversations/:id` returns the same neutral `{ found: false }` for unknown ids, other owners and other scopes.

## 8. Persistence and privacy

Written to the document by `conversationStore.mongo.js` (after `sanitizeForStore`):

- `state` (all fields in section 3, including `history`: the last 12 entries of shopper and assistant text, shopper text cut to 300 characters and assistant text to 2,000, needed so a refresh can show the conversation);
- `wardrobe` reduced to safe metadata (name, category, slot, family, colour, styles, occasions, price, gender; max 60 items; no image);
- `recent`: up to 20 `{ clientMessageId, response }` pairs (only ids that match `[A-Za-z0-9_-]{6,64}`);
- `owner`, `scope`, `rev`, `expiresAt`, `createdAt`, `updatedAt`.

**Never written:** `conv.coords` (the save call does not include it), photographs, image bytes, data URLs (any string starting `data:`), strings longer than 8000 characters, buffers, provider payloads, credentials. The sanitiser also drops keys such as `coords`, `latitude`, `photo`, `selfie`, `base64`, `token`, `apikey`, `password`, `authorization`, `rawResponse`, any key starting with `$` and any key containing a dot, and caps nesting at 14 levels.

Honest limits:

- The comment at the top of `routes/stylist.js` was updated during the review to say this. With `STYLIST_ENGINE=intelligence` and `STYLIST_STORE=mongo`, the last 12 chat lines (shopper up to 300 characters, assistant up to 2,000) are stored for up to 30 minutes after the last turn. Mention this in any privacy notice for a Mongo deployment.
- Expiry slides: every successful save moves `expiresAt` forward 30 minutes. MongoDB's TTL monitor runs about once a minute, so the store also treats `expiresAt < now` as not found on read.
- The Mongo store never connects on its own. While the connection is down, every method throws `store_unavailable` (HTTP 503 `stylist_unavailable`). It never falls back to memory silently (ADR-24).
- The anonymous client id travels in the request body for chat and in the query string for the GET and DELETE restore calls (a custom header would need a CORS allow-list entry). It is a random id with no personal data; it can appear in access logs.

## 9. Concurrency

| Scope | Mechanism | Result |
|---|---|---|
| Same process, same conversation | `store.exclusive(id, work)`: promise chain per id; the conversation is loaded inside the lock | Turns run one at a time; a queued turn sees the previous turn's saved state. |
| Different processes (or a lock-less new conversation) | Mongo `save` is `updateOne({ _id, rev: prevRev, owner, scope }, { $set: { rev: prevRev + 1, ... } })` | The loser gets `matchedCount 0`, the store throws `conversation_conflict`, the route returns **409 `conversation_busy`** and nothing the loser computed is stored. The client can resend. |
| Repeated message | `clientMessageId` plus `conv.recent` | Same response, no second turn. After a restart the replies come back from the stored `recent` list. |
| Client disconnect | `AbortController` per request | The turn is abandoned; nothing is saved. |

The memory store has no cross-process story and no conflicts (in-place). The restart test (`m10EngineRestart.mongo-parity.test.js`) covers restart recovery, edited looks surviving a restart, duplicate `clientMessageId` after a restart and a cross-process race on real MongoDB (lead-verified, see `M10_1_IMPLEMENTATION.md`).

## 10. What this architecture does not do

- No live model call has been made by M10.1 code or tests. Live interpretation quality, latency, token use and cost are **not measured**.
- Search retrieval, composition and budget enforcement are still inside the M9 `execute` closure (see the readiness document for what that means for a graph runtime).
- No permanent profile or preference storage, no approval flow, no multi-instance deployment test.
- Reply text for Telugu and Hindi is template text reviewed by tests for script and structure, not by a human bilingual reviewer.
