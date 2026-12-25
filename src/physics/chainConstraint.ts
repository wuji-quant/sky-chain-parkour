import * as THREE from 'three';
import { PHYSICS } from './constants';
import { PlayerId } from '../network/syncProtocol';

export interface ChainSolveInput {
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  velA: THREE.Vector3;
  velB: THREE.Vector3;
  groundedA: boolean;
  groundedB: boolean;
  hoistA: boolean; // Player A holding Shift while grounded to reel in dangling B
  hoistB: boolean; // Player B holding hoist while grounded to reel in dangling A
  dt: number;
}

export interface ChainSolveResult {
  distance: number;
  tension: number; // 0..1
  deltaVelA: THREE.Vector3;
  deltaVelB: THREE.Vector3;
  positionFixA: THREE.Vector3 | null;
  positionFixB: THREE.Vector3 | null;
  hoistingBy: PlayerId | null;
  danglingA: boolean;
  danglingB: boolean;
}

const _dir = new THREE.Vector3();
const _relVel = new THREE.Vector3();
const _deltaVelA = new THREE.Vector3();
const _deltaVelB = new THREE.Vector3();
const _posFixA = new THREE.Vector3();
const _posFixB = new THREE.Vector3();

/**
 * Pure physics-layer elastic chain constraint (ZERO rigidbody link chains).
 * Computes spring-damper velocity corrections when waist distance exceeds CHAIN_MAX_LENGTH (5.0m),
 * weighted by grounded status so a grounded teammate can hold & hoist a falling partner.
 */
