import { bgmEngine } from '../audio/bgmEngine';
import { soundEngine } from '../audio/soundEngine';
import {
  INTERSTITIAL_COOLDOWN_MS,
  useAdStore,
  type AdStoreState,
  type InterstitialSkipReason,
  type RewardedAdPlacement,
  type SettlementSource,
  type SettlementXpOffer,
} from '../store/adStore';
import { useGameStore } from '../store/gameStore';

export interface RewardedAdResult {
  rewarded: boolean;
  simulated: boolean;
  reason?: string;
}

export interface InterstitialAdResult {
  shown: boolean;
  simulated: boolean;
  skippedReason?: string;
}

export type TapTapContainerKind =
  | 'mock'
  | 'TapTapH5Ads'
  | 'TapTapSDK'
  | 'TapMinigame'
  | 'taptap'
  | 'tt'
  | 'simulated';

interface ContainerRewardedInstance {
  load?: () => Promise<void> | void;
  show?: () => Promise<void> | void;
  onClose?: (cb: (res?: { isEnded?: boolean; rewarded?: boolean; completed?: boolean }) => void) => void;
  offClose?: (cb: (res?: { isEnded?: boolean; rewarded?: boolean; completed?: boolean }) => void) => void;
  onError?: (cb: (err?: unknown) => void) => void;
  offError?: (cb: (err?: unknown) => void) => void;
  destroy?: () => void;
}

interface ContainerInterstitialInstance {
  load?: () => Promise<void> | void;
  show?: () => Promise<void> | void;
  onClose?: (cb: () => void) => void;
  offClose?: (cb: () => void) => void;
  onError?: (cb: (err?: unknown) => void) => void;
  offError?: (cb: (err?: unknown) => void) => void;
  destroy?: () => void;
}

interface TapTapAdNamespace {
  showRewardedVideo?: (opts?: { placement?: string }) => Promise<unknown> | unknown;
  showRewardedAd?: (opts?: { placement?: string }) => Promise<unknown> | unknown;
  showInterstitial?: () => Promise<unknown> | unknown;
  showInterstitialAd?: () => Promise<unknown> | unknown;
  createRewardedVideoAd?: (opts?: Record<string, never>) => ContainerRewardedInstance;
  createInterstitialAd?: (opts?: Record<string, never>) => ContainerInterstitialInstance;
}

export interface TapTapAdLifecycleEvent {
  type: 'rewarded' | 'interstitial';
  phase: 'start' | 'end' | 'skip';
  placement?: RewardedAdPlacement;
  rewarded?: boolean;
  shown?: boolean;
  simulated?: boolean;
  skippedReason?: string;
  bgmMuted?: boolean;
  adPlaying?: boolean;
}

export interface TapTapAdMock {
  showRewardedAd?: (
    placement: RewardedAdPlacement
  ) =>
    | boolean
    | { rewarded: boolean; simulated?: boolean; reason?: string }
    | Promise<boolean | { rewarded: boolean; simulated?: boolean; reason?: string }>;
  showInterstitialAd?: () =>
    | boolean
    | { shown: boolean; simulated?: boolean; skippedReason?: string }
    | Promise<boolean | { shown: boolean; simulated?: boolean; skippedReason?: string }>;
  simulationDurationMs?: number;
  defaultRewardedOutcome?: boolean;
  interstitialCooldownMs?: number;
  nowMs?: () => number;
  onEvent?: (event: TapTapAdLifecycleEvent) => void;
}

declare global {
  interface Window {
    TapTapH5Ads?: TapTapAdNamespace;
    TapTapSDK?: { ad?: TapTapAdNamespace };
    TapMinigame?: { ad?: TapTapAdNamespace };
    taptap?: { ad?: TapTapAdNamespace };
    tt?: {
      createRewardedVideoAd?: (opts?: Record<string, never>) => ContainerRewardedInstance;
      createInterstitialAd?: (opts?: Record<string, never>) => ContainerInterstitialInstance;
    };
    __SKYCHAIN_TAPTAP_AD_MOCK__?: TapTapAdMock;
    __SKYCHAIN_TAPTAP__?: {
      isTapTapMode: () => boolean;
      detectContainer: () => TapTapContainerKind;
      getState: () => AdStoreState;
      showRewardedAd: (placement: RewardedAdPlacement) => Promise<RewardedAdResult>;
      maybeShowInterstitialAd: (options?: { inSettlement?: boolean }) => Promise<InterstitialAdResult>;
      handleTapTapSettlement: (params: {
        runKey: string;
        source: SettlementSource;
        altitude: number;
        baseXp?: number;
      }) => Promise<{ offer: SettlementXpOffer; interstitial: InterstitialAdResult }>;
      resetPersistedProgress: () => void;
    };
  }
}

