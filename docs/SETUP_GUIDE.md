# Styllo - Setup guide (Windows first)

Snapshot: 2026-12-19 (original text kept; **see M9 additions at the end**). Commands are for PowerShell unless noted. This describes a **development/demo** setup, not a production deployment.

## 1. Prerequisites

- Node.js 18 or newer (`node --version`). Node 21+ is convenient for glob patterns in `node --test`.
- Git. Optional: a local MongoDB (only for Mongo-mode work), a Groq API key (only for Styllo 1.0 AI advice and optional stylist assist), Cloudflare Workers AI credentials (only for live Mirror generation).
- A modern Chromium-based browser. Camera access needs `localhost` or HTTPS.

## 2. Install

```powershell
cd D:\Karthik\Karthik\Projects\styllo

# Both packages (root script runs the two installs)
npm run install:all
# or manually:
cd client; npm install; cd ..\server; npm install; cd ..
```

## 3. Download Mirror models (needed for Auto capture, One Shot and fidelity)

```powershell
cd client
npm run setup:mirror-models
```

What it does (`client/scripts/setup-mirror-models.mjs`): downloads three pinned models (MediaPipe pose landmarker lite, MediaPipe face landmarker, Fashionpedia YOLOv8n ONNX), verifies size and hash, copies the MediaPipe and ONNX Runtime WASM files from `node_modules`, and writes `client/public/mirror-models/manifest.json`. Re-running skips files that already verify. The files are git-ignored. If it fails, Auto capture stays unavailable; manual capture still works. Read `client/public/mirror-models/README.md` for licences (the YOLOv8 base is AGPL-3.0) before redistributing.

Run it **after** `npm install` in `client/` (it copies from `node_modules`).

## 4. Environment variables

Copy the template and edit the copy. **Never commit `.env`.** The server loads `<repo root>\.env` (see `server/index.js`).

```powershell
Copy-Item .env.example .env
```

