# Styllo 2.0 PRD implementation matrix

Audit of `docs/Styllo-2.0-PRD.md` (Draft 1.0) against the repository working tree. Read-only audit (Lane E of M10.1). Every row below was re-established from code, routes and tests opened during the audit; the earlier status reports were used only as leads.

## ID check (read this first)

The PRD contains exactly the 71 requirement IDs the audit brief listed: B01-B08 (8), MIR-01..MIR-12 (12), STU-01..STU-10 (10), ID-01..ID-07 (7), AI-01..AI-06 (6), WR-01..WR-07 (7), DIS-01..DIS-06 (6), BIZ-01..BIZ-08 (8), CON-01..CON-07 (7). No IDs are missing or extra. Differences worth knowing:

- The PRD also contains 14 release tests (T01-T14, section 15), a proposed API contract (section 13: `POST /api/mirror/jobs`, `GET /api/mirror/jobs/{id}`, `DELETE /api/mirror/jobs/{id}`, `DELETE /api/mirror/session`, `POST /api/mirror/feedback`) and an event list (section 15). They are not requirement IDs and are not scored here, but they are referenced where they bear on a requirement. The code does not implement the proposed `/api/mirror/jobs*`, `/session` or `/feedback` routes; the real Mirror API is `GET /api/mirror/config`, `GET /api/mirror/capabilities`, `POST /api/mirror/generate`, `DELETE /api/mirror/jobs/:key` (`server/src/routes/mirror.js`).
- The PRD uses "Studio" only as the section heading "6. Studio and image generation", in B01 ("links reach the studio", meaning the existing analyzer) and in DIS-04 ("Connect decoded looks to Studio"); it defines no Studio screen. There is no "Styllo Studio" screen, route or navigation entry in the code (see the deep dive).
- Phase labels in the PRD are M1, M2, M3 and Later. The PRD does not use M1a/M1b per requirement (those appear only in the release table). Requirements the PRD puts in "Later" that already exist in code are marked as delivered ahead of phase; the PRD states a later-phase requirement "does not authorize expanding M1".

## Conventions

Status values: VERIFIED (an automated or recorded browser test exercises the acceptance text), IMPLEMENTED_UNVERIFIED (code exists, acceptance not tested), PARTIAL (a named required behaviour or the acceptance is only partly present), MISSING (PRD phase M1-M3, nothing found), DEFERRED_BY_PRD (PRD phase "Later", nothing found), BLOCKED (none assigned; live-provider and device dependencies are listed under Method and limits instead).

AI mode: live = calls a real provider when configured; simulated = fixture/sample output; deterministic = rules/code, no model; unavailable = no AI path. For Mirror generation the default (`MIRROR_PROVIDER` unset) is the `fixture` provider, which returns the shopper's own photo flagged `sample: true`; live paths (Cloudflare Workers AI FLUX.2, self-hosted FASHN VTON) need server environment configuration and were never exercised against a real provider in this audit.

Evidence I ran during this audit (read-only, no servers, no e2e): `node --test` on `server/src/services/mirror/__tests__/*.test.js` = 47 pass / 0 fail; `client/src/mirror/**/*.test.js` = 145 pass / 0 fail; `server/src/services/stylist/__tests__/*.test.js` = 125 pass / 0 fail / 16 skipped; `client/src/stylist/**` = 41 pass; `server/src/services/wardrobe/__tests__` + `client/src/wardrobe/__tests__` = 34 pass / 0 fail / 8 skipped (Mongo-only). All other test citations below are from reading the test files; those tests were not re-run. E2E specs (`e2e/tests/*.spec.js`) were read, not run; `docs/TEST_REPORT.md` records a prior run of 74 passed / 2 skipped, which I did not reproduce, so e2e is cited as "e2e (recorded, not re-run)".

Next-milestone legend (proposed, for sequencing only; renumbered by the lead on 2026-12-20 because M10.2 is the LangGraph comparison milestone, see M10_2_LANGGRAPH_READINESS.md): M10.3 = verification and live-evidence hardening of what already exists (including the PRD section 14 paired benchmark and T01-T14 run); M11 = a real Styllo Studio (entry point, edit history, region edits, size guidance); M12 = Discover to catalog to Mirror integration and commerce gaps; M13 = identity/profile and sharing; Later = PRD-deferred.

Update 2026-12-20 (lead, after the M10.1 live evaluation; statuses above are unchanged): the stylist rows (AI-01 to AI-03) were audited before the live run. GPT-OSS-20B structured interpretation has since been exercised against the real Groq endpoint: strict schema accepted, 13 of 18 model-interpreted cases correct, 22 of 40 attempts rate-limited, multi-turn / ambiguous / compound cases not evaluated live, fixes after the run verified offline only. Details: docs/M10_1_LIVE_EVALUATION.md.

## Summary table

| ID | Phase | Status | AI mode | Next |
|---|---|---|---|---|
| B01 | baseline | VERIFIED | deterministic | M10.3 |
| B02 | baseline | IMPLEMENTED_UNVERIFIED | deterministic (local) | M10.3 |
| B03 | baseline | VERIFIED | live (Groq) | M10.3 |
| B04 | baseline | IMPLEMENTED_UNVERIFIED | live (Groq) | M10.3 |
| B05 | baseline | IMPLEMENTED_UNVERIFIED | live (Groq text and vision) | M10.3 |
| B06 | baseline | IMPLEMENTED_UNVERIFIED | live (Groq) | M10.3 |
| B07 | baseline | IMPLEMENTED_UNVERIFIED | live (Groq) + deterministic | M10.3 |
| B08 | baseline | IMPLEMENTED_UNVERIFIED | deterministic | M10.3 |
| MIR-01 | M1 | VERIFIED | deterministic | none |
| MIR-02 | M1 | PARTIAL | deterministic (local models for Auto only) | M10.3 |
| MIR-03 | M1 | VERIFIED | deterministic | none |
| MIR-04 | M1 | VERIFIED | deterministic | none |
| MIR-05 | M1 | VERIFIED | deterministic | none |
| MIR-06 | M1 | VERIFIED | deterministic | none |
| MIR-07 | M1 | PARTIAL | deterministic | M11 |
| MIR-08 | M1 | IMPLEMENTED_UNVERIFIED | deterministic | M10.3 |
| MIR-09 | M1 | IMPLEMENTED_UNVERIFIED | deterministic | M10.3 |
| MIR-10 | M2 | IMPLEMENTED_UNVERIFIED | deterministic (local models) | M10.3 |
| MIR-11 | M2 | VERIFIED | deterministic (local models) | M10.3 |
| MIR-12 | M2 | MISSING | unavailable | M11 |
| STU-01 | M1 | VERIFIED | simulated by default; live when configured | M10.3 |
| STU-02 | M1 | VERIFIED | simulated / live | M10.3 |
| STU-03 | M1 | PARTIAL | deterministic | M10.3 |
| STU-04 | M2 | PARTIAL | deterministic (local) | M11 |
| STU-05 | M2 | PARTIAL | simulated / live (colour variation only) | M11 |
| STU-06 | M2 | PARTIAL | simulated / live | M11 |
| STU-07 | Later | PARTIAL | simulated / live | Later |
| STU-08 | Later | PARTIAL | simulated / live (Cloudflare only) | Later |
| STU-09 | Later | PARTIAL | simulated / live | Later |
| STU-10 | Later | DEFERRED_BY_PRD | unavailable | Later |
| ID-01 | M2 | PARTIAL | deterministic + live (Groq) | M13 |
| ID-02 | M2 | PARTIAL | deterministic | M13 |
| ID-03 | M2 | PARTIAL | deterministic | M13 |
| ID-04 | M2 | PARTIAL | deterministic + live (Groq) | M13 |
| ID-05 | M2 | IMPLEMENTED_UNVERIFIED | live (Groq) | M10.3 |
| ID-06 | Later | DEFERRED_BY_PRD | unavailable | Later |
| ID-07 | Later | DEFERRED_BY_PRD | unavailable | Later |
| AI-01 | M2 | VERIFIED | deterministic + optional live (Groq) | none |
| AI-02 | M2 | VERIFIED | deterministic + optional live (Groq) | none |
| AI-03 | M2 | VERIFIED | deterministic + optional live (Groq); browser speech | M10.3 |
| AI-04 | M3 | VERIFIED | deterministic | none |
| AI-05 | M3 | PARTIAL | deterministic | M12 |
| AI-06 | Later | DEFERRED_BY_PRD | unavailable | Later |
| WR-01 | M2 | VERIFIED | deterministic (client heuristics) | none |
| WR-02 | M2 | VERIFIED | deterministic | none |
| WR-03 | M2 | PARTIAL | deterministic | M12 |
| WR-04 | Later | VERIFIED | deterministic | none |
| WR-05 | Later | VERIFIED | deterministic | none |
| WR-06 | Later | VERIFIED | deterministic | none |
| WR-07 | Later | VERIFIED | deterministic | none |
| DIS-01 | M2 | IMPLEMENTED_UNVERIFIED | live (Groq vision/text) | M10.3 |
| DIS-02 | M3 | MISSING | unavailable | M12 |
| DIS-03 | M3 | PARTIAL | deterministic | M12 |
| DIS-04 | M3 | MISSING | unavailable | M12 |
| DIS-05 | Later | PARTIAL | live (Groq), labelled as inspiration | Later |
| DIS-06 | Later | DEFERRED_BY_PRD | unavailable | Later |
| BIZ-01 | M3 | PARTIAL | deterministic + optional live (Groq vision) | M12 |
| BIZ-02 | M3 | PARTIAL | deterministic | M12 |
| BIZ-03 | M3 | VERIFIED | deterministic | none |
| BIZ-04 | M3 | VERIFIED | deterministic | none |
| BIZ-05 | M3 | PARTIAL | deterministic | M12 |
| BIZ-06 | Later | VERIFIED | deterministic | none |
| BIZ-07 | Later | DEFERRED_BY_PRD | unavailable | Later |
| BIZ-08 | Later | PARTIAL | deterministic | Later |
| CON-01 | M3 | IMPLEMENTED_UNVERIFIED | deterministic (hands off to Mirror) | M10.3 |
| CON-02 | M3 | VERIFIED | deterministic | none |
| CON-03 | Later | VERIFIED | deterministic | none |
| CON-04 | Later | PARTIAL | deterministic | M12 |
| CON-05 | Later | PARTIAL | deterministic | Later |
| CON-06 | Later | PARTIAL | deterministic (sandbox payments only) | Later |
| CON-07 | Later | VERIFIED | deterministic (sandbox billing) | Later |