export function solveChainConstraint(input: ChainSolveInput): ChainSolveResult {
  const { posA, posB, velA, velB, groundedA, groundedB, hoistA, hoistB, dt } = input;

  _deltaVelA.set(0, 0, 0);
  _deltaVelB.set(0, 0, 0);

  // Waist-to-waist vector (A -> B)
  _dir.set(posB.x - posA.x, posB.y - posA.y, posB.z - posA.z);
  const distance = _dir.length();

  const danglingA = !groundedA && groundedB && posA.y < posB.y - 0.8 && distance > 3.2;
  const danglingB = !groundedB && groundedA && posB.y < posA.y - 0.8 && distance > 3.2;

  if (distance < 1e-4) {
    return {
      distance: 0,
      tension: 0,
      deltaVelA: _deltaVelA,
      deltaVelB: _deltaVelB,
      positionFixA: null,
      positionFixB: null,
      hoistingBy: null,
      danglingA: false,
      danglingB: false,
    };
  }

  _dir.multiplyScalar(1 / distance); // unit vector A -> B

  let hoistingBy: PlayerId | null = null;
  const safeDt = Math.min(dt, 0.05);

  // Active reel-in / hoist when one player is grounded and holding hoist while partner is below/airborne
  if (hoistA && groundedA && !groundedB && distance > 1.8) {
    hoistingBy = 'A';
    // Pull B smoothly toward a point slightly above A's shoulder
    const targetX = posA.x - _dir.x * 0.6;
    const targetY = posA.y + 1.15;
    const targetZ = posA.z - _dir.z * 0.6;
    const pullX = targetX - posB.x;
    const pullY = targetY - posB.y;
    const pullZ = targetZ - posB.z;
    const pullLen = Math.hypot(pullX, pullY, pullZ) || 1;
    const strength = PHYSICS.CHAIN_HOIST_SPEED * safeDt * 5.2;
    _deltaVelB.x += (pullX / pullLen) * strength;
    _deltaVelB.y += Math.max(0.35, pullY / pullLen) * strength * 1.25;
    _deltaVelB.z += (pullZ / pullLen) * strength;
  } else if (hoistB && groundedB && !groundedA && distance > 1.8) {
    hoistingBy = 'B';
    const targetX = posB.x + _dir.x * 0.6;
    const targetY = posB.y + 1.15;
    const targetZ = posB.z + _dir.z * 0.6;
    const pullX = targetX - posA.x;
    const pullY = targetY - posA.y;
    const pullZ = targetZ - posA.z;
    const pullLen = Math.hypot(pullX, pullY, pullZ) || 1;
    const strength = PHYSICS.CHAIN_HOIST_SPEED * safeDt * 5.2;
    _deltaVelA.x += (pullX / pullLen) * strength;
    _deltaVelA.y += Math.max(0.35, pullY / pullLen) * strength * 1.25;
    _deltaVelA.z += (pullZ / pullLen) * strength;
  }

  // Slack visual tension ramp before hard stretch
  if (distance <= PHYSICS.CHAIN_MAX_LENGTH) {
    const softTension = THREE.MathUtils.clamp((distance - 3.6) / 1.4, 0, 0.35);
    return {
      distance,
      tension: hoistingBy ? Math.max(0.65, softTension) : softTension,
      deltaVelA: _deltaVelA,
      deltaVelB: _deltaVelB,
      positionFixA: null,
      positionFixB: null,
      hoistingBy,
      danglingA,
      danglingB,
    };
  }

  // Stretched past 5.0m: compute elastic spring + damping along chain axis
  const stretch = distance - PHYSICS.CHAIN_MAX_LENGTH;
  _relVel.set(velB.x - velA.x, velB.y - velA.y, velB.z - velA.z);
  const sepSpeed = _relVel.dot(_dir); // > 0 means separating further

  // Asymmetric weight distribution: grounded anchor resists getting yanked off ledge
  let weightA = 0.5;
  let weightB = 0.5;
  if (groundedA && !groundedB) {
    weightA = 0.14;
    weightB = 0.86;
  } else if (!groundedA && groundedB) {
    weightA = 0.86;
    weightB = 0.14;
  }

  const springAccel = stretch * PHYSICS.CHAIN_SPRING_K;
  const dampingAccel = sepSpeed > 0 ? sepSpeed * PHYSICS.CHAIN_DAMPING_K : 0;
  const totalImpulse = Math.min((springAccel + dampingAccel) * safeDt, 16.0);

  // Also directly cancel outward separating velocity component so a falling player gets caught cleanly!
  const cancelSep = sepSpeed > 0 ? sepSpeed * 0.72 : 0;
  const combinedDelta = totalImpulse + cancelSep;

  // Pull A toward +dir, B toward -dir
  _deltaVelA.addScaledVector(_dir, combinedDelta * weightA);
  _deltaVelB.addScaledVector(_dir, -combinedDelta * weightB);

  // Subtle upward lift damping when holding a dangling player so they hang securely without bouncing violently
  if (groundedA && !groundedB && posB.y < posA.y - 1.2 && velB.y < -1.0) {
    _deltaVelB.y += Math.min(-velB.y * 0.45, 5.0);
  } else if (groundedB && !groundedA && posA.y < posB.y - 1.2 && velA.y < -1.0) {
    _deltaVelA.y += Math.min(-velA.y * 0.45, 5.0);
  }

  // Hard safety position clamp if stretch somehow exceeds CHAIN_HARD_LIMIT (6.6m)
  let positionFixA: THREE.Vector3 | null = null;
  let positionFixB: THREE.Vector3 | null = null;
  if (distance > PHYSICS.CHAIN_HARD_LIMIT) {
    const excess = distance - PHYSICS.CHAIN_HARD_LIMIT;
    _posFixA.copy(posA).addScaledVector(_dir, excess * weightA);
    _posFixB.copy(posB).addScaledVector(_dir, -excess * weightB);
    positionFixA = _posFixA;
    positionFixB = _posFixB;
  }

  const tension = THREE.MathUtils.clamp(0.35 + (stretch / 1.2) * 0.65, 0.35, 1.0);

  return {
    distance,
    tension,
    deltaVelA: _deltaVelA,
    deltaVelB: _deltaVelB,
    positionFixA,
    positionFixB,
    hoistingBy,
    danglingA,
    danglingB,
  };
}
