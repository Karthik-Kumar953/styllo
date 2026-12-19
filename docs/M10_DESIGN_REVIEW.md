# M10 design review: "Styllo Intelligence" draft v1.0

Reviewed 2026-12-19 against the working tree after M9. Nothing was implemented, installed or committed for this review.

**Verdict:** approve the draft's contracts, but change the order of work. The first slice can be built on the M9 engine with a Mongo-backed conversation store. Adopt LangGraph only when chat starts executing approved actions (preview, save, cart, reserve) and needs durable interrupts. Today no chat action executes anything.

The deciding evidence is §2. I ran the draft's own worked conversation against M9. M9 already passes most turns, and the six failures are parser and state bugs. A graph runtime does not fix any of them by itself. The typed patch, pending question and durable thread that the draft specifies do fix them, and those work without LangGraph.

This is a recommendation. The M9 brief made a framework migration a separate decision for the team, and this review does not make it.

## 1. Facts checked against the repository

| Draft statement | What is true | How checked |
|---|---|---|
| M9 final counts were pending | Final: server 564 tests (in-memory 496 pass / 0 fail / 68 Mongo-only skipped; real MongoDB 564/564), client 305/305, Playwright 74 passed / 0 failed / 2 skipped | `docs/M9_VALIDATION.md`, final run |
| Node runtime | v24.15.0 (meets every engine range below) | `node -v` |
| Groq SDK supports strict schemas | Installed `groq-sdk` is **0.9.1**; its types list only `text` and `json_object`. Offline, with a stubbed fetch, it **forwards a `json_schema` + `strict: true` body unchanged**, so no SDK upgrade is needed to try it. Latest is 1.6.0. | `node_modules` types; scratchpad probe, no network |
| "Groq strict mode supports both GPT OSS candidates" | Confirmed on Groq docs: strict mode lists `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`. Docs also say **"Streaming and tool use are not currently supported with Structured Outputs"**, which supports the draft's separation. Not yet tried on our account. | console.groq.com/docs/structured-outputs |
| Prices $0.17/$0.36 (20b), $0.33/$0.71 (120b) | Confirmed on the models page. The draft's arithmetic is right ($0.345, $0.6725, $1.0175 per 1,000). **Add:** `qwen/qwen3.8-27b` is $0.80/$4.00, about 10× the output price of 20b, and it is the third text fallback in M9's chain. | console.groq.com/docs/models |
| Qwen vision | No Groq page we read marks any model as image-capable. It stays unverified. | same |
| LangGraph.js inside the CommonJS Express server | Workable. `@langchain/langgraph` 1.8.1 ships CJS builds. It needs **three new runtime packages**: `@langchain/langgraph`, `@langchain/core` ^1.3.4, and `zod` (not installed anywhere in server or client). | `npm view` |
| MongoDBSaver | **Driver clash.** `@langchain/langgraph-checkpoint-mongodb` 2.0.0 depends on `mongodb` ^7.8. Mongoose 8.23 pins `mongodb` ~6.20.0. Options: (a) a second driver and connection pool; (b) pin checkpointer 1.0.0 (`mongodb` ^6.8, dedupes with mongoose) on an older line; (c) move to Mongoose 9 (`mongodb` ~7.9), which is a migration in itself. Checkpointer 1.2.0 needs ^6.21 and also duplicates. | `npm view`, `node_modules` |
| Preserve `reply, outfits, actions, meta` | The real DTO also has `conversationId`, `replySource`, `ai`, `conversation.resumed`, `constraints` and `selected`, and the React app reads them. Keep all of them. | `engine.js` `finish()` |
| Add `clientTurnId` | Already exists as **`clientMessageId`**, with idempotent replay per conversation. Reuse that name. | `routes/stylist.js`, `conversationStore.js` |
| `DELETE /threads/:id` | Already exists as `DELETE /api/stylist/conversations/:id`, owner-checked. Reuse it. | `routes/stylist.js` |
| Thread binding, revisions, single writer | M9 already binds each conversation to owner and shop scope, keeps a `rev` counter, serializes turns with a per-conversation queue, and aborts work when the client disconnects. Serialization is **per process only**. | `conversationStore.js`, route |
| 30-minute idle expiry | Matches (`ttlMs = 30 min`, cap of 500 conversations). The store is **in memory**, so a server restart loses every thread. | `conversationStore.js` |
| Eight turn summaries | M9 keeps 12 history entries, each capped at 300 characters. | `MAX_HISTORY` |
| Integer paise | Commerce stores paise (`Variant.price`). The stylist DTO and composer work in **whole rupees** (`price / 100`). Convert at one boundary. Don't mix units. | `productService.js`, oracle output |
| Kiosk 90 s warning, 120 s wipe | **Conflicts with what ships**: kiosk wipes at 90 s idle after a 15 s warning, and allows 150 s inside Mirror. Changing it is a product decision. | `client/src/kiosk/constants.js` |
| Mirror owns consent; no chat spend | Already true. Chat's `try_on` only offers a button, and Mirror asks for photo and consent. | oracle T5 |

## 2. The draft's worked conversation, run against M9

