# Styllo 2.0 | Product requirements document

**Draft 1.0 · 19 December 2026 · Product and engineering review**  
**Project** Styllo by TalentXchange, attribution per the supplied report  
**First device** Laptop with built-in webcam and browser  
**Decision requested** Approve the Mirror experiment and its acceptance tests before implementation.

## 1. Product decision

A shopper with three shirts should be able to see each on the same photograph, compare them, and decide which to physically try. A retailer should eventually be able to offer that experience without first building a digital catalog.

The first release tests whether two photographs and one image-editing request per look can produce a useful comparison. The laptop supplies the camera and display. The shopper supplies the person and shirt references. A successful result shows the shopper wearing the selected shirt while preserving recognizable details. It gives no guarantee of size, comfort, fabric or physical fit.

**Demo script.** Capture a person once. Hold a striped shirt up to the webcam. Confirm the captured shirt and generate a preview. Repeat with a plain shirt. Compare the two results alongside their sources. Save one image, then end the session. A second shopper should see a clean screen.

**The riskiest assumption** is that casual webcam captures preserve enough detail to distinguish the actual products. If they do not, improve the capture or use a catalog image before adding more models.

### How to read this document

- **Baseline** describes the previous project report. The live repository has not been inspected here. The audit prompt verifies these claims.
- **M0** establishes the baseline. **M1** proves the two-photo experience. **M2** adds differentiation. **M3** tests retailer demand. **Later** is conditional on evidence.
- Each requirement has a stable ID. The last column is a test a reviewer can perform. Targets are proposed release criteria, never measured performance.
- Scope spans eight modules, the existing surfaces, and optional experiments. A requirement in a later phase does not authorize expanding M1.

## 2. Customers and outcomes

| Customer | Decision they need to make | Observable evidence |
|---|---|---|
| Shopper at home | Which of these shirts do I prefer on myself? | Compares two distinct looks and selects one or neither |
| Shopper in a store | Which items deserve a physical trial? | Shortlists products and requests sizes |
| Independent retailer | Can staff add stock without a catalog photography team? | Time from capture to merchant-confirmed listing |
| E-commerce merchant | Can I add previews while retaining control of stock and checkout? | Variant-scoped preview and return to the correct cart |
| Store manager | Is the service worth the cost? | Cost per useful preview and physical trials per purchase |
| Operator | Can I diagnose failures without inspecting customer photos? | Job outcomes and timings available from redacted events |

### Product boundaries

The demo excludes a live AR overlay, 3D cloth simulation, dedicated hardware, automatic body measurements, identity recognition, facial emotion analysis and compulsory accounts. The decision to use generative image editing does not commit the team to a GAN, diffusion model, vendor or local GPU. A successful visual edit alone cannot establish how a size will fit.

The hackathon name, reuse rules, build time, team, laptop performance, provider access and spending cap remain open. Confirm eligibility and document prior work separately from new work before submission.

## 3. Existing product and continuity

Preserve the following user journeys while adding an independent Mirror entry. Establish the actual routes, dependencies and failures in M0. Existing faults should have a recorded baseline so regressions can be distinguished from earlier issues.

| ID | Reported surface | Required continuity test |
|---|---|---|
| B01 | Landing page, mobile navigation, feature comparison, footer | Existing links reach the studio and attribution remains intact |
| B02 | Live camera and selfie upload | Capture or select a photo, review, retake, and obtain guidance. Local analysis must not silently switch to cloud photo upload |
| B03 | Text prompt and examples | Valid description returns structured advice. Short input receives a useful correction |
| B04 | Structured form | Appearance, occasion, budget and style preferences reach the result unchanged |
| B05 | Outfit decoder, text and image | Describe visible pieces, show adapted colors and shopping options. Handle non-clothing images without inventing garments. Explain image transmission |
| B06 | Trend Radar | Personalization and seasonal suggestions work. Distinguish generated inspiration from sourced trends |
| B07 | Results and Style DNA | Palette, explanations, looks, accessories, hair suggestions, shopping links, export and share remain usable |
| B08 | Admin reporting | Authorized users can read overview, demographics where retained, styles, trends and sessions. Anonymous access is denied before external use |

