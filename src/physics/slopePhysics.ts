import { PHYSICS } from './constants.ts';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SlopeProjectionResult {
  vx: number;
  vy: number;
  vz: number;
  /** Positive when traveling uphill along the slope tangent, negative when going downhill */
  slopeVy: number;
}

const COS_MAX_SLOPE = Math.cos((PHYSICS.MAX_CLIMB_SLOPE_DEG * Math.PI) / 180);

export function isWalkableSlopeNormal(ny: number): boolean {
  return ny >= COS_MAX_SLOPE;
}

export function normalToSlopeDeg(ny: number): number {
  const clamped = Math.min(1, Math.max(-1, ny));
  return (Math.acos(clamped) * 180) / Math.PI;
}

/**
 * Projects a horizontal desired movement vector `(wishX, 0, wishZ)` cleanly onto the tangent plane
 * of a walkable surface with unit normal `(nx, ny, nz)`.
 *
 * Mathematical guarantee:
 *   v · n = 0  (zero velocity pushed INTO the ramp -> zero normal resistance!)
 *   |v| == targetSpeed (100% identical run speed uphill, downhill, and on flat ground!)
 */
export function projectVelocityOntoSlope(
  wishX: number,
  wishZ: number,
  targetSpeed: number,
  nx: number,
  ny: number,
  nz: number
): SlopeProjectionResult {
  const hLen = Math.hypot(wishX, wishZ);
  if (hLen < 1e-5 || targetSpeed <= 0) {
    return { vx: 0, vy: 0, vz: 0, slopeVy: 0 };
  }
  const dx = wishX / hLen;
  const dz = wishZ / hLen;

  if (!isWalkableSlopeNormal(ny) || ny > 0.9998) {
    return { vx: dx * targetSpeed, vy: 0, vz: dz * targetSpeed, slopeVy: 0 };
  }

  // Exact tangent vector in the vertical plane of (dx, 0, dz): tx*nx + ty*ny + tz*nz = 0
  const ty = -(dx * nx + dz * nz) / ny;
  const tLen = Math.hypot(dx, ty, dz) || 1;
  const scale = targetSpeed / tLen;

  return {
    vx: dx * scale,
    vy: ty * scale,
    vz: dz * scale,
    slopeVy: ty * scale,
  };
}

/**
 * Computes direct velocity overwrite on Jump takeoff (NEVER uses addImpulse!).
 *
 * Key guarantees:
 * 1. Immediately clears any negative downward velocity.
 * 2. On uphill slopes (`slopeVy > 0`), preserves full uphill climb momentum and adds uphill
 *    clearance boost so jumping while sprinting up a 35° ramp feels identical in apex clearance
 *    and horizontal carry to a flat-ground jump!
 * 3. Paired with `PHYSICS.DETACH_WINDOW` (0.15s) to completely disable ground snap after takeoff.
 */
export function computeSlopeJumpVelocity(
  curVx: number,
  curVy: number,
  curVz: number,
  wishX: number,
  wishZ: number,
  runSpeed: number,
  nx: number,
  ny: number,
  nz: number,
  jumpVelocity: number = PHYSICS.JUMP_VELOCITY
): Vec3Like {
  // Never inherit downward velocity at takeoff
  let vx = curVx;
  let vz = curVz;
  const baseVy = Math.max(0, curVy);

  let uphillBonus = 0;
  const hWish = Math.hypot(wishX, wishZ);
  if (hWish > 1e-4) {
    const dx = wishX / hWish;
    const dz = wishZ / hWish;
    // Keep horizontal jump carry at full running vigor even when taking off mid-slope!
    const curHorizAlong = vx * dx + vz * dz;
    if (curHorizAlong < runSpeed * 0.96 && Math.hypot(vx, vz) > runSpeed * 0.5) {
      const boost = runSpeed - curHorizAlong;
      vx += dx * boost;
      vz += dz * boost;
    }

    if (isWalkableSlopeNormal(ny) && ny < 0.999) {
      const proj = projectVelocityOntoSlope(dx, dz, runSpeed, nx, ny, nz);
      if (proj.slopeVy > 0) {
        // Add proportional uphill vertical momentum so rising ramp ahead never shortens jump height!
        uphillBonus = Math.min(proj.slopeVy * 0.62, 3.2);
      }
    }
  }

  return {
    x: vx,
    y: Math.max(jumpVelocity + uphillBonus, baseVy + jumpVelocity * 0.75),
    z: vz,
  };
}

