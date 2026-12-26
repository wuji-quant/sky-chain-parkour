import type { AltitudeZone } from '../physics/constants.ts';

export type StageType =
  | 'static'
  | 'pillar'
  | 'bridge'
  | 'crumble'
  | 'updraft'
  | 'bounce'
  | 'seesaw'
  | 'windmill_walk'
  | 'pendulum'
  | 'crosswind'
  | 'boost_ramp'
  | 'wind_cannon'
  | 'broken_bridge'
  | 'narrow_beam'
  | 'celestial_gear'
  | 'cantilever_ledge'
  // v10 Seven High-Playability Interactive Mechanics
  | 'sky_slide'
  | 'boost_ring_chain'
  | 'pendulum_platform'
  | 'launch_pad'
  | 'flip_bridge'
  | 'sky_barge'
  | 'ruin_gauntlet';

export type ScenicPropTag =
  | 'start_meadow'
  | 'forest_island'
  | 'stone_pillar'
  | 'mushroom_isle'
  | 'timber_bridge'
  | 'moss_slab'
  | 'aqueduct_pier'
  | 'aqueduct_arch'
  | 'ruin_gate'
  | 'ruin_arch'
  | 'seesaw_plank'
  | 'crumble_stone'
  | 'windmill_deck'
  | 'suspension_bridge'
  | 'cliff_ledge'
  | 'narrow_log'
  | 'snow_ledge'
  | 'snow_shrine'
  | 'temple_stairs'
  | 'golden_astrolabe'
  | 'temple_sanctuary'
  | 'summit_altar'
  | 'rune_boost_ramp'
  | 'directional_cannon'
  | 'broken_viaduct'
  | 'hanging_beam'
  | 'bronze_gear'
  | 'cantilever_corner'
  | 'banked_sky_slide'
  | 'boost_ring_tunnel'
  | 'pendulum_cradle'
  | 'lotus_launch_pad'
  | 'rhythm_flip_bridge'
  | 'drifting_sky_barge'
  | 'celestial_ruin_gauntlet';

export interface LevelStage {
  id: string;
  index: number;
  name: string;
  zone: AltitudeZone;
  type: StageType;
  propTag: ScenicPropTag;
  /** Top surface reference point [x, y, z] */
  position: [number, number, number];
  /** Footprint [width, thickness, depth]. Rounded plateaus enforce w === d */
  size: [number, number, number];
  /** Y rotation (radians) */
  rotationY?: number;
  branch?: 'main' | 'shortcut';
  shortcutGroupId?: string;
  bridgeStart?: [number, number, number];
  bridgeEnd?: [number, number, number];
  bridgeWidth?: number;
  boostRamp?: {
    start: [number, number, number];
    end: [number, number, number];
    width: number;
    pitchDeg: number;
    speedMult: number;
    launchBonusVy: number;
  };
  windCannon?: {
    origin: [number, number, number];
    dir: [number, number, number];
    length: number;
    radius: number;
    targetSpeed: number;
    exitPoint: [number, number, number];
  };
  celestialGear?: {
    radius: number;
    rimWidth: number;
    spokeWidth: number;
    speed: number;
  };
  cantilever?: {
    wingLen: number;
    wingWidth: number;
    turnSign: 1 | -1;
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
  };
  bounce?: {
    power: number;
    radius: number;
  };
  seesaw?: {
    length: number;
    width: number;
    maxTiltRad: number;
  };
  windmillWalk?: {
    bladeSpan: number;
    bladeWidth: number;
    speed: number;
  };
  pendulum?: {
    pivotHeight: number;
    armLength: number;
    maxAngle: number;
    speed: number;
    phase?: number;
  };
  crosswind?: {
    force: [number, number, number];
    zoneSize: [number, number, number];
  };
  updraft?: {
    offset: [number, number, number];
    radius: number;
    height: number;
  };
  /** v10 Mechanic #1: Banked Curved Sky-Slide (`弧形倾斜云道 / 竞速滑道`) */
  skySlide?: {
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
    width: number;
    curveDeg: number;
    bankRad: number;
    speedMult: number;
    launchBonusVy: number;
    segments: {
      center: [number, number, number];
      yaw: number;
      pitch: number;
      roll: number;
      length: number;
    }[];
  };
  /** v10 Mechanic #2: Suspended 3-Ring Aerial Boost Tunnel (`串联空中风环加速隧道`) */
  boostRingChain?: {
    rings: {
      center: [number, number, number];
      dir: [number, number, number];
      launchVel: [number, number, number];
      radius: number;
    }[];
    exitPoint: [number, number, number];
  };
  /** v10 Mechanic #3: Giant Slow-Swing Pendulum Cradle Platform (`巨型天工摆锤浮台`) */
  pendulumPlatform?: {
    pivot: [number, number, number];
    armLength: number;
    maxAngle: number;
    speed: number;
    phase: number;
    deckRadius: number;
    swingAxisYaw: number;
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
  };
  /** v10 Mechanic #4: Directional Lotus Launch Pad (`定向弹射莲台 / 风压发射台`) */
  launchPad?: {
    radius: number;
    launchVel: [number, number, number];
    flightTime: number;
    exitPoint: [number, number, number];
  };
  /** v10 Mechanic #5: Rhythm Flip-Bridge (`节奏翻转石板桥`) */
  flipBridge?: {
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
    panelWidth: number;
    panelDepth: number;
    cycleSec: number;
    panels: {
      center: [number, number, number];
      yaw: number;
      phaseOffset: number;
    }[];
  };
  /** v10 Mechanic #6: Wide Drifting Sky-Barge (`宽幅巡航浮空石舟`) */
  skyBarge?: {
    startPoint: [number, number, number];
    endPoint: [number, number, number];
    arcBow: [number, number, number];
    deckWidth: number;
    deckDepth: number;
    speed: number;
    phase: number;
    yaw: number;
  };
  /** v10 Mechanic #7: Multi-Route Celestial Ruin Gauntlet (`多路径立体古殿复合段`) */
  ruinGauntlet?: {
    archYaw: number;
    eaveHeight: number;
    highBeamHeight: number;
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
    highExitPoint: [number, number, number];
  };
  checkpoint?: {
    id: string;
    label: string;
    spawnOffset?: [number, number, number];
  };
  isSummit?: boolean;
  isEndless?: boolean;
}

export interface ShortcutBranchDef {
  id: string;
  label: string;
  zone: AltitudeZone;
  forkStageId: string;
  rejoinStageId: string;
  stageIds: string[];
  skippedMainCount: number;
}

export interface CheckpointEntry {
  id: string;
  stageId: string;
  label: string;
  altitude: number;
  zone: AltitudeZone;
  spawnPos: [number, number, number];
}

// ============================================================================
// v10 "Dragon-Path" Wide-Span Multi-Directional Course Builder
// - Eliminates cramped vertical stacking & repetitive micro-hops:
//   * Wide sweeping 60°–135° S-turns, serpentine cloud-valley coils & dive-launch arcs
//   * Spacious 82m panoramic sightline basin (ahead 5–8 stages read like a flying dragon!)
//   * All 7 v10 high-playability interactive mechanics seamlessly woven from 0m to 1500m+
//   * 100% deterministic `gameSeconds()` driving + 100% ballistic & chain-length verified!
//   * Preserves all 13 exact checkpoint IDs and S10 crumble stage for room-hub parity!
// ============================================================================

type StepKind =
  | 'pad'
  | 'pillar'
  | 'crumble'
  | 'bounce'
  | 'bridge'
  | 'seesaw'
  | 'windmill'
  | 'pendulum'
  | 'crosswind'
  | 'updraft'
  | 'checkpoint'
  | 'boost_ramp'
  | 'wind_cannon'
  | 'broken_bridge'
  | 'narrow_beam'
  | 'celestial_gear'
  | 'cantilever_ledge'
  | 'sky_slide'
  | 'boost_ring_chain'
  | 'pendulum_platform'
  | 'launch_pad'
  | 'flip_bridge'
  | 'sky_barge'
  | 'ruin_gauntlet';

interface StepSpec {
  kind: StepKind;
  name: string;
  zone: AltitudeZone;
  propTag?: ScenicPropTag;
  cpId?: string;
  size?: [number, number, number];
  /** Wide dragon-path horizontal turn in degrees (60°–135° S-turns, serpentine sweeps!) */
  turnDeg?: number;
  dy?: number;
  gap?: number;
  upHeight?: number;
  bridgeRise?: number;
  bridgeLen?: number;
  rampLen?: number;
  rampPitchDeg?: number;
  cannonLen?: number;
  cannonRise?: number;
  cannonSpeed?: number;
  cantileverTurn?: 1 | -1;
  slideCurveDeg?: number;
  slideRise?: number;
  ringCurveDeg?: number;
  ringSpan?: number;
  ringRise?: number;
  launchSpan?: number;
  launchRise?: number;
  bargeSpan?: number;
  bargeRise?: number;
  bargeBowSide?: 1 | -1;
  spinDir?: number;
  windMag?: number;
  forkId?: string;
  rejoinId?: string;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function headingToDir(heading: number): [number, number] {
  return [Math.sin(heading), -Math.cos(heading)];
}

export function getStageEntryPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeStart) return [...s.bridgeStart];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.start];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.entryPoint];
  if (s.type === 'sky_slide' && s.skySlide) return [...s.skySlide.entryPoint];
  if (s.type === 'pendulum_platform' && s.pendulumPlatform) return [...s.pendulumPlatform.entryPoint];
  if (s.type === 'flip_bridge' && s.flipBridge) return [...s.flipBridge.entryPoint];
  if (s.type === 'sky_barge' && s.skyBarge) return [...s.skyBarge.startPoint];
  if (s.type === 'ruin_gauntlet' && s.ruinGauntlet) return [...s.ruinGauntlet.entryPoint];
  return [...s.position];
}

export function getStageExitPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeEnd) return [...s.bridgeEnd];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.end];
  if (s.type === 'wind_cannon' && s.windCannon) return [...s.windCannon.exitPoint];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.exitPoint];
  if (s.type === 'sky_slide' && s.skySlide) return [...s.skySlide.exitPoint];
  if (s.type === 'boost_ring_chain' && s.boostRingChain) return [...s.boostRingChain.exitPoint];
  if (s.type === 'pendulum_platform' && s.pendulumPlatform) return [...s.pendulumPlatform.exitPoint];
  if (s.type === 'launch_pad' && s.launchPad) return [...s.launchPad.exitPoint];
  if (s.type === 'flip_bridge' && s.flipBridge) return [...s.flipBridge.exitPoint];
  if (s.type === 'sky_barge' && s.skyBarge) return [...s.skyBarge.endPoint];
  if (s.type === 'ruin_gauntlet' && s.ruinGauntlet) return [...s.ruinGauntlet.exitPoint];
  if (s.type === 'updraft' && s.updraft) {
    return [
      s.position[0] + s.updraft.offset[0],
      s.position[1] + s.updraft.height,
      s.position[2] + s.updraft.offset[2],
    ];
  }
  return [...s.position];
}

