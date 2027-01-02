import { useSyncExternalStore } from 'react';
import { detectTouchCapable } from './touchState';

export type InputDeviceType = 'kbm' | 'gamepad' | 'touch';
export type GamepadGlyphStyle = 'xbox' | 'playstation' | 'generic';

export interface InputDeviceSnapshot {
  activeDevice: InputDeviceType;
  gamepadConnected: boolean;
  gamepadStyle: GamepadGlyphStyle;
  gamepadName: string;
}

export const CAMERA_DISTANCE_PRESETS = [
  { key: 'close', distance: 5.6 },
  { key: 'standard', distance: 8.2 },
  { key: 'wide', distance: 11.8 },
] as const;

let snapshot: InputDeviceSnapshot = {
  activeDevice: detectTouchCapable() ? 'touch' : 'kbm',
  gamepadConnected: false,
  gamepadStyle: 'xbox',
  gamepadName: '',
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const fn of listeners) fn();
}

export function getInputDeviceSnapshot(): InputDeviceSnapshot {
  return snapshot;
}

export function subscribeInputDevice(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function setActiveInputDevice(device: InputDeviceType): void {
  if (snapshot.activeDevice === device) return;
  snapshot = { ...snapshot, activeDevice: device };
  emit();
}

export function setGamepadConnection(
  connected: boolean,
  style: GamepadGlyphStyle = snapshot.gamepadStyle,
  name = ''
): void {
  if (
    snapshot.gamepadConnected === connected &&
    snapshot.gamepadStyle === style &&
    snapshot.gamepadName === name
  ) {
    return;
  }
  snapshot = {
    ...snapshot,
    gamepadConnected: connected,
    gamepadStyle: style,
    gamepadName: name,
  };
  emit();
}

export function useActiveInputDevice(): InputDeviceSnapshot {
  return useSyncExternalStore(subscribeInputDevice, getInputDeviceSnapshot, getInputDeviceSnapshot);
}

/**
 * Picks the next camera distance preset index based on current distance and direction (-1 / +1).
 */
export function getNextCameraPreset(currentDistance: number, dir: -1 | 1): (typeof CAMERA_DISTANCE_PRESETS)[number] {
  let closestIdx = 1;
  let bestDelta = Infinity;
  for (let i = 0; i < CAMERA_DISTANCE_PRESETS.length; i++) {
    const delta = Math.abs(CAMERA_DISTANCE_PRESETS[i].distance - currentDistance);
    if (delta < bestDelta) {
      bestDelta = delta;
      closestIdx = i;
    }
  }
  const nextIdx = (closestIdx + dir + CAMERA_DISTANCE_PRESETS.length) % CAMERA_DISTANCE_PRESETS.length;
  return CAMERA_DISTANCE_PRESETS[nextIdx];
}
