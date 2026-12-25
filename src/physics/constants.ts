export const PHYSICS = {
  GRAVITY: -26.0,
  FALL_GRAVITY_MULTIPLIER: 1.25,
  JUMP_VELOCITY: 11.8,
  RUN_SPEED: 7.4,
  GROUND_ACCEL: 46.0,
  GROUND_DECEL: 40.0,
  AIR_ACCEL: 28.0,
  AIR_DECEL: 6.0,
  MAX_FALL_SPEED: -34.0,
  COYOTE_TIME: 0.12,
  JUMP_BUFFER_TIME: 0.12,

  PLAYER_RADIUS: 0.35,
  PLAYER_HALF_HEIGHT: 0.45,
  // Distance from capsule center to bottom of feet = halfHeight + radius = 0.80m
  PLAYER_FOOT_OFFSET: 0.80,
  WAIST_OFFSET_Y: 0.05,

  CHAIN_MAX_LENGTH: 5.0,
  CHAIN_HARD_LIMIT: 6.6,
  CHAIN_LINK_COUNT: 30,
  CHAIN_SPRING_K: 26.0,
  CHAIN_DAMPING_K: 7.5,
  CHAIN_HOIST_SPEED: 6.8,

  CRUMBLE_DELAY: 1.5,
  CRUMBLE_RESPAWN: 4.0,

  UPDRAFT_TARGET_VY: 11.5,
  UPDRAFT_ACCEL: 42.0,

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
    color: '#7ed98b',
  },
  ruins: {
    zh: '空中石质遗迹',
    subtitle: '50–110m · Sky Stone Ruins',
    color: '#f2b866',
  },
  temple: {
    zh: '金色云巅神庙',
    subtitle: '110m+ · Golden Cloud Temple',
    color: '#ffe07a',
  },
};
