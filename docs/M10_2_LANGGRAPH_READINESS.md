# M10.2 LangGraph readiness

Status date: 2026-12-20. This is an assessment, not a migration.

**LangGraph was NOT installed in M10.1. No experimental branch was created. No `@langchain/*` package and no `zod` is present in `server/node_modules` or `client/node_modules`.** Everything below about LangGraph comes from the npm registry and package metadata read on 2026-12-19, plus the repository code. Nothing about LangGraph behaviour here was observed by running it.

Naming note: M10.2 is the LangGraph comparison milestone described here. The PRD matrix's verification and live-evidence milestone was renumbered to M10.3 on 2026-12-20 so the two do not collide.

Background: `docs/DECISIONS.md` ADR-22 (M9) kept the stylist deterministic and said to revisit a graph runtime only for a demonstrated need, for example resumable multi-step approvals. `docs/M10_DESIGN_REVIEW.md` section 3 recommended building the intelligence contracts on the M9 engine first and adopting LangGraph when chat starts executing approved actions. M10.1 followed that recommendation (ADR-33). This document says what a later adoption would involve.

## 1. Summary

- The M10.1 pipeline was written as small named steps so a graph can wrap them. Seven of the eleven steps are ready to become nodes with little change; one (`applyTurnPatch`) is partial; three (`retrieveProducts`, `composeLooks`, `generateResponse`) are thin wrappers over code that production does not call through them, because the real work still sits in the engine closure. The biggest piece of work is not the graph: it is moving search and composition out of the roughly 600-line `execute()` closure in `engine.js`.
- A graph is not needed for anything M10.1 does today. The durable ask-and-resume that approvals need already exists as a typed `pendingQuestion` in a compare-and-set store.
- The MongoDB driver clash is real and is the main dependency decision (section 4). The least risky first experiment avoids it by using LangGraph with **no checkpointer** and keeping the M10.1 store as the only persistence.

## 2. Functions that map to graph nodes

All eleven are exported by `server/src/services/stylist/intelligence/pipeline.js`. "Used in production" means the M10.1 engine path calls it on a real turn (checked by searching the non-test code).

| Node | Real signature | Pure? | Used in production | Readiness |
|---|---|---|---|---|
| `loadConversation` | `async (store, id, binding) -> { conv, resumed, notice }` | Reads store only | **No.** `engine.chat` repeats the same `resume`/`create` logic inline inside `store.exclusive` | Ready. Swap the inline code for this call first; it is the smallest refactor. |
| `interpretMessage` | `async (deps, { message, state, language, llm, signal, answer }) -> { patch, source, ai }` (wraps `interpret.js`; never throws except abort/timeout) | Read-only on state | Yes (`plan()`) | Ready. `llm` and `signal` are not serialisable; pass them through the graph's per-run configuration, not through checkpointed state. |
| `resolveReferences` | `(patch, state, opts) -> { status, index, lookId, version, via, count }` | Pure | Yes (every native step) | Ready. Today it is called inside several steps; a graph can keep it as a helper or make it its own node writing `ref` to state. |
| `applyTurnPatch` | `(state, patch) -> { changed }` | **Mutates `state` in place** | Only for the time-only native step. Delegated searches and edits merge constraints inside the legacy flow | Partial. As a node it would own only the native constraint changes. The search merge still happens in the legacy parse-and-merge path. Needs an immutable-update wrapper (graph state reducers expect returned updates, not mutation). |
| `determineNextStep` | `(patch, state) -> step` | Pure | Yes (`route()`) | Ready. It is already the body of a conditional edge: a fixed table (`ROUTES`) plus three refinements (`time_only`, `remove`, answer without question becomes `unclear`). |
| `retrieveProducts` | `({ catalog, coords, city, scope, signal }) -> Promise<pool>` (wraps `catalog.loadPool`) | I/O | **No.** Only tests. The engine uses its own memoised `pool()` closure (engine.js, in `execute`) | Thin wrapper. Real work needed: lift the `pool()` closure and its inputs (coords, `state.city`, scope, signal, catalogue) into this function and make the engine call it. |
| `composeLooks` | `(pool, state, opts) -> composer.compose(...)` | Pure | **No.** `execute` and `categoryFlow` call `composer.compose` directly with many options (`max`, `anchor`, `needColors`, `excludeMainIds`, `wantAccessory`, `noExtras`, `cats`, `slotColors`), plus pins, relaxation and delivery logic | Thin wrapper over a part of the real behaviour. Real work: model the option set, move the surrounding relax/deliver rules next to it. |
| `validateRecommendation` | `(state, outfits, opts) -> { ok, violations }` | Pure | Yes, in `after()`, but `after()` acts only on `over_budget` and `bad_item`; the other codes are checked by tests and by `enforceTarget` | Ready as a guard node after composition. Needs the internal outfit shape as input. |
| `prepareAction` | `(kind, state, refs) -> action, list of actions, or null` | Pure | Yes (try-on step) | Ready. `reserve` is implemented and tested but no native step calls it yet; reserve still comes from the legacy action builder. |
| `generateResponse` | `(kind, data, lang) -> string` (wraps `replies.reply`) | Pure | Used by the native steps through `R.reply` directly | Thin wrapper. Native templates are ready. The M9 reply path (templates, optional LLM phrasing with `phraseR`, `done()`, `finish()`) is still inside the engine closure. |
| `persistConversation` | `async (store, conv, prevRev) -> { ok, rev } or { ok: false, conflict: true }` | Store I/O | **No.** The engine calls `store.save` directly and lets `conversation_conflict` propagate to the route (409) | Ready. Its result-object style suits a graph edge ("conflict" branch). |

