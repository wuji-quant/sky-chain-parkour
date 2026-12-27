import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from './constants';
import { isWalkableSlopeNormal } from './slopePhysics';
import { hasCapsuleClearance } from './clearanceCheck';
import { runtimeRef } from '../store/gameStore';

export interface LedgeGrabInfo {
  edgePoint: THREE.Vector3;
  wallNormal: THREE.Vector3;
  ledgeY: number;
  hangPos: THREE.Vector3;
  mantleTargetPos: THREE.Vector3;
  facingYaw: number;
  relHeight: number;
}

export interface RimStepResult {
  targetX: number;
  targetY: number;
  targetZ: number;
  stepRise: number;
}

// Reusable scratch rays & vectors (ZERO heap allocations during airborne scans!)
let _probeRay: RAPIER.Ray | null = null;
const _shimmyTestPos = new THREE.Vector3();

function isStaticEnvironmentCollider(collider: RAPIER.Collider): boolean {
  if (collider.isSensor()) return false;
  const parent = collider.parent();
  if (!parent) return true;
  const n = runtimeRef.partySize;
  for (let k = 0; k < n; k++) {
    const pb = runtimeRef.party[k].body;
    if (pb && parent.handle === pb.handle) return false;
  }
  return true;
}

function getRay(
  rapier: typeof RAPIER,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number
): RAPIER.Ray {
  if (!_probeRay) {
    _probeRay = new rapier.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
  } else {
    _probeRay.origin.x = ox;
    _probeRay.origin.y = oy;
    _probeRay.origin.z = oz;
    _probeRay.dir.x = dx;
    _probeRay.dir.y = dy;
    _probeRay.dir.z = dz;
  }
  return _probeRay;
}

// 5-ray fan sweep (`0°, ±18°, ±36°`) smoothly catches curved CylinderCollider pillars & oblique floating-island rims!
const FAN_COS_SIN: readonly [number, number][] = [
  [1.0, 0.0],
  [0.9510565, 0.309017],
  [0.9510565, -0.309017],
  [0.809017, 0.587785],
  [0.809017, -0.587785],
];

// 3-ray compact fan (`0°, ±22°`) for low-cost Airborne Rim Forgiveness step-up
const RIM_FAN_COS_SIN: readonly [number, number][] = [
  [1.0, 0.0],
  [0.9271839, 0.3746066],
  [0.9271839, -0.3746066],
];

// 5 vertical probe bands spanning shin/waist/chest/head so short lips & high grabs never fall through cracks
const WALL_PROBE_HEIGHTS = [1.95, 1.56, 1.2, 0.86, 0.56] as const;

// Multi-candidate inward mantle landings (works cleanly on wide islands AND narrow 1.65m beams / 2.25m pillars!)
const INWARD_CANDIDATES = [0.50, 0.38, 0.28] as const;

/**
 * Airborne Rim Forgiveness / Edge Step-Up (`0.02m .. RIM_STEP_MAX_HEIGHT = 0.46m`):
 * When the player's boots graze just below a pillar or floating island rim at the tail of a jump,
 * glides cleanly up onto the top surface without bonking back or killing horizontal bunny-hop momentum!
 */
