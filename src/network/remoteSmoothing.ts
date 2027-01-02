import * as THREE from 'three';
import type { PlayerAnimState, PlayerStateSnapshot, ServerRegion } from './syncProtocol';
import { PHYSICS } from '../physics/constants';

export const REMOTE_HISTORY_SIZE = 8;
export const REMOTE_MAX_SLOTS = PHYSICS.MAX_PARTY_SIZE;
export const ADAPTIVE_BUFFER_MIN_MS = 45;
export const ADAPTIVE_BUFFER_MAX_MS = 145;
export const MAX_DEAD_RECKONING_LEAD_MS = 160;
export const AIRBORNE_DR_GRAVITY = -14.0; // Lightweight damped vertical gravity (m/s^2) during airborne extrapolation
export const HARD_SNAP_ERROR_M = 4.5; // Only hard-snap on real teleports / checkpoint warps / respawns
export const REMOTE_POSE_STALE_MS = 900;

const TICK_MS = 1000 / 60;

export interface SmoothedPeerPose {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  grounded: boolean;
  bracing: boolean;
  animState: PlayerAnimState;
  ageMs: number;
  stale: boolean;
}

export interface RemoteSmoothingStats {
  rttMs: number | null;
  jitterMs: number;
  adaptiveBufferMs: number;
  maxStepJumpM: number;
  avgErrorM: number;
  hardSnapCount: number;
  region: ServerRegion;
  sampleCount: number;
}

interface BufferedSnapshot {
  valid: boolean;
  receivedAtMs: number;
  remoteTimeMs: number;
  tick: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  grounded: boolean;
  bracing: boolean;
  animState: PlayerAnimState;
}

interface PeerSmoothingState {
  ring: BufferedSnapshot[];
  head: number; // Next write index in [0..REMOTE_HISTORY_SIZE-1]
  count: number; // Number of valid snapshots in [0..REMOTE_HISTORY_SIZE]
  lastReceivedAtMs: number;
  lastTick: number;
  ewmaIntervalMs: number;
  ewmaJitterMs: number;
  clockOffsetMs: number;
  clockOffsetInit: boolean;
  initialized: boolean;
  dispX: number;
  dispY: number;
  dispZ: number;
  dispYaw: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wrapAnglePi(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function createEmptySnapshot(): BufferedSnapshot {
  return {
    valid: false,
    receivedAtMs: 0,
    remoteTimeMs: 0,
    tick: 0,
    px: 0,
    py: 0,
    pz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.PI,
    grounded: true,
    bracing: false,
    animState: 'idle',
  };
}

function createPeerState(): PeerSmoothingState {
  return {
    ring: Array.from({ length: REMOTE_HISTORY_SIZE }, createEmptySnapshot),
    head: 0,
    count: 0,
    lastReceivedAtMs: -Infinity,
    lastTick: -1,
    ewmaIntervalMs: 50,
    ewmaJitterMs: 0,
    clockOffsetMs: 0,
    clockOffsetInit: false,
    initialized: false,
    dispX: 0,
    dispY: 0,
    dispZ: 0,
    dispYaw: Math.PI,
  };
}

/**
 * Computes the adaptive jitter buffer horizon in milliseconds:
 * `clamp(45 + 1.5 * ewmaJitterMs, 45, 145)`
 */
export function computeAdaptiveBufferMs(ewmaJitterMs: number): number {
  const safeJitter = Number.isFinite(ewmaJitterMs) && ewmaJitterMs > 0 ? ewmaJitterMs : 0;
  return clamp(ADAPTIVE_BUFFER_MIN_MS + 1.5 * safeJitter, ADAPTIVE_BUFFER_MIN_MS, ADAPTIVE_BUFFER_MAX_MS);
}

/**
 * High-latency slack deadzone for classic online chain co-op:
 * Scales smoothly from `+0.12m` at 60ms RTT up to `+0.26m` at 180ms RTT
 * (ramps cleanly from 0m at 40ms LAN so low-latency LAN feels 100% raw).
 */
export function computeChainSlackDeadzone(rttMs: number | null): number {
  if (rttMs === null || !Number.isFinite(rttMs) || rttMs <= 40) return 0;
  if (rttMs < 60) {
    return 0.12 * ((rttMs - 40) / 20);
  }
  const t = clamp((rttMs - 60) / 120, 0, 1);
  return 0.12 + 0.14 * t;
}

/**
 * Normalized high-latency damping weight in `[0..1]` over RTT `[50..180ms]`.
 */
export function computeHighLatencyFactor(rttMs: number | null): number {
  if (rttMs === null || !Number.isFinite(rttMs) || rttMs <= 50) return 0;
  return clamp((rttMs - 50) / 130, 0, 1);
}

/**
 * Applies the high-latency radial slack deadzone to a remote peer's solver input position
 * (ONLY past `restLength` and ONLY when neither side is actively winching/dangling).
 * Writes into pre-allocated `outPos` with zero heap allocations.
 */
export function applyChainSlackDeadzoneToRemotePos(
  localPos: THREE.Vector3,
  remotePos: THREE.Vector3,
  outPos: THREE.Vector3,
  restLength: number,
  deadzoneM: number
): void {
  outPos.copy(remotePos);
  if (deadzoneM <= 1e-4) return;
  const dx = remotePos.x - localPos.x;
  const dy = remotePos.y - localPos.y;
  const dz = remotePos.z - localPos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= restLength || dist < 1e-4) return;
  const shrink = Math.min(deadzoneM, dist - restLength);
  const scale = (dist - shrink) / dist;
  outPos.set(localPos.x + dx * scale, localPos.y + dy * scale, localPos.z + dz * scale);
}

/**
 * Critically-damped high-latency chain impulse filter for the local player.
 * Eliminates non-winching remote jitter spasms & accidental narrow-ledge pull-offs at 80-180ms RTT,
 * while bypassing 100% immediately during intentional co-op winching (F/E/RMB) or dangling rescue.
 */
export class HighLatencyChainDamper {
  private prevDvX = 0;
  private prevDvY = 0;
  private prevDvZ = 0;

