import type { AltitudeZone } from '../physics/constants';

export type StageType =
  | 'static'
  | 'pillar'
  | 'bridge'
  | 'moving'
  | 'crumble'
  | 'updraft'
  | 'bounce'
  | 'seesaw'
  | 'windmill_walk'
  | 'pendulum'
  | 'crosswind';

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
  | 'relic_lift'
  | 'cliff_ledge'
  | 'narrow_log'
  | 'linked_stair'
  | 'snow_ledge'
  | 'snow_shrine'
  | 'temple_stairs'
  | 'golden_astrolabe'
  | 'temple_sanctuary'
  | 'summit_altar';

export interface LevelStage {
  id: string;
  index: number;
  name: string;
  zone: AltitudeZone;
  type: StageType;
  propTag: ScenicPropTag;
  /** Top surface center [x, y, z] */
  position: [number, number, number];
  /** Box/Cylinder footprint [width, thickness, depth] */
  size: [number, number, number];
  /** Optional Y rotation (radians) for seesaws, pendulums, narrow logs */
  rotationY?: number;
  /** Bridge exact top-surface start/end */
  bridgeStart?: [number, number, number];
  bridgeEnd?: [number, number, number];
  bridgeWidth?: number;
  /** Moving platform oscillation */
  moveOffset?: [number, number, number];
  moveSpeed?: number;
  movePhase?: number;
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

export interface CheckpointEntry {
  id: string;
  stageId: string;
  label: string;
  altitude: number;
  zone: AltitudeZone;
  spawnPos: [number, number, number];
}

// ============================================================================
// Deterministic Compact High-Tempo Vertical Course Builder
// 152 Hand-Choreographed Compact Stages across 6 Progressive Biomes (0m -> 662m)
// + Endless Ascent Procedural Tower Generator (662m -> ∞)
// ============================================================================

type StepKind =
  | 'pad'
  | 'pillar'
  | 'crumble'
  | 'bounce'
  | 'bridge'
  | 'moving_h'
  | 'moving_v'
  | 'seesaw'
  | 'windmill'
  | 'pendulum'
  | 'crosswind'
  | 'updraft'
  | 'checkpoint';

interface StepSpec {
  kind: StepKind;
  name: string;
  zone: AltitudeZone;
  propTag?: ScenicPropTag;
  cpId?: string;
  /** Optional custom width/depth override */
  size?: [number, number, number];
  /** Optional custom dy climb */
  dy?: number;
  /** Optional custom edge gap */
  gap?: number;
  /** Optional updraft rise */
  upHeight?: number;
  /** Optional bridge rise/length */
  bridgeRise?: number;
  bridgeLen?: number;
  /** Optional windmill rotation direction */
  spinDir?: number;
  /** Optional crosswind strength */
  windMag?: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function getStageExitRadius(s: LevelStage): number {
  if (s.type === 'bridge') return 0.9;
  if (s.type === 'updraft' && s.updraft) return s.updraft.radius * 0.88;
  if (s.type === 'windmill_walk' && s.windmillWalk) return s.windmillWalk.bladeSpan * 0.48;
  if (s.type === 'seesaw' || s.type === 'pendulum' || s.type === 'crosswind') {
    return Math.max(s.size[0], s.size[2]) * 0.45;
  }
  return Math.min(s.size[0], s.size[2]) * 0.48;
}

function getStageExitPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeEnd) return [...s.bridgeEnd];
  if (s.type === 'updraft' && s.updraft) {
    return [
      s.position[0] + s.updraft.offset[0],
      s.position[1] + s.updraft.height,
      s.position[2] + s.updraft.offset[2],
    ];
  }
  if (s.type === 'moving' && s.moveOffset) {
    return [
      s.position[0] + Math.abs(s.moveOffset[0]) * 0.25,
      s.position[1] + Math.abs(s.moveOffset[1]),
      s.position[2] + Math.abs(s.moveOffset[2]) * 0.25,
    ];
  }
  return [...s.position];
}

