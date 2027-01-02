/**
 * Official Web PWA Service Worker Registration.
 * Registers `./sw.js` ONLY when `getPlatformCapabilities().enableServiceWorker` is true
 * (i.e. official `web` / `pwa` builds — strictly disabled on itch, CrazyGames, TapTap,
 * Discord Activities, Steam Desktop, and Android Capacitor).
 */

import { getPlatformCapabilities, resolveAssetUrl } from './platformAdapter';

export interface PwaRegistrationState {
  supported: boolean;
  enabled: boolean;
  registered: boolean;
  scope: string | null;
  error: string | null;
}

const state: PwaRegistrationState = {
  supported: false,
  enabled: false,
  registered: false,
  scope: null,
  error: null,
};

let registrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function isLocalhostHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

function shouldSkipDevMode(): boolean {
  if (typeof import.meta === 'undefined' || !import.meta.env) return false;
  if (!import.meta.env.DEV) return false;
  if (typeof window !== 'undefined') {
    try {
      if (new URLSearchParams(window.location.search).get('sw') === '1') {
        return false;
      }
    } catch {
      // ignore
    }
  }
  return true;
}

export function getPwaRegistrationState(): PwaRegistrationState {
  return { ...state };
}

/**
 * Registers the static-asset PWA service worker cleanly when allowed by the active platform.
 * Never throws uncaught exceptions.
 */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return Promise.resolve(null);
  }

  state.supported = 'serviceWorker' in navigator;
  const caps = getPlatformCapabilities();
  const secureOrigin =
    window.isSecureContext ||
    window.location.protocol === 'https:' ||
    isLocalhostHost(window.location.hostname);

  state.enabled = Boolean(state.supported && caps.enableServiceWorker && secureOrigin && !shouldSkipDevMode());

  if (!state.enabled) {
    return Promise.resolve(null);
  }

  if (registrationPromise) return registrationPromise;

  const doRegister = async (): Promise<ServiceWorkerRegistration | null> => {
    try {
      const swUrl = resolveAssetUrl('sw.js');
      const scope = resolveAssetUrl('');
      const reg = await navigator.serviceWorker.register(swUrl, { scope });
      state.registered = true;
      state.scope = reg.scope;
      state.error = null;
      return reg;
    } catch (err) {
      state.registered = false;
      state.error = err instanceof Error ? err.message : String(err);
      return null;
    }
  };

  registrationPromise = new Promise<ServiceWorkerRegistration | null>((resolve) => {
    if (document.readyState === 'complete') {
      void doRegister().then(resolve);
      return;
    }
    window.addEventListener(
      'load',
      () => {
        void doRegister().then(resolve);
      },
      { once: true }
    );
  });

  return registrationPromise;
}

export async function unregisterServiceWorkers(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
    state.registered = false;
    state.scope = null;
    registrationPromise = null;
  } catch {
    // ignore
  }
}
