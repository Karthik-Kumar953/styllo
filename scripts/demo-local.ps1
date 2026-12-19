<#
.SYNOPSIS
  Starts an isolated, SAFE, SAMPLE-MODE Styllo demo (no AI, no paid calls, sandbox payments, in-memory data).

.DESCRIPTION
  - API on -ApiPort (default 3401), SPA on -SpaPort (default 4401). Refuses 3001, 5173 and the other ports reserved
    for the developer's and the automated test stacks.
  - The API child gets an explicit environment: GROQ/Cloudflare/FASHN keys blank, MIRROR_PROVIDER=fixture,
    MIRROR_LIVE_ENABLED=false, COMMERCE_STORE=memory, demo seeds on, STYLIST_LLM=off, random ADMIN_TOKEN and
    AUTH_SECRET, an unreachable MONGODB_URI. dotenv never overrides a variable that is already set, so these values
    win over the repo-root .env. This script never reads .env.
  - The client is built with VITE_API_URL pointing at the demo API into $env:TEMP\styllo-demo-ui (outside the repo)
    and served by scripts/demo-static-server.js (SPA fallback + same-origin /api passthrough to the demo API only).
  - Ctrl+C (or closing the script) stops only the processes this script started.

  Not for real data: everything is synthetic and lost on restart.

.PARAMETER ApiPort   API port (default 3401).
.PARAMETER SpaPort   Web port (default 4401).
.PARAMETER LanHost   Optional LAN IP (for example 192.168.1.20). Makes the SPA bind to all interfaces and uses that
                     address in the QR/links so a phone on the same Wi-Fi can open them. The API already listens on all
                     interfaces. Everything is synthetic, but the demo is then reachable by your local network.
.PARAMETER SkipBuild Reuse the previous build in $env:TEMP\styllo-demo-ui (only valid for the same API address).
.PARAMETER OpenBrowser Open the SPA in the default browser when ready.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\demo-local.ps1
#>
[CmdletBinding()]
param(
  [int]$ApiPort = 3401,
  [int]$SpaPort = 4401,
  [string]$LanHost = "",
  [switch]$SkipBuild,
  [switch]$OpenBrowser
)

$ErrorActionPreference = "Stop"

# ---------- safety: ports ----------
$Reserved = @(3001, 5173, 3152, 4152, 3221, 4221)
foreach ($p in @($ApiPort, $SpaPort)) {
  if ($Reserved -contains $p) { throw "Port $p is reserved (developer or test stack). Pick another with -ApiPort / -SpaPort." }
}
if ($ApiPort -eq $SpaPort) { throw "-ApiPort and -SpaPort must differ." }

function Test-PortFree([int]$Port) {
  $l = $null
  try {
    $l = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
    $l.Start(); return $true
  } catch { return $false } finally { if ($l) { $l.Stop() } }
}
foreach ($p in @($ApiPort, $SpaPort)) {
  if (-not (Test-PortFree $p)) { throw "Port $p is already in use. Choose another port; this script never stops processes it did not start." }
}

# ---------- paths ----------
$Repo = Split-Path -Parent $PSScriptRoot
$Server = Join-Path $Repo "server"
$Client = Join-Path $Repo "client"
$Node = (Get-Command node -ErrorAction Stop).Source
$Vite = Join-Path $Client "node_modules\vite\bin\vite.js"
$StaticServer = Join-Path $PSScriptRoot "demo-static-server.js"
$SeedFile = Join-Path $Server "src\services\commerce\demoSeed.js"
if (-not (Test-Path $Vite)) { throw "client dependencies are missing. Run: cd client; npm install" }
if (-not (Test-Path (Join-Path $Server "node_modules"))) { throw "server dependencies are missing. Run: cd server; npm install" }

$Work = Join-Path $env:TEMP "styllo-demo"
$UiDir = Join-Path $env:TEMP "styllo-demo-ui"
New-Item -ItemType Directory -Force $Work | Out-Null

$HostName = if ($LanHost) { $LanHost } else { "127.0.0.1" }
if ($LanHost -and $LanHost -notmatch '^\d{1,3}(\.\d{1,3}){3}$') { throw "-LanHost must be an IPv4 address." }
$ApiUrl = "http://${HostName}:$ApiPort"
$SpaUrl = "http://${HostName}:$SpaPort"
$SpaLocal = "http://127.0.0.1:$SpaPort"

# ---------- demo constants (synthetic seed data, in-memory dev store only) ----------
$seedText = Get-Content $SeedFile -Raw
$DemoPassword = [regex]::Match($seedText, 'const DEMO_PASSWORD = "([^"]+)"').Groups[1].Value
$DemoDomain = [regex]::Match($seedText, 'const DEMO_DOMAIN = "([^"]+)"').Groups[1].Value
if (-not $DemoPassword -or -not $DemoDomain) { throw "Could not read DEMO_PASSWORD / DEMO_DOMAIN from demoSeed.js" }
$OwnerKeys = [regex]::Matches($seedText, '\{ key: "([a-z]+)", name:') | ForEach-Object { $_.Groups[1].Value }