## Status counts

| Status | Count |
|---|---|
| VERIFIED | 26 |
| IMPLEMENTED_UNVERIFIED | 12 |
| PARTIAL | 24 |
| MISSING | 3 (MIR-12, DIS-02, DIS-04) |
| DEFERRED_BY_PRD | 6 (STU-10, ID-06, ID-07, AI-06, DIS-06, BIZ-07) |
| BLOCKED | 0 |
| Total | 71 |

By domain (V / IU / P / M / D): B 2/6/0/0/0; MIR 6/3/2/1/0; STU 2/0/7/0/1; ID 0/1/4/0/2; AI 4/0/1/0/1; WR 6/0/1/0/0; DIS 0/1/2/2/1; BIZ 3/0/4/0/1; CON 3/1/3/0/0.

Common reading caveats: VERIFIED for Mirror/Studio rows means the pipeline, consent, dedupe and state rules are tested with the fixture provider and fake-fetch provider tests. No requirement here has live-provider evidence (no real Cloudflare FLUX or FASHN call was available or made).

---

## Domain 1: Baseline (B01-B08)

Common: routes in `client/src/App.jsx` (`/`, `/analyze/*`) and `client/src/main.jsx` (`/admin`); server `server/src/routes/analyze.js` (`POST /api/analyze`, `/analyze-text`, `/analyze-form`, `/decode-outfit`, `/decode-outfit-image`, `/trends`), controller `server/src/controllers/analyzeController.js` (`createAnalyzeController`), AI service `server/src/services/groqService.js`, prompts `server/src/prompts/stylingPrompt.js`. No Groq key means `AI_NOT_CONFIGURED` errors: there is no simulated/fallback output on this path. Tests: `server/src/controllers/__tests__/analyzeController.test.js`, `server/src/middleware/__tests__/validateInput.test.js`, `server/src/services/__tests__/groqService.test.js`, `groqResilience.test.js`; e2e `e2e/tests/legacy.spec.js`.

### B01 Landing page and attribution (phase: baseline)
- Description: landing, mobile navigation, feature comparison, footer; links reach the analyzer; attribution intact.
- Files: `client/src/App.jsx` (`LandingPage`), `client/src/components/landing/{Navbar,HeroSection,Features,HowItWorks,Comparison,Footer}.jsx`.
- Entry: `/`. Navbar links Shop, Stylist, Mirror, Wardrobe, Sign in plus in-page anchors; hero CTA goes to `/analyze`.
- Backend: none.
- Tests: e2e `legacy.spec.js` "landing exposes the platform: Shop, Stylist, Mirror, Wardrobe, Sign in", "mobile menu toggle has an accessible name and a 44px target", "landing to analyzer lists every input mode" (recorded, not re-run).
- Acceptance: "Existing links reach the studio and attribution remains intact". Met: Footer.jsx renders "Built with ... by TalentXchange".
- AI mode: deterministic. Status: VERIFIED.
- Gaps: no Kiosk, Developers, Merchant or Storefront entry from the landing (they are reached only via role-based sign-in/merchant nav or typed URL).
- Next: M10.3 (re-run on final tree).

### B02 Live camera and selfie upload (baseline)
- Description: capture or select a photo, review, retake, guidance; local analysis must not silently switch to cloud upload.
- Files: `components/LiveCapture.jsx`, `components/ImageUpload.jsx`, `components/AnalysisView.jsx`, `hooks/useSkinToneDetection.js`, `engine/{faceDetection,colorAnalysis,skinClassifier,confidenceScore}.js`, `client/src/services/api.js` `getRecommendations` (sends only skinTone, confidence, gender, mode, undertone; no image).
- Entry: `/analyze` then `/analyze/live` and `/analyze/upload` (App.jsx `AnalyzerFlow`); reachable from landing CTA.
- Backend: `POST /api/analyze` (receives tone data only).
- Tests: e2e `legacy.spec.js` "[simulated camera] requires an explicit Start tap...", "[simulated camera denied]...", "[simulated camera unsupported]..."; unit `engine/__tests__/skinClassifier.test.js` (5), `utils/__tests__/skinTones.test.js`. Nothing asserts that no image bytes leave the browser (PRD T05).
- Acceptance: met by code (only derived tone sent) but not tested; explicit camera Start tap is tested.
- AI mode: deterministic (face-api.js in the browser) then live Groq for advice. Status: IMPLEMENTED_UNVERIFIED.
- Gaps: no network-assertion test; face-api model weights are external-asset dependent (not verified here); gender is estimated and prefilled when probability is high (`GENDER_PREFILL_MIN_PROBABILITY`, AnalysisView.jsx), correctable on results.
- Next: M10.3.

### B03 Text prompt and examples (baseline)
- Files: `components/TextPrompt.jsx`; `analyzeTextHandler`; `validateTextInput`.
- Entry: `/analyze/text`. Backend: `POST /api/analyze-text`.
- Tests: validateInput.test.js "text prompt length limits (10..2000)"; analyzeController.test.js "text, form, decode and trends handlers all record aiModel"; e2e "[no AI] text prompt: submitting shows a graceful error and keeps the text", "[stubbed AI] results render Style DNA...".
- Acceptance: valid description returns structured advice; short input gets correction. Server rejection and stubbed render tested; real AI output not exercised.
- AI mode: live (Groq). Status: VERIFIED (stubbed AI only; live output unverified).
- Gaps: none structural. Next: M10.3.

### B04 Structured form (baseline)
- Files: `components/StyleForm.jsx`; `analyzeFormHandler`; `validateFormInput`; `buildFormPrompt`.
- Entry: `/analyze/form`. Backend: `POST /api/analyze-form`.
- Tests: validateInput.test.js "form: required fields and stylePreferences array limits"; e2e "[no AI] style form: required fields gate submit, then an AI outage is explained". No test proves that choices reach the prompt unchanged.
- Acceptance: "reach the result unchanged" not tested. AI mode: live (Groq). Status: IMPLEMENTED_UNVERIFIED.
- Gaps: budget is a 3-tier enum, not an amount; see ID-04. Next: M10.3.

### B05 Outfit decoder, text and image (baseline)
- Files: `components/DecodeOutfit.jsx` (consent checkbox and `UPLOAD_DISCLOSURE`), `utils/imageSanitize.js`, `decodeOutfitHandler`, `decodeOutfitImageHandler`, `buildDecodeImagePrompt` (rule 2: empty breakdown for non-clothing images), `groqService.generateVision`.
- Entry: `/analyze/decode`. Backend: `POST /api/decode-outfit`, `POST /api/decode-outfit-image`.
- Tests: validateInput.test.js "decode image: sniffs JPEG/PNG/WebP...", "...rejects non-images..."; analyzeController.test.js "vision decode records the vision model and uses the sniffed mime type"; utils/__tests__/imageSanitize.test.js; e2e "[no AI] decode outfit (text): AI outage is explained, input kept".
- Acceptance: non-clothing behaviour is prompt-instructed only; image-transmission disclosure exists in code; neither is tested. AI mode: live (Groq vision) or unavailable without key. Status: IMPLEMENTED_UNVERIFIED.
- Gaps: no fixture-based check of the non-clothing empty state. Next: M10.3.

### B06 Trend Radar (baseline)
- Files: `components/TrendRadar.jsx` (line ~126 states output is AI-generated inspiration, not sales/search/runway data), `trendRadarHandler`, `buildTrendPrompt`.
- Entry: `/analyze/trends`. Backend: `POST /api/trends`.
- Tests: e2e "[no AI] trend radar: AI outage is explained and the page stays usable"; no test of the label.
- AI mode: live (Groq). Status: IMPLEMENTED_UNVERIFIED. Gaps: season is derived from the server clock only. Next: M10.3.

### B07 Results and Style DNA (baseline)
- Files: `components/ResultsView.jsx`, `StyleDNACard.jsx` (html-to-image PNG, `navigator.share`), `utils/affiliateLinks.js`, `utils/styleScore.js`.
- Entry: `/analyze/results`.
- Tests: e2e "[stubbed AI] results render Style DNA and the card carries a QR code", "results route with no analysis shows a way forward"; `utils/__tests__/affiliateLinks.test.js` (5), `skinTones.test.js` "style score is never invented".
- Acceptance: export/share not asserted beyond a visible Download button. AI mode: live (Groq) with deterministic link building. Status: IMPLEMENTED_UNVERIFIED.
- Gaps: the story card QR is hard-coded to `https://styllo.onrender.com/` (StyleDNACard.jsx ~line 423), the PRD's "fixed QR target" issue is changed but not made configurable. Next: M10.3.

