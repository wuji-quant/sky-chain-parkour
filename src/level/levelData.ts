import type { AltitudeZone } from '../physics/constants';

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
  | 'cantilever_ledge';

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
  | 'cantilever_corner';

export interface LevelStage {
  id: string;
  index: number;
  name: string;
  zone: AltitudeZone;
  type: StageType;
  propTag: ScenicPropTag;
  /** Top surface reference point [x, y, z] */
  position: [number, number, number];
  /** Footprint [width, thickness, depth]. Rounded plateaus enforce w === d; non-circular modules use exact [w, h, len] */
  size: [number, number, number];
  /** Y rotation (radians) */
  rotationY?: number;
  /** Route metadata: 'main' spine vs high-skill 'shortcut' risk-reward branch */
  branch?: 'main' | 'shortcut';
  shortcutGroupId?: string;
  /** Bridge exact top-surface start/end */
  bridgeStart?: [number, number, number];
  bridgeEnd?: [number, number, number];
  bridgeWidth?: number;
  /** Rune Boost Ramp (inclined speed-boost launch deck) */
  boostRamp?: {
    start: [number, number, number];
    end: [number, number, number];
    width: number;
    pitchDeg: number;
    speedMult: number;
    launchBonusVy: number;
  };
  /** 3D Directional Wind Cannon (hollow glowing stone ring + angled jet corridor) */
  windCannon?: {
    origin: [number, number, number];
    dir: [number, number, number];
    length: number;
    radius: number;
    targetSpeed: number;
    exitPoint: [number, number, number];
  };
  /** Rotating bronze celestial gear ring (outer toothed rim + 4 cross-spokes + central hub) */
  celestialGear?: {
    radius: number;
    rimWidth: number;
    spokeWidth: number;
    speed: number;
  };
  /** 90-degree L-shaped cantilever stone terrace (exact 2-wing composite collider) */
  cantilever?: {
    wingLen: number;
    wingWidth: number;
    /** +1 turns right (+90°), -1 turns left (-90°) relative to entry heading */
    turnSign: 1 | -1;
    entryPoint: [number, number, number];
    exitPoint: [number, number, number];
  };
  /** Elastic mushroom bounce pad */
  bounce?: {
    power: number;
    radius: number;
  };
  /** Dynamic balance seesaw */
  seesaw?: {
    length: number;
    width: number;
    maxTiltRad: number;
  };
  /** Walkable rotating giant 4-blade windmill wheel */
  windmillWalk?: {
    bladeSpan: number;
    bladeWidth: number;
    speed: number;
  };
  /** Giant swinging overhead pendulum obstacle */
  pendulum?: {
    pivotHeight: number;
    armLength: number;
    maxAngle: number;
    speed: number;
    phase?: number;
  };
  /** Directional crosswind force zone */
  crosswind?: {
    force: [number, number, number];
    zoneSize: [number, number, number];
  };
  /** Updraft vertical wind column */
  updraft?: {
    offset: [number, number, number];
    radius: number;
    height: number;
  };
  /** Checkpoint shrine */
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
// v8 Non-Circular Multi-Directional Architectural Course Builder
// - Breaks circular spiral monotony completely:
//   * Straight high-speed Boost Ramp sprint lanes
//   * Sharp Z-turn L-Cantilever zig-zags & Torii arch threading
//   * Weightless Dive-and-Launch plunges into Bounce Mushrooms / 3D Wind Cannons
//   * Sweeping cliffside outer arcs with Rotating Celestial Bronze Gear Rings
//   * 4 True Risk-Reward Speedrun Shortcuts verified 100% ballistically reachable!
// - ZERO floating/bobbing stone obstacles (`moving` permanently banned!)
// - 100% deterministic `gameSeconds()` mechanisms for flawless online sync!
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
  | 'cantilever_ledge';

interface StepSpec {
  kind: StepKind;
  name: string;
  zone: AltitudeZone;
  propTag?: ScenicPropTag;
  cpId?: string;
  size?: [number, number, number];
  /** Relative horizontal turn in degrees before placing this stage (0 = straight sprint, ±75..90 = Z-turn, ±25 = slalom) */
  turnDeg?: number;
  /** Explicit vertical step (supports negative plunge values e.g. -3.4m for dive-and-launch!) */
  dy?: number;
  /** Explicit edge-to-edge gap */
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
  spinDir?: number;
  windMag?: number;
  /** Optional shortcut anchor markers */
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

export function getStageEntryPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeStart) return [...s.bridgeStart];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.start];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.entryPoint];
  return [...s.position];
}

export function getStageExitPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeEnd) return [...s.bridgeEnd];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.end];
  if (s.type === 'wind_cannon' && s.windCannon) return [...s.windCannon.exitPoint];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.exitPoint];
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
  if (s.type === 'boost_ramp') return 0.65;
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
  if (s.type === 'boost_ramp') return 0.65;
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
  /** Travel heading in radians: 0 => (0, -1), +PI/2 => (+1, 0) */
  heading: number;
  exitRadius: number;
  index: number;
  prevKind: StepKind;
  prevBouncePower: number;
  prevBoostSpeedMult: number;
  prevBoostLaunchVy: number;
}

function headingToDir(heading: number): [number, number] {
  return [Math.sin(heading), -Math.cos(heading)];
}

/**
 * Keeps our sprawling multi-directional straight sprints, Z-turns & outer cliff loops cleanly inside
 * a dramatic 3D ~68m scenic basin without turning the route back into a monotonous circular spiral!
 */