const DEFAULT_SIMULATION_MS = 1500;

const PLACEMENT_COPY: Record<RewardedAdPlacement, { title: string; subtitle: string }> = {
  revive: {
    title: '安全复活 · 激励视频',
    subtitle: '观看完毕后立即传回最近安全高台（本局不计入纯净速通榜）',
  },
  sweet_spot: {
    title: '60 秒起跳落点指引 · 激励视频',
    subtitle: '观看完毕后开启 60 秒 3D 起跳方向箭头与落点光环',
  },
  double_xp: {
    title: '双倍披风经验 · 激励视频',
    subtitle: '观看完毕后本局成长经验翻倍，加速解锁全部 6 款披风配色',
  },
};

let adInFlight = false;

function getMockHook(): TapTapAdMock | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.__SKYCHAIN_TAPTAP_AD_MOCK__;
}

function getNowMs(): number {
  const mock = getMockHook();
  if (mock?.nowMs) {
    try {
      const v = mock.nowMs();
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    } catch {
      // Fall back to Date.now
    }
  }
  return Date.now();
}

function emitMockEvent(event: TapTapAdLifecycleEvent): void {
  const mock = getMockHook();
  if (!mock?.onEvent) return;
  try {
    mock.onEvent(event);
  } catch {
    // Never let observer callbacks throw
  }
}

function hasTapTapContainerGlobals(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.TapTapH5Ads ||
      window.TapTapSDK ||
      window.TapMinigame ||
      window.taptap ||
      window.__SKYCHAIN_TAPTAP_AD_MOCK__
  );
}

/**
 * Standalone TapTap CN H5 Minigame runtime detection.
 * Priority:
 *  1. Explicit `?platform=` query param (`taptap` -> true, any other value -> false)
 *  2. Build-time `VITE_TARGET_PLATFORM === 'taptap'`
 *  3. TapTap H5 container globals (`TapTapH5Ads` / `TapTapSDK` / `TapMinigame` / `taptap`) or TapTap UA
 */
export function isTapTapMode(): boolean {
  if (typeof window === 'undefined') {
    return import.meta.env.VITE_TARGET_PLATFORM === 'taptap';
  }

  try {
    const params = new URLSearchParams(window.location.search);
    const queryPlatform = params.get('platform')?.trim().toLowerCase();
    if (queryPlatform) {
      return queryPlatform === 'taptap';
    }
  } catch {
    // Ignore malformed query strings
  }

  if (import.meta.env.VITE_TARGET_PLATFORM === 'taptap') {
    return true;
  }

  if (hasTapTapContainerGlobals()) {
    return true;
  }

  if (typeof navigator !== 'undefined' && /TapTap/i.test(navigator.userAgent || '')) {
    return true;
  }

  return false;
}

export function detectTapTapAdContainer(): TapTapContainerKind {
  if (typeof window === 'undefined') return 'simulated';
  if (window.__SKYCHAIN_TAPTAP_AD_MOCK__) return 'mock';
  if (window.TapTapH5Ads) return 'TapTapH5Ads';
  if (window.TapTapSDK?.ad) return 'TapTapSDK';
  if (window.TapMinigame?.ad) return 'TapMinigame';
  if (window.taptap?.ad) return 'taptap';
  if (typeof window.tt?.createRewardedVideoAd === 'function') return 'tt';
  return 'simulated';
}

function interpretRewardedResponse(res: unknown): boolean {
  if (typeof res === 'boolean') return res;
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    if (typeof obj.rewarded === 'boolean') return obj.rewarded;
    if (typeof obj.isEnded === 'boolean') return obj.isEnded;
    if (typeof obj.completed === 'boolean') return obj.completed;
    if (obj.status === 'completed' || obj.status === 'rewarded') return true;
  }
  // If container resolves with void/undefined without error, treat as completed
  return res === undefined;
}

