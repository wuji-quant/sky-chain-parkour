param(
  [ValidateSet('debug', 'release', 'sync-only')]
  [string]$Mode = 'debug',
  [switch]$SkipWebBuild
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$AndroidDir = Join-Path $RepoRoot 'android'
$DistDir = Join-Path $RepoRoot 'dist'
$AssetsPublicDir = Join-Path $AndroidDir 'app\src\main\assets\public'

Write-Host '=== Sky Chain Parkour :: Google Play Android Build ===' -ForegroundColor Cyan
Write-Host "Repo root   : $RepoRoot"
Write-Host "Android dir : $AndroidDir"
Write-Host "Build mode  : $Mode"

# 1. Detect JDK 17 (prefer env JAVA_HOME, fallback to pre-installed D:\青湾\tools\jdk-17)
$JavaHome = $env:JAVA_HOME
if (-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome 'bin\java.exe'))) {
  $FallbackJdk = 'D:\青湾\tools\jdk-17'
  if (Test-Path (Join-Path $FallbackJdk 'bin\java.exe')) {
    $JavaHome = $FallbackJdk
    $env:JAVA_HOME = $JavaHome
    $env:PATH = "$(Join-Path $JavaHome 'bin');$env:PATH"
  }
}

if ($JavaHome -and (Test-Path (Join-Path $JavaHome 'bin\java.exe'))) {
  Write-Host "[Env] JAVA_HOME = $JavaHome" -ForegroundColor Green
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $javaVerOut = & (Join-Path $JavaHome 'bin\java.exe') -version 2>&1
  $ErrorActionPreference = $prevEap
  Write-Host ("[Env] " + (($javaVerOut | Select-Object -First 1) -as [string]))
} else {
  Write-Host '[Env] WARNING: JDK 17 not found. Install Temurin JDK 17 and set JAVA_HOME.' -ForegroundColor Yellow
}

# 2. Detect Android SDK (ANDROID_HOME / ANDROID_SDK_ROOT / default AppData path)
$AndroidSdk = $env:ANDROID_HOME
if (-not $AndroidSdk) { $AndroidSdk = $env:ANDROID_SDK_ROOT }
if (-not $AndroidSdk) {
  $DefaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
  if (Test-Path $DefaultSdk) { $AndroidSdk = $DefaultSdk }
}

if ($AndroidSdk -and (Test-Path $AndroidSdk)) {
  $env:ANDROID_HOME = $AndroidSdk
  $env:ANDROID_SDK_ROOT = $AndroidSdk
  Write-Host "[Env] ANDROID_HOME = $AndroidSdk" -ForegroundColor Green
} else {
  Write-Host '[Env] Android SDK NOT detected locally (ANDROID_HOME / ANDROID_SDK_ROOT unset).' -ForegroundColor Yellow
}

# 3. Build web production bundle dist/
if (-not $SkipWebBuild) {
  Write-Host '[1/3] Building production Vite web bundle (dist/)...' -ForegroundColor Yellow
  Push-Location $RepoRoot
  try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Web build failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
} else {
  Write-Host '[1/3] Skipping web build (-SkipWebBuild); using existing dist/...' -ForegroundColor DarkGray
}

if (-not (Test-Path (Join-Path $DistDir 'index.html'))) {
  throw "dist/index.html not found at $DistDir. Run 'npm run build' first."
}