### B08 Admin reporting (baseline)
- Files: `server/src/routes/admin.js` (`/ai-status`, `/stats`, session list), `server/src/middleware/adminAuth.js` (`requireAdmin`), `client/src/components/AdminPanel.jsx`, `client/src/main.jsx` route `/admin`.
- Entry: typed URL `/admin` only (no link from the UI). Backend: `GET /api/admin/*` behind bearer `ADMIN_TOKEN`, fails closed in production for weak/placeholder tokens.
- Tests: `server/src/middleware/__tests__/adminAuth.test.js` (7: valid token, production weak token 503, 401 cases, unset token rules, loopback shortcut, `safeEqual`, "recent sessions never expose free text or results"); e2e `platform.spec.js` "admin panel is not a dead end: token prompt, rejection message and a way back".
- Acceptance: anonymous denial verified. Authorised reads of overview/demographics/styles/trends have no test (needs MongoDB). AI mode: deterministic. Status: IMPLEMENTED_UNVERIFIED.
- Gaps: no test of `/api/admin/stats` aggregations. Next: M10.3.

---

## Domain 2: Mirror (MIR-01..MIR-12)

Common files: client `client/src/mirror/MirrorFlow.jsx` (session owner), `mirrorReducer.js` (`mirrorReducer`, `createInitialState`), `StartScreen.jsx`, `CaptureStage.jsx`, `FramingGuide.jsx`, `ReferenceReview.jsx`, `PairReview.jsx`, `GeneratePanel.jsx`, `LookViews.jsx`, `useCameraStream.js`, `imageUtils.js`, `generationApi.js`. Entry: `/mirror` (lazy route in `App.jsx`; linked from the landing Navbar "Mirror", the `AppShell` nav, the analyzer chooser `onMirror`, Marketplace product detail "try on", Kiosk `ProductSheet`, Stylist try-on confirm). Backend for generation only: `server/src/routes/mirror.js`. Tests: `client/src/mirror/__tests__/{mirrorReducer,idleClock,imageHeaders,productPreload,productPreloadReducer,studioSession,attribution}.test.js`, `client/src/mirror/{auto,oneShot,fidelity,studio}/__tests__`, e2e `e2e/tests/mirror.spec.js` (4 tests).

### MIR-01 (M1) Camera only after user action; JPEG/PNG/WebP fallback
- Files: `StartScreen.jsx` ("Use camera", "Choose file"), `useCameraStream.js`, `imageUtils.js` `normalizeImageFile`, `FILE_INPUT_ACCEPT`, `imageHeaders.js`.
- Tests: mirrorReducer "starts empty and never asks for the camera on entry", "file choice can start capture directly", "mixed sources: camera person, file garment"; imageHeaders "recognises JPEG, PNG and WebP by signature", "rejects renamed or unknown files"; e2e "[simulated camera] the camera is requested only after 'Use camera' is chosen", "[camera denied] permission denial offers the file fallback, which accepts a SYNTHETIC image".
- Acceptance: deny webcam, finish both captures via files: covered (reducer + e2e). AI: deterministic. Status: VERIFIED. Gaps: StartScreen says nothing about optional cloud generation before permission (disclosure appears at the Generate step). Next: none.

### MIR-02 (M1) Framing guidance and quality hints
- Files: `FramingGuide.jsx` (static overlay), `auto/decision.js` (`HINTS`: no_person, multiple, low_light, off_center, too_close, too_far, head_clipped), `auto/personDetector.js`.
- Tests: `auto/__tests__/autoCore.test.js` "evaluatePerson: framing hints"; no manual-mode tests.
- Acceptance: "one correction and a manual alternative; never claim an unavailable check passed": hints exist only in the opt-in Auto mode (needs local MediaPipe/ONNX model files from `npm run setup:mirror-models`; the files are present in `client/public/mirror-models/` in this working tree but are git-ignored). Manual mode has only the static guide. No blur or motion-blur detection exists anywhere; darkness is detected only inside Auto. AI: deterministic (local models). Status: PARTIAL.
- Gaps: no blur detection; no check in manual capture; models not in git. Next: M10.3.

### MIR-03 (M1) Three-second timer, cancel, pause on hidden tab
- Files: `CaptureStage.jsx` (`COUNTDOWN_SECONDS = 3`, "3s timer"), reducer `COUNTDOWN_START/CANCEL`, `PAUSE` on `visibilitychange` in `MirrorFlow.jsx`.
- Tests: mirrorReducer "countdown: start, no double start, cancel, and capture clears it", "hiding the tab pauses the camera, cancels the timer and needs Resume". Acceptance covered. Status: VERIFIED. Next: none.

### MIR-04 (M1) Separate garment capture
- Files: `CaptureStage.jsx` (garment step, `FramingGuide`), reducer `STEP_GARMENT`, `RETAKE`, `REPLACE`.
- Tests: mirrorReducer "retake releases only the draft", "repeated shirt replacement keeps the person and the latest confirmed shirt", "a rejected file keeps unrelated references intact". Capture sends nothing (no fetch in the capture path). Status: VERIFIED. Gaps: finger-coverage detection not present (guide text only). Next: none.

### MIR-05 (M1) Immutable reference versions bound to the job
- Files: reducer `GENERATE_BEGIN/DONE` with `personRef`/`garmentRef` versions, `generationApi.js` `buildRequestKey` (`person.id@version|garment.id@version|v1#attempt`), `PairReview.jsx` shows both inputs.
- Tests: mirrorReducer "generation: begin binds the exact reference versions", "generation: a late result after replacing the shirt is never shown as the new shirt"; `LookViews.jsx` "Made from" thumbnails. Status: VERIFIED. Next: none.

### MIR-06 (M1) Person reused within session; new group on replacement
- Tests: mirrorReducer "generation: try another shirt keeps the person and earlier looks; a new person clears them", "replacing the person starts a fresh comparison group". Status: VERIFIED. Next: none.

### MIR-07 (M1) Compare original and result; 2-4 looks
- Files: `LookViews.jsx` `CompareLooks` (grid of 2-4 looks, each with its source garment in the corner, "Remove"), `LookResult`, `fidelity/BeforeAfter.jsx` (`BeforeAfterSlider`, `SideBySide`).
- Tests: mirrorReducer "generation: at most four looks; discarding frees a slot"; e2e none for compare.
- Acceptance: "slider plus accessible side-by-side; select neither; fifth look requires removing one": the slider exists only between the original generated image and the optional face-restored copy, not between the original person photo and the result. Side-by-side of looks exists. No explicit "select" action (Save/View/Remove). 5th look is blocked with the message "Remove one in Compare" (GeneratePanel). AI: deterministic. Status: PARTIAL.
- Gaps: no person-photo vs result slider; keyboard walkthrough untested (T10). Next: M11.

### MIR-08 (M1) Export only the chosen generated image with AI-preview indicator
- Files: `LookViews.jsx` `useDownload`, `imageUtils.js` `exportLabelledPreview` (canvas re-encode, so EXIF/GPS dropped, plus a drawn "AI preview · Styllo" / "Sample · not AI" label).
- Tests: none (canvas path untested). Status: IMPLEMENTED_UNVERIFIED. Gaps: no test that output has no metadata; face-restored variant has its own label. Next: M10.3.

### MIR-09 (M1) End explicitly or after 2 minutes idle with 15 s warning
- Files: `idleClock.js` (`IDLE_TIMEOUT_MS=120000`, 15 s warning), `useIdleTimeout.js` (wall-clock deadline, `hold` during render), `IdleWarning.jsx`, `MirrorFlow.jsx` (`pagehide`, `pageshow` persisted clears, `flushJobs`/`discardJobs`).
- Tests: idleClock.test.js (2), mirrorReducer "End and Expire always reset to an empty state with a new session"; `client/src/kiosk/__tests__/kioskWipe.test.js` "photo disposal: ending a Mirror session leaves no photo, draft, look or product photo in state". Browser Back exposure is not tested in a browser. Status: IMPLEMENTED_UNVERIFIED (logic tested, Back/extend acceptance not exercised end to end).
- Gaps: server-side cleanup is only a best-effort `DELETE /api/mirror/jobs/:key` (jobs also expire after 15 minutes in memory, `jobStore.js` `TTL_MS`). Next: M10.3.

### MIR-10 (M2) Single-frame mode (garment held beside body)
- Files: `oneShot/{OneShotPanel,OneShotOverlay,OneShotReview,analyzeStill,deriveCrops,selectPair}.js(x)`, reducer `ONE_SHOT_*`.
- Tests: `oneShot/__tests__/oneShotCore.test.js` (about 11 tests: separates the held shirt from a worn top, rejects worn-only/covering/low confidence with reasons, recapture hints, crop validation). Entry: Start screen One Shot toggle (hidden when `VITE_MIRROR_ONE_SHOT=false`; needs local models).
- Acceptance: recapture guidance is tested; "matched comparisons with dual capture" (PRD section 14 step 5) was never run. AI: deterministic (local pose/apparel models, not generative). Status: IMPLEMENTED_UNVERIFIED. Next: M10.3.

### MIR-11 (M2) Hands-free capture after stable framing, countdown, opt-in
- Files: `auto/{AutoControls,AutoOverlay,useAutoCapture,decision,autoEngine,garmentDetector,personDetector,yolo}.js(x)`; off by default (`autoMode:false`).
- Tests: autoCore.test.js "a stable single portrait counts down and fires exactly once", "a moving shirt resets stability; a lost person pauses progress", "removing the shirt cancels the countdown", "worn shirt... never fire"; reducer "auto: Manual is the default in every new session"; consent is required before any spend (server `consent_required` test in mirror.test.js "route: live mode needs consent..."), and auto only captures. Status: VERIFIED (logic; no physical camera run). Gaps: real-camera behaviour unobserved. Next: M10.3.

