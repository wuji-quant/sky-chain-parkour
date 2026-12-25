import * as THREE from 'three';
import type { RapierRigidBody } from '@react-three/rapier';
import { create } from 'zustand';
import { AltitudeZone, getZoneForAltitude, PHYSICS } from '../physics/constants';
import { PlayerAnimState, PlayerId } from '../network/syncProtocol';

const BEST_ALTITUDE_KEY = 'skychain_best_altitude_v3';
const SENSITIVITY_KEY = 'skychain_mouse_sens_v2';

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
  grounded: boolean;
  slopeDeg: number;
  bracing: boolean;
  dangling: boolean;
  inUpdraft: boolean;
  inCrosswind: boolean;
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
    grounded: true,
    slopeDeg: 0,
    bracing: false,
    dangling: false,
    inUpdraft: false,
    inCrosswind: false,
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

/**
 * High-frequency mutable state updated inside R3F's 60Hz loop.
 * Supports 1-4 dynamic chained party members without React re-render overhead.
 */
export const runtimeRef = {
  tick: 0,
  partySize: 2,
  activeLeadIndex: 0,
  party: createInitialParty(),
  segments: createInitialSegments(),
  maxChainDistance: 1.65,
  maxChainTension: 0,
  anyDangling: false,
  anyLedgeHang: false,
  activeWinching: false,
  hoistingBy: null as PlayerId | null,
  focusAltitudeY: 0,
  dustQueue: [] as DustBurstEvent[],
  cameraYaw: 0,
  cameraPitch: 0.28,
  cameraDistance: 8.2,
  mouseSensitivity: typeof window !== 'undefined' ? loadNumber(SENSITIVITY_KEY, 1.0, 0.25, 2.5) : 1.0,
  movingPlatforms: new Map<string, MovingPlatformRuntime>(),
  updraftVolumes: new Map<string, UpdraftVolumeRuntime>(),
  crosswindVolumes: new Map<string, CrosswindVolumeRuntime>(),
  bouncePads: new Map<string, BouncePadRuntime>(),
  crumblePlatforms: new Map<string, CrumblePlatformRuntime>(),
  obstaclePosts: new Map<string, ObstaclePostRuntime>(),
};

export const INITIAL_SPAWN: [number, number, number] = [0, 1.85, 0.8];

export interface GameState {
  altitude: number;
  bestAltitude: number;
  zone: AltitudeZone;
  activeChunkIdx: number;
  partySize: number; // 1..4
  activeLeadIndex: number; // 0..partySize-1
  controlMode: 'ai' | 'local';
  casualCheckpoints: boolean;
  endlessMode: boolean;
  endlessChunksGenerated: number;
  activeCheckpointId: string;
  activeCheckpointLabel: string;
  activeCheckpointPos: [number, number, number];
  unlockedCheckpoints: string[];
  chainDistance: number;
  chainEffectiveLength: number;
  chainTension: number;
  anyDangling: boolean;
  anyLedgeHang: boolean;
  activeWinching: boolean;
  hoistingBy: PlayerId | null;
  summitReached: boolean;
  summitTimeSec: number | null;
  elapsedSec: number;
  muted: boolean;
  showHelp: boolean;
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

