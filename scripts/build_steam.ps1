param(
  [ValidateSet('dir', 'portable', 'all')]
  [string]$Target = 'dir',
  [switch]$SkipWebBuild,
  [switch]$VerifyOffline
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$DesktopDir = Join-Path $RepoRoot 'desktop'
$DistDir = Join-Path $RepoRoot 'dist'

Write-Host '=== Sky Chain Parkour :: Steam Desktop Build ===' -ForegroundColor Cyan
Write-Host "Repo root   : $RepoRoot"
Write-Host "Desktop dir : $DesktopDir"
Write-Host "Target      : $Target"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js is required on PATH to build the Steam desktop package.'
}

if (-not $SkipWebBuild) {
  Write-Host '[1/4] Building production Vite web bundle (dist/)...' -ForegroundColor Yellow
  Push-Location $RepoRoot
  try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Web build failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
} else {
  Write-Host '[1/4] Skipping web build (-SkipWebBuild); using existing dist/...' -ForegroundColor DarkGray
}

if (-not (Test-Path (Join-Path $DistDir 'index.html'))) {
  throw "dist/index.html not found at $DistDir. Run 'npm run build' first."
}

$IconIco = Join-Path $DesktopDir 'icons\icon.ico'
$IconPng = Join-Path $DesktopDir 'icons\icon.png'
if (-not (Test-Path $IconIco) -or -not (Test-Path $IconPng)) {
  Write-Host '[2/4] Generating desktop icons via scripts/generate_store_assets.mjs --icons-only...' -ForegroundColor Yellow
  Push-Location $RepoRoot
  try {
    node scripts/generate_store_assets.mjs --icons-only
    if ($LASTEXITCODE -ne 0) { throw "Icon generation failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
} else {
  Write-Host '[2/4] Desktop icons found.' -ForegroundColor Green
}

Push-Location $DesktopDir
try {
  if (-not (Test-Path (Join-Path $DesktopDir 'node_modules\electron'))) {
    Write-Host '[3/4] Installing desktop Electron dependencies...' -ForegroundColor Yellow
    npm install
    if ($LASTEXITCODE -ne 0) { throw "desktop npm install failed with exit code $LASTEXITCODE" }
  } else {
    Write-Host '[3/4] Desktop Electron dependencies already installed.' -ForegroundColor Green
  }
  if (-not (Test-Path (Join-Path $DesktopDir 'node_modules\electron\dist\electron.exe'))) {
    Write-Host '[3/4] Hydrating Electron runtime binary...' -ForegroundColor Yellow
    node node_modules/electron/install.js
    if ($LASTEXITCODE -ne 0) { throw "electron install.js failed with exit code $LASTEXITCODE" }
  }

  Write-Host "[4/4] Packaging Windows Steam desktop build ($Target)..." -ForegroundColor Yellow
  if ($Target -eq 'dir') {
    npm run pack:win-dir
  } elseif ($Target -eq 'portable') {
    npm run pack:win-portable
  } else {
    npm run pack:win-all
  }
  if ($LASTEXITCODE -ne 0) { throw "electron-builder failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}

$UnpackedDir = Join-Path $DesktopDir 'release\win-unpacked'
$ExePath = Join-Path $UnpackedDir 'Sky Chain Parkour.exe'
$BundledDist = Join-Path $UnpackedDir 'resources\web-dist'

if (-not (Test-Path $ExePath)) {
  throw "Expected desktop executable not found: $ExePath"
}

$glbCount = (Get-ChildItem -Path (Join-Path $BundledDist 'assets\models') -Filter '*.glb' -ErrorAction SilentlyContinue | Measure-Object).Count
$webpCount = (Get-ChildItem -Path (Join-Path $BundledDist 'assets\textures') -Filter '*.webp' -ErrorAction SilentlyContinue | Measure-Object).Count
$mp3Count = (Get-ChildItem -Path (Join-Path $BundledDist 'assets\audio') -Filter '*.mp3' -ErrorAction SilentlyContinue | Measure-Object).Count

Write-Host "Built executable : $ExePath" -ForegroundColor Green
Write-Host "Bundled assets   : $glbCount .glb | $webpCount .webp | $mp3Count .mp3" -ForegroundColor Green

if ($glbCount -lt 19 -or $webpCount -lt 28 -or $mp3Count -lt 3) {
  throw "Bundled web-dist asset check failed! Expected >=19 .glb, >=28 .webp, >=3 .mp3."
}

if ($VerifyOffline) {
  Write-Host '[Verify] Running live Electron offline asset & Steam graceful-degradation self-test...' -ForegroundColor Cyan
  $ReportPath = Join-Path $DesktopDir 'release\offline-verify.json'
  $proc = Start-Process -FilePath $ExePath -ArgumentList @('--verify-offline-assets', "--verify-report=$ReportPath") -PassThru -Wait
  if ($proc.ExitCode -ne 0) {
    throw "Offline verification failed with exit code $($proc.ExitCode)"
  }
  if (Test-Path $ReportPath) {
    Get-Content $ReportPath | Write-Host
  }
}

Write-Host '=== Steam Desktop Build Complete ===' -ForegroundColor Green
