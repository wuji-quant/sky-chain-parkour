import { create } from 'zustand';
import { CAPE_COLOR_PRESETS } from '../network/authClient';
import { useGameStore } from './gameStore';

export type RewardedAdPlacement = 'revive' | 'sweet_spot' | 'double_xp';

export type InterstitialSkipReason =
  | 'not_taptap'
  | 'first_run'
  | 'cooldown'
  | 'in_gameplay'
  | 'ad_in_progress'
  | 'container_unavailable'
  | 'error';

export type ReviveReason = 'big_fall' | 'chase_caught';

export type SettlementSource =
  | 'summit'
  | 'ai_chase_escaped'
  | 'ai_chase_caught'
  | 'endless'
  | 'coop';

export const MAX_REVIVES_PER_RUN = 2;
export const SOLO_BIG_FALL_THRESHOLD_M = 15;
export const SWEET_SPOT_BAND_TOLERANCE_M = 6;
export const SWEET_SPOT_TRIGGER_FAILS = 3;
export const SWEET_SPOT_DURATION_MS = 60_000;
export const INTERSTITIAL_COOLDOWN_MS = 120_000;
export const CAPE_XP_PER_UNLOCK = 100;

export interface TapTapCapePreset {
  color: string;
  nameZh: string;
  unlockXp: number;
}

const TAPTAP_CAPE_NAMES_ZH: readonly string[] = [
  '琥珀流金',
  '翠玉青岚',
  '苍穹碧蓝',
  '绯红落霞',
  '云巅象牙',
  '星海黑曜',
] as const;

/**
 * 6 TapTap IAA cosmetic cape presets aligned with `CAPE_COLOR_PRESETS`:
 * First 2 unlocked by default (0 XP); every +100 XP unlocks the next preset (100 / 200 / 300 / 400 XP).
 */
export const TAPTAP_CAPE_PRESETS: readonly TapTapCapePreset[] = CAPE_COLOR_PRESETS.slice(0, 6).map(
  (color, idx) => ({
    color,
    nameZh: TAPTAP_CAPE_NAMES_ZH[idx] ?? `披风 #${idx + 1}`,
    unlockXp: idx < 2 ? 0 : (idx - 1) * CAPE_XP_PER_UNLOCK,
  })
);

export const DEFAULT_UNLOCKED_CAPES: readonly string[] = TAPTAP_CAPE_PRESETS.filter(
  (preset) => preset.unlockXp === 0
).map((preset) => preset.color);

export interface SafePlatformSnapshot {
  pos: [number, number, number];
  altitude: number;
  label: string;
  stageId?: string;
  recordedAtMs: number;
}

export interface ReviveOffer {
  reason: ReviveReason;
  dropMeters: number;
  safePos: [number, number, number];
  safeLabel: string;
  safeStageId?: string;
  offeredAtMs: number;
  remainingRevives: number;
}

export interface PendingReviveWarp {
  pos: [number, number, number];
  stageId?: string;
  label: string;
  reason: ReviveReason;
}

export interface SettlementXpOffer {
  runKey: string;
  source: SettlementSource;
  altitude: number;
  baseXp: number;
  doubled: boolean;
  newlyUnlockedCapes: string[];
}

export interface AdSimulationState {
  kind: 'rewarded' | 'interstitial';
  placement?: RewardedAdPlacement;
  title: string;
  subtitle: string;
  startedAtMs: number;
  durationMs: number;
  onCancel?: () => void;
}

interface PersistedAdProgress {
  capeXp: number;
  unlockedCapes: string[];
  selectedCapeColor: string;
  completedRunsCount: number;
  lastInterstitialAtMs: number;
}

const AD_PROGRESS_STORAGE_KEY = 'skychain_taptap_iaa_v1';

export function computeUnlockedCapesForXp(xp: number): string[] {
  const safeXp = Math.max(0, Number.isFinite(xp) ? Math.floor(xp) : 0);
  const unlocked = new Set<string>(DEFAULT_UNLOCKED_CAPES);
  for (const preset of TAPTAP_CAPE_PRESETS) {
    if (safeXp >= preset.unlockXp) {
      unlocked.add(preset.color);
    }
  }
  return Array.from(unlocked);
}

