import * as THREE from 'three';
import { PHYSICS } from './constants.ts';
import type { ChainSegmentRuntime } from '../store/gameStore';
import type { ChainSegmentSnapshot } from '../network/syncProtocol';

export interface PartyMemberChainInput {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  grounded: boolean;
  contactNormal?: THREE.Vector3; // Active ground/slope normal so tension NEVER drives a player INTO geometry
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
  const denom = Math.max(1e-5, edge1 - edge0);
  const t = THREE.MathUtils.clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Strips any velocity delta component that would press a grounded/touching player
 * INTO the supporting floor, ramp, or wall along `-normal`.
 */
function guardAgainstSurfacePenetration(dv: THREE.Vector3, member: PartyMemberChainInput): void {
  const n = member.contactNormal;
  if (!member.grounded || !n) return;
  const dot = dv.x * n.x + dv.y * n.y + dv.z * n.z;
  if (dot < 0) {
    dv.x -= n.x * dot;
    dv.y -= n.y * dot;
    dv.z -= n.z * dot;
  }
}

/**
 * Clamps the total velocity change vector magnitude so a single frame can never slingshot
 * players or slam them violently into nearby walls/ledges.
 */
function clampVecMagnitude(v: THREE.Vector3, maxMag: number): void {
  const sq = v.lengthSq();
  if (sq > maxMag * maxMag) {
    v.multiplyScalar(maxMag / Math.sqrt(sq));
  }
}

/**
 * Smooth Damped Distance Constraint + Normal Velocity Projection (PBD):
 * 1. Grace Window (`graceActive=true`): Zero physical pull/clamp right after spawn/respawn so peers settle safely!
 * 2. Slack Zone (`dist <= restLength`): Strictly ZERO drag on solo jumps or bunny-hops.
 * 3. Elastic Transition (`restLength < dist <= effectiveLength`): Gentle progressive quadratic pull + light damping.
 * 4. Taut Limit (`dist > effectiveLength`): Normal velocity projection eliminates separating speed smoothly,
 *    with bounded positional restoration & contact-normal anti-penetration guard!
 *
 * Host integrates online winch length; guests consume host `ChainSegmentSnapshot` identically.
 */
export function solvePartyChainConstraints(
  members: PartyMemberChainInput[],
  segments: ChainSegmentRuntime[],
  dt: number,
  hostSegments?: readonly ChainSegmentSnapshot[],
  graceActive = false
): PartyChainSolveOutput {
  const n = members.length;
  const safeDt = Math.min(Math.max(dt, 0.001), 0.04);
  // Bound velocity impulses more tightly than the reel clock at low FPS.
  const reelDt = Math.min(Math.max(dt, 0.001), 0.1);

  const danglingFlags = new Array<boolean>(n).fill(false);
  const bracingFlags = new Array<boolean>(n).fill(false);
  const posFixOut: (THREE.Vector3 | null)[] = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    _deltaVels[i].set(0, 0, 0);
    _workPos[i].copy(members[i].pos);
    _workVel[i].copy(members[i].vel);
  }

  if (n <= 1 || graceActive) {
    let maxDist = 0;
    if (graceActive && n > 1) {
      for (let s = 0; s < n - 1; s++) {
        const seg = segments[s];
        const a = members[s];
        const b = members[s + 1];
        seg.distance = a.stale || b.stale ? 0 : a.pos.distanceTo(b.pos);
        seg.effectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
        seg.tension = 0;
        seg.winchingBy = null;
        if (seg.distance > maxDist) maxDist = seg.distance;
      }
    }
    return {
      deltaVels: _deltaVels.slice(0, n),
      posFixes: posFixOut,
      danglingFlags,
      bracingFlags,
      maxDistance: maxDist,
      minEffectiveLength: PHYSICS.CHAIN_MAX_LENGTH,
      maxTension: 0,
      anyDangling: false,
      activeWinching: false,
      hoistingBy: null,
    };
  }

  // Count how many members are currently airborne & below any grounded teammate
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

