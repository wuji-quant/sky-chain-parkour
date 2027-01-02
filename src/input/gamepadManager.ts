import {
  setActiveInputDevice,
  setGamepadConnection,
  type GamepadGlyphStyle,
} from './inputState';

const LEFT_DEADZONE = 0.16;
const RIGHT_DEADZONE = 0.15;

export interface GamepadFrameState {
  connected: boolean;
  style: GamepadGlyphStyle;
  moveX: number; // -1..1 (right positive)
  moveZ: number; // -1..1 (forward positive)
  lookYawRate: number; // rad/s (positive = look left/CCW matching cameraYaw)
  lookPitchRate: number; // rad/s (positive = pitch down/up)
  jumpHeld: boolean;
  jumpJustPressed: boolean;
  resetJustPressed: boolean;
  r2ResetJustPressed: boolean;
  winchHeld: boolean;
  pauseJustPressed: boolean;
  helpJustPressed: boolean;
  switchLeadJustPressed: boolean;
  cameraPresetDelta: -1 | 0 | 1;
  anyActivity: boolean;
}

const _state: GamepadFrameState = {
  connected: false,
  style: 'xbox',
  moveX: 0,
  moveZ: 0,
  lookYawRate: 0,
  lookPitchRate: 0,
  jumpHeld: false,
  jumpJustPressed: false,
  resetJustPressed: false,
  r2ResetJustPressed: false,
  winchHeld: false,
  pauseJustPressed: false,
  helpJustPressed: false,
  switchLeadJustPressed: false,
  cameraPresetDelta: 0,
  anyActivity: false,
};

const _prevButtons = new Uint8Array(20);
let _apiBlocked = false;

function detectStyle(id: string): GamepadGlyphStyle {
  const low = id.toLowerCase();
  if (low.includes('dualsense') || low.includes('dualshock') || low.includes('sony') || low.includes('054c') || low.includes('wireless controller')) {
    return 'playstation';
  }
  if (low.includes('xbox') || low.includes('xinput') || low.includes('045e') || low.includes('microsoft')) {
    return 'xbox';
  }
  return 'generic';
}

function isBtnDown(pad: Gamepad, idx: number, threshold = 0.35): boolean {
  const b = pad.buttons[idx];
  if (!b) return false;
  return b.pressed || b.value >= threshold;
}

function applyRadialDeadzone(
  rawX: number,
  rawY: number,
  deadzone: number,
  curvePow = 1.0
): [number, number] {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= deadzone) return [0, 0];
  const clamped = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const curved = curvePow === 1.0 ? clamped : Math.pow(clamped, curvePow);
  const scale = curved / mag;
  return [rawX * scale, rawY * scale];
}

function resetFrameEdges(): void {
  _state.moveX = 0;
  _state.moveZ = 0;
  _state.lookYawRate = 0;
  _state.lookPitchRate = 0;
  _state.jumpHeld = false;
  _state.jumpJustPressed = false;
  _state.resetJustPressed = false;
  _state.r2ResetJustPressed = false;
  _state.winchHeld = false;
  _state.pauseJustPressed = false;
  _state.helpJustPressed = false;
  _state.switchLeadJustPressed = false;
  _state.cameraPresetDelta = 0;
  _state.anyActivity = false;
}

/**
 * Polls the first active standard/connected gamepad with zero heap allocations.
 * Safe in headless browsers and permission-restricted iframes.
 */