**Reported issues to verify.** Public admin access, model IDs and modalities, partial JSON, startup dependence on MongoDB, mismatched tone categories, unused undertone calculation, live capture recorded as upload, stale styling after preference changes, unsupported percentiles, fixed QR target, refresh behavior and external model-weight availability. Reproduce or mark unknown before proposing fixes.

## 4. Release sequence

| Phase | Scope | Exit decision |
|---|---|---|
| M0 | Read-only repository audit and prior-work inventory | Are the actual extension points and risks clear? |
| M1a | Local capture, review, retake and session state | Can someone obtain two usable references without assistance? |
| M1b | One image editor behind an adapter, result, second shirt, comparison and cleanup | Does the generated image preserve both the person and the shirt? |
| M2 | Single-frame experiment, quality checks, hands-free capture, style guidance | Does each addition improve quality, accessibility or time? |
| M3 | Catalog draft, inventory, storefront, QR handoff and merchant reporting | Can a retailer run the whole journey with real stock? |
| Later | Advanced garments, wardrobe, commerce and partner integrations | Which workflows justify ongoing product investment? |

If time is short, keep M1 intact. Cut voice, merchant tools and single-frame inference before cutting reference review, consent, comparison or cleanup.

## 5. Mirror experience and interaction design

**Proposed entry** /mirror from the existing studio. Keep the current live analysis flow separate so a styling selfie never becomes an image-editing input without a deliberate choice.

**Laptop layout.** At a proposed 1366 × 768 test viewport, keep the camera or preview dominant. Use a narrow side panel for the next instruction and reference thumbnails. Keep the primary action, retake and exit visible without scrolling. At narrow widths, stack controls below the image. Mirror the camera preview for intuitive positioning and use the correct unmirrored source for generation. Verify with readable text on a shirt.

| Screen | Primary action | Recovery and state |
|---|---|---|
| Start | Choose camera or files | Explain local capture and optional cloud generation before requesting permission |
| Person | Capture or use a file | Show one actionable hint. Permit manual capture if automated checks are unavailable |
| Person review | Use this photo | Retake discards only the draft. Show intended framing |
| Garment | Show the front of one shirt | Reuse the confirmed person. Provide a framing guide and upload alternative |
| Pair review | Generate one look | Show both actual inputs, transmission notice, expected credit use and edit controls |
| Processing | Wait or cancel | Show actual queued or processing state. Do not fabricate percent progress |
| Result | Compare or try another shirt | Show source garment and limitations. Keep the confirmed person |
| Compare | Select, download or discard | Permit neither. Each result remains paired to its source |
| End | Clear session | Stop camera, release local references, request remote cleanup, return to start |

### Mirror requirements

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| MIR-01 | M1 | Request camera only after a user action. Provide JPEG, PNG and WebP upload fallback | Deny webcam permission and finish both captures through file selection |
| MIR-02 | M1 | Frame head through waist for tops. Give guidance for blur, darkness, movement or missing subject where detectable | With poor capture, see one correction and a manual or file alternative. Never claim an unavailable check passed |
| MIR-03 | M1 | Offer a three-second timer and cancel. Pause when the tab is hidden | Cancel before zero and verify no photo appears. Backgrounding cannot silently capture |
| MIR-04 | M1 | Capture garment separately. Ask for a flat front view, visible collar, sleeves and hem, with minimal finger coverage | Retake the shirt twice without losing the person or sending frames |
| MIR-05 | M1 | Bind each job to immutable reference versions and display both before sending | Replacing a shirt while a request finishes never labels the old output as the new shirt |
| MIR-06 | M1 | Reuse a person in the current session only. Start a separate comparison group after replacement | A second shirt requires no new portrait. Replacing the person cannot mix two shoppers |
| MIR-07 | M1 | Compare original and result with a slider plus accessible side-by-side option. Compare two to four looks | Keyboard users can inspect both references and select neither. Fifth look requires selection of which to remove from comparison |
| MIR-08 | M1 | Export only the chosen generated image with an AI-preview indicator | Download opens correctly and contains no extra reference, private URL or location metadata |
| MIR-09 | M1 | End explicitly or after proposed two minutes idle with a 15-second warning on shared screens | Extend returns to the session. Timeout clears it. Browser Back cannot expose the previous shopper |
| MIR-10 | M2 | Offer single-frame mode where the garment is held beside the body | Run matched comparisons with dual capture. Occlusion or ambiguous garments offer guided recapture |
| MIR-11 | M2 | Offer hands-free capture after stable framing, countdown and opt-in | A moving garment resets countdown. No voice or gesture alone can authorize spending |
| MIR-12 | M2 | Support capture, next, previous, compare, save and reset by optional voice or gestures | A visible microphone state and equivalent buttons remain available. Ambiguous reset requires confirmation |

