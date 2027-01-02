/**
 * CrazyGames HTML5 SDK v3 Bridge.
 * - Dynamically injects `https://sdk.crazygames.com/crazygames-sdk-v3.js` ONLY when
 *   running on the `crazygames` platform (never loads external scripts on Web/TapTap/itch/Discord).
 * - Integrates SDK init, loading/gameplay lifecycle events, happytime celebrations, and
 *   bidirectional `muteAudio` settings synchronization.
 * - Degrades silently when offline or when a local/Playwright stub pre-populates `window.CrazyGames`.
 */

export interface CrazyGamesSettings {
  muteAudio?: boolean;
  disableChat?: boolean;
  addChangeListener?: (listener: (...args: unknown[]) => void) => void;
  removeChangeListener?: (listener: (...args: unknown[]) => void) => void;
  setMuteAudio?: (muted: boolean) => void;
}

export interface CrazyGamesGameModule {
  loadingStart?: () => void;
  loadingStop?: () => void;
  gameplayStart?: () => void;
  gameplayStop?: () => void;
  happytime?: () => void;
  settings?: CrazyGamesSettings;
  addSettingsChangeListener?: (listener: (settings: CrazyGamesSettings) => void) => void;
  removeSettingsChangeListener?: (listener: (settings: CrazyGamesSettings) => void) => void;
}

export interface CrazyGamesSdk {
  init?: () => Promise<void> | void;
  environment?: string;
  game?: CrazyGamesGameModule;
  settings?: CrazyGamesSettings;
}

export interface CrazyGamesSdkState {
  available: boolean;
  initialized: boolean;
  muteAudio: boolean;
  disableChat: boolean;
}

declare global {
  interface Window {
    CrazyGames?: {
      SDK?: CrazyGamesSdk;
    };
  }
}

const SDK_LOAD_TIMEOUT_MS = 6000;

// Direct `import.meta.env.VITE_TARGET_PLATFORM` comparison allows Vite/Rollup to
// statically fold this to `false` in itch/taptap/discord builds and dead-code-eliminate
// the CrazyGames CDN script URL completely from non-CrazyGames bundles.
const CRAZYGAMES_ENABLED_IN_BUILD =
  !import.meta.env.VITE_TARGET_PLATFORM ||
  import.meta.env.VITE_TARGET_PLATFORM === 'crazygames';

type MuteListener = (muted: boolean) => void;

const muteListeners = new Set<MuteListener>();
let initPromise: Promise<CrazyGamesSdkState> | null = null;
let scriptLoadPromise: Promise<boolean> | null = null;
let initialized = false;
let settingsListenerBound = false;
let hostMuteAudio = false;
let hostDisableChat = false;

let desiredLoading = false;
let sentLoading = false;
let desiredGameplay = false;
let sentGameplay = false;

function getSdk(): CrazyGamesSdk | null {
  if (typeof window === 'undefined') return null;
  return window.CrazyGames?.SDK ?? null;
}

function readQueryMuteAudio(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const val = new URLSearchParams(window.location.search).get('muteAudio');
    return val === 'true' || val === '1';
  } catch {
    return false;
  }
}

function emitMuteAudio(nextMuted: boolean): void {
  const normalized = Boolean(nextMuted);
  if (normalized === hostMuteAudio) return;
  hostMuteAudio = normalized;
  for (const listener of muteListeners) {
    try {
      listener(normalized);
    } catch {
      // Isolate listener errors
    }
  }
}

function applySettingsSnapshot(settings: CrazyGamesSettings | null | undefined, notifyIfUnchangedTrue = false): void {
  if (!settings || typeof settings !== 'object') return;
  if (typeof settings.disableChat === 'boolean') {
    hostDisableChat = settings.disableChat;
  }
  if (typeof settings.muteAudio === 'boolean') {
    if (settings.muteAudio !== hostMuteAudio) {
      emitMuteAudio(settings.muteAudio);
    } else if (notifyIfUnchangedTrue && settings.muteAudio) {
      for (const listener of muteListeners) {
        try {
          listener(true);
        } catch {
          // ignore
        }
      }
    }
  }
}

function handleFlexibleSettingsChange(...args: unknown[]): void {
  if (args.length === 0) return;
  const first = args[0];
  if (typeof first === 'boolean') {
    emitMuteAudio(first);
    return;
  }
  if (typeof first === 'string') {
    if (first === 'muteAudio' && typeof args[1] === 'boolean') {
      emitMuteAudio(args[1]);
    } else if (first === 'disableChat' && typeof args[1] === 'boolean') {
      hostDisableChat = args[1];
    }
    return;
  }
  if (first && typeof first === 'object') {
    applySettingsSnapshot(first as CrazyGamesSettings);
  }
}

function bindSettingsListeners(sdk: CrazyGamesSdk): void {
  if (settingsListenerBound) return;
  settingsListenerBound = true;

  // Read initial settings from SDK or CrazyGames ?muteAudio=true query flag
  const initialSettings = sdk.game?.settings ?? sdk.settings;
  if (initialSettings && typeof initialSettings.muteAudio === 'boolean') {
    applySettingsSnapshot(initialSettings, true);
  } else if (readQueryMuteAudio()) {
    emitMuteAudio(true);
  }

  try {
    sdk.game?.addSettingsChangeListener?.((settings) => {
      applySettingsSnapshot(settings);
    });
  } catch {
    // ignore listener registration failure
  }

  try {
    sdk.game?.settings?.addChangeListener?.((...args: unknown[]) => {
      handleFlexibleSettingsChange(...args);
    });
  } catch {
    // ignore
  }

  try {
    if (sdk.settings && sdk.settings !== sdk.game?.settings) {
      sdk.settings.addChangeListener?.((...args: unknown[]) => {
        handleFlexibleSettingsChange(...args);
      });
    }
  } catch {
    // ignore
  }
}

