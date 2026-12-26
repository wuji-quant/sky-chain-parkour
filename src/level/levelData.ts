import type { AltitudeZone } from '../physics/constants.ts';

export type StageType =
  | 'static'
  | 'pillar'
  | 'bridge'
  | 'crumble'
  | 'bounce'
  | 'boost_ramp'
  | 'broken_bridge'
  | 'narrow_beam'
  | 'cantilever_ledge'
  // 100% STATIC high-playability architectural mechanics (ZERO moving/swinging/flipping platforms, ZERO ring/wind-tube clutter!)
  | 'sky_slide'
  | 'launch_pad'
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
  | 'crumble_stone'
  | 'suspension_bridge'
  | 'cliff_ledge'
  | 'snow_ledge'
  | 'snow_shrine'
  | 'temple_stairs'
  | 'temple_sanctuary'
  | 'summit_altar'
  | 'rune_boost_ramp'
  | 'broken_viaduct'
  | 'hanging_beam'
  | 'cantilever_corner'
  | 'banked_sky_slide'
  | 'lotus_launch_pad'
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
  /** Banked Curved Sky-Slide (`弧形倾斜云道 / 竞速滑道` — 100% static!) */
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
  /** Directional Lotus Launch Pad (`定向弹射莲台` — 100% stationary carved stone catapult!) */
  launchPad?: {
    radius: number;
    launchVel: [number, number, number];
    flightTime: number;
    exitPoint: [number, number, number];
  };
  /** Multi-Route Celestial Ruin Gauntlet (`多路径立体古殿复合段` — 100% static!) */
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
// Pure Static Fast-Flow "Dragon-Path" Course Builder
// - 100% STATIC solid geometry (ZERO swinging pendulums, drifting barges, flipping slabs,
//   rotating gears/windmills, seesaws, moving platforms, or ring/wind-tube clutter!)
// - Tight, punchy single-jump cadence (regular gaps ~1.35m..1.85m, regular dy <= 1.65m -> <=40% reach!)
// - Preserves all 13 exact checkpoint IDs and S10 crumble stage for room-hub parity!
// ============================================================================

type StepKind =
  | 'pad'
  | 'pillar'
  | 'crumble'
  | 'bounce'
  | 'bridge'
  | 'checkpoint'
  | 'boost_ramp'
  | 'broken_bridge'
  | 'narrow_beam'
  | 'cantilever_ledge'
  | 'sky_slide'
  | 'launch_pad'
  | 'ruin_gauntlet';

interface StepSpec {
  kind: StepKind;
  name: string;
  zone: AltitudeZone;
  propTag?: ScenicPropTag;
  cpId?: string;
  size?: [number, number, number];
  turnDeg?: number;
  dy?: number;
  gap?: number;
  bridgeRise?: number;
  bridgeLen?: number;
  rampLen?: number;
  rampPitchDeg?: number;
  cantileverTurn?: 1 | -1;
  slideCurveDeg?: number;
  slideRise?: number;
  launchSpan?: number;
  launchRise?: number;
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
  if (s.type === 'ruin_gauntlet' && s.ruinGauntlet) return [...s.ruinGauntlet.entryPoint];
  return [...s.position];
}

export function getStageExitPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeEnd) return [...s.bridgeEnd];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.end];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.exitPoint];
  if (s.type === 'sky_slide' && s.skySlide) return [...s.skySlide.exitPoint];
  if (s.type === 'launch_pad' && s.launchPad) return [...s.launchPad.exitPoint];
  if (s.type === 'ruin_gauntlet' && s.ruinGauntlet) return [...s.ruinGauntlet.exitPoint];
  return [...s.position];
}

export function getStageEntryRadius(s: LevelStage): number {
  if (s.type === 'bridge') return 0.72;
  if (s.type === 'boost_ramp') return 0.68;
  if (s.type === 'sky_slide') return 1.1;
  if (s.type === 'ruin_gauntlet') return 1.5;
  if (s.type === 'cantilever_ledge' && s.cantilever) return s.cantilever.wingWidth * 0.45;
  if (s.type === 'broken_bridge' || s.type === 'narrow_beam') return s.size[2] * 0.47;
  return Math.min(s.size[0], s.size[2]) * 0.48;
}