  reset(): void {
    this.prevDvX = 0;
    this.prevDvY = 0;
    this.prevDvZ = 0;
  }

  filterLocalDeltaVel(
    dv: THREE.Vector3,
    opts: {
      rttMs: number | null;
      dt: number;
      localGrounded: boolean;
      maxTension: number;
      activeWinching: boolean;
      anyDangling: boolean;
    }
  ): void {
    if (opts.activeWinching || opts.anyDangling) {
      this.reset();
      return;
    }
    const rttFactor = computeHighLatencyFactor(opts.rttMs);
    if (rttFactor <= 0) {
      this.reset();
      return;
    }

    const safeDt = clamp(opts.dt, 0.001, 0.05);
    const magSq = dv.x * dv.x + dv.y * dv.y + dv.z * dv.z;
    if (magSq < 1e-8) {
      const decay = Math.exp(-24 * safeDt);
      this.prevDvX *= decay;
      this.prevDvY *= decay;
      this.prevDvZ *= decay;
      return;
    }

    // Suppress tiny horizontal micro-jitter when standing on narrow ledges below taut pull
    if (opts.localGrounded && opts.maxTension < 0.55) {
      const dvH = Math.hypot(dv.x, dv.z);
      const microFloor = 0.05 + 0.08 * rttFactor;
      if (dvH < microFloor) {
        dv.x *= 0.25;
        dv.z *= 0.25;
      }
    }

    // Critically-damped exponential impulse smoothing (faster at low RTT, softer at 120-180ms RTT)
    const omega = 26.0 - 14.0 * rttFactor;
    const alpha = 1 - Math.exp(-omega * safeDt);
    this.prevDvX += (dv.x - this.prevDvX) * alpha;
    this.prevDvY += (dv.y - this.prevDvY) * alpha;
    this.prevDvZ += (dv.z - this.prevDvZ) * alpha;

    dv.set(this.prevDvX, this.prevDvY, this.prevDvZ);

    // Latency-scaled impulse cap prevents tug-of-war spikes on narrow platforms
    const maxCap = opts.localGrounded
      ? PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME - 1.25 * rttFactor
      : PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME - 0.75 * rttFactor;
    const filteredMagSq = dv.x * dv.x + dv.y * dv.y + dv.z * dv.z;
    if (filteredMagSq > maxCap * maxCap) {
      const scale = maxCap / Math.sqrt(filteredMagSq);
      dv.multiplyScalar(scale);
      this.prevDvX = dv.x;
      this.prevDvY = dv.y;
      this.prevDvZ = dv.z;
    }
  }

