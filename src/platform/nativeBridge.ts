/**
 * Cross-platform native bridge for Web, Steam Desktop (Electron), and Android (Capacitor).
 * Zero external runtime dependencies so it typechecks and runs cleanly across all build targets.
 */

import { getPlatformCapabilities } from './platformAdapter';

export type PlatformKind = 'web' | 'steam' | 'android';

export type ServerRegion = 'cn' | 'cf';

export type BackButtonHandler = () => boolean | Promise<boolean>;

export interface DesktopSteamApi {
  isAvailable(): Promise<boolean>;
  getProfile(): Promise<{
    available: boolean;
    steamId: string | null;
    nickname: string | null;
    source: 'steam' | 'local';
  }>;
  unlockAchievement(id: string): Promise<boolean>;
  getUnlockedAchievements(): Promise<string[]>;
  saveCloudData(key: string, json: string): Promise<boolean>;
  loadCloudData(key: string): Promise<string | null>;
  deleteCloudData(key: string): Promise<boolean>;
}

export interface DesktopBridgeGlobal {
  platform: 'steam';
  isElectron: true;
  versions?: {
    app?: string;
    electron?: string;
    chrome?: string;
  };
  toggleFullscreen(): Promise<boolean>;
  setFullscreen(enabled: boolean): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  onFullscreenChange?(callback: (fullscreen: boolean) => void): () => void;
  quit(): Promise<void>;
  openExternal(url: string): Promise<void>;
  steam?: DesktopSteamApi;
}

export interface AndroidBridgeGlobal {
  isAndroid?: boolean;
  setKeepScreenOn?(enabled: boolean): void;
  setImmersiveFullscreen?(enabled: boolean): void;
  isImmersiveFullscreen?(): boolean;
  finishApp?(): void;
  openExternalUrl?(url: string): void;
}

interface CapacitorLikeGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    App?: {
      exitApp?: () => Promise<void> | void;
      addListener?: (
        eventName: 'backButton',
        listenerFunc: (event: { canGoBack?: boolean }) => void
      ) => Promise<{ remove: () => Promise<void> }> | { remove: () => void };
    };
  };
}

export interface SkyChainNetTestConfig {
  cnWsUrl?: string;
  cfWsUrl?: string;
  cnApiUrl?: string;
  cfApiUrl?: string;
  cnFallbackMs?: number;
}

declare global {
  interface Window {
    skychainDesktop?: DesktopBridgeGlobal;
    SkyChainAndroid?: AndroidBridgeGlobal;
    Capacitor?: CapacitorLikeGlobal;
    __SKYCHAIN_NET_TEST__?: SkyChainNetTestConfig;
  }
}

const PRODUCTION_WEB_ORIGIN = 'https://play.wzdong.xyz';
const CN_WS_ORIGIN = 'wss://ws.wzdong.xyz:37172';
const CF_WS_ORIGIN = 'wss://play.wzdong.xyz';
const CAPACITOR_INTERNAL_HOSTS = new Set(['app.skychain.local', 'skychain.app']);
const THIRD_PARTY_STATIC_PLATFORMS = new Set(['itch', 'crazygames', 'taptap']);

const backHandlers: BackButtonHandler[] = [];
let backListenersInstalled = false;
let defaultBackExitPrompt: ((message: string) => void) | null = null;
let lastBackPressAt = 0;

interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
}

let activeWakeLock: WakeLockSentinelLike | null = null;

function isLocalDevHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function getPlatform(): PlatformKind {
  if (typeof window === 'undefined') return 'web';

  if (window.skychainDesktop?.isElectron || window.location.protocol === 'app:') {
    return 'steam';
  }

  if (window.SkyChainAndroid?.isAndroid) {
    return 'android';
  }

  const cap = window.Capacitor;
  if (cap?.getPlatform?.() === 'android' || (cap?.isNativePlatform?.() && /Android/i.test(navigator.userAgent))) {
    return 'android';
  }

  if (CAPACITOR_INTERNAL_HOSTS.has(window.location.hostname) && /Android/i.test(navigator.userAgent)) {
    return 'android';
  }

  return 'web';
}

export function isNativeApp(): boolean {
  return getPlatform() !== 'web';
}

function readViteEnv(key: string): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
}

/**
 * Returns the HTTPS origin used for cloud auth, profile, leaderboard, and moderation APIs.
 * When running offline inside Electron (`app://skychain`) or Android Capacitor (`https://app.skychain.local`),
 * requests automatically route to the production API at `https://play.wzdong.xyz`.
 */