export function getStageEntryRadius(s: LevelStage): number {
  if (s.type === 'bridge') return 0.72;
  if (s.type === 'boost_ramp') return 0.68;
  if (s.type === 'sky_slide') return 1.1;
  if (s.type === 'pendulum_platform' && s.pendulumPlatform) return s.pendulumPlatform.deckRadius * 0.9;
  if (s.type === 'flip_bridge' && s.flipBridge) return s.flipBridge.panelDepth * 0.48;
  if (s.type === 'sky_barge' && s.skyBarge) return Math.min(s.skyBarge.deckWidth, s.skyBarge.deckDepth) * 0.48;
  if (s.type === 'ruin_gauntlet') return 1.5;
  if (s.type === 'cantilever_ledge' && s.cantilever) return s.cantilever.wingWidth * 0.45;
  if (s.type === 'broken_bridge' || s.type === 'narrow_beam') return s.size[2] * 0.47;
  if (s.type === 'celestial_gear' && s.celestialGear) return s.celestialGear.radius * 0.94;
  if (s.type === 'windmill_walk' && s.windmillWalk) return s.windmillWalk.bladeSpan * 0.48;
  if (s.type === 'seesaw' || s.type === 'crosswind') return s.size[0] * 0.46;
  if (s.type === 'pendulum') return s.size[2] * 0.46;
  return Math.min(s.size[0], s.size[2]) * 0.48;
}

export function getStageExitRadius(s: LevelStage): number {
  if (s.type === 'bridge') return 0.72;
  if (s.type === 'boost_ramp') return 0.68;
  if (s.type === 'sky_slide') return 1.1;
  if (s.type === 'boost_ring_chain') return 2.2;
  if (s.type === 'pendulum_platform' && s.pendulumPlatform) return s.pendulumPlatform.deckRadius * 0.9;
  if (s.type === 'launch_pad') return 2.1;
  if (s.type === 'flip_bridge' && s.flipBridge) return s.flipBridge.panelDepth * 0.48;
  if (s.type === 'sky_barge' && s.skyBarge) return Math.min(s.skyBarge.deckWidth, s.skyBarge.deckDepth) * 0.48;
  if (s.type === 'ruin_gauntlet') return 1.5;
  if (s.type === 'wind_cannon' && s.windCannon) return s.windCannon.radius * 0.8;
  if (s.type === 'updraft' && s.updraft) return s.updraft.radius * 0.84;
  if (s.type === 'cantilever_ledge' && s.cantilever) return s.cantilever.wingWidth * 0.45;
  if (s.type === 'broken_bridge' || s.type === 'narrow_beam') return s.size[2] * 0.47;
  if (s.type === 'celestial_gear' && s.celestialGear) return s.celestialGear.radius * 0.94;
  if (s.type === 'windmill_walk' && s.windmillWalk) return s.windmillWalk.bladeSpan * 0.48;
  if (s.type === 'seesaw' || s.type === 'crosswind') return s.size[0] * 0.46;
  if (s.type === 'pendulum') return s.size[2] * 0.46;
  return Math.min(s.size[0], s.size[2]) * 0.48;
}

function defaultPropTag(zone: AltitudeZone, kind: StepKind): ScenicPropTag {
  switch (kind) {
    case 'pillar':
      return 'stone_pillar';
    case 'bounce':
      return 'mushroom_isle';
    case 'crumble':
      return 'crumble_stone';
    case 'seesaw':
      return 'seesaw_plank';
    case 'windmill':
      return zone === 'celestial' ? 'golden_astrolabe' : 'windmill_deck';
    case 'crosswind':
      return 'narrow_log';
    case 'boost_ramp':
      return 'rune_boost_ramp';
    case 'wind_cannon':
      return 'directional_cannon';
    case 'broken_bridge':
      return 'broken_viaduct';
    case 'narrow_beam':
      return 'hanging_beam';
    case 'celestial_gear':
      return 'bronze_gear';
    case 'cantilever_ledge':
      return 'cantilever_corner';
    case 'sky_slide':
      return 'banked_sky_slide';
    case 'boost_ring_chain':
      return 'boost_ring_tunnel';
    case 'pendulum_platform':
      return 'pendulum_cradle';
    case 'launch_pad':
      return 'lotus_launch_pad';
    case 'flip_bridge':
      return 'rhythm_flip_bridge';
    case 'sky_barge':
      return 'drifting_sky_barge';
    case 'ruin_gauntlet':
      return 'celestial_ruin_gauntlet';
    case 'bridge':
      if (zone === 'celestial') return 'temple_stairs';
      if (zone === 'aqueduct' || zone === 'windmill') return 'suspension_bridge';
      return 'timber_bridge';
    default:
      switch (zone) {
        case 'tundra':
          return 'forest_island';
        case 'aqueduct':
          return kind === 'checkpoint' ? 'aqueduct_arch' : 'aqueduct_pier';
        case 'windmill':
          return kind === 'checkpoint' ? 'ruin_arch' : 'cliff_ledge';
        case 'pillars':
          return kind === 'checkpoint' ? 'ruin_gate' : 'cliff_ledge';
        case 'snowpeak':
          return kind === 'checkpoint' ? 'snow_shrine' : 'snow_ledge';
        case 'celestial':
          return 'temple_sanctuary';
      }
  }
}

interface CursorState {
  x: number;
  y: number;
  z: number;
  heading: number;
  exitRadius: number;
  index: number;
  prevKind: StepKind;
  prevBouncePower: number;
  prevBoostSpeedMult: number;
  prevBoostLaunchVy: number;
}

/**
 * Wide 92m Dragon-Path Scenic Basin Steering:
 * Allows dramatic 60°–135° serpentine S-turns & long valley leaps while keeping the whole
 * sky-archipelago gracefully framed around the central cloud sea!
 */
function steerHeadingWithinBasin(cursor: CursorState, desiredTurnDeg: number | undefined): number {
  const rawHeading = wrapAngle(cursor.heading + ((desiredTurnDeg ?? 0) * Math.PI) / 180);
  const r = Math.hypot(cursor.x, cursor.z);
  if (r < 68) return rawHeading;

  const inwardHeading = Math.atan2(-cursor.x, cursor.z);
  const diff = wrapAngle(inwardHeading - rawHeading);
  if (Math.abs(diff) > Math.PI * 0.42) {
    const pull = r > 86 ? 0.72 : 0.38;
    return wrapAngle(rawHeading + diff * pull);
  }
  return rawHeading;
}