  clampLocalPosFix(
    curPos: THREE.Vector3,
    fix: THREE.Vector3,
    opts: {
      rttMs: number | null;
      localGrounded: boolean;
      activeWinching: boolean;
      anyDangling: boolean;
    }
  ): void {
    if (opts.activeWinching || opts.anyDangling || !opts.localGrounded) return;
    const rttFactor = computeHighLatencyFactor(opts.rttMs);
    if (rttFactor <= 0) return;

    const dx = fix.x - curPos.x;
    const dz = fix.z - curPos.z;
    const hDist = Math.hypot(dx, dz);
    const maxHorizStep = 0.16 - 0.08 * rttFactor;
    if (hDist > maxHorizStep && hDist > 1e-5) {
      const s = maxHorizStep / hDist;
      fix.x = curPos.x + dx * s;
      fix.z = curPos.z + dz * s;
    }
  }
}

/**
 * Reusable zero-allocation output struct factory for 60Hz useFrame consumers.
 */
export function createSmoothedPeerPose(): SmoothedPeerPose {
  return {
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.PI,
    grounded: true,
    bracing: false,
    animState: 'idle',
    ageMs: 0,
    stale: true,
  };
}

/**
 * Adaptive Jitter Buffer + Velocity Forward Prediction (Dead Reckoning) + Exponential Smoothing
 * designed for 80-160ms RTT (gracefully covering 20ms LAN through 250ms mobile networks).
 * Zero per-frame heap allocations inside 60Hz loops!
 */
export class RemotePeerSmoother {
  private readonly peers: PeerSmoothingState[];
  private sampleCount = 0;
  private errorSumM = 0;
  private maxStepJumpM = 0;
  private lastAdaptiveBufferMs = ADAPTIVE_BUFFER_MIN_MS;
  private lastEwmaJitterMs = 0;
  private hardSnapCount = 0;

  constructor(maxSlots = REMOTE_MAX_SLOTS) {
    this.peers = Array.from({ length: maxSlots }, createPeerState);
  }

  private getSnapshotAtChrono(peer: PeerSmoothingState, chronoIndex: number): BufferedSnapshot {
    const oldest = (peer.head - peer.count + REMOTE_HISTORY_SIZE) % REMOTE_HISTORY_SIZE;
    return peer.ring[(oldest + chronoIndex) % REMOTE_HISTORY_SIZE];
  }

  private getLatestSnapshot(peer: PeerSmoothingState): BufferedSnapshot | null {
    if (peer.count === 0) return null;
    const latestIdx = (peer.head - 1 + REMOTE_HISTORY_SIZE) % REMOTE_HISTORY_SIZE;
    return peer.ring[latestIdx];
  }

  /**
   * Clears snapshot ring buffers for all peers (e.g. on team respawn/warp) while keeping
   * session-level jitter diagnostics intact so intentional warps don't trigger false hard snaps.
   */
  resetBuffers(): void {
    for (let i = 0; i < this.peers.length; i++) {
      this.resetPeer(i);
    }
  }

  resetPeer(slot: number): void {
    const peer = this.peers[slot];
    if (!peer) return;
    peer.head = 0;
    peer.count = 0;
    peer.lastReceivedAtMs = -Infinity;
    peer.lastTick = -1;
    peer.clockOffsetInit = false;
    peer.initialized = false;
    for (let i = 0; i < REMOTE_HISTORY_SIZE; i++) {
      peer.ring[i].valid = false;
    }
  }