function defaultPropTag(zone: AltitudeZone, kind: StepKind): ScenicPropTag {
  if (kind === 'pillar') return 'stone_pillar';
  if (kind === 'bounce') return 'mushroom_isle';
  if (kind === 'crumble') return 'crumble_stone';
  if (kind === 'seesaw') return 'seesaw_plank';
  if (kind === 'windmill') return zone === 'celestial' ? 'golden_astrolabe' : 'windmill_deck';
  if (kind === 'crosswind') return 'narrow_log';
  if (kind === 'bridge') {
    if (zone === 'celestial') return 'temple_stairs';
    if (zone === 'aqueduct' || zone === 'windmill') return 'suspension_bridge';
    return 'timber_bridge';
  }
  if (kind === 'moving_h' || kind === 'moving_v') {
    return zone === 'pillars' || zone === 'snowpeak' ? 'linked_stair' : 'relic_lift';
  }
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

interface CursorState {
  x: number;
  y: number;
  z: number;
  angle: number;
  exitRadius: number;
  index: number;
  prevWasUpdraft: boolean;
  prevWasBounce: boolean;
  prevBouncePower: number;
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

  // Orbit radius gently breathes between 13m and 21m so spiral stacks feel scenic & open without vertical overlap
  const targetOrbitR = 16.5 + Math.sin(idx * 0.27) * 4.2 + Math.cos(idx * 0.13) * 1.4;

  // Determine footprint size for this compact stage
  let size: [number, number, number];
  if (spec.size) {
    size = spec.size;
  } else {
    switch (spec.kind) {
      case 'checkpoint':
        size = [6.8, 2.4, 6.4];
        break;
      case 'pillar':
        size = [2.35, 4.6, 2.35];
        break;
      case 'crumble':
        size = [3.4, 1.05, 3.4];
        break;
      case 'bounce':
        size = [4.6, 2.0, 4.6];
        break;
      case 'seesaw':
        size = [7.6, 0.5, 2.2];
        break;
      case 'windmill':
        size = [10.4, 0.52, 2.2];
        break;
      case 'pendulum':
        size = [4.6, 1.8, 7.8];
        break;
      case 'crosswind':
        size = [7.4, 0.52, 1.45];
        break;
      case 'moving_h':
        size = [3.8, 1.15, 3.6];
        break;
      case 'moving_v':
        size = [3.6, 1.15, 3.6];
        break;
      case 'updraft':
        size = [5.0, 2.1, 5.0];
        break;
      case 'bridge':
        size = [spec.zone === 'celestial' ? 3.8 : 2.6, 0.55, spec.bridgeLen ?? 12.0];
        break;
      case 'pad':
      default: {
        const w = 3.2 + ((idx * 37) % 13) * 0.1; // compact 3.2m..4.4m stepping pads!
        const d = 3.1 + ((idx * 53) % 11) * 0.1;
        size = [round2(w), 1.9, round2(d)];
        break;
      }
    }
  }

  // Compute target entry radius for exact mathematical edge-to-edge gap placement
  let entryRadius: number;
  if (spec.kind === 'bridge') {
    entryRadius = 0.85;
  } else if (spec.kind === 'windmill') {
    entryRadius = size[0] * 0.48;
  } else if (spec.kind === 'seesaw' || spec.kind === 'crosswind') {
    entryRadius = size[0] * 0.44;
  } else if (spec.kind === 'pendulum') {
    entryRadius = size[2] * 0.44;
  } else {
    entryRadius = Math.min(size[0], size[2]) * 0.48;
  }

  // Vertical rise from previous exit point
  let dy: number;
  if (spec.dy !== undefined) {
    dy = spec.dy;
  } else if (cursor.prevWasBounce) {
    dy = 5.9; // exhilarating launch onto elevated ledge (bounce apex = 7.03m)
  } else if (cursor.prevWasUpdraft) {
    dy = 0.85; // smooth disembark near top of updraft column
  } else if (spec.kind === 'bridge') {
    dy = 0.65; // bridge start flushes just slightly above previous pad
  } else if (spec.kind === 'moving_v') {
    dy = 1.85;
  } else {
    dy = spec.kind === 'pillar' ? 2.0 : spec.kind === 'crumble' ? 1.9 : 1.95;
  }

  // Edge-to-edge horizontal jump gap (tight, sporty, 100% reachable!)
  const edgeGap =
    spec.gap ??
    (cursor.prevWasBounce
      ? 2.8
      : cursor.prevWasUpdraft
        ? 2.1
        : spec.kind === 'bridge'
          ? 0.65
          : spec.kind === 'pillar'
            ? 2.35
            : spec.kind === 'crumble'
              ? 2.45
              : 2.3);

  const centerDist = Math.max(2.6, cursor.exitRadius + entryRadius + edgeGap);

  // Advance smoothly along CCW spiral tangent toward targetOrbitR
  const dTheta = Math.min(0.62, centerDist / Math.max(12, targetOrbitR));
  const nextAngle = cursor.angle + dTheta;

  // Direction vector from current cursor toward next spiral point, scaled strictly to centerDist!
  const idealX = Math.cos(nextAngle) * targetOrbitR;
  const idealZ = Math.sin(nextAngle) * targetOrbitR;
  let dirX = idealX - cursor.x;
  let dirZ = idealZ - cursor.z;
  const rawLen = Math.hypot(dirX, dirZ);
  if (rawLen < 1e-3) {
    dirX = -Math.sin(cursor.angle);
    dirZ = Math.cos(cursor.angle);
  } else {
    dirX /= rawLen;
    dirZ /= rawLen;
  }

  // Travel yaw aligning elongated platforms (seesaw, crosswind, pendulum, bridges) cleanly along the climb direction
  const travelYaw = Math.atan2(dirX, dirZ);

  let stage: LevelStage;

  if (spec.kind === 'bridge') {
    const startDist = cursor.exitRadius + 0.55;
    const bx0 = round2(cursor.x + dirX * startDist);
    const by0 = round2(cursor.y + dy);
    const bz0 = round2(cursor.z + dirZ * startDist);

    const bLen = spec.bridgeLen ?? 12.2;
    const bRise = spec.bridgeRise ?? 5.1; // ~22.6 deg comfortable slope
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
      position: [round2((bx0 + bx1) * 0.5), round2((by0 + by1) * 0.5), round2((bz0 + bz1) * 0.5)],
      size: [size[0], size[1], bLen],
      bridgeStart: [bx0, by0, bz0],
      bridgeEnd: [bx1, by1, bz1],
      bridgeWidth: size[0],
      isEndless,
    };
  } else {
    const px = round2(cursor.x + dirX * centerDist);
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * centerDist);

    if (spec.kind === 'pillar') {
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'pillar',
        propTag,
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
        position: [px, py, pz],
        size,
        bounce: { power: 19.3, radius: 1.75 },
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
        position: [px, py, pz],
        size,
        isEndless,
      };
    } else if (spec.kind === 'moving_h') {
      const perpX = -dirZ;
      const perpZ = dirX;
      const amp = 2.6;
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'moving',
        propTag,
        position: [px, py, pz],
        size,
        moveOffset: [round2(perpX * amp), 0, round2(perpZ * amp)],
        moveSpeed: 0.62,
        movePhase: round2((idx * 1.1) % 6.28),
        isEndless,
      };
    } else if (spec.kind === 'moving_v') {
      const vAmp = 2.65;
      // Place center vAmp above entry height so bottom oscillation meets previous hop cleanly and top lifts +5.3m!
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'moving',
        propTag,
        position: [px, round2(py + vAmp), pz],
        size,
        moveOffset: [0, vAmp, 0],
        moveSpeed: 0.66,
        movePhase: round2((idx * 1.35) % 6.28),
        isEndless,
      };
    } else if (spec.kind === 'seesaw') {
      // Align seesaw length (+local X) along travel vector (dirX, dirZ)
      const yawForXAlongDir = Math.atan2(-dirZ, dirX);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'seesaw',
        propTag,
        position: [px, py, pz],
        size,
        rotationY: round2(yawForXAlongDir),
        seesaw: { length: size[0], width: size[2], maxTiltRad: 0.34 },
        isEndless,
      };
    } else if (spec.kind === 'windmill') {
      const spin = (spec.spinDir ?? (idx % 2 === 0 ? 1 : -1)) * (spec.zone === 'celestial' ? 0.44 : 0.38);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'windmill_walk',
        propTag,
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
        position: [px, py, pz],
        size,
        rotationY: round2(travelYaw),
        pendulum: {
          pivotHeight: 6.1,
          armLength: 4.9,
          maxAngle: 0.74,
          speed: spec.zone === 'snowpeak' || spec.zone === 'celestial' ? 1.56 : 1.38,
          phase: round2((idx * 0.9) % 6.28),
        },
        isEndless,
      };
    } else if (spec.kind === 'crosswind') {
      const yawForXAlongDir = Math.atan2(-dirZ, dirX);
      const perpX = -dirZ;
      const perpZ = dirX;
      const mag = (spec.windMag ?? 4.4) * (idx % 2 === 0 ? 1 : -1);
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'crosswind',
        propTag,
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
      const upH = spec.upHeight ?? 17.5;
      stage = {
        id,
        index: idx,
        name: spec.name,
        zone: spec.zone,
        type: 'updraft',
        propTag,
        position: [px, py, pz],
        size,
        updraft: { offset: [round2(dirX * 1.1), 0, round2(dirZ * 1.1)], radius: 3.4, height: upH },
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

  // Advance cursor to this stage's exit point
  const exitPt = getStageExitPoint(stage);
  cursor.x = exitPt[0];
  cursor.y = exitPt[1];
  cursor.z = exitPt[2];
  cursor.angle = Math.atan2(exitPt[2], exitPt[0]);
  cursor.exitRadius = getStageExitRadius(stage);
  cursor.index = idx;
  cursor.prevWasUpdraft = stage.type === 'updraft';
  cursor.prevWasBounce = stage.type === 'bounce';
  cursor.prevBouncePower = stage.bounce?.power ?? 19.2;

  return stage;
}

/**
 * Choreographs 152 compact, varied stages climbing cleanly from 0m to 662m+ across all 6 Biomes!
 */
function buildCoreCourse(): { stages: LevelStage[]; finalCursor: CursorState } {
  const stages: LevelStage[] = [];

  // S01: Compact scenic 9.6m x 9.6m start meadow so players jump into action right away!
  const startStage: LevelStage = {
    id: 'S01',
    index: 1,
    name: '云海苔原起点',
    zone: 'tundra',
    type: 'static',
    propTag: 'start_meadow',
    position: [0, 0, 0],
    size: [9.6, 2.8, 9.6],
    checkpoint: { id: 'start', label: '云海苔原起点 (0m)', spawnOffset: [0, 1.85, 0.8] },
  };
  stages.push(startStage);

  // S02 placed directly forward (-Z) for immediate visual sightline on spawn!
  const s02: LevelStage = {
    id: 'S02',
    index: 2,
    name: '苔原起跳石柱',
    zone: 'tundra',
    type: 'pillar',
    propTag: 'stone_pillar',
    position: [0, 1.55, -8.1],
    size: [2.7, 4.4, 2.7],
  };
  stages.push(s02);

  // S03 stepped plank bridge in immediate view so player sees 3D wooden planks right from spawn!
  const s03: LevelStage = {
    id: 'S03',
    index: 3,
    name: '苔原首段吊木桥',
    zone: 'tundra',
    type: 'bridge',
    propTag: 'timber_bridge',
    position: [4.6, 4.2, -13.1],
    size: [2.7, 0.52, 11.4],
    bridgeStart: [1.5, 2.0, -9.4],
    bridgeEnd: [7.8, 6.4, -16.8],
    bridgeWidth: 2.7,
  };
  stages.push(s03);

  const cursor: CursorState = {
    x: 7.8,
    y: 6.4,
    z: -16.8,
    angle: Math.atan2(-16.8, 7.8),
    exitRadius: 1.0,
    index: 3,
    prevWasUpdraft: false,
    prevWasBounce: false,
    prevBouncePower: 19.2,
  };

  // Helper to append a rhythmic biome sequence
  const plan: StepSpec[] = [
    // ================= BIOME 1: 云海苔原 (0m – 110m) =================
    { kind: 'pad', name: '青苔圆石台', zone: 'tundra' },
    { kind: 'pillar', name: '林雾独石柱 I', zone: 'tundra' },
    { kind: 'bounce', name: '林间弹跳蘑菇 I', zone: 'tundra' },
    { kind: 'pad', name: '松影落脚台', zone: 'tundra' },
    { kind: 'pillar', name: '林雾独石柱 II', zone: 'tundra' },
    { kind: 'moving_h', name: '苔石摆渡板', zone: 'tundra' },
    { kind: 'crumble', name: '裂苔危石 I', zone: 'tundra' },
    { kind: 'bridge', name: '林海悬木栈桥', zone: 'tundra', bridgeLen: 13.4, bridgeRise: 6.0 },
    { kind: 'pillar', name: '云草矮石柱', zone: 'tundra' },
    { kind: 'bounce', name: '林间弹跳蘑菇 II', zone: 'tundra' },
    { kind: 'pad', name: '花簇悬台', zone: 'tundra' },
    { kind: 'seesaw', name: '林缘跷跷木', zone: 'tundra' },
    { kind: 'moving_v', name: '苔林升降石 I', zone: 'tundra' },
    { kind: 'checkpoint', name: '苔原林冠观景台', zone: 'tundra', cpId: 'cp_tundra_mid' },
    { kind: 'pillar', name: '青石连跳柱 I', zone: 'tundra' },
    { kind: 'pillar', name: '青石连跳柱 II', zone: 'tundra' },
    { kind: 'crumble', name: '裂苔危石 II', zone: 'tundra' },
    { kind: 'updraft', name: '云海林间气流柱', zone: 'tundra', upHeight: 23.0 },
    { kind: 'pad', name: '高雾石盘', zone: 'tundra' },
    { kind: 'moving_v', name: '藤蔓升降石 II', zone: 'tundra' },
    { kind: 'bounce', name: '苔崖红菇台', zone: 'tundra' },
    { kind: 'bridge', name: '古道引桥', zone: 'tundra', bridgeLen: 13.4, bridgeRise: 6.0 },
    { kind: 'bounce', name: '苔顶孢子菇', zone: 'tundra' },
    { kind: 'pillar', name: '界碑石柱', zone: 'tundra' },
    { kind: 'checkpoint', name: '古水道入口露台', zone: 'aqueduct', cpId: 'cp_aqueduct_start' },

    // ================= BIOME 2: 断桥古水道 (110m – 220m) =================
    { kind: 'pillar', name: '水道桥墩 I', zone: 'aqueduct' },
    { kind: 'bridge', name: '断水悬索木桥 I', zone: 'aqueduct', bridgeLen: 13.2, bridgeRise: 5.9 },
    { kind: 'crumble', name: '风化槽石 I', zone: 'aqueduct' },
    { kind: 'crumble', name: '风化槽石 II', zone: 'aqueduct' },
    { kind: 'pad', name: '古拱残台', zone: 'aqueduct', propTag: 'aqueduct_arch' },
    { kind: 'seesaw', name: '古渠平衡梁 I', zone: 'aqueduct' },
    { kind: 'pillar', name: '水道桥墩 II', zone: 'aqueduct' },
    { kind: 'bounce', name: '湿苔孢子菇 I', zone: 'aqueduct' },
    { kind: 'pad', name: '叠水石阶台', zone: 'aqueduct' },
    { kind: 'pendulum', name: '水闸摆锤长桥', zone: 'aqueduct' },
    { kind: 'moving_v', name: '引水升降石 I', zone: 'aqueduct' },
    { kind: 'pillar', name: '水道桥墩 III', zone: 'aqueduct' },
    { kind: 'bounce', name: '湿苔孢子菇 II', zone: 'aqueduct' },
    { kind: 'checkpoint', name: '断桥古水门', zone: 'aqueduct', cpId: 'cp_aqueduct_mid' },
    { kind: 'bridge', name: '断水悬索木桥 II', zone: 'aqueduct', bridgeLen: 13.4, bridgeRise: 6.0 },
    { kind: 'crumble', name: '崩落闸砖 I', zone: 'aqueduct' },
    { kind: 'pillar', name: '孤立水柱 I', zone: 'aqueduct' },
    { kind: 'pillar', name: '孤立水柱 II', zone: 'aqueduct' },
    { kind: 'updraft', name: '水雾上升气流', zone: 'aqueduct', upHeight: 24.0 },
    { kind: 'pad', name: '渠顶断拱台', zone: 'aqueduct', propTag: 'ruin_arch' },
    { kind: 'seesaw', name: '古渠平衡梁 II', zone: 'aqueduct' },
    { kind: 'moving_v', name: '水轮升降石 II', zone: 'aqueduct' },
    { kind: 'bounce', name: '水亭弹跃菇', zone: 'aqueduct' },
    { kind: 'crumble', name: '崩落闸砖 II', zone: 'aqueduct' },
    { kind: 'bridge', name: '崖畔高悬木桥', zone: 'aqueduct', bridgeLen: 13.4, bridgeRise: 6.0 },
    { kind: 'pillar', name: '风崖界柱', zone: 'aqueduct' },
    { kind: 'checkpoint', name: '风车悬崖前哨', zone: 'windmill', cpId: 'cp_windmill_start' },

    // ================= BIOME 3: 巨型风车崖 (220m – 330m) =================
    { kind: 'windmill', name: '巨型木风车翼 I', zone: 'windmill', spinDir: 1 },
    { kind: 'pillar', name: '风崖石柱 I', zone: 'windmill' },
    { kind: 'crosswind', name: '横风窄木梁 I', zone: 'windmill', windMag: 4.3 },
    { kind: 'pad', name: '风蚀岩台', zone: 'windmill' },
    { kind: 'pendulum', name: '风塔巨木摆锤 I', zone: 'windmill' },
    { kind: 'crumble', name: '裂风悬石 I', zone: 'windmill' },
    { kind: 'bounce', name: '崖顶风菇 I', zone: 'windmill' },
    { kind: 'windmill', name: '巨型木风车翼 II', zone: 'windmill', spinDir: -1 },
    { kind: 'moving_v', name: '迎风升降台 I', zone: 'windmill' },
    { kind: 'bridge', name: '风崖索道木桥', zone: 'windmill', bridgeLen: 13.6, bridgeRise: 6.1 },
    { kind: 'pillar', name: '风崖石柱 II', zone: 'windmill' },
    { kind: 'bounce', name: '崖顶风菇 II', zone: 'windmill' },
    { kind: 'seesaw', name: '悬风跷跷梁', zone: 'windmill' },
    { kind: 'checkpoint', name: '巨型风车观景台', zone: 'windmill', cpId: 'cp_windmill_mid' },
    { kind: 'crosswind', name: '横风窄木梁 II', zone: 'windmill', windMag: 4.6 },
    { kind: 'crumble', name: '裂风悬石 II', zone: 'windmill' },
    { kind: 'pillar', name: '绝壁独石柱', zone: 'windmill' },
    { kind: 'updraft', name: '风车峡谷强气流', zone: 'windmill', upHeight: 24.8 },
    { kind: 'pad', name: '风车塔顶石坪', zone: 'windmill', propTag: 'ruin_arch' },
    { kind: 'windmill', name: '双旋风车翼 III', zone: 'windmill', spinDir: 1 },
    { kind: 'pendulum', name: '风塔巨木摆锤 II', zone: 'windmill' },
    { kind: 'moving_v', name: '风索升降台 II', zone: 'windmill' },
    { kind: 'bounce', name: '崖顶风菇 III', zone: 'windmill' },
    { kind: 'crumble', name: '裂风悬石 III', zone: 'windmill' },
    { kind: 'bridge', name: '石林衔接吊桥', zone: 'windmill', bridgeLen: 13.6, bridgeRise: 6.1 },
    { kind: 'checkpoint', name: '浮空石林前门', zone: 'pillars', cpId: 'cp_pillars_start' },

    // ================= BIOME 4: 浮空石林遗迹 (330m – 440m) =================
    { kind: 'pillar', name: '玄武石林柱 I', zone: 'pillars' },
    { kind: 'pillar', name: '玄武石林柱 II', zone: 'pillars' },
    { kind: 'pillar', name: '玄武石林柱 III', zone: 'pillars' },
    { kind: 'crumble', name: '断柱危板 I', zone: 'pillars' },
    { kind: 'bounce', name: '幽谷岩菇 I', zone: 'pillars' },
    { kind: 'pad', name: '古碑断台', zone: 'pillars', propTag: 'ruin_arch' },
    { kind: 'moving_v', name: '联动石林阶 I', zone: 'pillars' },
    { kind: 'moving_v', name: '联动石林阶 II', zone: 'pillars' },
    { kind: 'crosswind', name: '断崖拉扯独木 I', zone: 'pillars', windMag: 4.8 },
    { kind: 'pillar', name: '玄武石林柱 IV', zone: 'pillars' },
    { kind: 'pendulum', name: '石林巨摆古道', zone: 'pillars' },
    { kind: 'bounce', name: '幽谷岩菇 II', zone: 'pillars' },
    { kind: 'crumble', name: '断柱危板 II', zone: 'pillars' },
    { kind: 'checkpoint', name: '浮空石林中心碑台', zone: 'pillars', cpId: 'cp_pillars_mid' },
    { kind: 'seesaw', name: '石林悬崖跷跷木', zone: 'pillars' },
    { kind: 'pillar', name: '天柱连跃 I', zone: 'pillars' },
    { kind: 'pillar', name: '天柱连跃 II', zone: 'pillars' },
    { kind: 'pillar', name: '天柱连跃 III', zone: 'pillars' },
    { kind: 'updraft', name: '石林深渊气流柱', zone: 'pillars', upHeight: 25.0 },
    { kind: 'pad', name: '断林石拱平台', zone: 'pillars', propTag: 'ruin_arch' },
    { kind: 'crumble', name: '断柱危板 III', zone: 'pillars' },
    { kind: 'moving_v', name: '悬柱升降阶 III', zone: 'pillars' },
    { kind: 'bounce', name: '幽谷岩菇 III', zone: 'pillars' },
    { kind: 'crosswind', name: '断崖拉扯独木 II', zone: 'pillars', windMag: 5.0 },
    { kind: 'bridge', name: '雪线悬索栈桥', zone: 'pillars', bridgeLen: 13.8, bridgeRise: 6.2 },
    { kind: 'pillar', name: '霜界孤柱', zone: 'pillars' },
    { kind: 'checkpoint', name: '雪峰残垣入口台', zone: 'snowpeak', cpId: 'cp_snowpeak_start' },

    // ================= BIOME 5: 高空雪峰残垣 (440m – 550m) =================
    { kind: 'pad', name: '积雪悬石台 I', zone: 'snowpeak' },
    { kind: 'pillar', name: '冰霜石柱 I', zone: 'snowpeak' },
    { kind: 'crumble', name: '薄冰碎石板 I', zone: 'snowpeak' },
    { kind: 'crosswind', name: '雪暴窄独木桥 I', zone: 'snowpeak', windMag: 5.0 },
    { kind: 'bounce', name: '霜晶弹跳菇 I', zone: 'snowpeak' },
    { kind: 'pad', name: '雪峰残庙台', zone: 'snowpeak', propTag: 'snow_shrine' },
    { kind: 'pendulum', name: '冰崖巨摆通道', zone: 'snowpeak' },
    { kind: 'pillar', name: '冰霜石柱 II', zone: 'snowpeak' },
    { kind: 'moving_v', name: '寒云升降阶 I', zone: 'snowpeak' },
    { kind: 'moving_h', name: '寒云横移台', zone: 'snowpeak' },
    { kind: 'bounce', name: '霜晶弹跳菇 II', zone: 'snowpeak' },
    { kind: 'seesaw', name: '冻木平衡梁', zone: 'snowpeak' },
    { kind: 'bridge', name: '雪岭悬索木桥', zone: 'snowpeak', bridgeLen: 13.6, bridgeRise: 6.1 },
    { kind: 'checkpoint', name: '高空雪峰残垣哨台', zone: 'snowpeak', cpId: 'cp_snowpeak_mid' },
    { kind: 'pillar', name: '霜刃石柱 I', zone: 'snowpeak' },
    { kind: 'pillar', name: '霜刃石柱 II', zone: 'snowpeak' },
    { kind: 'crumble', name: '薄冰碎石板 II', zone: 'snowpeak' },
    { kind: 'updraft', name: '雪峰寒流升空柱', zone: 'snowpeak', upHeight: 25.5 },
    { kind: 'pad', name: '冰冠石台', zone: 'snowpeak' },
    { kind: 'windmill', name: '冰封巨风车翼', zone: 'snowpeak', spinDir: -1 },
    { kind: 'crosswind', name: '雪暴窄独木桥 II', zone: 'snowpeak', windMag: 5.2 },
    { kind: 'bounce', name: '霜晶弹跳菇 III', zone: 'snowpeak' },
    { kind: 'crumble', name: '薄冰碎石板 III', zone: 'snowpeak' },
    { kind: 'moving_v', name: '寒云升降阶 II', zone: 'snowpeak' },
    { kind: 'bridge', name: '苍穹圣阶引桥', zone: 'snowpeak', bridgeLen: 13.8, bridgeRise: 6.2 },
    { kind: 'checkpoint', name: '苍穹金色神殿前门', zone: 'celestial', cpId: 'cp_celestial_start' },

    // ================= BIOME 6: 苍穹金色神殿 (550m – 662m+) =================
    { kind: 'pillar', name: '黄金大理石柱 I', zone: 'celestial' },
    { kind: 'pillar', name: '黄金大理石柱 II', zone: 'celestial' },
    { kind: 'windmill', name: '旋转黄金星盘 I', zone: 'celestial', spinDir: 1 },
    { kind: 'crumble', name: '碎金试炼石 I', zone: 'celestial' },
    { kind: 'bounce', name: '圣光弹跃菇 I', zone: 'celestial' },
    { kind: 'pad', name: '云巅列柱石庭', zone: 'celestial' },
    { kind: 'pendulum', name: '圣殿黄金巨摆 I', zone: 'celestial' },
    { kind: 'crosswind', name: '云海飓风独木', zone: 'celestial', windMag: 5.2 },
    { kind: 'moving_v', name: '金阶升降浮台 I', zone: 'celestial' },
    { kind: 'moving_v', name: '金阶升降浮台 II', zone: 'celestial' },
    { kind: 'bridge', name: '苍穹玉石天阶 I', zone: 'celestial', bridgeLen: 13.8, bridgeRise: 6.2 },
    { kind: 'bounce', name: '圣光弹跃菇 II', zone: 'celestial' },
    { kind: 'checkpoint', name: '黄金星盘圣庭', zone: 'celestial', cpId: 'cp_celestial_mid' },
    { kind: 'windmill', name: '旋转黄金星盘 II', zone: 'celestial', spinDir: -1 },
    { kind: 'pillar', name: '圣殿玉柱连跃 I', zone: 'celestial' },
    { kind: 'pillar', name: '圣殿玉柱连跃 II', zone: 'celestial' },
    { kind: 'crumble', name: '碎金试炼石 II', zone: 'celestial' },
    { kind: 'seesaw', name: '金衡天平桥', zone: 'celestial' },
    { kind: 'bounce', name: '圣光弹跃菇 III', zone: 'celestial' },
    { kind: 'pendulum', name: '圣殿黄金巨摆 II', zone: 'celestial' },
    { kind: 'moving_v', name: '金阶升降浮台 III', zone: 'celestial' },
    { kind: 'crumble', name: '碎金试炼石 III', zone: 'celestial' },
    { kind: 'updraft', name: '升天金色光风柱', zone: 'celestial', upHeight: 26.2 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶', zone: 'celestial', bridgeLen: 14.4, bridgeRise: 6.5 },
    { kind: 'pillar', name: '登顶礼仪玉柱', zone: 'celestial' },
  ];

  for (let i = 0; i < plan.length; i++) {
    stages.push(createStageFromStep(plan[i], cursor, 'S', stages.length + 1, false));
  }

  // Final Grand Summit Sanctuary Stage cleanly reachable from final ceremonial pillar!
  const targetOrbitR = 16.0;
  const summitSize: [number, number, number] = [13.2, 3.0, 13.2];
  const centerDist = cursor.exitRadius + summitSize[0] * 0.48 + 1.9;
  const nextAng = cursor.angle + centerDist / targetOrbitR;
  const idealX = Math.cos(nextAng) * targetOrbitR;
  const idealZ = Math.sin(nextAng) * targetOrbitR;
  let dx = idealX - cursor.x;
  let dz = idealZ - cursor.z;
  const dl = Math.hypot(dx, dz) || 1;
  dx /= dl;
  dz /= dl;

  const summitY = round2(cursor.y + 1.85);
  const summitStage: LevelStage = {
    id: `S${stages.length + 1}`,
    index: stages.length + 1,
    name: '苍穹金色神殿终点',
    zone: 'celestial',
    type: 'static',
    propTag: 'summit_altar',
    position: [round2(cursor.x + dx * centerDist), summitY, round2(cursor.z + dz * centerDist)],
    size: summitSize,
    checkpoint: {
      id: 'summit',
      label: `苍穹金色神殿 (${Math.round(summitY)}m)`,
      spawnOffset: [0, 1.85, 2.8],
    },
    isSummit: true,
  };
  stages.push(summitStage);

  const finalCursor: CursorState = {
    x: summitStage.position[0],
    y: summitStage.position[1],
    z: summitStage.position[2],
    angle: Math.atan2(summitStage.position[2], summitStage.position[0]),
    exitRadius: summitSize[0] * 0.48,
    index: summitStage.index,
    prevWasUpdraft: false,
    prevWasBounce: false,
    prevBouncePower: 19.3,
  };

  return { stages, finalCursor };
}

const CORE_BUILD = buildCoreCourse();
export const LEVEL_STAGES: LevelStage[] = CORE_BUILD.stages;
export const SUMMIT_ALTITUDE_ACTUAL = LEVEL_STAGES[LEVEL_STAGES.length - 1].position[1];

const ENDLESS_BIOME_CYCLE: AltitudeZone[] = ['celestial', 'snowpeak', 'pillars', 'windmill', 'aqueduct'];

const ENDLESS_CACHE = new Map<number, { stages: LevelStage[]; endCursor: CursorState }>();

/**
 * Generates deterministic 12-stage (+52m) Endless Ascent tower chunks stacked seamlessly
 * atop the 662m Celestial Summit (`chunkIdx = 1, 2, 3, ... -> ∞`).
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

  const pattern: StepSpec[] = [
    { kind: 'pillar', name: `${tag} 凌空石柱 I`, zone: biome },
    { kind: 'crumble', name: `${tag} 危石踏板 I`, zone: biome },
    { kind: 'bounce', name: `${tag} 弹跃光菇`, zone: biome },
    { kind: 'windmill', name: `${tag} 旋转星翼`, zone: biome, spinDir: chunkIdx % 2 === 0 ? 1 : -1 },
    { kind: 'crosswind', name: `${tag} 狂风窄梁`, zone: biome, windMag: Math.min(6.0, 4.6 + chunkIdx * 0.15) },
    { kind: 'pillar', name: `${tag} 凌空石柱 II`, zone: biome },
    { kind: 'pendulum', name: `${tag} 巨摆天桥`, zone: biome },
    { kind: 'moving_v', name: `${tag} 浮空升降阶`, zone: biome },
    { kind: 'crumble', name: `${tag} 危石踏板 II`, zone: biome },
    { kind: 'updraft', name: `${tag} 云巅升流柱`, zone: biome, upHeight: 19.5 },
    { kind: 'bridge', name: `${tag} 悬空天梯桥`, zone: biome, bridgeLen: 12.6, bridgeRise: 5.6 },
    { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}` },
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