function interpretInterstitialResponse(res: unknown): boolean {
  if (typeof res === 'boolean') return res;
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    if (typeof obj.shown === 'boolean') return obj.shown;
    if (typeof obj.ok === 'boolean') return obj.ok;
  }
  return res === undefined;
}

async function runRewardedViaNamespace(
  ns: TapTapAdNamespace,
  placement: RewardedAdPlacement
): Promise<RewardedAdResult | null> {
  if (typeof ns.showRewardedVideo === 'function') {
    const res = await ns.showRewardedVideo({ placement });
    const rewarded = interpretRewardedResponse(res);
    return { rewarded, simulated: false, reason: rewarded ? undefined : 'closed_early' };
  }
  if (typeof ns.showRewardedAd === 'function') {
    const res = await ns.showRewardedAd({ placement });
    const rewarded = interpretRewardedResponse(res);
    return { rewarded, simulated: false, reason: rewarded ? undefined : 'closed_early' };
  }
  if (typeof ns.createRewardedVideoAd === 'function') {
    // Zero hardcoded ad slot ID: container manages slots automatically
    const ad = ns.createRewardedVideoAd({});
    return runRewardedViaInstance(ad);
  }
  return null;
}

async function runInterstitialViaNamespace(
  ns: TapTapAdNamespace
): Promise<InterstitialAdResult | null> {
  if (typeof ns.showInterstitial === 'function') {
    const res = await ns.showInterstitial();
    const shown = interpretInterstitialResponse(res);
    return { shown, simulated: false, skippedReason: shown ? undefined : 'container_unavailable' };
  }
  if (typeof ns.showInterstitialAd === 'function') {
    const res = await ns.showInterstitialAd();
    const shown = interpretInterstitialResponse(res);
    return { shown, simulated: false, skippedReason: shown ? undefined : 'container_unavailable' };
  }
  if (typeof ns.createInterstitialAd === 'function') {
    const ad = ns.createInterstitialAd({});
    return runInterstitialViaInstance(ad);
  }
  return null;
}

function runRewardedViaInstance(ad: ContainerRewardedInstance | null | undefined): Promise<RewardedAdResult> {
  if (!ad || typeof ad.show !== 'function') {
    return Promise.resolve({ rewarded: false, simulated: false, reason: 'container_unavailable' });
  }
  return new Promise<RewardedAdResult>((resolve) => {
    let settled = false;
    const finish = (result: RewardedAdResult) => {
      if (settled) return;
      settled = true;
      try {
        ad.offClose?.(onClose);
        ad.offError?.(onError);
      } catch {
        // Ignore cleanup errors
      }
      resolve(result);
    };

    const onClose = (res?: { isEnded?: boolean; rewarded?: boolean; completed?: boolean }) => {
      const rewarded = interpretRewardedResponse(res);
      finish({ rewarded, simulated: false, reason: rewarded ? undefined : 'closed_early' });
    };
    const onError = () => {
      finish({ rewarded: false, simulated: false, reason: 'ad_error' });
    };

    try {
      ad.onClose?.(onClose);
      ad.onError?.(onError);
      const loadStep = typeof ad.load === 'function' ? Promise.resolve(ad.load()) : Promise.resolve();
      loadStep
        .then(() => ad.show?.())
        .catch(() => {
          finish({ rewarded: false, simulated: false, reason: 'ad_error' });
        });
    } catch {
      finish({ rewarded: false, simulated: false, reason: 'ad_error' });
    }
  });
}

function runInterstitialViaInstance(
  ad: ContainerInterstitialInstance | null | undefined
): Promise<InterstitialAdResult> {
  if (!ad || typeof ad.show !== 'function') {
    return Promise.resolve({ shown: false, simulated: false, skippedReason: 'container_unavailable' });
  }
  return new Promise<InterstitialAdResult>((resolve) => {
    let settled = false;
    const finish = (result: InterstitialAdResult) => {
      if (settled) return;
      settled = true;
      try {
        ad.offClose?.(onClose);
        ad.offError?.(onError);
      } catch {
        // Ignore cleanup errors
      }
      resolve(result);
    };

    const onClose = () => {
      finish({ shown: true, simulated: false });
    };
    const onError = () => {
      finish({ shown: false, simulated: false, skippedReason: 'error' });
    };

    try {
      ad.onClose?.(onClose);
      ad.onError?.(onError);
      const loadStep = typeof ad.load === 'function' ? Promise.resolve(ad.load()) : Promise.resolve();
      loadStep
        .then(() => ad.show?.())
        .then(() => {
          // If the container doesn't provide onClose, resolve cleanly after show() settles
          if (!ad.onClose) {
            finish({ shown: true, simulated: false });
          }
        })
        .catch(() => {
          finish({ shown: false, simulated: false, skippedReason: 'error' });
        });
    } catch {
      finish({ shown: false, simulated: false, skippedReason: 'error' });
    }
  });
}

