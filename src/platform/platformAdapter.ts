/**
 * Unified 8-Platform Runtime Adapter for Sky Chain Parkour.
 * Supports: web | pwa | itch | crazygames | discord | taptap | steam | android.
 * Provides capability flags, relative-base asset URL resolution, and unified host lifecycle hooks.
 */

import type { ServerRegion } from './nativeBridge';
import {
  cgGameplayStart,
  cgGameplayStop,
  cgGetMuteAudio,
  cgHappytime,
  cgLoadingStart,
  cgLoadingStop,
  cgSubscribeMuteAudio,
  cgSyncGameMute,
  initCrazyGamesSdk,
} from './crazyGamesBridge';

export type TargetPlatform =
  | 'web'
  | 'pwa'
  | 'itch'
  | 'crazygames'
  | 'discord'
  | 'taptap'
  | 'steam'
  | 'android';

export type DefaultLocaleHint = 'zh-CN' | 'en' | null;
export type WsProxyMode = 'direct' | 'same-origin';
export type HostMuteListener = (muted: boolean) => void;

export interface PlatformCapabilities {
  platform: TargetPlatform;
  allowExternalLinks: boolean;
  allowCustomFullscreen: boolean;
  instantGuestEntry: boolean;
  preferredRegion: ServerRegion;
  defaultLocaleHint: DefaultLocaleHint;
  enableAds: boolean;
  showHealthNotice: boolean;
  wsProxyMode: WsProxyMode;
  enableServiceWorker: boolean;
  isEmbeddedIframe: boolean;
}

const VALID_PLATFORMS = new Set<string>([
  'web',
  'pwa',
  'itch',
  'crazygames',
  'discord',
  'taptap',
  'steam',
  'android',
]);

const CAPACITOR_INTERNAL_HOSTS = new Set(['app.skychain.local', 'skychain.app']);

function normalizePlatformToken(raw: string | null | undefined): TargetPlatform | null {
  if (!raw) return null;
  const token = raw.trim().toLowerCase();
  return VALID_PLATFORMS.has(token) ? (token as TargetPlatform) : null;
}

function readBuildTargetPlatform(): TargetPlatform | null {
  if (typeof import.meta === 'undefined' || !import.meta.env) return null;
  return normalizePlatformToken(String(import.meta.env.VITE_TARGET_PLATFORM ?? ''));
}

function readBuildDefaultRegion(): ServerRegion | null {
  if (typeof import.meta === 'undefined' || !import.meta.env) return null;
  const raw = String(import.meta.env.VITE_DEFAULT_REGION ?? '').trim().toLowerCase();
  return raw === 'cn' || raw === 'cf' ? raw : null;
}

function readQueryRegionOverride(): ServerRegion | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = new URLSearchParams(window.location.search).get('region')?.trim().toLowerCase();
    return raw === 'cn' || raw === 'cf' ? raw : null;
  } catch {
    return null;
  }
}

function detectEmbeddedFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function hasTapTapContainerGlobals(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(
    win.TapTapH5Ads ||
      win.TapTapSDK ||
      win.TapMinigame ||
      win.taptap ||
      win.__SKYCHAIN_TAPTAP_AD_MOCK__
  );
}

function isNonZhCrazyGamesHost(): boolean {
  if (typeof window === 'undefined') return true;
  const hostname = window.location.hostname.toLowerCase();
  if (/^(?:zh|cn)\./.test(hostname)) return false;
  try {
    const urlLang = new URLSearchParams(window.location.search).get('lang')?.trim().toLowerCase();
    if (urlLang && urlLang.startsWith('zh')) return false;
  } catch {
    // ignore
  }
  return true;
}

/**
 * Resolves the active platform using strict 3-tier priority:
 * 1) URL query override `?platform=...` (for local QA/E2E)
 * 2) Build-time env `import.meta.env.VITE_TARGET_PLATFORM`
 * 3) Runtime auto-detection (Electron / Android / Discord / CrazyGames / itch / TapTap / PWA / Web)
 */