## 6. Studio and image generation

M1 needs a two-input editor. Start with a person photograph and a garment photograph. Keep the image editor interchangeable. Add pose maps, masks or specialist models only to address a measured failure.

**Initial editing instruction**

> Use the first image as the person and scene. Replace only the existing top with the garment shown in the second image. Match the reference color, print, neckline, sleeves, visible logo and construction. Preserve the person's face, skin appearance, body proportions, hair, hands, pose, other clothes, lighting and background. Use natural folds and occlusion. Exclude hangers, display hands, labels outside the garment and the second background. Return one edited image.

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| STU-01 | M1 | Accept camera, file or mixed references for shirts and T-shirts. Produce one still image per confirmed request | Camera person plus file garment and two-file paths both finish. No required styling analysis |
| STU-02 | M1 | Allow one active render per demo session. Deduplicate repeated submissions | Double-click and refresh attempts do not trigger a second paid submission |
| STU-03 | M1 | Show reference and generated result together. Collect a reason when rejected | User can flag altered face, color, print, logo, anatomy or unrelated changes and discard immediately |
| STU-04 | M2 | Check garment similarity across color, pattern, collar, sleeves, embroidery, pockets and logo where visible | A missing logo in the evaluation set is flagged or marked unchecked. An aggregate score cannot hide a failed critical detail |
| STU-05 | M2 | Edit one requested region or color while retaining a version history | Revert restores the previous result. An imagined color is labeled conceptual and cannot masquerade as stock |
| STU-06 | M2 | Text-to-wear and occasion presets for office, interview, graduation, date, party, wedding and vacation | A generated concept is distinguished from a purchasable item. User can refine or revert |
| STU-07 | Later | Compose top, trousers, outerwear, footwear and accessories using multiple references | Missing or conflicting references are identified. Allow single-item fallback |
| STU-08 | Later | Saree Studio accepts body, border and pallu references plus optional blouse. Support drape, jewelry and bridal styling choices | Review pallu direction, border continuity, zari and blouse separately. Missing detail prompts recapture or an explicit approximation |
| STU-09 | Later | Expand to kurtas, dresses, lehengas, sherwanis, half sarees, dhotis and layered garments | Each category passes its own evaluation before appearing as supported |
| STU-10 | Later | Size suggestions combine volunteered measurements, brand chart, fabric and fit preferences | Missing chart or measurement returns insufficient information. Never infer exact size from visual generation |

### Failure handling

- If the provider rejects input, explain how to correct it. Preserve still-valid references.
- If the provider times out after possible acceptance, look up the job before permitting another charge. If status is unknowable, show that uncertainty.
- On cancellation, stop polling and suppress late results. Explain when provider processing or charges cannot be reversed.
- When offline, permit local review and clearly disable remote generation. Any sample output must be labeled as a sample.
- Never silently route the shopper's image to a different provider or automatically regenerate a failed visual result.

## 7. Identity and Style DNA

