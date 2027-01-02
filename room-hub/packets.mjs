import route from './route.json' with { type: 'json' };

const checkpoints = route.checkpoints.map(cp => cp.id);
const crumbleIds = new Set(route.crumbleIds);
export const CRUMBLE_CYCLE_MS = route.crumbleCycleMs;
export const VOID_RESET_Y = route.voidResetY;
export const FOOT_OFFSET = route.footOffset;
export const CHASE_SPAWNS = route.chaseSpawns || {};
export const CHASE_CAPTURE_DIST = 1.45;
export const CHASE_CAPTURE_MAX_COMP = 0.45;
export const CHASE_CAPTURE_MAX_DIST = 1.9;

export const VALID_ANIMS = [
  'idle', 'walk', 'run', 'jump_start', 'jump_ascend', 'jump_apex', 'fall',
  'land', 'ledge_hang', 'ledge_shimmy', 'ledge_mantle', 'dangle', 'brace',
];
const ANIM_TO_INDEX = new Map(VALID_ANIMS.map((name, idx) => [name, idx]));

export function round3(n) {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}

export function round2(n) {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

function bounded(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function vector(v) {
  if (!v || !bounded(v.x, -10000, 10000) || !bounded(v.y, -10000, 10000) ||
      !bounded(v.z, -10000, 10000)) return null;
  return { x: v.x, y: v.y, z: v.z };
}

export function encodeCompactState(state, slot) {
  const a = ANIM_TO_INDEX.get(state.animState) ?? 0;
  const f = (state.grounded ? 1 : 0) | (state.bracing ? 2 : 0);
  const out = {
    t: 's',
    ...(slot !== undefined ? { i: slot } : {}),
    k: state.tick,
    p: [round3(state.position.x), round3(state.position.y), round3(state.position.z)],
    v: [round2(state.velocity.x), round2(state.velocity.y), round2(state.velocity.z)],
    y: round3(state.yaw),
    f,
    a,
  };
  return out;
}

export function decodeCompactState(msg, slot) {
  if (!msg || typeof msg !== 'object' || msg.t !== 's') return null;
  if (typeof msg.k !== 'number' || !Number.isSafeInteger(msg.k) || msg.k < 0) return null;
  const p = msg.p;
  const v = msg.v;
  if (!Array.isArray(p) || p.length !== 3 || !Array.isArray(v) || v.length !== 3) return null;
  if (
    !bounded(p[0], -10000, 10000) || !bounded(p[1], -10000, 10000) || !bounded(p[2], -10000, 10000) ||
    !bounded(v[0], -10000, 10000) || !bounded(v[1], -10000, 10000) || !bounded(v[2], -10000, 10000) ||
    !bounded(msg.y, -10000, 10000)
  ) return null;
  if (!Number.isInteger(msg.f) || msg.f < 0 || msg.f > 3) return null;
  if (!Number.isInteger(msg.a) || msg.a < 0 || msg.a >= VALID_ANIMS.length) return null;
  return {
    tick: msg.k,
    id: slot,
    position: { x: round3(p[0]), y: round3(p[1]), z: round3(p[2]) },
    velocity: { x: round2(v[0]), y: round2(v[1]), z: round2(v[2]) },
    yaw: round3(msg.y),
    grounded: (msg.f & 1) !== 0,
    bracing: (msg.f & 2) !== 0,
    animState: VALID_ANIMS[msg.a],
  };
}

export function computeChaseEffectiveCaptureDist(rPos, rVel, rStateAt, cPos, cVel, cStateAt, dist3D) {
  if (dist3D <= CHASE_CAPTURE_DIST) return CHASE_CAPTURE_DIST;
  if (dist3D > CHASE_CAPTURE_MAX_DIST) return CHASE_CAPTURE_DIST;
  const poseAgeGapSec = Math.abs(rStateAt - cStateAt) / 1000;
  const invDist = dist3D > 1e-6 ? 1 / dist3D : 0;
  const closingSpeed = Math.max(
    0,
    ((cVel.x - rVel.x) * (rPos.x - cPos.x) +
      (cVel.y - rVel.y) * (rPos.y - cPos.y) +
      (cVel.z - rVel.z) * (rPos.z - cPos.z)) *
      invDist
  );
  if (poseAgeGapSec <= 0.001 && closingSpeed <= 0.25) {
    return CHASE_CAPTURE_DIST;
  }
  const comp = Math.min(CHASE_CAPTURE_MAX_COMP, poseAgeGapSec * closingSpeed * 0.5 + 0.12);
  return Math.min(CHASE_CAPTURE_MAX_DIST, CHASE_CAPTURE_DIST + comp);
}

// Only forward known fields. The server assigns sender identity, tick is
// client-local and elapsedMs is always taken from the room clock.
export function gamePacket(type, p, slot, count, elapsedMs) {
  if (!p || !Number.isSafeInteger(p.tick) || p.tick < 0) return null;
  const { tick } = p;
  switch (type) {
    case 'state': {
      const position = vector(p.position);
      const velocity = vector(p.velocity);
      const { yaw, grounded, bracing, animState } = p;
      if (!position || !velocity || !bounded(yaw, -10000, 10000) ||
          typeof grounded !== 'boolean' || typeof bracing !== 'boolean' ||
          !ANIM_TO_INDEX.has(animState)) return null;
      return { tick, id: slot, position, velocity, yaw, grounded, bracing, animState };
    }
    case 'pull': {
      const anchorPos = vector(p.anchorPos);
      const { targetSlot, active, effectiveLength } = p;
      if (!anchorPos || typeof active !== 'boolean' || !bounded(effectiveLength, 1, 6) ||
          !Number.isInteger(targetSlot) || Math.abs(targetSlot - slot) !== 1 ||
          targetSlot < 0 || targetSlot >= count) return null;
      return { tick, fromSlot: slot, targetSlot, active, effectiveLength, anchorPos };
    }
    case 'chain': {
      if (!Array.isArray(p.segments) || p.segments.length !== count - 1 ||
          p.partySize !== count || !bounded(p.maxTension, 0, 1)) return null;
      const segments = [];
      for (const [i, s] of p.segments.entries()) {
        if (!s || s.fromId !== i || s.toId !== i + 1 ||
            !bounded(s.distance, 0, 10000) || !bounded(s.effectiveLength, 1, 6) ||
            !bounded(s.tension, 0, 1) ||
            !(s.winchingBy === null || s.winchingBy === i || s.winchingBy === i + 1)) return null;
        const { fromId, toId, distance, effectiveLength, tension, winchingBy } = s;
        segments.push({ fromId, toId, distance, effectiveLength, tension, winchingBy });
      }
      return { tick, partySize: count, maxTension: p.maxTension, segments };
    }
    case 'event': {
      const event = { type: p.type, tick, elapsedMs };
      if (p.type === 'crumble_trigger' && crumbleIds.has(p.platformId)) {
        return { ...event, platformId: p.platformId };
      }
      if (p.altitude !== undefined) {
        if (!bounded(p.altitude, 0, 1000)) return null;
        event.altitude = p.altitude;
      }
      if (p.type === 'checkpoint_activate' && p.checkpointId !== 'summit' && checkpoints.indexOf(p.checkpointId) > 0) {
        return { ...event, checkpointId: p.checkpointId };
      }
      if (p.type === 'summit_reached' && (p.checkpointId === undefined || p.checkpointId === 'summit')) {
        return { ...event, checkpointId: 'summit' };
      }
      return null;
    }
    default:
      return null;
  }
}

export function isLaterCheckpoint(next, current) {
  return checkpoints.indexOf(next) > checkpoints.indexOf(current);
}

// StaticPlatform's collision box covers 0.48 of each dimension on either
// side. Compare player feet with its top, not the elevated spawn point.
export function standingOn({ grounded, position }) {
  if (!grounded) return null;
  const footY = position.y - route.footOffset;
  return route.checkpoints.find(cp =>
    Math.abs(footY - cp.y) <= 0.3 &&
    Math.abs(position.x - cp.x) <= cp.width * 0.48 &&
    Math.abs(position.z - cp.z) <= cp.depth * 0.48
  );
}
