# Styllo | Implementation backlog

Based on the supplied M0 audit at b69f115 and PRD draft 1.0. Check an item only after its acceptance test passes. The audit was static. Baseline checks protect existing work.

## Delivery order

1. **M1a** — local person and garment capture, review, replacement and cleanup.
2. **M1b** — consented two-image editing, error states, comparison and export. Validate with labeled fixtures before any approved provider calls.
3. **M2** — test one-frame capture against dual capture. Prioritize fidelity verification, then styling and wardrobe features.
4. **M3** — merchant capture to catalog, inventory-aware advice, storefront, QR and analytics.
5. **Later** — expand only after the relevant category, privacy and economics checks pass.

## Independent release gates

- [ ] Before any public access, restrict admin UI and API, remove raw prompts from routine reports, limit allowed origins and enforce request quotas.
- [ ] Correct privacy copy for outfit decoding. Require disclosure before transfer and re-encode images without EXIF.
- [ ] Before relying on existing AI flows, verify reported undefined retry result, malformed JSON handling, timeout budget, model capability and database startup failure. Coordinate edits to dirty files.
- [ ] Before live renders, agree on provider, retention, session authorization, budget cap and active-job limits. Measure actual encoded request size. A 1600 px limit cannot guarantee a 10 MB JSON payload.
- [ ] Before hackathon submission, confirm prior-project reuse rules and document the new work separately.

## M1a

- [ ] **MIR-01** Request camera only after a user action. Provide JPEG, PNG and WebP upload fallback  
  Verify — Deny webcam permission and finish both captures through file selection
- [ ] **MIR-02** Frame head through waist for tops. Give guidance for blur, darkness, movement or missing subject where detectable  
  Verify — With poor capture, see one correction and a manual or file alternative. Never claim an unavailable check passed
- [ ] **MIR-03** Offer a three-second timer and cancel. Pause when the tab is hidden  
  Verify — Cancel before zero and verify no photo appears. Backgrounding cannot silently capture
- [ ] **MIR-04** Capture garment separately. Ask for a flat front view, visible collar, sleeves and hem, with minimal finger coverage  
  Verify — Retake the shirt twice without losing the person or sending frames
- [ ] **MIR-09** End explicitly or after proposed two minutes idle with a 15-second warning on shared screens  
  Verify — Extend returns to the session. Timeout clears it. Browser Back cannot expose the previous shopper

Also implement the local reference and replacement portions of MIR-05, MIR-06 and STU-01. Their generation checks remain in M1b.

## M1b

- [ ] **MIR-05** Bind each job to immutable reference versions and display both before sending  
  Verify — Replacing a shirt while a request finishes never labels the old output as the new shirt
- [ ] **MIR-06** Reuse a person in the current session only. Start a separate comparison group after replacement  
  Verify — A second shirt requires no new portrait. Replacing the person cannot mix two shoppers
- [ ] **MIR-07** Compare original and result with a slider plus accessible side-by-side option. Compare two to four looks  
  Verify — Keyboard users can inspect both references and select neither. Fifth look requires selection of which to remove from comparison
- [ ] **MIR-08** Export only the chosen generated image with an AI-preview indicator  
  Verify — Download opens correctly and contains no extra reference, private URL or location metadata
- [ ] **STU-01** Accept camera, file or mixed references for shirts and T-shirts. Produce one still image per confirmed request  
  Verify — Camera person plus file garment and two-file paths both finish. No required styling analysis
- [ ] **STU-02** Allow one active render per demo session. Deduplicate repeated submissions  
  Verify — Double-click and refresh attempts do not trigger a second paid submission
- [ ] **STU-03** Show reference and generated result together. Collect a reason when rejected  
  Verify — User can flag altered face, color, print, logo, anatomy or unrelated changes and discard immediately

## M2

- [ ] **MIR-10** Offer single-frame mode where the garment is held beside the body  
  Verify — Run matched comparisons with dual capture. Occlusion or ambiguous garments offer guided recapture
- [ ] **MIR-11** Offer hands-free capture after stable framing, countdown and opt-in  
  Verify — A moving garment resets countdown. No voice or gesture alone can authorize spending
