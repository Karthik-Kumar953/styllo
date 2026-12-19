# Claude Code | Implement Styllo Mirror M1a now

Proceed from the completed M0 audit to implementation. This is authorization to edit the scoped frontend files and run local verification. Do not repeat the full audit or stop at a plan. Deliver working code in my desktop repository. Follow local guidance. Read docs/Styllo-2.0-PRD.md if available. The brief below resolves the five M0 questions.

## Scope and baseline

Expected root D:\Karthik\Karthik\Projects\styllo. M0 reported main at b69f115. Verify current root, Git status, app route tree, chooser, UI conventions, client scripts and existing dependencies. Adapt to harmless drift. Preserve unrelated work. If Mirror now exists, inspect and complete missing behavior without overwriting user changes. If a specific edit conflicts, finish independent work and report the conflict.

Keep the current branch. No staging, commit, checkout, reset, stash, install, upgrade, server launch, database, external API calls, credentials, provider, paid generation or deployment. Do not read real environment files. Preserve AnalysisView.jsx, stylingPrompt.js, groqService.js, test-groq.js, docs/, the deleted build_output.txt and LiveCapture.jsx. Avoid root build scripts. Limit source edits to client/src/App.jsx and client/src/mirror/ including scoped CSS and local tests. Use existing React, JavaScript, Tailwind and icons. Avoid new packages, global styling changes and broad refactors.

## Build the feature

1. Add a top-level /mirror and a Mirror (beta) chooser card in /analyze. Use the existing router patterns and verify admin routing separately. Leave landing and legacy flow intact. The existing live component gates capture on face detection and model loading. Mirror must work with no face or ML models. Do not start the camera on route entry.
2. Create a coherent responsive studio with step labels Person, Shirt, Review. Use the existing visual language. At 1366 × 768 keep the viewfinder, instruction, primary controls and Exit visible. At 390 px stack without horizontal overflow. Include visible focus, keyboard controls, live status, reduced motion and text for icon buttons. Show “Your photos stay in this tab” only while the implementation is local.
3. Start with Use camera and Choose file. For each step allow either source independently. Guide a head-to-waist portrait and then one shirt held flat, collar and hem visible. Use a framing overlay outside captured pixels. Avoid fake detection or quality scores. Distinguish guidance from actual checks. End in a real pair review that says “Both photos are ready. Nothing has been sent.” Offer Replace person, Replace shirt, End session. Do not present a working Generate button or simulated result. Explain generation is coming next.
4. Implement a pure reducer and explicit resource owners. Suggested modules are mirrorReducer.js, imageUtils.js, useCameraStream.js, CaptureStage.jsx, ReferenceReview.jsx, PairReview.jsx and MirrorFlow.jsx. Adjust boundaries within scope where justified. Keep side effects outside reducers.

## State and lifetime invariants

- Start → person capture → draft review → confirm → garment capture → draft review → confirm → pair review. A file choice can start capture directly. Retake releases only the draft. Replace either reference keeps the opposite confirmed reference and permits cancel back to the original pair. Only confirmation swaps the selected reference. Replacing the person starts a fresh comparison group. End always returns to an empty state.
- Track kind, opaque local id, version, source, normalized Blob, width and height. Preview URLs are temporary. Give each URL one owner and release on replacement, cancellation, timeout or unmount without invalidating an image still displayed. Avoid retaining original file inputs. Reset inputs to allow selecting the same file twice. No history state, local/session storage, IndexedDB, logs or analytics containing photos.
- Request video only from a user action, audio false, ideal 1280 × 720. Check secure-context and media support. Handle permission denied, unavailable or busy device, play failure and track ending with a specific next action and file option. Wait for actual video dimensions before enabling capture. Mirror only the live front-camera preview with CSS. Use contain and natural video dimensions so no region is silently cropped. Review and saved pixels must show readable shirt text.
- Provide manual capture and a cancellable three-second timer. Prevent double countdown. Stop all tracks and detach video on capture, review, switching to file, tab hidden, pagehide, exit and route unmount. Hidden capture requires explicit Resume. Cancel scheduled capture and release late permission streams. Guard every async decode, stream and canvas completion with current lifecycle and attempt IDs. A previous operation cannot replace a newer selection, reopen a cleared session or leak a stream. Check React Strict Mode and browser back-forward cache restoration.
- Implement MIR-09 now. Clear after 120 seconds of user inactivity, warning with 15 seconds remaining and a Continue action. Use an absolute deadline and recheck on visibility and pageshow before showing old media. Background time counts. Video frames and timers are not activity. Exit should replace navigation to the studio and clear the session. Back and reload must never restore media.

## Image processing

Accept JPEG, PNG and WebP up to 10 MiB per input. Validate signatures and successful decode. Reject corrupt or renamed files and zero dimensions. Bound decoded work with a documented pixel limit, proposed 24 megapixels, checking dimensions before full decode when feasible. Use orientation-aware decoding exactly once, scale proportionally to at most 1600 pixels on the long edge without upscaling, composite alpha on white, and re-encode a fresh high-quality JPEG without copying EXIF. Handle null canvas results and release bitmaps and temporary buffers. An error leaves unrelated references intact. No outbound requests initiated by Mirror beyond serving local application assets. No network code or provider stubs required.

## Verify before handing back

Inspect scripts first. Use existing installed tooling only. Add runnable dependency-free pure reducer tests using Node's built-in test runner if compatible with client module configuration. Cover invalid transitions, both capture orders where supported, stale completions, cancelled countdown, repeated shirt replacement, cancelled replacement and full reset. Run tests and the client-only build. Prefer a temporary output directory outside tracked files if build output conflicts. Run git diff --check and inspect final status including untracked files. Do not clean unrelated changes.

If existing browser tooling is available, run localhost-only checks with synthetic images and mocked media, blocking external calls. Do not access my real webcam, private images or paid services. Do not download browser tooling. Distinguish app assets and dev-server traffic from photo transfer. Provide a short manual hardware checklist for anything you cannot verify.

Acceptance checks
- T01 denied camera → two valid files → pair review.
- T02 cancel at one second, hide tab, return, resume and exit. Zero late captures or live tracks.
- T03 text on a shirt reads correctly in review and the full framing matches the viewfinder.
- T04 replace the shirt twice and cancel a third replacement. Original person and latest confirmed shirt remain.
- T05 no media transfer, provider call, new persistent data or face-model download attributable to Mirror.
- T14 corrupt file, oversize file, unplugged device, delayed permission and stale decode recover safely.
- Confirm timeout warning, Continue, background expiry, exit and browser Back. Check keyboard, narrow viewport, /analyze and the six legacy entries without submitting live requests.

Return implemented behaviors, changed paths, exact commands and results, passed/failed/untested checks, unresolved issues, actual local run instructions and the next M1b integration point. Report new failures separately from existing ones. Fix in-scope failures and rerun verification before finishing. Stop after M1a. No paid integration or public release.