function New-RandomHex([int]$Bytes) {
  $b = New-Object byte[] $Bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return (($b | ForEach-Object { $_.ToString("x2") }) -join "")
}
$AdminToken = New-RandomHex 24
$AuthSecret = New-RandomHex 32

# ---------- environment for children (set, spawn, restore) ----------
function Invoke-WithEnv([hashtable]$Vars, [scriptblock]$Action) {
  $saved = @{}
  foreach ($k in $Vars.Keys) {
    $saved[$k] = [Environment]::GetEnvironmentVariable($k, "Process")
    [Environment]::SetEnvironmentVariable($k, [string]$Vars[$k], "Process")
  }
  try { & $Action } finally {
    foreach ($k in $Vars.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], "Process") }
  }
}

# Blank every provider / mode key that .env or the shell could supply, then set the demo values.
$ApiEnv = @{}
foreach ($k in @(
  "GROQ_API_KEY","GROQ_TEXT_MODEL","GROQ_VISION_MODEL","GROQ_FALLBACK_MODELS","GROQ_TIMEOUT_MS",
  "CLOUDFLARE_ACCOUNT_ID","CLOUDFLARE_API_TOKEN","CLOUDFLARE_IMAGE_MODEL",
  "FASHN_BASE_URL","FASHN_API_KEY","FASHN_TRYON_PATH","FASHN_INPUT_MAX_EDGE","MIRROR_COST_PER_IMAGE_INR",
  "MIRROR_MAX_LIVE_CALLS","MIRROR_REQUIRE_ATTRIBUTION","MIRROR_ANON_DAILY_PER_IP","MIRROR_MERCHANT_HOURLY_CAP",
  "COMMERCE_DRAFT_VISION","COMMERCE_DEMO_PASSWORD","COMMERCE_ALLOW_MEMORY_IN_PRODUCTION",
  "DEVELOPER_KEY_SECRET","DEVELOPER_PORTAL_ORIGINS","DEVELOPER_WEBHOOK_ALLOW_PRIVATE","TRUST_PROXY",
  "STOREFRONT_PUBLIC_URL","STOREFRONT_CNAME_TARGET","PUBLIC_APP_URL"
)) { $ApiEnv[$k] = "" }
$Cors = "$SpaLocal"
if ($LanHost) { $Cors = "$SpaLocal,$SpaUrl" }
$ApiEnv["MIRROR_PROVIDER"] = "fixture"
$ApiEnv["MIRROR_LIVE_ENABLED"] = "false"
$ApiEnv["COMMERCE_STORE"] = "memory"
$ApiEnv["COMMERCE_DEMO_SEED"] = "1"
$ApiEnv["SUPPLIERS_DEMO_SEED"] = "1"
$ApiEnv["NODE_ENV"] = "development"
$ApiEnv["STYLIST_LLM"] = "off"
$ApiEnv["ADMIN_TOKEN"] = $AdminToken
$ApiEnv["AUTH_SECRET"] = $AuthSecret
$ApiEnv["MONGODB_URI"] = "mongodb://127.0.0.1:1/none"
$ApiEnv["CORS_ORIGINS"] = $Cors
$ApiEnv["PORT"] = [string]$ApiPort
$ApiEnv["STYLLO_APP_URL"] = $SpaUrl
# One presenter, one IP: keep the per-IP limiter out of the way of a live demo.
$ApiEnv["RATE_LIMIT_GENERAL_PER_MIN"] = "100000"
$ApiEnv["RATE_LIMIT_AI_PER_MIN"] = "100000"

$children = New-Object System.Collections.ArrayList

function Stop-Mine {
  foreach ($c in $children) {
    try {
      if ($c -and -not $c.HasExited) { & taskkill.exe /PID $c.Id /T /F | Out-Null }
    } catch { }
  }
}