Identity is an optional styling profile. Users can enter Mirror directly. Appearance estimates are editable suggestions and should never restrict browsing.

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| ID-01 | M2 | Offer camera, upload, questionnaire or text profile. Separate measured, inferred and user-entered fields | Correcting a preference overrides the estimate across results and shopping links |
| ID-02 | M2 | Assess exposure, blur, face count, framing and consistency over frames. Distinguish sample quality from prediction accuracy | Under strong color cast, request neutral light or offer manual selection. No uncalibrated accuracy percentage |
| ID-03 | M2 | Store optional color swatches, undertone and preferred palette independently. Normalize legacy four- and six-category inputs without inventing precision | An older profile remains editable. A user can select unsure or skip |
| ID-04 | M2 | Collect optional occasion, budget in INR, style, sizes, brands, comfort, profession, climate, preferred and disliked colors | Budget and exclusions survive edits. No gender prediction required |
| ID-05 | M2 | Generate Style DNA with aesthetic, palette, fabrics, silhouette, accessories, pattern and explanation | Regenerate after corrections. No fabricated rankings. Export a 1080 × 1920 story card after preview |
| ID-06 | Later | Offer optional face-shape, hair, visible proportion and current-outfit guidance when adequately framed | Head-only input disables body suggestions. User can clear estimates and keep entered preferences |
| ID-07 | Later | Allow private saved profiles and explicit sharing | A revoked or expired share shows no personal information. A profile QR never exposes the raw session identifier |

## 8. Conversational stylist

**Example.** A shopper says, “I need something for a Hyderabad wedding under ₹5,000.” Ask only for missing information that changes the choice. Show available options with a total. When the shopper switches to a daytime event, preserve the previous budget.

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| AI-01 | M2 | Maintain editable session context for occasion, preferences, chosen look and constraints | “Make the second outfit cheaper” changes only that look. Clear conversation restores an empty context |
| AI-02 | M2 | Explain coordination, suggest alternatives and distinguish subjective advice from observation | “Why this shirt?” cites visible details or confirmed preferences and gives a second option |
| AI-03 | M2 | Offer English, Telugu and Hindi text with optional speech input and readback | “ఈ షర్ట్‌కి మ్యాచ్ అయ్యే ప్యాంట్ చూపించు” requests matching trousers. Correct transcript before any paid action |
| AI-04 | M3 | Query actual merchant stock, enforce budget and availability outside the LLM, then explain results | With only expensive stock, report no matches. Never invent a product, price or discount |
| AI-05 | M3 | Enable explicit actions to preview, save or add a selected variant to cart | A conversation alone cannot submit payment or use generation credits |
| AI-06 | Later | Plan coordinated outfits for weddings, families and groups using separate consenting profiles | A shared event can use the same palette without exposing private photographs between members |

## 9. Wardrobe and shopping decisions

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| WR-01 | M2 | Add photographed garments, category, color, pattern, optional season, cost and visible material suggestions | Confirm or change suggested fields before saving. Unknown material stays unknown |
| WR-02 | M2 | Compose outfits from owned pieces and distinguish optional purchases | An owned-only request contains zero purchasable additions |
| WR-03 | M2 | Compare a candidate purchase to existing items and list new combinations | A reported count opens the exact combinations. Duplicated outfits count once |
| WR-04 | Later | Allow weekly planning, wear history, favorites and cost per recorded wear | A ₹1,200 shirt worn six times shows ₹200 per wear. Zero wears shows no ratio |
| WR-05 | Later | Generate travel packing lists, capsule wardrobes and weather-aware suggestions | Respect item limit, laundry and repeat preferences. Show weather source or request manual conditions |
| WR-06 | Later | Identify near duplicates and wardrobe gaps. Support restyling before purchasing | A user can dismiss a duplicate and understand which features matched |
| WR-07 | Later | Permit export, correction and deletion of saved items | Deleted garments disappear from recommendations and scheduled combinations report the missing item |

## 10. Discover and outfit decoding

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| DIS-01 | M2 | Decode screenshots, photos and text into visible clothing, colors and optional adaptations | Cropped footwear is marked unknown. A non-clothing photo receives a useful empty state |
| DIS-02 | M3 | Recreate a look within a specified budget using owned pieces and catalog items | A ₹3,000 cap is checked against the selected variants. Explain omitted items, delivery costs and unavailable prices |
| DIS-03 | M3 | Search by photograph, category, color, stock and budget. Rank similar items and explain matches | An unavailable exact match returns labeled alternatives. Search links never appear as verified stock |
| DIS-04 | M3 | Connect decoded looks to Studio with a preview confirmation | Preserve selected variant and do not transfer a bystander's face as the shopper's identity |
| DIS-05 | Later | Add region-specific trend evidence with source, date and season | A stale or absent feed changes the label to styling inspiration. No popularity claim without evidence |
| DIS-06 | Later | Save collections, invite private voting and allow revocation | A recipient can only see explicitly selected looks and cannot browse the wardrobe |