    // Start only for an airborne partner below the anchor; continue slightly past the lip to assist mantle.
    const wasA = seg.winchingBy === s || host?.winchingBy === s;
    const wasB = seg.winchingBy === s + 1 || host?.winchingBy === s + 1;
    let wincher: number | null = null;
    if (requestedByA && a.grounded && !b.grounded && b.pos.y < a.pos.y + (wasA ? 0.45 : -0.55)) {
      wincher = s;
    } else if (requestedByB && b.grounded && !a.grounded && a.pos.y < b.pos.y + (wasB ? 0.45 : -0.55)) {
      wincher = s + 1;
    }

    seg.winchingBy = wincher;
    if (host) {
      seg.effectiveLength = THREE.MathUtils.clamp(
        host.effectiveLength,
        PHYSICS.CHAIN_WINCH_MIN_LENGTH,
        PHYSICS.CHAIN_MAX_LENGTH
      );
    } else if (wincher !== null) {
      seg.effectiveLength = Math.max(
        PHYSICS.CHAIN_WINCH_MIN_LENGTH,
        seg.effectiveLength - PHYSICS.CHAIN_WINCH_REEL_SPEED * reelDt
      );
    } else {
      seg.effectiveLength = Math.min(
        PHYSICS.CHAIN_MAX_LENGTH,
        seg.effectiveLength + PHYSICS.CHAIN_WINCH_RELAX_SPEED * reelDt
      );
    }

