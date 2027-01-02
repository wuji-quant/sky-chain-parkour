/* Sky Chain Parkour Official PWA Service Worker
 * - Versioned static asset cache (assets/, draco/, icons/, index.html, manifest.webmanifest).
 * - STRICTLY NEVER intercepts /api/*, /ws, /.proxy/*, non-GET requests, or cross-origin requests.
 * - Uses skipWaiting() + clients.claim() for immediate clean version activation.
 */

const CACHE_NAME = 'skychain-static-v1';

const APP_SHELL_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

const STATIC_EXT_RE = /\.(?:js|css|glb|webp|mp3|wasm|png|svg|ico|woff2?|webmanifest)$/i;

function shouldBypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.origin !== self.location.origin) return true;

  const upgrade = request.headers.get('upgrade');
  if (upgrade && upgrade.toLowerCase() === 'websocket') return true;

  const p = url.pathname;
  if (
    p === '/api' ||
    p.startsWith('/api/') ||
    p === '/ws' ||
    p.startsWith('/ws/') ||
    p.includes('/.proxy/')
  ) {
    return true;
  }

  return false;
}

function isStaticAssetPath(pathname) {
  return (
    pathname.includes('/assets/') ||
    pathname.includes('/draco/') ||
    pathname.includes('/icons/') ||
    pathname.endsWith('/manifest.webmanifest') ||
    STATIC_EXT_RE.test(pathname)
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          APP_SHELL_URLS.map((u) =>
            cache.add(new Request(u, { cache: 'reload' })).catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('skychain-static-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassRequest(request, url)) {
    return;
  }

  // Network-first for HTML navigations so deployments activate immediately while supporting offline launch
  if (
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('/index.html')
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match('./index.html'))
        )
    );
    return;
  }

  // Cache-first for immutable/static game assets (GLB, WebP, MP3, Draco, hashed JS/CSS, icons)
  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      })
    );
  }
});