## 11. Business and physical retail

**Example.** A staff member photographs an unlisted shirt. The merchant corrects its pattern and adds sizes, price and stock. Once published, the item appears in that store's Mirror and storefront. A shopper can still try an unlisted shirt without creating a merchant record.

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| BIZ-01 | M3 | Create a draft from a garment capture with suggested cutout, category, colors, tags, title and description | Draft remains private until staff approve. A shopper image cannot become catalog content automatically |
| BIZ-02 | M3 | Manage SKU, variant, size chart, price, store stock, availability and QR or barcode | Scan resolves the correct merchant and variant. Duplicate SKU within the same merchant is rejected |
| BIZ-03 | M3 | Create a shared-screen kiosk session with inventory lookup, scan or direct capture and clear exit | A shopper can decline saving. End removes photos, shortlist and history from the display |
| BIZ-04 | M3 | Hand off a shortlist to mobile through a short-lived, single-use QR | Display the sharing scope. Default to product IDs only. Second redemption fails. Image sharing requires separate opt-in |
| BIZ-05 | M3 | Track attempts, useful previews, shortlists, requested sizes, failures, costs and verified purchases | A retry is not a new shopper. Without checkout data, conversion displays unavailable |
| BIZ-06 | Later | Route shortlisted sizes to staff for fitting-room preparation and queue updates | Staff can mark pending, ready, collected, unavailable or cancelled without accessing customer photos |
| BIZ-07 | Later | Generate clean catalog, lifestyle, model and promotional images | Compare against product reference and obtain merchant approval before publishing |
| BIZ-08 | Later | Support multiple branches, staff permissions, stock transfer and store-level reporting | A branch employee cannot view another branch's restricted records |

## 12. Connect and white-label commerce

| ID | Phase | Required behavior | Acceptance test |
|---|---|---|---|
| CON-01 | M3 | Embed a Try On Me button in a demonstration storefront using merchant, product and variant context | Change color before opening. Correct garment appears. Closing restores product-page focus and cart state |
| CON-02 | M3 | Import catalog CSV with preview, validation and per-row errors | Re-import does not duplicate SKUs. Invalid rows do not silently overwrite valid variants |
| CON-03 | Later | Provide versioned partner APIs, scoped credentials, signed webhooks, quotas and usage logs | Replayed event never decrements stock twice. Browser code has no server secret |
| CON-04 | Later | Synchronize inventory and prices. Recheck stock before checkout | Out-of-stock size blocks checkout and offers alternatives without discarding the preview |
| CON-05 | Later | Offer reusable storefront themes with merchant branding, domains, navigation, SEO and content management | Two stores share the application while exposing only their own branding, domains, products and settings |
| CON-06 | Later | Integrate orders, payments, cancellation, refunds, customer support and marketing preferences | A verified payment event completes one order. Marketing opt-out does not disable order status |
| CON-07 | Later | Support subscriptions and metered image credits with merchant budgets | Two concurrent requests cannot spend the final credit twice. Merchant can reconcile charges with job outcomes |

### Optional discovery backlog

| Experiment | Smallest useful trial | Continue when |
|---|---|---|
| Historical fashion and style transformation | One consented portrait and three era prompts | Users prefer the concepts and still recognize themselves |
| Invitation decoding | Extract date, occasion and dress code from redacted invitation text | User can correct fields before a plan is created |
| Tailoring guidance | Collect garment chart and volunteered dimensions | Tailor review supports the suggestions within documented limits |
| Accessible shopping | Complete a session using keyboard and spoken prompts | Users can recover from recognition failure without assistance |
| Family profiles and voting | Separate profiles and a shareable shortlist | Participants control exactly what is shared |
| Dedicated smart mirror | Reuse the laptop kiosk in one shop before buying a display | Staff can operate it and observed benefits justify equipment |

## 13. Engineering boundaries and data lifecycle

Keep the verified frontend and API stack for M1 unless the audit finds a concrete blocker. Avoid making a database migration, new agent framework, GPU, queue service or redesign a prerequisite. A client-side capture module, a server-side provider adapter and isolated job state are sufficient starting boundaries.

