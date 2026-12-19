# M10.1 conversation evaluation

Status date: 2026-12-20. Evidence in this file is labelled:

- **Observed (docs lane, 2026-12-20)**: a command the docs author ran against the working tree while writing this file. No network, no model, no database.
- **Lead-verified**: run by the lead on 2026-12-19/20.
- **Lane-reported**: stated by an implementation lane; not re-run by the docs author.
- **Placeholder**: a result that is not final yet is shown as a placeholder token. The lead replaces each one after the final full run.

**No live model call was made by M10.1 code or tests. Live interpretation quality, latency, token use and cost are NOT evaluated.** Every "model" result below uses a scripted stand-in that returns the ideal strict-schema answer, so it tests the plumbing around the model (validation, routing, state), not the model.

## 1. The nine-turn conversation, before and after

Origin: `docs/M10_DESIGN_REVIEW.md` section 2 (the M10 draft's worked conversation run against M9).

Setup for both columns: the synthetic Hyderabad catalogue from `server/src/services/stylist/__tests__/fixtures/syntheticCatalog.js`, in-process engine, in-memory store, `createLlm({ enabled: false })` (no AI), no network, no database.

- **BEFORE** = M9 engine (`createEngine` with no `intelligence`).
- **AFTER** = M10.1 engine (`createEngine({ intelligence: createIntelligence({}) })`), deterministic interpretation only (no model).

Prices differ between the columns after turn 1 because M9 lost the count and showed three looks, while M10.1 kept two; the comparison is about behaviour, not about equal totals.

| Turn | Message | BEFORE (M9) | AFTER (M10.1) |
|---|---|---|---|
| T1 | "Show two Hyderabad wedding looks under ₹4,000 each." | City, occasion and per-look budget parsed; **count lost** (`count: null`); no looks, asks "which style do you prefer?". | **Two looks**, L1 ₹3,997 and L2 ₹3,197, both within ₹4,000 each; `count 2`, `each true`; no style question. |
| T2 | "Actually it's in the morning." | Time set to day, but because the count was lost it showed **three** looks (L1 ₹3,197, L2 ₹3,397, L3 ₹3,997). | "Noted, daytime." Same two looks, same ids and versions (L1 v1, L2 v1); only `time: day` changed. |
| T3 | "Second look lo shirt same unchi konchem cheap ga cheyyi." | Look 2 lowered from ₹3,397 to ₹2,898 by dropping the optional stole; looks 1 and 3 unchanged. (Correct.) | Look 2 becomes **v2, ₹2,698** (was ₹3,197): stole dropped, shirt kept; look 1 stays v1. Interpretation: deterministic. |
| T3b | English control: "Keep the shirt in the second look and make it cheaper." (M9 only) | "I cannot make look 2 cheaper while keeping the top: at ₹2,898 it is already the lowest-priced version I can build around it." (Correct for an already-cheapened look.) | Not part of the AFTER script. The same edit in English is covered by `intelligenceNineTurn.test.js` (scenario "english"). |
| T4 | "Why that colour?" | Explains look 2 from item colour data; no new search. (Correct.) | Explains look 2 from stored data (ivory and cream are both neutrals, matches Traditional, ₹2,698 against ₹4,000). No catalogue call. |
| T5 | "Try it." | Picked look 2 and **chose the shirt itself** without asking. | Asks: "Which piece do you want to try on: Ivory Nehru Collar Shirt or Cream Churidar Pyjama?" as a typed `garment` question. No action yet. |
| T6 | "Shirt." | **Treated as a new search**: the looks were replaced by three single-shirt "outfits" (new ids L4 to L6); context lost. | The answer is bound to the pending question: **one `try_on` action** for exactly that product and variant, `requiresConfirmation: true`; the looks are unchanged. No model call needed. |
| T7 | Selector switched to Telugu: "Show the second look again." | Replied in Telugu, but **rebuilt the looks with new ids (L7 to L9) and undid the edit** (look 2 back to ₹3,397). | Telugu reply "లుక్ 2 మళ్లీ ఇదిగో (వెర్షన్ 2)…", **same ids, L2 still v2 at ₹2,698**; every constraint kept. No catalogue call. |
| T8 | Page refresh | The browser held the conversation id in a React ref, so a refresh started a blank conversation ("Pick an outfit first"). With the id resent, the server still had it (memory only; lost on server restart). | `GET /api/stylist/conversations/:id` returns the same looks and versions (L1 v1 ₹3,997, L2 v2 ₹2,698) and 12 messages. The client now keeps the id in `sessionStorage`. "Try the second one." after the restore asks the garment question again. The script simulates the refresh with `engine.view` and the same id; it is not a browser run. |
| T9 | "Remember I like ivory." | Nothing saved, but it **silently added the colour `cream`** to the conversation and rebuilt the looks. | A **proposal**: `add color ivory -> ivory [proposed]` and a typed `preference` question ("Apply for this chat" / "No thanks"). Looks unchanged; no colour constraint until accepted. "Saving it permanently… not available yet" is stated in the reply. |
| T10 | "Show the previous version of the second look." (new) | Not available. | Look 2 shown as version 1 (₹3,197) with "Your newer version is still saved." The unanswered preference question is still open at this point. |
| T11 | "Compare the previous and current second look." (new) | Not available. | "Version 1 was ₹3,197, version 2 is ₹2,698. That is ₹499 less. Removed: Maroon Cotton Stole." plus the `comparison` object. The preference proposal now shows `[dismissed]` because it went unanswered for two turns (by design: a question expires after two turns). |

Reading the table honestly:

- The four defects the design review named (no typed pending question, regenerated looks on "again", a thread that was not durable, parser gaps) are all closed in this run. The tests in section 2 assert the same behaviour in six language forms.
- T5 and T6 depend on rules that read "Try it." and "Shirt." in the deterministic parser and in `pending.matchAnswer`. They have not been tested against a real model's reading.
- The AFTER run uses deterministic interpretation, so it shows what the system does **with no AI at all**. That is the fallback path that runs whenever the key is missing, `STYLIST_LLM=off`, the provider fails or the model's patch is rejected.

Lead check on the final tree (2026-12-20): the script below was run in both modes. The intelligence output is identical to the AFTER column. The legacy engine on the final tree is not identical to the M9 BEFORE column, because two shared fixes also reach it: the count parser now reads "two Hyderabad wedding looks" (so legacy shows 2 looks), and the new GET restore route works for the legacy in-memory store too. Legacy still rebuilds the looks on "Actually it's in the morning" (new ids L2/L3), still treats "Shirt." as a new search, still regenerates on "show the second look again" and still picks the shirt without asking. The BEFORE column remains the true M9 baseline.

### 1.1 Reproduce the nine-turn comparison

Save as any file outside the repository (it only reads from the repository), then run `node nine-turn.js <repository root> legacy` and `node nine-turn.js <repository root> intelligence`. Example from the repository root: `node $env:TEMP\nine-turn.js (Get-Location) intelligence`.

```js
// Nine-turn oracle (docs/M10_DESIGN_REVIEW.md section 2). Synthetic catalogue, in-memory, NO model, no network.
// usage: node nine-turn.js <repo root> legacy|intelligence
const root = process.argv[2];
const mode = process.argv[3] === "legacy" ? "legacy" : "intelligence";
const { createEngine } = require(root + "/server/src/services/stylist/engine");
const { createLlm } = require(root + "/server/src/services/stylist/llm");
const { createIntelligence } = require(root + "/server/src/services/stylist/intelligence/pipeline");
const { buildFixture } = require(root + "/server/src/services/stylist/__tests__/fixtures/syntheticCatalog");
(async () => {
  const fx = await buildFixture();
  const engine = createEngine({
    catalog: fx.catalog,
    llm: createLlm({ enabled: false }),
    ...(mode === "intelligence" ? { intelligence: createIntelligence({}) } : {}),
  });
  let id;
  const show = (label, r) => {
    const q = r.pendingQuestion ? `${r.pendingQuestion.kind}: ${r.pendingQuestion.choices.map((c) => c.label).join(" / ")}` : "-";
    const props = (r.proposals || []).map((p) => `${p.op} ${p.field} ${p.values.map((v) => `${v.raw}->${v.normalized}`).join(",")} [${p.status}]`).join("; ") || "-";
    console.log(`\n### ${label}\nengine=${r.meta?.engine} interpretation=${r.meta?.interpretation} pending=${q} proposals=${props}`);
    console.log("reply:", String(r.reply).replace(/\s+/g, " ").slice(0, 240));
    (r.outfits || []).forEach((o, i) => console.log(`  look ${i + 1} [${o.id} v${o.version ?? "-"}] total=${o.total}: ` + o.items.map((it) => `${it.name}(${it.price ?? "owned"})`).join(" + ")));
    const tries = (r.actions || []).filter((a) => a.type === "try_on");
    if (tries.length === 1 && (r.actions || []).length === 1) console.log(`  try_on action: ${tries[0].label} product=${tries[0].productId} variant=${tries[0].variantId} confirm=${tries[0].requiresConfirmation}`);
    if (r.comparison) console.log("  comparison:", JSON.stringify(r.comparison));
    console.log("  constraints:", JSON.stringify(r.constraints));
  };
  const say = async (label, message, extra = {}) => {
    const r = await engine.chat({ conversationId: id, message, language: "en", owner: "u:demo", ...extra });
    id = r.conversationId;
    show(label, r);
    return r;
  };
  await say("T1 two looks", "Show two Hyderabad wedding looks under ₹4,000 each.");
  await say("T2 time change", "Actually it's in the morning.");
  await say("T3 Telugu edit", "Second look lo shirt same unchi konchem cheap ga cheyyi.");
  await say("T4 why colour", "Why that colour?");
  await say("T5 try it", "Try it.");
  await say("T6 shirt", "Shirt.");
  await say("T7 language switch + show again", "Show the second look again.", { language: "te" });
  const restore = await engine.view(id, { owner: "u:demo" }); // what GET /api/stylist/conversations/:id returns
  console.log(`\n### T8 refresh -> restore: found=${restore.found} looks=${restore.outfits.map((o) => `${o.id} v${o.version ?? "-"} ${o.total}`).join(", ")} messages=${restore.messages.length}`);
  await say("T8b try the second one", "Try the second one.");
  await say("T9 remember", "Remember I like ivory.");
  if (mode === "intelligence") {
    await say("T10 previous version", "Show the previous version of the second look.");
    await say("T11 compare", "Compare the previous and current second look.");
  }
})().catch((e) => { console.error("ERROR", e.stack); process.exit(1); });
```

The two original scripts (M9 and M10.1) were run by the lead on 2026-12-19/20; their outputs are quoted in the table. The merged script above was assembled by the docs lane and has not been executed as one file (the parts are identical to the two originals; `legacy` mode omits T10 and T11 and the version fields). If the output differs from the table, trust the script, not this table.

## 2. Language matrix (six runs by two interpretation modes)

The nine turns above, extended with the "yes" answer to the preference question, are asserted in `server/src/services/stylist/__tests__/intelligenceNineTurn.test.js`. Each of the six language scenarios runs twice:

- **deterministic**: the real `interpretMessage` with no model (rules plus the new Telugu/Hindi, script and Roman, detectors);
- **scripted**: `interpretMessage`'s output replaced by the patch a strict-schema model would return for each message (language-independent meaning), validated by the real `validateTurnPatch` through the test kit.

| Scenario | First message (abridged) | Deterministic | Scripted model patches |
|---|---|---|---|
| English | "Show two Hyderabad wedding looks under ₹4,000 each." | pass | pass |
| Telugu script | "హైదరాబాద్ పెళ్లికి రెండు లుక్స్ చూపించు, ఒక్కొక్కటి ₹4,000 లోపు." | pass | pass |
| Telugu romanised | "Hyderabad pelli ki rendu looks chupinchu, okkokkati 4000 lopu." | pass | pass |
| Hindi script | "हैदराबाद की शादी के लिए दो लुक दिखाओ, हर एक ₹4,000 के अंदर।" | pass | pass |
| Hindi romanised | "Hyderabad shaadi ke liye do look dikhao, har ek 4000 ke andar." | pass | pass |
| Mixed | English, Devanagari, Roman Telugu, Telugu script and Roman Hindi messages inside one conversation | pass | pass |

- **Observed (docs lane, 2026-12-20):** `node --test src/services/stylist/__tests__/intelligenceNineTurn.test.js` from `server/`: 12 tests, 12 pass, 0 fail.
- Lane-reported: all six runs pass in both modes, including the Romanised gaps (the earlier gaps were closed by the interpretation lane).
- Final run (2026-12-20, lead, final tree): 12 / 12 pass.

What each run asserts (meaning and state, not exact sentences):

- T1: exactly two looks, each within ₹4,000, every catalogue item from a Hyderabad store, no style question, `count 2`, `budget 4000`, `each true`, versions `[1, 1]`, `meta.engine = intelligence`, `meta.interpretation = deterministic` (real run) or `model` (scripted).
- T2: ids, looks and every other constraint unchanged; only `time` changes.
- T3: ids unchanged; look 2 is v2, cheaper, within budget, same shirt product; look 1 untouched and still v1.
- T4: no catalogue call; looks unchanged.
- T5: typed `garment` question whose choices are the stored item names; no ids in the public question; no `try_on` action yet.
- T6: exactly one `try_on` action carrying the stored product and variant (the variant belongs to the product), `requiresConfirmation`, `returnTo /stylist`; no search; no model call in the scripted run; no `reserve` or `compare` action.
- T7: same ids, signatures and totals; v2 kept; reply in the switched-to language where the message script decides it; no catalogue call.
- T8: `engine.view` returns the same looks; another owner gets `{ found: false }`.
- T9: a `preference` question with `apply_session` and `dismiss`; one proposal, `proposed`; the raw word kept; `ivory` never becomes `cream`; no colour constraint; looks unchanged. Then "yes": `applied_session`, colours `["ivory"]` for the next search, current looks not rebuilt, and a brand-new conversation does not inherit it.

Other new suites that cover the behaviour in more depth: `intelligenceVersions` (edits, previous, compare, caps, immutability), `intelligencePending` (answers, cancel, correction, expiry, ambiguity, legacy mirrors), `intelligencePreferences`, `intelligenceSafety` (nothing trusted for ids or prices, budget enforcement, concurrent turns, duplicate ids, truthful AI reporting), `turnPatch` and `interpret` (the validator, normalisation, cross-checks, fallbacks, prompt data handling), `m10Route` (restore, tapped answers, 409, 503, engine selection), `m10EngineRestart.mongo-parity` and the store contract tests.

## 3. Offline evaluation corpus

Command (from `server/`): `node scripts/eval-stylist-live.js --offline`. **Observed (docs lane, 2026-12-20):**

```
deterministic interpretation: 46/48 passed
scripted-model interpretation: 48/48 passed
```

Corpus: 48 cases, each run through the real `interpretMessage` twice. Language labels: English 20, Telugu script 6, Telugu romanised 8, Hindi script 5, Hindi romanised 7, mixed 2. Three starting states (nothing on screen, three looks on screen, a pending garment question). The set contains the nine-turn messages in English, Telugu and Hindi forms plus edits, redisplay, try-on, explain, preference remember/forget, cancel, reset, previous version, compare, material and avoid-colour preferences.

Intentional model-only cases (the two deterministic failures):

| Case | Message | Deterministic result | Why it is not a bug |
|---|---|---|---|
| mx14 | "make the second look feel a bit more royal" | `unclear` (expected `edit_look`, ordinal 2, op `replace`) | A "feel" request needs a reading of taste, not a keyword. The rules cannot map "more royal" to an edit. In production the engine falls back to its normal clarification, and a live model is expected to handle it. **Not verified live.** |
| mx15 | "the third one but lighter, maybe in a pastel shade" | `unclear` (expected `edit_look`, ordinal 3, op `recolor`) | "Lighter, maybe pastel" names no colour the lexicon knows. Same reasoning. |

The scripted model passes both by construction (the script returns the ideal answer), so the 48/48 figure says "the validator, routing and cross-checks accept the ideal patches". It does not predict how often a real model produces them.

Final run (2026-12-20, lead, final tree): deterministic 46/48, scripted model 48/48 (mx14 and mx15 are the model-only cases).

## 4. What is NOT evaluated

| Not evaluated | Consequence |
|---|---|
| **Live model interpretation** (Groq `openai/gpt-oss-20b` through strict `json_schema`) | Accuracy, latency, token use, rate-limit behaviour and cost per turn are unknown. `strictSchema` in the manifest is `documented`, never `probed`. The only paid path (`--live --i-understand-this-costs`) was not run. |
| **Prompt-injection resistance with a real model** | Tests prove the patch cannot carry ids or prices and that catalogue text sits in delimited data blocks. They do not show a real model ignoring an injected instruction. |
| **Bilingual human review** of Telugu and Hindi replies | Native templates (`replies.js`) are checked for script and structure by tests. Naturalness, politeness and dialect are not reviewed by a Telugu or Hindi speaker. The design review also noted the repository has no source for such reviewers. |
| **Real devices** | Camera, microphone, speech engine, PWA install, phone QR, and a real browser refresh on a phone were not tested. The "refresh" in the oracle is `engine.view` plus the same id; the client restore logic is unit-tested (storage, reducer, ticket handling) but was not walked in a browser in this slice (the final browser result is in `M10_1_IMPLEMENTATION.md` if the lead ran it: Final run (2026-12-20, lead, final tree): server 845 tests: in-memory 756 pass / 0 fail / 89 skipped (Mongo-only tests); real MongoDB 8.2 via the disposable harness (files one at a time, --test-concurrency=1) 845 / 845 pass; client 345 / 345; production build OK; Playwright legacy engine 74 passed / 0 failed / 14 skipped (12 = the intelligence spec skipping itself, 2 = M9 baseline skips); Playwright intelligence engine 86 passed / 0 failed / 2 skipped; offline evaluation deterministic 46/48, scripted model 48/48; no live model call). |
| **Real catalogue** | Everything ran on the synthetic Hyderabad fixture. Real merchant data, stock changes mid-conversation and large catalogues are untested. |
| **Load, soak, multi-instance** | The compare-and-set was tested with a simulated second writer on one real MongoDB, not with two server processes under load. Rate limits are per process. |
| **Atlas** | Only a disposable local `mongod` was used. |
| **Corpus size** | 48 hand-written cases. The design review's 300-scenario target and an independent corpus source do not exist yet. |

## 5. Live evaluation (not run): command and cost method

Prerequisites: a valid `GROQ_API_KEY` in the project `.env` or the environment; `STYLIST_LLM` not set to `off`. The script loads the project `.env` through `dotenv`, so check what that file enables before running anything.

```powershell
cd server
node scripts/eval-stylist-live.js --live --i-understand-this-costs --max-calls 12
```

- Default 12 calls, hard cap 40. Without `--i-understand-this-costs` it refuses and sends nothing. It uses only corpus cases that have a scripted model answer (the first N in corpus order), one strict-schema call each, through `pickInterpretationModel()` (default `openai/gpt-oss-20b`, no fallback model).
- It stops early if the provider route reports `auth` or `unsupported`.
- Per case it prints PASS or FAIL, latency in milliseconds, model id, source, `ai.reason`, token counts (`prompt_tokens` and `completion_tokens` as the provider reports them) and an estimated cost. It never prints the key or raw provider bodies.
- A case passes only if the **model** produced the patch (`source: model`) and every expected field matches.

**Cost estimate method.** Cost per call = (prompt tokens x input price + completion tokens x output price) / 1,000,000, using the manifest prices in `server/src/config/modelCapabilities.js` (checked 2026-12-19): 20b $0.17 in / $0.36 out, 120b $0.33 / $0.71, qwen3.8-27b $0.80 / $4.00 per 1M tokens. The script sums the per-case estimates and prints a total. Because the system prompt and the JSON schema are sent on every call, prompt tokens dominate; measure them in the first run before extrapolating.

Illustration only, with **assumed** token counts (not measured): 1,000 prompt tokens and 250 completion tokens on 20b is (1,000 x 0.17 + 250 x 0.36) / 1,000,000 = $0.00026 per call, so 12 calls would be about $0.003. Replace the assumption with the printed token counts. Provider prices change; re-read the Groq pricing page and update `LAST_CHECKED` in the manifest when you do.

After a live run, record in this file: date, model id, pass count out of N, median and worst latency, token totals, total estimated cost, and whether any case ended `unsupported`, `auth` or `invalid_output`. Only then may `strictSchema` for the tested model be changed from `documented` to `probed`.
