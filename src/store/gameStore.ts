import * as THREE from 'three';
import type { RapierRigidBody } from '@react-three/rapier';
import { create } from 'zustand';
import { AltitudeZone, getZoneForAltitude, PHYSICS } from '../physics/constants';
import type { AIDifficulty } from '../physics/chaserAI';
import {
  MAX_ROOM_PLAYERS,
  gameRunning,
  gameSeconds,
  getSession,
  networkTransport,
  onlineGame,
  sendAction,
  subscribeNetworkTelemetry,
  PlayerAnimState,
  PlayerId,
  RoomConnectionStatus,
  RoomNetworkState,
} from '../network/syncProtocol';

import { t } from '../i18n';

export type QualityPreset = 'battery' | 'smooth' | 'high' | 'ultra';
export type QualityTier = QualityPreset | 'low';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';
export type FpsCap = 30 | 60 | 120 | 0;
export type TouchControlsMode = 'auto' | 'on' | 'off';

export const QUALITY_PRESETS: readonly QualityPreset[] = ['battery', 'smooth', 'high', 'ultra'] as const;

export interface GraphicsPresetConfig {
  renderScale: number;
  shadowQuality: ShadowQuality;
  bloomEnabled: boolean;
  grassDensity: number;
  fpsCap: FpsCap;
}

export const QUALITY_PRESET_DEFAULTS: Record<QualityPreset, GraphicsPresetConfig> = {
  battery: {
    renderScale: 0.75,
    shadowQuality: 'off',
    bloomEnabled: false,
    grassDensity: 0.25,
    fpsCap: 60,
  },
  smooth: {
    renderScale: 0.9,
    shadowQuality: 'low',
    bloomEnabled: false,
    grassDensity: 0.5,
    fpsCap: 60,
  },
  high: {
    renderScale: 1.2,
    shadowQuality: 'medium',
    bloomEnabled: true,
    grassDensity: 0.85,
    fpsCap: 0,
  },
  ultra: {
    renderScale: 1.45,
    shadowQuality: 'high',
    bloomEnabled: true,
    grassDensity: 1.0,
    fpsCap: 0,
  },
};

export function normalizeQualityTier(tier: string | QualityTier | null | undefined): QualityPreset {
  if (tier === 'battery') return 'battery';
  if (tier === 'smooth' || tier === 'low') return 'smooth';
  if (tier === 'ultra') return 'ultra';
  if (tier === 'high') return 'high';
  return 'high';
}

export type ActiveGameMode = 'coop' | 'ai_chase' | 'online_chase';
export type AiChaseStatus = 'idle' | 'countdown' | 'running' | 'caught' | 'escaped';
export type ChaseLeadMeters = 20 | 30 | 40;

export interface AiChaseResult {
  outcome: 'caught' | 'escaped';
  survivalSec: number;
  peakAltitude: number;
  finalAltitude: number;
  difficulty: AIDifficulty;
  leadMeters: ChaseLeadMeters;
}

const BEST_ALTITUDE_KEY = 'skychain_best_altitude_v3';
const SENSITIVITY_KEY = 'skychain_mouse_sens_v2';
const QUALITY_KEY = 'skychain_quality_v7';
const LEGACY_QUALITY_KEY = 'skychain_quality_v6';
const RENDER_SCALE_KEY = 'skychain_render_scale_v1';
const SHADOW_QUALITY_KEY = 'skychain_shadow_quality_v1';
const BLOOM_ENABLED_KEY = 'skychain_bloom_enabled_v1';
const GRASS_DENSITY_KEY = 'skychain_grass_density_v1';
const FPS_CAP_KEY = 'skychain_fps_cap_v1';
const TOUCH_MODE_KEY = 'skychain_touch_mode_v1';
const BGM_VOLUME_KEY = 'skychain_bgm_vol';
const SFX_VOLUME_KEY = 'skychain_sfx_vol';

function loadNumber(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  } catch {
    return fallback;
  }
}

function saveNumber(key: string, val: number): void {
  try {
    window.localStorage.setItem(key, val.toFixed(2));
  } catch {
    // ignore storage errors
  }
}

function saveString(key: string, val: string): void {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // ignore storage errors
  }
}

function detectRecommendedQualityTier(): QualityPreset {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'high';
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  const coarsePointer = Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  const smallViewport = Math.min(window.screen?.width || 1920, window.screen?.height || 1080) <= 920;
  const isMobileLike = isMobileUa || (coarsePointer && smallViewport);

  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 8;
  const memGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;

  if (isMobileLike) {
    if (memGb <= 3 || cores <= 4) return 'battery';
    return 'smooth';
  }
  if (memGb <= 2 || cores <= 2) return 'smooth';
  return 'high';
}

function loadQualityTier(): QualityPreset {
  try {
    const raw = window.localStorage.getItem(QUALITY_KEY);
    if (raw === 'battery' || raw === 'smooth' || raw === 'high' || raw === 'ultra' || raw === 'low') {
      return normalizeQualityTier(raw);
    }
    const legacy = window.localStorage.getItem(LEGACY_QUALITY_KEY);
    if (legacy === 'low' || legacy === 'high' || legacy === 'ultra') {
      return normalizeQualityTier(legacy);
    }
  } catch {
    // ignore
  }
  return detectRecommendedQualityTier();
}

function saveQualityTier(tier: QualityPreset): void {
  saveString(QUALITY_KEY, tier);
}

function loadShadowQuality(fallback: ShadowQuality): ShadowQuality {
  try {
    const raw = window.localStorage.getItem(SHADOW_QUALITY_KEY);
    if (raw === 'off' || raw === 'low' || raw === 'medium' || raw === 'high') return raw;
  } catch {
    // ignore
  }
  return fallback;
}

function loadBool(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
  } catch {
    // ignore
  }
  return fallback;
}

