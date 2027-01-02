# Sky Chain Parkour (云链浮迹) — Store Release & Compliance Checklist

> **Package / App ID:** `xyz.wzdong.skychainparkour`  
> **Production Web & API Origin:** `https://play.wzdong.xyz`  
> **Privacy Policy URL:** `https://play.wzdong.xyz/privacy/`  
> **Terms of Service URL:** `https://play.wzdong.xyz/terms/`  
> **Account Deletion URL (Google Play mandatory):** `https://play.wzdong.xyz/account-deletion/`  
> **Support Email:** `support@wzdong.xyz`

---

## 1. Google Play Data Safety Form (Item-by-Item Mapping)

Use this exact matrix when filling out **App content → Data safety** in Google Play Console:

| Google Play Question / Data Type | Answer | Collected | Shared | Optional | Purpose(s) |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Does your app collect or share required user data types? | **Yes** | — | — | — | — |
| Is all user data collected encrypted in transit? | **Yes** (HTTPS / WSS TLS only; `usesCleartextTraffic="false"`) | — | — | — | — |
| Do you provide a way for users to request that their data is deleted? | **Yes** (In-app 1-click delete + `https://play.wzdong.xyz/account-deletion/`) | — | — | — | — |
| **Personal info → Email address** | Registered accounts only | Yes | No | Yes (offline & guest modes need no email) | Account management, App functionality |
| **Personal info → User IDs** | Account ID, unique nickname, friend code | Yes | No | Yes | App functionality, Account management, Leaderboards |
| **App activity → App interactions / Other user-generated content** | Nickname, public room name, leaderboard scores, moderation reports/blocklist | Yes | No | Yes | App functionality, Fraud prevention & compliance |
| **App info and performance → Crash logs / Diagnostics** | Anonymized WebGL / frame-tier diagnostics | Yes | No | No | Analytics, App functionality |
| **Device or other IDs** | Transient IP for WebSocket relay routing & DDoS rate-limiting (not persisted for tracking) | No (ephemeral routing only) | No | — | Fraud prevention & security |
| **Location / Contacts / Photos / Financial / Health / Messages** | None collected | **No** | **No** | — | — |
| **Advertising / Marketing / Third-Party Ad SDKs** | Zero ad networks, zero cross-app trackers | **No** | **No** | — | — |

### Data Retention Guarantee
- Deleting an account via **Account → Danger Zone → Delete Account** (or `/account-deletion/`) permanently deletes **100%** of personal/account records immediately (**0 personal records retained**).

---

## 2. Google Play App Access — Reviewer Test Account Guide

Google Play requires review access for sign-in gated features (Cloud Profile, Friends, Leaderboards, Public Multiplayer Lobbies):

1. In Google Play Console, go to **Policy and programs → App content → App access**.
2. Select **All or some functionality in my app is restricted**.
3. Click **Add instructions** and enter:
   - **Name:** `Store Reviewer Account (Full Access)`
   - **Username / Email:** `reviewer@wzdong.xyz`
   - **Password:** *(Retrieve from the private Final Delivery Report — NEVER commit plaintext credentials to Git!)*
   - **Additional instructions for reviewers:**
     > "Launch Sky Chain Parkour. Offline Single Player, AI Co-op, and AI Chase modes work immediately with no login. To review Account, Cloud Profile, Friends, Leaderboards, Public Lobby Browser, Quick Match, and In-App Account Deletion: tap **Account** on the main menu and sign in with the email and password above (no email OTP, SMS verification, or paywall). Please avoid deleting the shared `reviewer@wzdong.xyz` account during review; to test 1-click account deletion, create a 1-tap Guest account or register a disposable test account and use **Account → Danger Zone → Delete Account**."
4. Confirm the account works live against `https://play.wzdong.xyz/api/auth/login` immediately before submitting the production track.

---

## 3. Age Rating Questionnaire Recommendation (IARC / ESRB / PEGI)

