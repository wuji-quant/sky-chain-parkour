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
 * Computes effective vertical gravity multiplier with crisp apex hang control and punchy fall descent.
 */
export function computeAirGravityMultiplier(vy: number, holdingJump: boolean): number {
  if (holdingJump && Math.abs(vy) < PHYSICS.APEX_VY_THRESHOLD) {
    return PHYSICS.APEX_GRAVITY_MULTIPLIER;
  }
  return vy < 0 ? PHYSICS.FALL_GRAVITY_MULTIPLIER : 1.0;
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
 * Guarantees zero-speed-loss continuous bunny-hop:
 * - Always clears downward velocity residue (`baseVy = Math.max(0, curVy)`).
 * - Preserves 97%–100% of run-speed horizontal momentum along wish direction on buffered takeoffs,
 *   preventing any landing-frame friction hesitation or momentum drop!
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
  let vx = curVx;
  let vz = curVz;
  // Strictly discard any residual downward landing speed so consecutive hops never get shorter!
  const baseVy = Math.max(0, curVy);

  let uphillBonus = 0;
  const hWish = Math.hypot(wishX, wishZ);
  if (hWish > 1e-4) {
    const dx = wishX / hWish;
    const dz = wishZ / hWish;
    const curSpd = Math.hypot(vx, vz);
    const curHorizAlong = vx * dx + vz * dz;
    const minHopSpeed = runSpeed * PHYSICS.BUNNY_HOP_MIN_PRESERVE;

    if (curSpd >= runSpeed * 0.35) {
      // Preserve full bunny-hop momentum & cleanly align takeoff toward wish direction (capped at 1.03x runSpeed)
      const preservedSpeed = Math.min(runSpeed * 1.03, Math.max(curSpd, minHopSpeed));
      if (curHorizAlong < preservedSpeed) {
        vx = dx * preservedSpeed;
        vz = dz * preservedSpeed;
      }
    } else if (curHorizAlong < runSpeed * 0.55) {
      // Standing-start jump with direction held gets crisp immediate launch responsiveness
      vx += dx * (runSpeed * 0.45);
      vz += dz * (runSpeed * 0.45);
    }

    if (isWalkableSlopeNormal(ny) && ny < 0.999) {
      const proj = projectVelocityOntoSlope(dx, dz, runSpeed, nx, ny, nz);
      if (proj.slopeVy > 0) {
        uphillBonus = Math.min(proj.slopeVy * 0.62, 3.3);
      }
    }
  }

  return {
    x: vx,
    y: Math.max(jumpVelocity + uphillBonus, baseVy + jumpVelocity * 0.75),
    z: vz,
  };
}

export interface BunnyHopChainResult {
  hops: number;
  minMomentumRetention: number;
  minPeakHeight: number;
  maxPeakHeight: number;
  peakHeightDelta: number;
  totalHorizDistance: number;
}

/**
 * Deterministic 60Hz multi-hop bunny-hop simulation verifying ZERO speed drop and ZERO height degradation
 * when Jump Buffer fires immediately on touchdown (even after a brief landing impact frame!).
 */
export function simulateBunnyHopChain(hops = 5): BunnyHopChainResult {
  const dt = 1 / 60;
  let vx: number = PHYSICS.RUN_SPEED;
  let vy = 0;
  let x = 0;
  let y = 0;

  let minRetention = Infinity;
  let minPeak = Infinity;
  let maxPeak = -Infinity;

  for (let h = 0; h < hops; h++) {
    // Simulate minor contact-resolve velocity jitter right before buffered takeoff (worst case: -12% landing scrub + negative vy)
    if (h > 0) {
      vx *= 0.88;
      vy = -8.5;
    }
    // Buffered jump executes BEFORE ground friction!
    const jv = computeSlopeJumpVelocity(vx, vy, 0, 1, 0, PHYSICS.RUN_SPEED, 0, 1, 0, PHYSICS.JUMP_VELOCITY);
    vx = jv.x;
    vy = jv.y;
    minRetention = Math.min(minRetention, vx / PHYSICS.RUN_SPEED);

    let peak = 0;
    for (let step = 0; step < 180; step++) {
      const dvx = PHYSICS.RUN_SPEED - vx;
      vx += Math.sign(dvx) * Math.min(Math.abs(dvx), PHYSICS.AIR_ACCEL * dt);
      const gMult = computeAirGravityMultiplier(vy, false);
      vy = Math.max(PHYSICS.MAX_FALL_SPEED, vy + PHYSICS.GRAVITY * gMult * dt);
      x += vx * dt;
      y += vy * dt;
      if (y > peak) peak = y;
      if (y <= 0 && step > 1) {
        y = 0;
        break;
      }
    }
    minPeak = Math.min(minPeak, peak);
    maxPeak = Math.max(maxPeak, peak);
  }

  return {
    hops,
    minMomentumRetention: minRetention,
    minPeakHeight: minPeak,
    maxPeakHeight: maxPeak,
    peakHeightDelta: maxPeak - minPeak,
    totalHorizDistance: x,
  };
}