  updateTelemetry: (data: {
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
  addPartyMember: () => void;
  removePartyMember: () => void;
  setPartySize: (size: number) => void;
  cycleLeadMember: () => void;
  toggleControlMode: () => void;
  toggleCasualCheckpoints: () => void;
  toggleEndlessMode: () => void;
  activateCheckpoint: (id: string, pos: [number, number, number], label: string) => void;
  triggerReset: (hard?: boolean) => void;
  requestWarp: (pos: [number, number, number], label?: string, checkpointId?: string) => void;
  consumeWarp: () => void;
  markSummit: () => void;
  toggleMuted: () => void;
  toggleHelp: () => void;
  setPointerLocked: (locked: boolean) => void;
  setPauseMenuOpen: (open: boolean) => void;
  setMouseSensitivity: (sens: number) => void;
  setCameraDistance: (dist: number) => void;
  showToast: (msg: string) => void;
  clearToast: () => void;
}

export const useGameStore = create<GameState>((set, get) => ({
  altitude: 0,
  bestAltitude: typeof window !== 'undefined' ? loadNumber(BEST_ALTITUDE_KEY, 0, 0, 9999) : 0,
  zone: 'tundra',
  activeChunkIdx: 0,
  partySize: 2,
  activeLeadIndex: 0,
  controlMode: 'ai',
  casualCheckpoints: true,
  endlessMode: false,
  endlessChunksGenerated: 0,
  activeCheckpointId: 'start',
  activeCheckpointLabel: '云海苔原起点 (0m)',
  activeCheckpointPos: INITIAL_SPAWN,
  unlockedCheckpoints: ['start'],
  chainDistance: 1.65,
  chainEffectiveLength: PHYSICS.CHAIN_MAX_LENGTH,
  chainTension: 0,
  anyDangling: false,
  anyLedgeHang: false,
  activeWinching: false,
  hoistingBy: null,
  summitReached: false,
  summitTimeSec: null,
  elapsedSec: 0,
  muted: false,
  showHelp: false,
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

  updateTelemetry: ({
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
    let nextBest = prev.bestAltitude;
    if (clampedAlt > nextBest + 0.05) {
      nextBest = clampedAlt;
      saveNumber(BEST_ALTITUDE_KEY, nextBest);
    }
    const nextZone = getZoneForAltitude(clampedAlt);
    const nextChunk = Math.max(0, Math.floor(clampedAlt / PHYSICS.CHUNK_HEIGHT));

    // In Endless Mode, auto-expand procedural tower chunks well ahead of the player
    let nextEndlessChunks = prev.endlessChunksGenerated;
    if (prev.endlessMode && clampedAlt > PHYSICS.SUMMIT_ALTITUDE - 90) {
      const needed = Math.max(2, Math.ceil((clampedAlt - PHYSICS.SUMMIT_ALTITUDE + 160) / 52));
      if (needed > nextEndlessChunks) {
        nextEndlessChunks = needed;
      }
    }

    set({
      altitude: clampedAlt,
      bestAltitude: nextBest,
      zone: nextZone,
      activeChunkIdx: nextChunk,
      endlessChunksGenerated: nextEndlessChunks,
      chainDistance,
      chainEffectiveLength,
      chainTension,
      anyDangling,
      anyLedgeHang,
      activeWinching,
      hoistingBy,
      elapsedSec: prev.pauseMenuOpen ? prev.elapsedSec : prev.elapsedSec + dt,
    });
  },

  addPartyMember: () => {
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
    const next = !get().endlessMode;
    set((s) => ({
      endlessMode: next,
      endlessChunksGenerated: next ? Math.max(2, s.endlessChunksGenerated) : s.endlessChunksGenerated,
      toastMessage: next
        ? '无尽攀爬模式已开启：662m 神殿之上将持续生成无限高空关卡！'
        : '已切回 662m 主线挑战模式',
      toastNonce: s.toastNonce + 1,
    }));
  },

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
    const state = get();
    const shouldHardReset = hard || !state.casualCheckpoints;
    const destPos = shouldHardReset ? INITIAL_SPAWN : state.activeCheckpointPos;
    const destAlt = Math.max(0, destPos[1]);
    set((s) => ({
      resetNonce: s.resetNonce + 1,
      hardResetRequested: shouldHardReset,
      pauseMenuOpen: false,
      activeChunkIdx: Math.max(0, Math.floor(destAlt / PHYSICS.CHUNK_HEIGHT)),
      zone: getZoneForAltitude(destAlt),
      ...(shouldHardReset
        ? {
            activeCheckpointId: 'start',
            activeCheckpointLabel: '云海苔原起点 (0m)',
            activeCheckpointPos: INITIAL_SPAWN,
            summitReached: false,
            summitTimeSec: null,
            elapsedSec: 0,
          }
        : {}),
      toastMessage: shouldHardReset
        ? '已重置至 0m 起点浮岛'
        : `已复位至存档点 · ${state.activeCheckpointLabel}`,
      toastNonce: s.toastNonce + 1,
    }));
  },

  requestWarp: (pos, label, checkpointId) => {
    const destAlt = Math.max(0, pos[1]);
    const isSummitTarget = checkpointId === 'summit' || destAlt >= PHYSICS.SUMMIT_ALTITUDE - 5;
    set((s) => ({
      warpTarget: pos,
      pauseMenuOpen: false,
      activeChunkIdx: Math.max(0, Math.floor(destAlt / PHYSICS.CHUNK_HEIGHT)),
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
    const state = get();
    if (state.summitReached) return;
    set((s) => ({
      summitReached: true,
      summitTimeSec: s.elapsedSec,
      endlessChunksGenerated: Math.max(2, s.endlessChunksGenerated),
      toastMessage: '抵达 662m 苍穹金色神殿！可继续开启无尽攀爬模式！',
      toastNonce: s.toastNonce + 1,
    }));
  },

  toggleMuted: () => set((s) => ({ muted: !s.muted })),
  toggleHelp: () => set((s) => ({ showHelp: !s.showHelp })),

  setPointerLocked: (locked) =>
    set((s) => ({
      pointerLocked: locked,
      hasLockedOnce: s.hasLockedOnce || locked,
      pauseMenuOpen: locked ? false : s.hasLockedOnce ? true : s.pauseMenuOpen,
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
