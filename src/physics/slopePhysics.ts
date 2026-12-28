import { simulateJumpArc, stepVertical, steerAir } from './jumpEnvelope.ts';
export { computeAirGravityMultiplier, computeBallisticReachAtDy } from './jumpEnvelope.ts';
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
 * - Preserves incoming horizontal momentum on buffered takeoffs,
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
      // Steering costs time even when the player buffers a jump.
      const scale = Math.min(runSpeed * 1.03, Math.max(curSpd, minHopSpeed)) / curSpd;
      vx *= scale;
      vz *= scale;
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
  let vx: number = PHYSICS.RUN_SPEED;
  let vy = 0;
  let x = 0;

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

    const { apexY: peak, x: travel } = simulateJumpArc(vx, 0, 0, { launchVy: vy });
    x += travel;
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
 * Launches straight along -Z (`vz = -RUN_SPEED`), then immediately steers at `turnAngleDeg`
 * (e.g. 90° sharp lateral carve or 135° air whip) using our upgraded single-jump `AIR_ACCEL`
 * and `AIR_TURN_ACCEL` (ZERO double jump!).
 */
export function simulateSingleJumpAirTurn(turnAngleDeg = 90): AirTurnBenchmarkResult {
  const rad = (turnAngleDeg * Math.PI) / 180;
  const arc = simulateJumpArc(PHYSICS.RUN_SPEED, turnAngleDeg, 0);
  return {
    turnAngleDeg,
    lateralDisplacement: Math.abs(arc.x * Math.sin(rad) - arc.z * Math.cos(rad)),
    finalAlignedSpeed: arc.finalSpeed,
    airtimeSec: arc.airTime,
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
  const dt = PHYSICS.DT;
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

    const vel={x:vx,y:vy,z:0};
    steerAir(vel,1,0,PHYSICS.RUN_SPEED,step===0);
    vx=vel.x;
    vy=stepVertical(vy,true);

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
