# Styllo - Hackathon demo script (M9, 6-8 minutes, sample mode)

M9 (2026-12-19). This is the current script. The earlier pre-M9 script is kept unchanged at the end of this file for reference; where they differ, this section wins. Final test numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off).

**Sample mode means:** no AI provider is called, Mirror shows the person's own photo labelled SAMPLE, payments are sandbox only, all data is synthetic and held in memory. Say so out loud at the start. Everything in this script was exercised by the Playwright journeys or the lane reports in `docs/M9_VALIDATION.md`; the launcher itself and the phone steps were not run by the documentation lane.

## 0. Pre-flight (not timed, 10 minutes before)

1. **Never demo from your normal `.env`.** It may have live paid Mirror switched on. Use the launcher:
   ```powershell
   cd D:\Karthik\Karthik\Projects\styllo
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1 -LanHost <your-laptop-LAN-IP> -OpenBrowser
   ```
   Without `-LanHost` it binds to 127.0.0.1 only; the phone QR step then needs the second-laptop-tab fallback. The banner must read **SAMPLE MODE - no AI, sandbox payments**. If the launcher prints "SAFETY CHECK FAILED", stop and do not demo.
2. Open `<web>/api/health` (through the web address) and confirm `ok`. Do **not** edit or restart anything during the demo: memory is lost on restart.
3. Windows: **A** owner (sign in as `owner.charminar@<domain>` from the launcher banner; Hyderabad stores), **B** shopper in a private window (`customer@<domain>`), **C** your phone on the same Wi-Fi. The launcher prints the password; keep it off slides.
4. Owner sets the kiosk **exit PIN** once (merchant kiosk staff area). Choose any PIN you will remember; there is no default and 5 wrong tries lock the kiosk.
5. Keep two **consented adult** photos ready (a head-to-waist portrait and a flat garment photo). Optional: the product's own photo is preloaded as the garment, so the portrait is the only must-have.
6. Optional segments need prep: create and publish a storefront in `/merchant-store` (sandbox checkout); register a supplier in a third profile at `/suppliers/join` (seeded suppliers cannot receive RFQs).
7. Record a screen capture of one full rehearsal now; it is your offline fallback (section 3).

## 1. Timed journey

| Time | Where | Do | Say |
|---|---|---|---|
| 0:00 to 0:30 | Window B `/` | Show the landing page; point at the nav (Shop, Stylist, Mirror, Wardrobe, Sign in) | "Styllo helps a shopper decide, and helps the store sell. Today runs in sample mode: no AI and no real payments." |
| 0:30 to 1:15 | Window A `/merchant/inventory`, `/merchant/products` | Show stock per store. Do a small **stock-in** and show it appear on the ledger. Open one product | "Stock is a ledger and never goes below zero. Demo data is labelled." |
| 1:15 to 2:15 | Window B `/shop` then a product | Search a product, open it, press its **try-on** action. Mirror opens naming the product and **pre-loads the product's own photo as the garment** (it does not generate by itself). Add the portrait, confirm, tick consent, press **Create sample preview** | "Photos stay in the tab until I press the button. Sample mode returns my own photo, flagged SAMPLE, with no AI. Live generation exists but is off here." |
| 2:15 to 3:45 | Window B `/stylist` | Type: `Traditional Hyderabad wedding under 5000`. Expect two complete looks from Hyderabad stores. Then: `Actually it's a daytime event` (wedding is kept). Then: `cheaper`. Then: `try the second one` (it asks to confirm; press **Cancel**: nothing happens). Optional: `is shirt ke saath black pant dikhao` after a shirt look | "Budget, stock and stores come from the catalog by code. The reply says when AI was not used. Nothing is reserved or paid from chat; I must confirm." |
| 3:45 to 5:15 | Window A `/kiosk` then `/kiosk/run` | Start the kiosk for a Hyderabad store. Browse, add 2 items to the shortlist, press share: a **single-use QR** (10 minutes). Scan with phone C. Try the same code again: it fails. Press the kiosk Exit: it asks for the **staff PIN** | "A shared screen: the QR carries product ids only, the shortlist wipes on done or idle, and a shopper cannot stop the kiosk without the PIN." |
| 5:15 to 6:00 | Phone C (or window B) | On the phone, open one shared product, choose size and store, **Reserve for collection**. Open `/shop/reservations` | "An atomic 24-hour hold on real stock. It names the product and the store." |
| 6:00 to 7:15 | Window A `/merchant/reservations`, `/merchant/inventory`, `/analytics/merchant` | Find the reservation: shows the **customer's display name, not their email**. Confirm, Ready, Collected. Show the ledger movement and the analytics dashboard | "Every number is from recorded events. If there is no data it says so; I will not quote conversion rates." |
| 7:15 to 8:00 (optional) | Window B `/store/<slug>` | Add to cart, check out with test card `4242 4242 4242 4242` (any future expiry, any 3 digits); show the invoice. Optionally the decline card `4000 0000 0000 0002` | "Sandbox only. No real card is ever accepted." |
| Optional (+1:15) | Windows A and C `/suppliers/*` | RFQ, quote, owner approves the purchase request, PO sent, supplier accepts | "Nothing is placed externally; each step is a click by a signed-in person." Least rehearsed in the browser: do it once beforehand |

