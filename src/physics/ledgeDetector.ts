import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from './constants';
import { isWalkableSlopeNormal } from './slopePhysics';
import { runtimeRef } from '../store/gameStore';

export interface LedgeGrabInfo {
  /** Exact 3D point on the top edge lip where hands grip */
  edgePoint: THREE.Vector3;
  /** Outward horizontal normal pointing away from the platform wall toward the hanging player */
  wallNormal: THREE.Vector3;
  /** Exact top surface height Y of the ledge */
  ledgeY: number;
  /** Safe capsule center position while hanging outside the ledge */
  hangPos: THREE.Vector3;
  /** Safe capsule center destination on top of the platform after completing mantle */
  mantleTargetPos: THREE.Vector3;
  /** Character yaw facing cleanly inward into the ledge */
  facingYaw: number;
}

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

/**
 * Triple-Layer Ledge Grab & Mantle Detector:
 * 1. Forward Wall/Edge Probe (chest + upper-chest height) locates vertical cliff/platform rim & normal.
 * 2. Downward Top Surface Probe locates exact walkable ledge top height (`footY + 0.82 .. footY + 2.24`).
 * 3. Head & Landing Clearance Probe confirms unobstructed room above the mantle target (anti-clipping!).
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

  // 1. Forward Wall/Edge Probe at upper-chest & chest height (prefer upper hit closest to rim)
  let wallHit: RAPIER.RayColliderHit | null = null;
  let wallNormalX = -fx;
  let wallNormalZ = -fz;
  let wallHitDist = 0;

  for (const hOff of [1.46, 1.05, 0.72]) {
    const ray = new rapier.Ray({ x: pos.x, y: footY + hOff, z: pos.z }, { x: fx, y: 0, z: fz });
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
        wallHit = hit;
        wallHitDist = hit.timeOfImpact;
        wallNormalX = hit.normal.x / hnLen;
        wallNormalZ = hit.normal.z / hnLen;
        break;
      }
    }
  }

  if (!wallHit) return null;

  // Point strictly on the vertical face of the platform wall
  const edgeX = pos.x + fx * wallHitDist;
  const edgeZ = pos.z + fz * wallHitDist;

  // 2. Top Surface Probe: cast downward 0.28m INWARD from the rim wall from above head reach (+2.32m)
  const inwardX = edgeX - wallNormalX * 0.28;
  const inwardZ = edgeZ - wallNormalZ * 0.28;
  const scanTopY = footY + 2.34;
  const scanDist = 1.62; // scans down to footY + 0.72

  const downRay = new rapier.Ray({ x: inwardX, y: scanTopY, z: inwardZ }, { x: 0, y: -1, z: 0 });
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
  // Valid climbable ledge window: chest height (0.82m) up to ~0.6m above head (2.26m)
  if (relHeight < 0.82 || relHeight > 2.26) {
    return null;
  }

  // 3. Head Clearance Probe: ensure there isn't a solid ceiling/wall blocking the ledge lip or stand-up space!
  const mantleX = edgeX - wallNormalX * 0.56;
  const mantleZ = edgeZ - wallNormalZ * 0.56;

  // Check vertical clearance directly above mantle stand-up point
  const headRay = new rapier.Ray({ x: mantleX, y: ledgeY + 0.15, z: mantleZ }, { x: 0, y: 1, z: 0 });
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

  // Check horizontal forward clearance just above the lip (prevents grabbing under overhanging arches)
  const lipClearRay = new rapier.Ray(
    { x: pos.x, y: ledgeY + 0.35, z: pos.z },
    { x: -wallNormalX, y: 0, z: -wallNormalZ }
  );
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

  // Confirm there is actual solid footing at the final mantle stand-up destination
  const landFootRay = new rapier.Ray({ x: mantleX, y: ledgeY + 0.45, z: mantleZ }, { x: 0, y: -1, z: 0 });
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

  // Hang position: capsule suspended cleanly outside wall with hands aligned right on `ledgeY`
  // Hands reach ~1.62m above foot -> capsule center Y sits ~0.81m below ledgeY
  const hangOffsetOut = PHYSICS.PLAYER_RADIUS + 0.08;
  const hangPos = new THREE.Vector3(
    edgeX + wallNormalX * hangOffsetOut,
    ledgeY - 0.84,
    edgeZ + wallNormalZ * hangOffsetOut
  );
  const mantleTargetPos = new THREE.Vector3(mantleX, exactLandY + PHYSICS.PLAYER_FOOT_OFFSET + 0.04, mantleZ);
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

/**
 * Checks whether the player can shimmy laterally along the current ledge (`dir = -1` Left or `+1` Right).
 * Returns updated LedgeGrabInfo shifted along the rim if the edge continues cleanly!
 */
export function probeLedgeShimmy(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  selfBody: RAPIER.RigidBody,
  current: LedgeGrabInfo,
  sideSign: number, // -1 = left, +1 = right relative to character facing inward
  stepDist: number
): LedgeGrabInfo | null {
  // Character faces (-wn.x, -wn.z). Right tangent = forward × up = (wn.z, 0, -wn.x)
  const rightX = current.wallNormal.z;
  const rightZ = -current.wallNormal.x;
  const tx = rightX * sideSign;
  const tz = rightZ * sideSign;

  const testPos = new THREE.Vector3(
    current.hangPos.x + tx * stepDist,
    current.hangPos.y,
    current.hangPos.z + tz * stepDist
  );

  // Ensure no lateral wall blocks shimmy path
  const sideRay = new rapier.Ray(
    { x: current.hangPos.x, y: current.hangPos.y + 0.2, z: current.hangPos.z },
    { x: tx, y: 0, z: tz }
  );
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

  // Re-probe inward at shifted position so curved islands (14-sided plateaus) wrap smoothly!
  const next = detectGrabbleLedge(
    rapier,
    world,
    selfBody,
    testPos,
    -current.wallNormal.x,
    -current.wallNormal.z
  );
  if (!next || Math.abs(next.ledgeY - current.ledgeY) > 0.35) {
    return null;
  }
  return next;
}
