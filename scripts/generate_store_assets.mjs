#!/usr/bin/env node
/**
 * Sky Chain Parkour (云链浮迹) — Automated Store Visuals, Icons & Screenshot Generator.
 *
 * Captures real high-resolution WebGL gameplay vistas from the built `dist/` bundle
 * and composites crisp, lossless programmatic SVG/HTML graphics (zero AI models):
 *   - desktop/icons/icon.png (512x512) & desktop/icons/icon.ico (multi-size Windows ICO)
 *   - android/app/src/main/res/mipmap-* launcher PNGs & drawable/splash.png
 *   - store-assets/google-play/icon-512x512.png
 *   - store-assets/google-play/feature-graphic-1024x500.png
 *   - store-assets/google-play/screenshot-mobile-01.png .. 04.png (1600x900)
 *   - store-assets/steam/header-capsule-460x215.png & header-capsule-920x430.png
 *   - store-assets/steam/main-capsule-616x353.png & main-capsule-1232x706.png
 *   - store-assets/steam/screenshot-desktop-01.png .. 05.png (1920x1080)
 *
 * Usage:
 *   node scripts/generate_store_assets.mjs              # Full pipeline (icons + screenshots + capsules)
 *   node scripts/generate_store_assets.mjs --icons-only # Fast icon-only generation (no dist/ required)
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const STORE_GP_DIR = path.join(REPO_ROOT, 'store-assets', 'google-play');
const STORE_STEAM_DIR = path.join(REPO_ROOT, 'store-assets', 'steam');
const DESKTOP_ICONS_DIR = path.join(REPO_ROOT, 'desktop', 'icons');
const ANDROID_RES_DIR = path.join(REPO_ROOT, 'android', 'app', 'src', 'main', 'res');

const ICONS_ONLY = process.argv.includes('--icons-only');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Encodes one or more PNG buffers into a valid Windows multi-size .ico file
 * (PNG-in-ICO specification, lossless 32-bit RGBA supported by Windows Vista+).
 */
function encodePngsToIco(entries) {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  let offset = headerSize;
  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Icon type
  header.writeUInt16LE(count, 4);

  entries.forEach((entry, idx) => {
    const pos = 6 + idx * 16;
    const dim = entry.size >= 256 ? 0 : entry.size;
    header.writeUInt8(dim, pos); // Width
    header.writeUInt8(dim, pos + 1); // Height
    header.writeUInt8(0, pos + 2); // Color palette
    header.writeUInt8(0, pos + 3); // Reserved
    header.writeUInt16LE(1, pos + 4); // Color planes
    header.writeUInt16LE(32, pos + 6); // Bits per pixel
    header.writeUInt32LE(entry.png.length, pos + 8); // Image size
    header.writeUInt32LE(offset, pos + 12); // Image offset
    offset += entry.png.length;
  });

  return Buffer.concat([header, ...entries.map((e) => e.png)]);
}

/**
 * Finds an installed Chromium/Chrome/Edge executable on the host.
 */
function findBrowserExecutable() {
  const envExe = process.env.CHROME_PATH || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (envExe && fs.existsSync(envExe)) return envExe;

  const candidates = [];

  // Prefer ms-playwright bundled Chromium if present
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const pwDir = path.join(localAppData, 'ms-playwright');
  if (fs.existsSync(pwDir)) {
    const entries = fs.readdirSync(pwDir).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const dir of entries) {
      for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
        const full = path.join(pwDir, dir, rel);
        if (fs.existsSync(full)) candidates.push(full);
      }
    }
  }

  candidates.push(
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome'
  );

  for (const exe of candidates) {
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error('No Chromium, Chrome, or Edge browser executable found. Set CHROME_PATH or install Playwright.');
}

/**
 * Minimal zero-dependency Chrome DevTools Protocol (CDP) controller using Node 24 native WebSocket.
 */