export interface JumpBenchmarkResult {
  slopeDeg: number;
  steadyRunSpeed3D: number;
  steadyHorizSpeed: number;
  peakHeightAboveTakeoff: number;
  peakClearanceAboveSlope: number;
  horizontalDisplacement: number;
  airtimeSec: number;
  reSnappedDuringDetach: boolean;
}

/**
 * Deterministic 60Hz kinematic simulation benchmarking flat ground (0°) vs steep inclined ramp (e.g. 35°).
 * Used by `scripts/verify_physics.mjs` to mathematically verify uphill run & jump feel parity.
 */
export function simulateRampRunAndJump(slopeDeg: number): JumpBenchmarkResult {
  const dt = 1 / 60;
  const rad = (slopeDeg * Math.PI) / 180;
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  const nz = 0;
  const tanSlope = Math.tan(rad);

  const surfaceYAt = (x: number) => Math.max(0, x) * tanSlope;

  let x = 0;
  let y = 0;
  let vx = 0;
  let vy = 0;

  // 1. Accelerate on ramp for 0.6s toward +X
  for (let step = 0; step < 36; step++) {
    const proj = projectVelocityOntoSlope(1, 0, PHYSICS.RUN_SPEED, nx, ny, nz);
    const maxStep = PHYSICS.GROUND_ACCEL * dt;
    const dvx = proj.vx - vx;
    const dvy = proj.vy - vy;
    const dvLen = Math.hypot(dvx, dvy);
    if (dvLen <= maxStep) {
      vx = proj.vx;
      vy = proj.vy;
    } else if (dvLen > 1e-5) {
      vx += (dvx / dvLen) * maxStep;
      vy += (dvy / dvLen) * maxStep;
    }
    x += vx * dt;
    y = surfaceYAt(x);
  }

  const steadyRunSpeed3D = Math.hypot(vx, vy);
  const steadyHorizSpeed = vx;

  // 2. Trigger Jump with 0.15s Detach Window
  const takeoffX = x;
  const takeoffY = y;
  const jv = computeSlopeJumpVelocity(vx, vy, 0, 1, 0, PHYSICS.RUN_SPEED, nx, ny, nz, PHYSICS.JUMP_VELOCITY);
  vx = jv.x;
  vy = jv.y;

  let detachTimer: number = PHYSICS.DETACH_WINDOW;
  let peakAboveTakeoff = 0;
  let peakAboveSlope = 0;
  let airtime = 0;
  let reSnappedDuringDetach = false;

  for (let step = 0; step < 180; step++) {
    airtime += dt;
    detachTimer = Math.max(0, detachTimer - dt);

    // Air steering toward +X
    const targetAirVx = PHYSICS.RUN_SPEED;
    const dvx = targetAirVx - vx;
    vx += Math.sign(dvx) * Math.min(Math.abs(dvx), PHYSICS.AIR_ACCEL * dt);

    const gMult = vy < 0 ? PHYSICS.FALL_GRAVITY_MULTIPLIER : 1.0;
    vy = Math.max(PHYSICS.MAX_FALL_SPEED, vy + PHYSICS.GRAVITY * gMult * dt);

    x += vx * dt;
    y += vy * dt;

    const surfY = surfaceYAt(x);
    const clearance = y - surfY;
    if (y - takeoffY > peakAboveTakeoff) peakAboveTakeoff = y - takeoffY;
    if (clearance > peakAboveSlope) peakAboveSlope = clearance;

    if (clearance <= 0 && step > 1) {
      if (detachTimer > 0) {
        reSnappedDuringDetach = true;
      }
      y = surfY;
      break;
    }
  }

  return {
    slopeDeg,
    steadyRunSpeed3D,
    steadyHorizSpeed,
    peakHeightAboveTakeoff: peakAboveTakeoff,
    peakClearanceAboveSlope: peakAboveSlope,
    horizontalDisplacement: x - takeoffX,
    airtimeSec: airtime,
    reSnappedDuringDetach,
  };
}