function createStageFromStep(
  spec: StepSpec,
  cursor: CursorState,
  idPrefix: string,
  seqNum: number,
  isEndless = false
): LevelStage {
  const idx = cursor.index + 1;
  const id = `${idPrefix}${String(seqNum).padStart(2, '0')}`;
  const propTag = spec.propTag ?? defaultPropTag(spec.zone, spec.kind);

  const heading = steerHeadingWithinBasin(cursor, spec.turnDeg);
  const [dirX, dirZ] = headingToDir(heading);
  const travelYaw = Math.atan2(dirX, dirZ);

  let size: [number, number, number];
  if (spec.size) {
    size = spec.size;
  } else {
    switch (spec.kind) {
      case 'checkpoint':
        size = [6.4, 2.3, 6.4];
        break;
      case 'pillar':
        size = [2.45, 4.4, 2.45];
        break;
      case 'crumble':
        size = [2.95, 1.15, 2.95];
        break;
      case 'bounce':
        size = [4.2, 1.95, 4.2];
        break;
      case 'seesaw':
        size = [6.8, 0.78, 2.25];
        break;
      case 'windmill':
        size = [9.4, 0.78, 2.2];
        break;
      case 'celestial_gear':
        size = [9.2, 0.82, 9.2];
        break;
      case 'pendulum':
        size = [4.2, 1.75, 7.0];
        break;
      case 'crosswind':
        size = [6.8, 0.78, 1.82];
        break;
      case 'updraft':
      case 'wind_cannon':
      case 'boost_ring_chain':
      case 'launch_pad':
        size = [4.6, 2.0, 4.6];
        break;
      case 'bridge':
        size = [spec.zone === 'celestial' ? 3.2 : 2.55, 0.78, spec.bridgeLen ?? 13.4];
        break;
      case 'boost_ramp':
        size = [3.2, 0.80, spec.rampLen ?? 7.8];
        break;
      case 'broken_bridge':
        size = [2.65, 1.15, 8.8];
        break;
      case 'narrow_beam':
        size = [1.88, 0.85, 7.6];
        break;
      case 'cantilever_ledge':
        size = [5.2, 1.35, 5.2];
        break;
      case 'sky_slide':
        size = [3.8, 0.82, 20.5];
        break;
      case 'pendulum_platform':
        size = [5.2, 1.1, 5.2];
        break;
      case 'flip_bridge':
        size = [3.4, 0.78, 12.6];
        break;
      case 'sky_barge':
        size = [6.0, 1.35, 4.8];
        break;
      case 'ruin_gauntlet':
        size = [9.4, 2.1, 7.8];
        break;
      case 'pad':
      default: {
        const needsArch =
          propTag === 'ruin_gate' ||
          propTag === 'ruin_arch' ||
          propTag === 'aqueduct_arch' ||
          propTag === 'snow_shrine';
        const diam = needsArch ? 6.0 : round2(3.4 + ((idx * 37) % 5) * 0.18);
        size = [diam, 1.9, diam];
        break;
      }
    }
  }

  let entryRadius: number;
  if (spec.kind === 'bridge') entryRadius = 0.72;
  else if (spec.kind === 'boost_ramp') entryRadius = 0.68;
  else if (spec.kind === 'sky_slide') entryRadius = 1.1;
  else if (spec.kind === 'pendulum_platform') entryRadius = 2.35;
  else if (spec.kind === 'flip_bridge') entryRadius = 1.45;
  else if (spec.kind === 'sky_barge') entryRadius = 2.3;
  else if (spec.kind === 'ruin_gauntlet') entryRadius = 1.5;
  else if (spec.kind === 'cantilever_ledge') entryRadius = 1.25;
  else if (spec.kind === 'broken_bridge' || spec.kind === 'narrow_beam') entryRadius = size[2] * 0.47;
  else if (spec.kind === 'celestial_gear') entryRadius = size[0] * 0.47;
  else if (spec.kind === 'windmill') entryRadius = size[0] * 0.48;
  else if (spec.kind === 'seesaw' || spec.kind === 'crosswind') entryRadius = size[0] * 0.46;
  else if (spec.kind === 'pendulum') entryRadius = size[2] * 0.46;
  else entryRadius = Math.min(size[0], size[2]) * 0.48;

  const isPrecisionTarget =
    spec.kind === 'pillar' ||
    spec.kind === 'crumble' ||
    spec.kind === 'crosswind' ||
    spec.kind === 'seesaw' ||
    spec.kind === 'narrow_beam';

  let dy: number;
  if (spec.dy !== undefined) {
    dy = spec.dy;
  } else if (cursor.prevKind === 'bounce') {
    dy = isPrecisionTarget ? 5.65 : 6.15;
  } else if (cursor.prevKind === 'boost_ramp') {
    dy = isPrecisionTarget ? 2.4 : 2.75;
  } else if (cursor.prevKind === 'sky_slide') {
    dy = isPrecisionTarget ? 2.3 : 2.95;
  } else if (cursor.prevKind === 'boost_ring_chain' || cursor.prevKind === 'launch_pad') {
    dy = 0.25;
  } else if (cursor.prevKind === 'wind_cannon') {
    dy = 0.45;
  } else if (cursor.prevKind === 'updraft') {
    dy = 1.05;
  } else if (spec.kind === 'bridge' || spec.kind === 'boost_ramp' || spec.kind === 'sky_slide') {
    dy = 0.9;
  } else if (spec.kind === 'pendulum_platform' || spec.kind === 'sky_barge' || spec.kind === 'flip_bridge') {
    dy = 1.65;
  } else if (isPrecisionTarget) {
    dy = idx % 2 === 0 ? 2.15 : 1.98;
  } else {
    dy = idx % 3 === 0 ? 2.35 : 2.15;
  }

  // Dragon-Path Wide Horizontal Spans (athletic & expansive while staying cleanly inside 2P chain + Cloud-Step!)
  const gapWave = ((idx * 29) % 4) * 0.14;
  const edgeGap =
    spec.gap ??
    (cursor.prevKind === 'sky_slide'
      ? isPrecisionTarget
        ? 4.4
        : 5.4
      : cursor.prevKind === 'boost_ramp'
        ? isPrecisionTarget
          ? 4.15
          : 5.05
        : cursor.prevKind === 'boost_ring_chain' || cursor.prevKind === 'launch_pad'
          ? 2.1
          : cursor.prevKind === 'wind_cannon'
            ? 2.2
            : cursor.prevKind === 'bounce'
              ? isPrecisionTarget
                ? 2.65
                : 3.35
              : cursor.prevKind === 'updraft'
                ? 2.75
                : spec.kind === 'bridge' || spec.kind === 'boost_ramp' || spec.kind === 'sky_slide'
                  ? 1.75
                  : spec.kind === 'sky_barge' || spec.kind === 'pendulum_platform'
                    ? 2.65
                    : spec.kind === 'flip_bridge'
                      ? 2.85
                      : spec.kind === 'pillar' || spec.kind === 'narrow_beam'
                        ? round2(2.85 + gapWave)
                        : spec.kind === 'crumble'
                          ? round2(2.95 + gapWave)
                          : round2(3.25 + gapWave));

  const centerDist = Math.max(3.2, cursor.exitRadius + entryRadius + edgeGap);

  let stage: LevelStage;
  let nextHeading = heading;

  if (spec.kind === 'sky_slide') {
    // v10 Mechanic #1: 6-Segment Sweeping Banked Sky-Slide (`弧形倾斜云道 / 竞速滑道`)!
    const curveDeg = spec.slideCurveDeg ?? (idx % 2 === 0 ? 68 : -68);
    const curveRad = (curveDeg * Math.PI) / 180;
    const segCount = 6;
    const segLen = 3.55;
    const totalRise = spec.slideRise ?? 3.4; // Sweeping uphill/launch wave curve!
    const startDist = cursor.exitRadius + edgeGap;
    let sx = cursor.x + dirX * startDist;
    let sy = cursor.y + dy;
    let sz = cursor.z + dirZ * startDist;
    const entryPoint: [number, number, number] = [round2(sx), round2(sy), round2(sz)];

    const segments: NonNullable<LevelStage['skySlide']>['segments'] = [];
    let curH = heading;
    const dH = curveRad / segCount;
    const bankSign = Math.sign(curveDeg) || 1;
    // Gentle dip-then-upturned ski-jump lip profile!
    const segDys = [-0.25, 0.15, 0.55, 0.85, 1.0, 1.1];
    const dyScale = totalRise / segDys.reduce((a, b) => a + b, 0);

    for (let k = 0; k < segCount; k++) {
      const segH = wrapAngle(curH + dH * (k + 0.5));
      const [sdx, sdz] = headingToDir(segH);
      const sDy = segDys[k] * dyScale;
      const horizStep = Math.sqrt(Math.max(1.0, segLen * segLen - sDy * sDy));
      const nx = sx + sdx * horizStep;
      const ny = sy + sDy;
      const nz = sz + sdz * horizStep;
      const midX = round2((sx + nx) * 0.5);
      const midY = round2((sy + ny) * 0.5);
      const midZ = round2((sz + nz) * 0.5);
      const pitch = Math.atan2(sDy, horizStep);
      const roll = -bankSign * 0.16 * Math.sin(((k + 0.5) / segCount) * Math.PI);
      segments.push({
        center: [midX, midY, midZ],
        yaw: round2(Math.atan2(sdx, sdz)),
        pitch: round2(pitch),
        roll: round2(roll),
        length: segLen,
      });
      sx = nx;
      sy = ny;
      sz = nz;
    }

    nextHeading = wrapAngle(heading + curveRad);
    const exitPoint: [number, number, number] = [round2(sx), round2(sy), round2(sz)];
    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'sky_slide',
      propTag,
      branch: 'main',
      position: [
        round2((entryPoint[0] + exitPoint[0]) * 0.5),
        round2((entryPoint[1] + exitPoint[1]) * 0.5),
        round2((entryPoint[2] + exitPoint[2]) * 0.5),
      ],
      size: [3.8, 0.82, segLen * segCount],
      rotationY: round2(travelYaw),
      skySlide: {
        entryPoint,
        exitPoint,
        width: 3.8,
        curveDeg,
        bankRad: 0.16,
        speedMult: 1.54,
        launchBonusVy: 3.1,
        segments,
      },
      isEndless,
    };
  } else if (spec.kind === 'boost_ring_chain') {
    // v10 Mechanic #2: 3-Ring Suspended Luminous Aerial Boost Tunnel (`串联空中风环加速隧道`)!
    const px = round2(cursor.x + dirX * centerDist);
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * centerDist);

    const curveDeg = spec.ringCurveDeg ?? (idx % 2 === 0 ? 34 : -34);
    const curveRad = (curveDeg * Math.PI) / 180;
    const totalSpan = spec.ringSpan ?? 24.5;
    const totalRise = spec.ringRise ?? 15.5;
    const ringCount = 3;

    // Anchor terrace at (px, py, pz); Ring 0 hovers cleanly 4.2m ahead & +2.2m up (easy 1-jump entry!)
    const pts: [number, number, number][] = [];
    let rx = px;
    let ry = py;
    let rz = pz;
    const stepHoriz = totalSpan / (ringCount + 0.55);
    const stepY = totalRise / (ringCount + 0.35);
    let curH = heading;

    for (let k = 0; k <= ringCount; k++) {
      const frac = k === 0 ? 0.58 : 1.0;
      const segH = wrapAngle(curH + (curveRad * k) / ringCount);
      const [sdx, sdz] = headingToDir(segH);
      rx += sdx * stepHoriz * frac;
      ry += k === 0 ? 2.2 : stepY;
      rz += sdz * stepHoriz * frac;
      pts.push([round2(rx), round2(ry), round2(rz)]);
    }

    const rings: NonNullable<LevelStage['boostRingChain']>['rings'] = [];
    for (let k = 0; k < ringCount; k++) {
      const p0 = pts[k];
      const p1 = pts[k + 1];
      const dx = p1[0] - p0[0];
      const dyR = p1[1] - p0[1];
      const dz = p1[2] - p0[2];
      const len = Math.hypot(dx, dyR, dz) || 1;
      // Exact parabolic flight velocity from Ring k to Ring k+1 (or exit hover) in ~0.58s under gravity!
      const flightT = k === ringCount - 1 ? 0.64 : 0.56;
      const gAbs = 27.2;
      const lvx = dx / flightT;
      const lvz = dz / flightT;
      const lvy = Math.min(22.5, Math.max(9.5, (dyR + 0.5 * gAbs * flightT * flightT) / flightT));
      rings.push({
        center: p0,
        dir: [round2(dx / len), round2(dyR / len), round2(dz / len)],
        launchVel: [round2(lvx), round2(lvy), round2(lvz)],
        radius: 2.35,
      });
    }

    nextHeading = wrapAngle(heading + curveRad);
    const exitPoint = pts[ringCount];
    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'boost_ring_chain',
      propTag,
      branch: 'main',
      position: [px, py, pz],
      size,
      rotationY: round2(travelYaw),
      boostRingChain: { rings, exitPoint },
      isEndless,
    };
  } else if (spec.kind === 'pendulum_platform') {
    // v10 Mechanic #3: Giant Slow-Swing Pendulum Cradle Platform (`巨型天工摆锤浮台`)!
    const armLen = 7.6;
    const maxAngle = 0.54;
    const swingHalfHoriz = Math.sin(maxAngle) * armLen; // ~3.9m smooth majestic swing each way!
    const deckRadius = 2.65;
    const startDist = cursor.exitRadius + edgeGap;
    const entX = round2(cursor.x + dirX * startDist);
    const entY = round2(cursor.y + dy);
    const entZ = round2(cursor.z + dirZ * startDist);

    const midX = round2(entX + dirX * (swingHalfHoriz + 0.6));
    const midY = round2(entY - 0.55);
    const midZ = round2(entZ + dirZ * (swingHalfHoriz + 0.6));

    const exX = round2(midX + dirX * (swingHalfHoriz + 0.6));
    const exY = round2(entY + 0.35);
    const exZ = round2(midZ + dirZ * (swingHalfHoriz + 0.6));

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'pendulum_platform',
      propTag,
      branch: 'main',
      position: [midX, midY, midZ],
      size: [deckRadius * 2, 1.1, deckRadius * 2],
      rotationY: round2(travelYaw),
      pendulumPlatform: {
        pivot: [midX, round2(midY + armLen), midZ],
        armLength: armLen,
        maxAngle,
        speed: 0.72,
        phase: round2((idx * 1.1) % 6.28),
        deckRadius,
        swingAxisYaw: round2(travelYaw),
        entryPoint: [entX, entY, entZ],
        exitPoint: [exX, exY, exZ],
      },
      isEndless,
    };
  } else if (spec.kind === 'launch_pad') {
    // v10 Mechanic #4: Directional Lotus Launch Pad (`定向弹射莲台 / 风压发射台`)!
    const px = round2(cursor.x + dirX * centerDist);
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * centerDist);

    const horizSpan = spec.launchSpan ?? 18.5;
    const vertRise = spec.launchRise ?? 10.5;
    const flightTime = 1.48;
    const gAbs = 27.2;
    const exX = round2(px + dirX * horizSpan);
    const exY = round2(py + vertRise);
    const exZ = round2(pz + dirZ * horizSpan);

    // Exact 3D ballistic parabola solving for crisp landing right above exitPoint!
    const vx = (dirX * horizSpan) / flightTime;
    const vz = (dirZ * horizSpan) / flightTime;
    const vy = Math.min(25.0, (vertRise + 1.1 + 0.5 * gAbs * flightTime * flightTime) / flightTime);

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'launch_pad',
      propTag,
      branch: 'main',
      position: [px, py, pz],
      size,
      rotationY: round2(travelYaw),
      launchPad: {
        radius: 2.15,
        launchVel: [round2(vx), round2(vy), round2(vz)],
        flightTime,
        exitPoint: [exX, exY, exZ],
      },
      isEndless,
    };
  } else if (spec.kind === 'flip_bridge') {
    // v10 Mechanic #5: 3-Panel Sequential Rhythm Flip-Bridge (`节奏翻转石板桥`)!
    const panelWidth = 3.4;
    const panelDepth = 3.0;
    const panelStep = 4.5;
    const panelCount = 3;
    const startDist = cursor.exitRadius + edgeGap + panelDepth * 0.48;
    const panels: NonNullable<LevelStage['flipBridge']>['panels'] = [];

    for (let k = 0; k < panelCount; k++) {
      const dist = startDist + k * panelStep;
      const pyK = round2(cursor.y + dy + k * 0.85);
      // Subtle serpentine lateral offset (+/- 0.7m) forces fun rhythmic S-hopping!
      const perpX = -dirZ;
      const perpZ = dirX;
      const lat = k === 1 ? (idx % 2 === 0 ? 0.65 : -0.65) : 0;
      panels.push({
        center: [
          round2(cursor.x + dirX * dist + perpX * lat),
          pyK,
          round2(cursor.z + dirZ * dist + perpZ * lat),
        ],
        yaw: round2(travelYaw),
        phaseOffset: round2(k * 0.85),
      });
    }

    const entryPoint = panels[0].center;
    const exitPoint = panels[panelCount - 1].center;
    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'flip_bridge',
      propTag,
      branch: 'main',
      position: [
        round2((entryPoint[0] + exitPoint[0]) * 0.5),
        round2((entryPoint[1] + exitPoint[1]) * 0.5),
        round2((entryPoint[2] + exitPoint[2]) * 0.5),
      ],
      size: [panelWidth, 0.78, panelStep * (panelCount - 1) + panelDepth],
      rotationY: round2(travelYaw),
      flipBridge: {
        entryPoint: [...entryPoint],
        exitPoint: [...exitPoint],
        panelWidth,
        panelDepth,
        cycleSec: 4.4,
        panels,
      },
      isEndless,
    };
  } else if (spec.kind === 'sky_barge') {
    // v10 Mechanic #6: Wide Smooth Sweeping Drifting Sky-Barge (`宽幅巡航浮空石舟`)!
    const deckW = 6.0;
    const deckD = 4.8;
    const span = spec.bargeSpan ?? 12.8;
    const rise = spec.bargeRise ?? 2.6;
    const bowSide = spec.bargeBowSide ?? (idx % 2 === 0 ? 1 : -1);
    const startDist = cursor.exitRadius + edgeGap + deckD * 0.48;

    const sx = round2(cursor.x + dirX * startDist);
    const sy = round2(cursor.y + dy);
    const sz = round2(cursor.z + dirZ * startDist);

    const ex = round2(sx + dirX * span);
    const ey = round2(sy + rise);
    const ez = round2(sz + dirZ * span);

    const perpX = -dirZ * bowSide;
    const perpZ = dirX * bowSide;
    const bowX = round2((sx + ex) * 0.5 + perpX * 3.4);
    const bowY = round2((sy + ey) * 0.5 + 0.5);
    const bowZ = round2((sz + ez) * 0.5 + perpZ * 3.4);

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'sky_barge',
      propTag,
      branch: 'main',
      position: [round2((sx + ex) * 0.5), round2((sy + ey) * 0.5), round2((sz + ez) * 0.5)],
      size: [deckW, 1.35, deckD],
      rotationY: round2(travelYaw),
      skyBarge: {
        startPoint: [sx, sy, sz],
        endPoint: [ex, ey, ez],
        arcBow: [bowX, bowY, bowZ],
        deckWidth: deckW,
        deckDepth: deckD,
        speed: 0.54,
        phase: round2((idx * 0.85) % 6.28),
        yaw: round2(travelYaw),
      },
      isEndless,
    };
  } else if (spec.kind === 'ruin_gauntlet') {
    // v10 Mechanic #7: Multi-Route Celestial Ruin Gauntlet (`多路径立体古殿复合段`)!
    const px = round2(cursor.x + dirX * (cursor.exitRadius + edgeGap + 3.9));
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * (cursor.exitRadius + edgeGap + 3.9));

    const entryPoint: [number, number, number] = [
      round2(px - dirX * 3.2),
      py,
      round2(pz - dirZ * 3.2),
    ];
    const exitPoint: [number, number, number] = [
      round2(px + dirX * 3.2),
      py,
      round2(pz + dirZ * 3.2),
    ];
    const highExitPoint: [number, number, number] = [
      round2(px + dirX * 2.2),
      round2(py + 4.9),
      round2(pz + dirZ * 2.2),
    ];

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'ruin_gauntlet',
      propTag,
      branch: 'main',
      position: [px, py, pz],
      size: [9.4, 2.1, 7.8],
      rotationY: round2(travelYaw),
      ruinGauntlet: {
        archYaw: round2(travelYaw),
        eaveHeight: 2.65,
        highBeamHeight: 4.9,
        entryPoint,
        exitPoint,
        highExitPoint,
      },
      isEndless,
    };
  } else if (spec.kind === 'bridge') {
    const startDist = cursor.exitRadius + edgeGap;
    const bx0 = round2(cursor.x + dirX * startDist);
    const by0 = round2(cursor.y + dy);
    const bz0 = round2(cursor.z + dirZ * startDist);
    const bLen = spec.bridgeLen ?? 13.4;
    const bRise = spec.bridgeRise ?? 6.2;
    const bx1 = round2(bx0 + dirX * bLen);
    const by1 = round2(by0 + bRise);
    const bz1 = round2(bz0 + dirZ * bLen);

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'bridge',
      propTag,
      branch: 'main',
      position: [round2((bx0 + bx1) * 0.5), round2((by0 + by1) * 0.5), round2((bz0 + bz1) * 0.5)],
      size: [size[0], size[1], bLen],
      bridgeStart: [bx0, by0, bz0],
      bridgeEnd: [bx1, by1, bz1],
      bridgeWidth: size[0],
      isEndless,
    };
  } else if (spec.kind === 'boost_ramp') {
    const startDist = cursor.exitRadius + edgeGap;
    const rx0 = round2(cursor.x + dirX * startDist);
    const ry0 = round2(cursor.y + dy);
    const rz0 = round2(cursor.z + dirZ * startDist);
    const rLen = spec.rampLen ?? 7.8;
    const pitchDeg = spec.rampPitchDeg ?? 19;
    const pitchRad = (pitchDeg * Math.PI) / 180;
    const horizLen = rLen * Math.cos(pitchRad);
    const rise = rLen * Math.sin(pitchRad);
    const rx1 = round2(rx0 + dirX * horizLen);
    const ry1 = round2(ry0 + rise);
    const rz1 = round2(rz0 + dirZ * horizLen);

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'boost_ramp',
      propTag,
      branch: 'main',
      position: [round2((rx0 + rx1) * 0.5), round2((ry0 + ry1) * 0.5), round2((rz0 + rz1) * 0.5)],
      size: [size[0], size[1], rLen],
      rotationY: round2(travelYaw),
      boostRamp: {
        start: [rx0, ry0, rz0],
        end: [rx1, ry1, rz1],
        width: size[0],
        pitchDeg,
        speedMult: 1.4,
        launchBonusVy: 2.45,
      },
      isEndless,
    };
  } else if (spec.kind === 'cantilever_ledge') {
    const turnSign: 1 | -1 = spec.cantileverTurn ?? (idx % 2 === 0 ? 1 : -1);
    const wingLen = 5.4;
    const wingWidth = 2.55;
    const startDist = cursor.exitRadius + edgeGap;
    const entX = round2(cursor.x + dirX * startDist);
    const entY = round2(cursor.y + dy);
    const entZ = round2(cursor.z + dirZ * startDist);

    const cornerDist = wingLen * 0.72;
    const cornerX = round2(entX + dirX * cornerDist);
    const cornerZ = round2(entZ + dirZ * cornerDist);

    nextHeading = wrapAngle(heading + turnSign * (Math.PI * 0.5));
    const [outX, outZ] = headingToDir(nextHeading);
    const exX = round2(cornerX + outX * cornerDist);
    const exZ = round2(cornerZ + outZ * cornerDist);

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: 'cantilever_ledge',
      propTag,
      branch: 'main',
      position: [cornerX, entY, cornerZ],
      size: [wingLen, 1.35, wingLen],
      rotationY: round2(travelYaw),
      cantilever: {
        wingLen,
        wingWidth,
        turnSign,
        entryPoint: [entX, entY, entZ],
        exitPoint: [exX, entY, exZ],
      },
      isEndless,
    };
  } else {
    const px = round2(cursor.x + dirX * centerDist);
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * centerDist);

    if (spec.kind === 'wind_cannon') {
      const horizReach = spec.cannonLen ?? 17.5;
      const vertRise = spec.cannonRise ?? 18.0;
      const jetVecLen = Math.hypot(horizReach, vertRise);
      const jdx = (dirX * horizReach) / jetVecLen;
      const jdy = vertRise / jetVecLen;
      const jdz = (dirZ * horizReach) / jetVecLen;
      const originY = round2(py + 1.55);
      const exitX = round2(px + jdx * jetVecLen);
      const exitY = round2(py + vertRise);
      const exitZ = round2(pz + jdz * jetVecLen);

      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'wind_cannon',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        rotationY: round2(travelYaw),
        windCannon: {
          origin: [px, originY, pz],
          dir: [round2(jdx), round2(jdy), round2(jdz)],
          length: round2(jetVecLen),
          radius: 2.55,
          targetSpeed: spec.cannonSpeed ?? 20.5,
          exitPoint: [exitX, exitY, exitZ],
        },
        isEndless,
      };
    } else if (spec.kind === 'broken_bridge' || spec.kind === 'narrow_beam') {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: spec.kind,
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        rotationY: round2(travelYaw),
        isEndless,
      };
    } else if (spec.kind === 'celestial_gear') {
      const spin = (spec.spinDir ?? (idx % 2 === 0 ? 1 : -1)) * (spec.zone === 'celestial' ? 0.38 : 0.32);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'celestial_gear',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        celestialGear: {
          radius: size[0] * 0.5,
          rimWidth: 1.6,
          spokeWidth: 1.5,
          speed: spin,
        },
        isEndless,
      };
    } else if (spec.kind === 'pillar') {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'pillar',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        rotationY: round2((idx * 0.73) % (Math.PI * 2)),
        isEndless,
      };
    } else if (spec.kind === 'bounce') {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'bounce',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        bounce: { power: 19.8, radius: 1.75 },
        isEndless,
      };
    } else if (spec.kind === 'crumble') {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'crumble',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        isEndless,
      };
    } else if (spec.kind === 'seesaw') {
      const yawForXAlongDir = Math.atan2(-dirZ, dirX);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'seesaw',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        rotationY: round2(yawForXAlongDir),
        seesaw: { length: size[0], width: size[2], maxTiltRad: 0.30 },
        isEndless,
      };
    } else if (spec.kind === 'windmill') {
      const spin = (spec.spinDir ?? (idx % 2 === 0 ? 1 : -1)) * (spec.zone === 'celestial' ? 0.40 : 0.34);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'windmill_walk',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        windmillWalk: { bladeSpan: size[0], bladeWidth: size[2], speed: spin },
        isEndless,
      };
    } else if (spec.kind === 'pendulum') {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'pendulum',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        rotationY: round2(travelYaw),
        pendulum: {
          pivotHeight: 6.2,
          armLength: 5.0,
          maxAngle: 0.72,
          speed: spec.zone === 'snowpeak' || spec.zone === 'celestial' ? 1.48 : 1.32,
          phase: round2((idx * 0.9) % 6.28),
        },
        isEndless,
      };
    } else if (spec.kind === 'crosswind') {
      const yawForXAlongDir = Math.atan2(-dirZ, dirX);
      const perpX = -dirZ;
      const perpZ = dirX;
      const mag = (spec.windMag ?? 4.2) * (idx % 2 === 0 ? 1 : -1);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'crosswind',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        rotationY: round2(yawForXAlongDir),
        crosswind: {
          force: [round2(perpX * mag), 0, round2(perpZ * mag)],
          zoneSize: [size[0] + 1.4, 5.2, 5.4],
        },
        isEndless,
      };
    } else if (spec.kind === 'updraft') {
      const upH = spec.upHeight ?? 24.0;
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'updraft',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        updraft: { offset: [round2(dirX * 0.9), 0, round2(dirZ * 0.9)], radius: 3.15, height: upH },
        isEndless,
      };
    } else {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'static',
        propTag,
        branch: 'main',
        position: [px, py, pz],
        size,
        checkpoint:
          spec.kind === 'checkpoint'
            ? {
                id: spec.cpId ?? `cp_${id.toLowerCase()}`,
                label: `${spec.name} (${Math.round(py)}m)`,
              }
            : undefined,
        isEndless,
      };
    }
  }

  const exitPt = getStageExitPoint(stage);
  cursor.x = exitPt[0];
  cursor.y = exitPt[1];
  cursor.z = exitPt[2];
  cursor.heading = nextHeading;
  cursor.exitRadius = getStageExitRadius(stage);
  cursor.index = idx;
  cursor.prevKind = spec.kind;
  cursor.prevBouncePower = stage.bounce?.power ?? 19.8;
  cursor.prevBoostSpeedMult = stage.skySlide?.speedMult ?? stage.boostRamp?.speedMult ?? 1.0;
  cursor.prevBoostLaunchVy = stage.skySlide?.launchBonusVy ?? stage.boostRamp?.launchBonusVy ?? 0;

  return stage;
}