| Group | Variables | Notes |
|---|---|---|
| Core | `NODE_ENV`, `PORT` (default 3001) | `NODE_ENV=production` makes the server also serve `client/dist` and tightens admin and auth checks |
| Styllo 1.0 AI (Groq) | `GROQ_API_KEY`, `GROQ_TIMEOUT_MS`, `GROQ_FALLBACK_MODELS`; optional `GROQ_TEXT_MODEL`, `GROQ_VISION_MODEL` (code defaults, not in the template) | Without a key, analysis endpoints return 503 `AI_NOT_CONFIGURED`; the rest of the app works |
| Database | `MONGODB_URI` | Needed for Styllo 1.0 session saving and `/api/admin/stats`, and for commerce when `COMMERCE_STORE` is not `memory`. The server starts even if it cannot connect |
| Mirror provider | `MIRROR_PROVIDER` (`fixture` \| `cloudflare` \| `fashn`), `MIRROR_LIVE_ENABLED`, `MIRROR_MAX_LIVE_CALLS`, `MIRROR_TIMEOUT_MS` | Default `fixture` = sample mode, no AI, no network |
| Cloudflare | `CLOUDFLARE_ACCOUNT_ID` (32 hex), `CLOUDFLARE_API_TOKEN`, optional `CLOUDFLARE_IMAGE_MODEL` | Token needs Workers AI Read + Edit |
| FASHN (optional, unverified) | `FASHN_BASE_URL`, `FASHN_API_KEY`, `FASHN_TRYON_PATH`, `FASHN_INPUT_MAX_EDGE`, `MIRROR_COST_PER_IMAGE_INR` | Needs a thin HTTP wrapper you run yourself; see header of `server/src/services/mirror/fashnProvider.js` |
| Security | `ADMIN_TOKEN`, `CORS_ORIGINS`, `TRUST_PROXY`, `RATE_LIMIT_AI_PER_MIN`, `RATE_LIMIT_GENERAL_PER_MIN` | `ADMIN_TOKEN` unset: admin is disabled in production and loopback-only in development. `TRUST_PROXY=1` only behind exactly one reverse proxy |
| Stylist | `STYLIST_LLM` | Use `off` to disable the LLM assist. ~~(the template's "0" does **not** disable it; see MASTER_BACKLOG P1-10)~~ **M9:** `.env.example` now documents `off`. The LLM is also off when `GROQ_API_KEY` is unset |
| Accounts / commerce | `AUTH_SECRET`, `COMMERCE_STORE`, `COMMERCE_DEMO_SEED`, `SUPPLIERS_DEMO_SEED`, `COMMERCE_DRAFT_VISION`, `COMMERCE_DEMO_PASSWORD` | `AUTH_SECRET` (32+ chars) is **required in production**; in development a random per-process secret is used (restart = sign everyone out). `COMMERCE_DEMO_PASSWORD` is used only by `server/scripts/seed-demo.js` |
| Storefront (sandbox) | `STOREFRONT_PUBLIC_URL`, `STOREFRONT_CNAME_TARGET`, `STOREFRONT_HOLD_MINUTES` (default 15) | No real payments exist |
| Developer API / SDK | `DEVELOPER_KEY_SECRET` (falls back to `AUTH_SECRET`), `STYLLO_APP_URL` (default `http://localhost:5173`), `DEVELOPER_TRYON_TTL_SEC` (default 900), `DEVELOPER_PORTAL_ORIGINS` | `STYLLO_APP_URL` is used for absolute Mirror links in try-on sessions |
| Client build | `VITE_API_URL` (optional API base), `VITE_MIRROR_AUTO=false` (hide Auto capture) | Dev uses the Vite proxy so these are normally unset |

Generate a strong secret on Windows:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
```

## 5. Memory demo mode (no MongoDB, no keys)

Minimal `.env` for a full offline demo:

```
NODE_ENV=development
COMMERCE_STORE=memory
COMMERCE_DEMO_SEED=1
SUPPLIERS_DEMO_SEED=1
MIRROR_PROVIDER=fixture
MIRROR_LIVE_ENABLED=false
ADMIN_TOKEN=pick_a_long_random_string
```

Effects: demo merchants/products/stock/customer and demo supplier directory are created in memory at start; the Mirror returns the person photo flagged as a sample; all state is lost on restart. Styllo 1.0 advice and the stylist LLM assist stay off until you add `GROQ_API_KEY`. Do not enable `COMMERCE_DEMO_SEED` outside local demos.

## 6. Run the dev servers

Open two terminals.

```powershell
# Terminal 1: API on http://localhost:3001 (node --watch restarts on edits)
cd D:\Karthik\Karthik\Projects\styllo\server
npm run dev

# Terminal 2: client on http://localhost:5173 (proxies /api to 3001)
cd D:\Karthik\Karthik\Projects\styllo\client
npm run dev
```

Or from the repo root: `npm run dev:server` and `npm run dev:client`. Health check: `Invoke-RestMethod http://localhost:3001/api/health`.

If port 3001 or 5173 is in use, find the owner before changing anything, and do not stop processes you did not start:

```powershell
Get-NetTCPConnection -LocalPort 3001 -State Listen | Select-Object OwningProcess
```

Production-style run: `npm run build` (installs client dev deps and builds) then `npm start` with `NODE_ENV=production`, `AUTH_SECRET`, `ADMIN_TOKEN`, `CORS_ORIGINS` and a reachable `MONGODB_URI` set. This path has not been verified end to end; see PROJECT_STATUS.

## 7. Demo accounts

All demo records are synthetic and flagged `demo: true`.

- **Source of truth:** `server/src/services/commerce/demoSeed.js` (exports `MERCHANTS`, `DEMO_DOMAIN`, `DEMO_PASSWORD`). Four merchant owners (Charminar Heritage Wear, Hitech Menswear Co, Indira Loom & Weave, Koramangala Tailors & Co) with emails of the form `owner.<key>@demo.styllo.test`, and one customer `customer@demo.styllo.test`. Read the password constant in that file; it applies to the **in-memory dev store only**.
- **Suppliers:** the seeded supplier directory entries (`server/src/services/suppliers/demoSeed.js`) have **no account behind them**, so they cannot receive RFQs. To demo RFQ -> PO, register a real supplier account at `/suppliers/join` in a second browser profile.
- **MongoDB seeding (optional, manual):**

```powershell
cd server
node scripts/seed-demo.js --dry-run                      # describe only, writes nothing
$env:COMMERCE_DEMO_PASSWORD = "choose-a-password"        # otherwise a random one is generated and printed once
node scripts/seed-demo.js --confirm --uri="mongodb://127.0.0.1:27017/styllo_demo_test"
```

The script prints the target database name and refuses to write without `--confirm`. Do not point it at a database you care about.

## 8. Enabling Cloudflare live generation safely

Live generation sends the person and garment images to Cloudflare Workers AI and may cost money. Do it deliberately.

1. Create a Cloudflare API token with Workers AI Read + Edit only. Copy the 32-character account ID from the dashboard sidebar.
2. In `.env` set (do not paste secrets into chat or commits):
   ```
   MIRROR_PROVIDER=cloudflare
   MIRROR_LIVE_ENABLED=true
   CLOUDFLARE_ACCOUNT_ID=<32 hex>
   CLOUDFLARE_API_TOKEN=<token>
   MIRROR_MAX_LIVE_CALLS=3
   ```
   Keep `MIRROR_MAX_LIVE_CALLS` small; it is a per-server-run cap and a restart resets it.
3. Restart the server. Check `GET http://localhost:3001/api/mirror/config`: it should show `live: true`, `available: true` and `remainingLiveCalls`. A reason string explains any misconfiguration (for example wrong account ID length).
4. In `/mirror`, use approved test photos of adults who agree. The UI asks for consent before sending; the server also refuses live calls without consent bound to the provider.
5. To go back to sample mode: set `MIRROR_PROVIDER=fixture` (and/or `MIRROR_LIVE_ENABLED=false`) and restart. There is no automatic fallback between providers.
6. Never expose a live-enabled server to the internet without `ADMIN_TOKEN`, `CORS_ORIGINS`, rate limits and a budget you are willing to spend.

## 9. Verify the install

```powershell
cd server;  node --test                      # expect 1 skipped (Mongo parity)
cd ..\client; npm run test:mirror            # mirror unit tests
cd ..\client; npx vite build --outDir $env:TEMP\styllo-build-check
```

See `docs/TEST_REPORT.md` for the lead-verified numbers. Do not run servers on 3001/5173 from automated agents; use a throwaway port.


---

## 10. M9 additions (2026-12-19)

Test numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off). Evidence: `docs/M9_VALIDATION.md`.