### MIR-12 (M2) Voice or gesture commands in Mirror
- Not found. `SpeechRecognition` exists only in the Stylist (`client/src/stylist/voice.js`); no voice or gesture handling in `client/src/mirror/`. AI: unavailable. Status: MISSING. Next: M11.

---

## Domain 3: Styllo Studio (STU-01..STU-10)

Common files: server `server/src/services/mirror/{categories,prompts,providers,fashnProvider,jobStore,imageInput,mirrorConfig,meter}.js`, `server/src/routes/mirror.js`; client `client/src/mirror/studio/{categories,studioStore,useStudio}.js`, `studio/StudioControls.jsx`, `GeneratePanel.jsx`, `PairReview.jsx`, `generationApi.js` (`withStudio`), `fidelity/*`, `LookViews.jsx`. Entry and UX are in the deep dive. Tests: server `server/src/services/mirror/__tests__/{mirror,studio,caps,metering}.test.js` (47 pass); client `client/src/mirror/studio/__tests__/studio.test.js` (5), `client/src/mirror/__tests__/studioSession.test.js` (2), `client/src/mirror/fidelity/__tests__/*` (5 files), e2e `mirror.spec.js` "[fixture] generate shows a SAMPLE badge only after the shopper presses generate (and consents when asked)".

### STU-01 (M1) Camera/file/mixed references; one still per confirmed request
- Files: `MirrorFlow.jsx` `generate` (prepares both images via `prepareProviderImage`, calls `requestPreview`), `POST /api/mirror/generate` in `routes/mirror.js`, `resolveGeneration`, `provider.generate`.
- Tests: mirrorReducer "mixed sources: camera person, file garment", "camera path: person → review → confirm → garment → review → pair"; mirror.test.js "route: fixture generation end to end, dedupe and validation", "cloudflare provider: request shape and base64 result", "shirt without new fields: same prompt, same form fields as the original M1b call"; e2e "[fixture] generate shows a SAMPLE badge...".
- Acceptance: both capture mixes finish; no styling analysis required (none called). Verified with the fixture provider and a fake-fetch Cloudflare adapter only; no live FLUX output was ever produced in tests. AI: simulated by default; live (Cloudflare `@cf/black-forest-labs/flux-2-klein-4b` or self-hosted FASHN) when `MIRROR_PROVIDER` + `MIRROR_LIVE_ENABLED` + credentials are set. Status: VERIFIED. Gaps: live quality unmeasured (PRD section 14 M1 gate: 8 of 10 accepted never run). Next: M10.3.

### STU-02 (M1) One active render per demo session; dedupe
- Files: `jobStore.js` (`runOnce`: same key returns same job, one processing job at a time, 15-minute TTL, 50 job cap), `routes/mirror.js` `gate()` per-key serialisation, `startMetered`; client `mirrorReducer` `GENERATE_BEGIN` ignores while `sending`, `MirrorFlow.generate` guard.
- Tests: mirror.test.js "job store: same key reuses the job, a different key is busy, live calls counted once"; metering.test.js "attributed live success charges once; duplicates, retries and parallel same-key requests never charge twice", "parallel different keys: one render at a time"; caps.test.js (session/merchant/anon caps).
- Acceptance: double-click and refresh do not cause a second submission (refresh drops the photos, so no key to resubmit). Status: VERIFIED. Gaps: "one active render" is process-global, not per session, so a second shopper gets 409 `busy` while anyone renders; job state is in-memory only (lost on restart, which the route handles as `request_key_used` 409 for charged keys). Next: M10.3.

### STU-03 (M1) Show reference with result; collect rejection reason; discard
- Files: `LookViews.jsx` (`LookResult` "Made from" thumbnails; "Discard look"), `fidelity/RegionInspector.jsx` (verdicts Matches/Differs, plus Unsure via state `LOOK_VERDICTS`), reducer `LOOK_INSPECT`, `DISCARD_LOOK`.
- Tests: lookAdjust.test.js "LOOK_INSPECT records the shopper's verdict...", "a discarded look takes its adjustment with it"; mirrorReducer "discarding the shown look leaves the result screen".
- Acceptance: reference shown with result and immediate discard: yes. Reason tags (altered face, colour, print, logo, anatomy, unrelated change) are not collected; the verdict is matches/differs/unsure and stays in the tab; nothing is sent (no `POST /api/mirror/feedback`). AI: deterministic. Status: PARTIAL. Next: M10.3.

### STU-04 (M2) Garment fidelity check
- Files: `fidelity/{fidelityCheck,useFidelity,color,dominantColor,pattern,report,torso,similarity,facePlan,faceBlend,faceLandmarker}.js`, `FidelityPanel.jsx`, `RegionInspector.jsx`, `BeforeAfter.jsx`. Runs on-device after the shopper presses "Check shirt colour and pattern" (shared MediaPipe pose model).
- Tests: fidelity `color.test.js` (CIEDE2000 reference pairs, bands), `pattern.test.js` (stripe direction/period, "pattern result never reports an accuracy figure"), `similarity.test.js`, `mask.test.js`, `lookAdjust.test.js`; `report.js` whitelists numbers only.
- Acceptance: colour (CIEDE2000) and a heuristic stripe/plain pattern comparison exist; collar, sleeves, embroidery, pockets, logo are not checked automatically: the panel states "can't judge logos, embroidery or fabric type" and offers a manual side-by-side crop (RegionInspector), which satisfies "marked unchecked" for those details. No aggregate score hides failures (no aggregate score). Face-detail restore is an unrelated, optional, experimental local blend. Check is disabled for sample looks. AI: deterministic. Status: PARTIAL. Gaps: 5 of 7 named details unchecked automatically; no evaluation against reviewer labels (PRD section 14 step 6). Next: M11.

### STU-05 (M2) Edit one region or colour; keep version history; revert
- Files: only `color_variation` category (`categories.js` server and client, `prompts.js` case `color_variation`: regenerates the whole image with "change only the color" instruction), `StudioControls.jsx` target colour input and "Concept, not a real product" notice.
- Tests: studio.test.js "options: colour and description validated, occasion is an enum, text_to_wear sends no garment", client studio.test.js "colour variation and text to wear need their text".
- Acceptance: not met. There is no region/mask selection; a recolour is a fresh generation from the garment photo, not an edit of a prior result; there is no version history and no revert of a generated result (the only "Revert to original" in `FidelityPanel.jsx`/`LOOK_REVERT` undoes the local face-detail copy; looks are a flat list of up to 4). Conceptual labelling: the server returns `conceptual` only for text_to_wear (not for colour variation), and `MirrorFlow.jsx` stores `look.conceptual`, but no result or compare screen reads it (grep: `conceptual` is never rendered in `LookViews.jsx`); the "concept" notice appears only before generating. AI: simulated (fixture returns person photo) / live. Status: PARTIAL. Next: M11.

### STU-06 (M2) Text-to-wear and occasion presets
- Files: `categories.js` `text_to_wear` (no garment sent; options.description 3-300 chars), `prompts.js` `buildPrompt` (explicit "concept visualization of an invented garment"), `OCCASIONS = [office, wedding, casual, traditional, party]`, `StudioControls.jsx` (description textarea, occasion select shown for non-shirt categories only).
- Tests: studio.test.js "options: ... text_to_wear sends no garment", "support levels"; client studio.test.js; none cover occasion output.
- Acceptance: concept is flagged pre-generation only (see STU-05); no concept label on the result, compare tile or download. PRD presets (office, interview, graduation, date, party, wedding, vacation): only office, wedding, party match; interview, graduation, date, vacation absent and casual/traditional added. Occasion is a one-sentence suffix on a try-on prompt, not an outfit generator. Refine = edit text and generate again; revert = discard the look. A confirmed garment photo is still required to reach the Generate screen even for text-to-wear (`PairReview.jsx` returns null without `person` and `garment`). AI: simulated / live. Status: PARTIAL. Next: M11.

### STU-07 (Later) Compose top, trousers, outerwear, footwear, accessories
- Files: server `CATEGORIES.full_outfit` (top + bottom), `kurta`/`sherwani` (+ optional bottom), `lehenga` (+ dupatta, blouse), `salwar`; `MAX_IMAGES = 4` (person + up to 3); FASHN `full_outfit` makes two sequential paid calls.
- Tests: studio.test.js "saree: border and pallu required, 4-image cap, blouse needs a drop choice", "route + fashn: a full outfit makes two paid calls...", "fashn adapter: full outfit is tops then bottoms on the first result".
- Acceptance: missing required references are reported (`missing_reference`); conflicting-reference detection absent; single-item fallback exists (choose a single category). No footwear/accessory/outerwear layering across multiple references, no combination of top + trousers + jacket. Delivered ahead of phase, partial. AI: simulated / live. Status: PARTIAL. Next: Later.

### STU-08 (Later) Saree Studio
- Files: `CATEGORIES.saree` (roles body fabric, border, pallu required, blouse optional), `prompts.js` saree case, `StudioControls.jsx` `ExtraSlot` upload slots.
- Tests: studio.test.js saree test; fashn `unsupported_category` test ("route + fashn: consent required, saree unsupported with no provider call"); client studio.test.js "saree: border and pallu required; five photos need a choice of which to leave out".
- Acceptance: body/border/pallu/blouse references: yes (Cloudflare FLUX only; FASHN rejects). Not present: drape style, jewellery or bridal styling options; separate review of pallu direction, border continuity, zari, blouse; "explicit approximation" notice when blouse is absent (the prompt silently asks for a matching plain blouse); recapture prompts for missing detail beyond required slots. The 4-image cap forces dropping the blouse when all four references are supplied. Marked "Experimental" in the UI. AI: simulated / live. Status: PARTIAL. Next: Later.

