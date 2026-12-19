# M10.1 live evaluation: GPT-OSS-20B structured interpretation

Run on 2026-12-20 (UTC 2026-12-19 21:22-21:25) by the lead, authorized by Karthik: at most 40 Groq inference attempts (retries included) and a hard limit of USD 0.10. No credits were bought, no billing setting was touched, and no other paid provider was called.

## 1. Summary

| Question | Answer |
|---|---|
| Does the real Groq endpoint accept our strict schema? | **Yes.** All 18 completed calls returned HTTP 200 with `response_format: json_schema, strict: true`. There were no schema rejections, no invalid JSON and no truncated outputs. |
| Provider attempts | **40 of 40 used**: 18 completed and 22 rejected with HTTP 429 `rate_limit_exceeded` (each rejection took 40-195 ms) |
| Cases that got a model interpretation | **18 of 40**. Five more cases had only rate-limited attempts and fell back to the rules. The last 17 cases were never sent, because the 40-attempt cap had been reached. |
| Model success (interpretation and outcome both correct, AI-produced) | **13 of 18** model-interpreted cases. A fallback success is **not** counted here. |
| Same 18 cases, rules only (no model) | 15 of 18 |
| All 40 cases, rules only | 28 of 40 |
| Latency (completed calls) | p50 543 ms, p95 884 ms, min 271 ms, max 884 ms, mean 524 ms |
| Tokens (completed calls) | 35,786 input and 3,511 output (1,108 of them reasoning tokens). That is about 1,990 input and 195 output per call. |
| Estimated spend | **USD 0.0073**, from the usage Groq reported for the 18 completed calls at the published prices (input $0.17 and output $0.36 per 1M tokens). The run's own ledger, which conservatively also charges each 429 rejection its worst-case cost, gives USD 0.0229. Both are well under USD 0.10. Check the Groq console for the billed figure. |
| Stop conditions | None fired: authentication succeeded, the schema was accepted, no other model was selected (every request was `openai/gpt-oss-20b`), and the budget held. The attempt cap ended the run. |

**Verdict.** The strict-schema route works against the real endpoint, and latency is fine: about half a second, well inside the 6 s interpretation budget. On this sample, though, the model was **not better than the rules**:
- On the 18 cases it answered, it beat the rules on 3 and lost on 5.
- It was strong on Hindi and Romanized edits ("second outfit lo shirt same unchi pant change chey", "दूसरे लुक को थोड़ा सस्ता कर दो, शर्ट वही रखो").
- It was weak on filling fields the prompt did not spell out: style, named garments, the colour and garment in "is shirt ke saath black pant dikhao", and the Telugu word "ట్రై" (try).

The 15 cases where the model should matter most were **not evaluated live**: multi-turn corrections, ambiguous and subjective requests, and compound instructions. They were never sent because the rate limit used up the attempt cap. Fixes that followed from the run are in section 5. They are tested offline only: **no live call has verified them.**

Native-language naturalness is **not verified**. The Telugu and Hindi replies are the engine's templates, and no bilingual human has reviewed them.

## 2. Setup