### 10.1 Safe demo launcher (recommended for any audience)

Your own `.env` may be configured for **live paid Mirror** (a `MIRROR_PROVIDER=cloudflare` plus `MIRROR_LIVE_ENABLED=true` setup spends money per generation) and may leave `NODE_ENV`, `ADMIN_TOKEN` and `AUTH_SECRET` unset. For demos use the isolated launcher instead of `npm run dev`:

```powershell
cd D:\Karthik\Karthik\Projects\styllo
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1
```

It starts the API on port 3401 and the web app on 4401 with sample-mode settings (no AI keys, fixture Mirror, in-memory data, sandbox payments, random admin token and auth secret, unreachable Mongo URI), prints the URLs and demo logins, and stops only what it started on Ctrl+C. It refuses ports 3001, 5173, 3152, 4152, 3221, 4221. Options (`-ApiPort`, `-SpaPort`, `-LanHost`, `-SkipBuild`, `-OpenBrowser`) are in `scripts/README-demo.md`. It was syntax-checked in the documentation lane; the first real run is the parent's.

### 10.2 Admin token and `NODE_ENV`

With `ADMIN_TOKEN` unset, the admin API returns 401 unless `NODE_ENV=development` (loopback only). In production a placeholder token is rejected and a startup warning is logged. Set a long random `ADMIN_TOKEN` for `/admin` and `/analytics/platform`, and a 32+ character `AUTH_SECRET` so logins survive restarts.

### 10.3 Browser tests (Playwright, isolated stack)

```powershell
cd D:\Karthik\Karthik\Projects\styllo\e2e
npm install                      # first time; installs @playwright/test
$env:E2E_WORK_DIR = "$env:TEMP\styllo-e2e"
npx playwright test              # projects in e2e/playwright.config.js: desktop-chrome, mobile-chrome (installed Chrome) and desktop-edge
```

Defaults: API 3171, SPA 4171 (`E2E_API_PORT`, `E2E_SPA_PORT`; 3001, 5173, 3152, 4152 are refused). Global setup builds the client into the work directory, starts an isolated API (memory mode, fixture Mirror, no keys, random secrets) and a static SPA server, and stops only those. Test titles carry labels such as `[no AI]`, `[simulated camera]`, `[simulated speech]`, `[sandbox]`, `[fixture]`.

### 10.4 Disposable local MongoDB parity runs

Requires a local `mongod` (path via `MONGOD_PATH`; the harness default is `C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe`).

```powershell
cd server
node scripts/mongo-test-harness.js -- node --test        # runs the suite against a throwaway loopback replica set
```

The harness starts its own mongod on a loopback port, exports `COMMERCE_TEST_MONGO_URI` / `STYLLO_TEST_MONGO_URI` (database name contains `test`), then stops only that mongod and deletes only its own data directory. It never touches Atlas or any other URI. `--standalone`, `--port`, `--tmp` and `--keep-alive` are described in the script header.

### 10.5 Provider checks

```powershell
cd server
node scripts/smoke-providers.js                  # offline: config presence as booleans, model ids, request shapes
node scripts/smoke-providers.js --live-free      # also Groq GET /models and Cloudflare token verify (free, no generation)
# --live-paid --i-understand-this-costs makes two tiny paid Groq calls. NOT RUN in M9.
```

Output contains status and latency only, never keys or prompts. With the server running and admin access, `GET /api/admin/ai-status` gives the same Groq view.

### 10.6 Reconcile dry run (never writes)

```powershell
cd server
node scripts/reconcile-dry-run.js --demo                       # synthetic in-memory data
node scripts/reconcile-dry-run.js --fixture=path\to\data.json
node scripts/reconcile-dry-run.js --uri=mongodb://127.0.0.1:27017/styllo_test   # local test database only
```

