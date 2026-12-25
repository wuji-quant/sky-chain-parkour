import * as THREE from 'three';
import { PHYSICS } from './constants';
import { ChainSegmentRuntime } from '../store/gameStore';

export interface PartyMemberChainInput {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  grounded: boolean;
  wantWinch: boolean; // Holding F / Right-Click (or AI rescuing a dangling neighbor)
}

export interface PartyChainSolveOutput {
  deltaVels: THREE.Vector3[];
  posFixes: (THREE.Vector3 | null)[];
  danglingFlags: boolean[];
  bracingFlags: boolean[];
  maxDistance: number;
  minEffectiveLength: number;
  maxTension: number;
  anyDangling: boolean;
  activeWinching: boolean;
  hoistingBy: number | null;
}

const _dir = new THREE.Vector3();
const _relVel = new THREE.Vector3();

// Reusable per-member scratch arrays (zero GC allocations at 60Hz)
const _deltaVels = Array.from({ length: PHYSICS.MAX_PARTY_SIZE }, () => new THREE.Vector3());
const _posFixes = Array.from({ length: PHYSICS.MAX_PARTY_SIZE }, () => new THREE.Vector3());
const _workPos = Array.from({ length: PHYSICS.MAX_PARTY_SIZE }, () => new THREE.Vector3());
const _workVel = Array.from({ length: PHYSICS.MAX_PARTY_SIZE }, () => new THREE.Vector3());

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Multi-Member Iterative Chain Constraint & Active Winch Solver (supports 1..4 chained travelers).
 *
 * Key physics guarantees:
 * 1. Realistic cumulative weight transfer: more dangling members pull noticeably harder on standing anchors,
 *    while preserving a fair 1.5–2s reaction window before dragging anyone off a ledge.
 * 2. Active Winch Pulling (Hold F / Right Mouse Button):
 *    - Grounded anchor enters braced stance (dramatically lowering anchor tug weight to 0.06).
 *    - Smoothly shortens the segment's `effectiveLength` toward 1.65m and applies steady upward + inward traction
 *      so dangling teammates lift smoothly back onto the platform edge without slingshot explosions.
 * 3. Multi-iteration Gauss-Seidel velocity relaxation + hard clamp prevents 4-player jitter or physics blowups.
 */