Close: "Sample mode today; every paid or AI path is behind a consent screen, a cap and credits, and none was run for this demo."

## 2. If something goes wrong

| Problem | Fallback |
|---|---|
| Launcher refuses a port or says SAFETY CHECK FAILED | Use `-ApiPort`/`-SpaPort` with free ports (never 3001/5173). If the safety check fails, do not demo; show the recording |
| Phone cannot open the QR link | Open the handoff link in a second laptop tab; the second open must fail. Or restart the launcher with `-LanHost` and allow the Windows Firewall prompt |
| Stylist gives a thin answer | It is catalog-limited on purpose (for example no office shirt-plus-trousers pair under 3,000). It says why; read that line out |
| Server restarted | Memory is empty: sign in again, recreate the reservation, storefront and supplier |
| Reservation not visible to the owner | You reserved a different merchant's product; sign in as that owner |
| Admin or platform analytics asks for a token | The launcher banner prints a random admin token for this run |
| Camera blocked | Mirror accepts **Choose file**; this is the primary path in the script |
| Anything wedges | Hard refresh; the app keeps no photos |

## 3. Offline fallback (no network, no laptop services, or a dead demo)

- Play the **pre-recorded rehearsal video** or step through screenshots: landing; inventory ledger; Mirror with the product named and the SAMPLE badge; stylist wedding looks; kiosk shortlist and QR; reservation list; merchant reservation (display name only); analytics; sandbox invoice.
- **Limits, to say aloud:** the recording shows a previous run, not live software; screenshots show sample mode only; nothing in it demonstrates real AI quality, real payments, or a real phone install.
- The app itself works offline only for the app shell (installable web app, Chrome): an offline notice appears and API calls fail. Do not promise offline shopping.
- Styllo 1.0 advice, the outfit decoder and trend radar need a Groq key and network; they show a clear "AI unavailable" message in sample mode. Do not present them live from the launcher.

## 4. What NOT to claim

- **Not production-ready.** A prototype with a local-database parity result, not a production deployment. No Atlas run, no multi-instance run, no load test.
- **No AI quality claim.** Live Groq output quality and Groq vision were **not run**; Cloudflare generation was **not run in M9** (verified earlier by the user only); FASHN is unverified and unavailable. Sample mode is the person's own photo.
- **No payment claim.** Two sandbox test cards only; no real settlement, tax invoice or PSP.
- **No device claim.** Microphone and speech, physical camera, PWA install on a phone and QR scanning on a physical phone are covered only by simulated or desktop Chrome checks unless you complete the checklist below.
- No accuracy, conversion, revenue or "AI try-on realism" numbers. All catalog, stock and analytics are synthetic and from this session.
- No security or privacy certification. There was an internal review with fixes; rate limits and caps are per process; supplier signup has no email verification.
- Do not say the stylist is an "AI agent" or uses LangGraph: it is deterministic rules, with an optional validated Groq rewrite that is off in this demo.
- Do not say fidelity checks are validated on real photo sets; they are uncalibrated heuristics that refuse when unsure.

