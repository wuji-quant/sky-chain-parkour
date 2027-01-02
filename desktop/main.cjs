'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { app, BrowserWindow, ipcMain, Menu, protocol, shell } = require('electron');
const { createSteamBridge } = require('./steamBridgeMain.cjs');

const APP_SCHEME = 'app';
const APP_HOST = 'skychain';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

// High-refresh-rate & hardware WebGL acceleration Chromium switches
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.env.SKYCHAIN_UNCAPPED_FPS === '1' || process.argv.includes('--uncapped-fps')) {
  app.commandLine.appendSwitch('disable-frame-rate-limit');
  app.commandLine.appendSwitch('disable-gpu-vsync');
}

// Register privileged custom protocol BEFORE app is ready so ES modules, WASM (Rapier/Draco),
// WebGL, Audio streaming, localStorage, Pointer Lock, and wss:// all run in a secure context!
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

function resolveWebDistDir() {
  if (process.env.SKYCHAIN_DIST_DIR) {
    return path.resolve(process.env.SKYCHAIN_DIST_DIR);
  }
  const packagedDist = path.join(process.resourcesPath, 'web-dist');
  if (app.isPackaged && fs.existsSync(path.join(packagedDist, 'index.html'))) {
    return packagedDist;
  }
  const localDist = path.resolve(__dirname, '../dist');
  if (fs.existsSync(path.join(localDist, 'index.html'))) {
    return localDist;
  }
  return packagedDist;
}

function resolveFileInDist(distDir, pathname) {
  let decoded = '/';
  try {
    decoded = decodeURIComponent(pathname || '/');
  } catch {
    decoded = '/';
  }

  const normalized = path.posix.normalize(decoded).replace(/^\/+/, '');
  const safePath = path.resolve(distDir, normalized);
  if (!safePath.startsWith(distDir)) {
    return null;
  }

  if (fs.existsSync(safePath)) {
    const stat = fs.statSync(safePath);
    if (stat.isFile()) return safePath;
    if (stat.isDirectory()) {
      const idx = path.join(safePath, 'index.html');
      if (fs.existsSync(idx)) return idx;
    }
  }

  // Support clean compliance directory routes without trailing slash (/privacy, /terms, /account-deletion)
  const dirIndex = path.join(safePath, 'index.html');
  if (fs.existsSync(dirIndex)) return dirIndex;

  // SPA fallback only for non-asset navigation routes
  if (!path.extname(normalized)) {
    const fallback = path.join(distDir, 'index.html');
    if (fs.existsSync(fallback)) return fallback;
  }

  return null;
}

function createStaticResponse(filePath, request) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  };

  if (request.method === 'HEAD') {
    headers['Content-Length'] = String(totalSize);
    return new Response(null, { status: 200, headers });
  }

  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      let start = match[1] ? Number.parseInt(match[1], 10) : 0;
      let end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;
      if (!match[1] && match[2]) {
        const suffix = Number.parseInt(match[2], 10);
        start = Math.max(0, totalSize - suffix);
        end = totalSize - 1;
      }
      start = Math.max(0, Math.min(start, totalSize - 1));
      end = Math.max(start, Math.min(end, totalSize - 1));
      const chunkLength = end - start + 1;
      headers['Content-Range'] = `bytes ${start}-${end}/${totalSize}`;
      headers['Content-Length'] = String(chunkLength);
      const stream = fs.createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream), { status: 206, headers });
    }
  }

  headers['Content-Length'] = String(totalSize);
  const stream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(stream), { status: 200, headers });
}

function resolveWindowIcon() {
  const candidates = [
    path.join(__dirname, 'icons', 'icon.png'),
    path.join(__dirname, 'icons', 'icon.ico'),
    path.join(process.resourcesPath || '', 'icons', 'icon.png'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const isSelfTestMode = process.argv.includes('--verify-offline-assets');
const gotLock = isSelfTestMode ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;

function createMainWindow(distDir) {
  const win = new BrowserWindow({
    width: 1440,
    height: 810,
    minWidth: 960,
    minHeight: 540,
    show: false,
    title: 'Sky Chain Parkour · 云链浮迹',
    backgroundColor: '#12151e',
    icon: resolveWindowIcon(),
    autoHideMenuBar: true,
    fullscreenable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      devTools: !app.isPackaged || process.env.SKYCHAIN_DEVTOOLS === '1',
    },
  });

  Menu.setApplicationMenu(null);

  win.once('ready-to-show', () => {
    if (!isSelfTestMode) {
      win.show();
    }
  });

  const emitFullscreen = () => {
    if (!win.isDestroyed()) {
      win.webContents.send('skychain:fullscreen-changed', win.isFullScreen());
    }
  };
  win.on('enter-full-screen', emitFullscreen);
  win.on('leave-full-screen', emitFullscreen);

  // Borderless fullscreen toggle via F11 or Alt+Enter
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    if (input.key === 'F11' || (input.alt && input.key === 'Enter')) {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });

  // Route external links safely to system browser; allow internal app:// navigation
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`${APP_ORIGIN}/`)) {
      return { action: 'allow' };
    }
    if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  void win.loadURL(`${APP_ORIGIN}/`);
  return win;
}

