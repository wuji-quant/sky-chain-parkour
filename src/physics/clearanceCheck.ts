import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from './constants';
import { isWalkableSlopeNormal } from './slopePhysics';
import { runtimeRef } from '../store/gameStore';

const _identityRot = { x: 0, y: 0, z: 0, w: 1 };
const _posObj = { x: 0, y: 0, z: 0 };
const _downDir = { x: 0, y: -1, z: 0 };
const _partyHandles = new Set<number>();

let _cachedInsetCapsule: RAPIER.Capsule | null = null;
let _cachedFullCapsule: RAPIER.Capsule | null = null;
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
 * Slightly inset capsule clearance test (used for ledge mantle/auto-climb where touching
 * the lip seam closely should not false-positive).
 */
export function hasCapsuleClearance(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  cx: number,
  cy: number,
  cz: number,
  selfBody?: RAPIER.RigidBody | null
): boolean {
  if (!_cachedInsetCapsule) {
    _cachedInsetCapsule = new rapier.Capsule(
      Math.max(0.18, PHYSICS.PLAYER_HALF_HEIGHT - 0.02),
      Math.max(0.18, PHYSICS.PLAYER_RADIUS - 0.015)
    );
  }
  refreshPartyHandles();
  _posObj.x = cx;
  _posObj.y = cy + 0.04;
  _posObj.z = cz;

  const hit = world.intersectionWithShape(
    _posObj,
    _identityRot,
    _cachedInsetCapsule,
    undefined,
    undefined,
    undefined,
    selfBody ?? undefined,
    isStaticSolidCollider
  );
  return hit === null;
}

/**
 * Strict FULL-SIZE player capsule clearance test (ZERO shrinking inset!):
 * Guarantees 100% zero overlap with any solid static collider on spawn/respawn.
 */
export function hasFullCapsuleClearance(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  cx: number,
  cy: number,
  cz: number,
  selfBody?: RAPIER.RigidBody | null
): boolean {
  if (!_cachedFullCapsule) {
    _cachedFullCapsule = new rapier.Capsule(
      PHYSICS.PLAYER_HALF_HEIGHT,
      PHYSICS.PLAYER_RADIUS
    );
  }
  refreshPartyHandles();
  _posObj.x = cx;
  _posObj.y = cy;
  _posObj.z = cz;

  const hit = world.intersectionWithShape(
    _posObj,
    _identityRot,
    _cachedFullCapsule,
    undefined,
    undefined,
    undefined,
    selfBody ?? undefined,
    isStaticSolidCollider
  );
  return hit === null;
}

// 13 candidate offsets (center + 2 clean concentric rings) for safe mantle / winch landing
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

// Spawn search ring offsets strictly kept close to desired safe slot
const SPAWN_SEARCH_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [0.42, 0],
  [-0.42, 0],
  [0, 0.42],
  [0, -0.42],
  [0.65, 0.48],
  [-0.65, 0.48],
  [0.65, -0.48],
  [-0.65, -0.48],
  [0.95, 0],
  [-0.95, 0],
  [0, 0.95],
  [0, -0.95],
];

const SPAWN_MICRO_LIFTS: readonly number[] = [0, 0.12, 0.24, 0.38, 0.56];

/**
 * Downward-ray grounded + full-capsule clearance spawn solver.
 * Casts from `platformTopY + SPAWN_RAY_START_ABOVE` (default +4.0m) ignoring players & sensors,
 * locates the true solid `surfaceY`, places the capsule center at
 * `surfaceY + halfHeight + radius + SPAWN_SAFETY_CLEARANCE (+0.18m)`, and verifies
 * full zero-overlap clearance (with optional platform safe-inner-radius clamp & micro-lift escape).
 *
 * Returns `{ foundSurface, cleared }` — callers can defer spawn if `foundSurface === false`
 * while a remote chunk's colliders are still mounting!
 */
export function findSafeSpawnPosition(
  rapier: typeof RAPIER,
  world: RAPIER.World,
  desiredX: number,
  platformTopY: number,
  desiredZ: number,
  selfBody: RAPIER.RigidBody | null,
  outPos: THREE.Vector3,
  platformCenter?: { x: number; z: number; safeRadius: number },
  placedPositions?: readonly { x: number; z: number }[]
): { foundSurface: boolean; cleared: boolean } {
  if (!_cachedDownRay) {
    _cachedDownRay = new rapier.Ray({ x: 0, y: 0, z: 0 }, _downDir);
  }
  refreshPartyHandles();

  const scanTopY = platformTopY + PHYSICS.SPAWN_RAY_START_ABOVE;
  const maxScanDist = PHYSICS.SPAWN_RAY_START_ABOVE + 2.2;
  const baseHeightOffset = PHYSICS.PLAYER_HALF_HEIGHT + PHYSICS.PLAYER_RADIUS + PHYSICS.SPAWN_SAFETY_CLEARANCE;
  const minPeerSep = PHYSICS.PLAYER_RADIUS * 2.45;
  let foundAnySurface = false;
  let fallbackPos: [number, number, number] | null = null;

  for (let i = 0; i < SPAWN_SEARCH_OFFSETS.length; i++) {
    const cx = desiredX + SPAWN_SEARCH_OFFSETS[i][0];
    const cz = desiredZ + SPAWN_SEARCH_OFFSETS[i][1];

    if (platformCenter) {
      const dist = Math.hypot(cx - platformCenter.x, cz - platformCenter.z);
      if (dist > platformCenter.safeRadius) continue;
    }

    if (placedPositions && placedPositions.some((p) => Math.hypot(cx - p.x, cz - p.z) < minPeerSep)) {
      continue;
    }

    _cachedDownRay.origin.x = cx;
    _cachedDownRay.origin.y = scanTopY;
    _cachedDownRay.origin.z = cz;

    const hit = world.castRayAndGetNormal(
      _cachedDownRay,
      maxScanDist,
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

    const surfaceY = scanTopY - hit.timeOfImpact;
    // Ignore roof hits (e.g. hitting the top of a 4m tall torii lintel or lantern pagoda cap!)
    if (surfaceY > platformTopY + 0.75 || surfaceY < platformTopY - 1.25) {
      continue;
    }

    foundAnySurface = true;
    const baseCandY = surfaceY + baseHeightOffset;
    if (!fallbackPos) fallbackPos = [cx, baseCandY, cz];

    for (let li = 0; li < SPAWN_MICRO_LIFTS.length; li++) {
      const cy = baseCandY + SPAWN_MICRO_LIFTS[li];
      if (hasFullCapsuleClearance(rapier, world, cx, cy, cz, selfBody)) {
        outPos.set(cx, cy, cz);
        return { foundSurface: true, cleared: true };
      }
    }
  }

  if (fallbackPos) {
    outPos.set(fallbackPos[0], fallbackPos[1] + 0.45, fallbackPos[2]);
    return { foundSurface: true, cleared: false };
  }

  outPos.set(desiredX, platformTopY + baseHeightOffset, desiredZ);
  return { foundSurface: foundAnySurface, cleared: false };
}

/**
 * Finds the nearest unobstructed, solidly grounded walkable position around `desired`
 * using Rapier downward floor probing + Capsule ShapeCast clearance testing.
 * Used before finalizing Ledge Mantle, F-Winch rescue & live `+` teammate spawn!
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
    const candY = groundY + PHYSICS.PLAYER_FOOT_OFFSET + 0.04;

    if (hasCapsuleClearance(rapier, world, cx, candY, cz, selfBody)) {
      outPos.set(cx, candY, cz);
      return true;
    }
  }

  outPos.set(desiredX, desiredY + 0.06, desiredZ);
  return false;
}