  /**
   * Full session reset (new round / returning to menu).
   */
  resetSession(): void {
    for (let i = 0; i < this.peers.length; i++) {
      const p = this.peers[i];
      this.resetPeer(i);
      p.ewmaIntervalMs = 50;
      p.ewmaJitterMs = 0;
    }
    this.sampleCount = 0;
    this.errorSumM = 0;
    this.maxStepJumpM = 0;
    this.lastAdaptiveBufferMs = ADAPTIVE_BUFFER_MIN_MS;
    this.lastEwmaJitterMs = 0;
    this.hardSnapCount = 0;
  }

  /**
   * Ingests a remote snapshot into the slot's 8-entry ring buffer and updates
   * dynamic inter-arrival jitter estimation (zero heap allocations).
   */
  pushSnapshot(slot: number, snapshot: PlayerStateSnapshot, receivedAtMs: number): void {
    const peer = this.peers[slot];
    if (!peer) return;

    const latest = this.getLatestSnapshot(peer);
    if (latest) {
      // Drop out-of-order / duplicate packets unless the sender's tick reset cleanly
      if (snapshot.tick === latest.tick && receivedAtMs - latest.receivedAtMs < 200) {
        return;
      }
      if (
        snapshot.tick < latest.tick &&
        latest.tick - snapshot.tick < 120 &&
        receivedAtMs - latest.receivedAtMs < 600
      ) {
        return;
      }
    }

    const hasPrev = latest !== null && Number.isFinite(peer.lastReceivedAtMs);
    const arrivalDeltaMs = hasPrev ? receivedAtMs - peer.lastReceivedAtMs : 0;
    const tickDelta = hasPrev ? snapshot.tick - peer.lastTick : 0;
    const tickTimeMs = snapshot.tick * TICK_MS;

    // Update RFC 3550-style inter-arrival jitter estimator on continuous packet streams
    if (hasPrev && arrivalDeltaMs > 0 && arrivalDeltaMs < 400) {
      const expectedMs = tickDelta > 0 && tickDelta < 24 ? tickDelta * TICK_MS : peer.ewmaIntervalMs;
      peer.ewmaIntervalMs += 0.15 * (arrivalDeltaMs - peer.ewmaIntervalMs);
      const jitterSample = Math.abs(arrivalDeltaMs - expectedMs);
      if (peer.count <= 1 && peer.ewmaJitterMs === 0) {
        peer.ewmaJitterMs = Math.min(35, jitterSample * 0.65);
      } else {
        peer.ewmaJitterMs += 0.18 * (jitterSample - peer.ewmaJitterMs);
      }
    }

    // Track remote->local minimum-latency clock offset so jitter spikes don't distort playback speed
    const offsetSample = receivedAtMs - tickTimeMs;
    if (!peer.clockOffsetInit || !hasPrev || arrivalDeltaMs > 1200 || Math.abs(offsetSample - peer.clockOffsetMs) > 450) {
      peer.clockOffsetMs = offsetSample;
      peer.clockOffsetInit = true;
    } else if (offsetSample < peer.clockOffsetMs) {
      // Lower latency floor observed -> converge faster
      peer.clockOffsetMs += 0.25 * (offsetSample - peer.clockOffsetMs);
    } else {
      // Delayed packet -> track gently so jitter spikes don't warp timeline
      peer.clockOffsetMs += 0.04 * (offsetSample - peer.clockOffsetMs);
    }

    let remoteTimeMs = tickTimeMs + peer.clockOffsetMs;
    if (latest && remoteTimeMs <= latest.remoteTimeMs) {
      const fallbackStep = tickDelta > 0 && tickDelta < 24 ? tickDelta * TICK_MS : Math.max(4, arrivalDeltaMs * 0.5);
      remoteTimeMs = latest.remoteTimeMs + Math.max(1, fallbackStep);
    }

    const dst = peer.ring[peer.head];
    dst.valid = true;
    dst.receivedAtMs = receivedAtMs;
    dst.remoteTimeMs = remoteTimeMs;
    dst.tick = snapshot.tick;
    dst.px = snapshot.position.x;
    dst.py = snapshot.position.y;
    dst.pz = snapshot.position.z;
    dst.vx = snapshot.velocity.x;
    dst.vy = snapshot.velocity.y;
    dst.vz = snapshot.velocity.z;
    dst.yaw = snapshot.yaw;
    dst.grounded = snapshot.grounded;
    dst.bracing = snapshot.bracing;
    dst.animState = snapshot.animState;

    peer.head = (peer.head + 1) % REMOTE_HISTORY_SIZE;
    if (peer.count < REMOTE_HISTORY_SIZE) peer.count += 1;
    peer.lastReceivedAtMs = receivedAtMs;
    peer.lastTick = snapshot.tick;
  }

