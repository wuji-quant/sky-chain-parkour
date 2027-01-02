/**
 * Zero-GC mutable touch input state written by TouchControls.tsx and sampled at 60Hz
 * by PlayerController.tsx and FollowCamera.tsx.
 */
export interface TouchInputState {
  active: boolean;
  moveX: number; // -1..1 (right positive)
  moveZ: number; // -1..1 (forward positive)
  sprintLocked: boolean;
  jumpHeld: boolean;
  jumpJustPressed: boolean;
  winchHeld: boolean;
  cameraDeltaYaw: number;
  cameraDeltaPitch: number;
}

export const touchState: TouchInputState = {
  active: false,
  moveX: 0,
  moveZ: 0,
  sprintLocked: false,
  jumpHeld: false,
  jumpJustPressed: false,
  winchHeld: false,
  cameraDeltaYaw: 0,
  cameraDeltaPitch: 0,
};

export function resetTouchState(): void {
  touchState.active = false;
  touchState.moveX = 0;
  touchState.moveZ = 0;
  touchState.sprintLocked = false;
  touchState.jumpHeld = false;
  touchState.jumpJustPressed = false;
  touchState.winchHeld = false;
  touchState.cameraDeltaYaw = 0;
  touchState.cameraDeltaPitch = 0;
}

export function consumeTouchJumpEdge(): boolean {
  if (!touchState.jumpJustPressed) return false;
  touchState.jumpJustPressed = false;
  return true;
}

export function consumeTouchCameraDelta(out: { yaw: number; pitch: number }): void {
  out.yaw = touchState.cameraDeltaYaw;
  out.pitch = touchState.cameraDeltaPitch;
  touchState.cameraDeltaYaw = 0;
  touchState.cameraDeltaPitch = 0;
}

export function detectTouchCapable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
  } catch {
    // ignore matchMedia failures
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isMobileUa = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  if (isMobileUa && ((navigator.maxTouchPoints ?? 0) > 0 || 'ontouchstart' in window)) {
    return true;
  }
  return false;
}
