export const PHYSICS = {
  GRAVITY: -26.5,
  FALL_GRAVITY_MULTIPLIER: 1.28,
  JUMP_VELOCITY: 12.2,
  JUMP_CUT_MULTIPLIER: 0.56,
  RUN_SPEED: 7.6,
  GROUND_ACCEL: 50.0,
  GROUND_DECEL: 44.0,
  AIR_ACCEL: 31.0,
  AIR_DECEL: 5.5,
  MAX_FALL_SPEED: -35.0,
  COYOTE_TIME: 0.12,
  JUMP_BUFFER_TIME: 0.12,

  // Calibrated cleanly against 1.62m Hunyuan3D-2 traveler avatar (radius 0.34, total height = 2*0.47 + 2*0.34 = 1.62m!)
  PLAYER_RADIUS: 0.34,
  PLAYER_HALF_HEIGHT: 0.47,
  PLAYER_FOOT_OFFSET: 0.81,
  WAIST_OFFSET_Y: 0.04,

  CHAIN_SOFT_START: 4.72,
  CHAIN_MAX_LENGTH: 5.0,
  CHAIN_HARD_LIMIT: 6.45,
  CHAIN_LINK_COUNT: 30,
  CHAIN_SPRING_K: 22.0,
  CHAIN_DAMPING_K: 8.8,
  CHAIN_HOIST_SPEED: 6.4,

  CRUMBLE_DELAY: 1.5,
  CRUMBLE_RESPAWN: 4.0,

  BOUNCE_VELOCITY: 18.8, // Elastic mushroom jump pad launches ~6.6m vertically!
  UPDRAFT_TARGET_VY: 12.4,
  UPDRAFT_ACCEL: 46.0,

  VOID_RESET_Y: -18.0,
  SUMMIT_ALTITUDE: 205.0,
} as const;

export type AltitudeZone = 'forest' | 'ruins' | 'gale' | 'temple';

export function getZoneForAltitude(altitude: number): AltitudeZone {
  if (altitude >= 158) return 'temple';
  if (altitude >= 106) return 'gale';
  if (altitude >= 52) return 'ruins';
  return 'forest';
}

export const ZONE_LABELS: Record<AltitudeZone, { zh: string; subtitle: string; color: string }> = {
  forest: {
    zh: '晨暮浮岛林间',
    subtitle: '0–52m · Dusk Forest Isles',
    color: '#84e091',
  },
  ruins: {
    zh: '断壁风车遗迹',
    subtitle: '52–106m · Windmill Sky Ruins',
    color: '#f5be6e',
  },
  gale: {
    zh: '飓风断崖峡谷',
    subtitle: '106–158m · Gale Chasm Cliffs',
    color: '#7ed8f5',
  },
  temple: {
    zh: '金色云巅神庙',
    subtitle: '158–205m · Golden Cloud Temple',
    color: '#ffe585',
  },
};