export function getOnlineApiOrigin(): string {
  const configured = readViteEnv('VITE_API_ORIGIN');
  if (configured) return configured;

  if (typeof window === 'undefined') return PRODUCTION_WEB_ORIGIN;

  const caps = getPlatformCapabilities();
  if (caps.wsProxyMode === 'same-origin') {
    return window.location.origin;
  }

  if (
    isNativeApp() ||
    window.location.protocol === 'app:' ||
    window.location.protocol === 'file:' ||
    CAPACITOR_INTERNAL_HOSTS.has(window.location.hostname) ||
    (THIRD_PARTY_STATIC_PLATFORMS.has(caps.platform) && !isLocalDevHost(window.location.hostname))
  ) {
    return PRODUCTION_WEB_ORIGIN;
  }

  return window.location.origin;
}

function sanitizeWsOverride(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  return /^wss?:\/\//i.test(trimmed) ? trimmed : '';
}

function readQueryParam(name: string): string {
  if (typeof window === 'undefined') return '';
  try {
    return new URLSearchParams(window.location.search).get(name)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function getRegionWsOverride(region: ServerRegion): string {
  if (typeof window !== 'undefined') {
    const testCfg = window.__SKYCHAIN_NET_TEST__;
    const fromGlobal = sanitizeWsOverride(region === 'cn' ? testCfg?.cnWsUrl : testCfg?.cfWsUrl);
    if (fromGlobal) return fromGlobal;
    const fromQuery = sanitizeWsOverride(readQueryParam(region === 'cn' ? 'cnWsUrl' : 'cfWsUrl'));
    if (fromQuery) return fromQuery;
  }
  return sanitizeWsOverride(readViteEnv(region === 'cn' ? 'VITE_CN_WS_ORIGIN' : 'VITE_CF_WS_ORIGIN'));
}

/**
 * Returns the WebSocket origin for CF global (default) or CN direct multiplayer rooms.
 */
export function getOnlineWsOrigin(region: ServerRegion = 'cf'): string {
  const regionOverride = getRegionWsOverride(region);
  if (regionOverride) return regionOverride;

  const configured = readViteEnv('VITE_ROOM_ORIGIN');
  if (configured) return configured;

  if (typeof window === 'undefined') {
    return region === 'cf' ? CF_WS_ORIGIN : CN_WS_ORIGIN;
  }

  const caps = getPlatformCapabilities();
  if (caps.wsProxyMode === 'same-origin') {
    return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host;
  }

  if (
    !isNativeApp() &&
    window.location.protocol !== 'app:' &&
    window.location.protocol !== 'file:' &&
    isLocalDevHost(window.location.hostname)
  ) {
    return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host;
  }

  if (region === 'cf') {
    if (
      !isNativeApp() &&
      !THIRD_PARTY_STATIC_PLATFORMS.has(caps.platform) &&
      window.location.protocol.startsWith('http') &&
      !CAPACITOR_INTERNAL_HOSTS.has(window.location.hostname)
    ) {
      return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host;
    }
    return CF_WS_ORIGIN;
  }

  return CN_WS_ORIGIN;
}

export async function isFullscreen(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (window.skychainDesktop) {
    try {
      return await window.skychainDesktop.isFullscreen();
    } catch {
      return false;
    }
  }

  if (window.SkyChainAndroid?.isImmersiveFullscreen) {
    try {
      return Boolean(window.SkyChainAndroid.isImmersiveFullscreen());
    } catch {
      return true;
    }
  }

  return Boolean(typeof document !== 'undefined' && document.fullscreenElement);
}

export async function setFullscreen(enabled: boolean): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!getPlatformCapabilities().allowCustomFullscreen) return false;

  if (window.skychainDesktop) {
    try {
      return await window.skychainDesktop.setFullscreen(enabled);
    } catch {
      return false;
    }
  }

  if (window.SkyChainAndroid?.setImmersiveFullscreen) {
    try {
      window.SkyChainAndroid.setImmersiveFullscreen(enabled);
      return enabled;
    } catch {
      return enabled;
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    if (enabled && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
      return Boolean(document.fullscreenElement);
    }
    if (!enabled && document.fullscreenElement) {
      await document.exitFullscreen?.();
      return false;
    }
    return Boolean(document.fullscreenElement);
  } catch {
    return Boolean(document.fullscreenElement);
  }
}

export async function toggleFullscreen(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!getPlatformCapabilities().allowCustomFullscreen) return false;

  if (window.skychainDesktop) {
    try {
      return await window.skychainDesktop.toggleFullscreen();
    } catch {
      return false;
    }
  }

  const current = await isFullscreen();
  return setFullscreen(!current);
}

