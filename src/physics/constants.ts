export const PHYSICS = {
  GRAVITY: -26.5,
  FALL_GRAVITY_MULTIPLIER: 1.28,
  JUMP_VELOCITY: 12.0,
  JUMP_CUT_MULTIPLIER: 0.58, // Variable jump height when Space released early
  RUN_SPEED: 7.5,
  GROUND_ACCEL: 48.0,
  GROUND_DECEL: 42.0,
  AIR_ACCEL: 30.0,
  AIR_DECEL: 5.5,
  MAX_FALL_SPEED: -34.0,
  COYOTE_TIME: 0.12,
  JUMP_BUFFER_TIME: 0.12,

  PLAYER_RADIUS: 0.35,
  PLAYER_HALF_HEIGHT: 0.45,
  // Distance from capsule center to bottom of feet = halfHeight + radius = 0.80m
  PLAYER_FOOT_OFFSET: 0.80,
  WAIST_OFFSET_Y: 0.05,

  CHAIN_SOFT_START: 4.72,
  CHAIN_MAX_LENGTH: 5.0,
  CHAIN_HARD_LIMIT: 6.45,
  CHAIN_LINK_COUNT: 30,
  CHAIN_SPRING_K: 22.0,
  CHAIN_DAMPING_K: 8.8,
  CHAIN_HOIST_SPEED: 6.2,

  CRUMBLE_DELAY: 1.5,
  CRUMBLE_RESPAWN: 4.0,

  UPDRAFT_TARGET_VY: 11.6,
  UPDRAFT_ACCEL: 44.0,

  VOID_RESET_Y: -18.0,
  SUMMIT_ALTITUDE: 154.0,
} as const;

export type AltitudeZone = 'forest' | 'ruins' | 'temple';

export function getZoneForAltitude(altitude: number): AltitudeZone {
  if (altitude >= 110) return 'temple';
  if (altitude >= 50) return 'ruins';
  return 'forest';
}

export const ZONE_LABELS: Record<AltitudeZone, { zh: string; subtitle: string; color: string }> = {
  forest: {
    zh: '云海浮岛林间',
    subtitle: '0–50m · Floating Forest Isles',
    color: '#84e091',
  },
  ruins: {
    zh: '空中石质遗迹',
    subtitle: '50–110m · Sky Stone Ruins',
    color: '#f5be6e',
  },
  temple: {
    zh: '金色云巅神庙',
    subtitle: '110m+ · Golden Cloud Temple',
    color: '#ffe585',
  },
};