function runSimulatedRewarded(placement: RewardedAdPlacement): Promise<RewardedAdResult> {
  const mock = getMockHook();
  const durationMs = Math.max(
    60,
    typeof mock?.simulationDurationMs === 'number' && Number.isFinite(mock.simulationDurationMs)
      ? mock.simulationDurationMs
      : DEFAULT_SIMULATION_MS
  );
  const defaultRewarded = mock?.defaultRewardedOutcome ?? true;
  const copy = PLACEMENT_COPY[placement];

  return new Promise<RewardedAdResult>((resolve) => {
    let settled = false;
    let timerId: number | null = null;

    const finish = (rewarded: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      if (timerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerId);
        timerId = null;
      }
      useAdStore.getState().setSimulationState(null);
      resolve({ rewarded, simulated: true, reason });
    };

    useAdStore.getState().setSimulationState({
      kind: 'rewarded',
      placement,
      title: copy.title,
      subtitle: copy.subtitle,
      startedAtMs: Date.now(),
      durationMs,
      onCancel: () => finish(false, 'closed_early'),
    });

    if (typeof window !== 'undefined') {
      timerId = window.setTimeout(() => {
        finish(defaultRewarded, defaultRewarded ? undefined : 'mock_declined');
      }, durationMs);
    } else {
      finish(defaultRewarded, defaultRewarded ? undefined : 'mock_declined');
    }
  });
}

function runSimulatedInterstitial(): Promise<InterstitialAdResult> {
  const mock = getMockHook();
  const durationMs = Math.max(
    60,
    typeof mock?.simulationDurationMs === 'number' && Number.isFinite(mock.simulationDurationMs)
      ? mock.simulationDurationMs
      : DEFAULT_SIMULATION_MS
  );

  return new Promise<InterstitialAdResult>((resolve) => {
    let settled = false;
    let timerId: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timerId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timerId);
        timerId = null;
      }
      useAdStore.getState().setSimulationState(null);
      resolve({ shown: true, simulated: true });
    };

    useAdStore.getState().setSimulationState({
      kind: 'interstitial',
      title: '局间休息 · 插屏广告预览',
      subtitle: 'TapTap H5 合规插屏（首局免打扰 · 120 秒冷却）',
      startedAtMs: Date.now(),
      durationMs,
      onCancel: () => finish(),
    });

    if (typeof window !== 'undefined') {
      timerId = window.setTimeout(finish, durationMs);
    } else {
      finish();
    }
  });
}

/**
 * Guarantees audio mute/suspend & physics pause before ad playback,
 * and ALWAYS restores prior mute state & unpauses physics in `finally`.
 */
async function runWithAudioAndPhysicsPaused<T>(
  meta: { type: 'rewarded' | 'interstitial'; placement?: RewardedAdPlacement },
  task: () => Promise<T>
): Promise<T> {
  adInFlight = true;
  const adStore = useAdStore.getState();
  adStore.setAdPlaying(true);

  if (typeof document !== 'undefined' && document.pointerLockElement) {
    try {
      document.exitPointerLock();
    } catch {
      // Ignore pointer lock exit errors in embedded sandboxes
    }
  }

  const prevGameMuted = useGameStore.getState().muted;
  const prevBgmMuted = bgmEngine.getState().muted;
  const restoreMuted = prevGameMuted || prevBgmMuted;

  try {
    bgmEngine.setMuted(true);
    soundEngine.setMuted(true);
    soundEngine.setSuspended(true);
    soundEngine.silenceAmbience();
  } catch {
    // Audio suspension must never crash ad flow
  }

  emitMockEvent({
    type: meta.type,
    phase: 'start',
    placement: meta.placement,
    bgmMuted: bgmEngine.getState().muted,
    adPlaying: useAdStore.getState().adPlaying,
  });

  try {
    return await task();
  } finally {
    try {
      const latestGameMuted = useGameStore.getState().muted;
      const finalMuted = latestGameMuted || restoreMuted;
      soundEngine.setSuspended(false);
      soundEngine.setMuted(finalMuted);
      bgmEngine.setMuted(finalMuted);
    } catch {
      // Ignore audio resume errors in headless contexts
    }
    useAdStore.getState().setSimulationState(null);
    useAdStore.getState().setAdPlaying(false);
    adInFlight = false;
  }
}

