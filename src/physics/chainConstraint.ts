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
  hoistA: boolean;
  hoistB: boolean;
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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Refined smooth physics-layer elastic chain constraint (ZERO rigidbody link chains).
 * Uses progressive cubic onset (4.72m -> 5.0m+), velocity damping, and grounded anchor weighting
 * so pulling & rescuing feels weighty and silky smooth with zero jitter or sling-shot explosions.
 */
export function solveChainConstraint(input: ChainSolveInput): ChainSolveResult {
  const { posA, posB, velA, velB, groundedA, groundedB, hoistA, hoistB, dt } = input;

  _deltaVelA.set(0, 0, 0);
  _deltaVelB.set(0, 0, 0);

  _dir.set(posB.x - posA.x, posB.y - posA.y, posB.z - posA.z);
  const distance = _dir.length();

  const danglingA = !groundedA && groundedB && posA.y < posB.y - 0.85 && distance > 3.1;
  const danglingB = !groundedB && groundedA && posB.y < posA.y - 0.85 && distance > 3.1;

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
  const safeDt = Math.min(dt, 0.04);

  // Smooth velocity-targeted hoist when grounded partner holds Shift/E (or AI rescues A)
  if (hoistA && groundedA && !groundedB && distance > 1.75) {
    hoistingBy = 'A';
    const targetX = posA.x - _dir.x * 0.45;
    const targetY = posA.y + 1.25;
    const targetZ = posA.z - _dir.z * 0.45;
    const dx = targetX - posB.x;
    const dy = targetY - posB.y;
    const dz = targetZ - posB.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const desiredVx = (dx / len) * PHYSICS.CHAIN_HOIST_SPEED;
    const desiredVy = Math.max(3.6, (dy / len) * PHYSICS.CHAIN_HOIST_SPEED * 1.25);
    const desiredVz = (dz / len) * PHYSICS.CHAIN_HOIST_SPEED;
    const blend = 1 - Math.exp(-7.5 * safeDt);
    _deltaVelB.x += (desiredVx - velB.x) * blend;
    _deltaVelB.y += (desiredVy - velB.y) * blend;
    _deltaVelB.z += (desiredVz - velB.z) * blend;
  } else if (hoistB && groundedB && !groundedA && distance > 1.75) {
    hoistingBy = 'B';
    const targetX = posB.x + _dir.x * 0.45;
    const targetY = posB.y + 1.25;
    const targetZ = posB.z + _dir.z * 0.45;
    const dx = targetX - posA.x;
    const dy = targetY - posA.y;
    const dz = targetZ - posA.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const desiredVx = (dx / len) * PHYSICS.CHAIN_HOIST_SPEED;
    const desiredVy = Math.max(3.6, (dy / len) * PHYSICS.CHAIN_HOIST_SPEED * 1.25);
    const desiredVz = (dz / len) * PHYSICS.CHAIN_HOIST_SPEED;
    const blend = 1 - Math.exp(-7.5 * safeDt);
    _deltaVelA.x += (desiredVx - velA.x) * blend;
    _deltaVelA.y += (desiredVy - velA.y) * blend;
    _deltaVelA.z += (desiredVz - velA.z) * blend;
  }

  // Soft pre-tension cushion zone (4.72m .. 5.0m) avoids abrupt wall snapping
  if (distance <= PHYSICS.CHAIN_SOFT_START) {
    const softTension = THREE.MathUtils.clamp((distance - 3.5) / 1.22, 0, 0.30);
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

  _relVel.set(velB.x - velA.x, velB.y - velA.y, velB.z - velA.z);
  const sepSpeed = _relVel.dot(_dir); // > 0 means pulling farther apart

  // Grounded anchor absorbs only 13% tug so a teammate can reliably catch a falling partner
  let weightA = 0.5;
  let weightB = 0.5;
  if (groundedA && !groundedB) {
    weightA = 0.13;
    weightB = 0.87;
  } else if (!groundedA && groundedB) {
    weightA = 0.87;
    weightB = 0.13;
  }

  // Smooth progressive cushion between 4.72m and 5.0m, full elastic restore beyond 5.0m
  const cushionFactor = smoothstep(PHYSICS.CHAIN_SOFT_START, PHYSICS.CHAIN_MAX_LENGTH + 0.12, distance);
  const stretch = Math.max(0, distance - PHYSICS.CHAIN_MAX_LENGTH);

  const springImpulse = stretch * PHYSICS.CHAIN_SPRING_K * safeDt;
  const dampingImpulse = sepSpeed > 0 ? sepSpeed * cushionFactor * Math.min(1, PHYSICS.CHAIN_DAMPING_K * safeDt * 1.45) : 0;
  // Cap per-step impulse smoothly to prevent high-velocity slingshot pops
  const totalImpulse = Math.min(springImpulse + dampingImpulse, 10.5);

  _deltaVelA.addScaledVector(_dir, totalImpulse * weightA);
  _deltaVelB.addScaledVector(_dir, -totalImpulse * weightB);

  // Smooth vertical swing damping for a dangling player so they hang steadily without yo-yo bouncing
  if (distance >= PHYSICS.CHAIN_MAX_LENGTH - 0.08) {
    if (groundedA && !groundedB && posB.y < posA.y - 1.1 && velB.y < -0.6) {
      _deltaVelB.y += Math.min(-velB.y * 0.52, 4.2);
    } else if (groundedB && !groundedA && posA.y < posB.y - 1.1 && velA.y < -0.6) {
      _deltaVelA.y += Math.min(-velA.y * 0.52, 4.2);
    }
  }

  // Hard geometric safety clamp past 6.45m (blended smoothly)
  let positionFixA: THREE.Vector3 | null = null;
  let positionFixB: THREE.Vector3 | null = null;
  if (distance > PHYSICS.CHAIN_HARD_LIMIT) {
    const excess = (distance - PHYSICS.CHAIN_HARD_LIMIT) * 0.85;
    _posFixA.copy(posA).addScaledVector(_dir, excess * weightA);
    _posFixB.copy(posB).addScaledVector(_dir, -excess * weightB);
    positionFixA = _posFixA;
    positionFixB = _posFixB;
  }

  const tension = THREE.MathUtils.clamp(0.30 + cushionFactor * 0.30 + (stretch / 1.1) * 0.40, 0.30, 1.0);

  return {
    distance,
    tension: hoistingBy ? Math.max(0.7, tension) : tension,
    deltaVelA: _deltaVelA,
    deltaVelB: _deltaVelB,
    positionFixA,
    positionFixB,
    hoistingBy,
    danglingA,
    danglingB,
  };
}