export function solvePartyChainConstraints(
  members: PartyMemberChainInput[],
  segments: ChainSegmentRuntime[],
  dt: number
): PartyChainSolveOutput {
  const n = members.length;
  const safeDt = Math.min(dt, 0.04);

  const danglingFlags = new Array<boolean>(n).fill(false);
  const bracingFlags = new Array<boolean>(n).fill(false);
  const posFixOut: (THREE.Vector3 | null)[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    _deltaVels[i].set(0, 0, 0);
    _workPos[i].copy(members[i].pos);
    _workVel[i].copy(members[i].vel);
  }

  if (n <= 1) {
    return {
      deltaVels: _deltaVels.slice(0, n),
      posFixes: posFixOut,
      danglingFlags,
      bracingFlags,
      maxDistance: 0,
      minEffectiveLength: PHYSICS.CHAIN_MAX_LENGTH,
      maxTension: 0,
      anyDangling: false,
      activeWinching: false,
      hoistingBy: null,
    };
  }

  // Count how many members are currently airborne & below any grounded teammate (cumulative weight feel!)
  let highestGroundedY = -9999;
  let groundedCount = 0;
  for (let i = 0; i < n; i++) {
    if (members[i].grounded) {
      groundedCount++;
      if (members[i].pos.y > highestGroundedY) highestGroundedY = members[i].pos.y;
    }
  }

  let danglingCount = 0;
  for (let i = 0; i < n; i++) {
    if (!members[i].grounded && groundedCount > 0 && members[i].pos.y < highestGroundedY - 0.85) {
      danglingFlags[i] = true;
      danglingCount++;
    }
  }

  // 1. Update each segment's effectiveLength (active winch shortening vs smooth slack recovery)
  let activeWinching = false;
  let hoistingBy: number | null = null;
  let maxDistance = 0;
  let minEffectiveLength: number = PHYSICS.CHAIN_MAX_LENGTH;
  let maxTension = 0;

  for (let s = 0; s < n - 1; s++) {
    const seg = segments[s];
    const a = members[s];
    const b = members[s + 1];
    const dist = a.pos.distanceTo(b.pos);
    seg.distance = dist;
    if (dist > maxDistance) maxDistance = dist;

    // Determine if either grounded endpoint is actively winching an airborne/lower teammate
    let wincher: number | null = null;
    if (a.grounded && a.wantWinch && (!b.grounded || b.pos.y < a.pos.y - 0.55) && dist > 1.5) {
      wincher = s;
      bracingFlags[s] = true;
    } else if (b.grounded && b.wantWinch && (!a.grounded || a.pos.y < b.pos.y - 0.55) && dist > 1.5) {
      wincher = s + 1;
      bracingFlags[s + 1] = true;
    } else if (a.grounded && a.wantWinch && danglingCount > 0) {
      // Holding F while grounded even when dangling teammate is 2 links away still braces anchor & reels chain!
      wincher = s;
      bracingFlags[s] = true;
    } else if (b.grounded && b.wantWinch && danglingCount > 0) {
      wincher = s + 1;
      bracingFlags[s + 1] = true;
    }

    seg.winchingBy = wincher;
    if (wincher !== null) {
      activeWinching = true;
      if (hoistingBy === null) hoistingBy = wincher;
      // Smoothly reel effective length inward (capped smoothly above minimum safe length)
      const targetLen = Math.max(PHYSICS.CHAIN_WINCH_MIN_LENGTH, Math.min(seg.effectiveLength, dist) - PHYSICS.CHAIN_WINCH_REEL_SPEED * safeDt);
      seg.effectiveLength = THREE.MathUtils.lerp(seg.effectiveLength, targetLen, 1 - Math.exp(-10 * safeDt));

      // Gentle upward + ledge-inward traction directly on the pulled non-grounded partner
      const pulledIdx = wincher === s ? s + 1 : s;
      const anchor = members[wincher];
      const pulled = members[pulledIdx];
      if (!pulled.grounded) {
        // Aim gently above anchor's chest so pulled teammate clears the cliff lip smoothly!
        const tx = anchor.pos.x;
        const ty = anchor.pos.y + 1.35;
        const tz = anchor.pos.z;
        const dx = tx - pulled.pos.x;
        const dy = ty - pulled.pos.y;
        const dz = tz - pulled.pos.z;
        const len = Math.hypot(dx, dy, dz) || 1;
        const desVx = (dx / len) * PHYSICS.CHAIN_HOIST_SPEED;
        const desVy = Math.max(3.9, (dy / len) * PHYSICS.CHAIN_HOIST_SPEED * 1.18);
        const desVz = (dz / len) * PHYSICS.CHAIN_HOIST_SPEED;
        const blend = 1 - Math.exp(-6.8 * safeDt);
        const dvx = (desVx - _workVel[pulledIdx].x) * blend;
        const dvy = (desVy - _workVel[pulledIdx].y) * blend;
        const dvz = (desVz - _workVel[pulledIdx].z) * blend;
        _workVel[pulledIdx].x += dvx;
        _workVel[pulledIdx].y += dvy;
        _workVel[pulledIdx].z += dvz;
        _deltaVels[pulledIdx].x += dvx;
        _deltaVels[pulledIdx].y += dvy;
        _deltaVels[pulledIdx].z += dvz;
      }
    } else {
      // Smoothly relax chain length back to full 5.0m when winch key released
      seg.effectiveLength = Math.min(
        PHYSICS.CHAIN_MAX_LENGTH,
        seg.effectiveLength + PHYSICS.CHAIN_WINCH_RELAX_SPEED * safeDt
      );
    }

    if (seg.effectiveLength < minEffectiveLength) {
      minEffectiveLength = seg.effectiveLength;
    }
  }

  // 2. Four Gauss-Seidel iterations across all chain links for rock-solid 4-player tension stability
  const ITERATIONS = 4;
  // Extra dangling bodies amplify pull weight on unbraced standing anchors realistically (while braced anchors hold firm!)
  const unbracedAnchorWeight = THREE.MathUtils.clamp(0.14 + Math.max(0, danglingCount - 1) * 0.11, 0.14, 0.38);

  for (let iter = 0; iter < ITERATIONS; iter++) {
    for (let s = 0; s < n - 1; s++) {
      const seg = segments[s];
      const iA = s;
      const iB = s + 1;

      _dir.subVectors(_workPos[iB], _workPos[iA]);
      const dist = _dir.length();
      if (dist < 1e-4) continue;
      _dir.multiplyScalar(1 / dist);

      const maxLen = seg.effectiveLength;
      // Zero chain drag while slack! Only engage elastic constraint strictly as chain reaches taut length.
      const softStart = seg.winchingBy !== null ? Math.max(1.2, maxLen - 0.16) : Math.max(1.2, maxLen - 0.08);

      if (dist <= softStart) {
        if (iter === 0) {
          const softT = THREE.MathUtils.clamp((dist - (maxLen - 1.4)) / 1.32, 0, 0.28);
          seg.tension = seg.winchingBy !== null ? Math.max(0.68, softT) : softT;
          if (seg.tension > maxTension) maxTension = seg.tension;
        }
        continue;
      }

      const gA = members[iA].grounded;
      const gB = members[iB].grounded;
      const bA = bracingFlags[iA];
      const bB = bracingFlags[iB];

      let wA = 0.5;
      let wB = 0.5;
      if (gA && !gB) {
        wA = bA ? 0.05 : unbracedAnchorWeight;
        wB = 1.0 - wA;
      } else if (!gA && gB) {
        wB = bB ? 0.05 : unbracedAnchorWeight;
        wA = 1.0 - wB;
      } else if (bA && !bB) {
        wA = 0.18;
        wB = 0.82;
      } else if (bB && !bA) {
        wB = 0.18;
        wA = 0.82;
      }

      _relVel.subVectors(_workVel[iB], _workVel[iA]);
      const sepSpeed = _relVel.dot(_dir);

      const cushion = smoothstep(softStart, maxLen + 0.12, dist);
      const stretch = Math.max(0, dist - maxLen);

      const springStep = (stretch * PHYSICS.CHAIN_SPRING_K * safeDt) / ITERATIONS;
      const dampStep =
        sepSpeed > 0
          ? (sepSpeed * cushion * Math.min(0.88, PHYSICS.CHAIN_DAMPING_K * safeDt * 1.45)) / ITERATIONS
          : 0;

      // Clamped impulse per iteration prevents sudden launches even if 3 teammates fall together
      const impulse = Math.min(springStep + dampStep, 3.2);

      const dAx = _dir.x * impulse * wA;
      const dAy = _dir.y * impulse * wA;
      const dAz = _dir.z * impulse * wA;
      const dBx = -_dir.x * impulse * wB;
      const dBy = -_dir.y * impulse * wB;
      const dBz = -_dir.z * impulse * wB;

      _workVel[iA].x += dAx;
      _workVel[iA].y += dAy;
      _workVel[iA].z += dAz;
      _workVel[iB].x += dBx;
      _workVel[iB].y += dBy;
      _workVel[iB].z += dBz;

      _deltaVels[iA].x += dAx;
      _deltaVels[iA].y += dAy;
      _deltaVels[iA].z += dAz;
      _deltaVels[iB].x += dBx;
      _deltaVels[iB].y += dBy;
      _deltaVels[iB].z += dBz;

      // Smooth vertical pendulum arrest when a hanging player hits the bottom of the chain
      if (iter === 0 && dist >= maxLen - 0.06) {
        if (gA && !gB && _workPos[iB].y < _workPos[iA].y - 1.05 && _workVel[iB].y < -0.6) {
          const arrest = Math.min(-_workVel[iB].y * 0.56, 4.6);
          _workVel[iB].y += arrest;
          _deltaVels[iB].y += arrest;
        } else if (gB && !gA && _workPos[iA].y < _workPos[iB].y - 1.05 && _workVel[iA].y < -0.6) {
          const arrest = Math.min(-_workVel[iA].y * 0.56, 4.6);
          _workVel[iA].y += arrest;
          _deltaVels[iA].y += arrest;
        }

        // Update link tension readout
        const tVal = THREE.MathUtils.clamp(0.30 + cushion * 0.30 + (stretch / 1.1) * 0.40, 0.30, 1.0);
        seg.tension = seg.winchingBy !== null ? Math.max(0.72, tVal) : tVal;
        if (seg.tension > maxTension) maxTension = seg.tension;
      }

      // Hard geometric safety clamp past CHAIN_HARD_LIMIT (6.45m)
      if (iter === ITERATIONS - 1 && dist > PHYSICS.CHAIN_HARD_LIMIT) {
        const excess = (dist - PHYSICS.CHAIN_HARD_LIMIT) * 0.85;
        _workPos[iA].addScaledVector(_dir, excess * wA);
        _workPos[iB].addScaledVector(_dir, -excess * wB);
        _posFixes[iA].copy(_workPos[iA]);
        _posFixes[iB].copy(_workPos[iB]);
        posFixOut[iA] = _posFixes[iA];
        posFixOut[iB] = _posFixes[iB];
      }
    }
  }

  return {
    deltaVels: _deltaVels.slice(0, n),
    posFixes: posFixOut,
    danglingFlags,
    bracingFlags,
    maxDistance,
    minEffectiveLength,
    maxTension,
    anyDangling: danglingCount > 0,
    activeWinching,
    hoistingBy,
  };
}