  hasFreshSnapshot(slot: number, nowMs: number, staleMs = REMOTE_POSE_STALE_MS): boolean {
    const peer = this.peers[slot];
    if (!peer || peer.count === 0) return false;
    return nowMs - peer.lastReceivedAtMs <= staleMs;
  }

  /**
   * Evaluates the smoothed target pose for `slot` at `nowMs` into reusable `out` struct.
   * Returns `true` if a fresh pose was produced, or `false` if empty/stale.
   */
  samplePeer(
    slot: number,
    nowMs: number,
    dt: number,
    networkJitterMs: number,
    out: SmoothedPeerPose,
    staleMs = REMOTE_POSE_STALE_MS
  ): boolean {
    const peer = this.peers[slot];
    if (!peer || peer.count === 0) {
      out.stale = true;
      out.ageMs = Infinity;
      return false;
    }

    const ageMs = Math.max(0, nowMs - peer.lastReceivedAtMs);
    if (ageMs > staleMs) {
      out.stale = true;
      out.ageMs = ageMs;
      return false;
    }

    const safeDt = clamp(dt, 0.001, 0.05);
    const extJitter = Number.isFinite(networkJitterMs) && networkJitterMs > 0 ? networkJitterMs : 0;
    const effectiveJitterMs = Math.max(peer.ewmaJitterMs, extJitter);
    const adaptiveBufferMs = computeAdaptiveBufferMs(effectiveJitterMs);
    this.lastEwmaJitterMs = effectiveJitterMs;
    this.lastAdaptiveBufferMs = adaptiveBufferMs;

    const oldest = this.getSnapshotAtChrono(peer, 0);
    const latest = this.getLatestSnapshot(peer)!;
    const renderTimeMs = nowMs - adaptiveBufferMs;

    let tx = latest.px;
    let ty = latest.py;
    let tz = latest.pz;
    let tvx = latest.vx;
    let tvy = latest.vy;
    let tvz = latest.vz;
    let tyaw = latest.yaw;
    let grounded = latest.grounded;
    let bracing = latest.bracing;
    let animState: PlayerAnimState = latest.animState;

    if (peer.count >= 2 && renderTimeMs <= latest.remoteTimeMs) {
      if (renderTimeMs <= oldest.remoteTimeMs) {
        tx = oldest.px;
        ty = oldest.py;
        tz = oldest.pz;
        tvx = oldest.vx;
        tvy = oldest.vy;
        tvz = oldest.vz;
        tyaw = oldest.yaw;
        grounded = oldest.grounded;
        bracing = oldest.bracing;
        animState = oldest.animState;
      } else {
        // Find bracketing snapshots [s0, s1] in chronological order
        let s0 = oldest;
        let s1 = latest;
        for (let k = 0; k < peer.count - 1; k++) {
          const a = this.getSnapshotAtChrono(peer, k);
          const b = this.getSnapshotAtChrono(peer, k + 1);
          if (renderTimeMs >= a.remoteTimeMs && renderTimeMs <= b.remoteTimeMs) {
            s0 = a;
            s1 = b;
            break;
          }
        }

        const spanMs = Math.max(1, s1.remoteTimeMs - s0.remoteTimeMs);
        const u = clamp((renderTimeMs - s0.remoteTimeMs) / spanMs, 0, 1);
        const segDist = Math.hypot(s1.px - s0.px, s1.py - s0.py, s1.pz - s0.pz);

        if (segDist > HARD_SNAP_ERROR_M) {
          // Do not interpolate across an intentional checkpoint warp / respawn
          tx = s1.px;
          ty = s1.py;
          tz = s1.pz;
          tvx = s1.vx;
          tvy = s1.vy;
          tvz = s1.vz;
          tyaw = s1.yaw;
          grounded = s1.grounded;
          bracing = s1.bracing;
          animState = s1.animState;
        } else {
          const lx = s0.px + (s1.px - s0.px) * u;
          const ly = s0.py + (s1.py - s0.py) * u;
          const lz = s0.pz + (s1.pz - s0.pz) * u;

          if (spanMs <= 220 && segDist <= 3.5) {
            // Damped cubic Hermite blend preserves parabolic jump arcs smoothly
            const spanSec = spanMs * 0.001;
            const u2 = u * u;
            const u3 = u2 * u;
            const h00 = 2 * u3 - 3 * u2 + 1;
            const h10 = u3 - 2 * u2 + u;
            const h01 = -2 * u3 + 3 * u2;
            const h11 = u3 - u2;
            const hx = h00 * s0.px + h10 * (s0.vx * spanSec) + h01 * s1.px + h11 * (s1.vx * spanSec);
            const hy = h00 * s0.py + h10 * (s0.vy * spanSec) + h01 * s1.py + h11 * (s1.vy * spanSec);
            const hz = h00 * s0.pz + h10 * (s0.vz * spanSec) + h01 * s1.pz + h11 * (s1.vz * spanSec);
            tx = lx + (hx - lx) * 0.72;
            ty = ly + (hy - ly) * 0.72;
            tz = lz + (hz - lz) * 0.72;
            if (s0.grounded && s1.grounded) {
              const minFloorY = Math.min(s0.py, s1.py) - 0.04;
              if (ty < minFloorY) ty = minFloorY;
            }
          } else {
            tx = lx;
            ty = ly;
            tz = lz;
          }

          tvx = s0.vx + (s1.vx - s0.vx) * u;
          tvy = s0.vy + (s1.vy - s0.vy) * u;
          tvz = s0.vz + (s1.vz - s0.vz) * u;
          tyaw = wrapAnglePi(s0.yaw + wrapAnglePi(s1.yaw - s0.yaw) * u);
          const pickNext = u >= 0.5 || s1.grounded;
          grounded = pickNext ? s1.grounded : s0.grounded;
          bracing = u >= 0.5 ? s1.bracing : s0.bracing;
          animState = u >= 0.5 ? s1.animState : s0.animState;
        }
      }
    } else {
      // Velocity Forward Prediction (Dead Reckoning), strictly capped at <= 160ms lead
      const rawLeadMs = peer.count >= 2 ? renderTimeMs - latest.remoteTimeMs : ageMs;
      const leadMs = clamp(rawLeadMs, 0, MAX_DEAD_RECKONING_LEAD_MS);
      const leadSec = leadMs * 0.001;

      // Gentle horizontal velocity damping past 80ms lead prevents cliff overshoot on sudden stops
      const excessSec = Math.max(0, leadSec - 0.08);
      const hDecay = excessSec > 0 ? Math.exp(-1.8 * excessSec) : 1.0;
      const hTime = leadSec <= 0.08 ? leadSec : 0.08 + excessSec * hDecay;

      tx = latest.px + latest.vx * hTime;
      tz = latest.pz + latest.vz * hTime;
      tvx = latest.vx * hDecay;
      tvz = latest.vz * hDecay;

      if (!latest.grounded) {
        // Lightweight damped vertical gravity (-14 m/s^2 clamp) ONLY while airborne!
        ty = latest.py + latest.vy * leadSec + 0.5 * AIRBORNE_DR_GRAVITY * leadSec * leadSec;
        tvy = Math.max(PHYSICS.MAX_FALL_SPEED, latest.vy + AIRBORNE_DR_GRAVITY * leadSec);
      } else {
        ty = latest.py + latest.vy * hTime * 0.5;
        tvy = latest.vy;
      }

      tyaw = latest.yaw;
      grounded = latest.grounded;
      bracing = latest.bracing;
      animState = latest.animState;
    }

    // Velocity-feedforward Exponential Smoothing Filter toward predicted target
    if (!peer.initialized) {
      peer.dispX = tx;
      peer.dispY = ty;
      peer.dispZ = tz;
      peer.dispYaw = tyaw;
      peer.initialized = true;
    } else {
      const prevX = peer.dispX;
      const prevY = peer.dispY;
      const prevZ = peer.dispZ;
      const rawErrDist = Math.hypot(tx - prevX, ty - prevY, tz - prevZ);

      if (rawErrDist > HARD_SNAP_ERROR_M) {
        peer.dispX = tx;
        peer.dispY = ty;
        peer.dispZ = tz;
        peer.dispYaw = tyaw;
        this.hardSnapCount += 1;
      } else {
        // Advance displayed pose along target velocity first to eliminate steady-state 1st-order drag lag
        const ffX = prevX + tvx * safeDt;
        const ffY = prevY + tvy * safeDt;
        const ffZ = prevZ + tvz * safeDt;
        const errDist = Math.hypot(tx - ffX, ty - ffY, tz - ffZ);

        // Error-adaptive exponential convergence rate: silky micro-jitter filter, crisp catch-up on turns
        const errT = clamp((errDist - 0.12) / 1.5, 0, 1);
        const lambda = 12.0 + errT * 12.0;
        const posAlpha = 1 - Math.exp(-lambda * safeDt);
        const yawAlpha = 1 - Math.exp(-18.0 * safeDt);

        peer.dispX = ffX + (tx - ffX) * posAlpha;
        peer.dispY = ffY + (ty - ffY) * posAlpha;
        peer.dispZ = ffZ + (tz - ffZ) * posAlpha;
        peer.dispYaw = wrapAnglePi(peer.dispYaw + wrapAnglePi(tyaw - peer.dispYaw) * yawAlpha);

        const stepJumpM = Math.hypot(peer.dispX - prevX, peer.dispY - prevY, peer.dispZ - prevZ);
        this.sampleCount += 1;
        this.errorSumM += errDist;
        if (stepJumpM > this.maxStepJumpM) {
          this.maxStepJumpM = stepJumpM;
        }
      }
    }

    out.x = peer.dispX;
    out.y = peer.dispY;
    out.z = peer.dispZ;
    out.vx = tvx;
    out.vy = tvy;
    out.vz = tvz;
    out.yaw = peer.dispYaw;
    out.grounded = grounded;
    out.bracing = bracing;
    out.animState = animState;
    out.ageMs = ageMs;
    out.stale = false;
    return true;
  }

  getDiagnostics(rttMs: number | null, networkJitterMs: number, region: ServerRegion): RemoteSmoothingStats {
    const jitter = Math.max(
      this.lastEwmaJitterMs,
      Number.isFinite(networkJitterMs) && networkJitterMs > 0 ? networkJitterMs : 0
    );
    const adaptiveBufferMs =
      this.sampleCount > 0 ? this.lastAdaptiveBufferMs : computeAdaptiveBufferMs(jitter);
    return {
      rttMs: rttMs !== null && Number.isFinite(rttMs) ? Math.round(rttMs * 10) / 10 : null,
      jitterMs: Math.round(jitter * 10) / 10,
      adaptiveBufferMs: Math.round(adaptiveBufferMs * 10) / 10,
      maxStepJumpM: Math.round(this.maxStepJumpM * 1000) / 1000,
      avgErrorM:
        this.sampleCount > 0 ? Math.round((this.errorSumM / this.sampleCount) * 1000) / 1000 : 0,
      hardSnapCount: this.hardSnapCount,
      region,
      sampleCount: this.sampleCount,
    };
  }
}