function loadFpsCap(fallback: FpsCap): FpsCap {
  try {
    const raw = window.localStorage.getItem(FPS_CAP_KEY);
    if (raw !== null) {
      const n = Number.parseInt(raw, 10);
      if (n === 30 || n === 60 || n === 120 || n === 0) return n;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function loadTouchMode(): TouchControlsMode {
  try {
    const raw = window.localStorage.getItem(TOUCH_MODE_KEY);
    if (raw === 'auto' || raw === 'on' || raw === 'off') return raw;
  } catch {
    // ignore
  }
  return 'auto';
}

export interface MovingPlatformRuntime {
  id: string;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  delta: THREE.Vector3;
  halfSize: THREE.Vector3;
}

export interface UpdraftVolumeRuntime {
  id: string;
  center: THREE.Vector3;
  radius: number;
  baseY: number;
  height: number;
}

export interface CrosswindVolumeRuntime {
  id: string;
  center: THREE.Vector3;
  halfSize: THREE.Vector3;
  force: THREE.Vector3;
}

export interface BouncePadRuntime {
  id: string;
  center: THREE.Vector3;
  radius: number;
  power: number;
  lastBounceTime: number;
}

export interface CrumblePlatformRuntime {
  id: string;
  center: THREE.Vector3;
  halfSize: THREE.Vector3;
  state: 'solid' | 'shaking' | 'fallen';
  timer: number;
  requestedAt?: number;
}

export interface ObstaclePostRuntime {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface DustBurstEvent {
  x: number;
  y: number;
  z: number;
  intensity: number;
  isGrass: boolean;
}

export interface PartyMemberRuntime {
  id: number;
  body: RapierRigidBody | null;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  turnRate: number;
  horizAccel: number;
  grounded: boolean;
  slopeDeg: number;
  bracing: boolean;
  dangling: boolean;
  inUpdraft: boolean;
  inCrosswind: boolean;
  inSpeedGlide: boolean;
  ledgeState: 'none' | 'hang' | 'mantle';
  ledgeShimmyDir: number;
  mantleProgress: number;
  landImpactTimer: number;
  jumpLaunchTimer: number;
  anim: PlayerAnimState;
}

export interface ChainSegmentRuntime {
  fromId: number;
  toId: number;
  distance: number;
  effectiveLength: number;
  tension: number;
  winchingBy: number | null;
}

function createInitialParty(): PartyMemberRuntime[] {
  return Array.from({ length: PHYSICS.MAX_PARTY_SIZE }, (_, idx) => ({
    id: idx,
    body: null,
    pos: new THREE.Vector3((idx - 0.5) * 1.65, 1.85, 0.8),
    vel: new THREE.Vector3(),
    yaw: Math.PI,
    turnRate: 0,
    horizAccel: 0,
    grounded: true,
    slopeDeg: 0,
    bracing: false,
    dangling: false,
    inUpdraft: false,
    inCrosswind: false,
    inSpeedGlide: false,
    ledgeState: 'none',
    ledgeShimmyDir: 0,
    mantleProgress: 0,
    landImpactTimer: 0,
    jumpLaunchTimer: 0,
    anim: 'idle' as PlayerAnimState,
  }));
}

function createInitialSegments(): ChainSegmentRuntime[] {
  return Array.from({ length: PHYSICS.MAX_PARTY_SIZE - 1 }, (_, idx) => ({
    fromId: idx,
    toId: idx + 1,
    distance: 1.65,
    effectiveLength: PHYSICS.CHAIN_MAX_LENGTH,
    tension: 0,
    winchingBy: null,
  }));
}

const initialSession = onlineGame && getSession()?.phase !== 'lobby' ? getSession() : null;
const initialSize = initialSession?.members.length || 2;
const initialLead = initialSession?.slot ?? 0;
const initialBestAlt = typeof window !== 'undefined' ? loadNumber(BEST_ALTITUDE_KEY, 0, 0, 9999) : 0;
const initialQuality: QualityPreset = typeof window !== 'undefined' ? loadQualityTier() : 'high';
const initialPresetDefaults = QUALITY_PRESET_DEFAULTS[initialQuality];
const initialRenderScale =
  typeof window !== 'undefined'
    ? loadNumber(RENDER_SCALE_KEY, initialPresetDefaults.renderScale, 0.65, 1.5)
    : initialPresetDefaults.renderScale;
const initialShadowQuality: ShadowQuality =
  typeof window !== 'undefined'
    ? loadShadowQuality(initialPresetDefaults.shadowQuality)
    : initialPresetDefaults.shadowQuality;
const initialBloomEnabled =
  typeof window !== 'undefined'
    ? loadBool(BLOOM_ENABLED_KEY, initialPresetDefaults.bloomEnabled)
    : initialPresetDefaults.bloomEnabled;
const initialGrassDensity =
  typeof window !== 'undefined'
    ? loadNumber(GRASS_DENSITY_KEY, initialPresetDefaults.grassDensity, 0.25, 1.0)
    : initialPresetDefaults.grassDensity;
const initialFpsCap: FpsCap =
  typeof window !== 'undefined' ? loadFpsCap(initialPresetDefaults.fpsCap) : initialPresetDefaults.fpsCap;
const initialTouchMode: TouchControlsMode = typeof window !== 'undefined' ? loadTouchMode() : 'auto';
const initialBgmVolume = typeof window !== 'undefined' ? loadNumber(BGM_VOLUME_KEY, 0.65, 0, 1) : 0.65;
const initialSfxVolume = typeof window !== 'undefined' ? loadNumber(SFX_VOLUME_KEY, 0.85, 0, 1) : 0.85;

/**
 * High-frequency mutable runtime state updated inside R3F's 60Hz loop.
 * HUD & F3 Perf Monitor read directly from here via DOM refs -> ZERO per-frame React re-renders!
 */
export const runtimeRef = {
  tick: 0,
  partySize: initialSize,
  activeLeadIndex: initialLead,
  activeChunkIdx: 0,
  chainDisabled: initialSession?.mode === 'chase',
  remoteSlots: new Set<number>(),
  qualityTier: initialQuality as QualityPreset,
  graphics: {
    renderScale: initialRenderScale,
    shadowQuality: initialShadowQuality as ShadowQuality,
    bloomEnabled: initialBloomEnabled,
    grassDensity: initialGrassDensity,
    fpsCap: initialFpsCap as FpsCap,
  },
  profileCapeColor: null as string | null,
  profileAvatarId: null as string | null,
  party: createInitialParty(),
  segments: createInitialSegments(),
  altitude: 0,
  bestAltitude: initialBestAlt,
  elapsedSec: 0,
  chase: {
    active: initialSession?.mode === 'chase',
    isOnline: initialSession?.mode === 'chase',
    localRole: (initialSession?.mode === 'chase'
      ? initialSession.slot === (initialSession.runnerSlot ?? 0)
        ? 'runner'
        : 'chaser'
      : 'runner') as 'runner' | 'chaser',
    runnerAltitude: 0,
    chaserAltitude: 0,
    dist3D: 30,
    altDelta: 30,
    countdownSec: 0,
    remainingSec: 180,
    dangerRatio: 0,
    threatAngleRad: 0,
    threatVertical: 0,
    aiStageId: 'S01',
    aiPhase: 'run',
    aiPathHops: 0,
    aiJumps: 0,
    peakRunnerAltitude: 0,
  },
  maxChainDistance: 1.65,
  chainEffectiveLength: PHYSICS.CHAIN_MAX_LENGTH as number,
  maxChainTension: 0,
  anyDangling: false,
  anyLedgeHang: false,
  activeWinching: false,
  hoistingBy: null as PlayerId | null,
  chainResetNonce: 0,
  chainGraceUntilMs: 0,
  chainDebug: {
    embeddedNodesAfterSolve: 0,
    minClearance: 1.0,
    maxPathRatio: 1.0,
    snagEscapes: 0,
    graceActive: false,
  },
  focusAltitudeY: 0,
  dustQueue: [] as DustBurstEvent[],
  fovKick: 0,
  cameraYaw: 0,
  cameraPitch: 0.28,
  cameraDistance: 8.2,
  mouseSensitivity: typeof window !== 'undefined' ? loadNumber(SENSITIVITY_KEY, 1.0, 0.25, 2.5) : 1.0,
  perf: {
    fps: 60,
    frameMs: 16.6,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
  },
  network: {
    rttMs: null as number | null,
    lastRttMs: null as number | null,
    jitterMs: 0,
    region: 'cf' as 'cn' | 'cf',
  },
  movingPlatforms: new Map<string, MovingPlatformRuntime>(),
  updraftVolumes: new Map<string, UpdraftVolumeRuntime>(),
  crosswindVolumes: new Map<string, CrosswindVolumeRuntime>(),
  bouncePads: new Map<string, BouncePadRuntime>(),
  crumblePlatforms: new Map<string, CrumblePlatformRuntime>(),
  // Session clock in seconds. Kept outside chunk components to survive culling.
  crumbleStarts: new Map<string, number>(),
  obstaclePosts: new Map<string, ObstaclePostRuntime>(),
};

export const INITIAL_SPAWN: [number, number, number] = [0, 1.85, 0.8];

export interface GameState {
  // Discrete / low-frequency UI state (NEVER mutated at 60Hz!)
  gameMode: ActiveGameMode;
  aiChaseDifficulty: AIDifficulty;
  aiChaseLeadMeters: ChaseLeadMeters;
  aiChaseStatus: AiChaseStatus;
  aiChaseResult: AiChaseResult | null;
  aiChaseRestartNonce: number;
  zone: AltitudeZone;
  activeChunkIdx: number;
  partySize: number; // 1..4
  activeLeadIndex: number; // 0..partySize-1
  controlMode: 'ai' | 'local' | 'online';
  casualCheckpoints: boolean;
  endlessMode: boolean;
  endlessChunksGenerated: number;
  activeCheckpointId: string;
  activeCheckpointLabel: string;
  activeCheckpointPos: [number, number, number];
  unlockedCheckpoints: string[];
  anyDangling: boolean;
  anyLedgeHang: boolean;
  activeWinching: boolean;
  hoistingBy: PlayerId | null;
  summitReached: boolean;
  summitTimeSec: number | null;
  muted: boolean;
  bgmVolume: number;
  sfxVolume: number;
  showHelp: boolean;
  showPerfOverlay: boolean;
  qualityTier: QualityTier;
  renderScale: number;
  shadowQuality: ShadowQuality;
  bloomEnabled: boolean;
  grassDensity: number;
  fpsCap: FpsCap;
  touchControlsMode: TouchControlsMode;
  profileCapeColor: string | null;
  profileAvatarId: string | null;
  onboardingReplayNonce: number;
  hintRevealNonce: number;
  shadersWarmed: boolean;
  pointerLocked: boolean;
  pauseMenuOpen: boolean;
  hasLockedOnce: boolean;
  mouseSensitivity: number;
  cameraDistance: number;
  toastMessage: string | null;
  toastNonce: number;
  resetNonce: number;
  hardResetRequested: boolean;
  warpTarget: [number, number, number] | null;

  // Online WebSocket Room state (?room=<id>)
  roomId: string | null;
  roomStatus: RoomConnectionStatus;
  roomMode: 'offline' | 'host' | 'client';
  roomLocalSlot: PlayerId;
  roomHostSlot: PlayerId;
  roomOnlineSlots: PlayerId[];
  roomOnlineCount: number;
  roomMaxPlayers: number;
  roomFallbackReason: string | null;

  syncDiscreteTelemetry: (data: {
    altitude: number;
    chainDistance: number;
    chainEffectiveLength: number;
    chainTension: number;
    anyDangling: boolean;
    anyLedgeHang: boolean;
    activeWinching: boolean;
    hoistingBy: PlayerId | null;
    dt: number;
  }) => void;
  syncRoomNetworkState: (room: RoomNetworkState) => void;
  configureAiChase: (leadMeters: ChaseLeadMeters, difficulty: AIDifficulty) => void;
  setAiChaseStatus: (status: AiChaseStatus) => void;
  finishAiChase: (outcome: 'caught' | 'escaped') => void;
  restartAiChase: () => void;
  addPartyMember: () => void;
  removePartyMember: () => void;
  setPartySize: (size: number) => void;
  cycleLeadMember: () => void;
  toggleControlMode: () => void;
  toggleCasualCheckpoints: () => void;
  toggleEndlessMode: () => void;
  setQualityTier: (tier: QualityTier) => void;
  setRenderScale: (scale: number) => void;
  setShadowQuality: (shadowQuality: ShadowQuality) => void;
  setBloomEnabled: (enabled: boolean) => void;
  setGrassDensity: (density: number) => void;
  setFpsCap: (cap: FpsCap) => void;
  setTouchControlsMode: (mode: TouchControlsMode) => void;
  setProfileCapeColor: (color: string | null) => void;
  setProfileAvatarId: (avatarId: string | null) => void;
  setProfileAppearance: (capeColor: string | null, avatarId?: string | null) => void;
  replayOnboarding: () => void;
  revealControlHints: () => void;
  togglePerfOverlay: () => void;
  markShadersWarmed: () => void;
  activateCheckpoint: (id: string, pos: [number, number, number], label: string) => void;
  triggerReset: (hard?: boolean) => void;
  requestWarp: (pos: [number, number, number], label?: string, checkpointId?: string) => void;
  consumeWarp: () => void;
  markSummit: () => void;
  toggleMuted: () => void;
  setBgmVolume: (vol: number) => void;
  setSfxVolume: (vol: number) => void;
  toggleHelp: () => void;
  setPointerLocked: (locked: boolean) => void;
  setPauseMenuOpen: (open: boolean) => void;
  setMouseSensitivity: (sens: number) => void;
  setCameraDistance: (dist: number) => void;
  showToast: (msg: string) => void;
  clearToast: () => void;
}

let lastBestSavedAt = 0;
let resetRequestedAt = -Infinity;

export const useGameStore = create<GameState>((set, get) => ({
  gameMode: initialSession?.mode === 'chase' ? 'online_chase' : 'coop',
  aiChaseDifficulty: 'pressure',
  aiChaseLeadMeters: 30,
  aiChaseStatus: 'idle',
  aiChaseResult: null,
  aiChaseRestartNonce: 0,
  zone: 'tundra',
  activeChunkIdx: 0,
  partySize: initialSize,
  activeLeadIndex: initialLead,
  controlMode: initialSession ? 'online' : 'ai',
  casualCheckpoints: initialSession?.casual ?? true,
  endlessMode: false,
  endlessChunksGenerated: 0,
  activeCheckpointId: 'start',
  activeCheckpointLabel: '云海苔原起点 (0m)',
  activeCheckpointPos: INITIAL_SPAWN,
  unlockedCheckpoints: ['start'],
  anyDangling: false,
  anyLedgeHang: false,
  activeWinching: false,
  hoistingBy: null,
  summitReached: false,
  summitTimeSec: null,
  muted: false,
  bgmVolume: initialBgmVolume,
  sfxVolume: initialSfxVolume,
  showHelp: false,
  showPerfOverlay: false,
  qualityTier: initialQuality,
  renderScale: initialRenderScale,
  shadowQuality: initialShadowQuality,
  bloomEnabled: initialBloomEnabled,
  grassDensity: initialGrassDensity,
  fpsCap: initialFpsCap,
  touchControlsMode: initialTouchMode,
  profileCapeColor: null,
  profileAvatarId: null,
  onboardingReplayNonce: 0,
  hintRevealNonce: 0,
  shadersWarmed: false,
  pointerLocked: false,
  pauseMenuOpen: false,
  hasLockedOnce: false,
  mouseSensitivity: runtimeRef.mouseSensitivity,
  cameraDistance: runtimeRef.cameraDistance,
  toastMessage: null,
  toastNonce: 0,
  resetNonce: 0,
  hardResetRequested: false,
  warpTarget: null,

  roomId: networkTransport.getRoomState().roomId,
  roomStatus: networkTransport.getRoomState().status,
  roomMode: networkTransport.getRoomState().mode,
  roomLocalSlot: networkTransport.getRoomState().localSlot,
  roomHostSlot: networkTransport.getRoomState().hostSlot,
  roomOnlineSlots: networkTransport.getRoomState().onlineSlots,
  roomOnlineCount: networkTransport.getRoomState().onlineCount,
  roomMaxPlayers: MAX_ROOM_PLAYERS,
  roomFallbackReason: networkTransport.getRoomState().fallbackReason,

  syncRoomNetworkState: (room) => {
    const prev = get();
    // A dropped socket keeps its place in the chain until the room resumes or ends.
    const session = onlineGame ? getSession() : null;
    const nextPartySize = session?.members.length || prev.partySize;
    const nextLead = session?.slot ?? prev.activeLeadIndex;
    const isOnlineChase = session?.mode === 'chase';
    runtimeRef.partySize = nextPartySize;
    runtimeRef.activeLeadIndex = nextLead;
    runtimeRef.chainDisabled = isOnlineChase || (!session && prev.gameMode === 'ai_chase');
    if (isOnlineChase && session) {
      runtimeRef.chase.active = true;
      runtimeRef.chase.isOnline = true;
      runtimeRef.chase.localRole = session.slot === (session.runnerSlot ?? 0) ? 'runner' : 'chaser';
    } else if (session) {
      runtimeRef.chase.active = false;
      runtimeRef.chase.isOnline = false;
    }
    runtimeRef.remoteSlots.clear();
    if (onlineGame) {
      for (let slot = 0; slot < nextPartySize; slot++) {
        if (slot !== nextLead) runtimeRef.remoteSlots.add(slot);
      }
    }

    set({
      gameMode: isOnlineChase ? 'online_chase' : session ? 'coop' : prev.gameMode,
      roomId: room.roomId,
      roomStatus: room.status,
      roomMode: room.mode,
      roomLocalSlot: room.localSlot,
      roomHostSlot: room.hostSlot,
      roomOnlineSlots: room.onlineSlots,
      roomOnlineCount: room.onlineCount,
      roomMaxPlayers: room.maxPlayers,
      roomFallbackReason: room.fallbackReason,
      partySize: nextPartySize,
      activeLeadIndex: nextLead,
      controlMode: session ? 'online' : prev.controlMode,
      casualCheckpoints: session?.casual ?? prev.casualCheckpoints,
    });
  },

  configureAiChase: (leadMeters, difficulty) => {
    runtimeRef.partySize = 2;
    runtimeRef.activeLeadIndex = 0;
    runtimeRef.chainDisabled = true;
    runtimeRef.elapsedSec = 0;
    runtimeRef.chase.active = true;
    runtimeRef.chase.isOnline = false;
    runtimeRef.chase.localRole = 'runner';
    runtimeRef.chase.countdownSec = 3.0;
    runtimeRef.chase.dangerRatio = 0;
    runtimeRef.chase.peakRunnerAltitude = leadMeters;
    set((s) => ({
      gameMode: 'ai_chase',
      partySize: 2,
      activeLeadIndex: 0,
      controlMode: 'ai',
      endlessMode: false,
      aiChaseLeadMeters: leadMeters,
      aiChaseDifficulty: difficulty,
      aiChaseStatus: 'countdown',
      aiChaseResult: null,
      aiChaseRestartNonce: s.aiChaseRestartNonce + 1,
      pauseMenuOpen: false,
      summitReached: false,
      summitTimeSec: null,
    }));
  },

  setAiChaseStatus: (status) => {
    if (get().aiChaseStatus === status) return;
    set({ aiChaseStatus: status });
  },

  finishAiChase: (outcome) => {
    const s = get();
    if (s.aiChaseStatus === 'caught' || s.aiChaseStatus === 'escaped') return;
    if (document.pointerLockElement) document.exitPointerLock();
    const finalAlt = Math.max(0, runtimeRef.chase.runnerAltitude);
    const peakAlt = Math.max(finalAlt, runtimeRef.chase.peakRunnerAltitude);
    set({
      aiChaseStatus: outcome,
      aiChaseResult: {
        outcome,
        survivalSec: runtimeRef.elapsedSec,
        peakAltitude: peakAlt,
        finalAltitude: finalAlt,
        difficulty: s.aiChaseDifficulty,
        leadMeters: s.aiChaseLeadMeters,
      },
      pauseMenuOpen: false,
    });
  },

  restartAiChase: () => {
    const s = get();
    runtimeRef.elapsedSec = 0;
    runtimeRef.chainDisabled = true;
    runtimeRef.chase.active = true;
    runtimeRef.chase.isOnline = false;
    runtimeRef.chase.localRole = 'runner';
    runtimeRef.chase.countdownSec = 3.0;
    runtimeRef.chase.dangerRatio = 0;
    runtimeRef.chase.peakRunnerAltitude = s.aiChaseLeadMeters;
    set((prev) => ({
      aiChaseStatus: 'countdown',
      aiChaseResult: null,
      aiChaseRestartNonce: prev.aiChaseRestartNonce + 1,
      pauseMenuOpen: false,
      summitReached: false,
      summitTimeSec: null,
      toastMessage: '追逐重新开始！3 秒后出发！',
      toastNonce: prev.toastNonce + 1,
    }));
  },

  syncDiscreteTelemetry: ({
    altitude,
    chainDistance,
    chainEffectiveLength,
    chainTension,
    anyDangling,
    anyLedgeHang,
    activeWinching,
    hoistingBy,
    dt,
  }) => {
    const prev = get();
    const clampedAlt = Math.max(0, altitude);
    runtimeRef.altitude = clampedAlt;
    runtimeRef.maxChainDistance = chainDistance;
    runtimeRef.chainEffectiveLength = chainEffectiveLength;
    runtimeRef.maxChainTension = chainTension;

    if (onlineGame) {
      runtimeRef.elapsedSec = gameSeconds();
    } else if (!prev.pauseMenuOpen) {
      runtimeRef.elapsedSec += dt;
    }

    if (clampedAlt > runtimeRef.bestAltitude + 0.05) {
      runtimeRef.bestAltitude = clampedAlt;
      const now = performance.now();
      if (now - lastBestSavedAt > 1200) {
        lastBestSavedAt = now;
        saveNumber(BEST_ALTITUDE_KEY, clampedAlt);
      }
    }

    const nextZone = getZoneForAltitude(clampedAlt);
    const nextChunk = Math.max(0, Math.floor(clampedAlt / PHYSICS.CHUNK_HEIGHT));
    runtimeRef.activeChunkIdx = nextChunk;

    let nextEndlessChunks = prev.endlessChunksGenerated;
    if (prev.endlessMode && clampedAlt > PHYSICS.SUMMIT_ALTITUDE - 90) {
      const needed = Math.max(2, Math.ceil((clampedAlt - PHYSICS.SUMMIT_ALTITUDE + 160) / 52));
      if (needed > nextEndlessChunks) {
        nextEndlessChunks = needed;
      }
    }

    // ONLY trigger Zustand set() when a discrete UI state actually changed -> ZERO React re-renders during steady play!
    if (
      nextZone !== prev.zone ||
      nextChunk !== prev.activeChunkIdx ||
      nextEndlessChunks !== prev.endlessChunksGenerated ||
      anyDangling !== prev.anyDangling ||
      anyLedgeHang !== prev.anyLedgeHang ||
      activeWinching !== prev.activeWinching ||
      hoistingBy !== prev.hoistingBy
    ) {
      set({
        zone: nextZone,
        activeChunkIdx: nextChunk,
        endlessChunksGenerated: nextEndlessChunks,
        anyDangling,
        anyLedgeHang,
        activeWinching,
        hoistingBy,
      });
    }
  },

  addPartyMember: () => {
    if (onlineGame) return;
    const s = get();
    if (s.partySize >= PHYSICS.MAX_PARTY_SIZE) {
      s.showToast(`队伍已达上限 (${PHYSICS.MAX_PARTY_SIZE} 人串链)`);
      return;
    }
    const next = s.partySize + 1;
    runtimeRef.partySize = next;
    set((prev) => ({
      partySize: next,
      toastMessage: `已增加队友：当前 ${next} 人串链爬升`,
      toastNonce: prev.toastNonce + 1,
    }));
  },

  removePartyMember: () => {
    if (onlineGame) return;
    const s = get();
    if (s.partySize <= 1) {
      s.showToast('当前已为 1 人独行模式');
      return;
    }
    const next = s.partySize - 1;
    const nextLead = Math.min(s.activeLeadIndex, next - 1);
    runtimeRef.partySize = next;
    runtimeRef.activeLeadIndex = nextLead;
    set((prev) => ({
      partySize: next,
      activeLeadIndex: nextLead,
      toastMessage: next === 1 ? '已切换为 1 人独行模式（无锁链）' : `已减少队尾成员：当前 ${next} 人串链`,
      toastNonce: prev.toastNonce + 1,
    }));
  },

  setPartySize: (size) => {
    if (onlineGame) return;
    const clamped = Math.min(PHYSICS.MAX_PARTY_SIZE, Math.max(1, Math.round(size)));
    const s = get();
    const nextLead = Math.min(s.activeLeadIndex, clamped - 1);
    runtimeRef.partySize = clamped;
    runtimeRef.activeLeadIndex = nextLead;
    set((prev) => ({
      partySize: clamped,
      activeLeadIndex: nextLead,
      toastMessage: `当前队伍人数：${clamped} 人`,
      toastNonce: prev.toastNonce + 1,
    }));
  },

  cycleLeadMember: () => {
    const s = get();
    if (onlineGame) {
      s.showToast(`联机房间模式下主控固定为你的槽位 #${s.roomLocalSlot + 1}`);
      return;
    }
    if (s.partySize <= 1) return;
    const nextLead = (s.activeLeadIndex + 1) % s.partySize;
    runtimeRef.activeLeadIndex = nextLead;
    set((prev) => ({
      activeLeadIndex: nextLead,
      toastMessage: `已切换主控角色：#${nextLead + 1} 号旅人`,
      toastNonce: prev.toastNonce + 1,
    }));
  },

  toggleControlMode: () => {
    const s = get();
    if (onlineGame) {
      s.showToast(`当前为在线多人房间 ${s.roomId}（${s.roomOnlineCount}/${s.roomMaxPlayers} 人在线）`);
      return;
    }
    if (s.partySize < 2) {
      s.showToast('请先点击 [+ 队友] 增加至 2 人以上再切换双人同键盘');
      return;
    }
    const next = s.controlMode === 'ai' ? 'local' : 'ai';
    set((prev) => ({
      controlMode: next,
      toastMessage:
        next === 'local'
          ? '本地双控：WASD 控 #1，方向键 + Enter 控 #2（其余 AI 跟随）'
          : 'AI 协同模式：其余队员由智能队列 AI 接管（按 Q 切换主控）',
      toastNonce: prev.toastNonce + 1,
    }));
  },

  toggleCasualCheckpoints: () => {
    if (onlineGame) return;
    const next = !get().casualCheckpoints;
    set((s) => ({
      casualCheckpoints: next,
      toastMessage: next
        ? '休闲存档点：已开启（按 R 回到最近存档点）'
        : '硬核模式：已关闭存档点（按 R 回到 0m 起点）',
      toastNonce: s.toastNonce + 1,
    }));
  },

  toggleEndlessMode: () => {
    if (onlineGame) return;
    const next = !get().endlessMode;
    set((s) => ({
      endlessMode: next,
      endlessChunksGenerated: next ? Math.max(2, s.endlessChunksGenerated) : s.endlessChunksGenerated,
      toastMessage: next
        ? `无尽攀爬模式已开启：${PHYSICS.SUMMIT_ALTITUDE}m 神殿之上将持续生成无限高空关卡！`
        : `已切回 ${PHYSICS.SUMMIT_ALTITUDE}m 主线挑战模式`,
      toastNonce: s.toastNonce + 1,
    }));
  },

  setQualityTier: (tier) => {
    const normalized = normalizeQualityTier(tier);
    const preset = QUALITY_PRESET_DEFAULTS[normalized];
    runtimeRef.qualityTier = normalized;
    runtimeRef.graphics.renderScale = preset.renderScale;
    runtimeRef.graphics.shadowQuality = preset.shadowQuality;
    runtimeRef.graphics.bloomEnabled = preset.bloomEnabled;
    runtimeRef.graphics.grassDensity = preset.grassDensity;
    runtimeRef.graphics.fpsCap = preset.fpsCap;

    saveQualityTier(normalized);
    saveNumber(RENDER_SCALE_KEY, preset.renderScale);
    saveString(SHADOW_QUALITY_KEY, preset.shadowQuality);
    saveString(BLOOM_ENABLED_KEY, String(preset.bloomEnabled));
    saveNumber(GRASS_DENSITY_KEY, preset.grassDensity);
    saveString(FPS_CAP_KEY, String(preset.fpsCap));

    const labelKey =
      normalized === 'battery'
        ? 'settings.tierBattery'
        : normalized === 'smooth'
          ? 'settings.tierSmooth'
          : normalized === 'ultra'
            ? 'settings.tierUltra'
            : 'settings.tierHigh';
    set((s) => ({
      qualityTier: normalized,
      renderScale: preset.renderScale,
      shadowQuality: preset.shadowQuality,
      bloomEnabled: preset.bloomEnabled,
      grassDensity: preset.grassDensity,
      fpsCap: preset.fpsCap,
      toastMessage: `${t('settings.graphicsPreset')}: ${t(labelKey)}`,
      toastNonce: s.toastNonce + 1,
    }));
  },

  setRenderScale: (scale) => {
    const clamped = Math.min(1.5, Math.max(0.65, Number.isFinite(scale) ? Number(scale.toFixed(2)) : 1.0));
    runtimeRef.graphics.renderScale = clamped;
    saveNumber(RENDER_SCALE_KEY, clamped);
    set({ renderScale: clamped });
  },

  setShadowQuality: (shadowQuality) => {
    runtimeRef.graphics.shadowQuality = shadowQuality;
    saveString(SHADOW_QUALITY_KEY, shadowQuality);
    set({ shadowQuality });
  },

  setBloomEnabled: (enabled) => {
    runtimeRef.graphics.bloomEnabled = enabled;
    saveString(BLOOM_ENABLED_KEY, String(enabled));
    set({ bloomEnabled: enabled });
  },

  setGrassDensity: (density) => {
    const clamped = Math.min(1.0, Math.max(0.25, Number.isFinite(density) ? Number(density.toFixed(2)) : 0.85));
    runtimeRef.graphics.grassDensity = clamped;
    saveNumber(GRASS_DENSITY_KEY, clamped);
    set({ grassDensity: clamped });
  },

  setFpsCap: (cap) => {
    const valid: FpsCap = cap === 30 || cap === 60 || cap === 120 || cap === 0 ? cap : 0;
    runtimeRef.graphics.fpsCap = valid;
    saveString(FPS_CAP_KEY, String(valid));
    set({ fpsCap: valid });
  },

  setTouchControlsMode: (mode) => {
    saveString(TOUCH_MODE_KEY, mode);
    set({ touchControlsMode: mode });
  },

  setProfileCapeColor: (color) => {
    runtimeRef.profileCapeColor = color;
    set({ profileCapeColor: color });
  },

  setProfileAvatarId: (avatarId) => {
    runtimeRef.profileAvatarId = avatarId;
    set({ profileAvatarId: avatarId });
  },

  setProfileAppearance: (capeColor, avatarId) => {
    runtimeRef.profileCapeColor = capeColor;
    if (avatarId !== undefined) {
      runtimeRef.profileAvatarId = avatarId;
    }
    set((s) => ({
      profileCapeColor: capeColor,
      profileAvatarId: avatarId !== undefined ? avatarId : s.profileAvatarId,
    }));
  },

  replayOnboarding: () =>
    set((s) => ({
      onboardingReplayNonce: s.onboardingReplayNonce + 1,
      showHelp: false,
      pauseMenuOpen: false,
    })),

  revealControlHints: () => set((s) => ({ hintRevealNonce: s.hintRevealNonce + 1 })),

  togglePerfOverlay: () => set((s) => ({ showPerfOverlay: !s.showPerfOverlay })),

  markShadersWarmed: () => set({ shadersWarmed: true }),

  activateCheckpoint: (id, pos, label) => {
    const state = get();
    const alreadyActive = state.activeCheckpointId === id;
    const unlocked = state.unlockedCheckpoints.includes(id)
      ? state.unlockedCheckpoints
      : [...state.unlockedCheckpoints, id];
    if (alreadyActive && unlocked === state.unlockedCheckpoints) return;

    set((s) => ({
      activeCheckpointId: id,
      activeCheckpointLabel: label,
      activeCheckpointPos: pos,
      unlockedCheckpoints: unlocked,
      toastMessage: `存档点已点亮 · ${label}`,
      toastNonce: s.toastNonce + 1,
    }));
  },

  triggerReset: (hard = false) => {
    if (onlineGame) {
      // Manual restarts require a team vote. The hub handles falls automatically.
      const now = performance.now();
      if (gameRunning() && now - resetRequestedAt >= 1500) {
        resetRequestedAt = now;
        sendAction({ type: 'reset' });
      }
      return;
    }
    const state = get();
    // AI chase only respawns the runner. Restart is an explicit result-screen action.
    const runnerReset = state.gameMode === 'ai_chase';
    if (runnerReset && (state.aiChaseStatus === 'caught' || state.aiChaseStatus === 'escaped')) return;
    const shouldHardReset = !runnerReset && (hard || !state.casualCheckpoints);
    const destPos = shouldHardReset ? INITIAL_SPAWN : state.activeCheckpointPos;
    const destAlt = Math.max(0, destPos[1]);
    const destChunk = Math.max(0, Math.floor(destAlt / PHYSICS.CHUNK_HEIGHT));
    runtimeRef.activeChunkIdx = destChunk;
    if (shouldHardReset) {
      runtimeRef.elapsedSec = 0;
    }
    set((s) => ({
      resetNonce: s.resetNonce + 1,
      hardResetRequested: shouldHardReset,
      pauseMenuOpen: false,
      activeChunkIdx: destChunk,
      zone: getZoneForAltitude(destAlt),
      ...(shouldHardReset
        ? {
            activeCheckpointId: 'start',
            activeCheckpointLabel: '云海苔原起点 (0m)',
            activeCheckpointPos: INITIAL_SPAWN,
            summitReached: false,
            summitTimeSec: null,
          }
        : {}),
      toastMessage: shouldHardReset
        ? '已重置至 0m 起点浮岛'
        : `已复位至存档点 · ${state.activeCheckpointLabel}`,
      toastNonce: s.toastNonce + 1,
    }));
  },

  requestWarp: (pos, label, checkpointId) => {
    if (onlineGame) return;
    const destAlt = Math.max(0, pos[1]);
    const destChunk = Math.max(0, Math.floor(destAlt / PHYSICS.CHUNK_HEIGHT));
    runtimeRef.activeChunkIdx = destChunk;
    const isSummitTarget = checkpointId === 'summit' || destAlt >= PHYSICS.SUMMIT_ALTITUDE - 5;
    set((s) => ({
      warpTarget: pos,
      pauseMenuOpen: false,
      activeChunkIdx: destChunk,
      zone: getZoneForAltitude(destAlt),
      summitReached: isSummitTarget ? s.summitReached : false,
      ...(checkpointId && label
        ? {
            activeCheckpointId: checkpointId,
            activeCheckpointLabel: label,
            activeCheckpointPos: pos,
          }
        : {}),
      toastMessage: label ? `已传送至 ${label}` : s.toastMessage,
      toastNonce: label ? s.toastNonce + 1 : s.toastNonce,
    }));
  },

  consumeWarp: () => set({ warpTarget: null }),

  markSummit: () => {
    if (onlineGame) return;
    const state = get();
    if (state.summitReached) return;
    set((s) => ({
      summitReached: true,
      summitTimeSec: runtimeRef.elapsedSec,
      endlessChunksGenerated: Math.max(2, s.endlessChunksGenerated),
      toastMessage: `抵达 ${PHYSICS.SUMMIT_ALTITUDE}m 苍穹金色神殿！可继续开启无尽攀爬模式！`,
      toastNonce: s.toastNonce + 1,
    }));
  },

  toggleMuted: () => set((s) => ({ muted: !s.muted })),
  setBgmVolume: (vol) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(vol) ? vol : 0.65));
    saveNumber(BGM_VOLUME_KEY, clamped);
    set({ bgmVolume: clamped });
  },
  setSfxVolume: (vol) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(vol) ? vol : 0.85));
    saveNumber(SFX_VOLUME_KEY, clamped);
    set({ sfxVolume: clamped });
  },
  toggleHelp: () => set((s) => ({ showHelp: !s.showHelp })),

  setPointerLocked: (locked) =>
    set((s) => ({
      pointerLocked: locked,
      hasLockedOnce: s.hasLockedOnce || locked,
      pauseMenuOpen: locked || (onlineGame && !gameRunning()) ? false : s.hasLockedOnce ? true : s.pauseMenuOpen,
    })),

  setPauseMenuOpen: (open) => set({ pauseMenuOpen: open }),

  setMouseSensitivity: (sens) => {
    const clamped = Math.min(2.5, Math.max(0.25, sens));
    runtimeRef.mouseSensitivity = clamped;
    saveNumber(SENSITIVITY_KEY, clamped);
    set({ mouseSensitivity: clamped });
  },

  setCameraDistance: (dist) => {
    const clamped = Math.min(14.5, Math.max(4.5, dist));
    runtimeRef.cameraDistance = clamped;
    set({ cameraDistance: clamped });
  },

  showToast: (msg) => set((s) => ({ toastMessage: msg, toastNonce: s.toastNonce + 1 })),
  clearToast: () => set({ toastMessage: null }),
}));