class CdpBrowser {
  constructor(proc, ws, userDataDir) {
    this.proc = proc;
    this.ws = ws;
    this.userDataDir = userDataDir;
    this.nextId = 1;
    this.pending = new Map();
    this.loadWaiters = [];

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`CDP ${msg.error.message || JSON.stringify(msg.error)}`));
        else resolve(msg.result);
      } else if (msg.method === 'Page.loadEventFired') {
        const waiters = this.loadWaiters.splice(0);
        for (const fn of waiters) fn();
      }
    });
  }

  static async launch({ softwareGl = false } = {}) {
    const exe = findBrowserExecutable();
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'skychain-assets-cdp-'));
    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
      '--hide-scrollbars',
      '--mute-audio',
      '--window-size=1920,1080',
      ...(softwareGl ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-gl=angle']),
      'about:blank',
    ];

    const proc = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const browserWsUrl = await new Promise((resolve, reject) => {
      let stderrBuf = '';
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for DevTools endpoint.\n${stderrBuf}`)), 20000);
      proc.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
        const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
      proc.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited prematurely (${code}).\n${stderrBuf}`));
      });
    });

    const parsed = new URL(browserWsUrl);
    const listRes = await fetch(`http://${parsed.host}/json/list`);
    const targets = await listRes.json();
    let pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!pageTarget) {
      const createRes = await fetch(`http://${parsed.host}/json/new?about:blank`, { method: 'PUT' });
      pageTarget = await createRes.json();
    }

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (err) => reject(new Error(`CDP WS open failed: ${err.message || err}`)), { once: true });
    });

    const browser = new CdpBrowser(proc, ws, userDataDir);
    await browser.send('Page.enable');
    await browser.send('Runtime.enable');
    return browser;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async setViewport({ width, height, deviceScaleFactor = 1, mobile = false, hasTouch = false }) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile,
      screenWidth: width,
      screenHeight: height,
      screenOrientation: { type: 'landscapePrimary', angle: 90 },
    });
    await this.send('Emulation.setTouchEmulationEnabled', {
      enabled: hasTouch,
      ...(hasTouch ? { maxTouchPoints: 5 } : {}),
    });
    if (mobile) {
      await this.send('Emulation.setUserAgentOverride', {
        userAgent:
          'Mozilla/5.0 (Linux; Android 15; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
      });
    } else {
      await this.send('Emulation.setUserAgentOverride', {
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
      });
    }
  }

  async goto(url) {
    const loaded = new Promise((resolve) => {
      const timer = setTimeout(resolve, 15000);
      this.loadWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    await this.send('Page.navigate', { url });
    await loaded;
  }

  async setHtml(html) {
    const { frameTree } = await this.send('Page.getFrameTree');
    await this.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
    await sleep(160);
  }

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'Runtime.evaluate exception');
    }
    return res.result?.value;
  }

  async screenshot({ omitBackground = false } = {}) {
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      ...(omitBackground ? {} : {}),
    });
    return Buffer.from(data, 'base64');
  }

  async close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    try {
      this.proc.kill();
    } catch {
      // ignore
    }
    await sleep(250);
    try {
      fs.rmSync(this.userDataDir, { recursive: true, force: true });
    } catch {
      // ignore Windows temp cleanup lock
    }
  }
}

/**
 * Starts a clean static HTTP server for `dist/` on 127.0.0.1:0.
 */