function flushQueuedLifecycle(sdk: CrazyGamesSdk): void {
  if (desiredLoading && !sentLoading) {
    try {
      sdk.game?.loadingStart?.();
      sentLoading = true;
    } catch {
      // ignore
    }
  }
  if (desiredGameplay && !sentGameplay) {
    try {
      sdk.game?.gameplayStart?.();
      sentGameplay = true;
    } catch {
      // ignore
    }
  }
}

function loadCrazyGamesScript(): Promise<boolean> {
  if (!CRAZYGAMES_ENABLED_IN_BUILD) {
    return Promise.resolve(false);
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (getSdk()) return Promise.resolve(true);
  if (scriptLoadPromise) return scriptLoadPromise;

  const sdkScriptUrl = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';

  scriptLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${sdkScriptUrl}"]`
    );
    if (existing) {
      if (getSdk()) {
        resolve(true);
        return;
      }
      const onDone = () => resolve(Boolean(getSdk()));
      existing.addEventListener('load', onDone, { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      window.setTimeout(() => resolve(Boolean(getSdk())), SDK_LOAD_TIMEOUT_MS);
      return;
    }

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(Boolean(getSdk())), SDK_LOAD_TIMEOUT_MS);
    const script = document.createElement('script');
    script.src = sdkScriptUrl;
    script.async = true;
    script.defer = true;
    script.onload = () => finish(Boolean(getSdk()));
    script.onerror = () => finish(false);
    (document.head ?? document.documentElement).appendChild(script);
  });

  return scriptLoadPromise;
}

export function getCrazyGamesState(): CrazyGamesSdkState {
  const sdk = getSdk();
  return {
    available: Boolean(sdk),
    initialized,
    muteAudio: hostMuteAudio,
    disableChat: hostDisableChat,
  };
}

/**
 * Initializes the CrazyGames SDK v3 when `enabled` is true.
 * Never injects external scripts unless `enabled` is true and build allows CrazyGames.
 */
export function initCrazyGamesSdk(enabled: boolean): Promise<CrazyGamesSdkState> {
  if (!CRAZYGAMES_ENABLED_IN_BUILD) {
    return Promise.resolve(getCrazyGamesState());
  }
  if (!enabled || typeof window === 'undefined') {
    return Promise.resolve(getCrazyGamesState());
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (readQueryMuteAudio()) {
      emitMuteAudio(true);
    }

    let sdk = getSdk();
    if (!sdk) {
      await loadCrazyGamesScript();
      sdk = getSdk();
    }
    if (!sdk) {
      return getCrazyGamesState();
    }

    try {
      await sdk.init?.();
    } catch {
      // Degrade gracefully when running outside CrazyGames QA environment
    }

    initialized = true;
    bindSettingsListeners(sdk);
    flushQueuedLifecycle(sdk);
    return getCrazyGamesState();
  })();

  return initPromise;
}

export function cgLoadingStart(): void {
  desiredLoading = true;
  if (sentLoading) return;
  const sdk = getSdk();
  if (!sdk || !initialized) return;
  try {
    sdk.game?.loadingStart?.();
    sentLoading = true;
  } catch {
    // ignore
  }
}

export function cgLoadingStop(): void {
  desiredLoading = false;
  if (!sentLoading) return;
  sentLoading = false;
  const sdk = getSdk();
  if (!sdk) return;
  try {
    sdk.game?.loadingStop?.();
  } catch {
    // ignore
  }
}

export function cgGameplayStart(): void {
  desiredGameplay = true;
  if (sentGameplay) return;
  const sdk = getSdk();
  if (!sdk || !initialized) return;
  try {
    sdk.game?.gameplayStart?.();
    sentGameplay = true;
  } catch {
    // ignore
  }
}

export function cgGameplayStop(): void {
  desiredGameplay = false;
  if (!sentGameplay) return;
  sentGameplay = false;
  const sdk = getSdk();
  if (!sdk) return;
  try {
    sdk.game?.gameplayStop?.();
  } catch {
    // ignore
  }
}

export function cgHappytime(): void {
  const sdk = getSdk();
  if (!sdk || !initialized) return;
  try {
    sdk.game?.happytime?.();
  } catch {
    // ignore
  }
}

export function cgGetMuteAudio(): boolean {
  const sdk = getSdk();
  const live = sdk?.game?.settings?.muteAudio ?? sdk?.settings?.muteAudio;
  if (typeof live === 'boolean') {
    return live;
  }
  return hostMuteAudio;
}

export function cgSubscribeMuteAudio(listener: MuteListener): () => void {
  muteListeners.add(listener);
  if (cgGetMuteAudio()) {
    try {
      listener(true);
    } catch {
      // ignore
    }
  }
  return () => {
    muteListeners.delete(listener);
  };
}

/**
 * Optional reverse sync: informs a CrazyGames host/stub if it exposes a writable setter,
 * without ever throwing on read-only SDK settings objects.
 */
export function cgSyncGameMute(muted: boolean): void {
  const sdk = getSdk();
  if (!sdk) return;
  try {
    sdk.game?.settings?.setMuteAudio?.(Boolean(muted));
  } catch {
    // ignore read-only SDK settings
  }
}