export function pollGamepad(sensitivity = 1.0): GamepadFrameState {
  resetFrameEdges();
  if (_apiBlocked || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return _state;
  }

  let pads: (Gamepad | null)[];
  try {
    pads = Array.from(navigator.getGamepads() ?? []);
  } catch {
    _apiBlocked = true;
    return _state;
  }

  let activePad: Gamepad | null = null;
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p && p.connected) {
      activePad = p;
      if (p.mapping === 'standard') break;
    }
  }

  if (!activePad) {
    if (_state.connected) {
      _state.connected = false;
      _prevButtons.fill(0);
      setGamepadConnection(false);
    }
    return _state;
  }

  const style = detectStyle(activePad.id || '');
  if (!_state.connected || _state.style !== style) {
    _state.connected = true;
    _state.style = style;
    setGamepadConnection(true, style, activePad.id || 'Gamepad');
  }

  // Left stick: movement (radial deadzone 0.16, smooth analog magnitude)
  const lx = activePad.axes[0] ?? 0;
  const ly = activePad.axes[1] ?? 0;
  let [mx, my] = applyRadialDeadzone(lx, ly, LEFT_DEADZONE, 1.0);
  // Up on stick is negative Y -> forward is positive Z
  let mz = -my;

  // D-Pad digital fallback when left stick is neutral
  if (mx === 0 && mz === 0) {
    const dUp = isBtnDown(activePad, 12) ? 1 : 0;
    const dDown = isBtnDown(activePad, 13) ? 1 : 0;
    const dLeft = isBtnDown(activePad, 14) ? 1 : 0;
    const dRight = isBtnDown(activePad, 15) ? 1 : 0;
    mx = dRight - dLeft;
    mz = dUp - dDown;
    const dLen = Math.hypot(mx, mz);
    if (dLen > 1) {
      mx /= dLen;
      mz /= dLen;
    }
  }

  _state.moveX = mx;
  _state.moveZ = mz;

  // Right stick: camera orbit yaw/pitch (precision response curve scaled by sensitivity)
  const rx = activePad.axes[2] ?? 0;
  const ry = activePad.axes[3] ?? 0;
  const [lookX, lookY] = applyRadialDeadzone(rx, ry, RIGHT_DEADZONE, 1.35);
  const yawSpeed = 2.65 * sensitivity;
  const pitchSpeed = 1.95 * sensitivity;
  _state.lookYawRate = -lookX * yawSpeed;
  _state.lookPitchRate = lookY * pitchSpeed;

  // Standard Gamepad button mapping (Xbox / PlayStation / Steam Input):
  // 0: A / Cross (Jump)
  // 1: B / Circle (Reset / Respawn)
  // 2: X / Square (Winch / Brace)
  // 3: Y / Triangle (Switch Lead)
  // 4: LB / L1 (Camera preset -)
  // 5: RB / R1 (Camera preset +)
  // 6: LT / L2 (Winch / Brace)
  // 7: RT / R2 (Quick Reset in AI Chase)
  // 8: Back / Share (Help)
  // 9: Start / Options (Pause)
  const btnA = isBtnDown(activePad, 0);
  const btnB = isBtnDown(activePad, 1);
  const btnX = isBtnDown(activePad, 2);
  const btnY = isBtnDown(activePad, 3);
  const btnLB = isBtnDown(activePad, 4);
  const btnRB = isBtnDown(activePad, 5);
  const btnLT = isBtnDown(activePad, 6, 0.3);
  const btnRT = isBtnDown(activePad, 7, 0.45);
  const btnBack = isBtnDown(activePad, 8);
  const btnStart = isBtnDown(activePad, 9);

  _state.jumpHeld = btnA;
  _state.jumpJustPressed = btnA && _prevButtons[0] === 0;
  _state.resetJustPressed = btnB && _prevButtons[1] === 0;
  _state.winchHeld = btnX || btnLT;
  _state.switchLeadJustPressed = btnY && _prevButtons[3] === 0;
  _state.r2ResetJustPressed = btnRT && _prevButtons[7] === 0;
  _state.helpJustPressed = btnBack && _prevButtons[8] === 0;
  _state.pauseJustPressed = btnStart && _prevButtons[9] === 0;

  const lbEdge = btnLB && _prevButtons[4] === 0;
  const rbEdge = btnRB && _prevButtons[5] === 0;
  _state.cameraPresetDelta = rbEdge ? 1 : lbEdge ? -1 : 0;

  _prevButtons[0] = btnA ? 1 : 0;
  _prevButtons[1] = btnB ? 1 : 0;
  _prevButtons[2] = btnX ? 1 : 0;
  _prevButtons[3] = btnY ? 1 : 0;
  _prevButtons[4] = btnLB ? 1 : 0;
  _prevButtons[5] = btnRB ? 1 : 0;
  _prevButtons[6] = btnLT ? 1 : 0;
  _prevButtons[7] = btnRT ? 1 : 0;
  _prevButtons[8] = btnBack ? 1 : 0;
  _prevButtons[9] = btnStart ? 1 : 0;

  const anyButton =
    btnA || btnB || btnX || btnY || btnLB || btnRB || btnLT || btnRT || btnBack || btnStart;
  const anyStick = Math.abs(mx) > 0.01 || Math.abs(mz) > 0.01 || Math.abs(lookX) > 0.01 || Math.abs(lookY) > 0.01;
  _state.anyActivity = anyButton || anyStick;

  if (_state.anyActivity) {
    setActiveInputDevice('gamepad');
  }

  return _state;
}

export function getGamepadState(): GamepadFrameState {
  return _state;
}

export function resetGamepadButtonEdges(): void {
  _state.jumpJustPressed = false;
  _state.resetJustPressed = false;
  _state.r2ResetJustPressed = false;
  _state.pauseJustPressed = false;
  _state.helpJustPressed = false;
  _state.switchLeadJustPressed = false;
  _state.cameraPresetDelta = 0;
}