export function getTargetPlatform(): TargetPlatform {
  if (typeof window === 'undefined') {
    return readBuildTargetPlatform() ?? 'web';
  }

  let params: URLSearchParams | null = null;
  try {
    params = new URLSearchParams(window.location.search);
  } catch {
    params = null;
  }

  // 1) URL query override (highest priority for local QA / Playwright)
  const queryOverride = normalizePlatformToken(params?.get('platform'));
  if (queryOverride) return queryOverride;

  // 2) Build-time target environment variable
  const buildTarget = readBuildTargetPlatform();
  if (buildTarget) return buildTarget;

  // 3) Runtime auto-detection
  const hostname = window.location.hostname.toLowerCase();
  const protocol = window.location.protocol.toLowerCase();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const referrer = typeof document !== 'undefined' ? (document.referrer || '').toLowerCase() : '';

  if (window.skychainDesktop?.isElectron || protocol === 'app:') {
    return 'steam';
  }

  const cap = window.Capacitor;
  if (
    window.SkyChainAndroid?.isAndroid ||
    cap?.getPlatform?.() === 'android' ||
    (cap?.isNativePlatform?.() && /Android/i.test(ua)) ||
    (CAPACITOR_INTERNAL_HOSTS.has(hostname) && /Android/i.test(ua))
  ) {
    return 'android';
  }

  if (
    params?.has('frame_id') ||
    params?.has('instance_id') ||
    /(?:^|\.)discordsays\.com$/i.test(hostname)
  ) {
    return 'discord';
  }

  if (
    /(?:^|\.)(?:crazygames\.(?:com|dev)|1001juegos\.com)$/i.test(hostname) ||
    Boolean(window.CrazyGames) ||
    /(?:^|\/\/|\.)(?:crazygames\.(?:com|dev)|1001juegos\.com)(?:\/|$)/i.test(referrer)
  ) {
    return 'crazygames';
  }

  if (
    /(?:^|\.)(?:itch\.zone|itch\.io)$/i.test(hostname) ||
    /(?:^|\/\/|\.)itch\.io(?:\/|$)/i.test(referrer)
  ) {
    return 'itch';
  }

  if (
    /\btaptap\b/i.test(ua) ||
    hasTapTapContainerGlobals() ||
    /(?:^|\.)taptap\.(?:cn|com|io)$/i.test(hostname) ||
    /(?:^|\/\/|\.)taptap\.(?:cn|com|io)(?:\/|$)/i.test(referrer)
  ) {
    return 'taptap';
  }

  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    typeof navigator !== 'undefined' &&
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standaloneMedia || iosStandalone) {
    return 'pwa';
  }

  return 'web';
}

export function getPlatformCapabilities(
  platformOverride?: TargetPlatform
): PlatformCapabilities {
  const platform = platformOverride ?? getTargetPlatform();
  const inIframe =
    detectEmbeddedFrame() ||
    platform === 'itch' ||
    platform === 'crazygames' ||
    platform === 'discord' ||
    platform === 'taptap';

  const defaultRegionOverride = readQueryRegionOverride() ?? readBuildDefaultRegion();
  const preferredRegion: ServerRegion =
    platform === 'taptap'
      ? 'cn'
      : platform === 'crazygames' || platform === 'itch' || platform === 'discord'
        ? 'cf'
        : defaultRegionOverride ?? 'cn';

  const defaultLocaleHint: DefaultLocaleHint =
    platform === 'taptap'
      ? 'zh-CN'
      : platform === 'crazygames' && isNonZhCrazyGamesHost()
        ? 'en'
        : null;

  const isWebOrPwa = platform === 'web' || platform === 'pwa';
  const httpProtocol =
    typeof window === 'undefined' ||
    window.location.protocol === 'https:' ||
    window.location.protocol === 'http:';

  return {
    platform,
    allowExternalLinks:
      platform !== 'crazygames' && platform !== 'taptap' && platform !== 'discord',
    allowCustomFullscreen: platform !== 'crazygames' && platform !== 'discord',
    instantGuestEntry:
      platform === 'crazygames' ||
      platform === 'taptap' ||
      platform === 'itch' ||
      platform === 'discord',
    preferredRegion,
    defaultLocaleHint,
    enableAds: platform === 'taptap',
    showHealthNotice: platform === 'taptap',
    wsProxyMode: platform === 'discord' ? 'same-origin' : 'direct',
    enableServiceWorker: isWebOrPwa && httpProtocol,
    isEmbeddedIframe: inIframe,
  };
}