# 4. Sync dist/ into android/app/src/main/assets/public/
Write-Host '[2/3] Syncing web assets into Android Capacitor project...' -ForegroundColor Yellow
$HasCapCli = Test-Path (Join-Path $RepoRoot 'node_modules\.bin\cap.cmd')
if ($HasCapCli) {
  Push-Location $RepoRoot
  try {
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "npx cap sync android failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
} else {
  if (Test-Path $AssetsPublicDir) {
    Remove-Item -Recurse -Force $AssetsPublicDir
  }
  New-Item -ItemType Directory -Force -Path $AssetsPublicDir | Out-Null
  Copy-Item -Path (Join-Path $DistDir '*') -Destination $AssetsPublicDir -Recurse -Force
  Write-Host "Synced dist/ -> $AssetsPublicDir (direct copy; install @capacitor/cli + @capacitor/android for full 'npx cap sync android')." -ForegroundColor Cyan
}

$glbCount = (Get-ChildItem -Path (Join-Path $AssetsPublicDir 'assets\models') -Filter '*.glb' -ErrorAction SilentlyContinue | Measure-Object).Count
$webpCount = (Get-ChildItem -Path (Join-Path $AssetsPublicDir 'assets\textures') -Filter '*.webp' -ErrorAction SilentlyContinue | Measure-Object).Count
$mp3Count = (Get-ChildItem -Path (Join-Path $AssetsPublicDir 'assets\audio') -Filter '*.mp3' -ErrorAction SilentlyContinue | Measure-Object).Count
Write-Host "[Sync] Android public assets: $glbCount .glb | $webpCount .webp | $mp3Count .mp3" -ForegroundColor Green

if ($Mode -eq 'sync-only') {
  Write-Host '=== Android Sync Complete (sync-only mode) ===' -ForegroundColor Green
  exit 0
}

# 5. Verify prerequisites before invoking Gradle
$Missing = @()
if (-not $JavaHome -or -not (Test-Path (Join-Path $JavaHome 'bin\java.exe'))) {
  $Missing += 'JDK 17 (set JAVA_HOME to Temurin JDK 17)'
}
if (-not $AndroidSdk -or -not (Test-Path $AndroidSdk)) {
  $Missing += 'Android SDK + Command-Line Tools (platforms;android-35 & build-tools;35.0.0)'
}
if (-not (Test-Path (Join-Path $RepoRoot 'node_modules\@capacitor\android'))) {
  $Missing += '@capacitor/android npm dependency (run: npm install @capacitor/core@7 @capacitor/android@7 --save && npm install @capacitor/cli@7 --save-dev)'
}
if ($Mode -eq 'release' -and -not (Test-Path (Join-Path $AndroidDir 'keystore.properties'))) {
  $Missing += 'android/keystore.properties (copy android/keystore.properties.example and generate upload keystore via keytool)'
}

$WrapperJar = Join-Path $AndroidDir 'gradle\wrapper\gradle-wrapper.jar'
$HasSystemGradle = [bool](Get-Command gradle -ErrorAction SilentlyContinue)
if (-not (Test-Path $WrapperJar) -and -not $HasSystemGradle) {
  $Missing += 'Gradle 8.11.1 or android/gradle/wrapper/gradle-wrapper.jar (run: gradle wrapper --gradle-version 8.11.1 inside android/)'
}

if ($Missing.Count -gt 0) {
  Write-Host ''
  Write-Host '[3/3] Cannot run native Android Gradle compilation on this host yet. Missing prerequisites:' -ForegroundColor Yellow
  foreach ($item in $Missing) {
    Write-Host "  - $item" -ForegroundColor Red
  }
  Write-Host ''
  Write-Host 'Quick setup steps for a Windows Android build machine (JDK 17 already present):' -ForegroundColor Cyan
  Write-Host '  1. Install Android Studio OR Android Command-Line Tools into %LOCALAPPDATA%\Android\Sdk'
  Write-Host '  2. Set ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk'
  Write-Host '  3. Run: sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"'
  Write-Host '  4. Run: npm install @capacitor/core@7 @capacitor/android@7 && npm install -D @capacitor/cli@7'
  Write-Host '  5. Generate gradle wrapper jar if needed: cd android && gradle wrapper --gradle-version 8.11.1'
  Write-Host '  6. For Google Play release AAB, copy android/keystore.properties.example -> android/keystore.properties'
  Write-Host '  7. Re-run: pwsh/powershell -File scripts/build_android.ps1 -Mode debug   (or -Mode release)'
  exit 2
}

# Write local.properties (gitignored) with escaped Android SDK path
$EscapedSdk = $AndroidSdk.Replace('\', '\\')
Set-Content -Path (Join-Path $AndroidDir 'local.properties') -Value "sdk.dir=$EscapedSdk" -Encoding ASCII

$GradleTask = if ($Mode -eq 'release') { 'bundleRelease' } else { 'assembleDebug' }
Write-Host "[3/3] Running Gradle task: $GradleTask ..." -ForegroundColor Yellow
Push-Location $AndroidDir
try {
  if (Test-Path $WrapperJar) {
    & .\gradlew.bat $GradleTask
  } else {
    gradle $GradleTask
  }
  if ($LASTEXITCODE -ne 0) { throw "Gradle $GradleTask failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}

$Artifact = if ($Mode -eq 'release') {
  Join-Path $AndroidDir 'app\build\outputs\bundle\release\app-release.aab'
} else {
  Join-Path $AndroidDir 'app\build\outputs\apk\debug\app-debug.apk'
}
Write-Host "Built Android artifact: $Artifact" -ForegroundColor Green
Write-Host '=== Android Build Complete ===' -ForegroundColor Green