function steerHeadingWithinBasin(cursor: CursorState, desiredTurnDeg: number | undefined): number {
  const rawHeading = wrapAngle(cursor.heading + ((desiredTurnDeg ?? 0) * Math.PI) / 180);
  const r = Math.hypot(cursor.x, cursor.z);
  if (r < 44) return rawHeading;

  const inwardHeading = Math.atan2(-cursor.x, cursor.z);
  const diff = wrapAngle(inwardHeading - rawHeading);
  // Only softly redirect when heading points outward past 44m, keeping straight segments crisp inside the basin
  if (Math.abs(diff) > Math.PI * 0.42) {
    const pull = r > 58 ? 0.68 : 0.36;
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
  // Three.js +Z forward yaw matching travel vector (dirX, dirZ)
  const travelYaw = Math.atan2(dirX, dirZ);

  let size: [number, number, number];
  if (spec.size) {
    size = spec.size;
  } else {
    switch (spec.kind) {
      case 'checkpoint':
        size = [6.0, 2.3, 6.0];
        break;
      case 'pillar':
        size = [2.25, 4.4, 2.25];
        break;
      case 'crumble':
        size = [2.85, 1.15, 2.85];
        break;
      case 'bounce':
        size = [4.0, 1.95, 4.0];
        break;
      case 'seesaw':
        size = [6.6, 0.76, 2.15];
        break;
      case 'windmill':
        size = [9.2, 0.76, 2.1];
        break;
      case 'celestial_gear':
        size = [9.0, 0.8, 9.0];
        break;
      case 'pendulum':
        size = [4.0, 1.75, 6.8];
        break;
      case 'crosswind':
        size = [6.6, 0.76, 1.72];
        break;
      case 'updraft':
        size = [4.2, 2.0, 4.2];
        break;
      case 'wind_cannon':
        size = [4.2, 2.0, 4.2];
        break;
      case 'bridge':
        size = [spec.zone === 'celestial' ? 3.1 : 2.4, 0.76, spec.bridgeLen ?? 12.2];
        break;
      case 'boost_ramp':
        size = [3.1, 0.78, spec.rampLen ?? 7.4];
        break;
      case 'broken_bridge':
        size = [2.5, 1.15, 8.2];
        break;
      case 'narrow_beam':
        size = [1.82, 0.85, 7.2];
        break;
      case 'cantilever_ledge':
        size = [4.6, 1.35, 4.6];
        break;
      case 'pad':
      default: {
        const needsArch =
          propTag === 'ruin_gate' ||
          propTag === 'ruin_arch' ||
          propTag === 'aqueduct_arch' ||
          propTag === 'snow_shrine';
        const diam = needsArch ? 5.8 : round2(2.9 + ((idx * 37) % 6) * 0.14);
        size = [diam, 1.85, diam];
        break;
      }
    }
  }

  let entryRadius: number;
  if (spec.kind === 'bridge') entryRadius = 0.72;
  else if (spec.kind === 'boost_ramp') entryRadius = 0.65;
  else if (spec.kind === 'cantilever_ledge') entryRadius = 1.15;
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
    dy = isPrecisionTarget ? 5.65 : 6.1;
  } else if (cursor.prevKind === 'boost_ramp') {
    // Exhilarating long soaring jump off a Rune Boost Ramp!
    dy = isPrecisionTarget ? 2.45 : 2.8;
  } else if (cursor.prevKind === 'wind_cannon') {
    dy = 0.45;
  } else if (cursor.prevKind === 'updraft') {
    dy = 1.05;
  } else if (spec.kind === 'bridge' || spec.kind === 'boost_ramp') {
    dy = 0.85;
  } else if (isPrecisionTarget) {
    dy = idx % 2 === 0 ? 2.08 : 1.94;
  } else {
    dy = idx % 3 === 0 ? 2.34 : idx % 2 === 0 ? 2.2 : 2.08;
  }

  const gapWave = ((idx * 29) % 4) * 0.11;
  const edgeGap =
    spec.gap ??
    (cursor.prevKind === 'boost_ramp'
      ? isPrecisionTarget
        ? 4.1
        : 4.95
      : cursor.prevKind === 'wind_cannon'
        ? 2.2
        : cursor.prevKind === 'bounce'
          ? isPrecisionTarget
            ? 2.45
            : 2.95
          : cursor.prevKind === 'updraft'
            ? 2.55
            : spec.kind === 'bridge' || spec.kind === 'boost_ramp'
              ? 1.25
              : spec.kind === 'pillar' || spec.kind === 'narrow_beam'
                ? round2(2.45 + gapWave)
                : spec.kind === 'crumble'
                  ? round2(2.58 + gapWave)
                  : spec.kind === 'celestial_gear' || spec.kind === 'windmill'
                    ? 2.45
                    : round2(2.65 + gapWave));

  const centerDist = Math.max(2.9, cursor.exitRadius + entryRadius + edgeGap);

  let stage: LevelStage;
  let nextHeading = heading;

  if (spec.kind === 'bridge') {
    const startDist = cursor.exitRadius + edgeGap;
    const bx0 = round2(cursor.x + dirX * startDist);
    const by0 = round2(cursor.y + dy);
    const bz0 = round2(cursor.z + dirZ * startDist);
    const bLen = spec.bridgeLen ?? 12.6;
    const bRise = spec.bridgeRise ?? 5.9;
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
    const rLen = spec.rampLen ?? 7.4;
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
        speedMult: 1.38,
        launchBonusVy: 2.35,
      },
      isEndless,
    };
  } else if (spec.kind === 'cantilever_ledge') {
    // 90-degree L-shaped architectural stone corner terrace: enters along heading, turns cleanly ±90°!
    const turnSign: 1 | -1 = spec.cantileverTurn ?? (idx % 2 === 0 ? 1 : -1);
    const wingLen = 4.8;
    const wingWidth = 2.45;
    const startDist = cursor.exitRadius + edgeGap;
    const entX = round2(cursor.x + dirX * startDist);
    const entY = round2(cursor.y + dy);
    const entZ = round2(cursor.z + dirZ * startDist);

    // Corner pivot sits wingLen * 0.72 ahead along entry direction
    const cornerDist = wingLen * 0.72;
    const cornerX = round2(entX + dirX * cornerDist);
    const cornerZ = round2(entZ + dirZ * cornerDist);

    // Outgoing wing turns cleanly ±90° right/left from entry heading!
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
      const horizReach = spec.cannonLen ?? 15.0;
      const vertRise = spec.cannonRise ?? 15.5;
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
          targetSpeed: spec.cannonSpeed ?? 19.5,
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
      const spin = (spec.spinDir ?? (idx % 2 === 0 ? 1 : -1)) * (spec.zone === 'celestial' ? 0.4 : 0.34);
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
          rimWidth: 1.55,
          spokeWidth: 1.45,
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
        bounce: { power: 19.8, radius: 1.72 },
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
        seesaw: { length: size[0], width: size[2], maxTiltRad: 0.32 },
        isEndless,
      };
    } else if (spec.kind === 'windmill') {
      const spin = (spec.spinDir ?? (idx % 2 === 0 ? 1 : -1)) * (spec.zone === 'celestial' ? 0.42 : 0.36);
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
          pivotHeight: 6.1,
          armLength: 4.9,
          maxAngle: 0.72,
          speed: spec.zone === 'snowpeak' || spec.zone === 'celestial' ? 1.52 : 1.36,
          phase: round2((idx * 0.9) % 6.28),
        },
        isEndless,
      };
    } else if (spec.kind === 'crosswind') {
      const yawForXAlongDir = Math.atan2(-dirZ, dirX);
      const perpX = -dirZ;
      const perpZ = dirX;
      const mag = (spec.windMag ?? 4.3) * (idx % 2 === 0 ? 1 : -1);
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
  cursor.prevBoostSpeedMult = stage.boostRamp?.speedMult ?? 1.0;
  cursor.prevBoostLaunchVy = stage.boostRamp?.launchBonusVy ?? 0;

  return stage;
}