/**
 * Resolves static asset URLs (`assets/...`, `/assets/...`, `draco/`, `/draco/`, `sw.js`, etc.)
 * against Vite's `import.meta.env.BASE_URL` so root deploys (`/`), subdirectory mirrors
 * (`/html/9999/`, `/taptap-h5/`), and desktop `app://skychain/` load with zero 404s.
 */
export function resolveAssetUrl(assetPath: string): string {
  if (!assetPath) {
    const rawBase =
      typeof import.meta !== 'undefined' && import.meta.env
        ? String(import.meta.env.BASE_URL ?? '/')
        : '/';
    if (!rawBase || rawBase === './') return './';
    return rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  }

  // Leave absolute URLs (https://, http://, data:, blob:, //cdn...) untouched
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(assetPath)) {
    return assetPath;
  }

  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.BASE_URL ?? '/')
      : '/';
  const prefix =
    !rawBase || rawBase === '.' || rawBase === './'
      ? './'
      : rawBase.endsWith('/')
        ? rawBase
        : `${rawBase}/`;

  // Avoid double-prefixing when a custom subpath base is already present
  if (prefix !== '/' && prefix !== './' && assetPath.startsWith(prefix)) {
    return assetPath;
  }

  const stripped = assetPath.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  return `${prefix}${stripped}`;
}

let lifecycleInitPromise: Promise<void> | null = null;
const hostMuteSubscribers = new Set<HostMuteListener>();
let cgMuteUnsub: (() => void) | null = null;

function ensureHostMuteBridge(): void {
  if (cgMuteUnsub) return;
  if (getTargetPlatform() !== 'crazygames') return;
  cgMuteUnsub = cgSubscribeMuteAudio((muted) => {
    for (const cb of hostMuteSubscribers) {
      try {
        cb(muted);
      } catch {
        // isolate subscriber errors
      }
    }
  });
}

/**
 * Bootstraps platform-specific SDK lifecycle hooks (e.g. CrazyGames SDK v3).
 * Safe to invoke unconditionally on app mount; no-ops cleanly on platforms without host SDKs.
 */
export function initPlatformLifecycle(): Promise<void> {
  if (lifecycleInitPromise) return lifecycleInitPromise;

  const platform = getTargetPlatform();
  if (platform === 'crazygames') {
    ensureHostMuteBridge();
    lifecycleInitPromise = initCrazyGamesSdk(true).then(() => {
      ensureHostMuteBridge();
    });
    return lifecycleInitPromise;
  }

  lifecycleInitPromise = Promise.resolve();
  return lifecycleInitPromise;
}

export function notifyLoadingStart(): void {
  if (getTargetPlatform() === 'crazygames') {
    cgLoadingStart();
  }
}

export function notifyLoadingStop(): void {
  if (getTargetPlatform() === 'crazygames') {
    cgLoadingStop();
  }
}

export function notifyGameplayStart(): void {
  if (getTargetPlatform() === 'crazygames') {
    cgGameplayStart();
  }
}

export function notifyGameplayStop(): void {
  if (getTargetPlatform() === 'crazygames') {
    cgGameplayStop();
  }
}

export function notifyHappytime(): void {
  if (getTargetPlatform() === 'crazygames') {
    cgHappytime();
  }
}

export function getHostMuteState(): boolean {
  if (getTargetPlatform() === 'crazygames') {
    return cgGetMuteAudio();
  }
  return false;
}

/**
 * Subscribes to platform host audio mute events (e.g. CrazyGames top-bar mute button).
 * Immediately invokes `cb(true)` if the host is currently forcing mute.
 */
export function subscribeHostMute(cb: HostMuteListener): () => void {
  hostMuteSubscribers.add(cb);
  ensureHostMuteBridge();
  if (getHostMuteState()) {
    try {
      cb(true);
    } catch {
      // ignore
    }
  }
  return () => {
    hostMuteSubscribers.delete(cb);
  };
}

/**
 * Optional reverse sync when player toggles in-game mute.
 */
export function notifyHostGameMuteChanged(muted: boolean): void {
  if (getTargetPlatform() === 'crazygames') {
    cgSyncGameMute(muted);
  }
}
