import * as THREE from 'three';
import { PHYSICS } from './constants';
import type { ChainSegmentRuntime } from '../store/gameStore';
import type { ChainSegmentSnapshot } from '../network/syncProtocol';

export interface PartyMemberChainInput {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  grounded: boolean;
  stale?: boolean;
  winchTarget?: number;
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
 * Solve adjacent links in party order. Only the host integrates online winch
 * length. Each machine applies the resulting correction to its own body.
 */
export function solvePartyChainConstraints(
  members: PartyMemberChainInput[],
  segments: ChainSegmentRuntime[],
  dt: number,
  // Guests use the host's segment lengths and winch decisions. An empty
  // snapshot disables active winching while waiting for a fresh host update.
  hostSegments?: readonly ChainSegmentSnapshot[],
): PartyChainSolveOutput {
  const n = members.length;
  const safeDt = Math.min(dt, 0.04);
  // Bound velocity impulses more tightly than the reel clock at low FPS.
  const reelDt = Math.min(dt, 0.1);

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
    if (!members[i].stale && members[i].grounded) {
      groundedCount++;
      if (members[i].pos.y > highestGroundedY) highestGroundedY = members[i].pos.y;
    }
  }

  let danglingCount = 0;
  for (let i = 0; i < n; i++) {
    if (!members[i].stale && !members[i].grounded && groundedCount > 0 && members[i].pos.y < highestGroundedY - 0.85) {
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
    if (a.stale || b.stale) {
      seg.distance = 0;
      seg.effectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
      seg.tension = 0;
      seg.winchingBy = null;
      continue;
    }
    const dist = a.pos.distanceTo(b.pos);
    seg.distance = dist;
    if (dist > maxDistance) maxDistance = dist;

    const host = hostSegments?.[s];
    const requestedByA = hostSegments
      ? host?.winchingBy === s
      : a.wantWinch && (a.winchTarget === undefined || a.winchTarget === s + 1);
    const requestedByB = hostSegments
      ? host?.winchingBy === s + 1
      : b.wantWinch && (b.winchTarget === undefined || b.winchTarget === s);

    // Start only for an airborne partner below the anchor. Continue through
    // the lip so the partner can mantle, but never hoist a grounded player.
    const wasA = seg.winchingBy === s || host?.winchingBy === s;
    const wasB = seg.winchingBy === s + 1 || host?.winchingBy === s + 1;
    let wincher: number | null = null;
    if (requestedByA && a.grounded && !b.grounded && b.pos.y < a.pos.y + (wasA ? 0.45 : -0.55)) {
      wincher = s;
    } else if (requestedByB && b.grounded && !a.grounded && a.pos.y < b.pos.y + (wasB ? 0.45 : -0.55)) {
      wincher = s + 1;
    }

    seg.winchingBy = wincher;
    // Integrate exactly once per frame. Lerp of a speed * dt target would
    // multiply by dt twice and make faster displays reel in more slowly.
    if (host) {
      seg.effectiveLength = THREE.MathUtils.clamp(host.effectiveLength, PHYSICS.CHAIN_WINCH_MIN_LENGTH, PHYSICS.CHAIN_MAX_LENGTH);
    } else if (wincher !== null) {
      seg.effectiveLength = Math.max(PHYSICS.CHAIN_WINCH_MIN_LENGTH, seg.effectiveLength - PHYSICS.CHAIN_WINCH_REEL_SPEED * reelDt);
    } else {
      seg.effectiveLength = Math.min(PHYSICS.CHAIN_MAX_LENGTH, seg.effectiveLength + PHYSICS.CHAIN_WINCH_RELAX_SPEED * reelDt);
    }
    if (wincher !== null) {
      bracingFlags[wincher] = true;
      activeWinching = true;
      if (hoistingBy === null) hoistingBy = wincher;

      // Apply upward and inward traction once, in the solver.
      const pulledIdx = wincher === s ? s + 1 : s;
      const anchor = members[wincher];
      const pulled = members[pulledIdx];
      const dx = anchor.pos.x - pulled.pos.x;
      const dy = anchor.pos.y + 1.35 - pulled.pos.y;
      const dz = anchor.pos.z - pulled.pos.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const speed = PHYSICS.CHAIN_HOIST_SPEED;
      const blend = 1 - Math.exp(-6.8 * safeDt);
      const vel = _workVel[pulledIdx];
      const dvx = ((dx / len) * speed - vel.x) * blend;
      const dvy = (Math.max(3.9, (dy / len) * speed * 1.18) - vel.y) * blend;
      const dvz = ((dz / len) * speed - vel.z) * blend;
      vel.x += dvx;
      vel.y += dvy;
      vel.z += dvz;
      _deltaVels[pulledIdx].x += dvx;
      _deltaVels[pulledIdx].y += dvy;
      _deltaVels[pulledIdx].z += dvz;
    }

    if (seg.effectiveLength < minEffectiveLength) {
      minEffectiveLength = seg.effectiveLength;
    }
  }

  // 2. Redistribute tension across the chain using Gauss-Seidel iterations.
  const ITERATIONS = 4;
  // Extra dangling bodies amplify pull weight on unbraced standing anchors realistically (while braced anchors hold firm!)
  const unbracedAnchorWeight = THREE.MathUtils.clamp(0.14 + Math.max(0, danglingCount - 1) * 0.11, 0.14, 0.38);

  for (let iter = 0; iter < ITERATIONS; iter++) {
    for (let s = 0; s < n - 1; s++) {
      const seg = segments[s];
      const iA = s;
      const iB = s + 1;
      if (members[iA].stale || members[iB].stale) continue;

      _dir.subVectors(_workPos[iB], _workPos[iA]);
      const dist = _dir.length();
      if (dist < 1e-4) {
        if (iter === 0) seg.tension = 0;
        continue;
      }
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
      if (iter === 0) {
        const arrestFraction = 1 - Math.pow(0.44, safeDt * 60);
        if (gA && !gB && _workPos[iB].y < _workPos[iA].y - 1.05 && _workVel[iB].y < -0.6) {
          const arrest = Math.min(-_workVel[iB].y * arrestFraction, 4.6 * safeDt * 60);
          _workVel[iB].y += arrest;
          _deltaVels[iB].y += arrest;
        } else if (gB && !gA && _workPos[iA].y < _workPos[iB].y - 1.05 && _workVel[iA].y < -0.6) {
          const arrest = Math.min(-_workVel[iA].y * arrestFraction, 4.6 * safeDt * 60);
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
        const excess = (dist - PHYSICS.CHAIN_HARD_LIMIT) * (1 - Math.pow(0.15, safeDt * 60));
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