- [ ] **MIR-12** Support capture, next, previous, compare, save and reset by optional voice or gestures  
  Verify — A visible microphone state and equivalent buttons remain available. Ambiguous reset requires confirmation
- [ ] **STU-04** Check garment similarity across color, pattern, collar, sleeves, embroidery, pockets and logo where visible  
  Verify — A missing logo in the evaluation set is flagged or marked unchecked. An aggregate score cannot hide a failed critical detail
- [ ] **STU-05** Edit one requested region or color while retaining a version history  
  Verify — Revert restores the previous result. An imagined color is labeled conceptual and cannot masquerade as stock
- [ ] **STU-06** Text-to-wear and occasion presets for office, interview, graduation, date, party, wedding and vacation  
  Verify — A generated concept is distinguished from a purchasable item. User can refine or revert
- [ ] **ID-01** Offer camera, upload, questionnaire or text profile. Separate measured, inferred and user-entered fields  
  Verify — Correcting a preference overrides the estimate across results and shopping links
- [ ] **ID-02** Assess exposure, blur, face count, framing and consistency over frames. Distinguish sample quality from prediction accuracy  
  Verify — Under strong color cast, request neutral light or offer manual selection. No uncalibrated accuracy percentage
- [ ] **ID-03** Store optional color swatches, undertone and preferred palette independently. Normalize legacy four- and six-category inputs without inventing precision  
  Verify — An older profile remains editable. A user can select unsure or skip
- [ ] **ID-04** Collect optional occasion, budget in INR, style, sizes, brands, comfort, profession, climate, preferred and disliked colors  
  Verify — Budget and exclusions survive edits. No gender prediction required
- [ ] **ID-05** Generate Style DNA with aesthetic, palette, fabrics, silhouette, accessories, pattern and explanation  
  Verify — Regenerate after corrections. No fabricated rankings. Export a 1080 × 1920 story card after preview
- [ ] **AI-01** Maintain editable session context for occasion, preferences, chosen look and constraints  
  Verify — “Make the second outfit cheaper” changes only that look. Clear conversation restores an empty context
- [ ] **AI-02** Explain coordination, suggest alternatives and distinguish subjective advice from observation  
  Verify — “Why this shirt?” cites visible details or confirmed preferences and gives a second option
- [ ] **AI-03** Offer English, Telugu and Hindi text with optional speech input and readback  
  Verify — “ఈ షర్ట్‌కి మ్యాచ్ అయ్యే ప్యాంట్ చూపించు” requests matching trousers. Correct transcript before any paid action
- [ ] **WR-01** Add photographed garments, category, color, pattern, optional season, cost and visible material suggestions  
  Verify — Confirm or change suggested fields before saving. Unknown material stays unknown
- [ ] **WR-02** Compose outfits from owned pieces and distinguish optional purchases  
  Verify — An owned-only request contains zero purchasable additions
- [ ] **WR-03** Compare a candidate purchase to existing items and list new combinations  
  Verify — A reported count opens the exact combinations. Duplicated outfits count once
- [ ] **DIS-01** Decode screenshots, photos and text into visible clothing, colors and optional adaptations  
  Verify — Cropped footwear is marked unknown. A non-clothing photo receives a useful empty state

## M3

- [ ] **AI-04** Query actual merchant stock, enforce budget and availability outside the LLM, then explain results  
  Verify — With only expensive stock, report no matches. Never invent a product, price or discount
- [ ] **AI-05** Enable explicit actions to preview, save or add a selected variant to cart  
  Verify — A conversation alone cannot submit payment or use generation credits
- [ ] **DIS-02** Recreate a look within a specified budget using owned pieces and catalog items  
  Verify — A ₹3,000 cap is checked against the selected variants. Explain omitted items, delivery costs and unavailable prices
- [ ] **DIS-03** Search by photograph, category, color, stock and budget. Rank similar items and explain matches  
  Verify — An unavailable exact match returns labeled alternatives. Search links never appear as verified stock
- [ ] **DIS-04** Connect decoded looks to Studio with a preview confirmation  
  Verify — Preserve selected variant and do not transfer a bystander's face as the shopper's identity
- [ ] **BIZ-01** Create a draft from a garment capture with suggested cutout, category, colors, tags, title and description  
  Verify — Draft remains private until staff approve. A shopper image cannot become catalog content automatically