export function detectRimStepUp(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  selfBody: RAPIER.RigidBody,
  pos: THREE.Vector3,
  dirX: number,
  dirZ: number
): RimStepResult | null {
  const dLen = Math.hypot(dirX, dirZ);
  if (dLen < 1e-3) return null;
  const fx = dirX / dLen;
  const fz = dirZ / dLen;

  const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
  const probeDist = PHYSICS.PLAYER_RADIUS + 0.36;

  let bestDist = Infinity;
  let hitDirX = fx;
  let hitDirZ = fz;
  let wallNormalX = -fx;
  let wallNormalZ = -fz;

  for (let fIdx = 0; fIdx < RIM_FAN_COS_SIN.length; fIdx++) {
    const [cs, sn] = RIM_FAN_COS_SIN[fIdx];
    const rdx = fx * cs - fz * sn;
    const rdz = fx * sn + fz * cs;

    for (const hOff of [0.14, 0.34]) {
      const ray = getRay(rapier, pos.x, footY + hOff, pos.z, rdx, 0, rdz);
      const hit = world.castRayAndGetNormal(
        ray,
        probeDist,
        true,
        undefined,
        undefined,
        undefined,
        selfBody,
        isStaticEnvironmentCollider
      );
      if (hit && hit.normal && Math.abs(hit.normal.y) < 0.55) {
        const hnLen = Math.hypot(hit.normal.x, hit.normal.z);
        if (hnLen > 0.25) {
          const nx = hit.normal.x / hnLen;
          const nz = hit.normal.z / hnLen;
          // Accept generous ±69° oblique rim contact on curved cylinders
          if (-(nx * fx + nz * fz) > 0.35 && hit.timeOfImpact < bestDist) {
            bestDist = hit.timeOfImpact;
            hitDirX = rdx;
            hitDirZ = rdz;
            wallNormalX = nx;
            wallNormalZ = nz;
          }
        }
      }
    }
  }

  if (bestDist > probeDist) return null;

  const edgeX = pos.x + hitDirX * bestDist;
  const edgeZ = pos.z + hitDirZ * bestDist;

  // Probe top walkable surface just inside the rim
  const scanTopY = footY + PHYSICS.RIM_STEP_MAX_HEIGHT + 0.16;
  const scanDist = PHYSICS.RIM_STEP_MAX_HEIGHT + 0.22;
  const inwardX = edgeX - wallNormalX * 0.22;
  const inwardZ = edgeZ - wallNormalZ * 0.22;

  const downRay = getRay(rapier, inwardX, scanTopY, inwardZ, 0, -1, 0);
  const topHit = world.castRayAndGetNormal(
    downRay,
    scanDist,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );
  if (!topHit || !topHit.normal || !isWalkableSlopeNormal(topHit.normal.y)) {
    return null;
  }

  const topY = scanTopY - topHit.timeOfImpact;
  const stepRise = topY - footY;
  if (stepRise < 0.02 || stepRise > PHYSICS.RIM_STEP_MAX_HEIGHT) {
    return null;
  }

  // Ensure unobstructed space directly above the rim lip (only real solid colliders)
  const targetX = edgeX - wallNormalX * 0.28;
  const targetZ = edgeZ - wallNormalZ * 0.28;
  const targetY = topY + PHYSICS.PLAYER_FOOT_OFFSET + 0.006;

  if (!hasCapsuleClearance(rapier, world, targetX, targetY, targetZ, selfBody)) {
    return null;
  }

  return { targetX, targetY, targetZ, stepRise };
}

/**
 * Cylindrical-Friendly Multi-Ray Fan + Capsule ShapeCast Ledge Grab & Mantle Detector:
 * 1. 5-Ray Fan × 5-Height Sweep locates curved `CylinderCollider` or planar rim from up to ±69° oblique entry.
 * 2. Downward Top Surface Probe locates exact walkable ledge height (`LEDGE_MIN_HEIGHT 0.42m .. LEDGE_MAX_HEIGHT 2.38m`),
 *    overlapping cleanly with Airborne Rim Forgiveness (`0.46m`) for ZERO dead zone!
 * 3. Multi-candidate inward landing + solid-only Head, Lip & Capsule ShapeCast Clearance confirms ZERO clipping
 *    into solid arches/pillars/trees while ignoring decorative visual grass/crystals!
 */