// The lobby may load this module before React mounts the game canvas. Update
// the roster here so the very first physics frame already owns the right slot.
networkTransport.subscribeRoomState((room) => {
  const session = getSession();
  if (session && session.phase !== 'lobby') useGameStore.getState().syncRoomNetworkState(room);
});

// Zero-React-re-render telemetry feed into runtimeRef.network for HUD RTT badge & smoothing/chain damper
subscribeNetworkTelemetry((telemetry) => {
  runtimeRef.network.rttMs = telemetry.rttMs;
  runtimeRef.network.lastRttMs = telemetry.lastRttMs;
  runtimeRef.network.jitterMs = telemetry.jitterMs;
  runtimeRef.network.region = telemetry.region;
});

// The physics pools keep references to each member's vectors across rounds.
export function clearPartyForMenu() {
  for (const initial of createInitialParty()) {
    const m = runtimeRef.party[initial.id];
    const {pos,vel,...fields}=initial;
    m.pos.copy(pos);
    m.vel.copy(vel);
    Object.assign(m,fields);
  }
  runtimeRef.segments = createInitialSegments();
  runtimeRef.anyDangling = runtimeRef.anyLedgeHang = runtimeRef.activeWinching = false;
  runtimeRef.maxChainDistance = runtimeRef.maxChainTension = 0;
  runtimeRef.chainEffectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
  runtimeRef.hoistingBy = null;
  runtimeRef.chainResetNonce += 1;
  runtimeRef.chainGraceUntilMs = 0;
  runtimeRef.chainDebug.embeddedNodesAfterSolve = 0;
  runtimeRef.chainDebug.minClearance = 1.0;
  runtimeRef.chainDebug.maxPathRatio = 1.0;
  runtimeRef.chainDebug.snagEscapes = 0;
  runtimeRef.chainDebug.graceActive = false;
  runtimeRef.chainDisabled = false;
  runtimeRef.chase.active = false;
  runtimeRef.chase.isOnline = false;
  runtimeRef.chase.countdownSec = 0;
  runtimeRef.chase.dangerRatio = 0;
  runtimeRef.chase.dist3D = 30;
  runtimeRef.chase.altDelta = 0;
  runtimeRef.dustQueue.length=0;
  runtimeRef.fovKick=0;
  resetRequestedAt = -Infinity;
}