### STU-09 (Later) Expand to kurtas, dresses, lehengas, sherwanis, half sarees, dhotis, layered garments
- Files: `CATEGORIES` has kurta, sherwani, lehenga, salwar, jacket, trousers (all "experimental" except shirt/tshirt "supported").
- Tests: studio.test.js "support levels: shirt and tshirt supported, the rest experimental", "categories: unknown, extras on single-garment types...". No per-category evaluation exists.
- Acceptance: "each category passes its own evaluation before appearing as supported": consistent, since none beyond shirt/T-shirt is labelled supported (and even that label rests on no recorded live evaluation). Dresses, half sarees, dhotis and layered garments are absent. Status: PARTIAL. Next: Later.

### STU-10 (Later) Size suggestions
- Not found: no size chart, measurement, fit-preference or recommendation code anywhere (`Variant.size` is a free-text label; the kiosk "trial request" records a requested size but recommends nothing). The UI notes "Previews show appearance only, not size, fit or fabric" (GeneratePanel.jsx). AI: unavailable. Status: DEFERRED_BY_PRD. Next: Later.

---

## Domain 4: Identity and Style DNA (ID-01..ID-07)

Common: `/analyze/*` flow (see B-domain), `components/StyleForm.jsx`, `AnalysisView.jsx`, `ResultsView.jsx`, `StyleDNACard.jsx`, `utils/skinTones.js`, `engine/*`. No persisted user profile exists in the analyzer flow: results live in React state; sessions are saved server-side anonymously for admin stats.

### ID-01 (M2) Camera/upload/questionnaire/text; measured vs inferred vs entered; correction overrides
- Files: four inputs exist (`LiveCapture`, `ImageUpload`, `TextPrompt`, `StyleForm`); `AnalysisView.jsx` pre-fills gender only when `genderProbability >= GENDER_PREFILL_MIN_PROBABILITY` and sets `genderEstimated`; `ResultsView.jsx` lets the user change it and regenerate.
- Tests: skinTones.test.js "undertone and gender normalization", affiliateLinks.test.js "links use item text only (no skin tone or gender)". No test that a correction overrides an estimate across results.
- Acceptance: the UI does not present measured/inferred/entered fields as separate categories; correction-and-regenerate exists for gender. Shopping links are independent of profile fields (tested). AI: deterministic + live. Status: PARTIAL. Next: M13.

### ID-02 (M2) Quality assessment over frames
- Files: `engine/confidenceScore.js` (variance, coverage, sample size), `utils/skinTones.js` `detectionQualityBand` and `DETECTION_QUALITY_NOTE` ("not an accuracy percentage"), `hooks/useSkinToneDetection.js`.
- Tests: skinTones.test.js "detection quality bands". Acceptance: sample quality is distinguished from accuracy and no uncalibrated percentage is claimed (meets that clause). No explicit exposure, blur or face-count checks; no multi-frame consistency; no colour-cast detection or "request neutral light / manual selection" flow. Status: PARTIAL. Next: M13.

### ID-03 (M2) Independent swatches, undertone, palette; legacy 4/6 normalisation; unsure/skip
- Files: `utils/skinTones.js` (`SKIN_TONES` six tones, `normalizeSkinTone` accepts legacy four-tone values, `UNDERTONES`), `StyleForm.jsx`.
- Tests: skinTones.test.js "six tone categories, each with a distinct swatch", "normalizeSkinTone accepts legacy 4-tone values, case and suffixes", `skinClassifier.test.js` "every output is a known shared tone id". Acceptance: legacy normalisation tested. There is no stored "profile" to edit later and StyleForm requires skin tone and undertone (no "unsure/skip" except undertone "Neutral"). Status: PARTIAL. Next: M13.

### ID-04 (M2) Optional occasion, INR budget, style, sizes, brands, comfort, profession, climate, colours
- Files: `StyleForm.jsx` (gender, age range, skin tone, undertone, occasion, budget tier "Under ₹2k / ₹2k-₹8k / ₹8k+", style preferences), `validateFormInput`. The Stylist separately keeps INR budget, occasion, style, disliked colours in conversation context (`server/src/services/stylist/engine.js` `sanitizeContext`).
- Tests: validateInput.test.js form test; stylist.test.js "constraints survive follow-ups..." (stylist only). Sizes, brands, comfort, profession, climate and preferred colours are not collected in the analyzer; form requires gender (user-entered; "no gender prediction required" is met only in that the form never requires a prediction). Status: PARTIAL. Next: M13.

### ID-05 (M2) Style DNA and 1080x1920 story card
- Files: prompt `styleDNA` keys (archetype, bestFabrics, styleScore, celebrityMatch, signaturePattern, colorSeason, metalMatch...), `StyleDNACard.jsx` (internal 1080x1920 canvas, `toPng`, `navigator.share`), `utils/styleScore.js`.
- Tests: e2e "[stubbed AI] results render Style DNA and the card carries a QR code"; skinTones.test.js "style score is never invented". Export pixel size, share and regenerate-after-correction are not tested. The card includes AI opinion fields (celebrity match, style score) and a fixed QR target (see B07). AI: live (Groq). Status: IMPLEMENTED_UNVERIFIED. Next: M10.3.

### ID-06 (Later) Face-shape, hair, proportion, outfit guidance
- Not found (no face-shape or proportion code; "body proportions" appears only as a "preserve" phrase in Mirror prompts). Status: DEFERRED_BY_PRD. Next: Later.

### ID-07 (Later) Private saved profiles and explicit sharing
- Not found. The only share grants are the kiosk shortlist handoff (BIZ-04) and per-order tokens, not profile sharing. Status: DEFERRED_BY_PRD. Next: Later.

---

## Domain 5: Conversational stylist (AI-01..AI-06)

Common: client `client/src/stylist/{StylistApp.jsx,OutfitCard.jsx,stylistApi.js,stylistState.js,strings.js,voice.js}`, route `/stylist` (landing Navbar "Stylist", `AppShell`); server `server/src/routes/stylist.js` (`GET /config`, `POST /chat`, `GET/DELETE /conversations/:id`), `server/src/services/stylist/{engine,parser,composer,catalog,llm,conversationStore,wardrobe,replies,lexicon}.js`. Tests: `server/src/services/stylist/__tests__/*` (125 pass, 16 skipped), `client/src/stylist/__tests__/*` (41 pass), e2e `stylist.spec.js` (S1-S10b, all `[no AI]` or simulated speech). Mode: rules/deterministic by default; optional live Groq via `llm.js` for understanding unparseable messages and rephrasing (validated, never decides prices/stock; circuit breaker; replies state truthfully which produced the text).

### AI-01 (M2) Editable session context
- Tests: stylist.test.js "constraints survive follow-ups: cheaper only lowers price; daytime event keeps budget", '"make the second outfit cheaper" changes only that look'; scenarios.test.js "scenario 8... reset clears everything"; client stylistConversation "clear returns to the initial state". Status: VERIFIED. Next: none.

### AI-02 (M2) Explain coordination, alternatives, subjective vs observed
- Tests: stylist.test.js "select, try_on, compare, stores, explain and reset"; realSeed.test.js "F5 'why this saree?' offers another saree"; scenarios.test.js "scenarios 1-4 (+7)... why this shirt", "explanations never say 'white and white ...'". Status: VERIFIED (deterministic explanations from catalog fields; no photo observation). Next: none.

### AI-03 (M2) English/Telugu/Hindi text, optional speech input and readback
- Files: `voice.js` (`useSpeechInput`, `useSpeechOutput`, Web Speech API), `StylistApp.jsx`, `repliesExtra.js`, `parser.js`.
- Tests: parser.test.js "Telugu: matching trousers for this shirt, with ZWNJ in the text" (the PRD sentence), "romanised Hindi and Telugu"; stylist.test.js "replies in Hindi and Telugu use the right script"; scriptLanguage.test.js; e2e S4 and S8 "[simulated speech] a spoken request lands in the editable box and is NOT sent until the shopper presses Send". Readback (`speechSynthesis`) is untested; real browser speech engines were not exercised. Status: VERIFIED. Gaps: speech quality and readback on real devices unverified. Next: M10.3.

### AI-04 (M3) Real stock, budget enforced outside the LLM
- Files: `catalog.js` (`loadPool`, falls back to labelled demo data if the catalog throws), `server/src/services/commerce/catalogQuery.js` `searchProducts`, `composer.js`.
- Tests: stylist.test.js "budget is enforced in code: only expensive stock -> no matches, no invented products", "availability comes only from catalog data...", "catalog rows from a live-style catalog..."; realSeed.test.js F2; e2e S6, S7, S10b. Status: VERIFIED. Next: none.

### AI-05 (M3) Explicit preview, save or add-to-cart actions
- Files: `engine.js` actions `try_on` (requires confirmation, navigates to `/mirror`; nothing generated), `reserve` (requires confirmation); `stylistState.js` `buildMirrorNavigation`.
- Tests: client stylistState.test.js "try-on needs an explicit confirm...", "double confirm navigates once"; stylist.test.js "reserve actions need real catalog ids and stock; never auto-executed"; realSeed.test.js "F7 payment requests are refused with a scope statement and no purchase action". Preview and reserve exist; "save" and "add a selected variant to cart" do not (storefront cart is a separate module not wired to the stylist). A conversation cannot pay or consume generation credits (tested). Status: PARTIAL. Next: M12.