## 5. Real-device checklist (not verifiable by automation; tick before claiming)

| Check | How | Done |
|---|---|---|
| Microphone: English, Telugu, Hindi dictation lands in the editable box and is not sent until Send | Chrome on a phone, `/stylist`, mic button | [ ] |
| Camera: permission prompt appears only after the explicit start action; front and back camera switch; denial shows the message and file fallback | Phone, `/mirror` and `/analyze` live capture | [ ] |
| PWA install: install prompt or "Add to Home screen", icon, standalone launch | Android Chrome (and iOS Safari if you will show it) | [ ] |
| PWA offline: open once online, switch to airplane mode, reopen: shell loads and the offline banner shows above the tab bar | Phone | [ ] |
| Phone QR scan: scan the kiosk QR with the stock camera app, product list opens, second open fails | Phone on the same Wi-Fi as the launcher `-LanHost` address | [ ] |
| Kiosk PIN on the real kiosk screen (touch, on-screen keyboard) | Tablet or touch laptop | [ ] |
| Real merchant catalog import (CSV) with a real shop's file | Merchant console | [ ] |
| Live Mirror generation on an approved photo pair (**costs money**; needs your explicit decision) | Only with your own `.env`, cap set low | [ ] |

---

# Archive: pre-M9 script (kept for reference, superseded where it differs)

# Styllo - Hackathon demo script (6-8 minutes, memory / sample mode)

Snapshot: 2026-12-19. This script uses only what runs with **no database and no paid provider**: `COMMERCE_STORE=memory`, `COMMERCE_DEMO_SEED=1`, `MIRROR_PROVIDER=fixture`. The only optional key is `GROQ_API_KEY` (for Styllo 1.0 AI advice). Setup steps are in `docs/SETUP_GUIDE.md`. URLs assume the client at `http://localhost:5173`.

## 0. Pre-flight (do this before the audience arrives; not timed)

1. Start API and client (SETUP_GUIDE section 6). Confirm `http://localhost:5173/api/health` returns `ok`.
2. **Memory mode forgets everything on restart.** Do all pre-staging after the final server start, and do not edit server files during the demo (`node --watch` restarts and wipes state).
3. Use two browser windows so you never have to sign out: **Window A** normal (customer, then shopper features), **Window B** a private/incognito window or second profile (merchant owner). Add a **Window C / second profile** for the supplier. Role switching in one window is possible via `/login` but costs time.
4. Demo accounts: emails and the password constant are in `server/src/services/commerce/demoSeed.js` (customer `customer@demo.styllo.test`; owners `owner.<charminar|hitech|indira|koramangala>@demo.styllo.test`). Keep that file open in a private tab; do not put the password on slides.
5. Prepare two **consented** adult photos (a head-to-waist portrait and a flat shirt) as files on the desktop. Do not use anyone's private photos.
6. **Pre-stage the supplier** (2 min, off-stage): in Window C open `/suppliers/join`, register a supplier (for example type "Garment manufacturer"), then in `/suppliers/catalog` add one garment item. Seeded demo suppliers have no account behind them and **cannot receive RFQs**.
7. **Pre-stage the storefront slug** if short on time: in Window B sign in as an owner, open `/merchant-store`, create a storefront (3+ lowercase letters/numbers/hyphens), then publish. Otherwise do it live in section 4.
8. For the QR handoff to work on a phone, open the kiosk through the laptop's LAN address (`http://<LAN-IP>:5173/kiosk`; start Vite with `npm run dev -- --host`) so the QR encodes an address the phone can reach, and put the phone on the same Wi-Fi. If that is not possible, redeem the handoff in a second laptop tab: the QR encodes `<origin>/kiosk/handoff/<token>`.
9. Optional: set `GROQ_API_KEY` in `.env` before starting if you want the Styllo 1.0 advice step to work live.