| Entity | Essential fields | Lifetime and access |
|---|---|---|
| Session | Opaque ID, owner context, consent scope, expiry | Active shopper only. Invalidate on end |
| Reference | Person or garment, version, preprocessing status | Local by default. Strip metadata and avoid persistent browser storage |
| Render job | Session, reference versions, request key, state, timestamps, provider, cost outcome | Server-owned and scoped to the session. Keep media separate from metadata |
| Look | Job ID, output reference, garment reference, feedback | Temporary unless explicitly saved. Discard independently |
| Catalog item | Tenant, store, SKU, variant, approved assets, price, stock | Merchant-owned. Separate from private captures |
| Share grant | Selected resources, expiry, redemption state | Revoke or expire independently of underlying product records |
| Usage event | Opaque event ID, event type, timing, cost, outcome | No photos, raw prompts, face vectors, tokens or signed media URLs |

### Proposed interfaces for review

These are design suggestions. Reconcile them with actual route conventions during the audit.

| Interface | Input and result | Failure contract |
|---|---|---|
| POST /api/mirror/jobs | Authenticated or session-bound multipart references, consent scope, garment category and request key. Return job ID and status | Reject invalid inputs, unapproved provider or exhausted budget before inference |
| GET /api/mirror/jobs/{id} | Authorized status, optional private result handle, expiry and actionable failure code | Reject cross-session access. Never expose credentials or upstream stack traces |
| DELETE /api/mirror/jobs/{id} | Cancel or discard owned job. Repeated calls remain safe | Report pending cleanup accurately. Do not promise upstream cancellation |
| DELETE /api/mirror/session | Invalidate session, release handles and enqueue any required deletion | Suppress late results and record cleanup failures without raw media |
| POST /api/mirror/feedback | Job, accepted or rejected, issue tags | Invalid or expired job receives no private data |

**Job transitions.** Validated → queued → processing → ready or failed. A cancellation can occur before delivery. Expired or cancelled jobs cannot become visible again. Keep provider status unknown separate from confirmed failure. Reuse the request key only for the same reference pair and options. A deliberately requested new render receives a new key.

**Privacy.** Local styling, cloud editing and persistent saving are distinct choices. Before transfer, show the destination, purpose, image scope, retention and deletion limits. Do not claim full anonymity after masking. If provider retention is unclear, withhold that route from a public pilot. Offer a private local-only mode for styling. Do not use shopper images for training by default.

**Operational safeguards.** Validate decoded format, pixel dimensions and size on the server. Start with a proposed 10 MB per image and a configurable decoded-pixel cap. Strip metadata, restrict origins, enforce quotas and authenticated admin access, and isolate merchant records. Keep keys server-side. Avoid public media URLs and raw image logs. Use only approved adult test references for the pilot.

**Proposed retention.** Clear temporary browser data at end or timeout. Purge app-controlled remote temporary media on completion or cancellation with a 15-minute maximum cleanup target after session end. Verify deletion through tests. Provider retention is separate. No persistent private gallery until account access and deletion behavior are implemented.

## 14. Model evaluation and cost control

Evaluate the simplest general-purpose multi-image editor available against one specialized try-on model under identical inputs. Optional candidates from the planning discussion include FASHN, Google Virtual Try-On and a self-hosted option if hardware permits. Recheck current availability, price, licensing and data handling before any test. No winner has been established.

1. Use a first set of ten consented person–shirt pairs with plain, striped, checked, printed and logo garments. Vary person, lighting and camera quality. Use the same pairs for both providers.
2. Predefine the edit instruction and use one first attempt per case. Record model version, resolution, input route, duration, billable amount, failure and reviewer notes. Track retries separately.
3. Have two reviewers independently compare the source and result without seeing provider names. Record disagreements and adjudicate. A visibly different person, changed critical design or severe anatomy error fails the result.
4. Among outputs that pass, compare realism, response time and cost. Expand to 30 diverse cases before a store pilot. Report small samples as exploratory. Test sarees separately.
5. Repeat selected cases using one frame with shirt beside the shopper. Promote that path only if it saves user effort without unacceptable fidelity loss.
6. An automated verifier must be evaluated against reviewer labels. Record missed failures and false alarms. Suppress unsupported percentages.