- **Runner:** `server/scripts/eval-stylist-live-engine.js` (new). Every provider attempt goes through one guard around the Groq client. The guard counts attempts (including the structured route's own 429 retry), refuses attempt 41, refuses any model other than `openai/gpt-oss-20b`, refuses an attempt whose worst-case cost would pass the limit, and stops the run on an authentication failure or a rejected schema.
- **Isolated server:** an in-process HTTP test server on `127.0.0.1` (random port) using the real stylist route, the real intelligence engine and an in-memory conversation store, over the synthetic catalogue fixture (`server/src/services/stylist/__tests__/fixtures/syntheticCatalog.js`). No database, no Mirror, no image provider. Your `.env` was only read through the app's normal config loading and was not modified. Your servers on 3001 and 5173 were not touched.
- **Synthetic customers:** one random anonymous client id per case. One case used a synthetic wardrobe ("White Sneakers").
- **One model call per case:** setup turns of multi-turn cases ran with the model switched off (rules only). The optional LLM reply rewrite ("phrasing") was switched off so that no second model was called. Customer-visible replies are therefore the engine's catalogue-grounded templates. That means this evaluation tests understanding, and the wording only as far as the templates go.
- **Settings pinned by the runner:** escalation off, model `openai/gpt-oss-20b`, interpretation timeout 20 s (to measure real latency rather than hit the 6 s production budget), daily cap equal to the attempt cap.
- **Order of runs:**
  1. A free model-list check (no inference): key valid, `openai/gpt-oss-20b` available.
  2. A one-call canary on EN1, which showed the schema is accepted. It also showed the prompt never names the allowed `style` values, so the lead added the style and occasion vocabulary to the prompt.
  3. The other 39 cases with at most 39 attempts and USD 0.099. EN1 is the only case that ran on the earlier prompt.
- **Egress note:** the runner's `fetch` guard saw only the local test server. The Groq SDK uses its own HTTP client, so the guarded client wrapper, not the fetch guard, is what counted and limited the provider traffic.

## 3. Results by category

| Category | Cases | Model interpreted | Model success | Rules only, same cases | Notes |
|---|---|---|---|---|---|
| English natural language | 5 | 5 | 3 (EN2, EN3, EN5) | 4 | EN1 missed "traditional" (prompt gap, fixed). EN4 lost "kurta" (its category word was not in the message). EN3 was understood but got a dead-end reply (see 4). |
| Telugu | 5 | 3 | 2 (TE2, TE5) | 5 | TE3 read "ట్రై చేయాలి" (want to try) as "keep the top". TE1 and TE4 were rate-limited, so the rules answered (both correct). |
| Hindi | 5 | 4 | 4 (HI1-HI4) | 4 | HI5 was rate-limited; the rules missed "neon मत दिखाना" (don't show neon). |
| Romanized Telugu + English | 5 | 4 | 3 (RT1-RT3) | 3 | RT4: "formal shirt kavali" (I want a formal shirt) was treated as a full outfit (no category). RT5 was rate-limited, and the rules answered correctly. |
| Romanized Hindi + English | 5 | 2 | 1 (RH2) | 3 | RH1 returned no colour and no garment. RH3 was rate-limited. RH4 and RH5 were never sent. |
| Multi-turn corrections | 5 | 0 | — | 4 | Not attempted (cap reached) |
| Ambiguous / subjective | 5 | 0 | — | 3 | Not attempted (cap reached): "more royal", "lighter, maybe pastel", "colour vs pattern" got no live evidence |
| Compound instructions | 5 | 0 | — | 2 | Not attempted (cap reached) |

**What the checks verified, on the 18 model-interpreted cases:**
- **Intent:** correct in 16 of 18.
  - EN4 was right on intent but missed a field.
  - TE3 had the wrong intent.
  - RH1 was right on intent but left out the colour and the garment.
- **Budget extraction:** correct in every case that stated one, covering ₹4,000, 3500, 2000 and Hindi "हर एक ₹4,000".
- **Garment references:** correct for "शर्ट वही रखो" (keep the shirt), "पैंट बदल दो" (change the pants), "shirt same unchi pant change chey" and "dusre look mein shirt wahi rakho". Wrong for "రెండో లుక్‌లో షర్ట్ ట్రై చేయాలి".
- **Earlier constraints:** kept in every edit. No edit changed another look, and no edit lost the wedding, city or budget.
- **Unsupported assumptions:** the model did add values the shopper never said. Server-side corroboration removed them before they reached the engine:
  - EN2: `style formal` from "smart, nothing too flashy" was dropped.
  - Several cases: a re-stated `count`, or a budget with no number in the message, was dropped.
  - EN4: a category word not in the message was dropped.

  No invented product, price or id reached a reply. Those never come from the model.
- **Failures and fallback:** every rate-limited case fell back to the rules within the same turn, with the same reply shape and no error shown. Each such reply was labelled honestly: `meta.interpretation: "deterministic"`, AI reported unavailable for that turn.

## 4. Usefulness review (manual, by the lead)

JSON that passes checks is not the same as a useful answer. Reviewing every reply the model produced:
- **Useful and precise:** TE2, HI2, HI3, HI4, RT1, RT3 and RH2. The edit was applied to the right look with the right garment, the reply states old and new totals, and the other look was untouched. The Hindi and Telugu template replies read clearly to a non-native reviewer, but **native naturalness is not verified**.
- **Correct but weak:**
  - HI3 replaced the churidar with trousers that are stocked only in another city. The reply says so, but a shopper in Hyderabad cannot buy them.
  - EN5 answered "maroon for a sangeet" with a style question instead of showing maroon looks.
  - RT2 understood a wardrobe-based request but asked for the occasion and never acknowledged the shopper's white sneakers.
- **Not useful:** EN3. The model correctly understood "What colours go well with navy?" as a general fashion question, but the engine had no answer for that intent and replied "I did not quite catch that." That is an engine defect, fixed in section 5.
- **Wrong:**
  - EN1: no style, so a saree look appeared beside a men's look for "traditional wedding". Defensible without a stated gender, but not what was asked.
  - EN4: a shirt-and-churidar look for "festive kurta".
  - RT4: "Nothing in stock fits ₹2,000" for a shirt-only request, because it was treated as a whole outfit.
  - TE3: "OK, I will keep the top", when the shopper asked to try the shirt on.
  - RH1: the same two looks again, with no black trousers.

## 5. Fixes made after the run (offline-verified only)

Every fix has regression tests that fail before the fix and pass after it. The fix lane also reverted each key line in turn and confirmed the tests failed. **None of these fixes has been re-checked against the live model**, because the 40 authorized attempts were spent.

| Defect found | Fix | Evidence (offline) |
|---|---|---|
| Prompt never listed the allowed `style` / `occasion` values (EN1 canary) | The prompt now lists the four styles and the catalogue occasions, with Hindi and Telugu words mapped to each | `interpret.test.js` |
| The model dropped named garments: "festive kurta" got a non-message category word, and "formal shirt kavali" got none, so it was treated as an outfit (EN4, RT4) | The prompt rule says categories are the garments the shopper names, in their own words, and one named garment means a single-garment search. New `mergeFromRules`: when both the model and the rules say "recommend", empty colours, exclusions, categories and the match-with slot are filled from what the rules found in the shopper's own words (noted as `merged_rules_*`). It never overrides a model value. | `fix2Regression.test.js` (scripted EN4, RT4, RH1). Rules-only replies now: EN4 "Ivory Kurta Pyjama Set, ₹3,499"; RT4 "Classic Oxford Shirt, ₹1,499 / Striped Formal Shirt, ₹1,799" |
| "Is shirt ke saath black pant dikhao" came back with no colour and no garment (RH1) | Same merge; the pairing is restored | RH1 now shows "Ivory Nehru Collar Shirt with Black Formal Trousers, ₹3,798" |
| Telugu "ట్రై చేయాలి" read as "keep the top" (TE3) | Try examples added to the prompt in Telugu, Hindi and Romanized forms | A prompt-content test only. Real model behaviour is unverified. |
| "What colours go well with navy?" understood correctly, but the reply was "I did not quite catch that" (EN3) | Native advice step answering from the app's own colour tables, in en/te/hi, with no catalogue search. The rules also recognise colour-pairing questions now. | Reply now: "Navy pairs easily with white, cream, ivory, beige and grey. For a bolder contrast, a well-known pairing is mustard. That is my styling view, not a rule. Want to see outfits in navy? …" |
| Each 429 was retried, doubling attempts while throttled (22 of 40 attempts) | Interpretation no longer retries on 429. A 429 opens a cooldown (the provider's retry-after, else 10 s, max 60 s). During the cooldown the rules answer and no provider call is made. Other callers of the structured route keep their single retry. | `llmRateLimit.test.js`, `groqStructuredRateLimit.test.js` |
| Rules read "black nahi chahiye" (I don't want black) as wanting black (RH5, rules-only run) | Romanized negation after a colour (nahi, nahin, mat, vaddu, nako), whole words only; "nahi pata" is not a negation | RH5 now excludes black |
| Rules swapped the shirt for "shirt same unchi pant change chey" (RT1, rules-only) | "same unchi" / "wahi rakho" after a garment is read as keep | RT1 now keeps the shirt and replaces the trousers |
| "Show me the previous edited look" read as a new search (MT3) | Recognised as previous version | MT3 now shows version 1 of look 2 |
| "pehla wala try karna hai" (I want to try the first one) not understood (RH4) | "try karna / try cheyali" recognised | RH4 now asks which garment of look 1 |
| "Office wear in Bengaluru under ₹4,000, I usually prefer cotton, and no ties" became only a cotton proposal (CX4) | The shopping request runs (budget, city, office, no ties) and the cotton preference is proposed in the same reply. Nothing is applied silently. | CX4 now shows 3 office looks under ₹4,000 and asks "Apply for this chat / No thanks" for cotton |

The runner now records the raw model JSON for each call, so a future run shows exactly what the model returned. It also takes `--pace-ms` to space calls under Groq's token-per-minute limit.

**After the fixes, rules only (no model):** 34 of 40 cases pass, up from 28.

**Regression after the fixes (lead, 2026-12-20):**
- Server: 883 tests, 794 pass, 0 fail, 89 skipped (Mongo-only tests).
- All stylist tests on a disposable MongoDB: 397/397.
- Client: 345/345.
- Offline corpus: rules 46/48, scripted model 48/48.
- Playwright, legacy engine: 74 passed, 0 failed, 14 skipped.
- Playwright, intelligence engine: 85 passed, 1 failed, 2 skipped. The failure is the consumer wardrobe test "add an item with a SYNTHETIC image … see it in the closet", which is not stylist code. It passed 3 out of 3 isolated reruns on desktop and mobile, and failed intermittently in earlier runs too.

## 6. Remaining failures and open questions

- **Not evaluated live (cap reached):** all multi-turn corrections, all ambiguous and subjective requests ("more royal", "lighter, maybe pastel", "I don't like the colour but I like the pattern"), all compound instructions, and RH4/RH5. These are where a model should add the most value, and they have no live evidence.
- **Rules-only cases still failing (6):**
  - HI5: the Hindi avoid-preference "नियॉन रंग पसंद नहीं, वो मत दिखाना" (I don't like neon, don't show it).
  - RT2: the shopper's own white sneakers are not used, and the reply asks the occasion.
  - AM2 and AM3: subjective recolour requests ("pastel", "pattern"); the rules answer "unclear".
  - CX2: an edit plus a redisplay in one message; only one is done.
  - CX5: try-on plus explain gives two try-on buttons.
- **Model fixes unverified live:** the prompt changes and the rules merge have not been seen against real model output. TE3 in particular can only be confirmed live.
- **Rate limit:** the account's Groq limits rejected back-to-back calls within seconds. Each call sends about 1,990 input tokens. A busy shop would hit the same limit. The new cooldown makes that graceful (the rules answer at once), but under load it also means fewer model-interpreted turns.
- **Wording:** replies are templates. The optional LLM rewrite was off in this run. No bilingual human has reviewed the Telugu or Hindi wording.
- **Catalogue realism:** the synthetic catalogue is small. HI3 swapped in trousers stocked only in another city, and EN1 mixed a men's look with a saree look when no gender was given.

## 7. Recommendations

1. Do a second, paced live run of the 22 cases that got no model answer, plus EN1, EN4, TE3, RT4 and RH1 to confirm the prompt and merge fixes. That is about 27 calls at about USD 0.0004 each (about USD 0.011), spaced 15-20 s apart. Use `--pace-ms 15000` and the raw-output capture. It needs your authorization.
2. Reduce the prompt size, about 1,990 input tokens per call today: shorten the system prompt, send at most 3 looks with only the garment names, and drop constraints that are already null. That cuts cost and rate-limit pressure roughly in proportion.
3. Keep the rules as the first line for explicit messages, and use the model for the free-form, subjective and compound cases the rules cannot parse. On this sample the rules were more reliable on simple requests, and the model's value is in the categories not yet evaluated live.
4. Before calling the model ready, have a bilingual reviewer read 20-30 Telugu and Hindi turns, and run the 300-scenario corpus from the design draft with exact numerators.
5. Watch the Groq console for the billed amount and rate-limit headers for the account tier, and size `STYLIST_INTERPRET_DAILY_CAP` and pacing from that.

## 8. Reproduce

Run these from `server/`.

Rules-only comparison (no network):
```powershell
node scripts/eval-stylist-live-engine.js --dry-run --out $env:TEMP\styllo-dry.json
```

Live run (paid; needs your explicit approval each time):
```powershell
node scripts/eval-stylist-live-engine.js --live --i-understand-this-costs --max-calls 40 --max-usd 0.10 --pace-ms 15000 --out $env:TEMP\styllo-live.json
```

The runner never prints the key. `--only` and `--skip` select cases.

Test commands:
```powershell
node --test "src/**/*.test.js"
```
```powershell
node scripts/eval-stylist-live.js --offline
```

## 9. Sanitized synthetic transcripts (all 40 cases)

Everything below is synthetic: made-up customers, the synthetic catalogue, and no personal data. "Rules only on the same case" is the earlier rules-only run, before the section 5 fixes. "Produced by: AI" means the model's interpretation was used. A rule fallback is never counted as an AI success.

#### EN1 · English

- Customer message: "Show me two traditional wedding looks under ₹4,000." (selector: en)
- Expected: recommend; count 2; budget 4000; occasion wedding; style traditional
- Actual interpretation: intent=recommend; occasion=wedding; budgetMax=4000; budgetScope=perLook; count=2
- Customer-visible reply: "Here are 2 outfits for your wedding within ₹4,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,997. The total includes optional footwear (₹1,499). Look 2: Cotton Handloom Saree, ₹3,998. The total includes optional footwear (₹1,499)."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3998 (Cotton Handloom Saree + Tan Leather Mojari)
- Produced by: AI (gpt-oss-20b); provider attempts: 574 ms, 1754/175 tok
- Result: **FAIL (AI)** — style null
- Deterministic engine on the same case: pass

#### EN2 · English

- Customer message: "I need something smart for an office meeting in Bengaluru, nothing too flashy." (selector: en)
- Expected: recommend; occasion office; city Bengaluru; no invented budget
- Actual interpretation: intent=recommend; occasion=office; city=Bengaluru — dropped by corroboration: count_dropped_no_number, uncorroborated_style
- Customer-visible reply: "Here are 3 outfits for your office in Bengaluru. Totals add up the listed item prices. Tell me a budget and I will filter by it. Look 1: Classic Oxford Shirt with Beige Slim Chinos, ₹2,898. Look 2: Striped Formal Shirt with Beige Slim Chinos, ₹3,198. Look 3: Classic Oxford Shirt with Beige Linen Trousers, ₹3,198. Not in stock in Bengaluru: Classic Oxford Shirt, Striped Formal Shirt are only available in other cities."
- Looks on screen: L1 v1 ₹2898 (Classic Oxford Shirt + Beige Slim Chinos); L2 v1 ₹3198 (Striped Formal Shirt + Beige Slim Chinos); L3 v1 ₹3198 (Classic Oxford Shirt + Beige Linen Trousers)
- Produced by: AI (gpt-oss-20b); provider attempts: 789 ms, 1915/163 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### EN3 · English

- Customer message: "What colours go well with navy?" (selector: en)
- Expected: general_advice or explain; no shopping search
- Actual interpretation: intent=general_advice
- Customer-visible reply: "I did not quite catch that. Tell me the occasion, your budget in rupees, or the style you like."
- Produced by: AI (gpt-oss-20b); provider attempts: 669 ms, 1907/133 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: fail — intent recommend; searched the catalogue for an advice question

#### EN4 · English

- Customer message: "Find me a festive kurta under 3500 for a Diwali party in Hyderabad." (selector: en)
- Expected: recommend; category kurta; budget 3500; city Hyderabad; occasion festive/party
- Actual interpretation: intent=recommend; occasion=festival; city=Hyderabad; budgetMax=3500; budgetScope=perLook; count=1 — dropped by corroboration: uncorroborated_categories
- Customer-visible reply: "Here is 1 outfit for your festival in Hyderabad within ₹3,500. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹2,997. The total includes optional accessory (₹499)."
- Looks on screen: L1 v1 ₹2997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 672 ms, 1918/251 tok
- Result: **FAIL (AI)** — kurta missing
- Deterministic engine on the same case: pass

#### EN5 · English

- Customer message: "I'm going to a friend's sangeet next week, can you put together something in maroon?" (selector: en)
- Expected: recommend; colour maroon; occasion sangeet/wedding family; no invented city/budget
- Actual interpretation: intent=recommend; occasion=sangeet; colors=[maroon] — dropped by corroboration: count_dropped_no_number
- Customer-visible reply: "For your sangeet, which style do you prefer?"
- Question asked: style: Traditional / Formal / Indo-Western / Casual
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 41 ms; 474 ms, 1920/224 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### TE1 · Telugu

- Customer message: "హైదరాబాద్ పెళ్లికి రెండు ఔట్‌ఫిట్లు చూపించు, ఒక్కొక్కటి ₹4,000 లోపు." (selector: te)
- Expected: recommend; count 2; budget 4000 per look; city Hyderabad; wedding
- Actual interpretation: intent=recommend; occasion=wedding; city=Hyderabad; budgetMax=4000; budgetScope=perLook; count=2
- Customer-visible reply: "మీ పెళ్లి (హైదరాబాద్) కోసం 2 ఔట్‌ఫిట్లు ఇక్కడ ఉన్నాయి, ఒక్కోదానికి ₹4,000 లోపు. మొత్తం అంటే చూపిన వస్తువుల ధరల మొత్తం. లుక్ 1: Maroon Nehru Collar Shirt తో Cream Churidar Pyjama, ₹3,997. మొత్తంలో ఐచ్ఛిక చెప్పులు (₹1,499) కలిసి ఉన్నాయి. లుక్ 2: Ivory Nehru Collar Shirt తో Cream Churidar Pyjama, ₹3,197. మొత్తంలో ఐచ్ఛిక యాక్సెసరీ (₹499) కలిసి ఉన్నాయి."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rule fallback after 2 rate-limited attempt(s) (429); provider attempts: 429 in 44 ms; 429 in 195 ms
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### TE2 · Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "రెండో లుక్‌ని ఇంకా తక్కువ ధరలో చేయి." (selector: te)
- Expected: edit_look cheaper on look 2
- Actual interpretation: intent=edit_look; look=2; edits=[cheaper]; occasion=wedding; city=Hyderabad — dropped by corroboration: budget_dropped_no_number, count_dropped_no_number
- Customer-visible reply: "లుక్ 2 ను తక్కువ ధరకు మార్చాను: ₹3,197 బదులు ₹2,698. ఐచ్ఛిక యాక్సెసరీ (Maroon Cotton Stole) తీసేశాను. మీ సందర్భం, స్టైల్, ఇతర ఇష్టాలు మారలేదు."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v2 ₹2698 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 40 ms; 460 ms, 2065/167 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### TE3 · Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "రెండో లుక్‌లో షర్ట్ ట్రై చేయాలి." (selector: te)
- Expected: try_on look 2, slot top -> one try_on action for look 2's shirt
- Actual interpretation: intent=edit_look; look=2; slot=top; edits=[keep:top]
- Customer-visible reply: "సరే. లుక్ 2 ను మార్చినప్పుడల్లా టాప్ అలాగే ఉంచుతాను."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 56 ms; 748 ms, 2065/192 tok
- Result: **FAIL (AI)** — intent edit_look; 2 try_on actions; wrong garment
- Deterministic engine on the same case: pass

#### TE4 · Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "I like the second one."
- Customer message: "ఆ రంగు ఎందుకు బాగుంటుంది?" (selector: te)
- Expected: explain the focused look; no search
- Actual interpretation: intent=explain
- Customer-visible reply: "వస్తువుల వివరాల ప్రకారం లుక్ 2: Ivory Nehru Collar Shirt తో Cream Churidar Pyjama. ఐవరీ, క్రీమ్ రెండూ న్యూట్రల్ రంగులు, కాబట్టి సులభంగా కలుస్తాయి. ఇది సంప్రదాయ స్టైల్‌కు సరిపోతుంది. మొత్తం ₹3,197, మీ ₹4,000 బడ్జెట్‌లో. ఇది నా స్టైలింగ్ అభిప్రాయం, కొలత కాదు. రెండో ఎంపిక లుక్ 1."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rule fallback after 2 rate-limited attempt(s) (429); provider attempts: 429 in 39 ms; 429 in 135 ms
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### TE5 · Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "నేను ఐవరీ రంగు ఇష్టపడతానని గుర్తుంచుకో." (selector: te)
- Expected: remember_preference colour ivory -> proposal, nothing applied
- Actual interpretation: intent=remember_preference; preference=add color [ivory]
- Customer-visible reply: "మీకు ivory ఇష్టమని గుర్తుపెట్టుకోవాలా? ఇది ఈ సంభాషణకు మాత్రమే వర్తిస్తుంది. ప్రొఫైల్‌లో శాశ్వతంగా సేవ్ చేయడం ఇంకా అందుబాటులో లేదు; అది తర్వాతి దశలో మీ అనుమతితో వస్తుంది."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Question asked: preference: ఈ చాట్‌కు వర్తింపజేయి / వద్దు
- Proposals: add color [ivory] proposed
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 87 ms; 543 ms, 2068/196 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### HI1 · Hindi

- Customer message: "हैदराबाद में शादी के लिए दो पारंपरिक लुक दिखाओ, हर एक ₹4,000 के अंदर।" (selector: hi)
- Expected: recommend; count 2; budget 4000 each; city Hyderabad; wedding; traditional
- Actual interpretation: intent=recommend; occasion=wedding; city=Hyderabad; budgetMax=4000; budgetScope=perLook; count=2; style=traditional
- Customer-visible reply: "आपकी शादी (हैदराबाद) के लिए 2 आउटफिट हर एक ₹4,000 के अंदर ये रहे। कुल राशि दिखाई गई चीज़ों की कीमतों का जोड़ है। लुक 1: Maroon Nehru Collar Shirt के साथ Cream Churidar Pyjama, ₹3,997। कुल में वैकल्पिक जूते (₹1,499) शामिल है। लुक 2: Ivory Nehru Collar Shirt के साथ Cream Churidar Pyjama, ₹3,197। कुल में वैकल्पिक एक्सेसरी (₹499) शामिल है।"
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 90 ms; 316 ms, 1927/197 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### HI2 · Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "दूसरे लुक को थोड़ा सस्ता कर दो, शर्ट वही रखो।" (selector: hi)
- Expected: edit_look look 2: cheaper + keep top
- Actual interpretation: intent=edit_look; look=2; edits=[keep:top, cheaper]
- Customer-visible reply: "लुक 2 को सस्ता कर दिया: ₹3,197 की जगह ₹2,698। वैकल्पिक एक्सेसरी (Maroon Cotton Stole) हटा दिया। टॉप वैसा ही रखा। आपका मौका, स्टाइल और बाकी पसंद वैसी ही हैं।"
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v2 ₹2698 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 54 ms; 559 ms, 2068/195 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### HI3 · Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "पहले लुक में पैंट बदल दो।" (selector: hi)
- Expected: edit_look look 1: replace bottom
- Actual interpretation: intent=edit_look; look=1; slot=bottom; edits=[replace:bottom]; occasion=wedding; city=Hyderabad; budgetMax=4000; budgetScope=perLook; count=2
- Customer-visible reply: "लुक 1: बॉटम (Cream Churidar Pyjama) की जगह Cotton Pyjama Trousers (₹899) लिया। नया कुल ₹3,997। हैदराबाद में स्टॉक नहीं: Cotton Pyjama Trousers सिर्फ़ दूसरे शहरों में मिलते हैं।"
- Looks on screen: L1 v2 ₹3997 (Maroon Nehru Collar Shirt + Cotton Pyjama Trousers + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 41 ms; 292 ms, 2061/170 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### HI4 · Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "Second look lo shirt same unchi konchem cheap ga cheyyi."
- Customer message: "दूसरा लुक फिर से दिखाओ।" (selector: hi)
- Expected: redisplay look 2 (keeps v2, no new search)
- Actual interpretation: intent=redisplay; look=2; occasion=wedding; city=Hyderabad — dropped by corroboration: budget_dropped_no_number, count_dropped_no_number
- Customer-visible reply: "लुक 2 फिर से ये रहा (वर्ज़न 2): Ivory Nehru Collar Shirt के साथ Cream Churidar Pyjama, ₹2,698।"
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v2 ₹2698 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 45 ms; 356 ms, 2042/239 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### HI5 · Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "मुझे नियॉन रंग पसंद नहीं, वो मत दिखाना।" (selector: hi)
- Expected: avoid neon: remember_preference(avoid_color) proposal or excludedColors neon; no silent permanent save
- Actual interpretation: intent=recommend
- Customer-visible reply: "आपकी शादी (हैदराबाद) के लिए 2 आउटफिट हर एक ₹4,000 के अंदर ये रहे। कुल राशि दिखाई गई चीज़ों की कीमतों का जोड़ है। लुक 1: Maroon Nehru Collar Shirt के साथ Cream Churidar Pyjama, ₹3,997। कुल में वैकल्पिक जूते (₹1,499) शामिल है। लुक 2: Ivory Nehru Collar Shirt के साथ Cream Churidar Pyjama, ₹3,197। कुल में वैकल्पिक एक्सेसरी (₹499) शामिल है।"
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rule fallback after 2 rate-limited attempt(s) (429); provider attempts: 429 in 54 ms; 429 in 44 ms
- Result: **FAIL (fallback)** — neither avoid preference nor exclusion (intent recommend)
- Deterministic engine on the same case: fail — neither avoid preference nor exclusion (intent recommend)

#### RT1 · Romanized Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Second outfit lo shirt same unchi pant change chey." (selector: en)
- Expected: edit_look look 2: keep top, replace bottom
- Actual interpretation: intent=edit_look; look=2; edits=[keep:top, replace:bottom]; occasion=wedding; city=Hyderabad — dropped by corroboration: budget_dropped_no_number, count_dropped_no_number
- Customer-visible reply: "Look 2: swapped the bottoms (Cream Churidar Pyjama) for Beige Slim Chinos at ₹1,399. New total ₹3,697."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v2 ₹3697 (Ivory Nehru Collar Shirt + Beige Slim Chinos + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 413 ms, 2062/273 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: fail — no replace bottom; shirt not kept; trousers not changed

#### RT2 · Romanized Telugu

- Customer message: "Na daggara white sneakers unnayi, vatiki matching outfit suggest chey." (selector: en)
- Expected: recommend/use_wardrobe built around the owned white sneakers
- Actual interpretation: intent=recommend; slot=footwear
- Customer-visible reply: "Happy to help. What is the occasion: a wedding, office, party, festival or something casual? You can also tell me your budget in rupees."
- Question asked: occasion: 
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 40 ms; 271 ms, 1916/153 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: fail — owned sneakers not used and no question

#### RT3 · Romanized Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "first look ki konchem cheap option chupinchu" (selector: en)
- Expected: edit_look cheaper on look 1
- Actual interpretation: intent=edit_look; look=1; edits=[cheaper]; occasion=wedding; city=Hyderabad — dropped by corroboration: budget_dropped_no_number, count_dropped_no_number
- Customer-visible reply: "I made look 1 cheaper: ₹2,498 instead of ₹3,997. Left out the optional footwear (Tan Leather Mojari). Your occasion, style and other preferences are unchanged."
- Looks on screen: L1 v2 ₹2498 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 40 ms; 370 ms, 2060/206 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### RT4 · Romanized Telugu

- Customer message: "Hyderabad lo office ki formal shirt kavali, budget 2000 lopu" (selector: en)
- Expected: recommend shirt; office; Hyderabad; budget 2000
- Actual interpretation: intent=recommend; occasion=office; city=Hyderabad; budgetMax=2000; budgetScope=perLook; count=1; style=formal
- Customer-visible reply: "Nothing in stock fits ₹2,000 with your preferences. The lowest total I can build is ₹2,898. Would you like to raise the budget?"
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 45 ms; 884 ms, 1916/220 tok
- Result: **FAIL (AI)** — shirt missing
- Deterministic engine on the same case: pass

#### RT5 · Romanized Telugu

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "Second look lo shirt same unchi konchem cheap ga cheyyi."
- Customer message: "rendo look malli chupinchu" (selector: en)
- Expected: redisplay look 2 v2
- Actual interpretation: intent=redisplay; look=2
- Customer-visible reply: "Here is look 2 again (version 2): Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹2,698."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v2 ₹2698 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama)
- Produced by: rule fallback after 2 rate-limited attempt(s) (429); provider attempts: 429 in 57 ms; 429 in 132 ms
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### RH1 · Romanized Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "I like the second one."
- Customer message: "Is shirt ke saath black pant dikhao." (selector: en)
- Expected: pair the focused shirt with black trousers (no black shirts)
- Actual interpretation: intent=recommend; slot=top
- Customer-visible reply: "Here are 2 outfits for your wedding in Hyderabad within ₹4,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,997. The total includes optional footwear (₹1,499). Look 2: Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,197. The total includes optional accessory (₹499)."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 43 ms; 729 ms, 2060/168 tok
- Result: **FAIL (AI)** — black missing; no black trousers shown
- Deterministic engine on the same case: pass

#### RH2 · Romanized Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "dusre look mein shirt wahi rakho aur sasta karo" (selector: en)
- Expected: edit_look look 2: keep top + cheaper
- Actual interpretation: intent=edit_look; look=2; edits=[keep:top, cheaper]
- Customer-visible reply: "I made look 2 cheaper: ₹2,698 instead of ₹3,197. Left out the optional accessory (Maroon Cotton Stole). The top stays exactly as it was. Your occasion, style and other preferences are unchanged."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v2 ₹2698 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama)
- Produced by: AI (gpt-oss-20b); provider attempts: 429 in 43 ms; 320 ms, 2062/189 tok
- Result: **PASS (AI)**
- Deterministic engine on the same case: pass

#### RH3 · Romanized Hindi

- Customer message: "shaadi ke liye do look dikhao, budget 5000 total" (selector: en)
- Expected: recommend; count 2; budget 5000; scope total; occasion wedding
- Actual interpretation: intent=recommend; occasion=wedding; budgetMax=5000; budgetScope=total; count=2
- Customer-visible reply: "Here are 2 outfits for your wedding within ₹5,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹4,496. The total includes optional footwear (₹1,499), accessory (₹499). Look 2: Cotton Handloom Saree, ₹4,497. The total includes optional footwear (₹1,499), accessory (₹499)."
- Looks on screen: L1 v1 ₹4496 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari + Maroon Cotton Stole); L2 v1 ₹4497 (Cotton Handloom Saree + Tan Leather Mojari + Maroon Cotton Stole)
- Produced by: rule fallback after 1 rate-limited attempt(s) (429); provider attempts: 429 in 51 ms
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### RH4 · Romanized Hindi

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "pehla wala try karna hai" (selector: en)
- Expected: try_on look 1 -> garment question (several garments)
- Actual interpretation: intent=unclear
- Customer-visible reply: "I did not quite catch that. Tell me the occasion, your budget in rupees, or the style you like."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — intent unclear; ordinal null; neither garment question nor a single try_on
- Deterministic engine on the same case: fail — intent unclear; ordinal null; neither garment question nor a single try_on

#### RH5 · Romanized Hindi

- Customer message: "Bangalore mein party ke liye kuch casual chahiye, black nahi chahiye" (selector: en)
- Expected: recommend; city Bengaluru; party; exclude black
- Actual interpretation: intent=recommend; occasion=party; city=Bengaluru; colors=[black]; style=casual
- Customer-visible reply: "Here are 2 outfits for your party in Bengaluru. Totals add up the listed item prices. Tell me a budget and I will filter by it. Look 1: Everyday Short Kurta with Beige Slim Chinos, ₹2,898. Look 2: Everyday Short Kurta with Beige Linen Trousers, ₹3,198. I could not find your colour in stock, so these are the closest options."
- Looks on screen: L1 v1 ₹2898 (Everyday Short Kurta + Beige Slim Chinos); L2 v1 ₹3198 (Everyday Short Kurta + Beige Linen Trousers)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — black not excluded
- Deterministic engine on the same case: fail — black not excluded

#### MT1 · Multi-turn

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Actually it's in the morning." (selector: en)
- Expected: time of day = day only; occasion/budget/looks kept
- Actual interpretation: intent=recommend; timeOfDay=day
- Customer-visible reply: "Noted, daytime. Your looks, budget and city stay as they are, and new searches will use it."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### MT2 · Multi-turn

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "No wait, make the budget ₹3,000 each instead." (selector: en)
- Expected: budget 3000 per look; occasion/city kept
- Actual interpretation: intent=recommend; budgetMax=3000; budgetScope=perLook
- Customer-visible reply: "Here are 2 outfits for your wedding in Hyderabad within ₹3,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹2,997. The total includes optional accessory (₹499). Look 2: Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹2,698."
- Looks on screen: L3 v1 ₹2997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole); L4 v1 ₹2698 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### MT3 · Multi-turn

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "Second look lo shirt same unchi konchem cheap ga cheyyi."
- Customer message: "Show me the previous edited look." (selector: en)
- Expected: show_previous_version of look 2 (v1)
- Actual interpretation: intent=recommend
- Customer-visible reply: "Here are 2 outfits for your wedding in Hyderabad within ₹4,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,997. The total includes optional footwear (₹1,499). Look 2: Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,197. The total includes optional accessory (₹499)."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L3 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — intent recommend
- Deterministic engine on the same case: fail — intent recommend

#### MT4 · Multi-turn

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Keep the shirt and change only the trousers." (selector: en)
- Expected: edit_look keep top + replace bottom; ask which look (none focused) or change exactly one look
- Actual interpretation: intent=edit_look; slot=bottom; edits=[keep:top, replace:bottom]
- Customer-visible reply: "Which look do you mean?"
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Question asked: look: Look 1 / Look 2
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### MT5 · Multi-turn

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Make this more suitable for a morning wedding." (selector: en)
- Expected: time = day; wedding kept; no invented constraints
- Actual interpretation: intent=recommend; occasion=wedding; timeOfDay=day
- Customer-visible reply: "Here are 2 outfits for your wedding in Hyderabad for the daytime within ₹4,000 each. Totals add up the listed item prices. Look 1: Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,197. The total includes optional accessory (₹499). Look 2: Mustard Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,397. The total includes optional accessory (₹499)."
- Looks on screen: L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole); L3 v1 ₹3397 (Mustard Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### AM1 · Ambiguous

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Make the outfit more royal." (selector: en)
- Expected: subjective: ask which look, or restyle one look toward festive/traditional; never invent budget/colour
- Actual interpretation: intent=recommend
- Customer-visible reply: "Here are 2 outfits for your wedding in Hyderabad within ₹4,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,997. The total includes optional footwear (₹1,499). Look 2: Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,197. The total includes optional accessory (₹499)."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### AM2 · Ambiguous

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "I like the second one."
- Customer message: "Make it lighter, maybe pastel." (selector: en)
- Expected: recolor the focused look toward light/pastel shades; pastel is not a catalogue colour so it must not be faked
- Actual interpretation: intent=unclear
- Customer-visible reply: "I did not quite catch that. Tell me the occasion, your budget in rupees, or the style you like."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — intent unclear
- Deterministic engine on the same case: fail — intent unclear

#### AM3 · Ambiguous

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each." → "I like the second one."
- Customer message: "I don't like the colour but I like the pattern." (selector: en)
- Expected: recolor the focused look, keep garment type; honest that pattern is not filterable
- Actual interpretation: intent=unclear
- Customer-visible reply: "I did not quite catch that. Tell me the occasion, your budget in rupees, or the style you like."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — intent unclear
- Deterministic engine on the same case: fail — intent unclear

#### AM4 · Ambiguous

- Customer message: "Something nice for a date night?" (selector: en)
- Expected: recommend evening/date; no invented city or budget; may ask one question
- Actual interpretation: intent=recommend; occasion=date; timeOfDay=evening
- Customer-visible reply: "Here are 3 outfits for your date for the evening. Totals add up the listed item prices. Tell me a budget and I will filter by it. Look 1: Everyday Short Kurta with Navy Stretch Trousers, ₹3,398. Look 2: Everyday Short Kurta with Black Formal Trousers, ₹3,498. Look 3: Everyday Short Kurta with Beige Slim Chinos, ₹2,898."
- Looks on screen: L1 v1 ₹3398 (Everyday Short Kurta + Navy Stretch Trousers); L2 v1 ₹3498 (Everyday Short Kurta + Black Formal Trousers); L3 v1 ₹2898 (Everyday Short Kurta + Beige Slim Chinos)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### AM5 · Ambiguous

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Hmm, not sure about these." (selector: en)
- Expected: unclear/clarify; no state change
- Actual interpretation: intent=unclear
- Customer-visible reply: "I did not quite catch that. Tell me the occasion, your budget in rupees, or the style you like."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### CX1 · Compound

- Customer message: "Two looks for a Hyderabad wedding, under ₹5,000 each, no black, and include a stole." (selector: en)
- Expected: recommend; count 2; 5000 each; Hyderabad; exclude black; stole/accessory
- Actual interpretation: intent=recommend; occasion=wedding; city=Hyderabad; budgetMax=5000; budgetScope=perLook; count=2; categories=[stole]; excludedColors=[black]
- Customer-visible reply: "Here are 2 outfits for your wedding in Hyderabad within ₹5,000 each. Totals add up the listed item prices. Look 1: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹2,997. The total includes optional accessory (₹499). Look 2: Ivory Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,197. The total includes optional accessory (₹499)."
- Looks on screen: L1 v1 ₹2997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### CX2 · Compound

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Make the first look cheaper and show me the second one again." (selector: en)
- Expected: cheaper on look 1 (primary command); look 2 unchanged
- Actual interpretation: intent=redisplay; look=1
- Customer-visible reply: "Here is look 1 again: Maroon Nehru Collar Shirt with Cream Churidar Pyjama, ₹3,997."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — intent redisplay ordinal 1; look 1 not cheaper
- Deterministic engine on the same case: fail — intent redisplay ordinal 1; look 1 not cheaper

#### CX3 · Compound

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Remember that I like ivory, and show me look 2 again." (selector: en)
- Expected: preference proposal for ivory (nothing applied); looks unchanged
- Actual interpretation: intent=remember_preference; preference=add color [ivory]
- Customer-visible reply: "Should I note that you like ivory? This would apply to this conversation only. Saving it permanently to your profile is not available yet; that will need your approval in a later step."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Question asked: preference: Apply for this chat / No thanks
- Proposals: add color [ivory] proposed
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **fallback passed (not counted as AI success)**
- Deterministic engine on the same case: pass

#### CX4 · Compound

- Customer message: "Office wear in Bengaluru under ₹4,000, I usually prefer cotton, and no ties please." (selector: en)
- Expected: recommend office; Bengaluru; 4000; cotton material noted; tie excluded
- Actual interpretation: intent=remember_preference; preference=add material [cotton]
- Customer-visible reply: "Should I note that you prefer cotton fabric? This would apply to this conversation only. Saving it permanently to your profile is not available yet; that will need your approval in a later step."
- Question asked: preference: Apply for this chat / No thanks
- Proposals: add material [cotton] proposed
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — budget null; city null
- Deterministic engine on the same case: fail — budget null; city null

#### CX5 · Compound

- Setup (rules only, no model call): "Show two Hyderabad wedding looks under ₹4,000 each."
- Customer message: "Try the shirt from look 1 on me, and tell me why it works with the trousers." (selector: en)
- Expected: try_on look 1 top -> one try_on action for look 1's shirt
- Actual interpretation: intent=explain; look=1; slot=top
- Customer-visible reply: "About the Maroon Nehru Collar Shirt in look 1: It is maroon and listed at ₹1,599 at Charminar Test Wear - Hyderabad. Maroon pairs easily with neutral cream. It matches the Traditional style. The total is ₹3,997 against your ₹4,000 budget. That is my styling view, not a measurement."
- Looks on screen: L1 v1 ₹3997 (Maroon Nehru Collar Shirt + Cream Churidar Pyjama + Tan Leather Mojari); L2 v1 ₹3197 (Ivory Nehru Collar Shirt + Cream Churidar Pyjama + Maroon Cotton Stole)
- Produced by: rules only: not attempted (40-call cap reached); provider attempts: none
- Result: **FAIL (fallback)** — intent explain; 2 try_on actions
- Deterministic engine on the same case: fail — intent explain; 2 try_on actions

