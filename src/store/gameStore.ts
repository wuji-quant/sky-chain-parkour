import * as THREE from 'three';
import type { RapierRigidBody } from '@react-three/rapier';
import { create } from 'zustand';
import { AltitudeZone, getZoneForAltitude } from '../physics/constants';
import { PlayerAnimState, PlayerId } from '../network/syncProtocol';

const BEST_ALTITUDE_KEY = 'skychain_best_altitude_v2';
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

/**
 * High-frequency mutable state updated inside R3F's 60Hz loop.
 * Never triggers React DOM re-renders directly.
 */
export const runtimeRef = {
  tick: 0,
  bodyA: null as RapierRigidBody | null,
  bodyB: null as RapierRigidBody | null,
  posA: new THREE.Vector3(-0.95, 1.85, 0),
  posB: new THREE.Vector3(0.95, 1.85, 0),
  velA: new THREE.Vector3(),
  velB: new THREE.Vector3(),
  yawA: Math.PI,
  yawB: Math.PI,
  groundedA: true,
  groundedB: true,
  animA: 'idle' as PlayerAnimState,
  animB: 'idle' as PlayerAnimState,
  inUpdraftA: false,
  inUpdraftB: false,
  inCrosswindA: false,
  inCrosswindB: false,
  danglingA: false,
  danglingB: false,
  chainDistance: 1.9,
  chainTension: 0,
  hoistingBy: null as PlayerId | null,
  cameraYaw: 0,
  cameraPitch: 0.28,
  cameraDistance: 8.0,
  mouseSensitivity: typeof window !== 'undefined' ? loadNumber(SENSITIVITY_KEY, 1.0, 0.25, 2.5) : 1.0,
  movingPlatforms: new Map<string, MovingPlatformRuntime>(),
  updraftVolumes: new Map<string, UpdraftVolumeRuntime>(),
  crosswindVolumes: new Map<string, CrosswindVolumeRuntime>(),
  bouncePads: new Map<string, BouncePadRuntime>(),
  crumblePlatforms: new Map<string, CrumblePlatformRuntime>(),
  obstaclePosts: new Map<string, ObstaclePostRuntime>(),
};

export interface GameState {
  altitude: number;
  altitudeA: number;
  altitudeB: number;
  bestAltitude: number;
  zone: AltitudeZone;
  controlMode: 'ai' | 'local';
  casualCheckpoints: boolean;
  activeCheckpointId: string;
  activeCheckpointLabel: string;
  activeCheckpointPos: [number, number, number];
  unlockedCheckpoints: string[];
  chainDistance: number;
  chainTension: number;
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
    altitudeA: number;
    altitudeB: number;
    chainDistance: number;
    chainTension: number;
    hoistingBy: PlayerId | null;
    dt: number;
  }) => void;
  toggleControlMode: () => void;
  toggleCasualCheckpoints: () => void;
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

export const INITIAL_SPAWN: [number, number, number] = [0, 1.85, 0.8];

export const useGameStore = create<GameState>((set, get) => ({
  altitude: 0,
  altitudeA: 0,
  altitudeB: 0,
  bestAltitude: typeof window !== 'undefined' ? loadNumber(BEST_ALTITUDE_KEY, 0, 0, 999) : 0,
  zone: 'forest',
  controlMode: 'ai',
  casualCheckpoints: true,
  activeCheckpointId: 'start',
  activeCheckpointLabel: '起始草坪浮岛 (0m)',
  activeCheckpointPos: INITIAL_SPAWN,
  unlockedCheckpoints: ['start'],
  chainDistance: 1.9,
  chainTension: 0,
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

  updateTelemetry: ({ altitudeA, altitudeB, chainDistance, chainTension, hoistingBy, dt }) => {
    const prev = get();
    const clampedA = Math.max(0, altitudeA);
    const clampedB = Math.max(0, altitudeB);
    const currentAlt = Math.max(clampedA, clampedB);
    let nextBest = prev.bestAltitude;
    if (currentAlt > nextBest + 0.05) {
      nextBest = currentAlt;
      saveNumber(BEST_ALTITUDE_KEY, nextBest);
    }
    const nextZone = getZoneForAltitude(currentAlt);
    set({
      altitude: currentAlt,
      altitudeA: clampedA,
      altitudeB: clampedB,
      bestAltitude: nextBest,
      zone: nextZone,
      chainDistance,
      chainTension,
      hoistingBy,
      elapsedSec: prev.summitReached || prev.pauseMenuOpen ? prev.elapsedSec : prev.elapsedSec + dt,
    });
  },

  toggleControlMode: () => {
    const next = get().controlMode === 'ai' ? 'local' : 'ai';
    set((s) => ({
      controlMode: next,
      toastMessage:
        next === 'local'
          ? '双人同键盘模式：方向键 + Enter/右Shift 控制角色 B'
          : 'AI 队友模式：角色 B 智能跟随、避障并协助起跳',
      toastNonce: s.toastNonce + 1,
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
    set((s) => ({
      resetNonce: s.resetNonce + 1,
      hardResetRequested: shouldHardReset,
      pauseMenuOpen: false,
      ...(shouldHardReset
        ? {
            activeCheckpointId: 'start',
            activeCheckpointLabel: '起始草坪浮岛 (0m)',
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
    const isSummitTarget = checkpointId === 'summit' || pos[1] >= 195;
    set((s) => ({
      warpTarget: pos,
      pauseMenuOpen: false,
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
      toastMessage: '抵达金色云巅神庙 (205m)！恭喜双人登顶！',
      toastNonce: s.toastNonce + 1,
    }));
  },

  toggleMuted: () => set((s) => ({ muted: !s.muted })),
  toggleHelp: () => set((s) => ({ showHelp: !s.showHelp })),

  setPointerLocked: (locked) =>
    set((s) => ({
      pointerLocked: locked,
      hasLockedOnce: s.hasLockedOnce || locked,
      // Auto-open minimal pause/settings menu when user presses ESC to leave Pointer Lock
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