### AI-06 (Later) Group/family outfit planning with separate consenting profiles
- Not found. Status: DEFERRED_BY_PRD. Next: Later.

---

## Domain 6: Wardrobe (WR-01..WR-07)

Common: client `client/src/wardrobe/*` (`WardrobeApp.jsx` routes: closet, add, items/:id, collections, outfits, planner, insights, travel, privacy), route `/wardrobe/*` (landing Navbar "Wardrobe", `AppShell`; sign-in required); server `server/src/routes/wardrobe.js`, `server/src/services/wardrobe/{wardrobeService,analysis,harmony,colorMath,validate,jpeg}.js`. Tests: `server/src/services/wardrobe/__tests__/{wardrobe,analysis}.test.js` (34 pass, 8 Mongo-only skipped), `client/src/wardrobe/__tests__/helpers.test.js`, e2e `consumer.spec.js` "wardrobe: add an item with a SYNTHETIC image, then see it in the closet". All deterministic (client heuristics for colour/pattern/category suggestion, server rules for harmony); no AI call.

### WR-01 (M2) Add garments with suggested fields; confirm before saving
- Files: `ItemForm.jsx`, `wardrobeMath.js` (`emptyForm`, payload), `classify.js`, `patternHeuristic.js`, `colorTools.js`, `server/.../validate.js` (fabric defaults to "unknown", pattern source tracked), `jpeg.js` strips metadata.
- Tests: helpers.test.js "pattern heuristic...", "category suggestion: only a confident, large shirt/top box; everything else is asked", "dominant colour...", "item form: validation, payload shape and round trip"; wardrobe.test.js "items CRUD: validation, metadata stripping..."; analysis.test.js "jpeg: metadata segments are stripped"; e2e add item. Status: VERIFIED. Gaps: material is never suggested (user types it; blank stays "unknown"), so only the unknown-stays-unknown half of the material clause is relevant. Next: none.

### WR-02 (M2) Outfits from owned pieces, optional purchases distinguished
- Files: `Outfits.jsx`, `wardrobeService.createOutfit`, stylist `wardrobe.js` `composeFromWardrobe`.
- Tests: stylist.test.js "wardrobe: owned-only outfits contain zero purchasable items"; scenarios.test.js "scenario 6: wardrobe-only is owned items only..."; wardrobe.test.js outfits/planner. Status: VERIFIED. Next: none.

### WR-03 (M2) Compare a candidate purchase; count new combinations that open
- Files: `Insights.jsx` (before-you-buy form calls `wardrobeApi.compatibility({category, colors...})`), `Matches.jsx`, `analysis.js` `compatibility`, `combinations`.
- Tests: analysis.test.js "combinations: counts are exact and every combo lists real ids", "combinations: two patterns together do not count unless both are neutral", "compatibility: matches reference only wardrobe ids; clashes are not offered".
- Acceptance: the candidate check lists owned items that pair with it (with reasons), and the wardrobe-wide combination counts open to exact combos; there is no "N new combinations from this purchase" delta that opens the exact new outfits, and no explicit de-duplication test for the delta. Status: PARTIAL. Next: M12.

### WR-04 (Later) Planning, wear history, favourites, cost per wear
- Files: `Planner.jsx`, `ItemPage.jsx`, `analysis.js` `costPerWear`. Tests: analysis.test.js "cost per wear: no ratio at zero wears, exact otherwise"; wardrobe.test.js "wear log, cost per wear, outfits, history and the planner". Delivered ahead of phase. Status: VERIFIED. Next: none.

### WR-05 (Later) Packing, capsule, weather suggestions
- Files: `Travel.jsx` (weather from user-entered conditions only; "No weather service is contacted"), `analysis.js` packing/capsule. Tests: analysis.test.js "packing: item limit, days and laundry are respected", "capsule: respects the item limit...", "weather tips come only from user-entered conditions"; wardrobe.test.js "packing, capsule and weather over HTTP". Status: VERIFIED. Gaps: no automatic weather source (manual entry satisfies the PRD alternative). Next: none.

### WR-06 (Later) Near-duplicates and gaps
- Files: `Insights.jsx`, `analysis.js` `findDuplicates` (category + pattern + CIEDE2000 under 5, reasons listed), `missingEssentials`; dismissal endpoint `POST /api/wardrobe/insights/duplicates/dismiss`. Tests: analysis.test.js "duplicates: same category + pattern + dE<5; dismissed pairs are hidden", "essentials: only absent items are reported". Status: VERIFIED. Gaps: no dedicated "restyle before purchasing" flow beyond combinations/capsule. Next: none.

### WR-07 (Later) Export, correct, delete
- Files: `Privacy.jsx`, `GET /api/wardrobe/export`, `DELETE /api/wardrobe/data`, collection clean-up on delete. Tests: wardrobe.test.js "export contains everything; deletion needs confirmation and removes it all", "collections: membership, ownership, and cleanup when an item is deleted"; `wardrobeService.js` reports `missingItemIds` for saved outfits/planner entries. Status: VERIFIED. Next: none.

---

## Domain 7: Discover and outfit decoding (DIS-01..DIS-06)

### DIS-01 (M2) Decode screenshots, photos, text
- Files: `components/DecodeOutfit.jsx`, `buildDecodeImagePrompt` (rule 2 empty state for non-clothing; no item invention), see B05. Entry `/analyze/decode` (analyzer chooser). Backend `POST /api/decode-outfit[-image]`.
- Tests: as B05; none for "cropped footwear marked unknown" or the non-clothing empty state. AI: live (Groq vision). Status: IMPLEMENTED_UNVERIFIED. Next: M10.3.

### DIS-02 (M3) Recreate a look within a budget with owned pieces and catalog items
- Not found. The decoder returns price ranges and a `searchQuery` for external search links (`utils/affiliateLinks.js`); it does not query the commerce catalog, wardrobe or check a rupee cap. Status: MISSING. Next: M12.

### DIS-03 (M3) Search by photograph, category, colour, stock, budget; ranked similar items with explanation
- Files: `client/src/marketplace/SearchPage.jsx` (category, colour, size, min/max price, sort, geo), `server/src/routes/marketplace.js` `GET /products`, `server/src/services/commerce/{marketplaceService,catalogQuery}.js`.
- Tests: commerce flows.test.js "marketplace: filters, escaped text search, pagination, geo sorting, availability", "catalogQuery: stylist contract shape..."; client `marketplace/__tests__/{shopModel,geo}.test.js`; e2e consumer "browse /shop, open a product and select a variant". No photograph search, no similarity ranking or match explanations, no labelled-alternative fallback for an unavailable exact match. Entry `/shop` (Navbar "Shop"). Status: PARTIAL. Next: M12.

### DIS-04 (M3) Connect decoded looks to Studio with preview confirmation
- Not found. `DecodeOutfit.jsx` has no link to `/mirror`. (Other surfaces do hand off: Marketplace `ProductDetail.jsx` and Kiosk `ProductSheet.jsx` navigate to `/mirror` with `productId`/`variantId` router state; Stylist confirms then navigates; Mirror preloads the product photo through `useProductPreload`, never generating automatically, tests in `productPreload*.test.js`. None of that is decoded-look to Studio.) Status: MISSING. Next: M12.

### DIS-05 (Later) Region-specific trend evidence with source, date, season
- `TrendRadar.jsx` explicitly labels output as AI-generated inspiration without sourced popularity; a season label is computed from the clock. There is no region or trend feed. This satisfies the "label as styling inspiration" half. AI: live (Groq). Status: PARTIAL. Next: Later.

### DIS-06 (Later) Collections, private voting, revocation
- Not found (wardrobe `Collections.jsx` is private, with no invite or vote). Status: DEFERRED_BY_PRD. Next: Later.

---

## Domain 8: Business and physical retail (BIZ-01..BIZ-08)

Common: merchant UI `client/src/merchant/*` (`/merchant/*`; reached via sign-in as `merchant_owner`/`merchant_staff` to `homeForRole`, and from the merchant nav); server `server/src/routes/merchant.js`, `server/src/services/commerce/*`; kiosk UI `client/src/kiosk/*` (`/kiosk/*`, started by staff from the merchant console), server `server/src/routes/kiosk.js`, `server/src/services/kiosk/*`. Tests: `server/src/services/commerce/__tests__/*`, `server/src/services/kiosk/__tests__/*`, `client/src/merchant/__tests__/*`, `client/src/kiosk/__tests__/*`, e2e `merchant.spec.js`, `kiosk.spec.js`.

### BIZ-01 (M3) Draft from garment capture
- Files: `merchant/Digitize.jsx`, `merchant/colorExtract.js`, `merchant/photo.js`, `POST /api/merchant/drafts`, `draftService.js` (optional Groq vision description; per-merchant daily cap on the paid step).
- Tests: flows.test.js "digitization drafts: validated image, flagged suggestions, never published, AI failure tolerated", "digitization drafts: the paid vision step is capped per merchant per day; drafts are still created"; client colorExtract.test.js, productForm.test.js. Acceptance (private until approved; shopper image not auto-promoted: Mirror never writes to the catalog): met and tested.
- Gap: no suggested cutout/background removal; "suggested" fields are colour, category, tags, title, description. AI: deterministic + optional live (Groq vision). Status: PARTIAL. Next: M12.