| Questionnaire Section | Recommended Selection | Rationale |
| :--- | :--- | :--- |
| **Category** | Game (Action / Platformer / Parkour) | 3D physics climbing & cat-and-mouse chase |
| **Violence** | **None** | Stylized non-violent parkour; chase mode tags on contact with zero gore, weapons, or harm |
| **Fear / Horror** | **None** | Bright Ghibli-inspired sky vistas & floating islands |
| **Sexuality / Nudity** | **None** | Stylized clothed adventurers |
| **Language / Profanity** | **None in game content** | Automated server-side profanity filter + player block/report on nicknames & room names |
| **Controlled Substances / Gambling** | **None** | No loot boxes, no simulated gambling, no IAP |
| **Users Interact (Online)** | **Yes** (multiplayer lobbies, custom nicknames, custom room names) | Includes automated profanity filtering, 1-click report, and player blocklist |
| **Shares Location / Digital Purchases** | **No** | No GPS/location sharing; no in-app purchases |

**Expected Automated Ratings:**
- **ESRB:** Everyone (**E**) — Interactive Element: *Users Interact*
- **PEGI:** **PEGI 3** (or **PEGI 7** in regions weighting online interaction)
- **IARC Generic:** **3+**
- **USK:** **USK 0**

---

## 4. Google Play Store Listing & Asset Inventory

All generated graphics reside in `store-assets/google-play/` (zero AI-generated art; rendered from crisp programmatic vector art & real in-game WebGL captures):

| Asset | Path | Required Dimensions | Status |
| :--- | :--- | :--- | :--- |
| App Icon | `store-assets/google-play/icon-512x512.png` | 512 × 512 px (32-bit PNG) | Generated by `scripts/generate_store_assets.mjs` |
| Feature Graphic | `store-assets/google-play/feature-graphic-1024x500.png` | 1024 × 500 px (PNG/JPEG) | Generated over live 3D meadow vista |
| Mobile Landscape Screenshots (4+) | `store-assets/google-play/screenshot-mobile-01.png` .. `04.png` | 1600 × 900 px (16:9 landscape) | Captured with mobile touch emulation |

### Android Release Build & Signing Steps (Manual on Android SDK Machine)
1. Install Android SDK Command-Line Tools (`platforms;android-35`, `build-tools;35.0.0`, `platform-tools`) and set `ANDROID_HOME`.
2. Ensure JDK 17 is active (`JAVA_HOME=D:\青湾\tools\jdk-17` or equivalent Temurin 17).
3. Ensure `@capacitor/core@7`, `@capacitor/android@7`, and `@capacitor/cli@7` are installed in root `package.json`.
4. Generate an upload keystore (store securely outside Git!):
   ```powershell
   keytool -genkey -v -keystore android\upload-keystore.jks -alias skychain-upload -keyalg RSA -keysize 2048 -validity 10000
   ```
5. Copy `android/keystore.properties.example` to `android/keystore.properties` (gitignored) and populate keystore credentials.
6. Run the one-click release AAB builder:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/build_android.ps1 -Mode release
   ```
7. Upload `android/app/build/outputs/bundle/release/app-release.aab` to Google Play Internal Testing → Closed Testing → Production.

---

## 5. Steamworks Store Page, Controller Badge & SteamPipe Upload Guide

### Store Metadata Summary
- **Title:** Sky Chain Parkour / 云链浮迹
- **Primary Genre:** Action, Adventure, Casual, Indie
- **Tags:** Parkour, 3D Platformer, Co-op, Online Co-Op, Multiplayer, Stylized, Precision Platformer, Chase
- **Supported Languages:** English, Simplified Chinese (`简体中文`), Traditional Chinese (`繁體中文`), Japanese (`日本語`) — Full UI & Subtitle support
- **Controller Support Badge:** **Full Controller Support** (Xbox / PlayStation / Standard XInput Gamepad via native Gamepad API: Left Stick Move, Right Stick Camera, A/Cross Jump with short-hop Jump Cut, B/Circle Reset, L2/X Winch/Brace, LB/RB Camera Zoom, Start Pause + dynamic HUD controller glyphs)
- **Steam Features to Enable in Steamworks Partner Portal:**
  - Single-player
  - Online Co-op (2–4 players, cross-platform with Web & Android)
  - Online PvP (Cat & Mouse Chase, 2–4 players)
  - Shared/Split Screen Co-op (Local 2-player keyboard mode)
  - Steam Achievements:
    - `ACH_FIRST_SUMMIT` — *First Summit / 云巅首登*
    - `ACH_FLAWLESS_CLIMB` — *Flawless Ascent / 无失误登顶*
    - `ACH_CHASE_MASTER` — *Chase Master / 游龙追逐大师*
  - Steam Cloud (Auto-Cloud root: `%APPDATA%/Sky Chain Parkour/skychain-cloud/`, pattern `*.json`, plus optional `steamworks.js` native Cloud API)

### Steam Graphic Assets (`store-assets/steam/`)

| Asset | Path | Dimensions |
| :--- | :--- | :--- |
| Header Capsule (1x & 2x) | `store-assets/steam/header-capsule-460x215.png` / `header-capsule-920x430.png` | 460×215 / 920×430 |
| Main Capsule (1x & 2x) | `store-assets/steam/main-capsule-616x353.png` / `main-capsule-1232x706.png` | 616×353 / 1232×706 |
| Desktop Screenshots (5) | `store-assets/steam/screenshot-desktop-01.png` .. `05.png` | 1920 × 1080 (lossless PNG, 0m Meadow to 679m Sky Temple + Chase) |

### Building & Uploading a Steam Depot (SteamPipe)
1. Build the Windows unpacked desktop distribution locally:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/build_steam.ps1 -Target dir -VerifyOffline
   ```
   Output folder: `desktop/release/win-unpacked/` (contains `Sky Chain Parkour.exe` + offline `resources/web-dist/` with all 19 `.glb`, 28 `.webp`, 3 `.mp3`, Draco WASM, and compliance pages).
