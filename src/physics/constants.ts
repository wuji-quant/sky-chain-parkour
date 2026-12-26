export const PHYSICS = {
  // Crisp, punchy parkour jump feel ("爽跳": snappy launch, brief apex control, fast grounded descent)
  GRAVITY: -27.2,
  FALL_GRAVITY_MULTIPLIER: 1.28,
  APEX_GRAVITY_MULTIPLIER: 0.78, // Subtle hang-time precision near jump crest for landing on compact pillars
  APEX_VY_THRESHOLD: 1.85,
  JUMP_VELOCITY: 13.05,
  JUMP_CUT_MULTIPLIER: 0.54,
  DOUBLE_JUMP_VELOCITY: 11.45, // Crisp Cloud-Step air double-jump vertical lift
  DOUBLE_JUMP_TURN_BOOST: 1.08, // Instant sharp 60°-180° dragon-turn horizontal snap!
  DOUBLE_JUMP_MAX_CHARGES: 1,
  DOUBLE_JUMP_MIN_AIR_SEC: 0.09, // Prevents accidental same-frame burn right off ground
  FOV_BASE: 56,
  FOV_MAX_BOOST: 67,
  RUN_SPEED: 8.35,
  GROUND_ACCEL: 68.0,
  GROUND_DECEL: 58.0,
  BRACED_GROUND_DECEL: 165.0, // Strong anti-slip ground anchor while holding F / RMB
  BRACED_SPEED_MULT: 0.28,
  AIR_ACCEL: 48.0, // Razor-sharp mid-air micro-correction
  AIR_DECEL: 9.5, // Clean mid-air braking to stick compact stepping landings
  MAX_FALL_SPEED: -35.0,
  COYOTE_TIME: 0.16,
  JUMP_BUFFER_TIME: 0.19,
  DETACH_WINDOW: 0.15, // Forced ground-detach grace period after every jump (zero slope snap!)
  MAX_CLIMB_SLOPE_DEG: 48.0,
  AUTOSTEP_MAX_HEIGHT: 0.36,
  BUNNY_HOP_MIN_PRESERVE: 0.97, // Guarantees >=97% run-speed momentum on buffered continuous jumps
  RIM_STEP_MAX_HEIGHT: 0.46, // Airborne rim-forgiveness glide-up ceiling (zero dead zone with LEDGE_MIN_HEIGHT!)
  LEDGE_MIN_HEIGHT: 0.42, // Waist/shin overlap with rim-forgiveness -> seamless 0.02m..2.38m capture
  LEDGE_MAX_HEIGHT: 2.38, // Extends cleanly slightly above head height for forgiving climbs
  MANTLE_FAST_DURATION: 0.19, // Snappy flow-state vault arc (relH <= 1.35m)
  MANTLE_HIGH_DURATION: 0.25, // High reach mantle arc (relH > 1.35m)
  MANTLE_CANCEL_PROGRESS: 0.60, // Early Mantle Jump Cancel window (>=60% progress -> instant next jump!)
  MANTLE_EXIT_CARRY_SPEED: 0.78, // Preserves 78% run momentum cresting a ledge instead of dead-stopping

  PLAYER_RADIUS: 0.34,
  PLAYER_HALF_HEIGHT: 0.47,
  PLAYER_FOOT_OFFSET: 0.81,
  WAIST_OFFSET_Y: 0.04,
  SPAWN_SAFETY_CLEARANCE: 0.18, // Extra hover above exact ground surfaceY on spawn/respawn (zero embed!)
  SPAWN_RAY_START_ABOVE: 4.0, // Downward probe origin above target platform topY

  MAX_PARTY_SIZE: 4,
  CHAIN_REST_LENGTH: 3.6, // Slack zone (dist <= 3.6m): strictly ZERO drag on solo/bunny-hop movement!
  CHAIN_SOFT_START: 3.6, // Elastic ramp start (smooth progressive tension 3.6m -> 5.0m)
  CHAIN_MAX_LENGTH: 5.0,
  CHAIN_HARD_LIMIT: 5.95,
  CHAIN_WINCH_MIN_LENGTH: 1.65,
  CHAIN_WINCH_REEL_SPEED: 2.75,
  CHAIN_WINCH_RELAX_SPEED: 3.4,
  CHAIN_LINKS_PER_SEGMENT: 26,
  CHAIN_VERLET_NODES: 16,
  CHAIN_SPRING_K: 14.0,
  CHAIN_DAMPING_K: 7.5,
  CHAIN_MAX_ELASTIC_ACCEL: 24.0, // Gentle progressive pull across elastic transition band
  CHAIN_MAX_IMPULSE_PER_FRAME: 2.2, // Hard single-frame impulse cap (prevents twitch/launches/wall-slams)
  CHAIN_RESET_GRACE_SEC: 1.0, // Post-reset chain pause while peers settle onto safe spawn
  CHAIN_ROPE_NODE_RADIUS: 0.095, // Physical collision push-out radius for visual Verlet links
  CHAIN_HOIST_SPEED: 6.4,

  CRUMBLE_DELAY: 1.5,
  CRUMBLE_RESPAWN: 4.0,

  BOUNCE_VELOCITY: 19.8,
  UPDRAFT_TARGET_VY: 13.0,
  UPDRAFT_ACCEL: 50.0,

  // Altitude chunking performance windows
  CHUNK_HEIGHT: 45,
  ACTIVE_PHYSICS_WINDOW: 65,
  VISIBLE_LANDMARK_WINDOW: 165,

  VOID_RESET_Y: -20.0,
  SUMMIT_ALTITUDE: 670,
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
    subtitle: '550–670m+ · Celestial Golden Temple',
    color: '#ffe585',
  },
};