    if (wincher !== null) {
      bracingFlags[wincher] = true;
      activeWinching = true;
      if (hoistingBy === null) hoistingBy = wincher;

      const pulledIdx = wincher === s ? s + 1 : s;
      const anchor = members[wincher];
      const pulled = members[pulledIdx];
      const dx = anchor.pos.x - pulled.pos.x;
      const dy = anchor.pos.y + 1.35 - pulled.pos.y;
      const dz = anchor.pos.z - pulled.pos.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      const speed = PHYSICS.CHAIN_HOIST_SPEED;
      const blend = 1 - Math.exp(-6.2 * safeDt);
      const vel = _workVel[pulledIdx];
      const dvx = ((dx / len) * speed - vel.x) * blend;
      const dvy = (Math.max(3.8, (dy / len) * speed * 1.15) - vel.y) * blend;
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

  // 2. Smooth PBD damped distance constraint + normal velocity projection across 4 Gauss-Seidel passes
  const ITERATIONS = 4;
  // Grounded unbraced anchor absorbs far less jerk than airborne teammates; braced anchor holds rock-firm!
  const unbracedAnchorWeight = THREE.MathUtils.clamp(0.10 + Math.max(0, danglingCount - 1) * 0.08, 0.10, 0.28);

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
      // Slack zone strictly applies ZERO pull so solo/cooperative bunny-hops feel effortless!
      const restLen = Math.min(PHYSICS.CHAIN_REST_LENGTH, maxLen - 0.12);

      if (dist <= restLen) {
        if (iter === 0) {
          seg.tension = seg.winchingBy !== null ? 0.65 : 0;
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
        wA = 0.14;
        wB = 0.86;
      } else if (bB && !bA) {
        wA = 0.14;
        wB = 0.86;
      }

      _relVel.subVectors(_workVel[iB], _workVel[iA]);
      const sepSpeed = _relVel.dot(_dir);

      const elasticSpan = Math.max(0.12, maxLen - restLen);
      const elasticT = THREE.MathUtils.clamp((dist - restLen) / elasticSpan, 0, 1);
      const cushion = smoothstep(0, 1, elasticT);
      const stretch = Math.max(0, dist - maxLen);

      // Gentle quadratic elastic tension across [restLen .. maxLen]
      const elasticStep = (elasticT * elasticT * PHYSICS.CHAIN_MAX_ELASTIC_ACCEL * safeDt) / ITERATIONS;

      // Damped spring restoration past maxLen + normal velocity projection to kill separating speed smoothly
      const springStep =
        stretch > 0 ? (Math.min(stretch, 1.4) * PHYSICS.CHAIN_SPRING_K * safeDt) / ITERATIONS : 0;
      const dampFactor =
        stretch > 0
          ? 0.92 // At/past taut limit: project out separating velocity cleanly (zero bouncy slingshot!)
          : Math.min(0.45, cushion * PHYSICS.CHAIN_DAMPING_K * safeDt * 0.95);
      const projStep = sepSpeed > 0 ? (sepSpeed * dampFactor) / ITERATIONS : 0;

      // Soft per-iteration cap keeps multi-player pulls organic and jitter-free
      const iterImpulse = Math.min(elasticStep + springStep + projStep, 0.85);

      const dAx = _dir.x * iterImpulse * wA;
      const dAy = _dir.y * iterImpulse * wA;
      const dAz = _dir.z * iterImpulse * wA;
      const dBx = -_dir.x * iterImpulse * wB;
      const dBy = -_dir.y * iterImpulse * wB;
      const dBz = -_dir.z * iterImpulse * wB;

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

      // Smooth vertical pendulum arrest when a hanging player hits the bottom arc
      if (iter === 0) {
        const arrestFraction = 1 - Math.pow(0.48, safeDt * 60);
        if (gA && !gB && _workPos[iB].y < _workPos[iA].y - 1.05 && _workVel[iB].y < -0.6) {
          const arrest = Math.min(-_workVel[iB].y * arrestFraction, 3.8 * safeDt * 60);
          _workVel[iB].y += arrest;
          _deltaVels[iB].y += arrest;
        } else if (gB && !gA && _workPos[iA].y < _workPos[iB].y - 1.05 && _workVel[iA].y < -0.6) {
          const arrest = Math.min(-_workVel[iA].y * arrestFraction, 3.8 * safeDt * 60);
          _workVel[iA].y += arrest;
          _deltaVels[iA].y += arrest;
        }

        const tVal = THREE.MathUtils.clamp(cushion * 0.52 + (stretch / 0.95) * 0.48, 0, 1.0);
        seg.tension = seg.winchingBy !== null ? Math.max(0.72, tVal) : tVal;
        if (seg.tension > maxTension) maxTension = seg.tension;
      }

      // Bounded geometric PBD correction past CHAIN_HARD_LIMIT (5.95m) — never teleports through walls!
      if (iter === ITERATIONS - 1 && dist > PHYSICS.CHAIN_HARD_LIMIT) {
        const rawExcess = (dist - PHYSICS.CHAIN_HARD_LIMIT) * (1 - Math.pow(0.22, safeDt * 60));
        const clampedExcess = Math.min(rawExcess, 0.22); // Anti-tunneling max step per frame
        _workPos[iA].addScaledVector(_dir, clampedExcess * wA);
        _workPos[iB].addScaledVector(_dir, -clampedExcess * wB);
        _posFixes[iA].copy(_workPos[iA]);
        _posFixes[iB].copy(_workPos[iB]);
        posFixOut[iA] = _posFixes[iA];
        posFixOut[iB] = _posFixes[iB];
      }
    }
  }

  // 3. Final contact-normal anti-penetration guard + strict total impulse clamp per member
  for (let i = 0; i < n; i++) {
    guardAgainstSurfacePenetration(_deltaVels[i], members[i]);
    clampVecMagnitude(_deltaVels[i], PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME);

    // Prevent positional fix from ever shoving a grounded player downward into their supporting floor
    const fix = posFixOut[i];
    const cn = members[i].contactNormal;
    if (fix && members[i].grounded && cn) {
      const dx = fix.x - members[i].pos.x;
      const dy = fix.y - members[i].pos.y;
      const dz = fix.z - members[i].pos.z;
      const dot = dx * cn.x + dy * cn.y + dz * cn.z;
      if (dot < 0) {
        fix.x -= cn.x * dot;
        fix.y -= cn.y * dot;
        fix.z -= cn.z * dot;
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