## 1. Shopper (about 2:45)

| Time | URL | Do | Say |
|---|---|---|---|
| 0:00 | `/` | Show landing, press the primary call-to-action (goes to `/analyze`) | "Styllo 1.0 gave colour and style advice. We kept it and added a commerce platform around it." |
| 0:20 | `/analyze` | Click **Style Form**, fill the short form, submit. (If no Groq key: click **Upload Photo** instead, choose a consented selfie, and stop after the on-device tone result) | "Skin tone is analysed on the device. Only the detected tone is sent for advice." Do not claim accuracy percentages |
| 0:50 | `/mirror` | Click **Choose file** for the person, confirm; **Choose file** for the shirt, confirm; on the pair review click **Create sample preview** | "Mirror keeps photos in the tab until you press the button. This is **sample mode**: no AI runs and the result is labelled a sample." |
| 1:20 | `/stylist` | Type "office look under 3000 rupees" and send; open the outfit card. Optionally try a Hindi message | "Budget and stock are enforced by code from the catalog, not by an AI." Click **try on** to show it hands off to Mirror, and show that Mirror now names the chosen product (the shopper still photographs the garment) |
| 1:50 | `/login` then `/shop` | Sign in as the demo customer. Search a product, open it, choose a size and store, click **Reserve for collection** | "Atomic hold on real stock for 24 hours, idempotent." Open `/shop/reservations` to show it |
| 2:20 | `/wardrobe/add` then `/wardrobe` | Add one item with a photo (colour is suggested, you confirm), then open `/wardrobe/insights` | "Cost per wear and duplicates are computed from recorded wears only. Export and delete are in `/wardrobe/privacy`." |

## 2. Merchant (about 2:15)

Switch to **Window B**, sign in at `/login` as one owner (the one whose product you reserved; reservations show for the matching merchant).

| Time | URL | Do | Say |
|---|---|---|---|
| 2:45 | `/merchant/products` | Show catalog with "Demo data" labels, open one product | "Everything demo is labelled. We never invent stock." |
| 3:05 | `/merchant/reservations` | Find the customer's reservation, set **Confirmed**, then **Ready** | Stock moves are on the inventory ledger: show `/merchant/inventory` (never below zero) |
| 3:25 | `/kiosk` | Start the kiosk for a store (**Start kiosk for this store**) | "The kiosk device holds a token for one store only. It cannot read customers." |
| 3:40 | `/kiosk/run` | Browse, open a product, add 2 items to the shortlist, press share to show the **single-use QR** (10 minutes); scan on the phone or open the link in another tab; try opening it a second time (it fails). Request a trial room for one item | "Shared screen: shortlist wipes when you press done or after idle. The QR carries product IDs only." |
| 4:10 | `/merchant/trial-requests` | Mark the request **Ready** | "No customer data exists on a trial request." |
| 4:25 | `/analytics/merchant` | Show the dashboard | "Every figure is computed from recorded events. Where there is no data it says so." Do not mention conversion rates |
| 4:45 | `/store/<slug>` | Open the published storefront, add to cart, checkout, on payment enter test card `4242 4242 4242 4242` (any future expiry, any 3 digits); show the invoice. Optionally show decline with `4000 0000 0000 0002` | "**Sandbox only.** No real card is ever accepted; other numbers are rejected." |

## 3. Supplier RFQ to purchase order (about 1:15)

