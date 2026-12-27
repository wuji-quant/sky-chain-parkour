import route from './route.json' with { type: 'json' };

const checkpoints = route.checkpoints.map(cp => cp.id);
const crumbleIds = new Set(route.crumbleIds);
export const CRUMBLE_CYCLE_MS = route.crumbleCycleMs;
export const VOID_RESET_Y = route.voidResetY;
export const FOOT_OFFSET = route.footOffset;
export const CHASE_SPAWNS = route.chaseSpawns || {};
const animations = new Set([
  'idle', 'walk', 'run', 'jump_start', 'jump_ascend', 'jump_apex', 'fall',
  'land', 'ledge_hang', 'ledge_shimmy', 'ledge_mantle', 'dangle', 'brace',
]);

function bounded(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function vector(v) {
  if (!v || !bounded(v.x, -10000, 10000) || !bounded(v.y, -10000, 10000) ||
      !bounded(v.z, -10000, 10000)) return null;
  return { x: v.x, y: v.y, z: v.z };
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
          !animations.has(animState)) return null;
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
