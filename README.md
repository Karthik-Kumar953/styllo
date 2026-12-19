# Styllo

An AI-assisted fashion platform for Indian shoppers and stores, by team Axiom. Styllo analyses an outfit photo or a description, suggests outfits from real store stock, holds a multi-turn stylist conversation in English, Telugu and Hindi, and shows a try-on preview in Mirror. It also gives merchants, kiosks and developers their own tools on the same catalogue.

> Status: development and demo build. It is not production-ready yet. See [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) and [docs/PRD_IMPLEMENTATION_MATRIX.md](docs/PRD_IMPLEMENTATION_MATRIX.md) for what is verified and what is still missing.

## Features

| Area | Route | What it does |
|---|---|---|
| Style analysis (Styllo 1.0) | `/analyze` | Upload, live camera, text or form input. On-device skin-tone and garment detection (MediaPipe, ONNX YOLOv8n), then AI styling advice and shopping links |
| Conversational stylist | `/stylist` | Multi-turn outfit help grounded in store stock: budgets, occasions, cities, edits to one look, try-on hand-off. English, Telugu, Hindi and Romanized input |
| Mirror | `/mirror` | Try-on preview. Sample mode by default. Live generation (Cloudflare Workers AI) only when configured and after the shopper consents |
| Marketplace | `/shop` | Browse products from participating stores, reserve in store, sandbox checkout |
| Wardrobe | `/wardrobe` | The shopper's own clothes, used by the stylist |
| Merchant tools | `/merchant`, `/merchant-store`, `/analytics` | Catalogue, inventory, reservations, a hosted storefront and analytics |
| Kiosk | `/kiosk` | In-store shared-device mode with idle wipe and a staff exit PIN |
| Suppliers and developers | `/suppliers`, `/developers` | Supplier portal, developer kit, webhooks and an embeddable try-on |

## Tech stack

- **Client:** React 18, Vite 6, Tailwind CSS, React Router 7. It is a PWA, and on-device ML runs in the browser.
- **Server:** Node.js and Express (CommonJS), Mongoose 8 (MongoDB), and an in-memory store for demos.
- **AI:** Groq (`openai/gpt-oss-20b` by default) for styling text and stylist interpretation, and Cloudflare Workers AI (FLUX.2 klein 4B) for Mirror. Both are optional: the app runs without keys in sample and rule-based modes.
- **Tests:** `node:test` for server and client, and Playwright for the browser.

## Repository layout

```
client/   React app (src/: analyzer, stylist, mirror, marketplace, merchant, kiosk, wardrobe, ...)
server/   Express API (src/routes, src/services, src/models), scripts/ (test harness, smoke checks, evaluations)
e2e/      Playwright suite with an isolated local stack (its own package.json)
scripts/  Local demo launcher (demo-local.ps1)
docs/     Architecture, API, setup, decisions, test reports, milestone records
```

## Quick start (Windows PowerShell)

Prerequisites:
- Node.js 18 or newer. Node 22+ is recommended for the test globs.
- npm and Git.
- Optional: MongoDB, a Groq API key, and Cloudflare Workers AI credentials.

1. Install the client and server dependencies:

```powershell
npm run install:all
```

2. Create your local configuration from the template, then edit `.env`. Never commit `.env`.

```powershell
Copy-Item .env.example .env
```

Every variable is documented in [.env.example](.env.example). The minimum for a key-free demo:
- `COMMERCE_STORE=memory`: in-memory data, no database.
- `MIRROR_PROVIDER=fixture`: sample try-on previews, no paid generation.
- Leave `GROQ_API_KEY` empty: the stylist uses its rule-based engine.
- `NODE_ENV=development`, or set `ADMIN_TOKEN` and `AUTH_SECRET` (32+ random characters each).

3. Optionally, download the on-device model files for Mirror and the live camera:

```powershell
cd client; npm run setup:mirror-models; cd ..
```

4. Start the API (port 3001) and the web app (port 5173) in two terminals:

```powershell
npm run dev:server
```
```powershell
npm run dev:client
```

Then open http://localhost:5173. The camera needs `localhost` or HTTPS.

### One-command sample demo

This runs an isolated demo that cannot call an AI provider or spend money: API on port 3401, web app on port 4401.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1
```

See [scripts/README-demo.md](scripts/README-demo.md) and the timed script in [docs/HACKATHON_DEMO.md](docs/HACKATHON_DEMO.md).

## Stylist engine

The stylist has two engines, chosen in `.env`:

| Setting | Behaviour |
|---|---|
| `STYLIST_ENGINE=legacy` (default) | The M9 rule-based engine, with in-memory conversations |
| `STYLIST_ENGINE=intelligence` | Adds structured interpretation (GPT-OSS-20B, with the rules as fallback), versioned looks, follow-up questions, preference proposals, and conversations that survive a refresh |

`STYLIST_STORE=memory|mongo` selects where intelligence-mode conversations are kept. To roll back, set `STYLIST_ENGINE=legacy` and restart. Details: [docs/M10_1_IMPLEMENTATION.md](docs/M10_1_IMPLEMENTATION.md) and the live evaluation in [docs/M10_1_LIVE_EVALUATION.md](docs/M10_1_LIVE_EVALUATION.md).

## Tests

Server, run from `server/`. Use the glob: plain `node --test` also finds a manual one-call Groq script, which is skipped under the test runner but is better left out.

```powershell
node --test "src/**/*.test.js"
```

Server against a disposable local MongoDB (needs `mongod` installed). Files run one at a time:

```powershell
node scripts/mongo-test-harness.js -- node --test --test-concurrency=1 "src/**/*.test.js"
```

Client, from `client/`:

```powershell
node --test "src/**/*.test.js"
```

Browser tests, from `e2e/`. They build the client and start their own isolated API and web server, with no AI keys and sandbox payments.

```powershell
npm install
```
```powershell
npx playwright test
```

Set `$env:E2E_STYLIST_ENGINE="intelligence"` to run the suite against the intelligence stylist. Latest results are in [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Production build

```powershell
npm run build
```
```powershell
npm start
```

`npm run build` builds the client into `client/dist`, and `npm start` runs the API. Production needs `ADMIN_TOKEN`, `AUTH_SECRET` and `MONGODB_URI` (the memory store is refused in production) and HTTPS for the camera. See [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md).

## Privacy and safety

- API keys stay on the server and are never sent to the browser.
- Live Mirror generation is off unless enabled, and every generation needs the shopper's consent. Chat never starts a generation or a purchase.
- Photos, image data, precise location and credentials are not stored in conversations or browser storage. Kiosk mode wipes shopper data after inactivity.
- Payments are sandbox only in this build.

## Documentation

| Document | Contents |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture; stylist detail in [M10_1_ARCHITECTURE.md](docs/M10_1_ARCHITECTURE.md) |
| [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) | REST endpoints |
| [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) | Full setup and configuration |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture decision records |
| [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) | Milestone status |
| [docs/PRD_IMPLEMENTATION_MATRIX.md](docs/PRD_IMPLEMENTATION_MATRIX.md) | Every PRD requirement versus the code |
| [docs/Styllo-2.0-PRD.md](docs/Styllo-2.0-PRD.md) | Product requirements |
| [docs/M10_2_LANGGRAPH_READINESS.md](docs/M10_2_LANGGRAPH_READINESS.md) | Next step for the stylist architecture |

## Team

Built by team Axiom.