Exit code 0 clean or warnings only, 1 discrepancies found, 2 refused or failed.

### 10.7 New environment variables (see `.env.example`)

| Variable | Meaning |
|---|---|
| `MIRROR_ANON_DAILY_PER_IP` | Per-IP daily cap on live, unattributed Mirror generations (default 5) |
| `MIRROR_REQUIRE_ATTRIBUTION` | `1` refuses live generation that is not tied to a try-on session or kiosk token |
| `DEVELOPER_TRYON_MAX_GENERATIONS` | Generations per try-on session (default 3) |
| `MIRROR_MERCHANT_HOURLY_CAP` | Live generations per merchant per hour (default 30) |
| `COMMERCE_ALLOW_MEMORY_IN_PRODUCTION` | `1` lets production run with `COMMERCE_STORE=memory` (otherwise refused) |
| `STOREFRONT_RESERVING_STALE_MS`, `STOREFRONT_TOPUP_DAILY_CAP`, `DEVELOPER_WEBHOOK_POLL_MS`, `PUBLIC_APP_URL`, `COMMERCE_DRAFT_VISION_DAILY` | Tuning and links; see `.env.example` for defaults |
| `GROQ_TEXT_MODEL` | Default is now `openai/gpt-oss-20b`; fallbacks `openai/gpt-oss-120b`, `qwen/qwen3.8-27b` |

All caps and rate limits are per process and reset on restart.

### 10.8 Kiosk staff PIN

The kiosk's staff exit needs an owner-set PIN (there is no default). An owner sets it through the merchant kiosk staff area (API: `PUT /api/kiosk/staff/exit-pin`); after 5 wrong attempts the kiosk locks until the owner unlocks it.

### 10.9 Verify the install (updated)

```powershell
cd server;  node --test                      # baseline before M9: 295 total, 294 pass, 0 fail, 1 skipped
cd ..\client; node --test "src/**/*.test.js" # baseline before M9: 247 / 247
cd ..\client; npx vite build --outDir $env:TEMP\styllo-build-check
```

No lint script is configured (not run). Final numbers: Final run (2026-12-19, re-run by the parent on the final tree): server 564 tests: in-memory 496 pass / 0 fail / 68 skipped (the Mongo-only tests); real MongoDB 8.2 via the disposable harness 564 / 564 pass; client 305 / 305; production build OK; Playwright 74 passed / 0 failed / 2 skipped (desktop + mobile Chrome, isolated local stack, no AI, sandbox payments); scripts/demo-local.ps1 started and verified (fixture Mirror, live off, stylist AI off).

## 11. M10.1 additions (2026-12-20)

### 11.1 Test command: always quote the glob

Run the server suite as:

```powershell
cd server
node --test "src/**/*.test.js"
```

Do **not** use plain `node --test` from `server/` (the commands in sections 9 and 10.9 above predate this). Plain discovery also picks up `server/test-groq.js`, a manual one-call Groq script. It now exits immediately under the test runner, but the quoted glob is the supported command. Node 21 or newer expands the glob itself (the repository runs Node v24.15.0).

### 11.2 Choose the stylist engine and store

| Variable | Values | Default |
|---|---|---|
| `STYLIST_ENGINE` | `legacy` (M9 engine) or `intelligence` (M9 engine plus the M10.1 pipeline) | `legacy` |
| `STYLIST_STORE` | `memory` or `mongo` (used by the intelligence engine) | unset: `memory` when `COMMERCE_STORE=memory`, otherwise `mongo` |

Safest first run (no model, no database, no paid provider):

```powershell
cd server
$env:STYLIST_ENGINE = "intelligence"
$env:STYLIST_STORE = "memory"
$env:STYLIST_LLM = "off"
$env:MIRROR_LIVE_ENABLED = "false"
node index.js
```

Use `$env:STYLIST_STORE = "mongo"` only with a reachable MongoDB; while it is down the stylist answers 503 `stylist_unavailable` and never falls back to memory. Rollback: set `STYLIST_ENGINE=legacy` (or remove it) and restart. Model interpretation additionally needs `GROQ_API_KEY` and `STYLIST_LLM` not `off`; it has not been verified live (see `docs/M10_1_CONVERSATION_EVALUATION.md` section 5 before enabling it for shoppers). All variables, defaults and limits: `docs/M10_1_IMPLEMENTATION.md` section 4.

### 11.3 Optional evaluation commands

```powershell
cd server
node scripts/eval-stylist-live.js --offline        # no network: 48 cases, deterministic and scripted model
# The only paid path. Not run in M10.1. Check the project .env first; it loads that file.
# node scripts/eval-stylist-live.js --live --i-understand-this-costs --max-calls 12
```

Browser suite against the intelligence engine: `$env:E2E_STYLIST_ENGINE = "intelligence"` before `npx playwright test` in `e2e/` (default is legacy).