try {
  # ---------- build the client against the demo API ----------
  $marker = Join-Path $UiDir ".built-for"
  $reuse = $SkipBuild -and (Test-Path $marker) -and ((Get-Content $marker -Raw).Trim() -eq $ApiUrl)
  if ($reuse) {
    Write-Host "Reusing previous client build in $UiDir"
  } else {
    Write-Host "Building the client for $ApiUrl (about a minute)..."
    $buildLog = Join-Path $Work "build.log"
    $buildErr = Join-Path $Work "build.err.log"
    Invoke-WithEnv @{ VITE_API_URL = $ApiUrl; NODE_ENV = "production" } {
      $script:build = Start-Process -FilePath $Node -ArgumentList @("`"$Vite`"", "build", "--outDir", "`"$UiDir`"", "--emptyOutDir") `
        -WorkingDirectory $Client -RedirectStandardOutput $buildLog -RedirectStandardError $buildErr -NoNewWindow -Wait -PassThru
    }
    if ($script:build.ExitCode -ne 0) { throw "Client build failed. See $buildLog and $buildErr" }
    Set-Content -Path $marker -Value $ApiUrl -Encoding ascii
  }

  # ---------- API ----------
  $apiOut = Join-Path $Work "api.log"
  $apiErr = Join-Path $Work "api.err.log"
  Invoke-WithEnv $ApiEnv {
    $script:api = Start-Process -FilePath $Node -ArgumentList @("index.js") -WorkingDirectory $Server `
      -RedirectStandardOutput $apiOut -RedirectStandardError $apiErr -WindowStyle Hidden -PassThru
  }
  [void]$children.Add($script:api)

  $ready = $false
  for ($i = 0; $i -lt 120; $i++) {
    if ($script:api.HasExited) { throw "API exited early (code $($script:api.ExitCode)). See $apiOut and $apiErr" }
    try {
      $h = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/api/health" -TimeoutSec 2
      if ($h.status -eq "ok") { $ready = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  if (-not $ready) { throw "API did not become healthy within 60 s. See $apiOut and $apiErr" }

  # ---------- SPA ----------
  $bind = if ($LanHost) { "0.0.0.0" } else { "127.0.0.1" }
  $script:spa = Start-Process -FilePath $Node -ArgumentList @("`"$StaticServer`"", "`"$UiDir`"", [string]$SpaPort, [string]$ApiPort, $bind) `
    -WorkingDirectory $Work -RedirectStandardOutput (Join-Path $Work "spa.log") -RedirectStandardError (Join-Path $Work "spa.err.log") -WindowStyle Hidden -PassThru
  [void]$children.Add($script:spa)
  Start-Sleep -Seconds 1
  if ($script:spa.HasExited) { throw "Static server exited early. See $(Join-Path $Work 'spa.err.log')" }

  # ---------- self-check: the safe configuration really is what is running ----------
  $problems = @()
  try {
    $mc = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/api/mirror/config" -TimeoutSec 5
    $prov = "$($mc.config.provider)"
    if ($prov -ne "fixture") { $problems += "Mirror provider is '$prov', expected 'fixture'" }
    if ($mc.config.live) { $problems += "Mirror live generation is ON" }
  } catch { $problems += "could not read /api/mirror/config" }
  try {
    $sc = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/api/stylist/config" -TimeoutSec 5
    if ($sc.data.llmAssist) { $problems += "Stylist LLM assist is ON" }
  } catch { $problems += "could not read /api/stylist/config" }
  if ($problems.Count -gt 0) {
    Write-Host ""
    Write-Host "SAFETY CHECK FAILED - stopping:" -ForegroundColor Red
    $problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    throw "The demo is not in the expected sample configuration."
  }

  # ---------- banner ----------
  Write-Host ""
  Write-Host "==============================================================" -ForegroundColor Yellow
  Write-Host "  SAMPLE MODE - no AI, sandbox payments" -ForegroundColor Yellow
  Write-Host "  Synthetic data, in memory. Everything resets when this stops." -ForegroundColor Yellow
  Write-Host "==============================================================" -ForegroundColor Yellow
  Write-Host ""
  Write-Host "Open        : $SpaUrl"
  Write-Host "API         : $ApiUrl   (health: $ApiUrl/api/health)"
  Write-Host "Logs / work : $Work"
  Write-Host ""
  Write-Host "Demo logins (password: $DemoPassword)"
  Write-Host "  Customer  : customer@$DemoDomain"
  foreach ($k in $OwnerKeys) { Write-Host "  Owner     : owner.$k@$DemoDomain" }
  Write-Host "  Supplier  : none seeded - register one at $SpaUrl/suppliers/join (needed for the RFQ segment)"
  Write-Host "  Admin     : token for /admin and /analytics/platform: $AdminToken  (random, this run only)"
  Write-Host ""
  Write-Host "Test cards (sandbox): 4242 4242 4242 4242 approves, 4000 0000 0000 0002 declines."
  Write-Host "Mirror shows a SAMPLE badge (the person's own photo, no AI). Stylist is rule-based (no AI)."
  if ($LanHost) { Write-Host "LAN mode: reachable at $SpaUrl from phones on the same network (synthetic data; Windows Firewall may prompt)." -ForegroundColor Yellow }
  Write-Host ""
  Write-Host "Press Ctrl+C to stop (only the processes started by this script are stopped)."

  if ($OpenBrowser) { Start-Process $SpaUrl }

  while ($true) {
    if ($script:api.HasExited) { throw "API stopped (code $($script:api.ExitCode)). See $apiErr" }
    if ($script:spa.HasExited) { throw "Static server stopped. See $(Join-Path $Work 'spa.err.log')" }
    Start-Sleep -Seconds 1
  }
}
finally {
  Write-Host ""
  Write-Host "Stopping demo processes started by this script..."
  Stop-Mine
}