- [ ] **BIZ-02** Manage SKU, variant, size chart, price, store stock, availability and QR or barcode  
  Verify — Scan resolves the correct merchant and variant. Duplicate SKU within the same merchant is rejected
- [ ] **BIZ-03** Create a shared-screen kiosk session with inventory lookup, scan or direct capture and clear exit  
  Verify — A shopper can decline saving. End removes photos, shortlist and history from the display
- [ ] **BIZ-04** Hand off a shortlist to mobile through a short-lived, single-use QR  
  Verify — Display the sharing scope. Default to product IDs only. Second redemption fails. Image sharing requires separate opt-in
- [ ] **BIZ-05** Track attempts, useful previews, shortlists, requested sizes, failures, costs and verified purchases  
  Verify — A retry is not a new shopper. Without checkout data, conversion displays unavailable
- [ ] **CON-01** Embed a Try On Me button in a demonstration storefront using merchant, product and variant context  
  Verify — Change color before opening. Correct garment appears. Closing restores product-page focus and cart state
- [ ] **CON-02** Import catalog CSV with preview, validation and per-row errors  
  Verify — Re-import does not duplicate SKUs. Invalid rows do not silently overwrite valid variants

## Later

- [ ] **STU-07** Compose top, trousers, outerwear, footwear and accessories using multiple references  
  Verify — Missing or conflicting references are identified. Allow single-item fallback
- [ ] **STU-08** Saree Studio accepts body, border and pallu references plus optional blouse. Support drape, jewelry and bridal styling choices  
  Verify — Review pallu direction, border continuity, zari and blouse separately. Missing detail prompts recapture or an explicit approximation
- [ ] **STU-09** Expand to kurtas, dresses, lehengas, sherwanis, half sarees, dhotis and layered garments  
  Verify — Each category passes its own evaluation before appearing as supported
- [ ] **STU-10** Size suggestions combine volunteered measurements, brand chart, fabric and fit preferences  
  Verify — Missing chart or measurement returns insufficient information. Never infer exact size from visual generation
- [ ] **ID-06** Offer optional face-shape, hair, visible proportion and current-outfit guidance when adequately framed  
  Verify — Head-only input disables body suggestions. User can clear estimates and keep entered preferences
- [ ] **ID-07** Allow private saved profiles and explicit sharing  
  Verify — A revoked or expired share shows no personal information. A profile QR never exposes the raw session identifier
- [ ] **AI-06** Plan coordinated outfits for weddings, families and groups using separate consenting profiles  
  Verify — A shared event can use the same palette without exposing private photographs between members
- [ ] **WR-04** Allow weekly planning, wear history, favorites and cost per recorded wear  
  Verify — A ₹1,200 shirt worn six times shows ₹200 per wear. Zero wears shows no ratio
- [ ] **WR-05** Generate travel packing lists, capsule wardrobes and weather-aware suggestions  
  Verify — Respect item limit, laundry and repeat preferences. Show weather source or request manual conditions
- [ ] **WR-06** Identify near duplicates and wardrobe gaps. Support restyling before purchasing  
  Verify — A user can dismiss a duplicate and understand which features matched
- [ ] **WR-07** Permit export, correction and deletion of saved items  
  Verify — Deleted garments disappear from recommendations and scheduled combinations report the missing item
- [ ] **DIS-05** Add region-specific trend evidence with source, date and season  
  Verify — A stale or absent feed changes the label to styling inspiration. No popularity claim without evidence
- [ ] **DIS-06** Save collections, invite private voting and allow revocation  
  Verify — A recipient can only see explicitly selected looks and cannot browse the wardrobe
- [ ] **BIZ-06** Route shortlisted sizes to staff for fitting-room preparation and queue updates  
  Verify — Staff can mark pending, ready, collected, unavailable or cancelled without accessing customer photos
- [ ] **BIZ-07** Generate clean catalog, lifestyle, model and promotional images  
  Verify — Compare against product reference and obtain merchant approval before publishing
- [ ] **BIZ-08** Support multiple branches, staff permissions, stock transfer and store-level reporting  
  Verify — A branch employee cannot view another branch's restricted records