export async function quitApp(): Promise<void> {
  if (typeof window === 'undefined') return;

  if (window.skychainDesktop) {
    try {
      await window.skychainDesktop.quit();
      return;
    } catch {
      // fall through
    }
  }

  if (window.SkyChainAndroid?.finishApp) {
    try {
      window.SkyChainAndroid.finishApp();
      return;
    } catch {
      // fall through
    }
  }

  if (window.Capacitor?.Plugins?.App?.exitApp) {
    try {
      await window.Capacitor.Plugins.App.exitApp();
      return;
    } catch {
      // fall through
    }
  }

  try {
    window.close();
  } catch {
    // browsers may block window.close() when not script-opened
  }
}

export async function keepScreenOn(enabled: boolean): Promise<void> {
  if (typeof window === 'undefined') return;

  if (window.SkyChainAndroid?.setKeepScreenOn) {
    try {
      window.SkyChainAndroid.setKeepScreenOn(enabled);
      return;
    } catch {
      // fall through to Web Wake Lock
    }
  }

  const nav = navigator as Navigator & {
    wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock) return;

  try {
    if (enabled) {
      if (!activeWakeLock || activeWakeLock.released) {
        activeWakeLock = await nav.wakeLock.request('screen');
      }
    } else if (activeWakeLock) {
      await activeWakeLock.release();
      activeWakeLock = null;
    }
  } catch {
    // Ignore permission/visibility rejection cleanly
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!getPlatformCapabilities().allowExternalLinks) {
    try {
      window.dispatchEvent(new CustomEvent('skychain:external-link-blocked', { detail: { url } }));
    } catch {
      // ignore
    }
    return;
  }

  if (window.skychainDesktop) {
    try {
      await window.skychainDesktop.openExternal(url);
      return;
    } catch {
      // fall through
    }
  }

  if (window.SkyChainAndroid?.openExternalUrl) {
    try {
      window.SkyChainAndroid.openExternalUrl(url);
      return;
    } catch {
      // fall through
    }
  }

  window.open(url, '_blank', 'noopener,noreferrer');
}

async function dispatchAndroidBackButton(): Promise<void> {
  // Execute registered handlers in LIFO order; the first handler returning true consumes the event.
  for (let i = backHandlers.length - 1; i >= 0; i -= 1) {
    try {
      const consumed = await backHandlers[i]();
      if (consumed) return;
    } catch {
      // continue to next handler
    }
  }

  // Fallback double-back press safeguard on Android native builds
  if (getPlatform() === 'android') {
    const now = Date.now();
    if (now - lastBackPressAt < 2200) {
      await quitApp();
      return;
    }
    lastBackPressAt = now;
    defaultBackExitPrompt?.('再按一次返回键退出游戏 / Press Back again to exit');
  }
}

function ensureBackListeners(): void {
  if (backListenersInstalled || typeof window === 'undefined') return;
  backListenersInstalled = true;

  window.addEventListener('skychain:android-back', () => {
    void dispatchAndroidBackButton();
  });

  try {
    window.Capacitor?.Plugins?.App?.addListener?.('backButton', () => {
      void dispatchAndroidBackButton();
    });
  } catch {
    // Optional Capacitor App plugin
  }
}

/**
 * Registers a LIFO Android hardware Back button handler.
 * Return `true` if the handler consumed the back press (e.g. closed a modal or paused the game).
 */
export function registerBackButtonHandler(handler: BackButtonHandler): () => void {
  ensureBackListeners();
  backHandlers.push(handler);
  return () => {
    const idx = backHandlers.indexOf(handler);
    if (idx !== -1) backHandlers.splice(idx, 1);
  };
}

/**
 * Configures the toast/prompt callback invoked on first unconsumed Android Back press
 * before the second press within 2.2s exits the app.
 */
export function setDefaultBackExitPrompt(onPrompt: ((message: string) => void) | null): void {
  ensureBackListeners();
  defaultBackExitPrompt = onPrompt;
}