export interface AirTurnBenchmarkResult {
  turnAngleDeg: number;
  lateralDisplacement: number;
  finalAlignedSpeed: number;
  airtimeSec: number;
}

/**
 * Deterministic 60Hz pure single-jump mid-air steering benchmark:
 * Launches straight along +Z (`vz = -RUN_SPEED`), then immediately steers at `turnAngleDeg`
 * (e.g. 90° sharp lateral carve or 135° air whip) using our upgraded single-jump `AIR_ACCEL`
 * and `AIR_TURN_ACCEL` (ZERO double jump!).
 */
export function simulateSingleJumpAirTurn(turnAngleDeg = 90): AirTurnBenchmarkResult {
  const dt = 1 / 60;
  const rad = (turnAngleDeg * Math.PI) / 180;
  const wishX = Math.sin(rad);
  const wishZ = -Math.cos(rad);

  let vx = 0;
  let vz = -PHYSICS.RUN_SPEED;
  let vy: number = PHYSICS.JUMP_VELOCITY;
  let x = 0;
  let y = 0;
  let z = 0;
  let t = 0;

  for (let step = 0; step < 180; step++) {
    t += dt;
    const curSpd = Math.hypot(vx, vz);
    const alignDot = curSpd > 0.2 ? (vx * wishX + vz * wishZ) / curSpd : 1;
    const isTurning = alignDot < 0.72;
    const targetSpd = PHYSICS.RUN_SPEED * (isTurning ? PHYSICS.AIR_CURVE_SPEED_MULT : 1.0);
    const targetVx = wishX * targetSpd;
    const targetVz = wishZ * targetSpd;
    const rate = isTurning ? PHYSICS.AIR_TURN_ACCEL : PHYSICS.AIR_ACCEL;
    const maxStep = rate * dt;
    const dvx = targetVx - vx;
    const dvz = targetVz - vz;
    const dvLen = Math.hypot(dvx, dvz);
    if (dvLen <= maxStep) {
      vx = targetVx;
      vz = targetVz;
    } else if (dvLen > 1e-5) {
      vx += (dvx / dvLen) * maxStep;
      vz += (dvz / dvLen) * maxStep;
    }

    const gMult = computeAirGravityMultiplier(vy, false);
    vy = Math.max(PHYSICS.MAX_FALL_SPEED, vy + PHYSICS.GRAVITY * gMult * dt);
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    if (y <= 0 && step > 1) {
      y = 0;
      break;
    }
  }

  return {
    turnAngleDeg,
    lateralDisplacement: Math.abs(x),
    finalAlignedSpeed: vx * wishX + vz * wishZ,
    airtimeSec: t,
  };
}

/**
 * Simulates a conservative 60Hz jump trajectory (WITHOUT apex hold cheat, so even brief taps clear it!)
 * to determine exact maximum horizontal reach (edge-to-edge) at a given vertical step `targetDy`.
 */
export function computeBallisticReachAtDy(
  targetDy: number,
  jumpVelocity: number = PHYSICS.JUMP_VELOCITY,
  runSpeed: number = PHYSICS.RUN_SPEED,
  holdingJump = false
): { reachable: boolean; peakY: number; maxHorizDist: number; airtimeSec: number } {
  const dt = 1 / 60;
  let y = 0;
  let vy = jumpVelocity;
  let x = 0;
  let peakY = 0;
  let lastValidX = 0;
  let lastValidT = 0;
  let crossedTarget = targetDy <= 0;

  for (let step = 1; step <= 240; step++) {
    const gMult = computeAirGravityMultiplier(vy, holdingJump);
    vy = Math.max(PHYSICS.MAX_FALL_SPEED, vy + PHYSICS.GRAVITY * gMult * dt);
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

    const targetAirVx = PHYSICS.RUN_SPEED;
    const dvx = targetAirVx - vx;
    vx += Math.sign(dvx) * Math.min(Math.abs(dvx), PHYSICS.AIR_ACCEL * dt);

    const gMult = computeAirGravityMultiplier(vy, true);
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
