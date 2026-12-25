import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from './constants';
import { isWalkableSlopeNormal } from './slopePhysics';
import { runtimeRef } from '../store/gameStore';

const _identityRot = { x: 0, y: 0, z: 0, w: 1 };
const _posObj = { x: 0, y: 0, z: 0 };
const _downDir = { x: 0, y: -1, z: 0 };
const _partyHandles = new Set<number>();

let _cachedCapsule: RAPIER.Capsule | null = null;
let _cachedDownRay: RAPIER.Ray | null = null;

function refreshPartyHandles(): void {
  _partyHandles.clear();
  const n = runtimeRef.partySize;
  for (let k = 0; k < n; k++) {
    const pb = runtimeRef.party[k].body;
    if (pb) _partyHandles.add(pb.handle);
  }
}

function isStaticSolidCollider(collider: RAPIER.Collider): boolean {
  if (collider.isSensor()) return false;
  const parent = collider.parent();
  if (parent && _partyHandles.has(parent.handle)) return false;
  return true;
}

/**
 * True Rapier Capsule ShapeCast Clearance Test:
 * Returns `true` iff a slightly inset player capsule at (cx, cy, cz) does NOT intersect
 * any solid static obstacle (tree trunk, pavilion, pillar, cliff wall, bridge railing).
 */
export function hasCapsuleClearance(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  cx: number,
  cy: number,
  cz: number,
  selfBody?: RAPIER.RigidBody | null
): boolean {
  if (!_cachedCapsule) {
    // Slightly inset (3cm) so touching the walkable floor cleanly never false-positives
    _cachedCapsule = new rapier.Capsule(
      Math.max(0.18, PHYSICS.PLAYER_HALF_HEIGHT - 0.05),
      Math.max(0.18, PHYSICS.PLAYER_RADIUS - 0.03)
    );
  }
  refreshPartyHandles();
  _posObj.x = cx;
  _posObj.y = cy + 0.04;
  _posObj.z = cz;

  const hit = world.intersectionWithShape(
    _posObj,
    _identityRot,
    _cachedCapsule,
    undefined,
    undefined,
    undefined,
    selfBody ?? undefined,
    isStaticSolidCollider
  );
  return hit === null;
}

// 13 candidate offsets (center + 2 clean concentric rings) for safe spawn / mantle / winch landing
const SPIRAL_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [0.55, 0],
  [-0.55, 0],
  [0, 0.55],
  [0, -0.55],
  [0.85, 0.6],
  [-0.85, 0.6],
  [0.85, -0.6],
  [-0.85, -0.6],
  [1.3, 0],
  [-1.3, 0],
  [0, 1.3],
  [0, -1.3],
];

/**
 * Finds the nearest unobstructed, solidly grounded walkable position around `desired`
 * using Rapier downward floor probing + Capsule ShapeCast clearance testing.
 * Used before finalizing Ledge Mantle, F-Winch rescue, live `+` teammate spawn & warps!
 */
export function findSafeClearancePosition(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  desiredX: number,
  desiredY: number,
  desiredZ: number,
  selfBody: RAPIER.RigidBody | null,
  outPos: THREE.Vector3
): boolean {
  if (!_cachedDownRay) {
    _cachedDownRay = new rapier.Ray({ x: 0, y: 0, z: 0 }, _downDir);
  }
  refreshPartyHandles();

  for (let i = 0; i < SPIRAL_OFFSETS.length; i++) {
    const cx = desiredX + SPIRAL_OFFSETS[i][0];
    const cz = desiredZ + SPIRAL_OFFSETS[i][1];

    // Probe downward from slightly above desired height to locate exact walkable floor surface
    const scanTopY = desiredY + 0.65;
    _cachedDownRay.origin.x = cx;
    _cachedDownRay.origin.y = scanTopY;
    _cachedDownRay.origin.z = cz;

    const hit = world.castRayAndGetNormal(
      _cachedDownRay,
      2.6,
      true,
      undefined,
      undefined,
      undefined,
      selfBody ?? undefined,
      isStaticSolidCollider
    );

    if (!hit || !hit.normal || !isWalkableSlopeNormal(hit.normal.y)) {
      continue;
    }

    const groundY = scanTopY - hit.timeOfImpact;
    const candY = groundY + PHYSICS.PLAYER_FOOT_OFFSET + 0.03;

    if (hasCapsuleClearance(rapier, world, cx, candY, cz, selfBody)) {
      outPos.set(cx, candY, cz);
      return true;
    }
  }

  // Fallback: keep desired position lifted slightly if narrow ledge
  outPos.set(desiredX, desiredY + 0.05, desiredZ);
  return false;
}