export function detectGrabbleLedge(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  selfBody: RAPIER.RigidBody,
  pos: THREE.Vector3,
  dirX: number,
  dirZ: number
): LedgeGrabInfo | null {
  const dLen = Math.hypot(dirX, dirZ);
  if (dLen < 1e-3) return null;
  const fx = dirX / dLen;
  const fz = dirZ / dLen;

  const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
  const probeDist = PHYSICS.PLAYER_RADIUS + 0.64;

  // 1. Cylindrical-friendly 5-ray fan × 5-height sweep: score closest valid wall facing player
  let bestScore = Infinity;
  let wallHitDist = -1;
  let hitDirX = fx;
  let hitDirZ = fz;
  let wallNormalX = -fx;
  let wallNormalZ = -fz;

  for (let fIdx = 0; fIdx < FAN_COS_SIN.length; fIdx++) {
    const [cs, sn] = FAN_COS_SIN[fIdx];
    const rdx = fx * cs - fz * sn;
    const rdz = fx * sn + fz * cs;
    // Slight preference for straight-ahead rays so side pillars don't steal focus when centered
    const anglePenalty = fIdx === 0 ? 0 : fIdx <= 2 ? 0.05 : 0.12;

    for (let hIdx = 0; hIdx < WALL_PROBE_HEIGHTS.length; hIdx++) {
      const ray = getRay(rapier, pos.x, footY + WALL_PROBE_HEIGHTS[hIdx], pos.z, rdx, 0, rdz);
      const hit = world.castRayAndGetNormal(
        ray,
        probeDist,
        true,
        undefined,
        undefined,
        undefined,
        selfBody,
        isStaticEnvironmentCollider
      );
      if (hit && hit.normal && Math.abs(hit.normal.y) < 0.48) {
        const hnLen = Math.hypot(hit.normal.x, hit.normal.z);
        if (hnLen > 0.25) {
          const nx = hit.normal.x / hnLen;
          const nz = hit.normal.z / hnLen;
          // Generous ±69° horizontal approach angle tolerance for curved CylinderColliders!
          const facingDot = -(nx * fx + nz * fz);
          if (facingDot > 0.35) {
            const score = hit.timeOfImpact + anglePenalty;
            if (score < bestScore) {
              bestScore = score;
              wallHitDist = hit.timeOfImpact;
              hitDirX = rdx;
              hitDirZ = rdz;
              wallNormalX = nx;
              wallNormalZ = nz;
            }
          }
          break;
        }
      }
    }
  }

  if (wallHitDist < 0) return null;

  const edgeX = pos.x + hitDirX * wallHitDist;
  const edgeZ = pos.z + hitDirZ * wallHitDist;

  // 2. Top Surface Probe (scans cleanly from head-above down through waist height)
  const inwardX = edgeX - wallNormalX * 0.24;
  const inwardZ = edgeZ - wallNormalZ * 0.24;
  const scanTopY = footY + PHYSICS.LEDGE_MAX_HEIGHT + 0.12;
  const scanDist = PHYSICS.LEDGE_MAX_HEIGHT - PHYSICS.LEDGE_MIN_HEIGHT + 0.24;

  const downRay = getRay(rapier, inwardX, scanTopY, inwardZ, 0, -1, 0);
  const topHit = world.castRayAndGetNormal(
    downRay,
    scanDist,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );

  if (!topHit || !topHit.normal || !isWalkableSlopeNormal(topHit.normal.y)) {
    return null;
  }

  const ledgeY = scanTopY - topHit.timeOfImpact;
  const relHeight = ledgeY - footY;
  if (relHeight < PHYSICS.LEDGE_MIN_HEIGHT || relHeight > PHYSICS.LEDGE_MAX_HEIGHT) {
    return null;
  }

  // 3. Lip & Multi-Candidate Solid-Only Capsule ShapeCast Clearance (handles narrow beams & 2.25m pillars cleanly!)
  const lipDist = Math.hypot(edgeX - pos.x, edgeZ - pos.z) + 0.32;
  const lipDirX = (edgeX - pos.x) / Math.max(1e-4, Math.hypot(edgeX - pos.x, edgeZ - pos.z));
  const lipDirZ = (edgeZ - pos.z) / Math.max(1e-4, Math.hypot(edgeX - pos.x, edgeZ - pos.z));
  const lipClearRay = getRay(rapier, pos.x, ledgeY + 0.36, pos.z, lipDirX, 0, lipDirZ);
  const lipBlocked = world.castRay(
    lipClearRay,
    lipDist,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );
  if (lipBlocked) return null;

  let chosenX = 0;
  let chosenY = 0;
  let chosenZ = 0;
  let foundSafeLanding = false;

  for (let cIdx = 0; cIdx < INWARD_CANDIDATES.length; cIdx++) {
    const distIn = INWARD_CANDIDATES[cIdx];
    const candX = edgeX - wallNormalX * distIn;
    const candZ = edgeZ - wallNormalZ * distIn;

    const landFootRay = getRay(rapier, candX, ledgeY + 0.42, candZ, 0, -1, 0);
    const landHit = world.castRayAndGetNormal(
      landFootRay,
      0.85,
      true,
      undefined,
      undefined,
      undefined,
      selfBody,
      isStaticEnvironmentCollider
    );
    if (!landHit || !landHit.normal || !isWalkableSlopeNormal(landHit.normal.y)) {
      continue;
    }
    const exactLandY = ledgeY + 0.42 - landHit.timeOfImpact;
    if (Math.abs(exactLandY - ledgeY) > 0.35) continue;

    const headRay = getRay(rapier, candX, exactLandY + 0.16, candZ, 0, 1, 0);
    const headBlocked = world.castRay(
      headRay,
      1.48,
      true,
      undefined,
      undefined,
      undefined,
      selfBody,
      isStaticEnvironmentCollider
    );
    if (headBlocked) continue;

    const mantleCenterY = exactLandY + PHYSICS.PLAYER_FOOT_OFFSET + 0.03;
    if (!hasCapsuleClearance(rapier, world, candX, mantleCenterY, candZ, selfBody)) {
      continue;
    }

    chosenX = candX;
    chosenY = mantleCenterY;
    chosenZ = candZ;
    foundSafeLanding = true;
    break;
  }

  if (!foundSafeLanding) return null;

  const hangOffsetOut = PHYSICS.PLAYER_RADIUS + 0.08;
  const hangPos = new THREE.Vector3(
    edgeX + wallNormalX * hangOffsetOut,
    ledgeY - 0.84,
    edgeZ + wallNormalZ * hangOffsetOut
  );
  const mantleTargetPos = new THREE.Vector3(chosenX, chosenY, chosenZ);
  const facingYaw = Math.atan2(-wallNormalX, -wallNormalZ);

  return {
    edgePoint: new THREE.Vector3(edgeX, ledgeY, edgeZ),
    wallNormal: new THREE.Vector3(wallNormalX, 0, wallNormalZ),
    ledgeY,
    hangPos,
    mantleTargetPos,
    facingYaw,
    relHeight,
  };
}

export function probeLedgeShimmy(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  selfBody: RAPIER.RigidBody,
  current: LedgeGrabInfo,
  sideSign: number,
  stepDist: number
): LedgeGrabInfo | null {
  const rightX = current.wallNormal.z;
  const rightZ = -current.wallNormal.x;
  const tx = rightX * sideSign;
  const tz = rightZ * sideSign;

  _shimmyTestPos.set(current.hangPos.x + tx * stepDist, current.hangPos.y, current.hangPos.z + tz * stepDist);

  const sideRay = getRay(rapier, current.hangPos.x, current.hangPos.y + 0.2, current.hangPos.z, tx, 0, tz);
  const sideBlocked = world.castRay(
    sideRay,
    PHYSICS.PLAYER_RADIUS + stepDist + 0.1,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );
  if (sideBlocked) return null;

  const next = detectGrabbleLedge(
    rapier,
    world,
    selfBody,
    _shimmyTestPos,
    -current.wallNormal.x,
    -current.wallNormal.z
  );
  if (!next || Math.abs(next.ledgeY - current.ledgeY) > 0.35) {
    return null;
  }
  return next;
}