function buildRiskRewardShortcut(
  shortcutId: string,
  label: string,
  forkStage: LevelStage,
  rejoinStage: LevelStage,
  sideSign: 1 | -1,
  baseIndex: number,
  skippedMainCount: number
): { stages: LevelStage[]; def: ShortcutBranchDef } {
  const fExit = getStageExitPoint(forkStage);
  const fRad = getStageExitRadius(forkStage);
  const rEntry = getStageEntryPoint(rejoinStage);
  const rRad = getStageEntryRadius(rejoinStage);

  const chordDx = rEntry[0] - fExit[0];
  const chordDz = rEntry[2] - fExit[2];
  const chordHoriz = Math.hypot(chordDx, chordDz) || 1;
  const cdx = chordDx / chordHoriz;
  const cdz = chordDz / chordHoriz;

  const perpX = -cdz * sideSign;
  const perpZ = cdx * sideSign;
  const bowAngle = sideSign * 0.62;
  const cosB = Math.cos(bowAngle);
  const sinB = Math.sin(bowAngle);
  const outDx = cdx * cosB - cdz * sinB;
  const outDz = cdx * sinB + cdz * cosB;
  const outYaw = Math.atan2(outDx, outDz);

  const outStages: LevelStage[] = [];

  const rampGap = 1.65;
  const rLen = 7.4;
  const pitchDeg = 20;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const rx0 = round2(fExit[0] + outDx * (fRad + rampGap));
  const ry0 = round2(fExit[1] + 0.8);
  const rz0 = round2(fExit[2] + outDz * (fRad + rampGap));
  const rx1 = round2(rx0 + outDx * (rLen * Math.cos(pitchRad)));
  const ry1 = round2(ry0 + rLen * Math.sin(pitchRad));
  const rz1 = round2(rz0 + outDz * (rLen * Math.cos(pitchRad)));

  outStages.push({
    id: `${shortcutId}_1`,
    index: baseIndex + 1,
    name: `${label} · 符文加速跳台`,
    zone: forkStage.zone,
    type: 'boost_ramp',
    propTag: 'rune_boost_ramp',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [round2((rx0 + rx1) * 0.5), round2((ry0 + ry1) * 0.5), round2((rz0 + rz1) * 0.5)],
    size: [2.9, 0.8, rLen],
    rotationY: round2(outYaw),
    boostRamp: {
      start: [rx0, ry0, rz0],
      end: [rx1, ry1, rz1],
      width: 2.9,
      pitchDeg,
      speedMult: 1.42,
      launchBonusVy: 2.5,
    },
  });

  const cRad = 1.42;
  const boostJumpGap = 4.4;
  const cx = round2(rx1 + outDx * (0.68 + cRad + boostJumpGap));
  const cy = round2(ry1 + 2.35);
  const cz = round2(rz1 + outDz * (0.68 + cRad + boostJumpGap));

  outStages.push({
    id: `${shortcutId}_2`,
    index: baseIndex + 2,
    name: `${label} · 凌空脆石踏点`,
    zone: forkStage.zone,
    type: 'crumble',
    propTag: 'crumble_stone',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [cx, cy, cz],
    size: [2.84, 1.15, 2.84],
  });

  const toRejoinX = rEntry[0] - cx;
  const toRejoinZ = rEntry[2] - cz;
  const toRejoinH = Math.hypot(toRejoinX, toRejoinZ) || 1;
  const tx = toRejoinX / toRejoinH;
  const tz = toRejoinZ / toRejoinH;
  const canRad = 2.15;
  const canGap = 2.75;
  const wx = round2(cx + tx * (cRad + canRad + canGap) + perpX * 0.45);
  const wy = round2(cy + 1.9);
  const wz = round2(cz + tz * (cRad + canRad + canGap) + perpZ * 0.45);

  const jetDx = rEntry[0] - wx;
  const jetDz = rEntry[2] - wz;
  const jetHoriz = Math.hypot(jetDx, jetDz) || 1;
  const jetStopHoriz = Math.max(2.0, jetHoriz - rRad * 0.45);
  const targetX = wx + (jetDx / jetHoriz) * jetStopHoriz;
  const targetZ = wz + (jetDz / jetHoriz) * jetStopHoriz;
  const targetY = Math.max(wy + 3.2, rEntry[1] + 1.35);
  const originY = round2(wy + 1.55);
  const vDx = targetX - wx;
  const vDy = targetY - wy;
  const vDz = targetZ - wz;
  const vLen = Math.hypot(vDx, vDy, vDz) || 1;

  outStages.push({
    id: `${shortcutId}_3`,
    index: baseIndex + 3,
    name: `${label} · 捷径斜向风炮`,
    zone: rejoinStage.zone,
    type: 'wind_cannon',
    propTag: 'directional_cannon',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [wx, wy, wz],
    size: [4.3, 2.0, 4.3],
    rotationY: round2(Math.atan2(vDx, vDz)),
    windCannon: {
      origin: [wx, originY, wz],
      dir: [round2(vDx / vLen), round2(vDy / vLen), round2(vDz / vLen)],
      length: round2(vLen),
      radius: 2.65,
      targetSpeed: Math.min(24.5, Math.max(19.0, vLen * 0.94)),
      exitPoint: [round2(targetX), round2(targetY), round2(targetZ)],
    },
  });

  return {
    stages: outStages,
    def: {
      id: shortcutId,
      label,
      zone: forkStage.zone,
      forkStageId: forkStage.id,
      rejoinStageId: rejoinStage.id,
      stageIds: outStages.map((s) => s.id),
      skippedMainCount,
    },
  };
}