Setup: the M9 synthetic Hyderabad catalogue from the scenario tests, run in process. No AI, no network, no database. The prices differ from the draft's example, but the turns are the draft's. Script: `C:\Users\Prakash\AppData\Local\Temp\claude\s\701136361438\scratchpad\m10-oracle.js`. Full output: `C:\Users\Prakash\AppData\Local\Temp\claude\s\701136361438\scratchpad\m10-oracle-out.txt`.

| Turn | M9 result | Verdict |
|---|---|---|
| "Show two Hyderabad wedding looks under ₹4,000 each." | City, occasion and per-look budget parsed. **Count missed** (`count: null`) because the count regex allows only one word between "two" and "looks". Asks for a style first. | FAIL (count) |
| "Actually it's in the morning." | Sets time to day and keeps the wedding. Shows **3** looks because the count was lost. | PASS on state, FAIL on count |
| "Second look lo shirt same unchi konchem cheap ga cheyyi." | Targets look 2, keeps the shirt, and lowers it from ₹3,397 to ₹2,898 by dropping the optional stole. Looks 1 and 3 are unchanged. | PASS |
| "Why that colour?" | Explains look 2 from item colour data, with no new search. | PASS |
| "Try it." | Picks look 2, then **chooses the shirt itself** and names it, without asking "shirt or trousers?". No generation happens. | PARTIAL |
| "Shirt." | Treated as a **new search**: the looks are replaced by three single-shirt "outfits". The context is lost. | FAIL |
| Telugu selector: "Show the second look again." | Replies in Telugu and keeps all constraints, but **rebuilds the looks with new IDs and undoes the edit to look 2** (back to ₹3,397). | FAIL |
| Page refresh | The browser keeps `conversationId` in a React ref, so a refresh starts a blank conversation ("Pick an outfit first"). With the ID resent, the server still has the thread. | FAIL (client) |
| "Remember I like ivory." | Nothing is saved (correct), but it **silently adds the colour `cream`** to this thread and rebuilds the looks. There's no confirmation, and the colour is wrong. | FAIL |

**What this shows.** The draft's decisive test ("the second one" after a correction, a language switch and a refresh) fails on M9 today. It fails for four concrete reasons, and none is "no graph runtime":
1. **No typed pending question.** A short answer such as "Shirt." is parsed as a fresh request.
2. **Re-display regenerates looks.** "Show X again" rebuilds instead of returning the stored looks and their versions.
3. **The thread isn't durable.** The ID is lost on the client, and the store is lost on a server restart.
4. **Parser gaps.** The count regex is too narrow, there's no `remember` intent, and ivory is normalised to cream.

## 3. Recommended path

**Slice 1: same goal as the draft, on the M9 engine** (`STYLIST_ENGINE=legacy` stays the default; the new path sits behind a flag):
1. Add the draft's `TurnPatch` contract and `pendingQuestion {field, choices}` to conversation state. Bind short answers to the pending question before running the parser.
2. Store looks by ID with a version number. "Again", "the second one" and a language switch re-render the stored looks and never rebuild them.
3. Add a Mongo conversation store behind the existing store interface: TTL index, revision compare-and-set, `clientMessageId` uniqueness. The client keeps `conversationId` in `sessionStorage`.
4. Parser fixes: count with words in between, a `remember_preference` intent that proposes and doesn't apply, a colour alias audit (ivory ≠ cream), and asking which garment to try on when a look has several.
5. Strict-schema interpretation with `openai/gpt-oss-20b` through the existing adapter. The offline forward check already passes. Add one free-tier live probe only with explicit approval. The deterministic parser stays as the fallback.
6. Run the §2 conversation as a permanent regression test in en, te and hi, plus the Mongo restart test the draft already asks for.

**Bring in LangGraph** when an in-chat action must execute after approval (save look, add to cart, reserve, preference save). At that point `interrupt()` with a durable checkpointer pays for itself. Before then, settle the driver clash in §1. The draft's approval protocol, proposal and operation records, and receipts are correct as written, and they don't depend on the runtime.

**If the team wants LangGraph now anyway** (for example as a demo story): do it as a spike on a branch with checkpointer 1.0.0, no live writes, and the §2 test as the gate. Report the added dependency count and the cold-start cost.

## 4. Smaller corrections to the draft

- §3: "Use atomic compare-and-set" applies to thread state too. M9's queue only serializes inside one process.
- §4: the "Try the second look" rule should also cover the M9 behaviour seen above, where it picked the top without asking.
- §7: list `qwen/qwen3.8-27b` pricing, and either remove it from the text fallback chain or cap it. A strict-schema chain needs its own compatible models, as the draft says. Today's generic chain would reach qwen.
- §9: the 300-scenario corpus needs a source for Telugu and Hindi naturalness reviewers. The repository has none.
- §10: the version facts for that checklist item are now in §1 of this review.

## 5. Still unverified

- Live Groq strict-schema calls on our account, and their latency and token use.
- Qwen image input.
- Real-device speech and camera.
- Bilingual quality of any model-written reply.
- MongoDBSaver deletion behaviour (not installed, so not run).
