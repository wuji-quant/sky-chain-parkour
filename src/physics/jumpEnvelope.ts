import { PHYSICS } from './constants.ts';
export function computeAirGravityMultiplier(vy: number, holdingJump: boolean): number {
  if (holdingJump && Math.abs(vy) < PHYSICS.APEX_VY_THRESHOLD) {
    return PHYSICS.APEX_GRAVITY_MULTIPLIER;
  }
  return vy < 0 ? PHYSICS.FALL_GRAVITY_MULTIPLIER : 1.0;
}

export function computeBallisticReachAtDy(
  targetDy: number,
  jumpVelocity: number = PHYSICS.JUMP_VELOCITY,
  runSpeed: number = PHYSICS.RUN_SPEED,
  holdingJump = false,
): { reachable: boolean; peakY: number; maxHorizDist: number; airtimeSec: number } {
  const dt = PHYSICS.DT;
  let y = 0;
  let vy = jumpVelocity;
  let x = 0;
  let peakY = 0;
  let lastValidX = 0;
  let lastValidT = 0;
  let crossedTarget = targetDy <= 0;

  for (let step = 1; step <= 240; step++) {
    vy = stepVertical(vy, holdingJump);
    y += vy * dt;
    x += runSpeed * dt;
    if (y > peakY) peakY = y;

    if (y >= targetDy) {
      crossedTarget = true;
      lastValidX = x;
      lastValidT = step * dt;
    } else if (vy < 0 && crossedTarget) {
      break;
    }
  }

  return {
    reachable: crossedTarget && peakY >= targetDy + 0.12,
    peakY,
    maxHorizDist: lastValidX,
    airtimeSec: lastValidT,
  };
}
const P = PHYSICS;
const cutFactor = P.JUMP_CUT_MULTIPLIER ** (1 / P.CUT_TICKS);
export function stepVertical(vy: number, held: boolean, cutting = false) {
  if (cutting && vy > 0) vy *= cutFactor;
  return Math.max(P.MAX_FALL_SPEED, vy + P.GRAVITY * computeAirGravityMultiplier(vy, held) * P.DT);
}

export function groundBrakeFactor(speed: number, braced = false) {
  if (speed <= 0) return 0;
  const decel = braced ? P.BRACED_GROUND_DECEL : P.GROUND_DECEL;
  return Math.max(0, 1 - (decel * P.DT) / speed);
}

export function steerAir(
  v: { x: number; y: number; z: number },
  dx: number,
  dz: number,
  speed: number,
  launch: boolean,
  glide = false,
) {
  const input = dx * dx + dz * dz > 1e-4 && speed > 0.01;
  if (!input && launch) return;
  const h = Math.hypot(v.x, v.z);
  const carving = input && h > 0.25 && v.x * dx + v.z * dz < 0.82 * h;
  const target = input ? Math.max(speed, Math.min(h, P.RUN_SPEED * (glide ? 2.35 : 1.62))) : 0;
  const rate = input ? (carving ? P.AIR_TURN_ACCEL : P.AIR_ACCEL) : P.AIR_DECEL;
  const step = rate * P.DT * (Math.abs(v.y) < P.APEX_VY_THRESHOLD ? 1.18 : 1);
  const x = dx * target - v.x,
    z = dz * target - v.z;
  const k = Math.min(1, step / Math.max(1e-9, Math.hypot(x, z)));
  v.x += k * x;
  v.z += k * z;
}

export const RHYTHM = { quick: [0.55, 0.68], flow: [0.68, 0.78], technical: [0.78, 0.85] } as const;
export const TAKEOFF_MARGIN = 0.36;
export interface FlightInput {
  launchVy?: number;
  driveTicks?: number;
  releaseTick?: number;
  aimDeg?: number;
  glide?: boolean;
}
/** Local +X points toward the target. The signed angle gives incoming momentum.
 * Time ends on the first descending physics tick crossing the destination plane.
 * A released movement key brakes independently of the jump key. */
export function simulateJumpArc(
  takeoffSpeed: number,
  turnAngleDeg: number,
  deltaY: number,
  opts: FlightInput = {},
) {
  const angle = (turnAngleDeg * Math.PI) / 180,
    aim = ((opts.aimDeg ?? 0) * Math.PI) / 180;
  const dx = Math.cos(aim),
    dz = Math.sin(aim);
  const v = {
    x: takeoffSpeed * Math.cos(angle),
    z: takeoffSpeed * Math.sin(angle),
    y: opts.launchVy ?? P.JUMP_VELOCITY,
  };
  let x = 0,
    y = 0,
    z = 0,
    apexY = 0;
  const samples = [{ x, y, z, t: 0, vy: v.y }];
  const release = opts.releaseTick ?? Infinity;
  for (let i = 0; i < 240; i++) {
    const drive = i < (opts.driveTicks ?? Infinity);
    steerAir(v, drive ? dx : 0, drive ? dz : 0, P.RUN_SPEED, i === 0, opts.glide);
    v.y = stepVertical(v.y, i < release, i >= release && i < release + P.CUT_TICKS);
    x += v.x * P.DT;
    y += v.y * P.DT;
    z += v.z * P.DT;
    apexY = Math.max(apexY, y);
    samples.push({ x, y, z, t: (i + 1) * P.DT, vy: v.y });
    if (v.y <= 0 && y <= deltaY) break;
  }
  const reachable = apexY >= deltaY && y <= deltaY;
  const safeEdgeGap = reachable ? Math.max(0, x - TAKEOFF_MARGIN - P.PLAYER_RADIUS) : 0;
  return { finalSpeed: v.x, reachable, samples, apexY, airTime: (samples.length - 1) * P.DT, x, z, safeEdgeGap };
}