2. *(Optional for live Steamworks API integration)* Install `steamworks.js` inside `desktop/` (`npm install steamworks.js`) and place your real `steam_appid.txt` (from Steamworks Partner Portal) next to `Sky Chain Parkour.exe` before packaging. Without `steam_appid.txt` / `steamworks.js`, the app degrades silently to standalone local storage + cloud account sync with zero errors.
3. Configure Steamworks Depot VDF files (outside Git or in your local Steamworks SDK `tools/ContentBuilder/scripts/`):
   - **`depot_build_<DEPOT_ID>.vdf`**:
     ```vdf
     "DepotBuildConfig"
     {
       "DepotID" "<YOUR_WIN64_DEPOT_ID>"
       "ContentRoot" "C:\Users\17888\Desktop\sky-chain-parkour\desktop\release\win-unpacked"
       "FileMapping"
       {
         "LocalPath" "*"
         "DepotPath" "."
         "recursive" "1"
       }
       "FileExclusion" "*.pdb"
       "FileExclusion" "steam_appid.txt"
     }
     ```
   - **`app_build_<APP_ID>.vdf`**:
     ```vdf
     "appbuild"
     {
       "appid" "<YOUR_STEAM_APP_ID>"
       "desc" "Sky Chain Parkour v1.0.0 Windows x64"
       "buildoutput" "..\output\"
       "contentroot" "..\content\"
       "setlive" "beta"
       "depots"
       {
         "<YOUR_WIN64_DEPOT_ID>" "depot_build_<DEPOT_ID>.vdf"
       }
     }
     ```
   - Launch Option in Steamworks → Installation → General:
     - Executable: `Sky Chain Parkour.exe`
     - OS: Windows 64-bit
4. Upload with SteamCMD:
   ```powershell
   steamcmd +login <STEAM_BUILDER_ACCOUNT> +run_app_build app_build_<APP_ID>.vdf +quit
   ```

---

## 6. Remaining Manual Steps Before Public Store Submission

- [ ] Register official Steamworks AppID & Windows x64 Depot ID, configure the 3 Achievement API names (`ACH_FIRST_SUMMIT`, `ACH_FLAWLESS_CLIMB`, `ACH_CHASE_MASTER`), and upload the `desktop/release/win-unpacked/` build via SteamPipe.
- [ ] Optional: sign `Sky Chain Parkour.exe` with an EV/OV Windows Authenticode code-signing certificate for SmartScreen reputation.
- [ ] On a machine with Android SDK 35 installed, generate `android/upload-keystore.jks`, fill `android/keystore.properties`, run `scripts/build_android.ps1 -Mode release`, and enroll in Google Play App Signing.
- [ ] Complete Google Play Console Data Safety, IARC questionnaire, App Access (`reviewer@wzdong.xyz`), and upload `store-assets/google-play/*` + `app-release.aab`.
- [ ] Verify live URLs return HTTP 200 after production deploy:
  - `https://play.wzdong.xyz/`
  - `https://play.wzdong.xyz/privacy/`
  - `https://play.wzdong.xyz/terms/`
  - `https://play.wzdong.xyz/account-deletion/`
  - `https://play.wzdong.xyz/healthz`