Also relevant, not in the list of eleven:

- `createIntelligence().before` and `.after` are the current orchestration. `enforceTarget` (inside `after`) is a post-condition guard ("only the targeted look may change") that a graph would keep as a node after the legacy search/edit node.
- The native steps (`stepRedisplay`, `stepPreviousVersion`, `stepCompareVersions`, `stepTryOn`, `stepExplain`, `stepRemove`, `stepTimeOnly`, `stepProposePreference`, `resolveChoice`) are closures over an `env` object and `say()`. They are the natural node bodies, but each needs its `env` fields (state, turn record, language, templates, engine helpers) supplied from graph state.
- `looks.js`, `pending.js`, `preferences.js` and `replies.js` are plain functions over a state object with no engine dependency.

Proposed first-spike topology (what a branch would build):

```
START -> load -> pendingAnswer? -- yes --> resolveChoice --------------------+
                      | no                                                   |
                   interpret -> route (conditional, determineNextStep)       |
                      |-- native steps (redisplay, versions, try_on, ...) ---+
                      '-- legacy_execute (opaque node, runs M9 execute with pre.parsed)
                                  |                                          |
                              guard (enforceTarget + validateRecommendation) |
                                  '------------------> respond <-------------'
                                                           |
                                                        persist -> END   (conflict -> 409)
```

`legacy_execute` stays one opaque node in the first spike, which is why the spike is cheap and why it proves little about retrieval and composition. Splitting it (`retrieve`, `compose`, `deliver`) is the second, much larger step.

## 3. Required dependencies

Registry facts read on 2026-12-19. Versions move; re-check before starting.

| Package | Version seen | Notes |
|---|---|---|
| `@langchain/langgraph` | 1.8.1 | `type: module`, ships CJS builds (so it can be `require`d by the CommonJS server); engines node >= 18; peers `@langchain/core ^1.3.4` and `zod ^3.25.32 \|\| ^4.2.0` |
| `@langchain/core` | 1.5.6 | node >= 20 (the repo runs Node v24.15.0, so this is met) |
| `zod` | 3.25.32+ or 4.2.0+ | Not installed anywhere in the repository today. A new runtime dependency |
| `@langchain/langgraph-checkpoint` | 1.2.3 | Pulled in by langgraph |
| `@langchain/langgraph-checkpoint-mongodb` | 2.0.0 (depends on `mongodb ^7.8.0`, node >= 20.19); 1.2.0 (needs `mongodb ^6.21.0`); 1.0.0 (depends on `mongodb ^6.8.0`) | Optional. Needed only for durable checkpoints (section 4) |

Current server stack for comparison: Node v24.15.0, `mongoose` 8.23.0 which pins `mongodb` driver ~6.20.0, `groq-sdk` 0.9.1 (latest is 1.6.0; types lack `json_schema` but an offline stubbed-fetch probe proved the body is forwarded unchanged).

Count to record in the experiment: number of packages added to `server/package-lock.json` and size of `node_modules` before and after. This document does not state a transitive total because nothing was installed.

## 4. MongoDB driver compatibility

The checkpoint package for MongoDB brings its own `mongodb` driver. Mongoose 8.23.0 pins `mongodb` ~6.20.0. Two copies of the driver in one process means two connection pools and two sets of options; separately, version ranges decide whether npm can dedupe them.