export function getStageExitRadius(s: LevelStage): number {
  if (s.type === 'bridge') return 0.72;
  if (s.type === 'boost_ramp') return 0.68;
  if (s.type === 'sky_slide') return 1.1;
  if (s.type === 'launch_pad') return 2.1;
  if (s.type === 'ruin_gauntlet') return 1.5;
  if (s.type === 'cantilever_ledge' && s.cantilever) return s.cantilever.wingWidth * 0.45;
  if (s.type === 'broken_bridge' || s.type === 'narrow_beam') return s.size[2] * 0.47;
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
    case 'boost_ramp':
      return 'rune_boost_ramp';
    case 'broken_bridge':
      return 'broken_viaduct';
    case 'narrow_beam':
      return 'hanging_beam';
    case 'cantilever_ledge':
      return 'cantilever_corner';
    case 'sky_slide':
      return 'banked_sky_slide';
    case 'launch_pad':
      return 'lotus_launch_pad';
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
        size = [6.6, 2.3, 6.6];
        break;
      case 'pillar':
        size = [2.75, 4.4, 2.75];
        break;
      case 'crumble':
        size = [3.15, 1.15, 3.15];
        break;
      case 'bounce':
        size = [4.4, 1.95, 4.4];
        break;
      case 'launch_pad':
        size = [4.8, 2.0, 4.8];
        break;
      case 'bridge':
        size = [spec.zone === 'celestial' ? 3.3 : 2.75, 0.78, spec.bridgeLen ?? 13.6];
        break;
      case 'boost_ramp':
        size = [3.3, 0.8, spec.rampLen ?? 7.8];
        break;
      case 'broken_bridge':
        size = [2.85, 1.15, 8.6];
        break;
      case 'narrow_beam':
        size = [2.15, 0.85, 7.6];
        break;
      case 'cantilever_ledge':
        size = [5.4, 1.35, 5.4];
        break;
      case 'sky_slide':
        size = [3.9, 0.82, 19.5];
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
        const diam = needsArch ? 6.2 : round2(3.85 + ((idx * 37) % 5) * 0.16);
        size = [diam, 1.9, diam];
        break;
      }
    }
  }

  let entryRadius: number;
  if (spec.kind === 'bridge') entryRadius = 0.72;
  else if (spec.kind === 'boost_ramp') entryRadius = 0.68;
  else if (spec.kind === 'sky_slide') entryRadius = 1.1;
  else if (spec.kind === 'ruin_gauntlet') entryRadius = 1.5;
  else if (spec.kind === 'cantilever_ledge') entryRadius = 1.25;
  else if (spec.kind === 'broken_bridge' || spec.kind === 'narrow_beam') entryRadius = size[2] * 0.47;
  else entryRadius = Math.min(size[0], size[2]) * 0.48;

  const isPrecisionTarget =
    spec.kind === 'pillar' || spec.kind === 'crumble' || spec.kind === 'narrow_beam';

  // Fast-Flow Pure Single-Jump Vertical Calibration (generous margin below 3.11m single-jump peak!)
  let dy: number;
  if (spec.dy !== undefined) {
    dy = spec.dy;
  } else if (cursor.prevKind === 'bounce') {
    dy = isPrecisionTarget ? 5.15 : 5.55;
  } else if (cursor.prevKind === 'boost_ramp') {
    dy = isPrecisionTarget ? 1.5 : 1.75;
  } else if (cursor.prevKind === 'sky_slide') {
    dy = isPrecisionTarget ? 1.45 : 1.75;
  } else if (cursor.prevKind === 'launch_pad') {
    dy = 0.15;
  } else if (spec.kind === 'bridge' || spec.kind === 'boost_ramp' || spec.kind === 'sky_slide') {
    dy = 0.55;
  } else if (isPrecisionTarget) {
    dy = idx % 2 === 0 ? 1.48 : 1.32;
  } else {
    dy = idx % 3 === 0 ? 1.65 : 1.48;
  }

  // Tight, Punchy Fast-Paced Edge Gaps (~1.35m..1.85m regular, ~2.15m..2.50m off slides/ramps!)
  const gapWave = ((idx * 29) % 4) * 0.08;
  const edgeGap =
    spec.gap ??
    (cursor.prevKind === 'sky_slide'
      ? isPrecisionTarget
        ? 2.15
        : 2.45
      : cursor.prevKind === 'boost_ramp'
        ? isPrecisionTarget
          ? 2.1
          : 2.4
        : cursor.prevKind === 'launch_pad'
          ? 1.15
          : cursor.prevKind === 'bounce'
            ? isPrecisionTarget
              ? 1.65
              : 1.95
            : spec.kind === 'bridge' || spec.kind === 'boost_ramp' || spec.kind === 'sky_slide'
              ? 0.95
              : spec.kind === 'pillar' || spec.kind === 'narrow_beam'
                ? round2(1.35 + gapWave)
                : spec.kind === 'crumble'
                  ? round2(1.42 + gapWave)
                  : round2(1.55 + gapWave));

  const centerDist = Math.max(2.6, cursor.exitRadius + entryRadius + edgeGap);

  let stage: LevelStage;
  let nextHeading = heading;

  if (spec.kind === 'sky_slide') {
    const curveDeg = spec.slideCurveDeg ?? (idx % 2 === 0 ? 68 : -68);
    const curveRad = (curveDeg * Math.PI) / 180;
    const segCount = 6;
    const segLen = 3.4;
    const totalRise = spec.slideRise ?? 4.2;
    const startDist = cursor.exitRadius + edgeGap;
    let sx = cursor.x + dirX * startDist;
    let sy = cursor.y + dy;
    let sz = cursor.z + dirZ * startDist;
    const entryPoint: [number, number, number] = [round2(sx), round2(sy), round2(sz)];

    const segments: NonNullable<LevelStage['skySlide']>['segments'] = [];
    const dH = curveRad / segCount;
    const bankSign = Math.sign(curveDeg) || 1;
    const segDys = [-0.15, 0.22, 0.58, 0.88, 1.05, 1.12];
    const dyScale = totalRise / segDys.reduce((a, b) => a + b, 0);

    for (let k = 0; k < segCount; k++) {
      const segH = wrapAngle(heading + dH * (k + 0.5));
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
      size: [3.9, 0.82, segLen * segCount],
      rotationY: round2(travelYaw),
      skySlide: {
        entryPoint,
        exitPoint,
        width: 3.9,
        curveDeg,
        bankRad: 0.16,
        speedMult: 1.44,
        launchBonusVy: 2.4,
        segments,
      },
      isEndless,
    };
  } else if (spec.kind === 'launch_pad') {
    const px = round2(cursor.x + dirX * centerDist);
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * centerDist);

    const horizSpan = spec.launchSpan ?? 14.5;
    const vertRise = spec.launchRise ?? 11.5;
    const flightTime = 1.24;
    const gAbs = 27.2;
    const exX = round2(px + dirX * horizSpan);
    const exY = round2(py + vertRise);
    const exZ = round2(pz + dirZ * horizSpan);

    const vx = (dirX * horizSpan) / flightTime;
    const vz = (dirZ * horizSpan) / flightTime;
    const vy = Math.min(25.2, (vertRise + 1.0 + 0.5 * gAbs * flightTime * flightTime) / flightTime);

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
        radius: 2.25,
        launchVel: [round2(vx), round2(vy), round2(vz)],
        flightTime,
        exitPoint: [exX, exY, exZ],
      },
      isEndless,
    };
  } else if (spec.kind === 'ruin_gauntlet') {
    const px = round2(cursor.x + dirX * (cursor.exitRadius + edgeGap + 3.9));
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * (cursor.exitRadius + edgeGap + 3.9));

    const entryPoint: [number, number, number] = [round2(px - dirX * 3.2), py, round2(pz - dirZ * 3.2)];
    const exitPoint: [number, number, number] = [round2(px + dirX * 3.2), py, round2(pz + dirZ * 3.2)];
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
    const bLen = spec.bridgeLen ?? 13.8;
    const bRise = spec.bridgeRise ?? 6.8;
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
    const pitchDeg = spec.rampPitchDeg ?? 20;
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
        launchBonusVy: 2.2,
      },
      isEndless,
    };
  } else if (spec.kind === 'cantilever_ledge') {
    const turnSign: 1 | -1 = spec.cantileverTurn ?? (idx % 2 === 0 ? 1 : -1);
    const wingLen = 5.4;
    const wingWidth = 2.65;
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

    if (spec.kind === 'broken_bridge' || spec.kind === 'narrow_beam') {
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
        bounce: { power: 19.8, radius: 1.85 },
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

/**
 * Pure Static High-Skill Speedrun Shortcut:
 * Boost Ramp -> Crumble Rune Disc -> Carved Stone Lotus Launch Pad aimed cleanly onto `rejoinStage`!
 * ZERO moving platforms, ZERO ring/wind tubes, 100% tight single-jump reachable!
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

  const perpX = -cdz * sideSign;
  const perpZ = cdx * sideSign;
  const bowAngle = sideSign * 0.62;
  const cosB = Math.cos(bowAngle);
  const sinB = Math.sin(bowAngle);
  const outDx = cdx * cosB - cdz * sinB;
  const outDz = cdx * sinB + cdz * cosB;
  const outYaw = Math.atan2(outDx, outDz);

  const outStages: LevelStage[] = [];

  const rampGap = 0.95;
  const rLen = 7.4;
  const pitchDeg = 19.5;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const rx0 = round2(fExit[0] + outDx * (fRad + rampGap));
  const ry0 = round2(fExit[1] + 0.55);
  const rz0 = round2(fExit[2] + outDz * (fRad + rampGap));
  const rx1 = round2(rx0 + outDx * (rLen * Math.cos(pitchRad)));
  const ry1 = round2(ry0 + rLen * Math.sin(pitchRad));
  const rz1 = round2(rz0 + outDz * (rLen * Math.cos(pitchRad)));

  outStages.push({
    id: `${shortcutId}_1`,
    index: baseIndex + 1,
    name: `${label} · 加速跳台`,
    zone: forkStage.zone,
    type: 'boost_ramp',
    propTag: 'rune_boost_ramp',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [round2((rx0 + rx1) * 0.5), round2((ry0 + ry1) * 0.5), round2((rz0 + rz1) * 0.5)],
    size: [3.1, 0.8, rLen],
    rotationY: round2(outYaw),
    boostRamp: {
      start: [rx0, ry0, rz0],
      end: [rx1, ry1, rz1],
      width: 3.1,
      pitchDeg,
      speedMult: 1.38,
      launchBonusVy: 2.2,
    },
  });

  const cRad = 1.54;
  const boostJumpGap = 2.25;
  const cx = round2(rx1 + outDx * (0.68 + cRad + boostJumpGap));
  const cy = round2(ry1 + 1.45);
  const cz = round2(rz1 + outDz * (0.68 + cRad + boostJumpGap));

  outStages.push({
    id: `${shortcutId}_2`,
    index: baseIndex + 2,
    name: `${label} · 凌空脆石`,
    zone: forkStage.zone,
    type: 'crumble',
    propTag: 'crumble_stone',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [cx, cy, cz],
    size: [3.1, 1.15, 3.1],
  });

  const toRejoinX = rEntry[0] - cx;
  const toRejoinZ = rEntry[2] - cz;
  const toRejoinH = Math.hypot(toRejoinX, toRejoinZ) || 1;
  const tx = toRejoinX / toRejoinH;
  const tz = toRejoinZ / toRejoinH;
  const padRad = 2.3;
  const padGap = 1.55;
  const wx = round2(cx + tx * (cRad + padRad + padGap) + perpX * 0.35);
  const wy = round2(cy + 1.35);
  const wz = round2(cz + tz * (cRad + padRad + padGap) + perpZ * 0.35);

  const jDx = rEntry[0] - wx;
  const jDz = rEntry[2] - wz;
  const jHoriz = Math.hypot(jDx, jDz) || 1;
  const stopHoriz = Math.max(1.8, jHoriz - rRad * 0.45);
  const targetX = wx + (jDx / jHoriz) * stopHoriz;
  const targetZ = wz + (jDz / jHoriz) * stopHoriz;
  const targetY = Math.max(wy + 2.2, rEntry[1] + 0.35);
  const flightTime = Math.min(1.48, Math.max(1.05, Math.hypot(stopHoriz, targetY - wy) / 15.5));
  const gAbs = 27.2;
  const lvx = (targetX - wx) / flightTime;
  const lvz = (targetZ - wz) / flightTime;
  const lvy = Math.min(25.2, (targetY - wy + 1.0 + 0.5 * gAbs * flightTime * flightTime) / flightTime);

  outStages.push({
    id: `${shortcutId}_3`,
    index: baseIndex + 3,
    name: `${label} · 捷径莲台`,
    zone: rejoinStage.zone,
    type: 'launch_pad',
    propTag: 'lotus_launch_pad',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [wx, wy, wz],
    size: [4.6, 2.0, 4.6],
    rotationY: round2(Math.atan2(targetX - wx, targetZ - wz)),
    launchPad: {
      radius: 2.2,
      launchVel: [round2(lvx), round2(lvy), round2(lvz)],
      flightTime: round2(flightTime),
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

  // S02: Crisp close-range opening pillar straight ahead (-Z) -> effortless punchy first hop!
  const s02: LevelStage = {
    id: 'S02',
    index: 2,
    name: '苔原起跳玉柱',
    zone: 'tundra',
    type: 'pillar',
    propTag: 'stone_pillar',
    branch: 'main',
    position: [0, 1.45, -7.25],
    size: [2.75, 4.4, 2.75],
  };
  mainStages.push(s02);

  const cursor: CursorState = {
    x: 0,
    y: 1.45,
    z: -7.25,
    heading: 0,
    exitRadius: 1.32,
    index: 2,
    prevKind: 'pillar',
    prevBouncePower: 19.8,
    prevBoostSpeedMult: 1.0,
    prevBoostLaunchVy: 0,
  };

  // Plan starts at S03! IMPORTANT: S10 (plan index 7) MUST be kind: 'crumble' for room-hub/sessions.test.mjs!
  // 100% STATIC solid parkour course: ZERO swinging pendulums, ZERO drifting barges, ZERO flipping slabs,
  // ZERO rotating gears/windmills, ZERO seesaws, ZERO crosswinds, ZERO ring/wind tubes!
  const plan: StepSpec[] = [
    // ================= BIOME 1: 云海苔原 (0m – 110m) =================
    // S03: Sweeping Banked Sky-Slide right off the opening pillar!
    { kind: 'sky_slide', name: '云海首座弧形云道', zone: 'tundra', turnDeg: 0, slideCurveDeg: 68, slideRise: 4.2 },
    // S04: Snappy landing terrace right off the slide!
    { kind: 'pad', name: '游龙飞跃观云坪', zone: 'tundra', turnDeg: -10 },
    // S05: Sharp -80° dragon turn onto Bounce Mushroom!
    { kind: 'bounce', name: '林间弹跃灵菇 I', zone: 'tundra', turnDeg: -80 },
    // S06: Elevated moss terrace
    { kind: 'pad', name: '林雾高台', zone: 'tundra', turnDeg: 18 },
    // S07: Ancient stone viaduct
    { kind: 'broken_bridge', name: '苔原古石残桥 I', zone: 'tundra', turnDeg: 14 },
    // S08: Static L-shaped staggered stone corner (replaced Flip-Bridge!)
    { kind: 'cantilever_ledge', name: '林海 L 型石阶转角', zone: 'tundra', turnDeg: 62, cantileverTurn: 1 },
    // S09: Multi-Route Celestial Ruin Gauntlet #1
    { kind: 'ruin_gauntlet', name: '苔原古殿立体穿行台', zone: 'tundra', turnDeg: -22 },
    // S10: MANDATORY 'crumble' stage (verified by room-hub/sessions.test.mjs — static until stepped on!)
    { kind: 'crumble', name: '裂苔符文脆石 I', zone: 'tundra', turnDeg: -66 },
    // S11: Sweeping wooden sky-bridge up to Mid-Tundra Checkpoint!
    { kind: 'bridge', name: '林海长悬云木栈桥', zone: 'tundra', turnDeg: 68, bridgeLen: 14.0, bridgeRise: 7.0 },
    // S12: Checkpoint 2
    { kind: 'checkpoint', name: '苔原林冠观景台', zone: 'tundra', cpId: 'cp_tundra_mid', turnDeg: 0 },
    // S13: Static stone arch viaduct (replaced Drifting Sky-Barge!)
    { kind: 'broken_bridge', name: '云海古石拱廊 I', zone: 'tundra', turnDeg: 78 },
    // S14: Stationary Carved Lotus Launch Pad soaring across the cloud valley!
    { kind: 'launch_pad', name: '苔原定向弹射莲台 I', zone: 'tundra', turnDeg: -68, launchSpan: 15.0, launchRise: 12.5 },
    // S15: Landing terrace
    { kind: 'pad', name: '云雾观景石坪', zone: 'tundra', turnDeg: 0 },
    // S16: Static L-Shaped Cliff Terrace (replaced Hanging Pendulum Platform above 41.7m!)
    { kind: 'cantilever_ledge', name: '天工悬崖 L 型石台', zone: 'tundra', turnDeg: -72, cantileverTurn: -1 },
    // S17: Dive-and-Launch #1 (-2.3m snappy plunge onto Bounce Mushroom!)
    { kind: 'bounce', name: '苔原俯冲弹跃菇 II', zone: 'tundra', turnDeg: 64, dy: -2.3, gap: 1.65 },
    // S18–S25: Crisp fast-paced bounce/ramp/bridge climb to Aqueduct (~110m)!
    { kind: 'bridge', name: '苔崖升云木栈桥', zone: 'tundra', turnDeg: -22, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'boost_ramp', name: '苔崖符文冲刺坡', zone: 'tundra', turnDeg: -64 },
    { kind: 'bounce', name: '苔原接云弹菇 III', zone: 'tundra', turnDeg: 12 },
    { kind: 'bridge', name: '古水道引桥栈道', zone: 'tundra', turnDeg: 72, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '古渠跃升灵菇', zone: 'tundra', turnDeg: -68 },
    { kind: 'bridge', name: '古水道入口天梯', zone: 'tundra', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '古渠门前弹跃菇', zone: 'tundra', turnDeg: 64 },
    { kind: 'bridge', name: '古水道引桥终段', zone: 'tundra', turnDeg: 0, bridgeLen: 14.0, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '古水道入口露台', zone: 'aqueduct', cpId: 'cp_aqueduct_start', turnDeg: 0, forkId: 'SC1' },

    // ================= BIOME 2: 断桥古水道 (110m – 225m) =================
    // Chapter 3: Aqueduct Dragon-Sweep (Parallel Shortcut SC1!)
    { kind: 'broken_bridge', name: '古水道残拱桥 I', zone: 'aqueduct', turnDeg: -68 },
    { kind: 'sky_slide', name: '古渠弧形倾云滑道', zone: 'aqueduct', turnDeg: 25, slideCurveDeg: 74, slideRise: 4.2 },
    { kind: 'pad', name: '古拱接云台', zone: 'aqueduct', propTag: 'aqueduct_arch', turnDeg: 0 },
    // Static elevated stone beam (replaced Flip-Bridge!)
    { kind: 'narrow_beam', name: '水道悬空古石梁', zone: 'aqueduct', turnDeg: 74 },
    { kind: 'bridge', name: '古渠叠水吊桥', zone: 'aqueduct', turnDeg: 15, bridgeLen: 14.0, bridgeRise: 7.0 },
    { kind: 'pad', name: '水道合流观景台', zone: 'aqueduct', turnDeg: 10, rejoinId: 'SC1' },
    // Chapter 4: Cantilever + Boost Ramp + Ruin Gauntlet + Bounce Climb
    { kind: 'cantilever_ledge', name: '水道 L 型悬挑转角', zone: 'aqueduct', turnDeg: 0, cantileverTurn: -1 },
    // Static ramp + arch (replaced Drifting Sky-Barge!)
    { kind: 'boost_ramp', name: '古渠飞跃符文坡', zone: 'aqueduct', turnDeg: -18 },
    { kind: 'ruin_gauntlet', name: '水门多路径立体古殿', zone: 'aqueduct', turnDeg: 68 },
    { kind: 'bounce', name: '水门弹跃孢子菇', zone: 'aqueduct', turnDeg: -78 },
    { kind: 'bridge', name: '古渠上层栈桥', zone: 'aqueduct', turnDeg: 0, bridgeLen: 14.0, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '断桥古水门', zone: 'aqueduct', cpId: 'cp_aqueduct_mid', turnDeg: 18 },
    { kind: 'pillar', name: '孤立玉石水柱 I', zone: 'aqueduct', turnDeg: -72 },
    { kind: 'pillar', name: '孤立玉石水柱 II', zone: 'aqueduct', turnDeg: 84 },
    { kind: 'crumble', name: '崩落闸砖脆石', zone: 'aqueduct', turnDeg: -68 },
    // Dive-and-Launch #2: Snappy -2.4m plunge onto Stationary Carved Lotus Launch Pad!
    { kind: 'launch_pad', name: '俯冲弹射青莲台', zone: 'aqueduct', turnDeg: 22, dy: -2.4, gap: 1.65, launchSpan: 15.5, launchRise: 12.8 },
    { kind: 'broken_bridge', name: '高架水道残拱桥', zone: 'aqueduct', turnDeg: 0 },
    // Static L-shaped terrace (replaced Pendulum Platform!)
    { kind: 'cantilever_ledge', name: '水闸悬挑古石台', zone: 'aqueduct', turnDeg: 72, cantileverTurn: 1 },
    { kind: 'bounce', name: '渠崖跃升灵菇', zone: 'aqueduct', turnDeg: -72 },
    { kind: 'bridge', name: '崖畔高悬木栈桥 I', zone: 'aqueduct', turnDeg: 68, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'sky_slide', name: '水道飞崖弧形滑道', zone: 'aqueduct', turnDeg: 0, slideCurveDeg: -72, slideRise: 4.2 },
    { kind: 'bounce', name: '风崖衔接弹菇', zone: 'aqueduct', turnDeg: 0 },
    { kind: 'bridge', name: '风车悬崖引桥 I', zone: 'aqueduct', turnDeg: 70, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '风崖顶跃升菇', zone: 'aqueduct', turnDeg: -68 },
    { kind: 'bridge', name: '风车悬崖引桥 II', zone: 'aqueduct', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '风崖古哨灵菇', zone: 'aqueduct', turnDeg: 66 },
    { kind: 'bridge', name: '风车悬崖引桥 III', zone: 'aqueduct', turnDeg: 0, bridgeLen: 14.0, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '风车悬崖前哨', zone: 'windmill', cpId: 'cp_windmill_start', turnDeg: 0 },

    // ================= BIOME 3: 巨型风车崖 (225m – 335m) =================
    // Chapter 5: Autumn Sky-Ridge — 100% Static Ruin / Beam / Slide / Cantilever Flow!
    { kind: 'cantilever_ledge', name: '风崖青石转角台 I', zone: 'windmill', turnDeg: -64, cantileverTurn: 1 },
    { kind: 'narrow_beam', name: '风崖悬吊窄梁 I', zone: 'windmill', turnDeg: 72 },
    { kind: 'sky_slide', name: '风崖俯冲大弯云道', zone: 'windmill', turnDeg: 0, slideCurveDeg: -76, slideRise: 4.2 },
    // Static stone viaduct (replaced Windmill Walk!)
    { kind: 'broken_bridge', name: '风崖高空古石桥', zone: 'windmill', turnDeg: 14 },
    // Static stone pillars + ruin gauntlet (replaced Flip-Bridge!)
    { kind: 'pillar', name: '秋风踏云玉柱 I', zone: 'windmill', turnDeg: 76 },
    { kind: 'ruin_gauntlet', name: '风崖双层古殿复合台', zone: 'windmill', turnDeg: -72 },
    // Static narrow beam (replaced Crosswind!)
    { kind: 'narrow_beam', name: '风崖高空石木梁', zone: 'windmill', turnDeg: 65 },
    { kind: 'bounce', name: '金秋弹跃灵菇', zone: 'windmill', turnDeg: -76 },
    { kind: 'bridge', name: '风崖索道木桥', zone: 'windmill', turnDeg: 22, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '巨型风车观景台', zone: 'windmill', cpId: 'cp_windmill_mid', turnDeg: 0, forkId: 'SC2' },
    // Chapter 6: Windmill Outer Arc (Parallel Shortcut SC2!)
    // Static boost ramp + broken bridge (replaced Sky-Barge & Pendulum Platform!)
    { kind: 'boost_ramp', name: '风崖疾风冲刺跳台', zone: 'windmill', turnDeg: -72 },
    { kind: 'broken_bridge', name: '风塔高架古石桥', zone: 'windmill', turnDeg: 68 },
    { kind: 'bounce', name: '风塔顶跃升灵菇', zone: 'windmill', turnDeg: 72 },
    { kind: 'bridge', name: '风塔长空天梯', zone: 'windmill', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'pad', name: '风车塔顶合流台', zone: 'windmill', propTag: 'ruin_arch', turnDeg: 0, rejoinId: 'SC2' },
    // Dive-and-Launch #3: Plunge -2.5m onto Carved Lotus Launch Pad!
    { kind: 'launch_pad', name: '风崖飞渡弹射莲台', zone: 'windmill', turnDeg: -82, dy: -2.5, gap: 1.65, launchSpan: 15.5, launchRise: 13.0 },
    // Static stone beam (replaced Seesaw!)
    { kind: 'narrow_beam', name: '悬风古石平衡梁', zone: 'windmill', turnDeg: 0 },
    { kind: 'bounce', name: '石林跃崖灵菇', zone: 'windmill', turnDeg: 76 },
    { kind: 'bridge', name: '石林衔接吊桥 I', zone: 'windmill', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'sky_slide', name: '石林入口回环云道', zone: 'windmill', turnDeg: -68, slideCurveDeg: 74, slideRise: 4.2 },
    { kind: 'bounce', name: '石林接云灵菇', zone: 'windmill', turnDeg: 0 },
    { kind: 'bridge', name: '石林前门天梯', zone: 'windmill', turnDeg: 70, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '石林跃门灵菇', zone: 'windmill', turnDeg: -66 },
    { kind: 'bridge', name: '石林正门引桥', zone: 'windmill', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '浮空石林前门', zone: 'pillars', cpId: 'cp_pillars_start', turnDeg: 0 },

    // ================= BIOME 4: 浮空石林遗迹 (335m – 445m) =================
    // Chapter 7: Serpentine Pillar Slalom + Sky-Slide + Ruin Gauntlet
    { kind: 'ruin_gauntlet', name: '石林天门多路径古殿', zone: 'pillars', turnDeg: 0 },
    { kind: 'boost_ramp', name: '穿门符文冲刺坡', zone: 'pillars', turnDeg: -68 },
    { kind: 'pillar', name: '游龙蛇形玉柱 I', zone: 'pillars', turnDeg: 0 },
    { kind: 'pillar', name: '游龙蛇形玉柱 II', zone: 'pillars', turnDeg: 84 },
    { kind: 'pillar', name: '游龙蛇形玉柱 III', zone: 'pillars', turnDeg: -90 },
    { kind: 'sky_slide', name: '石林回环弧形滑道', zone: 'pillars', turnDeg: 74, slideCurveDeg: 76, slideRise: 4.2 },
    { kind: 'crumble', name: '断柱危石 I', zone: 'pillars', turnDeg: 0 },
    // Static broken bridge + cantilever (replaced Flip-Bridge & Pendulum!)
    { kind: 'broken_bridge', name: '石林古石连拱桥', zone: 'pillars', turnDeg: -72 },
    { kind: 'cantilever_ledge', name: '石林悬挑古石角', zone: 'pillars', turnDeg: 66, cantileverTurn: -1 },
    { kind: 'bridge', name: '石林中心引桥', zone: 'pillars', turnDeg: -62, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '浮空石林中心碑台', zone: 'pillars', cpId: 'cp_pillars_mid', turnDeg: 0, forkId: 'SC3' },
    // Chapter 8: Pillar Valley Gauntlet (Parallel Shortcut SC3!)
    // Static ruin gauntlet + broken bridge (replaced Pendulum Platform & Celestial Gear!)
    { kind: 'ruin_gauntlet', name: '石林古碑穿行殿', zone: 'pillars', turnDeg: -72 },
    { kind: 'broken_bridge', name: '石林古拱残道', zone: 'pillars', turnDeg: 74 },
    { kind: 'launch_pad', name: '石林跨谷弹射莲台', zone: 'pillars', turnDeg: 68, launchSpan: 15.5, launchRise: 13.0 },
    { kind: 'pad', name: '断林合流石拱台', zone: 'pillars', propTag: 'ruin_arch', turnDeg: 0, rejoinId: 'SC3' },
    // Static ramp + bounce (replaced Sky-Barge!)
    { kind: 'boost_ramp', name: '石林深渊冲刺坡', zone: 'pillars', turnDeg: -82 },
    { kind: 'bounce', name: '石林飞云弹跃菇', zone: 'pillars', turnDeg: 72 },
    { kind: 'sky_slide', name: '石林断崖倾云滑道', zone: 'pillars', turnDeg: -76, slideCurveDeg: -74, slideRise: 4.2 },
    { kind: 'bounce', name: '雪线拔高灵菇', zone: 'pillars', turnDeg: 10 },
    { kind: 'cantilever_ledge', name: '雪线 L 型悬挑台', zone: 'pillars', turnDeg: 66, cantileverTurn: 1 },
    { kind: 'bridge', name: '雪线悬索栈桥 I', zone: 'pillars', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '雪线云顶跃菇', zone: 'pillars', turnDeg: -70 },
    { kind: 'bridge', name: '雪线悬索栈桥 II', zone: 'pillars', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '雪峰前哨灵菇', zone: 'pillars', turnDeg: 68 },
    { kind: 'bridge', name: '雪峰入口天梯', zone: 'pillars', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '雪峰登门灵菇', zone: 'pillars', turnDeg: -66 },
    { kind: 'bridge', name: '雪峰前门长阶', zone: 'pillars', turnDeg: 0, bridgeLen: 14.0, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '雪峰残垣入口台', zone: 'snowpeak', cpId: 'cp_snowpeak_start', turnDeg: 0 },

    // ================= BIOME 5: 高空雪峰残垣 (445m – 555m) =================
    // Chapter 9: Alpine Dragon-Turns — 100% Static!
    { kind: 'broken_bridge', name: '雪峰白石残拱桥', zone: 'snowpeak', turnDeg: -65 },
    // Static cantilever + ruin gauntlet (replaced Flip-Bridge!)
    { kind: 'cantilever_ledge', name: '霜峰 L 型白石转角', zone: 'snowpeak', turnDeg: 48, cantileverTurn: 1 },
    { kind: 'ruin_gauntlet', name: '雪峰双檐古殿复合台', zone: 'snowpeak', turnDeg: 24 },
    { kind: 'sky_slide', name: '冰崖大回环倾云滑道', zone: 'snowpeak', turnDeg: 68, slideCurveDeg: -76, slideRise: 4.2 },
    { kind: 'pad', name: '雪峰残庙接云台', zone: 'snowpeak', propTag: 'snow_shrine', turnDeg: 0 },
    { kind: 'pillar', name: '雪峰连跃玉柱 I', zone: 'snowpeak', turnDeg: 74 },
    { kind: 'pillar', name: '雪峰连跃玉柱 II', zone: 'snowpeak', turnDeg: -84 },
    // Static narrow beam + crumble (replaced Crosswind & Pendulum Platform!)
    { kind: 'narrow_beam', name: '霜崖悬空古木梁', zone: 'snowpeak', turnDeg: 72 },
    { kind: 'crumble', name: '冰晶符文脆石', zone: 'snowpeak', turnDeg: -74 },
    { kind: 'bridge', name: '雪岭悬索栈桥', zone: 'snowpeak', turnDeg: 68, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '高空雪峰残垣哨台', zone: 'snowpeak', cpId: 'cp_snowpeak_mid', turnDeg: 0 },
    // Chapter 10: Dive-Launch + Static Alpine Ascent into Celestial Temple!
    { kind: 'launch_pad', name: '冰崖失重弹射莲台', zone: 'snowpeak', turnDeg: -80, dy: -2.5, gap: 1.65, launchSpan: 15.5, launchRise: 13.0 },
    // Static broken bridge + boost ramp (replaced Celestial Gear & Sky-Barge!)
    { kind: 'broken_bridge', name: '冰封天工石拱桥', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'boost_ramp', name: '雪巅冰晶冲刺坡', zone: 'snowpeak', turnDeg: 78 },
    { kind: 'narrow_beam', name: '霜峰悬吊木梁', zone: 'snowpeak', turnDeg: -72 },
    { kind: 'bounce', name: '雪巅腾跃冰菇 I', zone: 'snowpeak', turnDeg: 68 },
    { kind: 'sky_slide', name: '雪巅穿云大弯滑道', zone: 'snowpeak', turnDeg: -74, slideCurveDeg: 76, slideRise: 4.2 },
    { kind: 'bounce', name: '雪巅腾跃冰菇 II', zone: 'snowpeak', turnDeg: 0 },
    { kind: 'bridge', name: '苍穹圣阶引桥 I', zone: 'snowpeak', turnDeg: 68, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '圣门接云灵菇', zone: 'snowpeak', turnDeg: -68 },
    { kind: 'bridge', name: '苍穹圣阶引桥 II', zone: 'snowpeak', turnDeg: 65, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '圣殿前门跃菇', zone: 'snowpeak', turnDeg: -65 },
    { kind: 'bridge', name: '苍穹圣阶引桥 III', zone: 'snowpeak', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '苍穹登门灵菇', zone: 'snowpeak', turnDeg: 64 },
    { kind: 'bridge', name: '苍穹圣阶引桥 IV', zone: 'snowpeak', turnDeg: 0, bridgeLen: 14.0, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '苍穹金色神殿前门', zone: 'celestial', cpId: 'cp_celestial_start', turnDeg: 0 },

    // ================= BIOME 6: 苍穹金色神殿 (555m – 670m+) =================
    // Chapter 11: Grand Celestial Static Parkour Symphony!
    { kind: 'sky_slide', name: '圣殿黄金弧形云道', zone: 'celestial', turnDeg: 0, slideCurveDeg: 74, slideRise: 4.2 },
    // Static stone terrace + ruin gauntlet + cantilever (replaced Celestial Gear, Flip-Bridge, Pendulum!)
    { kind: 'pad', name: '苍穹黄金观云台', zone: 'celestial', turnDeg: 0 },
    { kind: 'ruin_gauntlet', name: '苍穹立体神殿长廊', zone: 'celestial', turnDeg: -78 },
    { kind: 'cantilever_ledge', name: '圣庭黄金 L 型转角', zone: 'celestial', turnDeg: 72, cantileverTurn: 1 },
    { kind: 'broken_bridge', name: '苍穹金石古拱桥', zone: 'celestial', turnDeg: -68 },
    { kind: 'boost_ramp', name: '圣庭黄金冲刺跳台', zone: 'celestial', turnDeg: 72 },
    { kind: 'crumble', name: '碎金试炼脆石 I', zone: 'celestial', turnDeg: 0 },
    { kind: 'pillar', name: '苍穹玉石华柱 I', zone: 'celestial', turnDeg: -78 },
    { kind: 'bridge', name: '苍穹玉石天阶 I', zone: 'celestial', turnDeg: 68, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'checkpoint', name: '黄金星盘圣庭', zone: 'celestial', cpId: 'cp_celestial_mid', turnDeg: 0, forkId: 'SC4' },
    // Chapter 12: Final Ascent Climax (Parallel Shortcut SC4!)
    // Static broken bridge + lotus launch (replaced Sky-Barge!)
    { kind: 'broken_bridge', name: '苍穹黄金古拱廊', zone: 'celestial', turnDeg: -72 },
    { kind: 'launch_pad', name: '圣庭飞天弹射莲台', zone: 'celestial', turnDeg: 78, launchSpan: 15.5, launchRise: 13.0 },
    { kind: 'pad', name: '神殿朝圣合流坪', zone: 'celestial', turnDeg: 0, rejoinId: 'SC4' },
    { kind: 'sky_slide', name: '登顶终章回环云道', zone: 'celestial', turnDeg: 72, slideCurveDeg: -74, slideRise: 4.2 },
    // Static narrow beam (replaced Windmill Walk!)
    { kind: 'narrow_beam', name: '星穹黄金古石梁', zone: 'celestial', turnDeg: 0 },
    { kind: 'ruin_gauntlet', name: '神殿终极天门长廊', zone: 'celestial', turnDeg: -74 },
    { kind: 'bounce', name: '苍穹圣光跃菇 I', zone: 'celestial', turnDeg: 68 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 I', zone: 'celestial', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '苍穹圣光跃菇 II', zone: 'celestial', turnDeg: -66 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 II', zone: 'celestial', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '苍穹圣光跃菇 III', zone: 'celestial', turnDeg: 64 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 III', zone: 'celestial', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
    { kind: 'bounce', name: '苍穹圣光跃菇 IV', zone: 'celestial', turnDeg: -64 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 IV', zone: 'celestial', turnDeg: 0, bridgeLen: 14.2, bridgeRise: 7.0 },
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
  const summitDist = cursor.exitRadius + summitSize[0] * 0.48 + 1.6;
  const summitY = round2(cursor.y + 1.5);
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

  const shortcutLabels: Record<string, string> = {
    SC1: '水道极速捷径',
    SC2: '风崖莲台捷径',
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
 * Pure Static Fast-Flow Endless Generator (670m -> 1500m+):
 * 100% STATIC solid geometry — ZERO moving/swinging/flipping platforms, ZERO ring/wind tubes!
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
          { kind: 'sky_slide', name: `${tag} 弧形倾云滑道`, zone: biome, turnDeg: sgn * 68, slideCurveDeg: -sgn * 74, slideRise: 4.2 },
          { kind: 'pad', name: `${tag} 游龙接云台`, zone: biome, turnDeg: 0 },
          { kind: 'bounce', name: `${tag} 凌云弹跃灵菇`, zone: biome, turnDeg: sgn * 76 },
          { kind: 'ruin_gauntlet', name: `${tag} 立体古殿穿行段`, zone: biome, turnDeg: 0 },
          { kind: 'cantilever_ledge', name: `${tag} 悬崖 L 型石阶`, zone: biome, turnDeg: -sgn * 74, cantileverTurn: sgn },
          { kind: 'broken_bridge', name: `${tag} 古石凌云拱桥`, zone: biome, turnDeg: sgn * 70 },
          { kind: 'launch_pad', name: `${tag} 跨谷弹射莲台`, zone: biome, turnDeg: -sgn * 74, launchSpan: 15.5, launchRise: 12.8 },
          { kind: 'bridge', name: `${tag} 云霄天梯桥`, zone: biome, turnDeg: 0, bridgeLen: 14.0, bridgeRise: 7.0 },
          { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
        ]
      : mode === 1
        ? [
            { kind: 'boost_ramp', name: `${tag} 凌云符文冲刺坡`, zone: biome, turnDeg: -sgn * 72 },
            { kind: 'pillar', name: `${tag} 游龙玉柱 I`, zone: biome, turnDeg: sgn * 80 },
            { kind: 'pillar', name: `${tag} 游龙玉柱 II`, zone: biome, turnDeg: -sgn * 84 },
            { kind: 'launch_pad', name: `${tag} 失重俯冲莲台`, zone: biome, turnDeg: sgn * 64, dy: -2.4, gap: 1.65, launchSpan: 15.5, launchRise: 13.0 },
            { kind: 'broken_bridge', name: `${tag} 凌空断拱桥`, zone: biome, turnDeg: 0 },
            { kind: 'sky_slide', name: `${tag} 凌云大弯滑道`, zone: biome, turnDeg: -sgn * 74, slideCurveDeg: sgn * 76, slideRise: 4.2 },
            { kind: 'bounce', name: `${tag} 星海弹跃菇`, zone: biome, turnDeg: 0 },
            { kind: 'bridge', name: `${tag} 星穹石阶桥`, zone: biome, turnDeg: sgn * 70, bridgeLen: 14.0, bridgeRise: 7.0 },
            { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
          ]
        : mode === 2
          ? [
              { kind: 'narrow_beam', name: `${tag} 凌云古石窄梁`, zone: biome, turnDeg: sgn * 72 },
              { kind: 'broken_bridge', name: `${tag} 星海残拱石桥`, zone: biome, turnDeg: -sgn * 78 },
              { kind: 'ruin_gauntlet', name: `${tag} 天工神殿复合段`, zone: biome, turnDeg: sgn * 74 },
              { kind: 'crumble', name: `${tag} 危石踏板`, zone: biome, turnDeg: -sgn * 70 },
              { kind: 'cantilever_ledge', name: `${tag} 天工悬挑石台`, zone: biome, turnDeg: sgn * 74, cantileverTurn: -sgn as 1 | -1 },
              { kind: 'bounce', name: `${tag} 失重俯冲灵菇`, zone: biome, turnDeg: -sgn * 68, dy: -2.3, gap: 1.65 },
              { kind: 'pillar', name: `${tag} 星海踏云玉柱`, zone: biome, turnDeg: 0 },
              { kind: 'bridge', name: `${tag} 天工引桥`, zone: biome, turnDeg: sgn * 72, bridgeLen: 14.0, bridgeRise: 7.0 },
              { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: 0 },
            ]
          : [
              { kind: 'boost_ramp', name: `${tag} 穿云加速跳台`, zone: biome, turnDeg: -sgn * 72 },
              { kind: 'pad', name: `${tag} 飞云落坪`, zone: biome, turnDeg: 0 },
              { kind: 'sky_slide', name: `${tag} 星海弧形云道`, zone: biome, turnDeg: sgn * 78, slideCurveDeg: -sgn * 74, slideRise: 4.2 },
              { kind: 'narrow_beam', name: `${tag} 悬空古石横梁`, zone: biome, turnDeg: 0 },
              { kind: 'launch_pad', name: `${tag} 莲台飞跃台`, zone: biome, turnDeg: -sgn * 78, launchSpan: 15.5, launchRise: 13.0 },
              { kind: 'broken_bridge', name: `${tag} 凌云石拱桥`, zone: biome, turnDeg: 0 },
              { kind: 'ruin_gauntlet', name: `${tag} 古殿高空长廊`, zone: biome, turnDeg: sgn * 74 },
              { kind: 'bridge', name: `${tag} 云巅天阶`, zone: biome, turnDeg: -sgn * 68, bridgeLen: 14.0, bridgeRise: 7.0 },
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