function startStaticDistServer(distDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(reqUrl.pathname);
      const rel = path.posix.normalize(pathname).replace(/^\/+/, '');
      let fullPath = path.resolve(distDir, rel);
      if (!fullPath.startsWith(distDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()) {
        fullPath = path.join(fullPath, 'index.html');
      }
      if (!fs.existsSync(fullPath)) {
        if (!path.extname(rel)) {
          fullPath = path.join(distDir, 'index.html');
        } else {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

/**
 * Crisp programmatic SVG brand icon: Celestial Sky Temple crest, floating jade island,
 * golden twin-chain arc, and warm sunburst sky. Zero external fonts or AI assets.
 */
function buildMasterIconHtml({ round = false, foregroundOnly = false } = {}) {
  const bg = foregroundOnly
    ? 'background: transparent;'
    : `background: radial-gradient(circle at 50% 24%, #3c5479 0%, #1b2438 56%, #0f1420 100%);`;
  const clip = round ? 'border-radius: 50%; overflow: hidden;' : 'border-radius: 0;';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; }
  .frame { width: 100%; height: 100%; display: grid; place-items: center; ${bg} ${clip} }
  svg { width: 100%; height: 100%; display: block; }
</style>
</head>
<body>
  <div class="frame">
    <svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="skyGlow" cx="50%" cy="28%" r="65%">
          <stop offset="0%" stop-color="#ffe8a8" stop-opacity="0.92"/>
          <stop offset="36%" stop-color="#6fa6c7" stop-opacity="0.48"/>
          <stop offset="100%" stop-color="#121827" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="gold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fff4cc"/>
          <stop offset="48%" stop-color="#ffda93"/>
          <stop offset="100%" stop-color="#d4933a"/>
        </linearGradient>
        <linearGradient id="jade" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#8be2b6"/>
          <stop offset="100%" stop-color="#2c7a62"/>
        </linearGradient>
        <linearGradient id="rock" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#5d687b"/>
          <stop offset="100%" stop-color="#242b3c"/>
        </linearGradient>
        <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="7" result="blur"/>
          <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>

      ${foregroundOnly ? '' : `
      <rect width="512" height="512" fill="url(#skyGlow)"/>
      <!-- Atmospheric cloud bands -->
      <ellipse cx="110" cy="368" rx="145" ry="34" fill="#d9e8f2" opacity="0.16"/>
      <ellipse cx="408" cy="348" rx="150" ry="38" fill="#ffe7b8" opacity="0.16"/>
      <ellipse cx="256" cy="436" rx="220" ry="44" fill="#9bc0d9" opacity="0.14"/>
      <!-- Outer ceremonial golden ring -->
      <circle cx="256" cy="256" r="222" fill="none" stroke="url(#gold)" stroke-width="4" opacity="0.34"/>
      <circle cx="256" cy="256" r="206" fill="none" stroke="#ffda93" stroke-width="1.5" stroke-dasharray="10 12" opacity="0.28"/>
      `}

      <!-- Sun halo behind summit temple -->
      <circle cx="256" cy="184" r="96" fill="#ffdf96" opacity="0.22" filter="url(#glow)"/>
      <circle cx="256" cy="184" r="64" fill="url(#gold)" opacity="0.92"/>
      <circle cx="256" cy="184" r="50" fill="#fff7dd" opacity="0.42"/>

      <!-- Floating Summit Temple / Torii Silhouette -->
      <g transform="translate(0, 8)">
        <!-- Upper curved temple roof -->
        <path d="M138 188 Q256 146 374 188 L360 202 Q256 172 152 202 Z" fill="url(#gold)"/>
        <path d="M168 158 Q256 122 344 158 L334 170 Q256 144 178 170 Z" fill="#fff2cb"/>
        <!-- Temple Spire -->
        <path d="M256 96 L269 138 L243 138 Z" fill="url(#gold)"/>
        <!-- Columns -->
        <rect x="192" y="196" width="20" height="84" rx="4" fill="url(#gold)"/>
        <rect x="300" y="196" width="20" height="84" rx="4" fill="url(#gold)"/>
        <rect x="242" y="204" width="28" height="76" rx="4" fill="#1a2234" stroke="url(#gold)" stroke-width="5"/>
        <!-- Lower stone dais -->
        <rect x="164" y="276" width="184" height="18" rx="6" fill="#e9e2d2"/>
      </g>

      <!-- Floating Sky Island under the Temple -->
      <path d="M126 300 Q256 276 386 300 Q374 328 256 332 Q138 328 126 300 Z" fill="url(#jade)"/>
      <path d="M140 318 Q256 338 372 318 L322 390 L282 372 L256 426 L224 374 L184 392 Z" fill="url(#rock)"/>
      <path d="M256 332 L256 426 L282 372 L322 390 L372 318 Q314 330 256 332 Z" fill="#181f2e" opacity="0.45"/>

      <!-- Golden Sky Chain Catenary Arc linking Twin Adventurer Crests -->
      <g filter="url(#glow)">
        <path d="M112 312 Q256 406 400 312" fill="none" stroke="url(#gold)" stroke-width="14" stroke-linecap="round" stroke-dasharray="22 14"/>
      </g>
      <path d="M112 312 Q256 406 400 312" fill="none" stroke="#fff7dd" stroke-width="4" stroke-linecap="round" stroke-dasharray="14 22"/>

      <!-- Left & Right Golden Anchor Nodes (Twin Climbers) -->
      <circle cx="112" cy="312" r="22" fill="#182032" stroke="url(#gold)" stroke-width="7"/>
      <circle cx="112" cy="312" r="8" fill="#8be2b6"/>
      <circle cx="400" cy="312" r="22" fill="#182032" stroke="url(#gold)" stroke-width="7"/>
      <circle cx="400" cy="312" r="8" fill="#ffda93"/>
    </svg>
  </div>
</body>
</html>`;
}

/**
 * Generates lossless branded Steam Capsules & Google Play Feature Graphic by compositing
 * crisp typography & badges directly over a REAL high-res 3D gameplay vista PNG!
 */
function buildBannerHtml({ width, height, bgDataUri, variant }) {
  const isSmallHeader = width <= 500;
  const isFeature = variant === 'feature';
  const titleSize = isSmallHeader ? 34 : isFeature ? 68 : width >= 1200 ? 84 : 46;
  const subSize = isSmallHeader ? 12 : isFeature ? 20 : width >= 1200 ? 24 : 14;
  const badgeSize = isSmallHeader ? 10 : isFeature ? 14 : width >= 1200 ? 16 : 11;
  const padX = Math.round(width * 0.06);
  const padY = Math.round(height * 0.09);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: #101520;
    font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  }
  .canvas {
    position: relative;
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
  }
  .bg-img {
    position: absolute;
    inset: 0;
    background-image: url("${bgDataUri}");
    background-size: cover;
    background-position: 62% 46%;
    filter: saturate(1.16) contrast(1.06);
  }
  .scrim {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(96deg, rgba(11, 15, 24, 0.90) 0%, rgba(14, 19, 30, 0.66) 40%, rgba(14, 19, 30, 0.08) 72%, rgba(11, 15, 24, 0.14) 100%),
      radial-gradient(circle at 80% 24%, rgba(255, 218, 147, 0.22), transparent 52%);
  }
  .frame-border {
    position: absolute;
    inset: ${Math.max(8, Math.round(height * 0.03))}px;
    border: 1px solid rgba(255, 218, 147, 0.32);
    border-radius: 10px;
    pointer-events: none;
  }
  .content {
    position: relative;
    z-index: 2;
    height: 100%;
    padding: ${padY}px ${padX}px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    max-width: ${isSmallHeader ? '80%' : '68%'};
    gap: ${isSmallHeader ? 6 : 12}px;
  }
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    width: fit-content;
    padding: ${isSmallHeader ? '3px 9px' : '5px 14px'};
    border-radius: 999px;
    background: rgba(18, 24, 38, 0.78);
    border: 1px solid rgba(255, 218, 147, 0.48);
    color: #ffda93;
    font-size: ${badgeSize}px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }
  h1 {
    font-family: Georgia, "STKaiti", "Songti SC", serif;
    font-size: ${titleSize}px;
    line-height: 1.04;
    font-weight: 900;
    color: #fff8e7;
    text-shadow: 0 6px 26px rgba(0, 0, 0, 0.65);
    letter-spacing: 0.02em;
  }
  .cn {
    color: #ffda93;
    font-size: ${Math.round(titleSize * 0.42)}px;
    font-weight: 700;
    letter-spacing: 0.22em;
    margin-top: ${isSmallHeader ? 1 : 4}px;
    text-shadow: 0 4px 16px rgba(0, 0, 0, 0.65);
  }
  .tagline {
    font-size: ${subSize}px;
    color: #e6dfd0;
    line-height: 1.4;
    max-width: 92%;
    text-shadow: 0 2px 10px rgba(0, 0, 0, 0.75);
  }
  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: ${isSmallHeader ? 5 : 8}px;
    margin-top: ${isSmallHeader ? 2 : 6}px;
  }
  .pill {
    font-size: ${badgeSize}px;
    padding: ${isSmallHeader ? '2px 8px' : '4px 12px'};
    border-radius: 6px;
    background: rgba(15, 22, 34, 0.76);
    border: 1px solid rgba(157, 232, 194, 0.4);
    color: #c5f7de;
    font-weight: 600;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="bg-img"></div>
    <div class="scrim"></div>
    <div class="frame-border"></div>
    <div class="content">
      <div class="eyebrow">679M SKY ASCENT · CO-OP &amp; CHASE</div>
      <h1>SKY CHAIN<br/>PARKOUR</h1>
      <div class="cn">云 链 浮 迹</div>
      ${isSmallHeader ? '' : `<div class="tagline">Climb 679m of floating sky ruins chained together — or outrun hunters across the clouds.</div>`}
      <div class="pills">
        <span class="pill">1–4P Chain Co-op</span>
        <span class="pill">Cat &amp; Mouse Chase</span>
        <span class="pill">Cross-Platform Online</span>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function buildSplashHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    height: 720px;
    overflow: hidden;
    background:
      radial-gradient(620px 380px at 50% 42%, rgba(255, 218, 147, 0.16), transparent 68%),
      linear-gradient(160deg, #0d111b 0%, #171e2f 100%);
    display: grid;
    place-items: center;
    font-family: Georgia, "PingFang SC", "Microsoft YaHei", serif;
    color: #fff8e7;
  }
  .wrap { text-align: center; display: flex; flex-direction: column; align-items: center; gap: 18px; }
  .mark {
    width: 148px; height: 148px; border-radius: 34px;
    border: 2px solid rgba(255, 218, 147, 0.45);
    background: radial-gradient(circle at 50% 30%, #374d70, #151c2d 76%);
    display: grid; place-items: center;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  }
  h1 { font-size: 54px; letter-spacing: 0.1em; color: #ffda93; }
  p { font-size: 18px; letter-spacing: 0.36em; color: #dcd6c7; text-transform: uppercase; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="mark">
      <svg width="110" height="110" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
        <circle cx="256" cy="184" r="62" fill="#ffda93"/>
        <path d="M138 196 Q256 154 374 196 L360 210 Q256 180 152 210 Z" fill="#fff2cb"/>
        <rect x="192" y="204" width="20" height="82" rx="4" fill="#ffda93"/>
        <rect x="300" y="204" width="20" height="82" rx="4" fill="#ffda93"/>
        <path d="M132 308 Q256 286 380 308 L256 416 Z" fill="#4aa182"/>
        <path d="M112 318 Q256 408 400 318" fill="none" stroke="#ffda93" stroke-width="18" stroke-linecap="round" stroke-dasharray="22 14"/>
      </svg>
    </div>
    <h1>云链浮迹</h1>
    <p>SKY CHAIN PARKOUR</p>
  </div>
</body>
</html>`;
}

async function generateIcons(browser) {
  ensureDir(DESKTOP_ICONS_DIR);
  ensureDir(STORE_GP_DIR);

  console.log('[Assets] Rendering lossless 512x512 master icon & multi-size Windows .ico...');
  const iconHtml = buildMasterIconHtml({ round: false, foregroundOnly: false });
  const roundIconHtml = buildMasterIconHtml({ round: true, foregroundOnly: false });
  const fgIconHtml = buildMasterIconHtml({ round: false, foregroundOnly: true });

  // 512x512 master icon -> Google Play + Desktop PNG
  await browser.setViewport({ width: 512, height: 512, deviceScaleFactor: 1 });
  await browser.setHtml(iconHtml);
  const icon512 = await browser.screenshot();
  fs.writeFileSync(path.join(STORE_GP_DIR, 'icon-512x512.png'), icon512);
  fs.writeFileSync(path.join(DESKTOP_ICONS_DIR, 'icon.png'), icon512);

  // Multi-resolution Windows ICO (256, 128, 64, 48, 32, 16)
  const icoSizes = [256, 128, 64, 48, 32, 16];
  const icoEntries = [];
  for (const size of icoSizes) {
    await browser.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    await browser.setHtml(iconHtml);
    const png = await browser.screenshot();
    icoEntries.push({ size, png });
  }
  const icoBuf = encodePngsToIco(icoEntries);
  fs.writeFileSync(path.join(DESKTOP_ICONS_DIR, 'icon.ico'), icoBuf);

  // Android mipmap icons (mdpi..xxxhdpi) + adaptive foreground + landscape splash
  const androidDensities = [
    { dir: 'mipmap-mdpi', launcher: 48, foreground: 108 },
    { dir: 'mipmap-hdpi', launcher: 72, foreground: 162 },
    { dir: 'mipmap-xhdpi', launcher: 96, foreground: 216 },
    { dir: 'mipmap-xxhdpi', launcher: 144, foreground: 324 },
    { dir: 'mipmap-xxxhdpi', launcher: 192, foreground: 432 },
  ];

  for (const d of androidDensities) {
    const outDir = path.join(ANDROID_RES_DIR, d.dir);
    ensureDir(outDir);

    await browser.setViewport({ width: d.launcher, height: d.launcher, deviceScaleFactor: 1 });
    await browser.setHtml(iconHtml);
    fs.writeFileSync(path.join(outDir, 'ic_launcher.png'), await browser.screenshot());

    await browser.setHtml(roundIconHtml);
    fs.writeFileSync(path.join(outDir, 'ic_launcher_round.png'), await browser.screenshot());

    await browser.setViewport({ width: d.foreground, height: d.foreground, deviceScaleFactor: 1 });
    await browser.setHtml(fgIconHtml);
    fs.writeFileSync(path.join(outDir, 'ic_launcher_foreground.png'), await browser.screenshot());
  }

  // Landscape Splash Screen drawable
  const drawableDir = path.join(ANDROID_RES_DIR, 'drawable');
  ensureDir(drawableDir);
  await browser.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
  await browser.setHtml(buildSplashHtml());
  fs.writeFileSync(path.join(drawableDir, 'splash.png'), await browser.screenshot());

  console.log('[Assets] Generated desktop icons, Google Play 512x512 icon, and Android mipmap/splash PNGs.');
}

async function waitForCanvasAndWarmup(browser, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ready = await browser.evaluate(`(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas || canvas.width < 100 || canvas.height < 100) return false;
      const splash = document.querySelector('[data-testid="brand-splash"]');
      if (splash) {
        try { splash.click(); } catch {}
      }
      const preloader = document.querySelector('.preloader-overlay, .preloader');
      if (preloader) {
        const style = window.getComputedStyle(preloader);
        if (style.display !== 'none' && Number(style.opacity || '1') > 0.08) return false;
      }
      return true;
    })()`);
    if (ready) break;
    await sleep(300);
  }
  await sleep(1800);
}

async function clickButtonByMatchers(browser, selectorsOrPatterns) {
  return browser.evaluate(`(() => {
    const specs = ${JSON.stringify(selectorsOrPatterns)};
    for (const spec of specs) {
      if (spec.selector) {
        const el = document.querySelector(spec.selector);
        if (el) { el.click(); return true; }
      }
      if (spec.text) {
        const buttons = Array.from(document.querySelectorAll('button'));
        const found = buttons.find((b) => (b.textContent || '').includes(spec.text));
        if (found) { found.click(); return true; }
      }
    }
    return false;
  })()`);
}

async function openWarpAndJump(browser, checkpointIndex) {
  // Open warp menu via button or numeric hotkey fallback
  const opened = await browser.evaluate(`(() => {
    const btn = document.querySelector('.hud-warp-wrap > button');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  if (!opened) return false;
  await sleep(320);
  const clicked = await browser.evaluate(`(() => {
    const items = Array.from(document.querySelectorAll('.hud-warp-item'));
    if (!items.length) return false;
    const idx = Math.max(0, Math.min(items.length - 1, ${checkpointIndex}));
    items[idx].click();
    return true;
  })()`);
  if (clicked) {
    await sleep(2400);
  }
  return clicked;
}

async function setQualityAndPrepare(browser, quality = 'high') {
  await browser.evaluate(`(() => {
    try {
      localStorage.setItem('skychain_quality_v6', ${JSON.stringify(quality)});
      localStorage.setItem('skychain_onboarding_done', '1');
      localStorage.setItem('skychain_onboarding_v1', 'done');
    } catch {}
  })()`);
}

async function captureGameplayAndBanners(browser, baseUrl) {
  ensureDir(STORE_GP_DIR);
  ensureDir(STORE_STEAM_DIR);

  // --- DESKTOP 1920x1080 CAPTURES ---
  console.log('[Assets] Capturing Desktop 1920x1080 gameplay screenshots...');
  await browser.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false, hasTouch: false });
  await browser.goto(baseUrl);
  await setQualityAndPrepare(browser, 'high');
  await browser.goto(baseUrl);
  await waitForCanvasAndWarmup(browser);

  // Capture clean HUD-free 3D meadow vista for capsule compositing
  await browser.evaluate(`(() => {
    const menu = document.querySelector('.start-menu');
    if (menu) menu.style.visibility = 'hidden';
  })()`);
  await sleep(300);
  const meadowVistaPng = await browser.screenshot();
  await browser.evaluate(`(() => {
    const menu = document.querySelector('.start-menu');
    if (menu) menu.style.visibility = '';
  })()`);

  // Start 2P Chain Co-op ("单人游戏" -> "AI 陪练")
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="menu-offline"]' },
    { text: '单人游戏' },
    { text: 'Single Player' },
    { text: 'Solo' },
  ]);
  await sleep(450);
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="start-ai-coop"]' },
    { text: 'AI 陪练' },
    { text: 'AI Partner' },
    { text: 'AI Co-op' },
  ]);
  await waitForCanvasAndWarmup(browser);
  await sleep(1000);

  // Desktop 01: Meadow Spawn + Twin Chain Co-op
  fs.writeFileSync(path.join(STORE_STEAM_DIR, 'screenshot-desktop-01.png'), await browser.screenshot());
  console.log('  -> store-assets/steam/screenshot-desktop-01.png (Meadow Spawn & Chain Co-op)');

  // Desktop 02: Cloud Ascent & Ancient Aqueduct (checkpoint index 3 -> Aqueduct Mid / Windmill)
  await openWarpAndJump(browser, 3);
  fs.writeFileSync(path.join(STORE_STEAM_DIR, 'screenshot-desktop-02.png'), await browser.screenshot());
  console.log('  -> store-assets/steam/screenshot-desktop-02.png (Ancient Aqueduct Cloud Ascent)');

  // Desktop 03: Floating Stone Pillars & Alpine Peaks (checkpoint index 7 -> Pillars Mid)
  await openWarpAndJump(browser, 7);
  fs.writeFileSync(path.join(STORE_STEAM_DIR, 'screenshot-desktop-03.png'), await browser.screenshot());
  console.log('  -> store-assets/steam/screenshot-desktop-03.png (Floating Stone Pillars & Alpine Vista)');

  // Desktop 04: Celestial Summit Temple (checkpoint index 12 -> Summit / Celestial Sanctuary)
  await openWarpAndJump(browser, 12);
  fs.writeFileSync(path.join(STORE_STEAM_DIR, 'screenshot-desktop-04.png'), await browser.screenshot());
  console.log('  -> store-assets/steam/screenshot-desktop-04.png (500m Celestial Sky Temple)');

  // Capture clean HUD-free Summit vista for Steam Main Capsule background
  await browser.evaluate(`(() => {
    const shell = document.querySelector('.app-shell');
    if (shell) {
      for (const child of Array.from(shell.children)) {
        if (!child.querySelector('canvas')) child.style.visibility = 'hidden';
      }
    }
  })()`);
  await sleep(250);
  const summitVistaPng = await browser.screenshot();

  // Desktop 05: AI Chase Mode
  await browser.goto(baseUrl);
  await waitForCanvasAndWarmup(browser);
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="menu-ai-chase"]' },
    { text: 'AI 追逐' },
    { text: 'AI Chase' },
  ]);
  await sleep(450);
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="start-ai-chase"]' },
    { text: '开始追逐' },
    { text: 'Start Chase' },
  ]);
  await waitForCanvasAndWarmup(browser);
  await sleep(3400); // Let 3s countdown transition into live chase!
  fs.writeFileSync(path.join(STORE_STEAM_DIR, 'screenshot-desktop-05.png'), await browser.screenshot());
  console.log('  -> store-assets/steam/screenshot-desktop-05.png (AI Chase Mode)');

  // --- MOBILE LANDSCAPE 1600x900 (800x450 @2x, Touch Emulation) CAPTURES ---
  console.log('[Assets] Capturing Mobile Landscape 1600x900 screenshots (touch UI enabled)...');
  await browser.setViewport({ width: 800, height: 450, deviceScaleFactor: 2, mobile: true, hasTouch: true });
  await browser.goto(baseUrl);
  await setQualityAndPrepare(browser, 'high');
  await browser.goto(baseUrl);
  await waitForCanvasAndWarmup(browser);

  // Mobile 01: Main Title & Live 3D Sky Meadow
  fs.writeFileSync(path.join(STORE_GP_DIR, 'screenshot-mobile-01.png'), await browser.screenshot());
  console.log('  -> store-assets/google-play/screenshot-mobile-01.png (Mobile Title & Vista)');

  // Start Chain Co-op on mobile
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="menu-offline"]' },
    { text: '单人游戏' },
    { text: 'Single Player' },
    { text: 'Solo' },
  ]);
  await sleep(450);
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="start-ai-coop"]' },
    { text: 'AI 陪练' },
    { text: 'AI Partner' },
    { text: 'AI Co-op' },
  ]);
  await waitForCanvasAndWarmup(browser);
  await sleep(900);

  // Mobile 02: Mobile Chain Co-op Gameplay
  fs.writeFileSync(path.join(STORE_GP_DIR, 'screenshot-mobile-02.png'), await browser.screenshot());
  console.log('  -> store-assets/google-play/screenshot-mobile-02.png (Mobile Chain Co-op)');

  // Mobile 03: Mobile Cloud Ascent / Snowpeak Vista
  await openWarpAndJump(browser, 5);
  fs.writeFileSync(path.join(STORE_GP_DIR, 'screenshot-mobile-03.png'), await browser.screenshot());
  console.log('  -> store-assets/google-play/screenshot-mobile-03.png (Mobile Cloud Ascent)');

  // Mobile 04: Mobile AI Chase Mode
  await browser.goto(baseUrl);
  await waitForCanvasAndWarmup(browser);
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="menu-ai-chase"]' },
    { text: 'AI 追逐' },
    { text: 'AI Chase' },
  ]);
  await sleep(450);
  await clickButtonByMatchers(browser, [
    { selector: '[data-testid="start-ai-chase"]' },
    { text: '开始追逐' },
    { text: 'Start Chase' },
  ]);
  await waitForCanvasAndWarmup(browser);
  await sleep(3400);
  fs.writeFileSync(path.join(STORE_GP_DIR, 'screenshot-mobile-04.png'), await browser.screenshot());
  console.log('  -> store-assets/google-play/screenshot-mobile-04.png (Mobile AI Chase)');

  // --- COMPOSITE STORE CAPSULES & FEATURE GRAPHIC OVER REAL 3D VISTAS ---
  console.log('[Assets] Compositing Steam capsules & Google Play feature graphic over captured 3D vistas...');
  const meadowUri = `data:image/png;base64,${meadowVistaPng.toString('base64')}`;
  const summitUri = `data:image/png;base64,${summitVistaPng.toString('base64')}`;

  const banners = [
    {
      out: path.join(STORE_GP_DIR, 'feature-graphic-1024x500.png'),
      width: 1024,
      height: 500,
      bgDataUri: meadowUri,
      variant: 'feature',
    },
    {
      out: path.join(STORE_STEAM_DIR, 'header-capsule-460x215.png'),
      width: 460,
      height: 215,
      bgDataUri: meadowUri,
      variant: 'header',
    },
    {
      out: path.join(STORE_STEAM_DIR, 'header-capsule-920x430.png'),
      width: 920,
      height: 430,
      bgDataUri: meadowUri,
      variant: 'header',
    },
    {
      out: path.join(STORE_STEAM_DIR, 'main-capsule-616x353.png'),
      width: 616,
      height: 353,
      bgDataUri: summitUri,
      variant: 'main',
    },
    {
      out: path.join(STORE_STEAM_DIR, 'main-capsule-1232x706.png'),
      width: 1232,
      height: 706,
      bgDataUri: summitUri,
      variant: 'main',
    },
  ];

  for (const b of banners) {
    await browser.setViewport({ width: b.width, height: b.height, deviceScaleFactor: 1, mobile: false, hasTouch: false });
    await browser.setHtml(buildBannerHtml(b));
    fs.writeFileSync(b.out, await browser.screenshot());
    console.log(`  -> ${path.relative(REPO_ROOT, b.out)} (${b.width}x${b.height})`);
  }
}

async function main() {
  let browser = null;
  let staticSrv = null;

  try {
    try {
      browser = await CdpBrowser.launch({ softwareGl: false });
    } catch {
      console.log('[Assets] Falling back to SwiftShader ANGLE WebGL...');
      browser = await CdpBrowser.launch({ softwareGl: true });
    }

    await generateIcons(browser);

    if (!ICONS_ONLY) {
      if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
        throw new Error(`Production dist/ not found at ${DIST_DIR}. Run 'npm run build' first.`);
      }
      staticSrv = await startStaticDistServer(DIST_DIR);
      console.log(`[Assets] Serving dist/ locally at ${staticSrv.url}`);
      await captureGameplayAndBanners(browser, staticSrv.url);
    }

    console.log('[Assets] All store assets & icons generated cleanly!');
  } finally {
    if (browser) await browser.close();
    if (staticSrv) staticSrv.server.close();
  }
}

main().catch((err) => {
  console.error('[Assets] Generation failed:', err);
  process.exit(1);
});