| Option | What it is | For | Against |
|---|---|---|---|
| **(a) Second driver** | Install checkpointer 2.0.0 (driver ^7.8) next to Mongoose's 6.20 driver and give the saver its own `MongoClient` | Newest checkpointer line; no change to Mongoose | Two pools and two connection configurations to manage; two sets of timeouts; must reuse the same URI and credentials without logging them; Mongo outage handling (`store_unavailable`, the storage gate) would have to be duplicated for the second client; larger install |
| **(b) Checkpointer 1.0.0** | Pin the older line whose range `^6.8` dedupes with Mongoose's driver | One driver, one pool; smallest operational change | An old line of a fast-moving library: missing fixes and features, pinned peer ranges may conflict with `@langchain/langgraph` 1.8.1 (**not verified**); checkpointer 1.2.0 needs `^6.21.0` and would duplicate again; likely to need a pin forever |
| **(c) Mongoose 9** | Upgrade Mongoose (9.13.6 uses `mongodb ~7.9`) so one driver at 7.x serves both | One driver on current versions | A server-wide migration, unrelated to the stylist, touching every repository and the storage gate; needs the full real-MongoDB parity suite again; check Node and breaking-change notes first |
| **(d) No LangGraph checkpointer** | Use the graph only as an in-process runner; keep the M10.1 `stylist_conversations` store (compare-and-set on `rev`) as the single persistence | No driver change, no second persistence, no second copy of conversation data; keeps the 30-minute TTL and the privacy sanitiser; already tested on real MongoDB | No LangGraph `interrupt()` durability or time travel; a human approval step must keep using `pendingQuestion` (which works today) |

Recommendation for a spike: **(d)**. Decide between (a), (b) and (c) only if the experiment shows that durable `interrupt()` or checkpoint history is worth a second persistence layer.

Open questions that must be answered by running the candidate, not by reading metadata (all **unverified**):

- Does the Mongo checkpointer give cross-process write-conflict detection equivalent to the `rev` compare-and-set, or can two instances overwrite each other?
- Does it expire old checkpoints (TTL), and can it be made to honour the 30-minute privacy window? The M10 design review also listed deletion behaviour as unverified.
- What exactly does a checkpoint contain? Graph state would include the conversation messages and looks; the existing sanitiser (no photos, coordinates, data URLs, provider payloads) would have to be applied before checkpointing.

## 5. Expected migration effort

These are planning estimates for one engineer who knows this repository, not measurements. They are wide on purpose.

| Work package | Estimate | Main uncertainty |
|---|---|---|
| Spike: graph wrapper around the existing steps, `legacy_execute` as one opaque node, no checkpointer, deterministic interpretation | 3 to 5 days | ESM-first packages in a CommonJS server; passing non-serialisable dependencies (llm, signal, catalogue) through configuration; hiding the `env` closure |
| Spike evidence: run nine-turn (six languages), the offline corpus, restart, concurrency and a latency harness on both implementations | 2 to 4 days | Making timing comparable (section 8) |
| Extract `retrieve` and `compose` from `execute()` into real nodes with the full option set | 4 to 8 days | About 600 lines of intent handling with pins, relaxation, anchors, category flows and demo-note rules; the regression surface is the whole M9 stylist suite |
| Durable checkpointer with option (a) or (b) | 2 to 4 days plus an operations review | Unverified TTL, conflict and content questions above |
| Durable checkpointer with option (c) | 1 to 3 weeks | A Mongoose major upgrade across the server |
| Production hardening (tracing without personal data, error mapping to the existing 409/503/504, rollback flag) | 3 to 5 days | Keeping the public DTO identical |

An honest total for "replace the M10.1 orchestration with a graph at feature parity" is **about 2 to 4 weeks**, with the largest block being the extraction of retrieval and composition. A spike that proves or disproves the idea is **about one working week**.

## 6. Benefits and drawbacks

Benefits (what a graph would add, if the need appears):

- Explicit control flow: the intent-to-step table and the guard order become visible structure instead of closures, easier to review and to extend (for example group planning, AI-06 in the PRD).
- `interrupt()` and resume with a durable checkpointer for approvals that must survive a restart and be answered later.
- Node-level tracing and streaming of progress events to the client.
- Subgraphs for multi-step plans.

Drawbacks and costs:

