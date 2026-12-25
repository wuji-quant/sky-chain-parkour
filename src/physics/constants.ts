export const PHYSICS = {
  GRAVITY: -26.5,
  FALL_GRAVITY_MULTIPLIER: 1.24,
  JUMP_VELOCITY: 12.4,
  JUMP_CUT_MULTIPLIER: 0.56,
  RUN_SPEED: 7.9,
  GROUND_ACCEL: 56.0,
  GROUND_DECEL: 48.0,
  BRACED_GROUND_DECEL: 155.0, // Strong anti-slip ground anchor while holding F / RMB
  BRACED_SPEED_MULT: 0.28,
  AIR_ACCEL: 38.0, // Responsive mid-air steering control
  AIR_DECEL: 5.0,
  MAX_FALL_SPEED: -35.0,
  COYOTE_TIME: 0.15,
  JUMP_BUFFER_TIME: 0.15,
  DETACH_WINDOW: 0.15, // Forced ground-detach grace period after every jump (zero slope snap!)
  MAX_CLIMB_SLOPE_DEG: 48.0,
  AUTOSTEP_MAX_HEIGHT: 0.35,

  PLAYER_RADIUS: 0.34,
  PLAYER_HALF_HEIGHT: 0.47,
  PLAYER_FOOT_OFFSET: 0.81,
  WAIST_OFFSET_Y: 0.04,

  MAX_PARTY_SIZE: 4,
  CHAIN_SOFT_START: 4.92, // Strictly zero drag while chain is slack!
  CHAIN_MAX_LENGTH: 5.0,
  CHAIN_HARD_LIMIT: 6.45,
  CHAIN_WINCH_MIN_LENGTH: 1.65,
  CHAIN_WINCH_REEL_SPEED: 2.75,
  CHAIN_WINCH_RELAX_SPEED: 3.4,
  CHAIN_LINKS_PER_SEGMENT: 24,
  CHAIN_VERLET_NODES: 14,
  CHAIN_SPRING_K: 22.0,
  CHAIN_DAMPING_K: 9.0,
  CHAIN_HOIST_SPEED: 6.4,

  CRUMBLE_DELAY: 1.5,
  CRUMBLE_RESPAWN: 4.0,

  BOUNCE_VELOCITY: 19.3,
  UPDRAFT_TARGET_VY: 12.6,
  UPDRAFT_ACCEL: 48.0,

  // Altitude chunking performance windows
  CHUNK_HEIGHT: 45,
  ACTIVE_PHYSICS_WINDOW: 65,
  VISIBLE_LANDMARK_WINDOW: 165,

  VOID_RESET_Y: -20.0,
  SUMMIT_ALTITUDE: 663,
} as const;

export type AltitudeZone =
  | 'tundra'
  | 'aqueduct'
  | 'windmill'
  | 'pillars'
  | 'snowpeak'
  | 'celestial';

export function getZoneForAltitude(altitude: number): AltitudeZone {
  if (altitude >= 550) return 'celestial';
  if (altitude >= 440) return 'snowpeak';
  if (altitude >= 330) return 'pillars';
  if (altitude >= 220) return 'windmill';
  if (altitude >= 110) return 'aqueduct';
  return 'tundra';
}

export const ZONE_LABELS: Record<AltitudeZone, { zh: string; subtitle: string; color: string }> = {
  tundra: {
    zh: '云海苔原',
    subtitle: '0–110m · Cloud-Sea Moss Tundra',
    color: '#84e091',
  },
  aqueduct: {
    zh: '断桥古水道',
    subtitle: '110–220m · Broken Aqueduct Bridges',
    color: '#7cd8c8',
  },
  windmill: {
    zh: '巨型风车崖',
    subtitle: '220–330m · Giant Windmill Cliffs',
    color: '#f5be6e',
  },
  pillars: {
    zh: '浮空石林遗迹',
    subtitle: '330–440m · Floating Stone-Pillar Ruins',
    color: '#e69b75',
  },
  snowpeak: {
    zh: '高空雪峰残垣',
    subtitle: '440–550m · High-Altitude Snow Ruins',
    color: '#b8e0ff',
  },
  celestial: {
    zh: '苍穹金色神殿',
    subtitle: '550–663m+ · Celestial Golden Temple',
    color: '#ffe585',
  },
};