| Time | Window | URL | Do |
|---|---|---|---|
| 5:00 | B (owner) | `/suppliers/rfqs/new` | Create an RFQ (garment), pick your pre-staged supplier |
| 5:20 | C (supplier) | `/suppliers/inbox` | Open the request, submit a quote with price tiers |
| 5:40 | B | `/suppliers/rfqs` -> the RFQ | Open the comparison, create a purchase request from the quote; open `/suppliers/requests` and **Approve** (owner) |
| 6:00 | B | `/suppliers/orders` | Create the purchase order from the approved request and **Send** |
| 6:10 | C | `/suppliers/orders` | Accept, then move to in production (and tick a milestone) |

Say: "Nothing is placed externally. Every state change is a click by a signed-in user, and the PO is built from an approved request." This section is the **least rehearsed UI** (not browser-walked); do it once beforehand.

## 4. Developer SDK demo store (about 1:00)

| Time | URL | Do | Say |
|---|---|---|---|
| 6:30 | `/developers/keys` (Window B, owner) | Create a **publishable** key, add allowed origin `http://localhost:5173` (or the LAN origin you are using); copy the key shown once | "Publishable keys are browser-safe; secret keys are server-only and rejected from browsers." |
| 6:45 | `/sdk/demo-store.html` | Paste the key, **Save**, pick a sample product, click **Try it on**; point at the SDK event log (`ready`, `session`, `open`) | "One script tag; the camera and consent stay inside Styllo Mirror." |
| 7:10 | `/developers/webhooks` (optional) | Add an endpoint and press test only if you have a reachable https receiver. Otherwise skip | Webhooks are signed (HMAC-SHA256 with a timestamp) |
| 7:20 | wrap | | Close with the architecture slide: on-device ML, consent gates, memory/Mongo repositories |

## Fallbacks

| Problem | Fallback |
|---|---|
| No Groq key or Groq slow | Skip the advice step; show the on-device tone step and the stylist (rule-based, works without a key); say AI advice needs a key |
| Camera blocked / no webcam | Mirror and wardrobe accept **Choose file**; this is the primary path in the script anyway |
| Mirror models not downloaded | Manual capture and sample preview do not need them; skip Auto/One Shot or run `npm run setup:mirror-models` beforehand |
| Server restarted mid-demo | Memory state is gone: re-register/reseed (demo seed returns automatically); you must recreate the storefront, key, supplier and reservation |
| Phone cannot reach the QR link | Open the handoff link in a second laptop tab (see pre-flight 8); the second open must fail |
| Reservation not visible to the merchant | You reserved from a different merchant than the owner you signed in as; switch owner or reserve again |
| Platform dashboard asked for admin token | `/analytics/platform` needs `ADMIN_TOKEN`; show only `/analytics/merchant` if unsure |
| Anything wedges | Hard refresh; the SPA keeps no photos, and Mirror clears itself after 2 minutes idle |

## What NOT to claim

- **Not production-ready.** It is a prototype verified in memory mode. Mongo repositories are untested against a real database.
- No "AI try-on" in this demo: sample mode returns the person's own photo flagged as a sample. Live Cloudflare generation was verified earlier by the user outside automated tests; FASHN is unverified and unavailable.
- No real payments, no real card handling, no real settlement. Sandbox, two test cards only.
- No accuracy, conversion or revenue numbers; analytics show only recorded events from this session. All catalog/stock data is synthetic ("Demo data").
- Do not claim the SDK/kiosk/stylist "try on" loads the product photo as the garment automatically (Mirror only names and shows the product; the shopper photographs the garment).
- Do not claim security or privacy certification. Independent security review (R-SEC) is pending; rate limits are in-memory; supplier signup has no email verification; the kiosk "Staff" exit needs no credential.
- Do not claim face-restore or fidelity checks are validated on real photo sets; they are uncalibrated heuristics that refuse when unsure.
- Wardrobe, suppliers and analytics UIs have not been browser-walked end to end; avoid improvising off the script there.