/**
 * Builds the v10 Dragon-Path Wide-Span Course (134+ Main Spine Stages + 4 Speedrun Shortcuts):
 * - Sweeping 60°–135° dragon S-turns, wide valley vaults, and 5–8 stage panoramic sightlines!
 * - Features ALL 7 new v10 interactive mechanics right from the opening meadow all the way to 670m Summit & 1500m+ Endless!
 * - Preserves S01 (`start`), S10 (`crumble`), and all 13 checkpoint IDs for 100% room-hub compatibility!
 */
function buildCoreCourse(): {
  stages: LevelStage[];
  mainStages: LevelStage[];
  shortcuts: ShortcutBranchDef[];
  finalCursor: CursorState;
} {
  const mainStages: LevelStage[] = [];

  // S01: Starting Sky-Island Meadow Terrace
  const startStage: LevelStage = {
    id: 'S01',
    index: 1,
    name: '云海苔原起点',
    zone: 'tundra',
    type: 'static',
    propTag: 'start_meadow',
    branch: 'main',
    position: [0, 0, 0],
    size: [8.8, 2.6, 8.8],
    checkpoint: { id: 'start', label: '云海苔原起点 (0m)', spawnOffset: [0, 1.85, 0.7] },
  };
  mainStages.push(startStage);

  // S02: Carved Ivory Sky Pillar straight ahead (-Z) -> clean sightline into our sweeping Banked Sky-Slide!
  const s02: LevelStage = {
    id: 'S02',
    index: 2,
    name: '苔原起跳玉柱',
    zone: 'tundra',
    type: 'pillar',
    propTag: 'stone_pillar',
    branch: 'main',
    position: [0, 1.85, -8.55],
    size: [2.45, 4.4, 2.45],
  };
  mainStages.push(s02);

  const cursor: CursorState = {
    x: 0,
    y: 1.85,
    z: -8.55,
    heading: 0,
    exitRadius: 1.18,
    index: 2,
    prevKind: 'pillar',
    prevBouncePower: 19.8,
    prevBoostSpeedMult: 1.0,
    prevBoostLaunchVy: 0,
  };

  // Plan starts at S03! IMPORTANT: S10 (plan index 7) MUST be kind: 'crumble' for room-hub/sessions.test.mjs!
  const plan: StepSpec[] = [
    // ================= BIOME 1: 云海苔原 (0m – 115m) =================
    // S03: Sweeping Banked Sky-Slide right off the opening pillar! (curves +68° right!)
    { kind: 'sky_slide', name: '云海首座弧形云道', zone: 'tundra', turnDeg: 0, slideCurveDeg: 68, slideRise: 3.6 },
    // S04: Wide Cloud-Step Landing Terrace after flying off the Sky-Slide!
    { kind: 'pad', name: '游龙飞跃观云坪', zone: 'tundra', turnDeg: -12, gap: 4.8 },
    // S05: Sharp -88° dragon left-turn into a 3-Ring Sky Boost Tunnel!
    { kind: 'boost_ring_chain', name: '苔原三连鎏金风环', zone: 'tundra', turnDeg: -88, ringCurveDeg: -36, ringSpan: 24.0, ringRise: 16.0 },
    // S06: Sweeping Ruin Arch Landing Pad
    { kind: 'pad', name: '松影穿云坪', zone: 'tundra', turnDeg: 0, gap: 2.0 },
    // S07: Wide +78° right turn into Rhythm Flip-Bridge!
    { kind: 'flip_bridge', name: '林海节奏翻转石桥', zone: 'tundra', turnDeg: 78 },
    // S08: Multi-Route Celestial Ruin Gauntlet #1 (arch + outer eave mantle + high beam!)
    { kind: 'ruin_gauntlet', name: '苔原古殿立体穿行台', zone: 'tundra', turnDeg: -22 },
    // S09: Broad curved sweep to S10 crumble!
    { kind: 'pillar', name: '游龙踏云玉柱 I', zone: 'tundra', turnDeg: -72 },
    // S10: MANDATORY 'crumble' stage (verified by room-hub/sessions.test.mjs!)
    { kind: 'crumble', name: '裂苔符文脆石 I', zone: 'tundra', turnDeg: 18 },
    // S11: Sweeping Bridge up to Mid-Tundra Checkpoint!
    { kind: 'bridge', name: '林海长悬云木栈桥', zone: 'tundra', turnDeg: -65, bridgeLen: 13.6, bridgeRise: 6.2 },
    // S12: Checkpoint 2
    { kind: 'checkpoint', name: '苔原林冠观景台', zone: 'tundra', cpId: 'cp_tundra_mid', turnDeg: 0 },
    // S13: +95° Dragon Hairpin onto Wide Drifting Sky-Barge!
    { kind: 'sky_barge', name: '云海巡航浮空石舟 I', zone: 'tundra', turnDeg: 95, bargeSpan: 13.0, bargeRise: 3.2, bargeBowSide: 1 },
    // S14: Directional Lotus Launch Pad vaulting across the cloud valley!
    { kind: 'launch_pad', name: '苔原定向弹射莲台 I', zone: 'tundra', turnDeg: -68, launchSpan: 19.0, launchRise: 12.0 },
    // S15: Landing terrace catching the lotus flight
    { kind: 'pad', name: '云雾接风坪', zone: 'tundra', turnDeg: 0, gap: 2.0 },
    // S16: Giant Slow-Swing Pendulum Platform!
    { kind: 'pendulum_platform', name: '天工巨摆悬吊古台 I', zone: 'tundra', turnDeg: -82 },
    // S17: Plunge -3.2m Dive-and-Launch into Wind Cannon!
    { kind: 'wind_cannon', name: '苔原失重俯冲风炮', zone: 'tundra', turnDeg: 65, dy: -3.2, gap: 3.1, cannonLen: 18.0, cannonRise: 24.0, cannonSpeed: 22.0 },
    // S18: High ridge pillar & updraft into Aqueduct!
    { kind: 'pad', name: '苔崖接云坪', zone: 'tundra', turnDeg: 0 },
    { kind: 'updraft', name: '云海林间升流柱', zone: 'tundra', turnDeg: -74, upHeight: 28.0 },
    { kind: 'checkpoint', name: '古水道入口露台', zone: 'aqueduct', cpId: 'cp_aqueduct_start', turnDeg: 0, forkId: 'SC1' },

    // ================= BIOME 2: 断桥古水道 (115m – 225m) =================
    // Chapter 3: Aqueduct Dragon-Sweep (Parallel Shortcut SC1!)
    { kind: 'broken_bridge', name: '古水道残拱桥 I', zone: 'aqueduct', turnDeg: -68 },
    { kind: 'sky_slide', name: '古渠弧形倾云滑道', zone: 'aqueduct', turnDeg: 25, slideCurveDeg: 75, slideRise: 3.2 },
    { kind: 'pad', name: '古拱接云台', zone: 'aqueduct', propTag: 'aqueduct_arch', turnDeg: 0, gap: 4.9 },
    { kind: 'flip_bridge', name: '水道节奏翻板桥', zone: 'aqueduct', turnDeg: 82 },
    { kind: 'pad', name: '水道合流观景台', zone: 'aqueduct', turnDeg: 10, rejoinId: 'SC1' },
    // Chapter 4: Cantilever + Barge + Boost Ring Tunnel
    { kind: 'cantilever_ledge', name: '水道 L 型悬挑转角', zone: 'aqueduct', turnDeg: 0, cantileverTurn: -1 },
    { kind: 'sky_barge', name: '古水道巡航浮舟', zone: 'aqueduct', turnDeg: -15, bargeSpan: 13.5, bargeRise: 3.6, bargeBowSide: -1 },
    { kind: 'ruin_gauntlet', name: '水门多路径立体古殿', zone: 'aqueduct', turnDeg: 74 },
    { kind: 'boost_ring_chain', name: '水雾三连空中风环', zone: 'aqueduct', turnDeg: -85, ringCurveDeg: 40, ringSpan: 24.5, ringRise: 16.5 },
    { kind: 'pad', name: '叠水落点石台', zone: 'aqueduct', turnDeg: 0, gap: 2.0 },
    { kind: 'checkpoint', name: '断桥古水门', zone: 'aqueduct', cpId: 'cp_aqueduct_mid', turnDeg: 18 },
    { kind: 'pillar', name: '孤立玉石水柱 I', zone: 'aqueduct', turnDeg: -75 },
    { kind: 'pillar', name: '孤立玉石水柱 II', zone: 'aqueduct', turnDeg: 92 },
    { kind: 'crumble', name: '崩落闸砖脆石', zone: 'aqueduct', turnDeg: -68 },
    // Dive-and-Launch #2: Plunge -3.6m into Lotus Launch Pad!
    { kind: 'launch_pad', name: '俯冲弹射青莲台', zone: 'aqueduct', turnDeg: 22, dy: -3.6, gap: 3.2, launchSpan: 19.5, launchRise: 13.5 },
    { kind: 'broken_bridge', name: '高架水道残拱桥', zone: 'aqueduct', turnDeg: 0, gap: 2.0 },
    { kind: 'pendulum_platform', name: '水闸巨型摆锤浮台', zone: 'aqueduct', turnDeg: 84 },
    { kind: 'bridge', name: '崖畔高悬木栈桥', zone: 'aqueduct', turnDeg: -72, bridgeLen: 13.4, bridgeRise: 6.4 },
    { kind: 'updraft', name: '水道升云气流柱', zone: 'aqueduct', turnDeg: 68, upHeight: 30.0 },
    { kind: 'checkpoint', name: '风车悬崖前哨', zone: 'windmill', cpId: 'cp_windmill_start', turnDeg: 0 },

    // ================= BIOME 3: 巨型风车崖 (225m – 335m) =================
    // Chapter 5: Autumn Sky-Ridge Gears + Wide Banked Sky-Slide + Boost Rings!
    { kind: 'celestial_gear', name: '风崖青铜齿轮环 I', zone: 'windmill', turnDeg: -68, spinDir: 1 },
    { kind: 'narrow_beam', name: '风崖悬吊窄梁 I', zone: 'windmill', turnDeg: 78 },
    { kind: 'sky_slide', name: '风崖俯冲大弯云道', zone: 'windmill', turnDeg: 0, slideCurveDeg: -82, slideRise: 3.4 },
    { kind: 'windmill', name: '巨型天工风车翼', zone: 'windmill', turnDeg: 12, gap: 4.8, spinDir: -1 },
    { kind: 'flip_bridge', name: '疾风节奏翻转石桥', zone: 'windmill', turnDeg: 88 },
    { kind: 'ruin_gauntlet', name: '风崖双层古殿复合台', zone: 'windmill', turnDeg: -72 },
    { kind: 'crosswind', name: '横风窄木梁 I', zone: 'windmill', turnDeg: 65, windMag: 4.2 },
    { kind: 'bounce', name: '金秋弹跃灵菇', zone: 'windmill', turnDeg: -78 },
    { kind: 'bridge', name: '风崖索道木桥', zone: 'windmill', turnDeg: 22, bridgeLen: 13.6, bridgeRise: 6.4 },
    { kind: 'checkpoint', name: '巨型风车观景台', zone: 'windmill', cpId: 'cp_windmill_mid', turnDeg: 0, forkId: 'SC2' },
    // Chapter 6: Windmill Outer Arc (Parallel Shortcut SC2!)
    { kind: 'sky_barge', name: '风崖巡航浮空石舟', zone: 'windmill', turnDeg: -72, bargeSpan: 13.5, bargeRise: 3.8, bargeBowSide: 1 },
    { kind: 'pendulum_platform', name: '风塔巨型摆锤浮台', zone: 'windmill', turnDeg: 78 },
    { kind: 'boost_ring_chain', name: '风车崖三连加速风环', zone: 'windmill', turnDeg: 72, ringCurveDeg: -38, ringSpan: 25.0, ringRise: 17.5 },
    { kind: 'pad', name: '风车塔顶合流台', zone: 'windmill', propTag: 'ruin_arch', turnDeg: 0, gap: 2.0, rejoinId: 'SC2' },
    // Dive-and-Launch #3: Plunge -3.8m into Wind Cannon!
    { kind: 'wind_cannon', name: '风崖失重斜风炮', zone: 'windmill', turnDeg: -92, dy: -3.8, gap: 3.2, cannonLen: 18.5, cannonRise: 24.0, cannonSpeed: 22.8 },
    { kind: 'seesaw', name: '悬风跷跷平衡梁', zone: 'windmill', turnDeg: 0 },
    { kind: 'launch_pad', name: '风崖飞渡弹射莲台', zone: 'windmill', turnDeg: 82, launchSpan: 19.5, launchRise: 13.0 },
    { kind: 'bridge', name: '石林衔接吊桥', zone: 'windmill', turnDeg: 0, gap: 2.0, bridgeLen: 13.4, bridgeRise: 6.3 },
    { kind: 'checkpoint', name: '浮空石林前门', zone: 'pillars', cpId: 'cp_pillars_start', turnDeg: 0 },

    // ================= BIOME 4: 浮空石林遗迹 (335m – 445m) =================
    // Chapter 7: Serpentine Pillar Slalom + Sky-Slide + Ruin Gauntlet
    { kind: 'ruin_gauntlet', name: '石林天门多路径古殿', zone: 'pillars', turnDeg: 0 },
    { kind: 'boost_ramp', name: '穿门符文冲刺坡', zone: 'pillars', turnDeg: -68 },
    { kind: 'pillar', name: '游龙蛇形玉柱 I', zone: 'pillars', turnDeg: 0, gap: 4.4 },
    { kind: 'pillar', name: '游龙蛇形玉柱 II', zone: 'pillars', turnDeg: 95 },
    { kind: 'pillar', name: '游龙蛇形玉柱 III', zone: 'pillars', turnDeg: -105 },
    { kind: 'sky_slide', name: '石林回环弧形滑道', zone: 'pillars', turnDeg: 78, slideCurveDeg: 80, slideRise: 3.4 },
    { kind: 'crumble', name: '断柱危石 I', zone: 'pillars', turnDeg: 0, gap: 4.5 },
    { kind: 'flip_bridge', name: '石林节奏翻板长桥', zone: 'pillars', turnDeg: -75 },
    { kind: 'pendulum', name: '石林巨摆古道', zone: 'pillars', turnDeg: 68 },
    { kind: 'checkpoint', name: '浮空石林中心碑台', zone: 'pillars', cpId: 'cp_pillars_mid', turnDeg: 0, forkId: 'SC3' },
    // Chapter 8: Pillar Valley Gauntlet (Parallel Shortcut SC3!)
    { kind: 'pendulum_platform', name: '石林天工摆锤浮台', zone: 'pillars', turnDeg: -75 },
    { kind: 'celestial_gear', name: '石林青铜齿轮环', zone: 'pillars', turnDeg: 82, spinDir: 1 },
    { kind: 'launch_pad', name: '石林跨谷弹射莲台', zone: 'pillars', turnDeg: 68, launchSpan: 19.5, launchRise: 13.5 },
    { kind: 'pad', name: '断林合流石拱台', zone: 'pillars', propTag: 'ruin_arch', turnDeg: 0, gap: 2.0, rejoinId: 'SC3' },
    // Climax Combo: Sky-Barge -> Boost Ring Chain -> Sky-Slide -> Ruin Gauntlet -> Wind Cannon -> Bridge!
    { kind: 'sky_barge', name: '石林深渊浮空石舟', zone: 'pillars', turnDeg: -88, bargeSpan: 13.8, bargeRise: 3.6, bargeBowSide: -1 },
    { kind: 'boost_ring_chain', name: '石林穿云三连风环', zone: 'pillars', turnDeg: 72, ringCurveDeg: 42, ringSpan: 25.0, ringRise: 18.0 },
    { kind: 'pad', name: '石林飞云接坪', zone: 'pillars', turnDeg: 0, gap: 2.0 },
    { kind: 'sky_slide', name: '石林断崖倾云滑道', zone: 'pillars', turnDeg: -82, slideCurveDeg: -74, slideRise: 3.8 },
    { kind: 'bounce', name: '石林拔高灵菇', zone: 'pillars', turnDeg: 14, gap: 4.5 },
    { kind: 'wind_cannon', name: '石林穿云斜风炮', zone: 'pillars', turnDeg: 76, cannonLen: 18.0, cannonRise: 22.0, cannonSpeed: 22.5 },
    { kind: 'cantilever_ledge', name: '雪线 L 型悬挑台', zone: 'pillars', turnDeg: 0, gap: 2.0, cantileverTurn: 1 },
    { kind: 'bridge', name: '雪线悬索栈桥', zone: 'pillars', turnDeg: 0, bridgeLen: 13.6, bridgeRise: 6.4 },
    { kind: 'checkpoint', name: '雪峰残垣入口台', zone: 'snowpeak', cpId: 'cp_snowpeak_start', turnDeg: 0 },

    // ================= BIOME 5: 高空雪峰残垣 (445m – 555m) =================
    // Chapter 9: Alpine Dragon-Turns + Flip-Bridge + Banked Sky-Slide
    { kind: 'broken_bridge', name: '雪峰白石残拱桥', zone: 'snowpeak', turnDeg: -65 },
    { kind: 'flip_bridge', name: '霜峰节奏翻转石桥', zone: 'snowpeak', turnDeg: 85 },
    { kind: 'ruin_gauntlet', name: '雪峰双檐古殿复合台', zone: 'snowpeak', turnDeg: -78 },
    { kind: 'sky_slide', name: '冰崖大回环倾云滑道', zone: 'snowpeak', turnDeg: 68, slideCurveDeg: -78, slideRise: 3.6 },
    { kind: 'pad', name: '雪峰残庙接云台', zone: 'snowpeak', propTag: 'snow_shrine', turnDeg: 0, gap: 4.9 },
    { kind: 'pillar', name: '雪峰连跃玉柱 I', zone: 'snowpeak', turnDeg: 78 },
    { kind: 'pillar', name: '雪峰连跃玉柱 II', zone: 'snowpeak', turnDeg: -88 },
    { kind: 'crosswind', name: '雪暴窄木梁', zone: 'snowpeak', turnDeg: 74, windMag: 4.6 },
    { kind: 'pendulum_platform', name: '雪峰巨型摆锤浮台', zone: 'snowpeak', turnDeg: -76 },
    { kind: 'bridge', name: '雪岭悬索栈桥', zone: 'snowpeak', turnDeg: 68, bridgeLen: 13.6, bridgeRise: 6.4 },
    { kind: 'checkpoint', name: '高空雪峰残垣哨台', zone: 'snowpeak', cpId: 'cp_snowpeak_mid', turnDeg: 0 },
    // Chapter 10: Dive-Launch + Sky-Barge + Boost Rings into Celestial Temple!
    { kind: 'launch_pad', name: '冰崖失重弹射莲台', zone: 'snowpeak', turnDeg: -84, dy: -4.0, gap: 3.2, launchSpan: 20.0, launchRise: 14.5 },
    { kind: 'celestial_gear', name: '冰封天工齿轮环', zone: 'snowpeak', turnDeg: 0, gap: 2.0, spinDir: 1 },
    { kind: 'sky_barge', name: '雪巅巡航浮空石舟', zone: 'snowpeak', turnDeg: 88, bargeSpan: 14.0, bargeRise: 4.0, bargeBowSide: 1 },
    { kind: 'narrow_beam', name: '霜峰悬吊木梁', zone: 'snowpeak', turnDeg: -72 },
    { kind: 'boost_ring_chain', name: '雪巅凌云三连风环', zone: 'snowpeak', turnDeg: 68, ringCurveDeg: -38, ringSpan: 25.0, ringRise: 18.5 },
    { kind: 'pad', name: '冰冠接风台', zone: 'snowpeak', turnDeg: 0, gap: 2.0 },
    { kind: 'updraft', name: '雪巅寒流升空柱', zone: 'snowpeak', turnDeg: -78, upHeight: 28.0 },
    { kind: 'bridge', name: '苍穹圣阶引桥', zone: 'snowpeak', turnDeg: 65, bridgeLen: 13.8, bridgeRise: 6.5 },
    { kind: 'checkpoint', name: '苍穹金色神殿前门', zone: 'celestial', cpId: 'cp_celestial_start', turnDeg: 0 },

    // ================= BIOME 6: 苍穹金色神殿 (555m – 670m+) =================
    // Chapter 11: Grand Celestial Symphony combining ALL 7 Mechanics!
    { kind: 'sky_slide', name: '圣殿黄金弧形云道', zone: 'celestial', turnDeg: 0, slideCurveDeg: 74, slideRise: 3.8 },
    { kind: 'celestial_gear', name: '苍穹黄金齿轮环 I', zone: 'celestial', turnDeg: 0, gap: 4.8, spinDir: 1 },
    { kind: 'ruin_gauntlet', name: '苍穹立体神殿长廊', zone: 'celestial', turnDeg: -82 },
    { kind: 'flip_bridge', name: '圣庭节奏金石翻桥', zone: 'celestial', turnDeg: 78 },
    { kind: 'pendulum_platform', name: '苍穹黄金摆锤浮台', zone: 'celestial', turnDeg: -72 },
    { kind: 'boost_ramp', name: '圣庭黄金冲刺跳台', zone: 'celestial', turnDeg: 76 },
    { kind: 'crumble', name: '碎金试炼脆石 I', zone: 'celestial', turnDeg: 0, gap: 4.2 },
    { kind: 'pillar', name: '苍穹玉石华柱 I', zone: 'celestial', turnDeg: -84 },
    { kind: 'bridge', name: '苍穹玉石天阶 I', zone: 'celestial', turnDeg: 68, bridgeLen: 13.8, bridgeRise: 6.5 },
    { kind: 'checkpoint', name: '黄金星盘圣庭', zone: 'celestial', cpId: 'cp_celestial_mid', turnDeg: 0, forkId: 'SC4' },
    // Chapter 12: Final Ascent Climax (Parallel Shortcut SC4!)
    { kind: 'sky_barge', name: '苍穹黄金巡航石舟', zone: 'celestial', turnDeg: -75, bargeSpan: 14.0, bargeRise: 4.0, bargeBowSide: -1 },
    { kind: 'launch_pad', name: '圣庭飞天弹射莲台', zone: 'celestial', turnDeg: 82, launchSpan: 20.0, launchRise: 14.0 },
    { kind: 'pad', name: '神殿朝圣合流坪', zone: 'celestial', turnDeg: 0, gap: 2.0, rejoinId: 'SC4' },
    { kind: 'sky_slide', name: '登顶终章回环云道', zone: 'celestial', turnDeg: 72, slideCurveDeg: -75, slideRise: 3.8 },
    { kind: 'boost_ring_chain', name: '登顶终章三连鎏金风环', zone: 'celestial', turnDeg: 0, gap: 4.4, ringCurveDeg: 36, ringSpan: 25.0, ringRise: 19.0 },
    { kind: 'windmill', name: '旋转黄金星盘', zone: 'celestial', turnDeg: 0, gap: 2.0, spinDir: 1 },
    { kind: 'ruin_gauntlet', name: '神殿终极天门长廊', zone: 'celestial', turnDeg: -76 },
    { kind: 'bounce', name: '苍穹圣光跃菇', zone: 'celestial', turnDeg: 68 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶', zone: 'celestial', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 6.6 },
    { kind: 'pillar', name: '登顶礼仪玉柱', zone: 'celestial', turnDeg: 0 },
  ];

  const forkMap = new Map<string, { forkStage: LevelStage; forkMainIdx: number }>();
  const rejoinPairs: { id: string; forkStage: LevelStage; rejoinStage: LevelStage; skippedCount: number }[] = [];

  for (let i = 0; i < plan.length; i++) {
    const spec = plan[i];
    const st = createStageFromStep(spec, cursor, 'S', mainStages.length + 1, false);
    mainStages.push(st);
    if (spec.forkId) {
      forkMap.set(spec.forkId, { forkStage: st, forkMainIdx: mainStages.length - 1 });
    }
    if (spec.rejoinId) {
      const fk = forkMap.get(spec.rejoinId);
      if (fk) {
        rejoinPairs.push({
          id: spec.rejoinId,
          forkStage: fk.forkStage,
          rejoinStage: st,
          skippedCount: Math.max(1, mainStages.length - 1 - fk.forkMainIdx - 1),
        });
      }
    }
  }

  // Final Grand Summit Sanctuary Stage
  const summitSize: [number, number, number] = [11.8, 2.8, 11.8];
  const [sdx, sdz] = headingToDir(cursor.heading);
  const summitDist = cursor.exitRadius + summitSize[0] * 0.48 + 2.85;
  const summitY = round2(cursor.y + 2.05);
  const summitStage: LevelStage = {
    id: `S${mainStages.length + 1}`,
    index: mainStages.length + 1,
    name: '苍穹金色神殿终点',
    zone: 'celestial',
    type: 'static',
    propTag: 'summit_altar',
    branch: 'main',
    position: [round2(cursor.x + sdx * summitDist), summitY, round2(cursor.z + sdz * summitDist)],
    size: summitSize,
    checkpoint: {
      id: 'summit',
      label: `苍穹金色神殿 (${Math.round(summitY)}m)`,
      spawnOffset: [0, 1.85, 2.5],
    },
    isSummit: true,
  };
  mainStages.push(summitStage);

  const finalCursor: CursorState = {
    x: summitStage.position[0],
    y: summitStage.position[1],
    z: summitStage.position[2],
    heading: cursor.heading,
    exitRadius: summitSize[0] * 0.48,
    index: summitStage.index,
    prevKind: 'pad',
    prevBouncePower: 19.8,
    prevBoostSpeedMult: 1.0,
    prevBoostLaunchVy: 0,
  };

  // Build 4 verified Risk-Reward Speedrun Shortcuts
  const shortcutLabels: Record<string, string> = {
    SC1: '水道极速捷径',
    SC2: '风崖风炮捷径',
    SC3: '石林脆石捷径',
    SC4: '神殿光速捷径',
  };
  const shortcutStages: LevelStage[] = [];
  const shortcuts: ShortcutBranchDef[] = [];
  let scSeqBase = 500;
  for (let i = 0; i < rejoinPairs.length; i++) {
    const pair = rejoinPairs[i];
    const candPos = buildRiskRewardShortcut(
      pair.id,
      shortcutLabels[pair.id] ?? `速通捷径 ${i + 1}`,
      pair.forkStage,
      pair.rejoinStage,
      1,
      scSeqBase,
      pair.skippedCount
    );
    const candNeg = buildRiskRewardShortcut(
      pair.id,
      shortcutLabels[pair.id] ?? `速通捷径 ${i + 1}`,
      pair.forkStage,
      pair.rejoinStage,
      -1,
      scSeqBase,
      pair.skippedCount
    );
    const scoreClearance = (stages: LevelStage[]) => {
      let minClear = Infinity;
      for (const scSt of stages) {
        const ra = Math.max(scSt.size[0], scSt.size[2]) * 0.45;
        for (const mSt of mainStages) {
          if (mSt.id === pair.forkStage.id || mSt.id === pair.rejoinStage.id) continue;
          if (Math.abs(scSt.position[1] - mSt.position[1]) > 4.2) continue;
          const rb = Math.max(mSt.size[0], mSt.size[2]) * 0.45;
          const d = Math.hypot(scSt.position[0] - mSt.position[0], scSt.position[2] - mSt.position[2]) - (ra + rb);
          if (d < minClear) minClear = d;
        }
      }
      return minClear;
    };
    const built = scoreClearance(candPos.stages) >= scoreClearance(candNeg.stages) ? candPos : candNeg;
    scSeqBase += 10;
    shortcutStages.push(...built.stages);
    shortcuts.push(built.def);
  }

  return {
    stages: [...mainStages, ...shortcutStages],
    mainStages,
    shortcuts,
    finalCursor,
  };
}

const CORE_BUILD = buildCoreCourse();
export const LEVEL_STAGES: LevelStage[] = CORE_BUILD.stages;
export const MAIN_SPINE_STAGES: LevelStage[] = CORE_BUILD.mainStages;
export const SHORTCUT_BRANCHES: ShortcutBranchDef[] = CORE_BUILD.shortcuts;
export const SUMMIT_ALTITUDE_ACTUAL = MAIN_SPINE_STAGES[MAIN_SPINE_STAGES.length - 1].position[1];

const ENDLESS_BIOME_CYCLE: AltitudeZone[] = ['celestial', 'snowpeak', 'pillars', 'windmill', 'aqueduct'];
const ENDLESS_CACHE = new Map<number, { stages: LevelStage[]; endCursor: CursorState }>();

/**
 * v10 Dragon-Path Endless Mode Generator (670m -> 1500m+):
 * Completely eliminates monotonous stacked gears! Cycles through 4 expansive multi-mechanic
 * dragon-path chapters weaving Banked Sky-Slides, 3-Ring Boost Tunnels, Pendulum Cradles,
 * Lotus Launch Pads, Rhythm Flip-Bridges, Drifting Sky-Barges, and Ruin Gauntlets!
 */
export function generateEndlessChunk(chunkIdx: number): LevelStage[] {
  if (chunkIdx < 1) return [];
  const cached = ENDLESS_CACHE.get(chunkIdx);
  if (cached) return cached.stages;

  let prevCursor: CursorState;
  if (chunkIdx === 1) {
    prevCursor = { ...CORE_BUILD.finalCursor };
  } else {
    generateEndlessChunk(chunkIdx - 1);
    prevCursor = { ...ENDLESS_CACHE.get(chunkIdx - 1)!.endCursor };
  }

  const biome = ENDLESS_BIOME_CYCLE[(chunkIdx - 1) % ENDLESS_BIOME_CYCLE.length];
  const tag = `无尽 #${chunkIdx}`;
  const mode = (chunkIdx - 1) % 4;
  const sgn: 1 | -1 = chunkIdx % 2 === 0 ? 1 : -1;

  const pattern: StepSpec[] =
    mode === 0
      ? [
          // Endless Theme A: Banked Sky-Slide -> Boost Ring Tunnel -> Ruin Gauntlet -> Sky-Barge
          { kind: 'sky_slide', name: `${tag} 弧形倾云滑道`, zone: biome, turnDeg: sgn * 68, slideCurveDeg: -sgn * 76, slideRise: 3.6 },
          { kind: 'pad', name: `${tag} 游龙接云台`, zone: biome, turnDeg: 0, gap: 4.8 },
          { kind: 'boost_ring_chain', name: `${tag} 三连鎏金风环`, zone: biome, turnDeg: sgn * 84, ringCurveDeg: sgn * 38, ringSpan: 25.0, ringRise: 17.5 },
          { kind: 'ruin_gauntlet', name: `${tag} 立体古殿穿行段`, zone: biome, turnDeg: 0, gap: 2.0 },
          { kind: 'flip_bridge', name: `${tag} 节奏翻板桥`, zone: biome, turnDeg: -sgn * 82 },
          { kind: 'sky_barge', name: `${tag} 巡航浮空石舟`, zone: biome, turnDeg: sgn * 74, bargeSpan: 14.0, bargeRise: 3.8, bargeBowSide: sgn },
          { kind: 'launch_pad', name: `${tag} 跨谷弹射莲台`, zone: biome, turnDeg: -sgn * 78, launchSpan: 19.5, launchRise: 13.5 },
          { kind: 'bridge', name: `${tag} 云霄天梯桥`, zone: biome, turnDeg: 0, gap: 2.0, bridgeLen: 13.6, bridgeRise: 6.4 },
          { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
        ]
      : mode === 1
        ? [
            // Endless Theme B: Pendulum Cradle -> Serpentine Pillars -> Lotus Launch -> Sky-Slide
            { kind: 'pendulum_platform', name: `${tag} 天工巨摆浮台`, zone: biome, turnDeg: -sgn * 75 },
            { kind: 'pillar', name: `${tag} 游龙玉柱 I`, zone: biome, turnDeg: sgn * 88 },
            { kind: 'pillar', name: `${tag} 游龙玉柱 II`, zone: biome, turnDeg: -sgn * 96 },
            { kind: 'launch_pad', name: `${tag} 失重俯冲莲台`, zone: biome, turnDeg: sgn * 65, dy: -3.4, gap: 3.1, launchSpan: 20.0, launchRise: 14.5 },
            { kind: 'broken_bridge', name: `${tag} 凌空断拱桥`, zone: biome, turnDeg: 0, gap: 2.0 },
            { kind: 'sky_slide', name: `${tag} 凌云大弯滑道`, zone: biome, turnDeg: -sgn * 78, slideCurveDeg: sgn * 82, slideRise: 3.6 },
            { kind: 'boost_ring_chain', name: `${tag} 星海风环隧道`, zone: biome, turnDeg: 0, gap: 4.5, ringCurveDeg: -sgn * 36, ringSpan: 25.0, ringRise: 17.5 },
            { kind: 'pad', name: `${tag} 星穹落脚坪`, zone: biome, turnDeg: 0, gap: 2.0 },
            { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
          ]
        : mode === 2
          ? [
              // Endless Theme C: Flip-Bridge -> Drifting Sky-Barge -> Multi-Route Ruin Gauntlet -> Wind Cannon
              { kind: 'flip_bridge', name: `${tag} 凌云节奏翻桥`, zone: biome, turnDeg: sgn * 72 },
              { kind: 'sky_barge', name: `${tag} 星海浮空石舟`, zone: biome, turnDeg: -sgn * 86, bargeSpan: 14.2, bargeRise: 4.0, bargeBowSide: -sgn as 1 | -1 },
              { kind: 'ruin_gauntlet', name: `${tag} 天工神殿复合段`, zone: biome, turnDeg: sgn * 76 },
              { kind: 'crumble', name: `${tag} 危石踏板`, zone: biome, turnDeg: -sgn * 72 },
              { kind: 'pendulum_platform', name: `${tag} 悬空巨摆古台`, zone: biome, turnDeg: sgn * 84 },
              { kind: 'wind_cannon', name: `${tag} 云巅失重斜风炮`, zone: biome, turnDeg: -sgn * 68, dy: -3.5, gap: 3.1, cannonLen: 18.5, cannonRise: 22.0, cannonSpeed: 22.5 },
              { kind: 'pad', name: `${tag} 接风古坛`, zone: biome, turnDeg: 0 },
              { kind: 'bridge', name: `${tag} 天工引桥`, zone: biome, turnDeg: sgn * 74, bridgeLen: 13.6, bridgeRise: 6.4 },
              { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
            ]
          : [
              // Endless Theme D: Boost Ring Relay -> Banked Sky-Slide -> Lotus Launch -> Celestial Barge
              { kind: 'boost_ring_chain', name: `${tag} 穿云鎏金风环`, zone: biome, turnDeg: -sgn * 74, ringCurveDeg: sgn * 42, ringSpan: 25.0, ringRise: 18.0 },
              { kind: 'pad', name: `${tag} 飞云落坪`, zone: biome, turnDeg: 0, gap: 2.0 },
              { kind: 'sky_slide', name: `${tag} 星海弧形云道`, zone: biome, turnDeg: sgn * 85, slideCurveDeg: -sgn * 76, slideRise: 3.6 },
              { kind: 'flip_bridge', name: `${tag} 悬空节奏翻板`, zone: biome, turnDeg: 0, gap: 4.6 },
              { kind: 'launch_pad', name: `${tag} 莲台冲天炮`, zone: biome, turnDeg: -sgn * 82, launchSpan: 19.8, launchRise: 14.0 },
              { kind: 'sky_barge', name: `${tag} 巡航石舟`, zone: biome, turnDeg: 0, gap: 2.0, bargeSpan: 13.5, bargeRise: 3.6, bargeBowSide: sgn },
              { kind: 'ruin_gauntlet', name: `${tag} 古殿高空长廊`, zone: biome, turnDeg: sgn * 78 },
              { kind: 'bridge', name: `${tag} 云巅天阶`, zone: biome, turnDeg: -sgn * 68, bridgeLen: 13.6, bridgeRise: 6.4 },
              { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
            ];

  const chunkStages: LevelStage[] = [];
  for (let i = 0; i < pattern.length; i++) {
    chunkStages.push(createStageFromStep(pattern[i], prevCursor, `E${chunkIdx}_`, i + 1, true));
  }

  ENDLESS_CACHE.set(chunkIdx, { stages: chunkStages, endCursor: prevCursor });
  return chunkStages;
}

export function getAllStagesForSession(endlessMode: boolean, endlessChunksGenerated: number): LevelStage[] {
  if (!endlessMode || endlessChunksGenerated <= 0) return LEVEL_STAGES;
  const all = [...LEVEL_STAGES];
  for (let c = 1; c <= endlessChunksGenerated; c++) {
    all.push(...generateEndlessChunk(c));
  }
  return all;
}

export function extractCheckpoints(stages: LevelStage[]): CheckpointEntry[] {
  return stages
    .filter((s) => s.checkpoint)
    .map((s) => ({
      id: s.checkpoint!.id,
      stageId: s.id,
      label: s.checkpoint!.label,
      altitude: s.position[1],
      zone: s.zone,
      spawnPos: [
        s.position[0] + (s.checkpoint!.spawnOffset?.[0] ?? 0),
        s.position[1] + (s.checkpoint!.spawnOffset?.[1] ?? 1.85),
        s.position[2] + (s.checkpoint!.spawnOffset?.[2] ?? 0),
      ] as [number, number, number],
    }));
}

export const CHECKPOINT_LIST: CheckpointEntry[] = extractCheckpoints(LEVEL_STAGES);