### BIZ-02 (M3) SKU, variant, size chart, price, stock, QR/barcode
- Files: `models/commerce/{Product,Variant,Inventory}.js` (unique `merchantId+sku`), `merchant/Labels.jsx`/`LabelParts.jsx` (QR + Code 128), `merchant/code128.js`, kiosk `lookup` (`kioskService` SKU/URL resolution, merchant-scoped).
- Tests: core.test.js "products: CRUD, variants, duplicate SKU rejection, publish rules"; scope.test.js "kiosk token: lookup by SKU / URL is scoped to the kiosk store and merchant"; client code128.test.js (5). Scan resolves to the right merchant/variant: tested server-side. Gap: no size-chart model (size is a free-text string per variant). Status: PARTIAL. Next: M12.

### BIZ-03 (M3) Shared-screen kiosk session
- Files: `kiosk/{KioskApp,Attract,BrowseScreen,ScanScreen,ShortlistScreen,CompareScreen,kioskSession,kioskWipe,staffExit}.js(x)`, server `kioskService`, PIN `exitPin.js`.
- Tests: client kioskSession.test.js (idle wipe clears shortlist, compare, scans, requests, share code), kioskWipe.test.js; server scope.test.js, exitPin.test.js; e2e kiosk.spec.js "[fake clock] shortlist is wiped after the idle timeout...", "a guest cannot reach kiosk staff set-up". Status: VERIFIED. Gaps: physical scanner/camera hardware untested. Next: none.

### BIZ-04 (M3) Short-lived single-use QR handoff
- Files: `kiosk/HandoffSheet.jsx`, `HandoffPage.jsx`, `POST /api/kiosk/handoffs`, `POST /api/kiosk/handoffs/redeem`.
- Tests: handoff.test.js "created for product and variant ids only, then redeemable exactly once", "concurrent redemptions yield exactly one success", "expires after 10 minutes", "a new code revokes the previous one..."; e2e "staff starts a kiosk; the shopper shortlists, hands off to a phone once, and a replay fails". Image sharing is not offered at all (product IDs only). Status: VERIFIED. Next: none.

### BIZ-05 (M3) Track attempts, previews, shortlists, sizes, failures, costs, verified purchases
- Files: `server/src/services/analytics/*` (`merchantService`, `platformService`, `usageStore`, `recordUsageEvent` from Mirror route with outcome counts only), client `analytics/*` (`/analytics/*`).
- Tests: analytics.test.js "platform: preview counts, latency percentiles with sample size, usage by model", "platform: spend appears only when a per-image cost is configured", "merchant: ranks, labelled totals and conversion with and without enough data"; stats.test.js "conversion shows counts always and a ratio only from 10 events".
- Acceptance: conversion shows "unavailable"/counts without data: tested. The PRD event list (session_started, capture_confirmed, generation_requested, ... session_ended) is not implemented: the only Mirror event is a `preview` outcome record (success/rejected/failure/reused); kiosk `POST /api/kiosk/events` and marketplace `POST /events` cover views/try-ons. No retry-vs-new-shopper deduplication of attempts and no cost per accepted preview. Status: PARTIAL. Next: M12.

### BIZ-06 (Later) Fitting-room queue
- Files: kiosk `trial-requests` (`POST/DELETE`, staff `PATCH` pending -> ready -> collected / unavailable / cancelled). Tests: trial.test.js "trial request: shopper asks, staff see it with no customer or photo data", "trial request lifecycle: staff move it pending -> ready -> collected; terminal states stay terminal", "unavailable and cancelled paths, and every status is reachable". Delivered ahead of phase. Status: VERIFIED. Next: none.

### BIZ-07 (Later) Generate catalog/lifestyle/model/promotional images
- Not found. Status: DEFERRED_BY_PRD. Next: Later.

### BIZ-08 (Later) Branches, staff permissions, stock transfer, store reporting
- Files: `Store` model (up to `MAX_STORES`), roles owner/staff (`models/commerce/Staff.js`), movement reasons `transfer_in`/`transfer_out` (`inventoryService.js`), branch performance in `merchantService.js`. Tests: core.test.js "staff: owner manages staff, staff are tenant-scoped and cannot manage staff", "tenant isolation: merchant B cannot read or change merchant A's data". No branch-scoped staff permissions (a staff user sees the whole merchant), no linked two-sided transfer. Status: PARTIAL. Next: Later.

---

## Domain 9: Connect and white-label commerce (CON-01..CON-07)

Common: developer portal `client/src/developers/*` (`/developers/*`, linked from the merchant nav; e2e verifies "merchant nav links lead to Online store, Kiosk, Suppliers, Developers and Analytics"), SDK `client/public/sdk/{styllo.js,demo-store.html}`, server `server/src/routes/developer.js` (management `/api/developer/*`, public `/api/v1/*`), `server/src/services/developer/*`; storefront client `client/src/storefront/*` (`/store/:slug/*` public, `/merchant-store/*` admin), server `server/src/routes/storefront.js`, `server/src/services/storefront/*`.

### CON-01 (M3) Embedded "Try On Me" button in a demo storefront
- Files: `client/public/sdk/styllo.js` (modal/iframe, focus restore to the opener via `prevFocus`, Escape and overlay close), `demo-store.html`, `POST /api/v1/tryon-sessions` (scope `tryon:create`), `GET /api/developer/tryon-sessions/:id/context`, Mirror `/mirror?session=ts_...` (`entry.js`, `useProductPreload.js`).
- Tests: api.test.js "try-on sessions: product context only, short-lived, origin required for browser keys", "try-on sessions: expire, and the public context endpoint then reports 410"; client productPreload.test.js "SDK session: catalog product resolves; expired (410), unknown and external products fall back"; e2e platform.spec.js "SDK demo page loads, connects with a publishable key and opens the try-on modal".
- Acceptance: "change colour before opening; correct garment appears; closing restores focus and cart state": the demo store has no colour selector and no cart, so that acceptance is not exercised; variant context is covered at API level only. Status: IMPLEMENTED_UNVERIFIED. Next: M10.3.

### CON-02 (M3) Catalogue CSV import
- Files: `merchant/ImportExport.jsx` (client-side preview with per-row errors), `merchant/csv.js`, `server/.../importService.js`, `POST /api/merchant/products/import`. Tests: core.test.js "CSV import validates rows, reports per-row errors, never duplicates SKUs; export neutralises formulas"; client csv.test.js. Status: VERIFIED. Next: none.

### CON-03 (Later) Versioned partner APIs, scoped keys, signed webhooks, quotas, logs
- Files: `/api/v1`, `keys.js` (hashed secrets, publishable vs secret, scopes, origins), `rateLimiter.js`, `usage.js`, `webhooks.js` (signature, retry/backoff, SSRF guard, delivery log). Tests: api.test.js (key auth/rotation/revocation, scope enforcement, origin rules, tenant isolation, rate limit headers, usage counters, webhooks end-to-end/retry/SSRF), units.test.js, webhook-delivery.test.js "reservation.created: emitted once...", "parallel identical submissions create one reservation and emit one event". Delivered ahead of phase. Status: VERIFIED. Next: none.

### CON-04 (Later) Sync inventory/prices; stock recheck before checkout
- Files: `POST /api/v1/catalog/sync` (idempotent upsert by SKU), storefront `cartService.js` stock issues `insufficient_stock`/`unavailable`. Tests: api.test.js "catalog sync: idempotent upsert by SKU with per-row errors", "catalog sync: Idempotency-Key replays...", storefront.test.js "concurrent checkout for the last unit: exactly one succeeds, the rest see insufficient_stock". Acceptance partly met: checkout rechecks stock and blocks; nothing offers alternatives or links the preview to the cart. Status: PARTIAL. Next: M12.

### CON-05 (Later) Reusable storefront themes, branding, domains, navigation, SEO, content
- Files: `configService.js` (theme with WCAG contrast check, sections hero/banner/text/featured/categories, per-page SEO gated by plan), `domainService.js` (records a custom domain and instructions only, status stays `pending_dns`; no DNS lookup, certificate or routing), `seo.js` (per-tenant sitemap/robots). Tests: storefront.test.js "tenant isolation: catalog, product detail, cart and branding never cross tenants", "storefront config: slug rules, contrast check, plan limits, custom domain record", "sitemap.xml and robots.txt are per tenant"; units.test.js contrast. Acceptance (two stores share the app with isolated branding/products) verified; domains and navigation are not real. Status: PARTIAL. Next: Later.

### CON-06 (Later) Orders, payments, cancellation, refunds, support, marketing preferences
- Files: `orderService.js`, `payments/sandboxProvider.js` (only the 4242 and 4000-0000-0000-0002 test cards; `payments/index.js` refuses any other provider), refund/restock, invoices with GST. Tests: storefront.test.js "payment success converts stock...", "sandbox refunds: partial, full with restock, idempotent, never above the total"; lifecycle.test.js; e2e commerce.spec.js (5 sandbox flows incl. double-click pay). Missing: a real verified payment event/webhook, customer support, marketing preferences. Status: PARTIAL. Next: Later.

### CON-07 (Later) Subscriptions and metered image credits
- Files: `creditsService.js` (hold/settle/refund ledger), `subscriptionService.js`, `plans.js`, Mirror `meter.js` (credit hold per attributable live generation, per-session and per-merchant-hour caps, anon per-IP daily cap), `usageService.js`. Tests: credits.test.js "credit ledger never goes negative under concurrency", credits-hold.test.js ("hold / settle / refund: exactly-once...", "parallel holds with different keys never overdraw"), metering.test.js (charges once, refunds definite failures, keeps charge on unknown outcome, tenant isolation), caps.test.js. Billing and top-ups are sandbox only. Status: VERIFIED. Next: Later (live billing needs a real provider).