export function computeRunBaseXp(source: SettlementSource, altitude: number): number {
  const safeAlt = Math.max(0, Number.isFinite(altitude) ? altitude : 0);
  switch (source) {
    case 'summit':
      return 60;
    case 'ai_chase_escaped':
      return 55;
    case 'ai_chase_caught':
      return Math.max(20, Math.min(45, Math.round(15 + safeAlt * 0.1)));
    case 'endless':
      return Math.max(25, Math.min(70, Math.round(20 + safeAlt * 0.06)));
    case 'coop':
    default:
      return Math.max(20, Math.min(60, Math.round(15 + safeAlt * 0.08)));
  }
}

function loadPersistedProgress(): PersistedAdProgress {
  const fallback: PersistedAdProgress = {
    capeXp: 0,
    unlockedCapes: [...DEFAULT_UNLOCKED_CAPES],
    selectedCapeColor: DEFAULT_UNLOCKED_CAPES[0] ?? '#d4a853',
    completedRunsCount: 0,
    lastInterstitialAtMs: 0,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(AD_PROGRESS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedAdProgress>;
    const capeXp =
      typeof parsed.capeXp === 'number' && Number.isFinite(parsed.capeXp) && parsed.capeXp >= 0
        ? Math.floor(parsed.capeXp)
        : 0;
    const derivedUnlocked = new Set<string>(computeUnlockedCapesForXp(capeXp));
    if (Array.isArray(parsed.unlockedCapes)) {
      const validColors = new Set(TAPTAP_CAPE_PRESETS.map((p) => p.color));
      for (const c of parsed.unlockedCapes) {
        if (typeof c === 'string' && validColors.has(c)) {
          derivedUnlocked.add(c);
        }
      }
    }
    const unlockedCapes = Array.from(derivedUnlocked);
    const selectedCapeColor =
      typeof parsed.selectedCapeColor === 'string' && derivedUnlocked.has(parsed.selectedCapeColor)
        ? parsed.selectedCapeColor
        : unlockedCapes[0] ?? fallback.selectedCapeColor;
    const completedRunsCount =
      typeof parsed.completedRunsCount === 'number' &&
      Number.isFinite(parsed.completedRunsCount) &&
      parsed.completedRunsCount >= 0
        ? Math.floor(parsed.completedRunsCount)
        : 0;
    const lastInterstitialAtMs =
      typeof parsed.lastInterstitialAtMs === 'number' &&
      Number.isFinite(parsed.lastInterstitialAtMs) &&
      parsed.lastInterstitialAtMs >= 0
        ? Math.floor(parsed.lastInterstitialAtMs)
        : 0;

    return {
      capeXp,
      unlockedCapes,
      selectedCapeColor,
      completedRunsCount,
      lastInterstitialAtMs,
    };
  } catch {
    return fallback;
  }
}

function savePersistedProgress(progress: PersistedAdProgress): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AD_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

type ReviveWarpListener = (warp: PendingReviveWarp) => void;
const reviveWarpListeners = new Set<ReviveWarpListener>();

/**
 * Optional imperative subscriber invoked whenever a rewarded revive succeeds.
 * `PlayerController` can either poll `consumeReviveWarp()` or subscribe here.
 */
export function registerReviveWarpListener(listener: ReviveWarpListener): () => void {
  reviveWarpListeners.add(listener);
  return () => {
    reviveWarpListeners.delete(listener);
  };
}

export interface AdStoreState {
  // Persisted IAA growth & interstitial frequency state
  capeXp: number;
  unlockedCapes: string[];
  selectedCapeColor: string;
  completedRunsCount: number;
  lastInterstitialAtMs: number;

  // Ad playback & pause bridge
  adPlaying: boolean;
  simulationState: AdSimulationState | null;

  // Point 1: Voluntary Safe Revive (max 2 / run)
  revivesUsedThisRun: number;
  usedReviveInRun: boolean;
  reviveOffer: ReviveOffer | null;
  pendingReviveWarp: PendingReviveWarp | null;
  lastSafePlatform: SafePlatformSnapshot | null;

  // Point 2: Voluntary 60s Landing Sweet-Spot Guidance (after 3 fails in +/-6m band)
  failBandAltitude: number | null;
  consecutiveFailsAtBand: number;
  sweetSpotOfferVisible: boolean;
  sweetSpotDismissedBand: number | null;
  sweetSpotGuideUntilMs: number;

  // Point 3 & 4: Settlement 2x XP & Interstitial pause-point guard
  inSettlement: boolean;
  settlementXpOffer: SettlementXpOffer | null;

  // Actions
  setAdPlaying: (playing: boolean) => void;
  setSimulationState: (sim: AdSimulationState | null) => void;

  recordSafePlatform: (
    pos: [number, number, number],
    altitude: number,
    label?: string,
    stageId?: string
  ) => void;
  offerRevive: (params: {
    reason: ReviveReason;
    dropMeters?: number;
    safePos?: [number, number, number];
    safeLabel?: string;
    safeStageId?: string;
  }) => boolean;
  dismissReviveOffer: () => void;
  grantReviveReward: () => PendingReviveWarp | null;
  consumeReviveWarp: () => PendingReviveWarp | null;

  recordBandFailure: (altitude: number) => boolean;
  clearBandFailuresIfClimbed: (currentAltitude: number) => void;
  dismissSweetSpotOffer: () => void;
  activateSweetSpotGuide: (durationMs?: number) => void;

  setInSettlement: (inSettlement: boolean) => void;
  openSettlementXpOffer: (params: {
    runKey: string;
    source: SettlementSource;
    altitude: number;
    baseXp?: number;
  }) => SettlementXpOffer;
  claimSettlementDoubleXp: () => { addedXp: number; newlyUnlockedCapes: string[] } | null;
  closeSettlement: () => void;
  selectUnlockedCape: (color: string) => boolean;

  recordCompletedRun: () => number;
  markInterstitialShown: (atMs?: number) => void;
  resetRunAdState: () => void;
  resetPersistedProgress: () => void;
  getLeaderboardReviveTag: () => { revived: boolean; eligibleForCleanSpeedrun: boolean };
}

const initialPersisted = loadPersistedProgress();

function persistFromState(state: AdStoreState): void {
  savePersistedProgress({
    capeXp: state.capeXp,
    unlockedCapes: state.unlockedCapes,
    selectedCapeColor: state.selectedCapeColor,
    completedRunsCount: state.completedRunsCount,
    lastInterstitialAtMs: state.lastInterstitialAtMs,
  });
}

export const useAdStore = create<AdStoreState>((set, get) => ({
  capeXp: initialPersisted.capeXp,
  unlockedCapes: initialPersisted.unlockedCapes,
  selectedCapeColor: initialPersisted.selectedCapeColor,
  completedRunsCount: initialPersisted.completedRunsCount,
  lastInterstitialAtMs: initialPersisted.lastInterstitialAtMs,

  adPlaying: false,
  simulationState: null,

  revivesUsedThisRun: 0,
  usedReviveInRun: false,
  reviveOffer: null,
  pendingReviveWarp: null,
  lastSafePlatform: null,

  failBandAltitude: null,
  consecutiveFailsAtBand: 0,
  sweetSpotOfferVisible: false,
  sweetSpotDismissedBand: null,
  sweetSpotGuideUntilMs: 0,

  inSettlement: false,
  settlementXpOffer: null,

  setAdPlaying: (playing) => {
    if (get().adPlaying === playing) return;
    set({ adPlaying: playing });
  },

  setSimulationState: (sim) => {
    set({ simulationState: sim });
  },

  recordSafePlatform: (pos, altitude, label, stageId) => {
    const safeAlt = Math.max(0, Number.isFinite(altitude) ? altitude : pos[1]);
    const prev = get().lastSafePlatform;
    // Avoid noisy state writes when standing on the same spot
    if (
      prev &&
      Math.abs(prev.pos[0] - pos[0]) < 0.75 &&
      Math.abs(prev.pos[1] - pos[1]) < 0.6 &&
      Math.abs(prev.pos[2] - pos[2]) < 0.75
    ) {
      return;
    }
    set({
      lastSafePlatform: {
        pos: [pos[0], pos[1], pos[2]],
        altitude: safeAlt,
        label: label ?? `${Math.round(safeAlt)}m 安全高台`,
        stageId,
        recordedAtMs: Date.now(),
      },
    });
  },

  offerRevive: ({ reason, dropMeters = 0, safePos, safeLabel, safeStageId }) => {
    const state = get();
    if (state.adPlaying || state.reviveOffer) return false;
    if (state.revivesUsedThisRun >= MAX_REVIVES_PER_RUN) return false;

    const fallbackSafe = state.lastSafePlatform;
    const gs = useGameStore.getState();
    const resolvedPos: [number, number, number] = safePos
      ? [safePos[0], safePos[1], safePos[2]]
      : fallbackSafe
        ? [...fallbackSafe.pos]
        : [...gs.activeCheckpointPos];
    const resolvedLabel =
      safeLabel ?? fallbackSafe?.label ?? gs.activeCheckpointLabel ?? '最近安全高台';
    const resolvedStageId = safeStageId ?? fallbackSafe?.stageId;
    const remainingRevives = Math.max(0, MAX_REVIVES_PER_RUN - state.revivesUsedThisRun);

    set({
      reviveOffer: {
        reason,
        dropMeters: Math.max(0, Math.round(dropMeters * 10) / 10),
        safePos: resolvedPos,
        safeLabel: resolvedLabel,
        safeStageId: resolvedStageId,
        offeredAtMs: Date.now(),
        remainingRevives,
      },
    });
    return true;
  },

  dismissReviveOffer: () => {
    if (!get().reviveOffer) return;
    set({ reviveOffer: null });
  },

  grantReviveReward: () => {
    const state = get();
    if (state.revivesUsedThisRun >= MAX_REVIVES_PER_RUN) {
      set({ reviveOffer: null });
      return null;
    }
    const offer = state.reviveOffer;
    const fallbackSafe = state.lastSafePlatform;
    const gs = useGameStore.getState();
    const targetPos: [number, number, number] = offer
      ? [...offer.safePos]
      : fallbackSafe
        ? [...fallbackSafe.pos]
        : [...gs.activeCheckpointPos];
    const warp: PendingReviveWarp = {
      pos: targetPos,
      stageId: offer?.safeStageId ?? fallbackSafe?.stageId,
      label: offer?.safeLabel ?? fallbackSafe?.label ?? gs.activeCheckpointLabel,
      reason: offer?.reason ?? 'big_fall',
    };

    set({
      revivesUsedThisRun: state.revivesUsedThisRun + 1,
      usedReviveInRun: true,
      reviveOffer: null,
      pendingReviveWarp: warp,
      inSettlement: false,
    });

    for (const listener of reviveWarpListeners) {
      try {
        listener(warp);
      } catch {
        // Isolate subscriber errors
      }
    }
    return warp;
  },

  consumeReviveWarp: () => {
    const warp = get().pendingReviveWarp;
    if (!warp) return null;
    set({ pendingReviveWarp: null });
    return warp;
  },

  recordBandFailure: (altitude) => {
    const safeAlt = Math.max(0, Number.isFinite(altitude) ? altitude : 0);
    const state = get();
    const now = Date.now();
    const guideActive = state.sweetSpotGuideUntilMs > now;

    const withinBand =
      state.failBandAltitude !== null &&
      Math.abs(safeAlt - state.failBandAltitude) <= SWEET_SPOT_BAND_TOLERANCE_M;

    const nextCount = withinBand ? state.consecutiveFailsAtBand + 1 : 1;
    const nextBandAlt = withinBand && state.failBandAltitude !== null ? state.failBandAltitude : safeAlt;
    const dismissedThisBand =
      state.sweetSpotDismissedBand !== null &&
      Math.abs(nextBandAlt - state.sweetSpotDismissedBand) <= SWEET_SPOT_BAND_TOLERANCE_M;

    const shouldOffer =
      !guideActive && nextCount >= SWEET_SPOT_TRIGGER_FAILS && !dismissedThisBand;

    set({
      failBandAltitude: nextBandAlt,
      consecutiveFailsAtBand: nextCount,
      sweetSpotOfferVisible: shouldOffer || state.sweetSpotOfferVisible,
      sweetSpotDismissedBand: withinBand ? state.sweetSpotDismissedBand : null,
    });
    return shouldOffer;
  },

  clearBandFailuresIfClimbed: (currentAltitude) => {
    const state = get();
    if (state.failBandAltitude === null) return;
    if (currentAltitude >= state.failBandAltitude + SWEET_SPOT_BAND_TOLERANCE_M + 4) {
      set({
        failBandAltitude: null,
        consecutiveFailsAtBand: 0,
        sweetSpotOfferVisible: false,
        sweetSpotDismissedBand: null,
      });
    }
  },

  dismissSweetSpotOffer: () => {
    const state = get();
    set({
      sweetSpotOfferVisible: false,
      sweetSpotDismissedBand: state.failBandAltitude,
    });
  },

  activateSweetSpotGuide: (durationMs = SWEET_SPOT_DURATION_MS) => {
    const dur = Math.max(1000, Number.isFinite(durationMs) ? durationMs : SWEET_SPOT_DURATION_MS);
    set({
      sweetSpotGuideUntilMs: Date.now() + dur,
      sweetSpotOfferVisible: false,
      consecutiveFailsAtBand: 0,
      failBandAltitude: null,
      sweetSpotDismissedBand: null,
    });
  },

  setInSettlement: (inSettlement) => {
    if (get().inSettlement === inSettlement) return;
    set({ inSettlement });
  },

  openSettlementXpOffer: ({ runKey, source, altitude, baseXp }) => {
    const state = get();
    if (state.settlementXpOffer && state.settlementXpOffer.runKey === runKey) {
      if (!state.inSettlement) set({ inSettlement: true });
      return state.settlementXpOffer;
    }

    const earned =
      typeof baseXp === 'number' && Number.isFinite(baseXp) && baseXp > 0
        ? Math.round(baseXp)
        : computeRunBaseXp(source, altitude);
    const prevUnlockedSet = new Set(state.unlockedCapes);
    const nextXp = state.capeXp + earned;
    const nextUnlocked = computeUnlockedCapesForXp(nextXp);
    const newlyUnlockedCapes = nextUnlocked.filter((c) => !prevUnlockedSet.has(c));

    const offer: SettlementXpOffer = {
      runKey,
      source,
      altitude: Math.max(0, Math.round(altitude * 10) / 10),
      baseXp: earned,
      doubled: false,
      newlyUnlockedCapes,
    };

    set({
      capeXp: nextXp,
      unlockedCapes: nextUnlocked,
      inSettlement: true,
      settlementXpOffer: offer,
    });
    persistFromState(get());
    return offer;
  },

  claimSettlementDoubleXp: () => {
    const state = get();
    const offer = state.settlementXpOffer;
    if (!offer || offer.doubled) return null;

    const addedXp = offer.baseXp;
    const prevUnlockedSet = new Set(state.unlockedCapes);
    const nextXp = state.capeXp + addedXp;
    const nextUnlocked = computeUnlockedCapesForXp(nextXp);
    const newlyUnlocked = nextUnlocked.filter((c) => !prevUnlockedSet.has(c));
    const combinedNew = Array.from(new Set([...offer.newlyUnlockedCapes, ...newlyUnlocked]));

    set({
      capeXp: nextXp,
      unlockedCapes: nextUnlocked,
      settlementXpOffer: {
        ...offer,
        doubled: true,
        newlyUnlockedCapes: combinedNew,
      },
    });
    persistFromState(get());
    return { addedXp, newlyUnlockedCapes: newlyUnlocked };
  },

  closeSettlement: () => {
    set({
      inSettlement: false,
      settlementXpOffer: null,
    });
  },

  selectUnlockedCape: (color) => {
    const state = get();
    if (!state.unlockedCapes.includes(color)) return false;
    set({ selectedCapeColor: color });
    persistFromState(get());
    useGameStore.getState().setProfileCapeColor(color);
    return true;
  },

  recordCompletedRun: () => {
    const nextCount = get().completedRunsCount + 1;
    set({ completedRunsCount: nextCount });
    persistFromState(get());
    return nextCount;
  },

  markInterstitialShown: (atMs = Date.now()) => {
    const safeMs = Math.max(0, Math.floor(atMs));
    set({ lastInterstitialAtMs: safeMs });
    persistFromState(get());
  },

  resetRunAdState: () => {
    set({
      revivesUsedThisRun: 0,
      usedReviveInRun: false,
      reviveOffer: null,
      pendingReviveWarp: null,
      lastSafePlatform: null,
      failBandAltitude: null,
      consecutiveFailsAtBand: 0,
      sweetSpotOfferVisible: false,
      sweetSpotDismissedBand: null,
      inSettlement: false,
      settlementXpOffer: null,
    });
  },

  resetPersistedProgress: () => {
    const resetState: PersistedAdProgress = {
      capeXp: 0,
      unlockedCapes: [...DEFAULT_UNLOCKED_CAPES],
      selectedCapeColor: DEFAULT_UNLOCKED_CAPES[0] ?? '#d4a853',
      completedRunsCount: 0,
      lastInterstitialAtMs: 0,
    };
    savePersistedProgress(resetState);
    set({
      ...resetState,
      sweetSpotGuideUntilMs: 0,
    });
    get().resetRunAdState();
  },

  getLeaderboardReviveTag: () => {
    const revived = get().usedReviveInRun;
    return {
      revived,
      eligibleForCleanSpeedrun: !revived,
    };
  },
}));