- [ ] **CON-03** Provide versioned partner APIs, scoped credentials, signed webhooks, quotas and usage logs  
  Verify — Replayed event never decrements stock twice. Browser code has no server secret
- [ ] **CON-04** Synchronize inventory and prices. Recheck stock before checkout  
  Verify — Out-of-stock size blocks checkout and offers alternatives without discarding the preview
- [ ] **CON-05** Offer reusable storefront themes with merchant branding, domains, navigation, SEO and content management  
  Verify — Two stores share the application while exposing only their own branding, domains, products and settings
- [ ] **CON-06** Integrate orders, payments, cancellation, refunds, customer support and marketing preferences  
  Verify — A verified payment event completes one order. Marketing opt-out does not disable order status
- [ ] **CON-07** Support subscriptions and metered image credits with merchant budgets  
  Verify — Two concurrent requests cannot spend the final credit twice. Merchant can reconcile charges with job outcomes

## Baseline

- [ ] **B01** Landing page, mobile navigation, feature comparison, footer  
  Verify — Existing links reach the studio and attribution remains intact
- [ ] **B02** Live camera and selfie upload  
  Verify — Capture or select a photo, review, retake, and obtain guidance. Local analysis must not silently switch to cloud photo upload
- [ ] **B03** Text prompt and examples  
  Verify — Valid description returns structured advice. Short input receives a useful correction
- [ ] **B04** Structured form  
  Verify — Appearance, occasion, budget and style preferences reach the result unchanged
- [ ] **B05** Outfit decoder, text and image  
  Verify — Describe visible pieces, show adapted colors and shopping options. Handle non-clothing images without inventing garments. Explain image transmission
- [ ] **B06** Trend Radar  
  Verify — Personalization and seasonal suggestions work. Distinguish generated inspiration from sourced trends
- [ ] **B07** Results and Style DNA  
  Verify — Palette, explanations, looks, accessories, hair suggestions, shopping links, export and share remain usable
- [ ] **B08** Admin reporting  
  Verify — Authorized users can read overview, demographics where retained, styles, trends and sessions. Anonymous access is denied before external use

## Test suite

- [ ] **T01** Start with no camera permission, decline and upload two files  
  Verify — Complete review without a camera
- [ ] **T02** Cancel timer, hide tab, switch route and reopen  
  Verify — No surprise capture or lingering camera indicator
- [ ] **T03** Capture a printed word and compare source with stored orientation  
  Verify — Text reads correctly in the submitted reference
- [ ] **T04** Use one person and two shirts, retaking only shirt two  
  Verify — Both looks map to the intended shirt. Person remains unchanged
- [ ] **T05** Inspect outgoing requests before Generate and during local styling  
  Verify — No raw camera frames or references leave the browser during those steps
- [ ] **T06** Double-click Generate, simulate timeout, refresh  
  Verify — At most one provider submission for the same key. No unintended resubmission
- [ ] **T07** Simulate quota denial, malformed result, slow job and offline state  
  Verify — Clear next step. No fake completed preview or hidden charge
- [ ] **T08** End during processing, then deliver a late result  
  Verify — No old result appears. Media handles expire and tracks stop
- [ ] **T09** Attempt access from a second authorized test session in an isolated test  
  Verify — No first-session media or metadata visible
- [ ] **T10** Navigate review, comparison, export and cleanup using keyboard  
  Verify — Focus stays visible, controls labeled, status announced, reduced motion honored
- [ ] **T11** Run B01–B08 against recorded baseline  
  Verify — No unexplained regression. Existing admin exposure blocks public deployment
- [ ] **T12** Run paired model evaluation and record raw counts and spend  
  Verify — Decision based on accepted outputs, quality issues, latency and cost
- [ ] **T13** Scan a catalog variant, change stock, redeem QR twice  
  Verify — Correct item selected, stock rechecked, second redemption denied
- [ ] **T14** Test low light, multiple people, camera unplug and corrupted upload  
  Verify — Give a safe corrective action and preserve unrelated confirmed inputs

## Optional experiments

- [ ] Historical fashion concepts
- [ ] Invitation-based dress code planning
- [ ] Tailoring guidance with confirmed measurements
- [ ] Voice-first accessibility trial
- [ ] Family profile privacy and voting
- [ ] Dedicated mirror hardware pilot