/**
 * Shows a TapTap H5 voluntary rewarded video ad for the given placement.
 * Zero hardcoded ad slot IDs; falls back cleanly to a 1.5s visual simulation in QA/dev without container globals.
 */
export async function showRewardedAd(placement: RewardedAdPlacement): Promise<RewardedAdResult> {
  if (adInFlight || useAdStore.getState().adPlaying) {
    return { rewarded: false, simulated: false, reason: 'ad_in_progress' };
  }

  const result = await runWithAudioAndPhysicsPaused({ type: 'rewarded', placement }, async () => {
    try {
      const mock = getMockHook();
      if (mock?.showRewardedAd) {
        const res = await mock.showRewardedAd(placement);
        if (typeof res === 'boolean') {
          return { rewarded: res, simulated: true, reason: res ? undefined : 'mock_declined' };
        }
        return {
          rewarded: Boolean(res?.rewarded),
          simulated: res?.simulated ?? true,
          reason: res?.reason,
        };
      }

      if (typeof window !== 'undefined') {
        const namespaces: (TapTapAdNamespace | undefined)[] = [
          window.TapTapH5Ads,
          window.TapTapSDK?.ad,
          window.TapMinigame?.ad,
          window.taptap?.ad,
        ];
        for (const ns of namespaces) {
          if (!ns) continue;
          const handled = await runRewardedViaNamespace(ns, placement);
          if (handled) return handled;
        }
        if (typeof window.tt?.createRewardedVideoAd === 'function') {
          const ad = window.tt.createRewardedVideoAd({});
          return await runRewardedViaInstance(ad);
        }
      }

      return await runSimulatedRewarded(placement);
    } catch {
      return { rewarded: false, simulated: false, reason: 'ad_error' };
    }
  });

  emitMockEvent({
    type: 'rewarded',
    phase: 'end',
    placement,
    rewarded: result.rewarded,
    simulated: result.simulated,
    bgmMuted: bgmEngine.getState().muted,
    adPlaying: useAdStore.getState().adPlaying,
  });

  return result;
}

/**
 * Ultra-restrained TapTap H5 settlement interstitial with hard compliance guards:
 *  - NEVER outside TapTap mode (`'not_taptap'`)
 *  - NEVER while airborne / mid-gameplay (`'in_gameplay'`)
 *  - NEVER on player's first match (`completedRunsCount < 1` -> `'first_run'`)
 *  - NEVER within 120s since last interstitial (`'cooldown'`)
 */