async function runOfflineAssetVerification(win, distDir) {
  const reportPathArg = process.argv.find((a) => a.startsWith('--verify-report='));
  const reportPath = reportPathArg ? reportPathArg.slice('--verify-report='.length) : null;

  const collectRelativeFiles = (subDir, extFilter) => {
    const base = path.join(distDir, subDir);
    if (!fs.existsSync(base)) return [];
    const results = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (!extFilter || extFilter.includes(path.extname(entry.name).toLowerCase())) {
          results.push('/' + path.relative(distDir, full).replace(/\\/g, '/'));
        }
      }
    };
    walk(base);
    return results.sort();
  };

  const targets = [
    ...collectRelativeFiles('assets/models', ['.glb']),
    ...collectRelativeFiles('assets/textures', ['.webp']),
    ...collectRelativeFiles('assets/audio', ['.mp3']),
    ...collectRelativeFiles('draco', ['.js', '.wasm']),
  ];

  // Wait for renderer DOM load
  await new Promise((resolve) => {
    if (!win.webContents.isLoadingMainFrame()) resolve();
    else win.webContents.once('did-finish-load', resolve);
  });

  const verification = await win.webContents.executeJavaScript(
    `(async () => {
      const urls = ${JSON.stringify(targets)};
      const results = [];
      for (const url of urls) {
        const res = await fetch(url);
        const buf = await res.arrayBuffer();
        results.push({ url, status: res.status, bytes: buf.byteLength, contentType: res.headers.get('content-type') || '' });
      }
      const audioCheck = [];
      for (const url of urls.filter((u) => u.endsWith('.mp3'))) {
        const res = await fetch(url, { headers: { Range: 'bytes=0-1023' } });
        const buf = await res.arrayBuffer();
        audioCheck.push({ url, status: res.status, bytes: buf.byteLength });
      }
      const bridge = window.skychainDesktop;
      const steamProfile = bridge?.steam ? await bridge.steam.getProfile() : null;
      const steamAvail = bridge?.steam ? await bridge.steam.isAvailable() : null;
      const saved = bridge?.steam ? await bridge.steam.saveCloudData('selftest', '{"ok":true}') : false;
      const loaded = bridge?.steam ? await bridge.steam.loadCloudData('selftest') : null;
      if (bridge?.steam) await bridge.steam.deleteCloudData('selftest');
      return {
        origin: window.location.origin,
        isSecureContext: window.isSecureContext,
        totalChecked: results.length,
        failed: results.filter((r) => r.status !== 200 || r.bytes <= 0),
        glbCount: results.filter((r) => r.url.endsWith('.glb') && r.status === 200).length,
        webpCount: results.filter((r) => r.url.endsWith('.webp') && r.status === 200).length,
        mp3Count: results.filter((r) => r.url.endsWith('.mp3') && r.status === 200).length,
        dracoCount: results.filter((r) => r.url.startsWith('/draco/') && r.status === 200).length,
        audioRangeOk: audioCheck.every((a) => a.status === 206 && a.bytes === 1024),
        bridgeReady: Boolean(bridge && bridge.isElectron && bridge.platform === 'steam'),
        steamSilentDegradeOk: steamAvail === false && steamProfile?.available === false && saved === true && loaded === '{"ok":true}',
      };
    })()`
  );

  const summary = JSON.stringify(verification, null, 2);
  if (reportPath) {
    fs.writeFileSync(reportPath, summary, 'utf8');
  }
  console.log('[SKYCHAIN-OFFLINE-VERIFY]', summary);
  const ok =
    verification.failed.length === 0 &&
    verification.glbCount >= 19 &&
    verification.webpCount >= 28 &&
    verification.mp3Count >= 3 &&
    verification.audioRangeOk &&
    verification.bridgeReady &&
    verification.steamSilentDegradeOk;
  app.exit(ok ? 0 : 1);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  const distDir = resolveWebDistDir();

  protocol.handle(APP_SCHEME, (request) => {
    const url = new URL(request.url);
    if (url.hostname !== APP_HOST) {
      return new Response('Forbidden', { status: 403 });
    }
    const filePath = resolveFileInDist(distDir, url.pathname);
    if (!filePath) {
      return new Response('Not Found', { status: 404 });
    }
    return createStaticResponse(filePath, request);
  });

  createSteamBridge({ app });

  ipcMain.handle('skychain:toggle-fullscreen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  ipcMain.handle('skychain:set-fullscreen', (_ev, enabled) => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.setFullScreen(Boolean(enabled));
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('skychain:is-fullscreen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    return mainWindow.isFullScreen();
  });

  ipcMain.handle('skychain:quit', () => {
    app.quit();
  });

  ipcMain.handle('skychain:open-external', async (_ev, url) => {
    if (typeof url === 'string' && (/^https?:\/\//i.test(url) || /^mailto:/i.test(url))) {
      await shell.openExternal(url);
    }
  });

  mainWindow = createMainWindow(distDir);

  if (isSelfTestMode) {
    runOfflineAssetVerification(mainWindow, distDir).catch((err) => {
      console.error('[SKYCHAIN-OFFLINE-VERIFY-ERR]', err);
      app.exit(1);
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow(distDir);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