- New runtime dependencies (three at minimum, `@langchain/langgraph`, `@langchain/core`, `zod`), a new validation library alongside the hand-written validators, and ESM-first packages inside a CommonJS server.
- A second persistence layer if a checkpointer is used, with its own retention and privacy properties; the 30-minute TTL and sanitiser would have to be re-implemented around it.
- Groq documents that structured outputs do not support streaming or tool use, so a graph does not unlock tool-calling or token streaming on the interpretation route.
- More moving parts per turn (cold start, per-node overhead). Not measured.
- Lock-in and upgrade churn on a fast-moving library, in a prototype that is deliberately small.
- No demonstrated defect it fixes: every defect in the nine-turn oracle was a rule or state bug fixed without it.

## 7. Remaining risks

| Risk | Detail |
|---|---|
| Behaviour drift | Rewriting the orchestration can change replies, ids or versions that the nine-turn tests assert; the tests are the guard and must run unchanged on both implementations. |
| Hidden coupling in `execute()` | Retrieval, composition, pins, relaxation and demo notes share closure variables. Extraction is where regressions will come from. |
| Double persistence | A checkpointer plus the M10.1 store can disagree after a crash or a conflict. One of them must be the source of truth. |
| Privacy | Checkpoints may hold chat text and looks. Retention, deletion and what is written would need the same review as `StylistConversation`. |
| Concurrency | The in-process lock (`store.exclusive`) must wrap the whole graph run, not individual nodes. Cross-process safety rests on the `rev` compare-and-set, which a checkpointer would not automatically provide (unverified). |
| Operational | Cold start, memory, and timeouts per node; the 25 s turn deadline and the 6 s interpretation timeout must still hold. |
| Evidence gap | No live model run exists for the current pipeline. A graph comparison on deterministic and scripted interpretation says nothing about live model quality or cost. |
| Library facts | Everything in sections 3 and 4 is registry metadata from 2026-12-19, not tested. |

## 8. Proposed isolated comparison experiment

Rules for the experiment:

- Do it on a branch created **at the time of the experiment** (for example `experiment/langgraph-spike`); it was **not created** in M10.1. Work in a separate worktree so the user's working tree is untouched.
- No live Groq calls. Interpretation is deterministic or the scripted stand-in used by the existing tests. A live comparison is a separate, explicitly approved step.
- Same inputs for both sides: the synthetic Hyderabad catalogue fixture, the nine-turn conversation in six language forms (`intelligenceNineTurn.test.js`), and the 48-case corpus (`scripts/eval-stylist-live.js --offline`).
- Implementation under test: the graph wrapper from section 2 with `legacy_execute` as one node and no checkpointer (option d). A second variant with a Mongo checkpointer is run only if the first passes the gates and the team wants durable `interrupt()`.

Metrics, measured the same way on both implementations on the same machine, with a warm-up run discarded:

| Metric | How |
|---|---|
| Task success | Nine-turn tests: 12 of 12 (six scenarios, two modes); offline corpus: 46/48 deterministic and 48/48 scripted (the two known model-only cases stay failing the same way); restart and concurrency tests (memory plus real MongoDB through the harness). Any difference is a failure to explain. |
| Latency p50 and p95 | At least 200 turns per implementation over the nine-turn script, in-process, memory store, fixture catalogue; report p50, p95 and max per turn type (native step versus search). |
| Cost per turn | Number of model calls per turn must be identical (the graph must not add calls). With no live run this is a count, not dollars. |
| Dependency count | Packages added to the lockfile (`npm ls --all` before and after) and `node_modules` size. |
| Cold start | Time from process start to first completed turn, median of 10 runs. |
| Code size and clarity | Lines moved or added; number of closures that remain in `execute()`. |

Gates (proposed; the team should confirm the thresholds before the run starts):

1. All nine-turn tests and all new M10.1 suites pass unchanged (no edits to assertions).
2. The public DTO is byte-compatible for the nine-turn conversation apart from fields documented as additive.
3. p95 latency on native steps does not regress by more than the threshold the team sets in advance; no new model calls.
4. A concurrency test shows the same 409 behaviour for a stale writer.
5. No increase in what is persisted (the sanitiser rules still hold) and no second copy of chat text without a retention decision.
6. The dependency delta and cold-start delta are reported and accepted in writing.

Decision rule: adopt only if a concrete need (durable approvals, multi-step planning) is written down and the experiment passes every gate. Otherwise record the result and keep the M10.1 engine.