**Proposed M1 gate.** At least 8 of 10 first outputs accepted, zero unflagged critical mismatches in the reviewed demo set, zero cross-session exposure and zero duplicate provider submissions in repeat-click tests. If the gate fails, retain an experimental label and document the failures. This is a prototype gate, not evidence of population accuracy.

**Cost per accepted preview** = all billed inference charges including retries divided by accepted outputs. With no accepted outputs, report the total spend and zero successes. Set a hard session and test budget before live calls. No automatic paid retry. Default development mode uses clearly labeled fixtures.

## 15. Verification and release checklist

| Test | Procedure | Required result |
|---|---|---|
| T01 | Start with no camera permission, decline and upload two files | Complete review without a camera |
| T02 | Cancel timer, hide tab, switch route and reopen | No surprise capture or lingering camera indicator |
| T03 | Capture a printed word and compare source with stored orientation | Text reads correctly in the submitted reference |
| T04 | Use one person and two shirts, retaking only shirt two | Both looks map to the intended shirt. Person remains unchanged |
| T05 | Inspect outgoing requests before Generate and during local styling | No raw camera frames or references leave the browser during those steps |
| T06 | Double-click Generate, simulate timeout, refresh | At most one provider submission for the same key. No unintended resubmission |
| T07 | Simulate quota denial, malformed result, slow job and offline state | Clear next step. No fake completed preview or hidden charge |
| T08 | End during processing, then deliver a late result | No old result appears. Media handles expire and tracks stop |
| T09 | Attempt access from a second authorized test session in an isolated test | No first-session media or metadata visible |
| T10 | Navigate review, comparison, export and cleanup using keyboard | Focus stays visible, controls labeled, status announced, reduced motion honored |
| T11 | Run B01–B08 against recorded baseline | No unexplained regression. Existing admin exposure blocks public deployment |
| T12 | Run paired model evaluation and record raw counts and spend | Decision based on accepted outputs, quality issues, latency and cost |
| T13 | Scan a catalog variant, change stock, redeem QR twice | Correct item selected, stock rechecked, second redemption denied |
| T14 | Test low light, multiple people, camera unplug and corrupted upload | Give a safe corrective action and preserve unrelated confirmed inputs |

**Proposed performance goals.** On the actual laptop, measure time from permission grant to preview, dropped frames, CPU load and capture-to-review time. Aim for preview within three seconds and local capture feedback within half a second. Record generation p50 and p95 independently with sample size. Show a waiting state immediately and an actionable delay message after 30 seconds. Avoid promising a generation time until tested.

**Events.** Record session_started, capture_confirmed, generation_requested, generation_ready, generation_failed, look_accepted, look_rejected, comparison_opened, shortlist_saved, handoff_redeemed and session_ended. Deduplicate by event ID. Track completed comparisons per started session, median time to first usable look, rejection reasons and cost per accepted result. Separate test traffic.

**Retail pilot.** Compare similar store periods with and without Mirror. Record shopper counts, trial requests, queue times, staff effort, purchases and returns where measurable. A reduction in trials is only useful if shopper satisfaction and purchase outcomes remain acceptable. No sales or return-rate improvements have been demonstrated.

## 16. Decisions before implementation

| Decision | Suggested default | Evidence still needed |
|---|---|---|
| Reuse of prior winner | Preserve history and separate existing from new work | Official event rules |
| First interaction | Guided dual capture plus file fallback | Webcam framing and shopper trial |
| Initial model | No vendor locked in | Paired benchmark, credentials, limits, cost and privacy terms |
| Architecture | Extend existing application | Current source tree and dependency audit |
| Build schedule | M0 followed by M1a and M1b | Deadline, availability and team size |
| Merchant expansion | One demo store and one prospective pilot | Retailer feedback and integration access |
| Budget | No live paid calls until a cap is set | Approved spend and usable credits |

**Immediate handoff.** Run the companion read-only repository prompt in Claude Code. Return the evidence-backed audit, particularly working-tree risks, camera lifecycle, existing upload paths, provider boundaries and proposed M1a file changes. Review the audit before authorizing implementation.