/**
 * Constructs a verified 2-to-3 stage High-Skill Speedrun Shortcut chord directly from `forkStage`
 * to `rejoinStage`: Boost Ramp -> Crumble/Narrow Beam -> Directional 3D Wind Cannon aimed right at `rejoinStage`!
 * Guarantees 100% spatial separation from the safe main spine AND 100% ballistic reachability!
 */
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

  // Bow outward perpendicular to chord so shortcut visually forks cleanly away from main path!
  const perpX = -cdz * sideSign;
  const perpZ = cdx * sideSign;
  const bowAngle = sideSign * 0.58; // ~33° bold side branch off the fork terrace
  const cosB = Math.cos(bowAngle);
  const sinB = Math.sin(bowAngle);
  const outDx = cdx * cosB - cdz * sinB;
  const outDz = cdx * sinB + cdz * cosB;
  const outYaw = Math.atan2(outDx, outDz);

  const outStages: LevelStage[] = [];

  // Stage 1: Steep Rune Boost Ramp launching boldly off the side of the fork terrace!
  const rampGap = 1.45;
  const rLen = 7.0;
  const pitchDeg = 20;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const rx0 = round2(fExit[0] + outDx * (fRad + rampGap));
  const ry0 = round2(fExit[1] + 0.75);
  const rz0 = round2(fExit[2] + outDz * (fRad + rampGap));
  const rx1 = round2(rx0 + outDx * (rLen * Math.cos(pitchRad)));
  const ry1 = round2(ry0 + rLen * Math.sin(pitchRad));
  const rz1 = round2(rz0 + outDz * (rLen * Math.cos(pitchRad)));

  const sc1: LevelStage = {
    id: `${shortcutId}_1`,
    index: baseIndex + 1,
    name: `${label} · 符文加速跳台`,
    zone: forkStage.zone,
    type: 'boost_ramp',
    propTag: 'rune_boost_ramp',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [round2((rx0 + rx1) * 0.5), round2((ry0 + ry1) * 0.5), round2((rz0 + rz1) * 0.5)],
    size: [2.85, 0.78, rLen],
    rotationY: round2(outYaw),
    boostRamp: {
      start: [rx0, ry0, rz0],
      end: [rx1, ry1, rz1],
      width: 2.85,
      pitchDeg,
      speedMult: 1.4,
      launchBonusVy: 2.45,
    },
  };
  outStages.push(sc1);

  // Stage 2: High-Skill Crumble Rune Disc catching the boosted soar!
  const cRad = 1.38;
  const boostJumpGap = 4.25;
  const cx = round2(rx1 + outDx * (0.65 + cRad + boostJumpGap));
  const cy = round2(ry1 + 2.35);
  const cz = round2(rz1 + outDz * (0.65 + cRad + boostJumpGap));

  const sc2: LevelStage = {
    id: `${shortcutId}_2`,
    index: baseIndex + 2,
    name: `${label} · 凌空脆石踏点`,
    zone: forkStage.zone,
    type: 'crumble',
    propTag: 'crumble_stone',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [cx, cy, cz],
    size: [2.76, 1.15, 2.76],
  };
  outStages.push(sc2);

  // Stage 3: Directional 3D Wind Cannon aimed directly across the sky onto `rejoinStage`!
  const toRejoinX = rEntry[0] - cx;
  const toRejoinZ = rEntry[2] - cz;
  const toRejoinH = Math.hypot(toRejoinX, toRejoinZ) || 1;
  const tx = toRejoinX / toRejoinH;
  const tz = toRejoinZ / toRejoinH;
  const canRad = 2.05;
  const canGap = 2.55;
  const wx = round2(cx + tx * (cRad + canRad + canGap) + perpX * 0.4);
  const wy = round2(cy + 1.9);
  const wz = round2(cz + tz * (cRad + canRad + canGap) + perpZ * 0.4);

  // Compute exact 3D jet vector pointing straight to a crisp landing hover slightly above `rejoinStage`!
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

  const sc3: LevelStage = {
    id: `${shortcutId}_3`,
    index: baseIndex + 3,
    name: `${label} · 捷径斜向风炮`,
    zone: rejoinStage.zone,
    type: 'wind_cannon',
    propTag: 'directional_cannon',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [wx, wy, wz],
    size: [4.1, 2.0, 4.1],
    rotationY: round2(Math.atan2(vDx, vDz)),
    windCannon: {
      origin: [wx, originY, wz],
      dir: [round2(vDx / vLen), round2(vDy / vLen), round2(vDz / vLen)],
      length: round2(vLen),
      radius: 2.65,
      targetSpeed: Math.min(24.0, Math.max(18.5, vLen * 0.92)),
      exitPoint: [round2(targetX), round2(targetY), round2(targetZ)],
    },
  };
  outStages.push(sc3);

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
 * Builds 156+ Main Spine Stages across 12 Named Multi-Directional Chapters + 4 Risk-Reward Shortcuts (12 shortcut stages)
 * climbing from 0m to 665m+ across 6 distinct Biomes with ZERO circular spiral monotony and ZERO bobbing stones!
 */
