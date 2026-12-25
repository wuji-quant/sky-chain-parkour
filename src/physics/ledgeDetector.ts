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
}

// Reusable scratch rays & vector to avoid per-frame GC churn during airborne edge checks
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

function getRay(rapier: typeof RAPIER, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): RAPIER.Ray {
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

const WALL_PROBE_HEIGHTS = [1.46, 1.05, 0.72] as const;

/**
 * Triple-Layer + Capsule ShapeCast Ledge Grab & Mantle Detector:
 * 1. Forward Wall/Edge Probe locates vertical cliff/platform rim & normal.
 * 2. Downward Top Surface Probe locates exact walkable ledge height (`footY + 0.82 .. 2.26`).
 * 3. Head, Lip AND true Rapier Capsule ShapeCast Clearance confirms ZERO clipping into arches/rocks/trees!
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
  const probeDist = PHYSICS.PLAYER_RADIUS + 0.56;

  // 1. Forward Wall/Edge Probe
  let wallHitDist = -1;
  let wallNormalX = -fx;
  let wallNormalZ = -fz;

  for (let hIdx = 0; hIdx < WALL_PROBE_HEIGHTS.length; hIdx++) {
    const ray = getRay(rapier, pos.x, footY + WALL_PROBE_HEIGHTS[hIdx], pos.z, fx, 0, fz);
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
    if (hit && hit.normal && Math.abs(hit.normal.y) < 0.45) {
      const hnLen = Math.hypot(hit.normal.x, hit.normal.z);
      if (hnLen > 0.25) {
        wallHitDist = hit.timeOfImpact;
        wallNormalX = hit.normal.x / hnLen;
        wallNormalZ = hit.normal.z / hnLen;
        break;
      }
    }
  }

  if (wallHitDist < 0) return null;

  const edgeX = pos.x + fx * wallHitDist;
  const edgeZ = pos.z + fz * wallHitDist;

  // 2. Top Surface Probe
  const inwardX = edgeX - wallNormalX * 0.28;
  const inwardZ = edgeZ - wallNormalZ * 0.28;
  const scanTopY = footY + 2.34;
  const scanDist = 1.62;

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
  if (relHeight < 0.82 || relHeight > 2.26) {
    return null;
  }

  // 3. Head, Lip & Capsule ShapeCast Clearance
  const mantleX = edgeX - wallNormalX * 0.56;
  const mantleZ = edgeZ - wallNormalZ * 0.56;

  const headRay = getRay(rapier, mantleX, ledgeY + 0.15, mantleZ, 0, 1, 0);
  const headBlocked = world.castRay(
    headRay,
    1.55,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );
  if (headBlocked) return null;

  const lipClearRay = getRay(rapier, pos.x, ledgeY + 0.35, pos.z, -wallNormalX, 0, -wallNormalZ);
  const lipBlocked = world.castRay(
    lipClearRay,
    wallHitDist + 0.52,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );
  if (lipBlocked) return null;

  const landFootRay = getRay(rapier, mantleX, ledgeY + 0.45, mantleZ, 0, -1, 0);
  const landHit = world.castRayAndGetNormal(
    landFootRay,
    0.95,
    true,
    undefined,
    undefined,
    undefined,
    selfBody,
    isStaticEnvironmentCollider
  );
  if (!landHit || !landHit.normal || !isWalkableSlopeNormal(landHit.normal.y)) {
    return null;
  }
  const exactLandY = ledgeY + 0.45 - landHit.timeOfImpact;
  const mantleCenterY = exactLandY + PHYSICS.PLAYER_FOOT_OFFSET + 0.04;

  // Real Capsule ShapeCast Clearance ensures we NEVER mantle straight into a tree trunk, pavilion, or pillar!
  if (!hasCapsuleClearance(rapier, world, mantleX, mantleCenterY, mantleZ, selfBody)) {
    return null;
  }

  const hangOffsetOut = PHYSICS.PLAYER_RADIUS + 0.08;
  const hangPos = new THREE.Vector3(
    edgeX + wallNormalX * hangOffsetOut,
    ledgeY - 0.84,
    edgeZ + wallNormalZ * hangOffsetOut
  );
  const mantleTargetPos = new THREE.Vector3(mantleX, mantleCenterY, mantleZ);
  const facingYaw = Math.atan2(-wallNormalX, -wallNormalZ);

  return {
    edgePoint: new THREE.Vector3(edgeX, ledgeY, edgeZ),
    wallNormal: new THREE.Vector3(wallNormalX, 0, wallNormalZ),
    ledgeY,
    hangPos,
    mantleTargetPos,
    facingYaw,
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
