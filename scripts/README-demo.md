# Local sample-mode demo launcher (M9)

`scripts/demo-local.ps1` starts an isolated demo that cannot spend money or call an AI provider.

```powershell
cd D:\Karthik\Karthik\Projects\styllo
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1            # API :3401, web :4401
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1 -LanHost 192.168.1.20   # phone QR handoff
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1 -SkipBuild -OpenBrowser
```

| Parameter | Meaning |
|---|---|
| `-ApiPort`, `-SpaPort` | Default 3401 / 4401. Refused: 3001, 5173, 3152, 4152, 3221, 4221 |
| `-LanHost <ipv4>` | Bind the web server to all interfaces and use that address in links/QR so a phone on the same Wi-Fi can open them. Synthetic data, but reachable by your network |
| `-SkipBuild` | Reuse `%TEMP%\styllo-demo-ui` if it was built for the same API address |
| `-OpenBrowser` | Open the web address when ready |

## What it sets (child process only)

`GROQ_API_KEY=""`, `CLOUDFLARE_API_TOKEN=""` (and the other provider keys blank), `MIRROR_PROVIDER=fixture`, `MIRROR_LIVE_ENABLED=false`, `COMMERCE_STORE=memory`, `COMMERCE_DEMO_SEED=1`, `SUPPLIERS_DEMO_SEED=1`, `NODE_ENV=development`, `STYLIST_LLM=off`, random `ADMIN_TOKEN` and `AUTH_SECRET`, `MONGODB_URI=mongodb://127.0.0.1:1/none`, `CORS_ORIGINS` = the web origin. The `dotenv` loader never overrides a variable that is already set, so these win over the repo `.env`. The script never reads `.env`.

After start it queries `/api/mirror/config` and `/api/stylist/config` and **stops itself** if the provider is not `fixture`, live is on, or the stylist LLM is on. A variable that only exists in your own `.env` and is not in the list above could still load; the self-check covers the ones that matter.

## Files

- Built client: `%TEMP%\styllo-demo-ui` (outside the repo). Logs: `%TEMP%\styllo-demo\{build,api,spa}*.log`.
- `scripts/demo-static-server.js`: serves the build with SPA fallback and forwards `/api/*` to the demo API only (not `vite preview`, which would inherit the dev proxy to 3001).

## Stopping

Ctrl+C. Only the processes this script started are stopped (`taskkill /PID <own pid> /T`). Everything in memory is discarded.

## Not verified here

The launcher was syntax-checked only in the M9 documentation lane (no servers were started, per the port rules). The parent should run it once on a free port before relying on it.