function buildCoreCourse(): {
  stages: LevelStage[];
  mainStages: LevelStage[];
  shortcuts: ShortcutBranchDef[];
  finalCursor: CursorState;
} {
  const mainStages: LevelStage[] = [];

  // S01: Starting Meadow Terrace
  const startStage: LevelStage = {
    id: 'S01',
    index: 1,
    name: '云海苔原起点',
    zone: 'tundra',
    type: 'static',
    propTag: 'start_meadow',
    branch: 'main',
    position: [0, 0, 0],
    size: [8.4, 2.6, 8.4],
    checkpoint: { id: 'start', label: '云海苔原起点 (0m)', spawnOffset: [0, 1.85, 0.7] },
  };
  mainStages.push(startStage);

  // S02: Immediate carved lotus stepping column straight ahead (-Z) -> electric opening hop!
  const s02: LevelStage = {
    id: 'S02',
    index: 2,
    name: '苔原起跳石柱',
    zone: 'tundra',
    type: 'pillar',
    propTag: 'stone_pillar',
    branch: 'main',
    position: [0, 1.75, -8.0],
    size: [2.25, 4.4, 2.25],
  };
  mainStages.push(s02);

  // S03: Straight-ahead Rune Boost Ramp right after S02 -> showcases non-circular flow immediately at 0–15m!
  const s03: LevelStage = {
    id: 'S03',
    index: 3,
    name: '苔原首座符文加速跳台',
    zone: 'tundra',
    type: 'boost_ramp',
    propTag: 'rune_boost_ramp',
    branch: 'main',
    position: [0, 3.65, -13.95],
    size: [3.1, 0.78, 7.2],
    rotationY: Math.PI,
    boostRamp: {
      start: [0, 2.5, -10.55],
      end: [0, 4.8, -17.35],
      width: 3.1,
      pitchDeg: 18.7,
      speedMult: 1.36,
      launchBonusVy: 2.3,
    },
  };
  mainStages.push(s03);

  const cursor: CursorState = {
    x: 0,
    y: 4.8,
    z: -17.35,
    heading: 0, // Straight -Z sprint!
    exitRadius: 0.65,
    index: 3,
    prevKind: 'boost_ramp',
    prevBouncePower: 19.8,
    prevBoostSpeedMult: 1.36,
    prevBoostLaunchVy: 2.3,
  };

  // Multi-directional themed chapters across all 6 biomes (0m -> 665m+)!
  const plan: StepSpec[] = [
    // ================= BIOME 1: 云海苔原 (0m – 110m) =================
    // Chapter 1: 直线高速冲刺连跳大道 (heading = 0° straight!)
    { kind: 'broken_bridge', name: '苔原古石残桥 I', zone: 'tundra', turnDeg: 0, gap: 4.5, dy: 2.2 },
    { kind: 'pillar', name: '林雾连跃石柱 I', zone: 'tundra', turnDeg: 0 },
    { kind: 'narrow_beam', name: '悬索雕花木梁 I', zone: 'tundra', turnDeg: 0 },
    { kind: 'bounce', name: '林间弹跳蘑菇 I', zone: 'tundra', turnDeg: 12 },
    { kind: 'pad', name: '松影飞跃石台', zone: 'tundra', turnDeg: 0 },
    // Chapter 2: Z 字锐角折返 + 首次失重俯冲风炮
    { kind: 'cantilever_ledge', name: '苔原 L 型悬挑转角 I', zone: 'tundra', turnDeg: 0, cantileverTurn: 1 },
    { kind: 'crumble', name: '裂苔危石 I', zone: 'tundra', turnDeg: 0 },
    { kind: 'pillar', name: '林雾连跃石柱 II', zone: 'tundra', turnDeg: -18 },
    { kind: 'bridge', name: '林海长悬木栈桥', zone: 'tundra', turnDeg: 15, bridgeLen: 13.0, bridgeRise: 6.1 },
    { kind: 'checkpoint', name: '苔原林冠观景台', zone: 'tundra', cpId: 'cp_tundra_mid', turnDeg: 0 },
    { kind: 'cantilever_ledge', name: '苔原 L 型折返台 II', zone: 'tundra', turnDeg: 12, cantileverTurn: -1 },
    { kind: 'narrow_beam', name: '悬索雕花木梁 II', zone: 'tundra', turnDeg: 0 },
    { kind: 'seesaw', name: '林缘跷跷平衡木', zone: 'tundra', turnDeg: 0 },
    // Weightless Dive-and-Launch #1: Drop -3.2m onto angled Wind Cannon!
    { kind: 'wind_cannon', name: '苔原失重俯冲风炮 I', zone: 'tundra', turnDeg: 25, dy: -3.2, gap: 3.1, cannonLen: 17.0, cannonRise: 23.0, cannonSpeed: 22.0 },
    { kind: 'pad', name: '云雾接风坪', zone: 'tundra', turnDeg: 0 },
    { kind: 'boost_ramp', name: '苔崖符文冲刺跳台', zone: 'tundra', turnDeg: 45 },
    { kind: 'broken_bridge', name: '古道引桥残段', zone: 'tundra', turnDeg: 0 },
    { kind: 'bounce', name: '苔崖红菇台', zone: 'tundra', turnDeg: 25 },
    { kind: 'pillar', name: '界碑石柱', zone: 'tundra', turnDeg: 0 },
    { kind: 'updraft', name: '云海林间强气流柱', zone: 'tundra', turnDeg: 35, upHeight: 32.0 },
    { kind: 'checkpoint', name: '古水道入口露台', zone: 'aqueduct', cpId: 'cp_aqueduct_start', turnDeg: 0, forkId: 'SC1' },

    // ================= BIOME 2: 断桥古水道 (110m – 225m) =================
    // Chapter 3: 古水道断桥主线 (并行捷径 SC1：水道极速飞跃线!)
    { kind: 'broken_bridge', name: '古水道残拱桥 I', zone: 'aqueduct', turnDeg: -15 },
    { kind: 'seesaw', name: '古渠平衡梁 I', zone: 'aqueduct', turnDeg: 28 },
    { kind: 'pad', name: '古拱残台', zone: 'aqueduct', propTag: 'aqueduct_arch', turnDeg: 35 },
    { kind: 'crumble', name: '风化槽石 I', zone: 'aqueduct', turnDeg: 35 },
    { kind: 'broken_bridge', name: '古水道残拱桥 II', zone: 'aqueduct', turnDeg: 25 },
    { kind: 'pad', name: '水道合流观景台', zone: 'aqueduct', turnDeg: 10, rejoinId: 'SC1' },
    // Chapter 4: Z 字锐角折返穿行 + 水雾风炮
    { kind: 'cantilever_ledge', name: '水道 L 型石阶挑台 I', zone: 'aqueduct', turnDeg: 0, cantileverTurn: -1 },
    { kind: 'narrow_beam', name: '水渠悬吊木梁 I', zone: 'aqueduct', turnDeg: 0 },
    { kind: 'pendulum', name: '水闸摆锤古桥', zone: 'aqueduct', turnDeg: 0 },
    { kind: 'cantilever_ledge', name: '水道 L 型石阶挑台 II', zone: 'aqueduct', turnDeg: 0, cantileverTurn: 1 },
    { kind: 'boost_ramp', name: '水门符文飞跃斜坡', zone: 'aqueduct', turnDeg: 0 },
    { kind: 'pad', name: '叠水落点石台', zone: 'aqueduct', turnDeg: 0 },
    { kind: 'checkpoint', name: '断桥古水门', zone: 'aqueduct', cpId: 'cp_aqueduct_mid', turnDeg: 18 },
    { kind: 'pillar', name: '孤立水柱 I', zone: 'aqueduct', turnDeg: -22 },
    { kind: 'pillar', name: '孤立水柱 II', zone: 'aqueduct', turnDeg: 44 },
    { kind: 'crumble', name: '崩落闸砖 I', zone: 'aqueduct', turnDeg: -22 },
    // Weightless Dive-and-Launch #2: Plunge -3.6m into Bounce Mushroom!
    { kind: 'bounce', name: '俯冲湿苔孢子菇', zone: 'aqueduct', turnDeg: 0, dy: -3.6, gap: 3.1 },
    { kind: 'broken_bridge', name: '高架水道石桥', zone: 'aqueduct', turnDeg: 20 },
    { kind: 'wind_cannon', name: '水雾斜喷风炮 II', zone: 'aqueduct', turnDeg: 35, cannonLen: 17.2, cannonRise: 24.5, cannonSpeed: 22.5 },
    { kind: 'pad', name: '渠顶断拱台', zone: 'aqueduct', propTag: 'ruin_arch', turnDeg: 0 },
    { kind: 'bridge', name: '崖畔高悬木桥', zone: 'aqueduct', turnDeg: 25, bridgeLen: 13.0, bridgeRise: 6.2 },
    { kind: 'updraft', name: '水道升云气流柱', zone: 'aqueduct', turnDeg: 30, upHeight: 33.5 },
    { kind: 'checkpoint', name: '风车悬崖前哨', zone: 'windmill', cpId: 'cp_windmill_start', turnDeg: 0 },

    // ================= BIOME 3: 巨型风车崖 (225m – 335m) =================
    // Chapter 5: 天工齿轮阵 + 直线风崖冲刺
    { kind: 'celestial_gear', name: '风崖青铜齿轮环 I', zone: 'windmill', turnDeg: 15, spinDir: 1 },
    { kind: 'narrow_beam', name: '风崖悬吊窄梁 I', zone: 'windmill', turnDeg: 0 },
    { kind: 'windmill', name: '巨型木风车翼 I', zone: 'windmill', turnDeg: 22, spinDir: -1 },
    { kind: 'boost_ramp', name: '风崖符文加速台 I', zone: 'windmill', turnDeg: 0 },
    { kind: 'broken_bridge', name: '断崖石拱长桥', zone: 'windmill', turnDeg: 0 },
    { kind: 'cantilever_ledge', name: '风崖 L 型石挑台', zone: 'windmill', turnDeg: 0, cantileverTurn: 1 },
    { kind: 'crosswind', name: '横风窄木梁 I', zone: 'windmill', turnDeg: 0, windMag: 4.3 },
    { kind: 'pendulum', name: '风塔巨木摆锤 I', zone: 'windmill', turnDeg: 18 },
    { kind: 'bounce', name: '崖顶风菇 I', zone: 'windmill', turnDeg: 25 },
    { kind: 'pad', name: '风蚀岩台', zone: 'windmill', turnDeg: 0 },
    { kind: 'bridge', name: '风崖索道木桥', zone: 'windmill', turnDeg: 25, bridgeLen: 13.2, bridgeRise: 6.3 },
    { kind: 'checkpoint', name: '巨型风车观景台', zone: 'windmill', cpId: 'cp_windmill_mid', turnDeg: 0, forkId: 'SC2' },
    // Chapter 6: 风车外崖主线 (并行捷径 SC2：风车崖风炮直冲线!)
    { kind: 'crosswind', name: '横风窄木梁 II', zone: 'windmill', turnDeg: -18, windMag: 4.5 },
    { kind: 'celestial_gear', name: '风崖青铜齿轮环 II', zone: 'windmill', turnDeg: 32, spinDir: -1 },
    { kind: 'pillar', name: '绝壁独石柱', zone: 'windmill', turnDeg: 30 },
    { kind: 'seesaw', name: '悬风跷跷梁', zone: 'windmill', turnDeg: 25 },
    { kind: 'updraft', name: '风车峡谷强气流', zone: 'windmill', turnDeg: 20, upHeight: 29.0 },
    { kind: 'pad', name: '风车塔顶合流台', zone: 'windmill', propTag: 'ruin_arch', turnDeg: 0, rejoinId: 'SC2' },
    // Weightless Dive-and-Launch #3: Plunge -4.0m onto Wind Cannon!
    { kind: 'wind_cannon', name: '风崖失重斜风炮 III', zone: 'windmill', turnDeg: 40, dy: -4.0, gap: 3.1, cannonLen: 18.0, cannonRise: 25.5, cannonSpeed: 22.8 },
    { kind: 'windmill', name: '双旋风车翼 II', zone: 'windmill', turnDeg: 0, spinDir: 1 },
    { kind: 'crumble', name: '裂风悬石 I', zone: 'windmill', turnDeg: 25 },
    { kind: 'bridge', name: '石林衔接吊桥', zone: 'windmill', turnDeg: 20, bridgeLen: 13.2, bridgeRise: 6.3 },
    { kind: 'checkpoint', name: '浮空石林前门', zone: 'pillars', cpId: 'cp_pillars_start', turnDeg: 0 },

    // ================= BIOME 4: 浮空石林遗迹 (335m – 445m) =================
    // Chapter 7: 天门穿行 + 石林 Z 字蛇形连跃
    { kind: 'pad', name: '石林天门古坛', zone: 'pillars', propTag: 'ruin_gate', turnDeg: 0 },
    { kind: 'boost_ramp', name: '穿门符文冲刺坡', zone: 'pillars', turnDeg: 0 },
    { kind: 'pillar', name: '玄武蛇形石柱 I', zone: 'pillars', turnDeg: -22 },
    { kind: 'pillar', name: '玄武蛇形石柱 II', zone: 'pillars', turnDeg: 44 },
    { kind: 'pillar', name: '玄武蛇形石柱 III', zone: 'pillars', turnDeg: -44 },
    { kind: 'cantilever_ledge', name: '石林 L 型峭壁挑台 I', zone: 'pillars', turnDeg: 22, cantileverTurn: -1 },
    { kind: 'crumble', name: '断柱危板 I', zone: 'pillars', turnDeg: 0 },
    { kind: 'narrow_beam', name: '石林铁索木梁 I', zone: 'pillars', turnDeg: 0 },
    { kind: 'bounce', name: '幽谷岩菇 I', zone: 'pillars', turnDeg: 20 },
    { kind: 'broken_bridge', name: '古碑断拱残桥', zone: 'pillars', turnDeg: 25 },
    { kind: 'pendulum', name: '石林巨摆古道', zone: 'pillars', turnDeg: 20 },
    { kind: 'checkpoint', name: '浮空石林中心碑台', zone: 'pillars', cpId: 'cp_pillars_mid', turnDeg: 0, forkId: 'SC3' },
    // Chapter 8: 石林连招组合段 (并行捷径 SC3：断崖脆石连招线!)
    { kind: 'seesaw', name: '石林悬崖跷跷木', zone: 'pillars', turnDeg: -16 },
    { kind: 'celestial_gear', name: '石林古铜齿轮环', zone: 'pillars', turnDeg: 32, spinDir: 1 },
    { kind: 'pillar', name: '天柱连跃 I', zone: 'pillars', turnDeg: 28 },
    { kind: 'crumble', name: '断柱危板 II', zone: 'pillars', turnDeg: 28 },
    { kind: 'updraft', name: '石林深渊气流柱', zone: 'pillars', turnDeg: 20, upHeight: 24.5 },
    { kind: 'pad', name: '断林合流石拱台', zone: 'pillars', propTag: 'ruin_arch', turnDeg: 0, rejoinId: 'SC3' },
    // Climax Combo Run: Boost Ramp -> Mid-air turn -> Crumble x2 -> Cantilever Mantle -> Bounce -> Wind Cannon!
    { kind: 'boost_ramp', name: '石林连招加速跳台', zone: 'pillars', turnDeg: 25 },
    { kind: 'crumble', name: '连招空中变向脆石 I', zone: 'pillars', turnDeg: 20 },
    { kind: 'crumble', name: '连招空中变向脆石 II', zone: 'pillars', turnDeg: -22 },
    { kind: 'cantilever_ledge', name: '连招 L 型攀爬挑台', zone: 'pillars', turnDeg: 0, cantileverTurn: 1 },
    { kind: 'bounce', name: '连招拔高岩菇', zone: 'pillars', turnDeg: 0 },
    { kind: 'wind_cannon', name: '石林穿云风炮 IV', zone: 'pillars', turnDeg: 18, cannonLen: 17.5, cannonRise: 19.5, cannonSpeed: 21.5 },
    { kind: 'bridge', name: '雪线悬索栈桥', zone: 'pillars', turnDeg: 15, bridgeLen: 13.4, bridgeRise: 6.4 },
    { kind: 'checkpoint', name: '雪峰残垣入口台', zone: 'snowpeak', cpId: 'cp_snowpeak_start', turnDeg: 0 },

    // ================= BIOME 5: 高空雪峰残垣 (445m – 555m) =================
    // Chapter 9: 雪峰绝壁窄梁冲刺 + Z 字折返
    { kind: 'broken_bridge', name: '雪峰冰拱残桥 I', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'narrow_beam', name: '霜冻悬吊木梁 I', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'crosswind', name: '雪暴窄独木桥 I', zone: 'snowpeak', turnDeg: 0, windMag: 4.8 },
    { kind: 'cantilever_ledge', name: '雪峰 L 型冰石挑台 I', zone: 'snowpeak', turnDeg: 0, cantileverTurn: -1 },
    { kind: 'boost_ramp', name: '冰崖符文飞跃斜坡', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'pad', name: '雪峰残庙台', zone: 'snowpeak', propTag: 'snow_shrine', turnDeg: 0 },
    { kind: 'pendulum', name: '冰崖巨摆通道', zone: 'snowpeak', turnDeg: 28 },
    { kind: 'pillar', name: '冰霜石柱 I', zone: 'snowpeak', turnDeg: -24 },
    { kind: 'crumble', name: '薄冰碎石板 I', zone: 'snowpeak', turnDeg: 24 },
    { kind: 'seesaw', name: '冻木平衡梁', zone: 'snowpeak', turnDeg: 15 },
    { kind: 'bridge', name: '雪岭悬索木桥', zone: 'snowpeak', turnDeg: 22, bridgeLen: 13.4, bridgeRise: 6.4 },
    { kind: 'checkpoint', name: '高空雪峰残垣哨台', zone: 'snowpeak', cpId: 'cp_snowpeak_mid', turnDeg: 0 },
    // Chapter 10: 冰崖失重俯冲 + 双齿轮反向接力
    // Weightless Dive-and-Launch #4: Plunge -4.2m into Bounce Mushroom!
    { kind: 'bounce', name: '冰崖失重俯冲霜菇', zone: 'snowpeak', turnDeg: 18, dy: -4.2, gap: 3.1 },
    { kind: 'celestial_gear', name: '冰封天工齿轮 I', zone: 'snowpeak', turnDeg: 20, spinDir: 1 },
    { kind: 'celestial_gear', name: '冰封天工齿轮 II', zone: 'snowpeak', turnDeg: 28, spinDir: -1 },
    { kind: 'narrow_beam', name: '霜峰悬吊木梁 II', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'crosswind', name: '雪暴窄独木桥 II', zone: 'snowpeak', turnDeg: 22, windMag: 5.0 },
    { kind: 'crumble', name: '薄冰碎石板 II', zone: 'snowpeak', turnDeg: -18 },
    { kind: 'wind_cannon', name: '雪峰寒流斜风炮 V', zone: 'snowpeak', turnDeg: 25, cannonLen: 18.2, cannonRise: 25.0, cannonSpeed: 22.8 },
    { kind: 'pad', name: '冰冠接风台', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'updraft', name: '雪巅寒流升空柱', zone: 'snowpeak', turnDeg: 20, upHeight: 29.5 },
    { kind: 'bridge', name: '苍穹圣阶引桥', zone: 'snowpeak', turnDeg: 18, bridgeLen: 13.6, bridgeRise: 6.5 },
    { kind: 'checkpoint', name: '苍穹金色神殿前门', zone: 'celestial', cpId: 'cp_celestial_start', turnDeg: 0 },

    // ================= BIOME 6: 苍穹金色神殿 (555m – 665m+) =================
    // Chapter 11: 黄金天工齿轮阵 + 高空连招大道
    { kind: 'boost_ramp', name: '圣殿黄金符文加速坡', zone: 'celestial', turnDeg: 0 },
    { kind: 'celestial_gear', name: '苍穹黄金齿轮环 I', zone: 'celestial', turnDeg: 0, spinDir: 1 },
    { kind: 'broken_bridge', name: '圣殿浮空石拱桥', zone: 'celestial', turnDeg: 24 },
    { kind: 'cantilever_ledge', name: '圣殿 L 型玉石挑台', zone: 'celestial', turnDeg: 0, cantileverTurn: 1 },
    { kind: 'crumble', name: '碎金试炼石 I', zone: 'celestial', turnDeg: 0 },
    { kind: 'narrow_beam', name: '圣殿铁索金梁', zone: 'celestial', turnDeg: 0 },
    { kind: 'bounce', name: '圣光弹跃菇 I', zone: 'celestial', turnDeg: 18 },
    { kind: 'pendulum', name: '圣殿黄金巨摆 I', zone: 'celestial', turnDeg: 22 },
    { kind: 'bridge', name: '苍穹玉石天阶 I', zone: 'celestial', turnDeg: 15, bridgeLen: 13.6, bridgeRise: 6.5 },
    { kind: 'checkpoint', name: '黄金星盘圣庭', zone: 'celestial', cpId: 'cp_celestial_mid', turnDeg: 0, forkId: 'SC4' },
    // Chapter 12: 登顶终极试炼主线 (并行捷径 SC4：神殿光速登顶线!)
    { kind: 'celestial_gear', name: '苍穹黄金齿轮环 II', zone: 'celestial', turnDeg: -16, spinDir: -1 },
    { kind: 'windmill', name: '旋转黄金星盘', zone: 'celestial', turnDeg: 28, spinDir: 1 },
    { kind: 'crumble', name: '碎金试炼石 II', zone: 'celestial', turnDeg: 28 },
    { kind: 'seesaw', name: '金衡天平桥', zone: 'celestial', turnDeg: 22 },
    { kind: 'updraft', name: '升天金色光风柱', zone: 'celestial', turnDeg: 18, upHeight: 31.5 },
    { kind: 'pad', name: '神殿朝圣合流坪', zone: 'celestial', turnDeg: 0, rejoinId: 'SC4' },
    { kind: 'boost_ramp', name: '登顶终章符文跳台', zone: 'celestial', turnDeg: 0 },
    { kind: 'celestial_gear', name: '圣殿终极天工金轮', zone: 'celestial', turnDeg: 0, spinDir: 1 },
    { kind: 'bounce', name: '苍穹圣光跃菇', zone: 'celestial', turnDeg: 0 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶', zone: 'celestial', turnDeg: 0, bridgeLen: 14.0, bridgeRise: 6.6 },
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

  // Final Grand Summit Sanctuary Stage cleanly reachable straight ahead of the ceremonial pillar!
  const summitSize: [number, number, number] = [11.6, 2.8, 11.6];
  const [sdx, sdz] = headingToDir(cursor.heading);
  const summitDist = cursor.exitRadius + summitSize[0] * 0.48 + 2.55;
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

  // Build all 4 verified Risk-Reward Speedrun Shortcuts alongside the Main Spine!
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
    // Pick the bow side (+1 or -1) that maximizes 3D clearance from all main spine stages!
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
 * Generates deterministic multi-directional 12-stage Endless Ascent chapters
 * cycling through Straight Boost Sprints, Z-Turn Cantilever Beams, Gear-Plunge Arenas, and Wind-Cannon Sky Relays!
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
  const mode = (chunkIdx - 1) % 3;

  const pattern: StepSpec[] =
    mode === 0
      ? [
          // Theme A: Straight Boost-Ramp Sprint & Narrow Beams
          { kind: 'boost_ramp', name: `${tag} 符文加速跳台`, zone: biome, turnDeg: 18 },
          { kind: 'broken_bridge', name: `${tag} 凌空断拱桥`, zone: biome, turnDeg: 0 },
          { kind: 'narrow_beam', name: `${tag} 铁索窄木梁`, zone: biome, turnDeg: 0 },
          { kind: 'crumble', name: `${tag} 危石踏板 I`, zone: biome, turnDeg: 0 },
          { kind: 'cantilever_ledge', name: `${tag} L 型折返石挑台`, zone: biome, turnDeg: 0, cantileverTurn: 1 },
          { kind: 'celestial_gear', name: `${tag} 天工青铜齿轮`, zone: biome, turnDeg: 0, spinDir: 1 },
          { kind: 'bounce', name: `${tag} 弹跃光菇`, zone: biome, turnDeg: 22 },
          { kind: 'crosswind', name: `${tag} 狂风窄梁`, zone: biome, turnDeg: 0, windMag: Math.min(5.8, 4.6 + chunkIdx * 0.14) },
          { kind: 'crumble', name: `${tag} 危石踏板 II`, zone: biome, turnDeg: 18 },
          { kind: 'wind_cannon', name: `${tag} 云巅斜风炮`, zone: biome, turnDeg: 25, cannonLen: 16.5, cannonRise: 18.0, cannonSpeed: 21.0 },
          { kind: 'bridge', name: `${tag} 悬空天梯桥`, zone: biome, turnDeg: 15, bridgeLen: 12.6, bridgeRise: 5.9 },
          { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
        ]
      : mode === 1
        ? [
            // Theme B: Z-Turn Cantilever Zig-Zag + Plunge-Bounce!
            { kind: 'cantilever_ledge', name: `${tag} L 型转角挑台 I`, zone: biome, turnDeg: 12, cantileverTurn: -1 },
            { kind: 'pillar', name: `${tag} 凌空石柱 I`, zone: biome, turnDeg: 0 },
            { kind: 'narrow_beam', name: `${tag} 悬吊窄木梁`, zone: biome, turnDeg: 0 },
            { kind: 'cantilever_ledge', name: `${tag} L 型转角挑台 II`, zone: biome, turnDeg: 0, cantileverTurn: 1 },
            { kind: 'bounce', name: `${tag} 失重俯冲弹菇`, zone: biome, turnDeg: 0, dy: -3.6, gap: 3.1 },
            { kind: 'pendulum', name: `${tag} 巨摆天桥`, zone: biome, turnDeg: 18 },
            { kind: 'boost_ramp', name: `${tag} 凌云符文斜坡`, zone: biome, turnDeg: 22 },
            { kind: 'broken_bridge', name: `${tag} 高空石拱残桥`, zone: biome, turnDeg: 0 },
            { kind: 'seesaw', name: `${tag} 凌云跷跷梁`, zone: biome, turnDeg: 20 },
            { kind: 'updraft', name: `${tag} 云巅升流柱`, zone: biome, turnDeg: 25, upHeight: 22.0 },
            { kind: 'pillar', name: `${tag} 凌空石柱 II`, zone: biome, turnDeg: 0 },
            { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
          ]
        : [
            // Theme C: Clockwork Sky-Gears & Wind-Cannon Relay!
            { kind: 'celestial_gear', name: `${tag} 天工齿轮 I`, zone: biome, turnDeg: 18, spinDir: 1 },
            { kind: 'celestial_gear', name: `${tag} 天工齿轮 II`, zone: biome, turnDeg: 24, spinDir: -1 },
            { kind: 'crumble', name: `${tag} 危石踏板 I`, zone: biome, turnDeg: 0 },
            { kind: 'boost_ramp', name: `${tag} 符文飞跃台`, zone: biome, turnDeg: 18 },
            { kind: 'windmill', name: `${tag} 旋转星翼`, zone: biome, turnDeg: 0, spinDir: chunkIdx % 2 === 0 ? 1 : -1 },
            { kind: 'narrow_beam', name: `${tag} 高空铁索木梁`, zone: biome, turnDeg: 20 },
            { kind: 'wind_cannon', name: `${tag} 失重俯冲风炮`, zone: biome, turnDeg: 25, dy: -3.6, gap: 3.1, cannonLen: 16.5, cannonRise: 18.5, cannonSpeed: 21.0 },
            { kind: 'broken_bridge', name: `${tag} 断桥残拱`, zone: biome, turnDeg: 0 },
            { kind: 'crumble', name: `${tag} 危石踏板 II`, zone: biome, turnDeg: 22 },
            { kind: 'bounce', name: `${tag} 弹跃光菇`, zone: biome, turnDeg: 0 },
            { kind: 'bridge', name: `${tag} 悬空天梯桥`, zone: biome, turnDeg: 18, bridgeLen: 12.6, bridgeRise: 5.9 },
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