export async function maybeShowInterstitialAd(options?: {
  inSettlement?: boolean;
}): Promise<InterstitialAdResult> {
  const skip = (skippedReason: InterstitialSkipReason): InterstitialAdResult => {
    emitMockEvent({
      type: 'interstitial',
      phase: 'skip',
      shown: false,
      skippedReason,
      bgmMuted: bgmEngine.getState().muted,
      adPlaying: useAdStore.getState().adPlaying,
    });
    return { shown: false, simulated: false, skippedReason };
  };

  if (!isTapTapMode()) {
    return skip('not_taptap');
  }

  const adState = useAdStore.getState();
  const gs = useGameStore.getState();
  const gameInSettlement =
    gs.summitReached || gs.aiChaseStatus === 'caught' || gs.aiChaseStatus === 'escaped';
  const effectiveInSettlement =
    typeof options?.inSettlement === 'boolean'
      ? options.inSettlement
      : adState.inSettlement || gameInSettlement;

  if (!effectiveInSettlement) {
    return skip('in_gameplay');
  }

  if (adState.completedRunsCount < 1) {
    return skip('first_run');
  }

  const mock = getMockHook();
  const cooldownMs =
    typeof mock?.interstitialCooldownMs === 'number' &&
    Number.isFinite(mock.interstitialCooldownMs) &&
    mock.interstitialCooldownMs >= 0
      ? mock.interstitialCooldownMs
      : INTERSTITIAL_COOLDOWN_MS;
  const now = getNowMs();
  if (adState.lastInterstitialAtMs > 0 && now - adState.lastInterstitialAtMs < cooldownMs) {
    return skip('cooldown');
  }

  if (adInFlight || adState.adPlaying) {
    return skip('ad_in_progress');
  }

  const result = await runWithAudioAndPhysicsPaused({ type: 'interstitial' }, async () => {
    try {
      if (mock?.showInterstitialAd) {
        const res = await mock.showInterstitialAd();
        if (typeof res === 'boolean') {
          return {
            shown: res,
            simulated: true,
            skippedReason: res ? undefined : 'mock_skipped',
          };
        }
        return {
          shown: Boolean(res?.shown),
          simulated: res?.simulated ?? true,
          skippedReason: res?.skippedReason,
        };
      }

      if (typeof window !== 'undefined') {
        const namespaces: (TapTapAdNamespace | undefined)[] = [
          window.TapTapH5Ads,
          window.TapTapSDK?.ad,
          window.TapMinigame?.ad,
          window.taptap?.ad,
        ];
        for (const ns of namespaces) {
          if (!ns) continue;
          const handled = await runInterstitialViaNamespace(ns);
          if (handled) return handled;
        }
        if (typeof window.tt?.createInterstitialAd === 'function') {
          const ad = window.tt.createInterstitialAd({});
          return await runInterstitialViaInstance(ad);
        }
      }

      return await runSimulatedInterstitial();
    } catch {
      return { shown: false, simulated: false, skippedReason: 'error' };
    }
  });

  if (result.shown) {
    useAdStore.getState().markInterstitialShown(getNowMs());
  }

  emitMockEvent({
    type: 'interstitial',
    phase: 'end',
    shown: result.shown,
    simulated: result.simulated,
    skippedReason: result.skippedReason,
    bgmMuted: bgmEngine.getState().muted,
    adPlaying: useAdStore.getState().adPlaying,
  });

  return result;
}

/**
 * High-level TapTap settlement coordinator:
 *  1. Grants base cape XP & opens voluntary 2x XP card (sets `inSettlement = true`).
 *  2. Evaluates ultra-restrained interstitial (`completedRunsCount < 1` skips run 1 cleanly!).
 *  3. Increments `completedRunsCount` and persists to `localStorage`.
 */
export async function handleTapTapSettlement(params: {
  runKey: string;
  source: SettlementSource;
  altitude: number;
  baseXp?: number;
}): Promise<{ offer: SettlementXpOffer; interstitial: InterstitialAdResult }> {
  const adStore = useAdStore.getState();
  const isDuplicateRun = adStore.settlementXpOffer?.runKey === params.runKey;
  const offer = adStore.openSettlementXpOffer(params);

  if (isDuplicateRun) {
    return {
      offer,
      interstitial: { shown: false, simulated: false, skippedReason: 'duplicate_settlement' },
    };
  }

  const interstitial = await maybeShowInterstitialAd({ inSettlement: true });
  useAdStore.getState().recordCompletedRun();
  return { offer, interstitial };
}

let bridgeInitialized = false;

/**
 * Registers the safe QA/Playwright debug bridge (`window.__SKYCHAIN_TAPTAP__`)
 * and syncs the locally unlocked TapTap cape color when no cloud profile overrides it.
 */
export function initTapTapBridge(): void {
  if (typeof window === 'undefined') return;
  window.__SKYCHAIN_TAPTAP__ = {
    isTapTapMode,
    detectContainer: detectTapTapAdContainer,
    getState: () => useAdStore.getState(),
    showRewardedAd,
    maybeShowInterstitialAd,
    handleTapTapSettlement,
    resetPersistedProgress: () => useAdStore.getState().resetPersistedProgress(),
  };

  if (bridgeInitialized) return;
  bridgeInitialized = true;

  if (isTapTapMode()) {
    const gs = useGameStore.getState();
    const selectedCape = useAdStore.getState().selectedCapeColor;
    if (!gs.profileCapeColor && selectedCape) {
      gs.setProfileCapeColor(selectedCape);
    }
  }
}

initTapTapBridge();