---

## Styllo Studio deep dive

Question asked: is there a customer-facing Studio, or only files named `studio`? Answer from code: there is one real customer-facing capability (a garment-type selector with extra-reference upload slots, recolour and text-to-wear inputs, inside the Mirror "Try-on preview" step), plus on-device fidelity tools. There is no stand-alone Studio.

### Studio entry point and user experience
- No `/studio` route (`client/src/App.jsx` routes: `/`, `/analyze/*`, `/mirror`, `/login`, `/shop/*`, `/merchant/*`, `/stylist`, `/analytics/*`, `/kiosk/*`, `/wardrobe/*`, `/suppliers/*`, `/developers/*`, `/store/:slug/*`, `/merchant-store/*`); no "Studio" navigation item, landing section or user-visible string (the word appears only in component and variable names `StudioLayout`, `StudioControls`, `studioStore`).
- The only path to Studio controls: `/mirror` -> capture a person photo -> review -> capture a garment photo -> review -> Pair review (`PairReview.jsx`) -> card titled "Try-on preview" (`GeneratePanel.jsx`) -> `StudioControls.jsx` with a "Garment type" `<select>` (12 categories) and, per category, extra photo slots, "Target colour", "Describe the outfit", "Occasion". Entry `/mirror` is a link from the Navbar, shell, analyzer chooser, product pages, kiosk and stylist.
- Studio controls render only after both a person and a garment photo are confirmed, even for text-to-wear (which then ignores the garment photo; the pair review labels it "Garment (not sent)"). Product pages can preload the product photo as the garment and set the category for shirt, tshirt, trousers, jacket only (`productPreload.js`).
- Result screen copy is shirt-specific ("You in this shirt", "Try another shirt", alt text "AI preview of you wearing the shirt") regardless of category.

### Capability table

| Item | Exists? | Real code path | Provider dependence | Tests | Gaps |
|---|---|---|---|---|---|
| Selective garment editing (region/mask) | No | none; only whole-image regeneration via categories | n/a | none | No region selection, no mask, no inpainting call; prompts always replace a whole garment |
| Colour editing | Yes, as a new generation | `StudioControls` target colour -> `generationApi.withStudio` -> `POST /api/mirror/generate` `category: "color_variation"` -> `prompts.js` -> provider | Cloudflare FLUX or fixture; FASHN rejects it (`unsupported_category`) | studio.test.js options test; client studio.test.js | Not an edit of a prior result; no "conceptual" label on result; colour string is free text |
| Text-to-wear | Yes | `text_to_wear` category, description 3-300 chars, only person photo sent | Cloudflare FLUX (FASHN unsupported); fixture returns the person photo as a sample | studio.test.js "text_to_wear sends no garment" | Needs a (unused) confirmed garment photo to reach the screen; result not labelled as concept |
| Occasion generation | Partly | `options.occasion` suffix sentence in `prompts.js` (enum office, wedding, casual, traditional, party); select hidden for default shirt | same as above | studio.test.js options enum | Not a standalone generator; 4 of 7 PRD occasions missing |
| Version history | No | looks are a flat list (max 4, `MAX_LOOKS`) in `mirrorReducer`; no parent/child versions | n/a | reducer tests "at most four looks" | No history, labels or restore of earlier edits |
| Undo and redo | No | only "Revert to original" (`LOOK_REVERT`) for the optional local face-detail copy, and an Undo for auto-capture confirm (`ReferenceReview.jsx` 3-second window) | local (browser) | lookAdjust.test.js | No generation undo/redo |
| Multi-garment composition | Partly | `full_outfit` (top + bottom), `kurta`/`sherwani` + bottom, `lehenga`/`salwar` with dupatta/blouse; 4 images max | FASHN handles `full_outfit` (two paid calls); Cloudflare takes up to 3 references | studio.test.js saree/full_outfit/fashn tests | No footwear/accessory/outerwear layering; no conflict detection |
| Saree Studio | Partly | `saree` category with border, pallu (required), blouse (optional) slots | Cloudflare FLUX only; FASHN refuses | studio.test.js saree tests | No drape/jewellery/bridal options, no pallu/border/zari review; blouse dropped when 4-image cap hit |
| Garment fidelity review | Yes, local | `fidelity/*` (colour deltaE, stripe/plain heuristic, side-by-side region inspector, JSON export), runs only on user click | none (browser; MediaPipe pose model) | fidelity unit tests (color, pattern, similarity, mask, lookAdjust) | Logo, collar, sleeves, embroidery, pockets not auto-checked; no calibration against reviewers |
| Size recommendation | No | none | n/a | none | Entirely absent (STU-10) |
| Discover -> Studio integration | No | `DecodeOutfit.jsx` has no handoff | n/a | none | DIS-04 missing |
| Mirror -> Studio integration | Same surface | Studio is a panel inside Mirror's pair step | n/a | studioSession.test.js | n/a |
| Marketplace / Kiosk / Stylist / SDK -> Mirror | Yes (preload, no auto-generate) | router state `productId/variantId/returnTo`, `?session=ts_...`, `useProductPreload` | local server fetch of the product's own image route only | productPreload*.test.js, stylistState.test.js, e2e mirror.spec.js "starting from a product shows the product in the try-on context" | Studio category is set only for four product categories |

### Generation-provider dependence (local vs provider)
- Local, no provider: capture, review, session/idle clearing, auto/one-shot detection (local models), fidelity checks, face-detail blend, export.
- Provider-dependent: every Studio generation (all 12 categories) goes through `POST /api/mirror/generate`. Cloudflare Workers AI FLUX.2 klein (`@cf/black-forest-labs/flux-2-klein-4b`, up to 4 input images, inputs resized to 500 px) supports every category. Self-hosted FASHN VTON supports only shirt, tshirt, trousers, full_outfit (full_outfit = two calls); jacket, kurta, sherwani, saree, lehenga, salwar, colour variation and text-to-wear are rejected before any provider call. Fixture mode (default) returns the person photo labelled "Sample · not AI" for every category and therefore proves the request path but not generation quality.
- No live provider was exercised (provider adapters are tested against fake `fetch`/fake servers).

### Consent and "generates without explicit consent?"
- Live mode: server requires `consent.accepted === true` and `consent.provider === config.provider` (403 `consent_required`); client disables Generate until the checkbox is ticked; consent resets whenever a reference version changes (reducer `consent:false` on new versions). Tests: mirror.test.js "route: live mode needs consent and respects the live-call cap", productPreloadReducer.test.js "consent is reset whenever the person or garment version changes (D5)".
- Sample (fixture) mode: no consent is asked or required, because no third party receives data; after the shopper presses "Create sample preview" the photos do go to the Styllo server (`/api/mirror/generate`); nothing is sent before that press.
- Nothing auto-generates: auto capture, One Shot, product preload, Stylist, Kiosk and SDK entries only navigate or capture; no automatic retry (a failed render needs "Try again"; unknown-status failures reuse the same key and are never re-billed). Fidelity check and face restore run locally and only on click.
- Residual risks: consent is a client-asserted flag the server cannot tie to specific reference versions; anonymous live calls are allowed unless `MIRROR_REQUIRE_ATTRIBUTION` is set (default off), bounded by `MIRROR_MAX_LIVE_CALLS` (default 10 per server run), per-IP daily cap and one-at-a-time jobs; the PRD requirement to withhold a route whose provider retention is unclear for a public pilot is a configuration decision not enforced by code.

---

## Method and limits

- Method: read `docs/Styllo-2.0-PRD.md` in full; located each requirement in code by route (`client/src/App.jsx`, `client/src/main.jsx`, `server/index.js`), component, service and test file; opened the files cited; ran the Mirror, Stylist and Wardrobe unit tests listed above. Everything else was assessed by reading source and test files, so "Tests: ..." for other domains means the tests exist and match the acceptance text, not that I reproduced a pass.
- Not verified: any live provider (Groq, Cloudflare Workers AI FLUX, FASHN, payment gateways); any physical camera, scanner, microphone/speaker or kiosk hardware; real browser speech engines; e2e execution (no servers started, ports 3001/5173 untouched); MongoDB-backed behaviour (Mongo-only tests are skipped in the in-memory run); production deployment settings (`ADMIN_TOKEN`, `MIRROR_*`, `NODE_ENV`); the face-api and MediaPipe/ONNX model files' licence and availability beyond their presence in `client/public/mirror-models/` (git-ignored); visual quality of any generated image.
- Concurrency note: other lanes were editing the working tree while this audit ran (for example new stylist test files appeared during the audit), so counts reflect the tree at audit time.
- Not scored but present in the repository (outside the 71 IDs): supplier network (`/suppliers`), analytics dashboards beyond BIZ-05, PWA/offline shell (`client/src/pwa`, e2e `pwa.spec.js`), kiosk PIN exit, storefront reconcile tooling. The PRD section 15 checklist T01-T14 was not executed as a set; individual tests above cover parts of T01 (file fallback), T02 (timer/hidden tab), T06 (dedupe), T07 (quota/slow job at API level), T08 (late result in reducer), T09 (cross-tenant/key isolation in metering tests). T03 (text orientation), T05 (outgoing-request inspection), T10 (keyboard/screen reader walkthrough), T12 (paired model evaluation) and T14 (low light, multiple people, unplug) have no recorded run.
- Status rules applied: a requirement is VERIFIED only if a test I read exercises the acceptance text; if a named required behaviour is absent it is PARTIAL even when the acceptance sentence passes; an M1-M3 requirement with nothing found is MISSING, a "Later" one DEFERRED_BY_PRD.
