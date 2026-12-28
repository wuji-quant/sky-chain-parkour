import {courseOffsets} from './courseOffsets.ts';
import { getZoneForAltitude, PHYSICS, type AltitudeZone } from '../physics/constants.ts';
import { computeBallisticReachAtDy } from '../physics/jumpEnvelope.ts';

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
  // 100% STATIC player-controlled parkour mechanics (ZERO moving/swinging/flipping platforms, ZERO blind launch_pad catapults, ZERO ring/wind tubes!)
  | 'sky_slide'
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
  | 'celestial_ruin_gauntlet';

export type BranchKind = 'main' | 'left' | 'right' | 'cross' | 'shortcut';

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
  branch?: BranchKind;
  shortcutGroupId?: string;
  wingGroupId?: string;
  crossLinkId?: string;
  bridgeStart?: [number, number, number];
  bridgeEnd?: [number, number, number];
  bridgeWidth?: number;
  /** Exact linear entry/exit edges for broken_bridge & narrow_beam (prevents sideways mid-span gaps!) */
  spanStart?: [number, number, number];
  spanEnd?: [number, number, number];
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

export interface WingBranchDef {
  id: string;
  label: string;
  side: 'left' | 'right';
  zone: AltitudeZone;
  segmentIndex: number;
  forkStageId: string;
  rejoinStageId: string;
  stageIds: string[];
}

export interface CrossWeaveDef {
  id: string;
  fromStageId: string;
  toStageId: string;
  fromBranch: 'main' | 'left' | 'right';
  toBranch: 'main' | 'left' | 'right';
  stageIds: string[];
}

export interface ChaseSpawnPreset {
  leadMeters: 20 | 30 | 40;
  stageId: string;
  label: string;
  altitude: number;
  spawnPos: [number, number, number];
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
// v12 Compact Precision Pads + High-Amplitude Dragon-Path Course Builder
// - 100% STATIC solid geometry & 100% pure original single-jump / bounce!
// - Regular modules shrunk ~22%-35% (early 15%: ~18%-22%, mid/late/endless: compact precision)
// - Safe multiplayer hubs (Start 7.7m, Checkpoints 5.8m, Summit 10.4m) shrunk <=12.5%
// - True-3D-collider exact gap solver hits 65%-76% regular / 76%-83.5% high-skill & shortcut single-jump tension
// - High-amplitude 45°-125° alternating left/right Dragon-Path turns on nearly every single step!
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
  | 'ruin_gauntlet';

type DifficultyTier = 'early' | 'mid' | 'late';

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
  forkId?: string;
  rejoinId?: string;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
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

function isLinearSpanType(type: StageType | StepKind): boolean {
  return (
    type === 'bridge' ||
    type === 'boost_ramp' ||
    type === 'sky_slide' ||
    type === 'broken_bridge' ||
    type === 'narrow_beam'
  );
}

function getDifficultyTier(seqNum: number, isEndless: boolean): { tier: DifficultyTier; t: number } {
  if (isEndless) return { tier: 'late', t: 1.0 };
  if (seqNum <= 25) return { tier: 'early', t: clamp((seqNum - 2) / 23, 0, 1) };
  if (seqNum <= 92) return { tier: 'mid', t: clamp((seqNum - 25) / 67, 0, 1) };
  return { tier: 'late', t: clamp((seqNum - 92) / 72, 0, 1) };
}

export function getStageEntryPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeStart) return [...s.bridgeStart];
  if ((s.type === 'broken_bridge' || s.type === 'narrow_beam') && s.spanStart) return [...s.spanStart];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.start];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.entryPoint];
  if (s.type === 'sky_slide' && s.skySlide) return [...s.skySlide.entryPoint];
  if (s.type === 'ruin_gauntlet' && s.ruinGauntlet) return [...s.ruinGauntlet.entryPoint];
  return [...s.position];
}

export function getStageExitPoint(s: LevelStage): [number, number, number] {
  if (s.type === 'bridge' && s.bridgeEnd) return [...s.bridgeEnd];
  if ((s.type === 'broken_bridge' || s.type === 'narrow_beam') && s.spanEnd) return [...s.spanEnd];
  if (s.type === 'boost_ramp' && s.boostRamp) return [...s.boostRamp.end];
  if (s.type === 'cantilever_ledge' && s.cantilever) return [...s.cantilever.exitPoint];
  if (s.type === 'sky_slide' && s.skySlide) return [...s.skySlide.exitPoint];
  if (s.type === 'ruin_gauntlet' && s.ruinGauntlet) return [...s.ruinGauntlet.exitPoint];
  return [...s.position];
}

export function getStageEntryRadius(s: LevelStage): number {
  if (
    s.type === 'bridge' ||
    s.type === 'boost_ramp' ||
    s.type === 'sky_slide' ||
    s.type === 'broken_bridge' ||
    s.type === 'narrow_beam' ||
    s.type === 'ruin_gauntlet'
  ) {
    return 0.0;
  }
  if (s.type === 'cantilever_ledge' && s.cantilever) {
    return round2(s.cantilever.wingLen * 0.03 + s.cantilever.wingWidth * 0.225);
  }
  return Math.min(s.size[0], s.size[2]) * 0.5;
}

export function getStageExitRadius(s: LevelStage): number {
  if (
    s.type === 'bridge' ||
    s.type === 'boost_ramp' ||
    s.type === 'sky_slide' ||
    s.type === 'broken_bridge' ||
    s.type === 'narrow_beam' ||
    s.type === 'ruin_gauntlet'
  ) {
    return 0.0;
  }
  if (s.type === 'cantilever_ledge' && s.cantilever) {
    return round2(s.cantilever.wingLen * 0.03 + s.cantilever.wingWidth * 0.225);
  }
  return Math.min(s.size[0], s.size[2]) * 0.5;
}

/**
 * Exact 1:1 walkable Rapier collider boundary points in XZ + top surface Y.
 * Shared by both v12 course placement solver and `scripts/verify_level.mjs`!
 */
export function sampleTrueColliderSurface(
  stage: LevelStage,
  mode: 'entry' | 'exit'
): { pts: [number, number][]; topY: number } {
  const [x, y, z] = stage.position;
  const [w, , d] = stage.size;
  const pts: [number, number][] = [];

  if (stage.type === 'bridge' && stage.bridgeStart && stage.bridgeEnd) {
    const a = stage.bridgeStart;
    const b = stage.bridgeEnd;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dz) || 1;
    const rx = dz / len;
    const rz = -dx / len;
    const hw = (stage.bridgeWidth ?? w) * 0.5;
    const end = mode === 'entry' ? a : b;
    for (let u = -1; u <= 1; u += 0.5) {
      pts.push([end[0] + rx * u * hw, end[2] + rz * u * hw]);
    }
    return { pts, topY: end[1] };
  }

  if (stage.type === 'boost_ramp' && stage.boostRamp) {
    const a = stage.boostRamp.start;
    const b = stage.boostRamp.end;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dz) || 1;
    const rx = dz / len;
    const rz = -dx / len;
    const hw = stage.boostRamp.width * 0.5;
    const end = mode === 'entry' ? a : b;
    for (let u = -1; u <= 1; u += 0.5) {
      pts.push([end[0] + rx * u * hw, end[2] + rz * u * hw]);
    }
    return { pts, topY: end[1] };
  }

  if (stage.type === 'sky_slide' && stage.skySlide) {
    const segs = stage.skySlide.segments;
    const seg = mode === 'entry' ? segs[0] : segs[segs.length - 1];
    const sin = Math.sin(seg.yaw);
    const cos = Math.cos(seg.yaw);
    const sign = mode === 'entry' ? -1 : 1;
    const hw = stage.skySlide.width * 0.5;
    for (let u = -1; u <= 1; u += 0.5) {
      pts.push([
        seg.center[0] + sin * sign * (seg.length * 0.5) + cos * u * hw,
        seg.center[2] + cos * sign * (seg.length * 0.5) - sin * u * hw,
      ]);
    }
    return { pts, topY: mode === 'entry' ? stage.skySlide.entryPoint[1] : stage.skySlide.exitPoint[1] };
  }

  if (stage.type === 'broken_bridge' || stage.type === 'narrow_beam' || stage.type === 'ruin_gauntlet') {
    const yaw = stage.rotationY ?? 0;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const hw = w * 0.5;
    const hd = d * 0.5;
    for (let u = -1; u <= 1; u += 0.25) {
      for (const v of [-1, 1]) {
        pts.push([x + cos * (u * hw) + sin * (v * hd), z - sin * (u * hw) + cos * (v * hd)]);
        pts.push([x + cos * (v * hw) + sin * (u * hd), z - sin * (v * hw) + cos * (u * hd)]);
      }
    }
    return { pts, topY: y };
  }

  if (stage.type === 'cantilever_ledge' && stage.cantilever) {
    const a = mode === 'entry' ? stage.cantilever.entryPoint : stage.position;
    const b = mode === 'entry' ? stage.position : stage.cantilever.exitPoint;
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dz) || 1;
    const fx = dx / len;
    const fz = dz / len;
    const rx = fz;
    const rz = -fx;
    const hw = stage.cantilever.wingWidth * 0.5;
    const wingLenActual = stage.cantilever.wingLen * 0.78 + stage.cantilever.wingWidth * 0.45;
    const overhang = Math.max(0, (wingLenActual - len) * 0.5);
    const tPad = overhang / len;
    for (let k = 0; k <= 6; k++) {
      const t = -tPad + (k / 6) * (1 + 2 * tPad);
      for (const s of [-1, 0, 1]) {
        pts.push([a[0] + dx * t + rx * s * hw, a[2] + dz * t + rz * s * hw]);
      }
    }
    return { pts, topY: y };
  }

  // Celestial static platforms use square CuboidCollider; all other static/pillar/bounce/crumble use circular CylinderCollider
  if (stage.type === 'static' && stage.zone === 'celestial') {
    const hw = w * 0.5;
    const hd = d * 0.5;
    for (let u = -1; u <= 1; u += 0.25) {
      for (const v of [-1, 1]) {
        pts.push([x + u * hw, z + v * hd]);
        pts.push([x + v * hw, z + u * hd]);
      }
    }
    return { pts, topY: y };
  }

  const r = Math.min(w, d) * 0.5;
  for (let k = 0; k < 24; k++) {
    const ang = (k / 24) * Math.PI * 2;
    pts.push([x + Math.cos(ang) * r, z + Math.sin(ang) * r]);
  }
  return { pts, topY: y };
}

export function measureTrueColliderTransition(
  cur: LevelStage,
  next: LevelStage
): { trueEdgeGap: number; trueDy: number } {
  const fromSurf = sampleTrueColliderSurface(cur, 'exit');
  const toSurf = sampleTrueColliderSurface(next, 'entry');
  let bestDist = Infinity;
  for (const [ax, az] of fromSurf.pts) {
    for (const [bx, bz] of toSurf.pts) {
      const dist = Math.hypot(ax - bx, az - bz);
      if (dist < bestDist) bestDist = dist;
    }
  }
  return { trueEdgeGap: bestDist, trueDy: toSurf.topY - fromSurf.topY };
}

export function shiftStageXZ(stage: LevelStage, dx: number, dz: number): void {
  stage.position = [round2(stage.position[0] + dx), stage.position[1], round2(stage.position[2] + dz)];
  if (stage.bridgeStart) {
    stage.bridgeStart = [round2(stage.bridgeStart[0] + dx), stage.bridgeStart[1], round2(stage.bridgeStart[2] + dz)];
  }
  if (stage.bridgeEnd) {
    stage.bridgeEnd = [round2(stage.bridgeEnd[0] + dx), stage.bridgeEnd[1], round2(stage.bridgeEnd[2] + dz)];
  }
  if (stage.spanStart) {
    stage.spanStart = [round2(stage.spanStart[0] + dx), stage.spanStart[1], round2(stage.spanStart[2] + dz)];
  }
  if (stage.spanEnd) {
    stage.spanEnd = [round2(stage.spanEnd[0] + dx), stage.spanEnd[1], round2(stage.spanEnd[2] + dz)];
  }
  if (stage.boostRamp) {
    stage.boostRamp.start = [
      round2(stage.boostRamp.start[0] + dx),
      stage.boostRamp.start[1],
      round2(stage.boostRamp.start[2] + dz),
    ];
    stage.boostRamp.end = [
      round2(stage.boostRamp.end[0] + dx),
      stage.boostRamp.end[1],
      round2(stage.boostRamp.end[2] + dz),
    ];
  }
  if (stage.cantilever) {
    stage.cantilever.entryPoint = [
      round2(stage.cantilever.entryPoint[0] + dx),
      stage.cantilever.entryPoint[1],
      round2(stage.cantilever.entryPoint[2] + dz),
    ];
    stage.cantilever.exitPoint = [
      round2(stage.cantilever.exitPoint[0] + dx),
      stage.cantilever.exitPoint[1],
      round2(stage.cantilever.exitPoint[2] + dz),
    ];
  }
  if (stage.skySlide) {
    stage.skySlide.entryPoint = [
      round2(stage.skySlide.entryPoint[0] + dx),
      stage.skySlide.entryPoint[1],
      round2(stage.skySlide.entryPoint[2] + dz),
    ];
    stage.skySlide.exitPoint = [
      round2(stage.skySlide.exitPoint[0] + dx),
      stage.skySlide.exitPoint[1],
      round2(stage.skySlide.exitPoint[2] + dz),
    ];
    for (const seg of stage.skySlide.segments) {
      seg.center = [round2(seg.center[0] + dx), seg.center[1], round2(seg.center[2] + dz)];
    }
  }
  if (stage.ruinGauntlet) {
    stage.ruinGauntlet.entryPoint = [
      round2(stage.ruinGauntlet.entryPoint[0] + dx),
      stage.ruinGauntlet.entryPoint[1],
      round2(stage.ruinGauntlet.entryPoint[2] + dz),
    ];
    stage.ruinGauntlet.exitPoint = [
      round2(stage.ruinGauntlet.exitPoint[0] + dx),
      stage.ruinGauntlet.exitPoint[1],
      round2(stage.ruinGauntlet.exitPoint[2] + dz),
    ];
    stage.ruinGauntlet.highExitPoint = [
      round2(stage.ruinGauntlet.highExitPoint[0] + dx),
      stage.ruinGauntlet.highExitPoint[1],
      round2(stage.ruinGauntlet.highExitPoint[2] + dz),
    ];
  }
}

function alignStageToExactTrueGap(
  prevStage: LevelStage,
  stage: LevelStage,
  dirX: number,
  dirZ: number,
  targetGap: number
): void {
  for (let iter = 0; iter < 5; iter++) {
    const { trueEdgeGap } = measureTrueColliderTransition(prevStage, stage);
    const err = targetGap - trueEdgeGap;
    if (Math.abs(err) <= 0.015) break;
    shiftStageXZ(stage, dirX * err, dirZ * err);
  }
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
  prevStage: LevelStage;
  prevBouncePower: number;
  prevBoostSpeedMult: number;
  prevBoostLaunchVy: number;
  prevJumpHeading: number;
  lastTurnSign: 1 | -1;
}

/**
 * High-Amplitude Basin-Safe Dragon-Path Turn Solver:
 * - Preserves vivid 48°-122° left/right whip turns WITHOUT flattening turns when near the basin boundary!
 * - Off linear spans (bridge/ramp/slide/broken_bridge/narrow_beam), keeps |turn| in [48°, 80°]
 *   for clean forward-oblique cutoffs (zero handrail/sidewall doubling-back).
 * - Off point/circular stages, uses the full [56°, 122°] alternating left/right Dragon-Path spectrum.
 * - Also verifies global jump-to-jump vector change stays >= 46° (prevents slide/cantilever cancellation).
 */
function steerDragonHeading(cursor: CursorState, desiredTurnDeg: number | undefined, seqNum: number): { heading: number; turnSign: 1 | -1 } {
  const linearPrev = isLinearSpanType(cursor.prevKind);
  const curvedPrev = cursor.prevKind === 'sky_slide' || cursor.prevKind === 'cantilever_ledge';
  const minMag = curvedPrev ? 45 : linearPrev ? 48 : 56;
  const maxMag = cursor.prevKind === 'sky_slide' ? 60 : linearPrev ? 80 : 122;

  const fallbackSign: 1 | -1 = cursor.lastTurnSign === 1 ? -1 : 1;
  let mag = Math.abs(desiredTurnDeg ?? (linearPrev ? 64 : 88));
  if (mag < minMag) mag = minMag + ((seqNum * 17) % Math.max(8, Math.floor((maxMag - minMag) * 0.6)));
  mag = clamp(mag, minMag, maxMag);

  const preferredSign: 1 | -1 =
    desiredTurnDeg && Math.abs(desiredTurnDeg) >= 1
      ? (Math.sign(desiredTurnDeg) as 1 | -1)
      : fallbackSign;

  const evalCandidate = (sign: 1 | -1, degMag: number) => {
    const h = wrapAngle(cursor.heading + (sign * degMag * Math.PI) / 180);
    const [dx, dz] = headingToDir(h);
    const rNow = Math.hypot(cursor.x, cursor.z);
    const rProj = Math.hypot(cursor.x + dx * 11, cursor.z + dz * 11);
    const globalDeltaDeg = (Math.abs(wrapAngle(h - cursor.prevJumpHeading)) * 180) / Math.PI;
    // Also check radial pull toward basin center when outside r=50m
    const inwardH = Math.atan2(-cursor.x, cursor.z);
    const inwardErr = Math.abs(wrapAngle(inwardH - h));
    const globalOk = globalDeltaDeg >= 46 && globalDeltaDeg <= 124;
    let score = 0;
    if (globalOk) score += 260;
    else score -= Math.abs(globalDeltaDeg - 82) * 5;
    if (sign === preferredSign) score += 24;
    if (rNow > 50) {
      // Strongly favor whichever high-amplitude sign pulls cleanly back toward the sky basin!
      const pullGain = (rNow - rProj) * (rNow > 64 ? 14 : 6);
      score += pullGain - inwardErr * (rNow > 64 ? 32 : 12);
    } else if (rProj > 66) {
      score -= (rProj - 66) * 8;
    }
    return { h, sign, score, rProj, globalDeltaDeg };
  };

  const candidates = [
    evalCandidate(preferredSign, mag),
    evalCandidate((preferredSign * -1) as 1 | -1, mag),
    evalCandidate(preferredSign, clamp(mag + 14, minMag, maxMag)),
    evalCandidate((preferredSign * -1) as 1 | -1, clamp(mag + 14, minMag, maxMag)),
    evalCandidate(preferredSign, clamp(mag - 12, minMag, maxMag)),
    evalCandidate((preferredSign * -1) as 1 | -1, clamp(mag - 12, minMag, maxMag)),
  ];

  if (curvedPrev) {
    for (const s of [1, -1] as const) {
      for (const a of [45, 50, 56]) {
        candidates.push(evalCandidate(s, a));
      }
    }
  }

  // If near outer basin ring (r > 66m), also test sharp inward-biased angles within [minMag, maxMag]
  const rNow = Math.hypot(cursor.x, cursor.z);
  if (rNow > 62) {
    const inwardH = Math.atan2(-cursor.x, cursor.z);
    const rawInwardDiffDeg = (wrapAngle(inwardH - cursor.heading) * 180) / Math.PI;
    const inSign: 1 | -1 = rawInwardDiffDeg >= 0 ? 1 : -1;
    const inMag = clamp(Math.abs(rawInwardDiffDeg), minMag, maxMag);
    candidates.push(evalCandidate(inSign, inMag));
  }

  candidates.sort((a, b) => b.score - a.score);
  return { heading: candidates[0].h, turnSign: candidates[0].sign };
}

function computeV12StageSize(
  spec: StepSpec,
  seqNum: number,
  isEndless: boolean,
  propTag: ScenicPropTag
): [number, number, number] {
  if (spec.size) return spec.size;
  const { tier, t } = getDifficultyTier(seqNum, isEndless);
  const wave = ((seqNum * 37) % 5) / 4; // 0..1 deterministic micro-variation

  switch (spec.kind) {
    case 'checkpoint':
      // Safe multiplayer hub: -12.1% from v11's 6.6m -> guarantees 4-player zero-overlap respawn!
      return [5.8, 2.3, 5.8];
    case 'pillar': {
      // v11: 2.80m -> v12 early 2.24 (-20%), mid 2.02 (-28%), late/endless 1.88 (-33%)
      const diam =
        tier === 'early'
          ? round2(lerp(2.26, 2.18, t))
          : tier === 'mid'
            ? round2(lerp(2.12, 1.96, t))
            : round2(lerp(1.94, 1.86, t));
      return [diam, 4.2, diam];
    }
    case 'crumble': {
      // v11: 3.20m -> v12 early 2.54 (-21%), mid 2.32 (-28%), late/endless 2.14 (-33%)
      const diam =
        tier === 'early'
          ? round2(lerp(2.58, 2.48, t))
          : tier === 'mid'
            ? round2(lerp(2.42, 2.24, t))
            : round2(lerp(2.20, 2.12, t));
      return [diam, 1.12, diam];
    }
    case 'bounce': {
      // v11: 4.50m -> v12 early 3.56 (-21%), mid 3.30 (-27%), late/endless 3.06 (-32%)
      const diam =
        tier === 'early'
          ? round2(lerp(3.62, 3.48, t))
          : tier === 'mid'
            ? round2(lerp(3.40, 3.18, t))
            : round2(lerp(3.14, 3.04, t));
      return [diam, 1.85, diam];
    }
    case 'bridge': {
      // v11: 2.80m (celestial 3.30m) -> v12 -21%..-32% width, compact 12.2-12.8m run length
      const isCel = spec.zone === 'celestial';
      const w = isCel
        ? tier === 'late'
          ? round2(lerp(2.34, 2.22, t))
          : 2.42
        : tier === 'early'
          ? round2(lerp(2.26, 2.18, t))
          : tier === 'mid'
            ? round2(lerp(2.12, 1.98, t))
            : round2(lerp(1.96, 1.88, t));
      const len = round2((spec.bridgeLen ?? 14.0) * 0.88);
      return [w, 0.78, len];
    }
    case 'boost_ramp': {
      // v11: 3.30 x 7.60m -> v12 -21%..-32% width
      const w =
        tier === 'early'
          ? round2(lerp(2.66, 2.56, t))
          : tier === 'mid'
            ? round2(lerp(2.50, 2.34, t))
            : round2(lerp(2.30, 2.22, t));
      const len = spec.rampLen ?? (tier === 'early' ? 7.0 : tier === 'mid' ? 6.7 : 6.4);
      return [w, 0.8, len];
    }
    case 'broken_bridge': {
      // v11: 2.90 x 8.20m -> v12 early 2.30 (-21%), mid 2.12 (-27%), late/endless 1.94 (-33%)
      const w =
        tier === 'early'
          ? round2(lerp(2.34, 2.24, t))
          : tier === 'mid'
            ? round2(lerp(2.20, 2.04, t))
            : round2(lerp(2.00, 1.92, t));
      const len = tier === 'early' ? 7.4 : tier === 'mid' ? 7.0 : 6.6;
      return [w, 1.15, len];
    }
    case 'narrow_beam': {
      // v11: 2.20 x 7.20m -> v12 early 1.74 (-21%), mid 1.58 (-28%), late/endless 1.44 (-35%)
      const w =
        tier === 'early'
          ? round2(lerp(1.76, 1.70, t))
          : tier === 'mid'
            ? round2(lerp(1.64, 1.52, t))
            : round2(lerp(1.50, 1.44, t));
      const len = tier === 'early' ? 6.4 : tier === 'mid' ? 6.0 : 5.7;
      return [w, 0.85, len];
    }
    case 'cantilever_ledge': {
      // v11: wingWidth 2.65, wingLen 5.40 -> v12 -20%..-33%
      const wingLen = tier === 'early' ? 4.65 : tier === 'mid' ? 4.35 : 4.1;
      return [wingLen, 1.32, wingLen];
    }
    case 'sky_slide': {
      // v11: 3.90m width -> v12 early 3.10 (-21%), mid 2.86 (-27%), late/endless 2.64 (-32%)
      const w =
        tier === 'early'
          ? round2(lerp(3.14, 3.04, t))
          : tier === 'mid'
            ? round2(lerp(2.96, 2.76, t))
            : round2(lerp(2.72, 2.62, t));
      return [w, 0.82, 18.0];
    }
    case 'ruin_gauntlet': {
      // v11: 9.40 x 7.80m -> v12 early 7.52x6.24 (-20%), mid 7.14x5.93 (-24%), late 6.86x5.70 (-27%)
      const sc = tier === 'early' ? 0.80 : tier === 'mid' ? 0.76 : 0.73;
      return [round2(9.4 * sc), 2.0, round2(7.8 * sc)];
    }
    case 'pad':
    default: {
      const needsArch =
        propTag === 'ruin_gate' ||
        propTag === 'ruin_arch' ||
        propTag === 'aqueduct_arch' ||
        propTag === 'snow_shrine';
      if (needsArch) {
        // v11: 6.20m -> v12 4.60..5.04m (-19%..-26%) with arch scaled cleanly 1:1
        const diam = tier === 'early' ? 5.04 : tier === 'mid' ? 4.76 : 4.60;
        return [diam, 1.85, diam];
      }
      // v11: 3.90..4.54m (avg 4.22m) -> v12 early 3.28..3.48 (-19%), mid 2.94..3.20 (-27%), late 2.72..2.98 (-33%)
      const baseD =
        tier === 'early'
          ? lerp(3.44, 3.30, t)
          : tier === 'mid'
            ? lerp(3.16, 2.96, t)
            : lerp(2.94, 2.76, t);
      const diam = round2(baseD + (wave - 0.5) * 0.16);
      return [diam, 1.8, diam];
    }
  }
}

function computeTargetGapAndDy(
  spec: StepSpec,
  cursor: CursorState,
  seqNum: number,
  isEndless: boolean
): { dy: number; targetGap: number } {
  const { tier, t } = getDifficultyTier(seqNum, isEndless);
  const isPrecisionTarget =
    spec.kind === 'pillar' ||
    spec.kind === 'crumble' ||
    spec.kind === 'narrow_beam' ||
    spec.kind === 'broken_bridge';
  const fromPrecision =
    cursor.prevKind === 'pillar' ||
    cursor.prevKind === 'crumble' ||
    cursor.prevKind === 'narrow_beam';
  const highSkillCombo = (tier === 'late' || isEndless) && (isPrecisionTarget || fromPrecision);
  const wave = ((seqNum * 29) % 5) / 4; // 0..1

  // 1. Calibrate vertical climb step `dy` (pure original single-jump peak = 3.12m, bounce peak = 7.04m)
  let dy: number;
  if (spec.dy !== undefined) {
    dy = spec.dy;
  } else if (cursor.prevKind === 'bounce') {
    const baseBounceDy = tier === 'early' ? 4.35 : tier === 'mid' ? 4.55 : 4.68;
    dy = round2(baseBounceDy - (isPrecisionTarget ? 0.18 : 0));
  } else if (cursor.prevKind === 'boost_ramp' || cursor.prevKind === 'sky_slide') {
    const baseExitDy = tier === 'early' ? 1.75 : tier === 'mid' ? 1.95 : 2.10;
    dy = round2(baseExitDy + (wave - 0.5) * 0.16);
  } else if (spec.kind === 'bridge' || spec.kind === 'boost_ramp' || spec.kind === 'sky_slide') {
    dy = tier === 'early' ? 1.10 : tier === 'mid' ? 1.30 : 1.45;
  } else if (isPrecisionTarget) {
    dy =
      tier === 'early'
        ? round2(lerp(1.70, 1.90, t))
        : tier === 'mid'
          ? round2(lerp(1.98, 2.18, t) + (wave - 0.5) * 0.14)
          : round2(lerp(2.12, 2.30, t) + (wave - 0.5) * 0.12);
  } else {
    dy =
      tier === 'early'
        ? round2(lerp(1.65, 1.85, t))
        : tier === 'mid'
          ? round2(lerp(1.90, 2.12, t) + (wave - 0.5) * 0.14)
          : round2(lerp(2.04, 2.24, t) + (wave - 0.5) * 0.14);
  }

  // 2. Calibrate true 3D edge-to-edge gap directly against conservative single-jump parabola!
  if (spec.gap !== undefined) {
    return { dy, targetGap: spec.gap };
  }

  const singleReach = computeBallisticReachAtDy(dy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false);

  if (cursor.prevKind === 'bounce') {
    // Thrilling high bounce arc while guaranteeing 3D edge-to-edge <= 5.78m (chain-safe below 5.95m!)
    const maxChainH = Math.sqrt(Math.max(4.0, 5.76 * 5.76 - dy * dy));
    const desired = tier === 'early' ? 3.25 : tier === 'mid' ? 3.45 : 3.60;
    return { dy, targetGap: round2(Math.min(desired, maxChainH)) };
  }

  if (dy < -1.0) {
    // Dramatic dive-launch plunge: keep 3D edge-to-edge <= 5.60m (chain-safe!)
    const maxChainH = Math.sqrt(Math.max(4.0, 5.60 * 5.60 - dy * dy));
    return { dy, targetGap: round2(Math.min(5.15, maxChainH, singleReach.maxHorizDist * 0.62)) };
  }

  // Target conservative single-jump parabola ratio:
  // - Early 15%: 61% -> 69% (smooth ramp up!)
  // - Mid regular: 67% -> 74.5%, mid precision: 71% -> 76%
  // - Late/Endless regular: 70.5% -> 75.5%, late/endless high-skill combos: 77% -> 82.5%
  let targetRatio: number;
  if (tier === 'early') {
    targetRatio = lerp(0.61, 0.69, t) + (isPrecisionTarget ? 0.025 : 0) + (wave - 0.5) * 0.02;
  } else if (tier === 'mid') {
    targetRatio = isPrecisionTarget
      ? lerp(0.71, 0.755, t) + (wave - 0.5) * 0.02
      : lerp(0.67, 0.74, t) + (wave - 0.5) * 0.025;
  } else if (highSkillCombo) {
    targetRatio = lerp(0.77, 0.822, t) + (wave - 0.5) * 0.018;
  } else {
    targetRatio = lerp(0.705, 0.755, t) + (wave - 0.5) * 0.02;
  }

  // Slightly dial in ramp/bridge/slide entry/exit ratios so they stay crisp & chain-safe
  if (cursor.prevKind === 'boost_ramp' || cursor.prevKind === 'sky_slide') {
    // Evaluated against UNBOOSTED pure single jump so stopping on ramp is STILL 100% passable!
    targetRatio = clamp(targetRatio + 0.02, 0.65, 0.815);
  }
  if (spec.kind === 'bridge' || spec.kind === 'boost_ramp' || spec.kind === 'sky_slide') {
    targetRatio = clamp(targetRatio, 0.62, 0.75);
  }

  // Strict chain-safety cap: 3D edge-to-edge <= 5.52m (early/mid) or <= 5.68m (late/endless) < CHAIN_HARD_LIMIT (5.95m)!
  const max3D = tier === 'late' || isEndless ? 5.68 : 5.50;
  const maxChainHoriz = Math.sqrt(Math.max(4.0, max3D * max3D - dy * dy));
  const targetGap = round2(Math.min(singleReach.maxHorizDist * targetRatio, maxChainHoriz));
  return { dy, targetGap };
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

  const { heading, turnSign: chosenTurnSign } = steerDragonHeading(cursor, spec.turnDeg, seqNum);
  const [dirX, dirZ] = headingToDir(heading);
  const travelYaw = Math.atan2(dirX, dirZ);

  const size = computeV12StageSize(spec, seqNum, isEndless, propTag);
  const { tier } = getDifficultyTier(seqNum, isEndless);
  const { dy, targetGap } = computeTargetGapAndDy(spec, cursor, seqNum, isEndless);

  let entryRadius: number;
  if (
    spec.kind === 'bridge' ||
    spec.kind === 'boost_ramp' ||
    spec.kind === 'sky_slide' ||
    spec.kind === 'broken_bridge' ||
    spec.kind === 'narrow_beam' ||
    spec.kind === 'ruin_gauntlet'
  ) {
    entryRadius = 0.0;
  } else if (spec.kind === 'cantilever_ledge') {
    const wingWidth = tier === 'early' ? 2.12 : tier === 'mid' ? 1.94 : 1.78;
    entryRadius = round2(size[0] * 0.03 + wingWidth * 0.225);
  } else {
    entryRadius = Math.min(size[0], size[2]) * 0.5;
  }

  const centerDist = Math.max(2.6, cursor.exitRadius + entryRadius + targetGap);

  let stage: LevelStage;
  let nextHeading = heading;

  if (spec.kind === 'sky_slide') {
    const rawCurve = spec.slideCurveDeg ?? (idx % 2 === 0 ? 68 : -68);
    const curveDeg = Math.sign(rawCurve || 1) * clamp(Math.abs(rawCurve), 62, 70);
    const curveRad = (curveDeg * Math.PI) / 180;
    const segCount = 6;
    const segLen = tier === 'early' ? 3.15 : tier === 'mid' ? 3.05 : 2.95;
    const totalRise = spec.slideRise ?? 4.1;
    const startDist = cursor.exitRadius + targetGap;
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
      size: [size[0], size[1], round2(segLen * segCount)],
      rotationY: round2(travelYaw),
      skySlide: {
        entryPoint,
        exitPoint,
        width: size[0],
        curveDeg,
        bankRad: 0.16,
        speedMult: 1.44,
        launchBonusVy: 2.4,
        segments,
      },
      isEndless,
    };
  } else if (spec.kind === 'ruin_gauntlet') {
    const gScale = size[0] / 9.4;
    const halfD = size[2] * 0.5;
    const px = round2(cursor.x + dirX * (cursor.exitRadius + targetGap + halfD));
    const py = round2(cursor.y + dy);
    const pz = round2(cursor.z + dirZ * (cursor.exitRadius + targetGap + halfD));

    const entryPoint: [number, number, number] = [round2(px - dirX * halfD), py, round2(pz - dirZ * halfD)];
    const exitPoint: [number, number, number] = [round2(px + dirX * halfD), py, round2(pz + dirZ * halfD)];
    const highExitPoint: [number, number, number] = [
      round2(px + dirX * (2.2 * gScale)),
      round2(py + 4.9 * gScale),
      round2(pz + dirZ * (2.2 * gScale)),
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
      size,
      rotationY: round2(travelYaw),
      ruinGauntlet: {
        archYaw: round2(travelYaw),
        eaveHeight: round2(2.65 * gScale),
        highBeamHeight: round2(4.9 * gScale),
        entryPoint,
        exitPoint,
        highExitPoint,
      },
      isEndless,
    };
  } else if (spec.kind === 'bridge') {
    const startDist = cursor.exitRadius + targetGap;
    const bx0 = round2(cursor.x + dirX * startDist);
    const by0 = round2(cursor.y + dy);
    const bz0 = round2(cursor.z + dirZ * startDist);
    const bLen = size[2];
    const bRise = round2((spec.bridgeRise ?? 7.0) * 0.90);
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
  } else if (spec.kind === 'broken_bridge' || spec.kind === 'narrow_beam') {
    const spanLen = size[2];
    const startDist = cursor.exitRadius + targetGap;
    const sx0 = round2(cursor.x + dirX * startDist);
    const sy0 = round2(cursor.y + dy);
    const sz0 = round2(cursor.z + dirZ * startDist);
    const sx1 = round2(sx0 + dirX * spanLen);
    const sz1 = round2(sz0 + dirZ * spanLen);

    stage = {
      id,
      index: idx,
      name: spec.name,
      zone: spec.zone,
      type: spec.kind,
      propTag,
      branch: 'main',
      position: [round2((sx0 + sx1) * 0.5), sy0, round2((sz0 + sz1) * 0.5)],
      size,
      rotationY: round2(travelYaw),
      spanStart: [sx0, sy0, sz0],
      spanEnd: [sx1, sy0, sz1],
      isEndless,
    };
  } else if (spec.kind === 'boost_ramp') {
    const startDist = cursor.exitRadius + targetGap;
    const rx0 = round2(cursor.x + dirX * startDist);
    const ry0 = round2(cursor.y + dy);
    const rz0 = round2(cursor.z + dirZ * startDist);
    const rLen = size[2];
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
    const wingLen = size[0];
    const wingWidth = tier === 'early' ? 2.12 : tier === 'mid' ? 1.94 : 1.78;
    const startDist = cursor.exitRadius + targetGap + entryRadius;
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
      size: [wingLen, size[1], wingLen],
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

    if (spec.kind === 'pillar') {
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
      const bounceRadius = round2(1.9 * (size[0] / 4.5));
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
        bounce: { power: 19.8, radius: bounceRadius },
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

  // Exact true-3D-collider edge-to-edge gap calibration (eliminates box-corner & oblique-span drift!)
  alignStageToExactTrueGap(cursor.prevStage, stage, dirX, dirZ, targetGap);

  const exitPt = getStageExitPoint(stage);
  cursor.x = exitPt[0];
  cursor.y = exitPt[1];
  cursor.z = exitPt[2];
  cursor.heading = nextHeading;
  cursor.exitRadius = getStageExitRadius(stage);
  cursor.index = idx;
  cursor.prevKind = spec.kind;
  cursor.prevStage = stage;
  cursor.prevBouncePower = stage.bounce?.power ?? 19.8;
  cursor.prevBoostSpeedMult = stage.skySlide?.speedMult ?? stage.boostRamp?.speedMult ?? 1.0;
  cursor.prevBoostLaunchVy = stage.skySlide?.launchBonusVy ?? stage.boostRamp?.launchBonusVy ?? 0;
  cursor.prevJumpHeading = heading;
  cursor.lastTurnSign = chosenTurnSign;

  return stage;
}

/**
 * v12 High-Skill Compact Speedrun Shortcut (76%-83% Single-Jump Tension + Sharp Zig-Zag):
 * Compact Boost Ramp -> Compact Crumble Disc -> Compact Lotus Bounce Chain cleanly rejoining `rejoinStage`!
 * ZERO blind catapults, ZERO moving platforms, 100% pure single-jump / bounce reachable!
 */
function buildRiskRewardShortcut(
  shortcutId: string,
  label: string,
  forkStage: LevelStage,
  rejoinStage: LevelStage,
  sideSign: 1 | -1,
  baseIndex: number,
  skippedMainCount: number,
  bowRadMag = 0.96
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

  const bowAngle = sideSign * bowRadMag; // Bold outward zig-zag opening cut!
  const cosB = Math.cos(bowAngle);
  const sinB = Math.sin(bowAngle);
  const outDx = cdx * cosB - cdz * sinB;
  const outDz = cdx * sinB + cdz * cosB;
  const outYaw = Math.atan2(outDx, outDz);

  const outStages: LevelStage[] = [];

  // 1. Compact Boost Ramp off fork terrace (~78% single-jump gap, chain-safe!)
  const rampDy = 1.35;
  const rampSingleMax = computeBallisticReachAtDy(rampDy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false).maxHorizDist;
  const rampGap = round2(Math.min(rampSingleMax * 0.77, Math.sqrt(5.65 * 5.65 - rampDy * rampDy)));
  const rLen = 6.5;
  const rWidth = 2.32;
  const pitchDeg = 19.5;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const rx0 = round2(fExit[0] + outDx * (fRad + rampGap));
  const ry0 = round2(fExit[1] + rampDy);
  const rz0 = round2(fExit[2] + outDz * (fRad + rampGap));
  const rx1 = round2(rx0 + outDx * (rLen * Math.cos(pitchRad)));
  const ry1 = round2(ry0 + rLen * Math.sin(pitchRad));
  const rz1 = round2(rz0 + outDz * (rLen * Math.cos(pitchRad)));

  const rampStage: LevelStage = {
    id: `${shortcutId}_1`,
    index: baseIndex + 1,
    name: `${label} · 加速跳台`,
    zone: forkStage.zone,
    type: 'boost_ramp',
    propTag: 'rune_boost_ramp',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [round2((rx0 + rx1) * 0.5), round2((ry0 + ry1) * 0.5), round2((rz0 + rz1) * 0.5)],
    size: [rWidth, 0.8, rLen],
    rotationY: round2(outYaw),
    boostRamp: {
      start: [rx0, ry0, rz0],
      end: [rx1, ry1, rz1],
      width: rWidth,
      pitchDeg,
      speedMult: 1.38,
      launchBonusVy: 2.2,
    },
  };
  alignStageToExactTrueGap(forkStage, rampStage, outDx, outDz, rampGap);
  outStages.push(rampStage);

  // 2. Sharp counter-turn (~64°) onto Compact Crumble Rune Disc (2.22m, ~80% unboosted single-jump tension!)
  const rampEnd = rampStage.boostRamp!.end;
  const cutAngle = -sideSign * 1.10; // ~63° dramatic counter-cut!
  const cDirX = outDx * Math.cos(cutAngle) - outDz * Math.sin(cutAngle);
  const cDirZ = outDx * Math.sin(cutAngle) + outDz * Math.cos(cutAngle);
  const cDiam = 2.22;
  const cRad = cDiam * 0.5;
  const crumbleDy = 2.05;
  const crumbleSingleMax = computeBallisticReachAtDy(crumbleDy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false).maxHorizDist;
  const boostJumpGap = round2(Math.min(crumbleSingleMax * 0.80, Math.sqrt(5.68 * 5.68 - crumbleDy * crumbleDy)));
  const cx = round2(rampEnd[0] + cDirX * (cRad + boostJumpGap));
  const cy = round2(rampEnd[1] + crumbleDy);
  const cz = round2(rampEnd[2] + cDirZ * (cRad + boostJumpGap));

  const crumbleStage: LevelStage = {
    id: `${shortcutId}_2`,
    index: baseIndex + 2,
    name: `${label} · 凌空脆石`,
    zone: forkStage.zone,
    type: 'crumble',
    propTag: 'crumble_stone',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [cx, cy, cz],
    size: [cDiam, 1.12, cDiam],
  };
  alignStageToExactTrueGap(rampStage, crumbleStage, cDirX, cDirZ, boostJumpGap);
  outStages.push(crumbleStage);

  // 3..N. Compact Lotus Bounce Chain zig-zagging cleanly onto `rejoinStage`!
  // Every hop satisfies true 3D single-jump / bounce reach AND 3D chain safety <= 5.82m!
  const cPos = crumbleStage.position;
  const toRejoinX = rEntry[0] - cPos[0];
  const toRejoinZ = rEntry[2] - cPos[2];
  const toRejoinH = Math.hypot(toRejoinX, toRejoinZ) || 1;
  const tx = toRejoinX / toRejoinH;
  const tz = toRejoinZ / toRejoinH;
  const bDiam = 3.16;
  const bRad = bDiam * 0.5;
  const bBounceRadius = round2(1.9 * (bDiam / 4.5));

  // First hop from crumble -> bounce_1 (high-skill ~80% single jump with bold angular cut!)
  const b1Dy = 1.95;
  const b1SingleMax = computeBallisticReachAtDy(b1Dy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false).maxHorizDist;
  const b1Gap = round2(Math.min(b1SingleMax * 0.80, Math.sqrt(5.68 * 5.68 - b1Dy * b1Dy)));
  const b1Ang = sideSign * 0.42;
  const b1Dx = tx * Math.cos(b1Ang) - tz * Math.sin(b1Ang);
  const b1Dz = tx * Math.sin(b1Ang) + tz * Math.cos(b1Ang);
  const bx0 = round2(cPos[0] + b1Dx * (cRad + bRad + b1Gap));
  const by0 = round2(cPos[1] + b1Dy);
  const bz0 = round2(cPos[2] + b1Dz * (cRad + bRad + b1Gap));

  const firstBounce: LevelStage = {
    id: `${shortcutId}_3`,
    index: baseIndex + 3,
    name: `${label} · 捷径莲台 I`,
    zone: rejoinStage.zone,
    type: 'bounce',
    propTag: 'mushroom_isle',
    branch: 'shortcut',
    shortcutGroupId: shortcutId,
    position: [bx0, by0, bz0],
    size: [bDiam, 1.85, bDiam],
    bounce: { power: 19.8, radius: bBounceRadius },
  };
  alignStageToExactTrueGap(crumbleStage, firstBounce, b1Dx, b1Dz, b1Gap);
  outStages.push(firstBounce);

  // Remaining bounce hops from firstBounce -> rejoinStage:
  // Dynamically choose count so EVERY bounce hop keeps dy <= 4.70m and 3D edge-to-edge <= 5.80m!
  const fbPos = firstBounce.position;
  const remDx = rEntry[0] - fbPos[0];
  const remDz = rEntry[2] - fbPos[2];
  const remH = Math.hypot(remDx, remDz) || 1;
  const remDy = rEntry[1] - fbPos[1];
  const perpX = (-remDz / remH) * sideSign;
  const perpZ = (remDx / remH) * sideSign;

  // Each bounce safely covers up to ~4.65m vertical and ~6.2m center-to-center (3.0m+ edge gap)
  const hopsForDy = Math.max(1, Math.ceil(Math.max(0.1, remDy) / 4.65));
  const hopsForH = Math.max(1, Math.ceil(Math.max(0.1, remH - (bRad + rRad + 3.1)) / 6.1) + 1);
  // Also enforce combined 3D edge-to-edge per hop <= 5.65m
  let hopsNeeded = Math.max(hopsForDy, hopsForH);
  while (hopsNeeded < 8) {
    const stepDy = remDy / hopsNeeded;
    const stepCenterH = remH / hopsNeeded;
    const estEdge = Math.max(0, stepCenterH - bRad * 2);
    if (stepDy <= 4.70 && Math.hypot(estEdge, stepDy) <= 5.55) break;
    hopsNeeded++;
  }

  const extraBounces = Math.max(0, hopsNeeded - 1);
  for (let k = 1; k <= extraBounces; k++) {
    const frac = k / (extraBounces + 1);
    // Outward arc + alternating zig-zag keeps shortcuts cleanly separated from main spine!
    const zigSign = k % 2 === 1 ? 1 : -1;
    const outwardBow = Math.sin(frac * Math.PI) * 1.45;
    const lateral = outwardBow + Math.min(1.15, remH * 0.06) * zigSign;
    const px = round2(fbPos[0] + remDx * frac + perpX * lateral);
    const py = round2(fbPos[1] + remDy * frac);
    const pz = round2(fbPos[2] + remDz * frac + perpZ * lateral);
    outStages.push({
      id: `${shortcutId}_${3 + k}`,
      index: baseIndex + 3 + k,
      name: `${label} · 捷径莲台 ${k + 1}`,
      zone: rejoinStage.zone,
      type: 'bounce',
      propTag: 'mushroom_isle',
      branch: 'shortcut',
      shortcutGroupId: shortcutId,
      position: [px, py, pz],
      size: [bDiam, 1.85, bDiam],
      bounce: { power: 19.8, radius: bBounceRadius },
    });
  }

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
  wingBranches: WingBranchDef[];
  crossLinks: CrossWeaveDef[];
  finalCursor: CursorState;
} {
  const mainStages: LevelStage[] = [];

  // S01: Starting Sky-Island Meadow Terrace (safe multiplayer exception: -12.5% from 8.8m -> 7.7m)
  const startStage: LevelStage = {
    id: 'S01',
    index: 1,
    name: '云海苔原起点',
    zone: 'tundra',
    type: 'static',
    propTag: 'start_meadow',
    branch: 'main',
    position: [0, 0, 0],
    size: [7.7, 2.6, 7.7],
    checkpoint: { id: 'start', label: '云海苔原起点 (0m)', spawnOffset: [0, 1.85, 0.55] },
  };
  mainStages.push(startStage);

  // S02: Compact opening carved pillar straight ahead (-Z) -> crisp 60% single-jump opener!
  // S01 radius = 3.85m, S02 radius = 1.12m, dy = 1.65m (maxH = 6.90m), edgeGap = 4.15m (60.1%) -> centerZ = -9.12m
  const s02: LevelStage = {
    id: 'S02',
    index: 2,
    name: '苔原起跳玉柱',
    zone: 'tundra',
    type: 'pillar',
    propTag: 'stone_pillar',
    branch: 'main',
    position: [0, 1.65, -9.12],
    size: [2.24, 4.2, 2.24],
  };
  mainStages.push(s02);

  const cursor: CursorState = {
    x: 0,
    y: 1.65,
    z: -9.12,
    heading: 0,
    exitRadius: 1.12,
    index: 2,
    prevKind: 'pillar',
    prevStage: s02,
    prevBouncePower: 19.8,
    prevBoostSpeedMult: 1.0,
    prevBoostLaunchVy: 0,
    prevJumpHeading: 0,
    lastTurnSign: -1,
  };

  // Plan starts at S03! IMPORTANT: S10 (plan index 7) MUST be kind: 'crumble' for room-hub/sessions.test.mjs!
  // v12 High-Amplitude Dragon-Path Plan:
  // - Almost every single jump alternates bold 48°-122° left/right S-curves, hairpin whips, & Z-cuts!
  // - 100% STATIC solid parkour course: ZERO moving/swinging/flipping platforms, ZERO launch_pad, ZERO wind rings!
  const plan: StepSpec[] = [
    // ================= BIOME 1: 云海苔原 (0m – 115m) =================
    // S03: Bold +66° right entry into sweeping Banked Sky-Slide (curves -74° back left!)
    { kind: 'sky_slide', name: '云海首座弧形云道', zone: 'tundra', turnDeg: 66, slideCurveDeg: -74, slideRise: 4.1 },
    // S04: Crisp -58° counter-whip off the slide onto compact landing terrace!
    { kind: 'pad', name: '游龙飞跃观云坪', zone: 'tundra', turnDeg: -58 },
    // S05: Sharp +94° right dragon-turn onto compact Lotus Bounce Dais!
    { kind: 'bounce', name: '林间弹跃灵菇 I', zone: 'tundra', turnDeg: 94 },
    // S06: Sharp -88° left aerial carve onto compact moss terrace!
    { kind: 'pad', name: '林雾高台', zone: 'tundra', turnDeg: -88 },
    // S07: Bold +74° right onto compact Ancient Stone Viaduct!
    { kind: 'broken_bridge', name: '苔原古石残桥 I', zone: 'tundra', turnDeg: 74 },
    // S08: Crisp -64° left off bridge into Static L-Shaped Cantilever (turns +90° right!)
    { kind: 'cantilever_ledge', name: '林海 L 型石阶转角', zone: 'tundra', turnDeg: -64, cantileverTurn: 1 },
    // S09: -48° counter-cut off L-corner into Compact Multi-Route Celestial Ruin Gauntlet #1
    { kind: 'ruin_gauntlet', name: '苔原古殿立体穿行台', zone: 'tundra', turnDeg: -48 },
    // S10: MANDATORY 'crumble' stage (verified by room-hub/sessions.test.mjs) — bold +92° right snap!
    { kind: 'crumble', name: '裂苔符文脆石 I', zone: 'tundra', turnDeg: 92 },
    // S11: Sharp -84° left onto compact wooden sky-bridge up to Mid-Tundra Checkpoint!
    { kind: 'bridge', name: '林海长悬云木栈桥', zone: 'tundra', turnDeg: -84, bridgeLen: 13.8, bridgeRise: 6.8 },
    // S12: Checkpoint 2 (~31m) — crisp +62° right cut off bridge!
    { kind: 'checkpoint', name: '苔原林冠观景台', zone: 'tundra', cpId: 'cp_tundra_mid', turnDeg: 62 },
    // S13: White Carved Stone Arch Bridge (~33m) — bold -86° left snap, 100% flush edge-anchored!
    { kind: 'broken_bridge', name: '云海古石拱廊 I', zone: 'tundra', turnDeg: -86 },
    // S14 -> S15: +66° right cut off arch bridge onto Lotus Bounce -> -76° left onto Sky Bridge!
    { kind: 'bounce', name: '苔原林间弹跃灵菇 II', zone: 'tundra', turnDeg: 66 },
    { kind: 'bridge', name: '苔原凌云木栈桥', zone: 'tundra', turnDeg: -76, bridgeLen: 13.8, bridgeRise: 6.8 },
    // S16: +64° right cut off bridge onto compact terrace
    { kind: 'pad', name: '云雾观景石坪', zone: 'tundra', turnDeg: 64 },
    // S17: Sharp -98° left hairpin into L-Shaped Cliff Terrace (turns -90° left -> double whip!)
    { kind: 'cantilever_ledge', name: '天工悬崖 L 型石台', zone: 'tundra', turnDeg: -98, cantileverTurn: -1 },
    // S18: Dive-and-Launch #1 (-1.85m snappy plunge +52° right onto Lotus Bounce!)
    { kind: 'bounce', name: '苔原俯冲弹跃菇 III', zone: 'tundra', turnDeg: 52, dy: -1.85 },
    // S19–S27: High-tempo alternating S-turn climb to Aqueduct (~110m)!
    { kind: 'bridge', name: '苔崖升云木栈桥', zone: 'tundra', turnDeg: -82, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'boost_ramp', name: '苔崖符文冲刺坡', zone: 'tundra', turnDeg: 68 },
    { kind: 'bounce', name: '苔原接云弹菇 IV', zone: 'tundra', turnDeg: -66 },
    { kind: 'bridge', name: '古水道引桥栈道', zone: 'tundra', turnDeg: 92, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '古渠跃升灵菇', zone: 'tundra', turnDeg: -68 },
    { kind: 'bridge', name: '古水道入口天梯', zone: 'tundra', turnDeg: 86, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '古渠门前弹跃菇', zone: 'tundra', turnDeg: -66 },
    { kind: 'bridge', name: '古水道引桥终段', zone: 'tundra', turnDeg: 84, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '古水道入口露台', zone: 'aqueduct', cpId: 'cp_aqueduct_start', turnDeg: -62, forkId: 'SC1' },

    // ================= BIOME 2: 断桥古水道 (110m – 225m) =================
    // Chapter 3: Aqueduct Dragon-Sweep (Parallel Shortcut SC1!)
    { kind: 'broken_bridge', name: '古水道残拱桥 I', zone: 'aqueduct', turnDeg: 94 },
    { kind: 'sky_slide', name: '古渠弧形倾云滑道', zone: 'aqueduct', turnDeg: -66, slideCurveDeg: 76, slideRise: 4.1 },
    { kind: 'pad', name: '古拱接云台', zone: 'aqueduct', propTag: 'aqueduct_arch', turnDeg: 56 },
    { kind: 'narrow_beam', name: '水道悬空古石梁', zone: 'aqueduct', turnDeg: -102 },
    { kind: 'bridge', name: '古渠叠水吊桥', zone: 'aqueduct', turnDeg: 72, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'pad', name: '水道合流观景台', zone: 'aqueduct', turnDeg: -64, rejoinId: 'SC1' },
    // Chapter 4: Cantilever + Boost Ramp + Ruin Gauntlet + Alternating Z-Pillar Climb
    { kind: 'cantilever_ledge', name: '水道 L 型悬挑转角', zone: 'aqueduct', turnDeg: 96, cantileverTurn: -1 },
    { kind: 'boost_ramp', name: '古渠飞跃符文坡', zone: 'aqueduct', turnDeg: 48 },
    { kind: 'ruin_gauntlet', name: '水门多路径立体古殿', zone: 'aqueduct', turnDeg: -66 },
    { kind: 'bounce', name: '水门弹跃孢子菇', zone: 'aqueduct', turnDeg: 104 },
    { kind: 'bridge', name: '古渠上层栈桥', zone: 'aqueduct', turnDeg: -92, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '断桥古水门', zone: 'aqueduct', cpId: 'cp_aqueduct_mid', turnDeg: 66 },
    { kind: 'pillar', name: '孤立玉石水柱 I', zone: 'aqueduct', turnDeg: -106 },
    { kind: 'pillar', name: '孤立玉石水柱 II', zone: 'aqueduct', turnDeg: 112 },
    { kind: 'crumble', name: '崩落闸砖脆石', zone: 'aqueduct', turnDeg: -104 },
    // Dive-and-Launch #2: Plunge onto Bounce + Bridge!
    { kind: 'bounce', name: '俯冲弹跃青菇', zone: 'aqueduct', turnDeg: 92, dy: -1.9 },
    { kind: 'bridge', name: '古渠凌空木桥', zone: 'aqueduct', turnDeg: -86, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'broken_bridge', name: '高架水道残拱桥', zone: 'aqueduct', turnDeg: 68 },
    { kind: 'cantilever_ledge', name: '水闸悬挑古石台', zone: 'aqueduct', turnDeg: -72, cantileverTurn: 1 },
    { kind: 'bounce', name: '渠崖跃升灵菇', zone: 'aqueduct', turnDeg: -50 },
    { kind: 'bridge', name: '崖畔高悬木栈桥 I', zone: 'aqueduct', turnDeg: 96, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'sky_slide', name: '水道飞崖弧形滑道', zone: 'aqueduct', turnDeg: -64, slideCurveDeg: -74, slideRise: 4.1 },
    { kind: 'bounce', name: '风崖衔接弹菇', zone: 'aqueduct', turnDeg: -56 },
    { kind: 'bridge', name: '风车悬崖引桥 I', zone: 'aqueduct', turnDeg: 94, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '风崖顶跃升菇', zone: 'aqueduct', turnDeg: -68 },
    { kind: 'bridge', name: '风车悬崖引桥 II', zone: 'aqueduct', turnDeg: 88, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '风崖古哨灵菇', zone: 'aqueduct', turnDeg: -66 },
    { kind: 'bridge', name: '风车悬崖引桥 III', zone: 'aqueduct', turnDeg: 86, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '风车悬崖前哨', zone: 'windmill', cpId: 'cp_windmill_start', turnDeg: -64 },

    // ================= BIOME 3: 巨型风车崖 (225m – 335m) =================
    // Chapter 5: Autumn Sky-Ridge — Sharp S-Turn Technical Flow!
    { kind: 'cantilever_ledge', name: '风崖青石转角台 I', zone: 'windmill', turnDeg: 98, cantileverTurn: 1 },
    { kind: 'narrow_beam', name: '风崖悬吊窄梁 I', zone: 'windmill', turnDeg: -48 },
    { kind: 'sky_slide', name: '风崖俯冲大弯云道', zone: 'windmill', turnDeg: 68, slideCurveDeg: -78, slideRise: 4.1 },
    { kind: 'broken_bridge', name: '风崖高空古石桥', zone: 'windmill', turnDeg: -54 },
    { kind: 'pillar', name: '秋风踏云玉柱 I', zone: 'windmill', turnDeg: 74 },
    { kind: 'ruin_gauntlet', name: '风崖双层古殿复合台', zone: 'windmill', turnDeg: -108 },
    { kind: 'narrow_beam', name: '风崖高空石木梁', zone: 'windmill', turnDeg: 96 },
    { kind: 'bounce', name: '金秋弹跃灵菇', zone: 'windmill', turnDeg: -74 },
    { kind: 'bridge', name: '风崖索道木桥', zone: 'windmill', turnDeg: 94, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '巨型风车观景台', zone: 'windmill', cpId: 'cp_windmill_mid', turnDeg: -64, forkId: 'SC2' },
    // Chapter 6: Windmill Outer Arc (Parallel Shortcut SC2!)
    { kind: 'boost_ramp', name: '风崖疾风冲刺跳台', zone: 'windmill', turnDeg: 102 },
    { kind: 'broken_bridge', name: '风塔高架古石桥', zone: 'windmill', turnDeg: -70 },
    { kind: 'bounce', name: '风塔顶跃升灵菇', zone: 'windmill', turnDeg: 74 },
    { kind: 'bridge', name: '风塔长空天梯', zone: 'windmill', turnDeg: -96, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'pad', name: '风车塔顶合流台', zone: 'windmill', propTag: 'ruin_arch', turnDeg: 66, rejoinId: 'SC2' },
    // Dive-and-Launch #3: Plunge onto Bounce + Bridge!
    { kind: 'bounce', name: '风崖俯冲弹跃菇', zone: 'windmill', turnDeg: -104, dy: -1.95 },
    { kind: 'bridge', name: '风崖飞渡栈桥', zone: 'windmill', turnDeg: 92, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'narrow_beam', name: '悬风古石平衡梁', zone: 'windmill', turnDeg: -68 },
    { kind: 'bounce', name: '石林跃崖灵菇', zone: 'windmill', turnDeg: 74 },
    { kind: 'bridge', name: '石林衔接吊桥 I', zone: 'windmill', turnDeg: -92, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'sky_slide', name: '石林入口回环云道', zone: 'windmill', turnDeg: 66, slideCurveDeg: 76, slideRise: 4.1 },
    { kind: 'bounce', name: '石林接云灵菇', zone: 'windmill', turnDeg: 54 },
    { kind: 'bridge', name: '石林前门天梯', zone: 'windmill', turnDeg: -94, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '石林跃门灵菇', zone: 'windmill', turnDeg: 68 },
    { kind: 'bridge', name: '石林正门引桥', zone: 'windmill', turnDeg: -88, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '浮空石林前门', zone: 'pillars', cpId: 'cp_pillars_start', turnDeg: 66 },

    // ================= BIOME 4: 浮空石林遗迹 (335m – 445m) =================
    // Chapter 7: Extreme Serpentine Pillar Slalom + Sky-Slide + Ruin Gauntlet
    { kind: 'ruin_gauntlet', name: '石林天门多路径古殿', zone: 'pillars', turnDeg: -96 },
    { kind: 'boost_ramp', name: '穿门符文冲刺坡', zone: 'pillars', turnDeg: 88 },
    { kind: 'pillar', name: '游龙蛇形玉柱 I', zone: 'pillars', turnDeg: -72 },
    { kind: 'pillar', name: '游龙蛇形玉柱 II', zone: 'pillars', turnDeg: 118 },
    { kind: 'pillar', name: '游龙蛇形玉柱 III', zone: 'pillars', turnDeg: -120 },
    { kind: 'sky_slide', name: '石林回环弧形滑道', zone: 'pillars', turnDeg: 102, slideCurveDeg: 78, slideRise: 4.1 },
    { kind: 'crumble', name: '断柱危石 I', zone: 'pillars', turnDeg: 54 },
    { kind: 'broken_bridge', name: '石林古石连拱桥', zone: 'pillars', turnDeg: -108 },
    { kind: 'cantilever_ledge', name: '石林悬挑古石角', zone: 'pillars', turnDeg: 72, cantileverTurn: -1 },
    { kind: 'bridge', name: '石林中心引桥', zone: 'pillars', turnDeg: 48, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '浮空石林中心碑台', zone: 'pillars', cpId: 'cp_pillars_mid', turnDeg: -66, forkId: 'SC3' },
    // Chapter 8: Pillar Valley Gauntlet (Parallel Shortcut SC3!)
    { kind: 'ruin_gauntlet', name: '石林古碑穿行殿', zone: 'pillars', turnDeg: 104 },
    { kind: 'broken_bridge', name: '石林古拱残道', zone: 'pillars', turnDeg: -98 },
    { kind: 'bounce', name: '石林跨谷弹跃菇', zone: 'pillars', turnDeg: 72 },
    { kind: 'bridge', name: '石林凌空栈桥', zone: 'pillars', turnDeg: -96, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'pad', name: '断林合流石拱台', zone: 'pillars', propTag: 'ruin_arch', turnDeg: 66, rejoinId: 'SC3' },
    { kind: 'boost_ramp', name: '石林深渊冲刺坡', zone: 'pillars', turnDeg: -110 },
    { kind: 'bounce', name: '石林飞云弹跃菇', zone: 'pillars', turnDeg: 74 },
    { kind: 'sky_slide', name: '石林断崖倾云滑道', zone: 'pillars', turnDeg: -102, slideCurveDeg: -76, slideRise: 4.1 },
    { kind: 'bounce', name: '雪线拔高灵菇', zone: 'pillars', turnDeg: -54 },
    { kind: 'cantilever_ledge', name: '雪线 L 型悬挑台', zone: 'pillars', turnDeg: 108, cantileverTurn: 1 },
    { kind: 'bridge', name: '雪线悬索栈桥 I', zone: 'pillars', turnDeg: -50, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '雪线云顶跃菇', zone: 'pillars', turnDeg: 70 },
    { kind: 'bridge', name: '雪线悬索栈桥 II', zone: 'pillars', turnDeg: -94, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '雪峰前哨灵菇', zone: 'pillars', turnDeg: 68 },
    { kind: 'bridge', name: '雪峰入口天梯', zone: 'pillars', turnDeg: -92, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '雪峰登门灵菇', zone: 'pillars', turnDeg: 68 },
    { kind: 'bridge', name: '雪峰前门长阶', zone: 'pillars', turnDeg: -88, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '雪峰残垣入口台', zone: 'snowpeak', cpId: 'cp_snowpeak_start', turnDeg: 66 },

    // ================= BIOME 5: 高空雪峰残垣 (445m – 560m) =================
    // Chapter 9: Alpine Razor-Sharp Zig-Zag Gauntlet!
    { kind: 'broken_bridge', name: '雪峰白石残拱桥', zone: 'snowpeak', turnDeg: -104 },
    { kind: 'cantilever_ledge', name: '霜峰 L 型白石转角', zone: 'snowpeak', turnDeg: 72, cantileverTurn: 1 },
    { kind: 'ruin_gauntlet', name: '雪峰双檐古殿复合台', zone: 'snowpeak', turnDeg: -48 },
    { kind: 'sky_slide', name: '冰崖大回环倾云滑道', zone: 'snowpeak', turnDeg: 102, slideCurveDeg: -78, slideRise: 4.1 },
    { kind: 'pad', name: '雪峰残庙接云台', zone: 'snowpeak', propTag: 'snow_shrine', turnDeg: -56 },
    { kind: 'pillar', name: '雪峰连跃玉柱 I', zone: 'snowpeak', turnDeg: 114 },
    { kind: 'pillar', name: '雪峰连跃玉柱 II', zone: 'snowpeak', turnDeg: -120 },
    { kind: 'narrow_beam', name: '霜崖悬空古木梁', zone: 'snowpeak', turnDeg: 112 },
    { kind: 'crumble', name: '冰晶符文脆石', zone: 'snowpeak', turnDeg: -76 },
    { kind: 'bridge', name: '雪岭悬索栈桥', zone: 'snowpeak', turnDeg: 104, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '高空雪峰残垣哨台', zone: 'snowpeak', cpId: 'cp_snowpeak_mid', turnDeg: -66 },
    // Chapter 10: Dive-Launch + Alpine Precision Ascent into Celestial Temple!
    { kind: 'bounce', name: '冰崖失重弹跃冰菇', zone: 'snowpeak', turnDeg: 108, dy: -1.95 },
    { kind: 'bridge', name: '冰崖飞渡栈桥', zone: 'snowpeak', turnDeg: -96, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'broken_bridge', name: '冰封天工石拱桥', zone: 'snowpeak', turnDeg: 70 },
    { kind: 'boost_ramp', name: '雪巅冰晶冲刺坡', zone: 'snowpeak', turnDeg: -74 },
    { kind: 'narrow_beam', name: '霜峰悬吊木梁', zone: 'snowpeak', turnDeg: 74 },
    { kind: 'bounce', name: '雪巅腾跃冰菇 I', zone: 'snowpeak', turnDeg: -72 },
    { kind: 'sky_slide', name: '雪巅穿云大弯滑道', zone: 'snowpeak', turnDeg: 104, slideCurveDeg: 78, slideRise: 4.1 },
    { kind: 'bounce', name: '雪巅腾跃冰菇 II', zone: 'snowpeak', turnDeg: 54 },
    { kind: 'bridge', name: '苍穹圣阶引桥 I', zone: 'snowpeak', turnDeg: -96, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '圣门接云灵菇', zone: 'snowpeak', turnDeg: 70 },
    { kind: 'bridge', name: '苍穹圣阶引桥 II', zone: 'snowpeak', turnDeg: -94, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '圣殿前门跃菇', zone: 'snowpeak', turnDeg: 70 },
    { kind: 'bridge', name: '苍穹圣阶引桥 III', zone: 'snowpeak', turnDeg: -92, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '苍穹登门灵菇', zone: 'snowpeak', turnDeg: 68 },
    { kind: 'bridge', name: '苍穹圣阶引桥 IV', zone: 'snowpeak', turnDeg: -90, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '苍穹金色神殿前门', zone: 'celestial', cpId: 'cp_celestial_start', turnDeg: 66 },

    // ================= BIOME 6: 苍穹金色神殿 (560m – 695m+) =================
    // Chapter 11: Grand Celestial High-Skill Dragon-Path Climax!
    { kind: 'sky_slide', name: '圣殿黄金弧形云道', zone: 'celestial', turnDeg: -102, slideCurveDeg: 78, slideRise: 4.1 },
    { kind: 'pad', name: '苍穹黄金观云台', zone: 'celestial', turnDeg: 54 },
    { kind: 'ruin_gauntlet', name: '苍穹立体神殿长廊', zone: 'celestial', turnDeg: -112 },
    { kind: 'cantilever_ledge', name: '圣庭黄金 L 型转角', zone: 'celestial', turnDeg: 104, cantileverTurn: 1 },
    { kind: 'broken_bridge', name: '苍穹金石古拱桥', zone: 'celestial', turnDeg: -50 },
    { kind: 'boost_ramp', name: '圣庭黄金冲刺跳台', zone: 'celestial', turnDeg: 74 },
    { kind: 'crumble', name: '碎金试炼脆石 I', zone: 'celestial', turnDeg: -76 },
    { kind: 'pillar', name: '苍穹玉石华柱 I', zone: 'celestial', turnDeg: 118 },
    { kind: 'bridge', name: '苍穹玉石天阶 I', zone: 'celestial', turnDeg: -106, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'checkpoint', name: '黄金星盘圣庭', zone: 'celestial', cpId: 'cp_celestial_mid', turnDeg: 66, forkId: 'SC4' },
    // Chapter 12: Final Ascent Climax (Parallel Shortcut SC4!)
    { kind: 'broken_bridge', name: '苍穹黄金古拱廊', zone: 'celestial', turnDeg: -108 },
    { kind: 'bounce', name: '圣庭飞天弹跃圣菇', zone: 'celestial', turnDeg: 76 },
    { kind: 'bridge', name: '圣庭黄金栈桥', zone: 'celestial', turnDeg: -98, bridgeLen: 13.8, bridgeRise: 6.8 },
    { kind: 'pad', name: '神殿朝圣合流坪', zone: 'celestial', turnDeg: 68, rejoinId: 'SC4' },
    { kind: 'sky_slide', name: '登顶终章回环云道', zone: 'celestial', turnDeg: -106, slideCurveDeg: -78, slideRise: 4.1 },
    { kind: 'narrow_beam', name: '星穹黄金古石梁', zone: 'celestial', turnDeg: -56 },
    { kind: 'ruin_gauntlet', name: '神殿终极天门长廊', zone: 'celestial', turnDeg: 76 },
    { kind: 'bounce', name: '苍穹圣光跃菇 I', zone: 'celestial', turnDeg: -108 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 I', zone: 'celestial', turnDeg: 96, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '苍穹圣光跃菇 II', zone: 'celestial', turnDeg: -70 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 II', zone: 'celestial', turnDeg: 94, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '苍穹圣光跃菇 III', zone: 'celestial', turnDeg: -70 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 III', zone: 'celestial', turnDeg: 92, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'bounce', name: '苍穹圣光跃菇 IV', zone: 'celestial', turnDeg: -68 },
    { kind: 'bridge', name: '苍穹神殿朝圣天阶 IV', zone: 'celestial', turnDeg: 88, bridgeLen: 14.0, bridgeRise: 6.8 },
    { kind: 'pillar', name: '登顶礼仪玉柱', zone: 'celestial', turnDeg: -68 },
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

  // Final Grand Summit Sanctuary Stage (safe multiplayer hub: -11.9% from 11.8m -> 10.4m!)
  const summitSize: [number, number, number] = [10.4, 2.8, 10.4];
  const { heading: summitHeading, turnSign: summitTurnSign } = steerDragonHeading(cursor, 96, mainStages.length + 1);
  const [sdx, sdz] = headingToDir(summitHeading);
  const summitDy = 2.05;
  const summitSingleMax = computeBallisticReachAtDy(summitDy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false).maxHorizDist;
  const summitGap = round2(Math.min(summitSingleMax * 0.74, Math.sqrt(5.55 * 5.55 - summitDy * summitDy)));
  const summitDist = cursor.exitRadius + summitSize[0] * 0.5 + summitGap;
  const summitY = round2(cursor.y + summitDy);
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
      spawnOffset: [0, 1.85, 2.15],
    },
    isSummit: true,
  };
  alignStageToExactTrueGap(cursor.prevStage, summitStage, sdx, sdz, summitGap);
  mainStages.push(summitStage);

  const finalCursor: CursorState = {
    x: summitStage.position[0],
    y: summitStage.position[1],
    z: summitStage.position[2],
    heading: summitHeading,
    exitRadius: summitSize[0] * 0.5,
    index: summitStage.index,
    prevKind: 'pad',
    prevStage: summitStage,
    prevBouncePower: 19.8,
    prevBoostSpeedMult: 1.0,
    prevBoostLaunchVy: 0,
    prevJumpHeading: summitHeading,
    lastTurnSign: summitTurnSign,
  };

  const shortcutLabels: Record<string, string> = {
    SC1: '水道极速捷径',
    SC2: '风崖弹菇捷径',
    SC3: '石林脆石捷径',
    SC4: '神殿光速捷径',
  };
  const shortcutStages: LevelStage[] = [];
  const shortcuts: ShortcutBranchDef[] = [];
  let scSeqBase = 500;
  for (let i = 0; i < rejoinPairs.length; i++) {
    const pair = rejoinPairs[i];
    const scoreClearance = (stages: LevelStage[]) => {
      let minClear = Infinity;
      for (const scSt of stages) {
        const ra = Math.min(4.8, Math.max(scSt.size[0], scSt.size[2]) * 0.42);
        for (const mSt of mainStages) {
          if (mSt.id === pair.forkStage.id || mSt.id === pair.rejoinStage.id) continue;
          if (Math.abs(scSt.position[1] - mSt.position[1]) > 4.2) continue;
          const rb = Math.min(4.8, Math.max(mSt.size[0], mSt.size[2]) * 0.42);
          const d = Math.hypot(scSt.position[0] - mSt.position[0], scSt.position[2] - mSt.position[2]) - (ra + rb - 0.6);
          if (d < minClear) minClear = d;
        }
      }
      return minClear;
    };
    let built: ReturnType<typeof buildRiskRewardShortcut> | null = null;
    let bestScore = -Infinity;
    for (const sgn of [1, -1] as const) {
      for (const bow of [0.96, 1.18, 0.78]) {
        const cand = buildRiskRewardShortcut(
          pair.id,
          shortcutLabels[pair.id] ?? `速通捷径 ${i + 1}`,
          pair.forkStage,
          pair.rejoinStage,
          sgn,
          scSeqBase,
          pair.skippedCount,
          bow
        );
        const sc = scoreClearance(cand.stages);
        if (sc > bestScore) {
          bestScore = sc;
          built = cand;
        }
      }
    }
    scSeqBase += 10;
    shortcutStages.push(...built!.stages);
    shortcuts.push(built!.def);
  }

  // ============================================================================
  // v13 Equal-Difficulty Multi-Path Parallel Wings (Left + Right) & Dragon Cross-Weave Web
  // - Expands EVERY adjacent checkpoint interval (all 12 core intervals) into 3 parallel
  //   equal-difficulty spiraling paths: Left Wing (窄梁/脆石/玉柱/悬挑), Center Spine (主脊),
  //   and Right Wing (拱桥/莲台/冲刺坡/脆石), ALL strictly calibrated to 65%-78% single-jump!
  // - Weaves high-density bidirectional Dragon Cross-Weave stepping pads every 4-6 jumps!
  // ============================================================================
  const allOccupied: LevelStage[] = [...mainStages, ...shortcutStages];
  const wingStages: LevelStage[] = [];
  const wingBranches: WingBranchDef[] = [];
  const crossStages: LevelStage[] = [];
  const crossLinks: CrossWeaveDef[] = [];

  const cpIndices: number[] = [];
  for (let i = 0; i < mainStages.length; i++) {
    if (mainStages[i].checkpoint) cpIndices.push(i);
  }

  let nextWingIndexBase = 2000;
  let nextCrossIndexBase = 12000;

  for (let segIdx = 0; segIdx < cpIndices.length - 1; segIdx++) {
    const startIdx = cpIndices[segIdx];
    const endIdx = cpIndices[segIdx + 1];
    const cpA = mainStages[startIdx];
    const cpB = mainStages[endIdx];
    const mainSeg = mainStages.slice(startIdx + 1, endIdx);

    const segLeft = buildEqualDifficultyWing({
      wingId: `W${String(segIdx + 1).padStart(2, '0')}L`,
      label: `${cpA.name.slice(0, 4)}左翼游龙线`,
      side: 'left',
      segmentIndex: segIdx,
      forkStage: cpA,
      rejoinStage: cpB,
      mainSegment: mainSeg,
      occupied: allOccupied,
      indexBase: nextWingIndexBase,
      refSeqBase: startIdx + 2,
      isEndless: false,
    });
    nextWingIndexBase += 120;
    if (segLeft && segLeft.stages.length >= 2) {
      wingStages.push(...segLeft.stages);
      wingBranches.push(segLeft.def);
      allOccupied.push(...segLeft.stages);
    }

    const segRight = buildEqualDifficultyWing({
      wingId: `W${String(segIdx + 1).padStart(2, '0')}R`,
      label: `${cpA.name.slice(0, 4)}右翼凌云线`,
      side: 'right',
      segmentIndex: segIdx,
      forkStage: cpA,
      rejoinStage: cpB,
      mainSegment: mainSeg,
      occupied: allOccupied,
      indexBase: nextWingIndexBase,
      refSeqBase: startIdx + 2,
      isEndless: false,
    });
    nextWingIndexBase += 120;
    if (segRight && segRight.stages.length >= 2) {
      wingStages.push(...segRight.stages);
      wingBranches.push(segRight.def);
      allOccupied.push(...segRight.stages);
    }

    // Weave high-density bidirectional Dragon Cross-Weave stepping pads every 4-5 jumps!
    const woven = buildCrossWeaveForSegment({
      segIdx,
      mainSeg,
      leftStages: segLeft?.stages ?? [],
      rightStages: segRight?.stages ?? [],
      occupied: allOccupied,
      indexBase: nextCrossIndexBase,
      isEndless: false,
    });
    nextCrossIndexBase += 200;
    for (const item of woven) {
      crossStages.push(...item.stages);
      crossLinks.push(item.def);
      allOccupied.push(...item.stages);
    }
  }

  return {
    stages: [...mainStages, ...shortcutStages, ...wingStages, ...crossStages],
    mainStages,
    shortcuts,
    wingBranches,
    crossLinks,
    finalCursor,
  };
}

// ============================================================================
// v13 Equal-Difficulty Wing & Dragon Cross-Weave Constructive Geometry Solvers
// ============================================================================

function checkTransitionValid(
  fromStage: LevelStage,
  toStage: LevelStage,
  maxRatio = 0.785,
  minRatio = 0.0,
  max3D = 5.84
): { ok: boolean; ratio: number; edgeGap: number; dy: number; dist3D: number } {
  const { trueEdgeGap: edgeGap, trueDy: dy } = measureTrueColliderTransition(fromStage, toStage);
  const dist3D = Math.hypot(edgeGap, dy);
  if (dist3D > max3D) return { ok: false, ratio: 9, edgeGap, dy, dist3D };
  if (dy < -3.6) return { ok: false, ratio: 9, edgeGap, dy, dist3D };

  let launchVy: number = PHYSICS.JUMP_VELOCITY;
  let runSpeed: number = PHYSICS.RUN_SPEED;
  if (fromStage.type === 'bounce' && fromStage.bounce) {
    launchVy = fromStage.bounce.power;
  } else if (fromStage.type === 'boost_ramp' && fromStage.boostRamp) {
    launchVy = PHYSICS.JUMP_VELOCITY + fromStage.boostRamp.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * fromStage.boostRamp.speedMult;
  } else if (fromStage.type === 'sky_slide' && fromStage.skySlide) {
    launchVy = PHYSICS.JUMP_VELOCITY + fromStage.skySlide.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * fromStage.skySlide.speedMult;
  }

  const reach = computeBallisticReachAtDy(dy, launchVy, runSpeed, false);
  if (!reach.reachable || reach.maxHorizDist <= 0.2) {
    return { ok: false, ratio: 9, edgeGap, dy, dist3D };
  }
  const ratio = edgeGap / reach.maxHorizDist;
  const isRegularSingle =
    fromStage.type !== 'bounce' && fromStage.type !== 'boost_ramp' && fromStage.type !== 'sky_slide' && dy >= 0;
  if (ratio > maxRatio || (isRegularSingle && ratio < minRatio)) {
    return { ok: false, ratio, edgeGap, dy, dist3D };
  }
  // Ramps/slides must also remain strictly single-jumpable WITHOUT boost speed (<= 82% unboosted)!
  if (fromStage.type === 'boost_ramp' || fromStage.type === 'sky_slide') {
    const unboosted = computeBallisticReachAtDy(dy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false);
    if (!unboosted.reachable || edgeGap > unboosted.maxHorizDist * maxRatio) {
      return { ok: false, ratio: 9, edgeGap, dy, dist3D };
    }
    const uRatio = edgeGap / unboosted.maxHorizDist;
    if (dy >= 0 && uRatio < minRatio) {
      return { ok: false, ratio: uRatio, edgeGap, dy, dist3D };
    }
    return { ok: true, ratio: uRatio, edgeGap, dy, dist3D };
  }
  return { ok: true, ratio, edgeGap, dy, dist3D };
}

function getStageFootprintRadius(s: LevelStage): number {
  return Math.min(4.8, Math.max(s.size[0], s.size[2]) * 0.42);
}

function getStageClearance(
  cand: LevelStage,
  occupied: readonly LevelStage[],
  ignoreIds: ReadonlySet<string>
): number {
  const ra = getStageFootprintRadius(cand);
  const cx = cand.position[0];
  const cy = cand.position[1];
  const cz = cand.position[2];
  let minClear = Infinity;
  for (let i = 0; i < occupied.length; i++) {
    const other = occupied[i];
    if (ignoreIds.has(other.id)) continue;
    if (Math.abs(cy - other.position[1]) > 3.85) continue;
    const rb = getStageFootprintRadius(other);
    const d = Math.hypot(cx - other.position[0], cz - other.position[2]) - (ra + rb - 0.6);
    if (d < minClear) minClear = d;
    if (minClear < 0.25) return minClear;
  }
  return minClear;
}

function makeWingStageAt(
  kind: StepKind,
  id: string,
  index: number,
  name: string,
  zone: AltitudeZone,
  branch: BranchKind,
  groupMeta: { wingGroupId?: string; crossLinkId?: string },
  prevStage: LevelStage,
  dirX: number,
  dirZ: number,
  dy: number,
  targetGap: number,
  refSeqNum: number,
  isEndless: boolean,
  turnSign: 1 | -1
): LevelStage {
  const propTag = defaultPropTag(zone, kind);
  const spec: StepSpec = { kind, name, zone, propTag, cantileverTurn: turnSign };
  const size = computeV12StageSize(spec, refSeqNum, isEndless, propTag);
  const { tier } = getDifficultyTier(refSeqNum, isEndless);
  const prevExit = getStageExitPoint(prevStage);
  const prevExitR = getStageExitRadius(prevStage);
  const travelYaw = Math.atan2(dirX, dirZ);

  let stage: LevelStage;

  if (kind === 'broken_bridge' || kind === 'narrow_beam') {
    const spanLen = size[2];
    const startDist = prevExitR + targetGap;
    const sx0 = round2(prevExit[0] + dirX * startDist);
    const sy0 = round2(prevExit[1] + dy);
    const sz0 = round2(prevExit[2] + dirZ * startDist);
    const sx1 = round2(sx0 + dirX * spanLen);
    const sz1 = round2(sz0 + dirZ * spanLen);
    stage = {
      id,
      index,
      name,
      zone,
      type: kind,
      propTag,
      branch,
      ...groupMeta,
      position: [round2((sx0 + sx1) * 0.5), sy0, round2((sz0 + sz1) * 0.5)],
      size,
      rotationY: round2(travelYaw),
      spanStart: [sx0, sy0, sz0],
      spanEnd: [sx1, sy0, sz1],
      isEndless,
    };
  } else if (kind === 'boost_ramp') {
    const startDist = prevExitR + targetGap;
    const rx0 = round2(prevExit[0] + dirX * startDist);
    const ry0 = round2(prevExit[1] + dy);
    const rz0 = round2(prevExit[2] + dirZ * startDist);
    const rLen = size[2];
    const pitchDeg = 19.5;
    const pitchRad = (pitchDeg * Math.PI) / 180;
    const horizLen = rLen * Math.cos(pitchRad);
    const rise = rLen * Math.sin(pitchRad);
    const rx1 = round2(rx0 + dirX * horizLen);
    const ry1 = round2(ry0 + rise);
    const rz1 = round2(rz0 + dirZ * horizLen);
    stage = {
      id,
      index,
      name,
      zone,
      type: 'boost_ramp',
      propTag,
      branch,
      ...groupMeta,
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
  } else if (kind === 'cantilever_ledge') {
    const wingLen = size[0];
    const wingWidth = tier === 'early' ? 2.12 : tier === 'mid' ? 1.94 : 1.78;
    const entryRadius = round2(wingLen * 0.03 + wingWidth * 0.225);
    const startDist = prevExitR + targetGap + entryRadius;
    const entX = round2(prevExit[0] + dirX * startDist);
    const entY = round2(prevExit[1] + dy);
    const entZ = round2(prevExit[2] + dirZ * startDist);
    const cornerDist = wingLen * 0.72;
    const cornerX = round2(entX + dirX * cornerDist);
    const cornerZ = round2(entZ + dirZ * cornerDist);
    const heading = Math.atan2(dirX, -dirZ);
    const outHeading = wrapAngle(heading + turnSign * (Math.PI * 0.5));
    const [outX, outZ] = headingToDir(outHeading);
    const exX = round2(cornerX + outX * cornerDist);
    const exZ = round2(cornerZ + outZ * cornerDist);
    stage = {
      id,
      index,
      name,
      zone,
      type: 'cantilever_ledge',
      propTag,
      branch,
      ...groupMeta,
      position: [cornerX, entY, cornerZ],
      size: [wingLen, size[1], wingLen],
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
    const entryR = Math.min(size[0], size[2]) * 0.5;
    const centerDist = Math.max(2.4, prevExitR + entryR + targetGap);
    const px = round2(prevExit[0] + dirX * centerDist);
    const py = round2(prevExit[1] + dy);
    const pz = round2(prevExit[2] + dirZ * centerDist);
    if (kind === 'pillar') {
      stage = {
        id,
        index,
        name,
        zone,
        type: 'pillar',
        propTag,
        branch,
        ...groupMeta,
        position: [px, py, pz],
        size,
        rotationY: round2((index * 0.73) % (Math.PI * 2)),
        isEndless,
      };
    } else if (kind === 'bounce') {
      const bounceRadius = round2(1.9 * (size[0] / 4.5));
      stage = {
        id,
        index,
        name,
        zone,
        type: 'bounce',
        propTag,
        branch,
        ...groupMeta,
        position: [px, py, pz],
        size,
        bounce: { power: 19.8, radius: bounceRadius },
        isEndless,
      };
    } else if (kind === 'crumble') {
      stage = {
        id,
        index,
        name,
        zone,
        type: 'crumble',
        propTag,
        branch,
        ...groupMeta,
        position: [px, py, pz],
        size,
        isEndless,
      };
    } else {
      stage = {
        id,
        index,
        name,
        zone,
        type: 'static',
        propTag,
        branch,
        ...groupMeta,
        position: [px, py, pz],
        size,
        isEndless,
      };
    }
  }

  alignStageToExactTrueGap(prevStage, stage, dirX, dirZ, targetGap);
  return stage;
}

function makeCircularStageAtPos(
  kind: 'pad' | 'pillar' | 'crumble' | 'bounce',
  id: string,
  index: number,
  name: string,
  zone: AltitudeZone,
  branch: BranchKind,
  groupMeta: { wingGroupId?: string; crossLinkId?: string },
  px: number,
  py: number,
  pz: number,
  refSeqNum: number,
  isEndless: boolean
): LevelStage {
  const propTag = defaultPropTag(zone, kind);
  const size = computeV12StageSize({ kind, name, zone, propTag }, refSeqNum, isEndless, propTag);
  if (kind === 'pillar') {
    return {
      id,
      index,
      name,
      zone,
      type: 'pillar',
      propTag,
      branch,
      ...groupMeta,
      position: [round2(px), round2(py), round2(pz)],
      size,
      rotationY: round2((index * 0.73) % (Math.PI * 2)),
      isEndless,
    };
  }
  if (kind === 'bounce') {
    return {
      id,
      index,
      name,
      zone,
      type: 'bounce',
      propTag,
      branch,
      ...groupMeta,
      position: [round2(px), round2(py), round2(pz)],
      size,
      bounce: { power: 19.8, radius: round2(1.9 * (size[0] / 4.5)) },
      isEndless,
    };
  }
  if (kind === 'crumble') {
    return {
      id,
      index,
      name,
      zone,
      type: 'crumble',
      propTag,
      branch,
      ...groupMeta,
      position: [round2(px), round2(py), round2(pz)],
      size,
      isEndless,
    };
  }
  return {
    id,
    index,
    name,
    zone,
    type: 'static',
    propTag,
    branch,
    ...groupMeta,
    position: [round2(px), round2(py), round2(pz)],
    size,
    isEndless,
  };
}

function solveCircleIntersectionXZ(
  ax: number,
  az: number,
  rA: number,
  bx: number,
  bz: number,
  rB: number
): [number, number][] {
  const dx = bx - ax;
  const dz = bz - az;
  const d = Math.hypot(dx, dz);
  if (d < 0.05 || d > rA + rB - 0.05 || d < Math.abs(rA - rB) + 0.05) return [];
  const a = (rA * rA - rB * rB + d * d) / (2 * d);
  const hSq = rA * rA - a * a;
  if (hSq < 0) return [];
  const h = Math.sqrt(hSq);
  const xm = ax + (a * dx) / d;
  const zm = az + (a * dz) / d;
  const rx = (-dz * h) / d;
  const rz = (dx * h) / d;
  return [
    [xm + rx, zm + rz],
    [xm - rx, zm - rz],
  ];
}

function buildEqualDifficultyWing(params: {
  wingId: string;
  label: string;
  side: 'left' | 'right';
  segmentIndex: number;
  forkStage: LevelStage;
  rejoinStage: LevelStage;
  mainSegment: LevelStage[];
  occupied: readonly LevelStage[];
  indexBase: number;
  refSeqBase: number;
  isEndless: boolean;
}): { stages: LevelStage[]; def: WingBranchDef } | null {
  const { wingId, label, side, segmentIndex, forkStage, rejoinStage, mainSegment, occupied, indexBase, refSeqBase, isEndless } =
    params;
  const sideSign: 1 | -1 = side === 'left' ? -1 : 1;
  const fExit = getStageExitPoint(forkStage);
  const rEntry = getStageEntryPoint(rejoinStage);
  const totalRise = Math.max(4.0, rEntry[1] - fExit[1]);

  // Distinct tactical terrain flavors with IDENTICAL compact sizing, bounce cadence & 65%-78% jump difficulty!
  const leftFlavor: StepKind[] = [
    'narrow_beam',
    'crumble',
    'bounce',
    'pillar',
    'cantilever_ledge',
    'pad',
    'crumble',
    'narrow_beam',
    'bounce',
    'pillar',
  ];
  const rightFlavor: StepKind[] = [
    'broken_bridge',
    'bounce',
    'boost_ramp',
    'pad',
    'crumble',
    'pillar',
    'broken_bridge',
    'narrow_beam',
    'bounce',
    'pad',
  ];
  const flavorCycle = side === 'left' ? leftFlavor : rightFlavor;

  // Build smooth altitude-indexed lateral ribbon alongside `mainSegment`
  const spinePts: [number, number, number][] = [
    fExit,
    ...mainSegment.map((s) => s.position),
    rEntry,
  ];
  const sampleGuideXZ = (y: number, lateralMag: number): [number, number] => {
    const u = clamp((y - fExit[1]) / totalRise, 0, 1);
    const fIdx = u * (spinePts.length - 1);
    const i0 = Math.min(spinePts.length - 2, Math.floor(fIdx));
    const frac = fIdx - i0;
    const p0 = spinePts[i0];
    const p1 = spinePts[i0 + 1];
    const mx = lerp(p0[0], p1[0], frac);
    const mz = lerp(p0[2], p1[2], frac);
    let tx = p1[0] - p0[0];
    let tz = p1[2] - p0[2];
    const chordX = rEntry[0] - fExit[0];
    const chordZ = rEntry[2] - fExit[2];
    const tLen = Math.hypot(tx, tz);
    const cLen = Math.hypot(chordX, chordZ) || 1;
    if (tLen > 0.5) {
      tx = (tx / tLen) * 0.65 + (chordX / cLen) * 0.35;
      tz = (tz / tLen) * 0.65 + (chordZ / cLen) * 0.35;
    } else {
      tx = chordX / cLen;
      tz = chordZ / cLen;
    }
    const nLen = Math.hypot(tx, tz) || 1;
    const nx = -tz / nLen;
    const nz = tx / nLen;
    const env = Math.pow(Math.sin(Math.PI * u), 0.65);
    return [mx + sideSign * nx * lateralMag * env, mz + sideSign * nz * lateralMag * env];
  };

  // Try up to 4 lateral spreads / starting bow angles so EVERY wing converges 100% cleanly!
  const spreadPresets = [
    { spread: 14.5, initBow: sideSign * 0.85 },
    { spread: 18.5, initBow: sideSign * 1.15 },
    { spread: 11.5, initBow: sideSign * 0.62 },
    { spread: 21.0, initBow: -sideSign * 0.95 },
  ];

  for (const preset of spreadPresets) {
    const wingStages: LevelStage[] = [];
    const localOcc: LevelStage[] = [...occupied];
    let curStage: LevelStage = forkStage;
    const initDx = rEntry[0] - fExit[0];
    const initDz = rEntry[2] - fExit[2];
    const baseHeading = Math.atan2(initDx, -initDz);
    let curHeading = wrapAngle(baseHeading + preset.initBow);
    let lastTurnSign: 1 | -1 = sideSign;
    let closed = false;
    const maxSteps = Math.max(28, Math.min(68, Math.ceil(totalRise / 1.2) + 16));

    for (let step = 0; step < maxSteps; step++) {
      const curExit = getStageExitPoint(curStage);
      const remY = rEntry[1] - curExit[1];
      const remDx = rEntry[0] - curExit[0];
      const remDz = rEntry[2] - curExit[2];
      const remH = Math.hypot(remDx, remDz);
      const seqNum = refSeqBase + step;
      const stepZone = getZoneForAltitude(Math.max(0, curExit[1] + 1.5));

      // --- Attempt exact 1-hop or circle-circle 2-hop closure onto `rejoinStage`! ---
      if (wingStages.length >= 2 && remY >= -1.8 && remY <= 6.6 && remH <= 18.5) {
        // 1. Direct 1-hop closure check
        const directCheck = checkTransitionValid(curStage, rejoinStage, 0.78, 0.56, 5.82);
        if (directCheck.ok) {
          const directH = Math.atan2(remDx, -remDz);
          const turnDeg = (Math.abs(wrapAngle(directH - curHeading)) * 180) / Math.PI;
          if (turnDeg >= 42 && turnDeg <= 130) {
            closed = true;
            break;
          }
        }

        // 2. Exact Isosceles / Circle-Circle 2-Hop Closure (`curStage -> Q -> rejoinStage`)!
        const qKind: 'bounce' | 'pad' | 'pillar' | 'crumble' =
          remY > 2.35 ? 'bounce' : step % 3 === 0 ? 'pillar' : step % 3 === 1 ? 'crumble' : 'pad';
        const qDy1 =
          qKind === 'bounce'
            ? clamp(remY - 4.15, 0.9, 2.15)
            : clamp(remY * 0.5, -0.8, 2.12);
        const qY = round2(curExit[1] + qDy1);
        const qDy2 = rEntry[1] - qY;

        const fromBounce = curStage.type === 'bounce';
        const reach1 = computeBallisticReachAtDy(
          qDy1,
          fromBounce ? (curStage.bounce?.power ?? PHYSICS.BOUNCE_VELOCITY) : PHYSICS.JUMP_VELOCITY,
          PHYSICS.RUN_SPEED,
          false
        );
        const reach2 = computeBallisticReachAtDy(
          qDy2,
          qKind === 'bounce' ? 19.8 : PHYSICS.JUMP_VELOCITY,
          PHYSICS.RUN_SPEED,
          false
        );

        if (reach1.reachable && reach2.reachable) {
          const qSample = makeCircularStageAtPos(
            qKind,
            `${wingId}_${wingStages.length + 1}`,
            indexBase + wingStages.length + 1,
            `${label} #${wingStages.length + 1}`,
            stepZone,
            side,
            { wingGroupId: wingId },
            0,
            qY,
            0,
            seqNum,
            isEndless
          );
          const curR = getStageExitRadius(curStage);
          const qR = Math.min(qSample.size[0], qSample.size[2]) * 0.5;
          const rejoR = getStageEntryRadius(rejoinStage);

          let bestClosure: { stage: LevelStage; score: number } | null = null;
          const ratiosToTry = [0.71, 0.67, 0.745, 0.64, 0.765];
          const max3D1 = Math.sqrt(Math.max(3.5, 5.72 * 5.72 - qDy1 * qDy1));
          const max3D2 = Math.sqrt(Math.max(3.5, 5.72 * 5.72 - qDy2 * qDy2));

          for (const rat of ratiosToTry) {
            const g1 = Math.min(fromBounce ? 3.45 : reach1.maxHorizDist * rat, max3D1);
            const g2 = Math.min(qKind === 'bounce' ? 3.45 : reach2.maxHorizDist * rat, max3D2);
            const L1 = curR + qR + g1;
            const L2 = qR + rejoR + g2;
            const pts = solveCircleIntersectionXZ(curExit[0], curExit[2], L1, rEntry[0], rEntry[2], L2);
            for (const [qx, qz] of pts) {
              const cand = makeCircularStageAtPos(
                qKind,
                `${wingId}_${wingStages.length + 1}`,
                indexBase + wingStages.length + 1,
                `${label} #${wingStages.length + 1}`,
                stepZone,
                side,
                { wingGroupId: wingId },
                qx,
                qY,
                qz,
                seqNum,
                isEndless
              );
              const ignore = new Set<string>([curStage.id, rejoinStage.id]);
              const clr = getStageClearance(cand, localOcc, ignore);
              if (clr < 0.35) continue;
              const t1 = checkTransitionValid(curStage, cand, 0.78, 0.55, 5.82);
              const t2 = checkTransitionValid(cand, rejoinStage, 0.78, 0.55, 5.82);
              if (!t1.ok || !t2.ok) continue;

              const h1 = Math.atan2(qx - curExit[0], -(qz - curExit[2]));
              const h2 = Math.atan2(rEntry[0] - qx, -(rEntry[2] - qz));
              const turn1 = (Math.abs(wrapAngle(h1 - curHeading)) * 180) / Math.PI;
              const turn2 = (Math.abs(wrapAngle(h2 - h1)) * 180) / Math.PI;
              let sc = Math.min(clr, 3.0) * 18 - Math.abs(t1.ratio - 0.71) * 40 - Math.abs(t2.ratio - 0.71) * 40;
              if (turn1 >= 45 && turn1 <= 125) sc += 30;
              if (turn2 >= 45 && turn2 <= 125) sc += 30;
              if (!bestClosure || sc > bestClosure.score) {
                bestClosure = { stage: cand, score: sc };
              }
            }
          }

          if (bestClosure) {
            wingStages.push(bestClosure.stage);
            localOcc.push(bestClosure.stage);
            closed = true;
            break;
          }
        }
      }

      // --- Guided Dragon-Path Step ---
      const desiredKindBase = flavorCycle[step % flavorCycle.length];
      // Choose kind smartly: if we are close horizontally but still far below `rejoinStage`, boost vertical rate with bounce!
      const steepRemaining = remY > 10.5 && remH < 24 && curStage.type !== 'bounce';
      const nearCeiling = remY <= 4.8;
      let candidateKinds: StepKind[];
      if (steepRemaining) {
        candidateKinds = ['bounce', 'pad', 'pillar'];
      } else if (nearCeiling) {
        candidateKinds = ['pad', 'pillar', 'crumble'];
      } else {
        candidateKinds = [desiredKindBase, 'pillar', 'pad', 'crumble'];
      }

      const linearPrev = isLinearSpanType(curStage.type) || curStage.type === 'cantilever_ledge';
      const angleMagnitudes = linearPrev ? [50, 60, 70, 78] : [52, 66, 80, 94, 108, 120];
      const preferredSign: 1 | -1 = lastTurnSign === 1 ? -1 : 1;

      const nextYEst = Math.min(rEntry[1] - 1.5, curExit[1] + (curStage.type === 'bounce' ? 4.35 : 2.0));
      const [guideX, guideZ] = remY < 14 && remH < 28 ? [rEntry[0], rEntry[2]] : sampleGuideXZ(nextYEst, preset.spread);

      let bestStep: {
        stage: LevelStage;
        heading: number;
        outHeading: number;
        turnSign: 1 | -1;
        score: number;
      } | null = null;

      for (const kind of candidateKinds) {
        if (bestStep && kind !== candidateKinds[0]) break; // Prefer flavor kind when valid!
        const fromBounce = curStage.type === 'bounce';
        const fromBoost = curStage.type === 'boost_ramp';

        let dy: number;
        if (fromBounce) {
          dy = round2(clamp(Math.min(4.48, remY - 1.5), 1.8, 4.48));
        } else if (nearCeiling) {
          dy = round2(clamp(remY * 0.35, -0.7, 1.1));
        } else if (kind === 'boost_ramp') {
          dy = round2(clamp(Math.min(1.35, remY - 4.2), 0.4, 1.35));
        } else {
          const baseClimb = side === 'left' ? 1.98 : 1.92;
          dy = round2(clamp(Math.min(baseClimb + ((step * 13) % 4) * 0.08, remY - 1.4), 0.4, 2.22));
        }

        const singleReach = computeBallisticReachAtDy(dy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false);
        if (!fromBounce && !singleReach.reachable) continue;

        const targetRatio = 0.695 + ((step * 19 + segmentIndex * 7) % 5) * 0.015; // 69.5%..75.5% exact sweet spot!
        const max3DCap = Math.sqrt(Math.max(3.5, 5.66 * 5.66 - dy * dy));
        const targetGap = fromBounce
          ? round2(Math.min(3.45, max3DCap))
          : fromBoost
            ? round2(Math.min(singleReach.maxHorizDist * 0.74, max3DCap))
            : round2(Math.min(singleReach.maxHorizDist * targetRatio, max3DCap));

        for (const sgn of [preferredSign, (preferredSign * -1) as 1 | -1]) {
          for (const deg of angleMagnitudes) {
            const h = wrapAngle(curHeading + (sgn * deg * Math.PI) / 180);
            const [dx, dz] = headingToDir(h);
            const st = makeWingStageAt(
              kind,
              `${wingId}_${wingStages.length + 1}`,
              indexBase + wingStages.length + 1,
              `${label} #${wingStages.length + 1}`,
              stepZone,
              side,
              { wingGroupId: wingId },
              curStage,
              dx,
              dz,
              dy,
              targetGap,
              seqNum,
              isEndless,
              sgn
            );

            // Prevent overshooting ceiling
            const stExit = getStageExitPoint(st);
            if (stExit[1] > rEntry[1] + 0.6) continue;

            const ignore = new Set<string>([curStage.id]);
            const clr = getStageClearance(st, localOcc, ignore);
            if (clr < 0.45) continue;

            const tr = checkTransitionValid(curStage, st, 0.785, 0.58, 5.84);
            if (!tr.ok) continue;

            const distToGuide = Math.hypot(stExit[0] - guideX, stExit[2] - guideZ);
            const distToTarget = Math.hypot(stExit[0] - rEntry[0], stExit[2] - rEntry[2]);
            const rBasin = Math.hypot(stExit[0], stExit[2]);

            // When approaching rejoin altitude (remY < 16m), steer cleanly into circle-circle closure ring [6m..12m]!
            let score = 0;
            if (remY < 16.0) {
              const idealDist = remY <= 6.6 ? 9.2 : clamp(remY * 1.25, 7.5, 15.0);
              score -= Math.abs(distToTarget - idealDist) * 5.2 + distToTarget * 1.1;
            } else {
              score -= distToGuide * 3.1;
            }
            if (sgn === preferredSign) score += 16;
            if (rBasin > 72) score -= (rBasin - 72) * 14;
            score += Math.min(clr, 3.0) * 6;
            // Slightly prefer being cleanly laterally separated from main spine mid-segment
            if (remY > 12 && stExit[1] - fExit[1] > 8) {
              const mainRef = mainSegment[Math.min(mainSegment.length - 1, Math.floor(((stExit[1] - fExit[1]) / totalRise) * mainSegment.length))];
              if (mainRef) {
                const latDist = Math.hypot(stExit[0] - mainRef.position[0], stExit[2] - mainRef.position[2]);
                if (latDist < 7.5) score -= (7.5 - latDist) * 5;
                else if (latDist > 26) score -= (latDist - 26) * 2.5;
              }
            }

            let outHeading = h;
            if (st.type === 'cantilever_ledge' && st.cantilever) {
              outHeading = wrapAngle(h + st.cantilever.turnSign * (Math.PI * 0.5));
            }

            if (!bestStep || score > bestStep.score) {
              bestStep = { stage: st, heading: h, outHeading, turnSign: sgn, score };
            }
          }
        }
      }

      if (!bestStep) break;
      wingStages.push(bestStep.stage);
      localOcc.push(bestStep.stage);
      curStage = bestStep.stage;
      curHeading = bestStep.outHeading;
      lastTurnSign = bestStep.turnSign;
    }

    if (closed && wingStages.length >= 2) {
      return {
        stages: wingStages,
        def: {
          id: wingId,
          label,
          side,
          zone: forkStage.zone,
          segmentIndex,
          forkStageId: forkStage.id,
          rejoinStageId: rejoinStage.id,
          stageIds: wingStages.map((s) => s.id),
        },
      };
    }
  }

  return null;
}

function buildCrossWeaveForSegment(params: {
  segIdx: number;
  mainSeg: LevelStage[];
  leftStages: LevelStage[];
  rightStages: LevelStage[];
  occupied: LevelStage[];
  indexBase: number;
  isEndless: boolean;
}): { stages: LevelStage[]; def: CrossWeaveDef }[] {
  const { segIdx, mainSeg, leftStages, rightStages, occupied, indexBase, isEndless } = params;
  const results: { stages: LevelStage[]; def: CrossWeaveDef }[] = [];
  const localOcc: LevelStage[] = [...occupied];
  let idxCounter = indexBase;
  let linkSeq = 0;

  const tryWeavePair = (
    fromStage: LevelStage,
    fromBranch: 'main' | 'left' | 'right',
    candidates: LevelStage[],
    toBranch: 'main' | 'left' | 'right'
  ) => {
    // Prefer compact circular/span anchor stages with matching altitude (|dy| <= 3.6m) and clean span (6m..22m)
    const aPos = fromStage.position;
    let bestTarget: LevelStage | null = null;
    let bestMetric = Infinity;

    for (const c of candidates) {
      if (c.type === 'bridge' || c.type === 'sky_slide' || c.type === 'ruin_gauntlet') continue;
      const dy = Math.abs(c.position[1] - aPos[1]);
      if (dy > 3.6) continue;
      const h = Math.hypot(c.position[0] - aPos[0], c.position[2] - aPos[2]);
      if (h < 6.0 || h > 21.5) continue;
      const metric = dy * 2.4 + Math.abs(h - 13.0);
      if (metric < bestMetric) {
        bestMetric = metric;
        bestTarget = c;
      }
    }
    if (!bestTarget) return;

    // If already directly bidirectionally single-jumpable, no extra bridge pads needed
    if (
      checkTransitionValid(fromStage, bestTarget, 0.78, 0.0, 5.84).ok &&
      checkTransitionValid(bestTarget, fromStage, 0.78, 0.0, 5.84).ok
    ) {
      return;
    }

    const pA = fromStage.position;
    const pB = bestTarget.position;
    const dx = pB[0] - pA[0];
    const dz = pB[2] - pA[2];
    const H = Math.hypot(dx, dz) || 1;
    const ux = dx / H;
    const uz = dz / H;
    const px = -uz;
    const pz = ux;

    const rA = getStageExitRadius(fromStage);
    const rB = getStageExitRadius(bestTarget);
    const span = Math.max(0.5, H - rA - rB);
    const kMin = Math.max(1, Math.ceil((span - 4.4) / 6.5));
    const kMax = Math.min(3, kMin + 1);
    const linkId = `XW${String(segIdx + 1).padStart(2, '0')}_${++linkSeq}`;
    const zone = getZoneForAltitude(Math.max(0, (pA[1] + pB[1]) * 0.5));
    const refSeq = Math.max(12, fromStage.index);

    for (let K = kMin; K <= kMax; K++) {
      // Ensure per-hop vertical step stays strictly <= 1.85m so BOTH directions are pure single-jumpable!
      if (Math.abs(pB[1] - pA[1]) / (K + 1) > 1.88) continue;
      for (const waveAmp of [1.45, -1.45, 0.75, -0.75, 2.15, -2.15, 0]) {
        const pads: LevelStage[] = [];
        let ok = true;
        const kindOrder: ('pillar' | 'pad' | 'crumble')[] =
          K === 1 ? ['pillar'] : K === 2 ? ['pillar', 'crumble'] : ['pillar', 'pad', 'pillar'];

        for (let i = 1; i <= K; i++) {
          const t = i / (K + 1);
          const zig = (i % 2 === 1 ? 1 : -1) * waveAmp * Math.sin(t * Math.PI);
          const cx = pA[0] + dx * t + px * zig;
          const cy = pA[1] + (pB[1] - pA[1]) * t;
          const cz = pA[2] + dz * t + pz * zig;
          const pad = makeCircularStageAtPos(
            kindOrder[(i - 1) % kindOrder.length],
            `${linkId}_${i}`,
            idxCounter + i,
            `游龙横切跳板 ${segIdx + 1}-${linkSeq}.${i}`,
            zone,
            'cross',
            { crossLinkId: linkId },
            cx,
            cy,
            cz,
            refSeq,
            isEndless
          );
          const ignore = new Set<string>([fromStage.id, bestTarget.id, ...pads.map((p) => p.id)]);
          if (getStageClearance(pad, localOcc, ignore) < 0.32) {
            ok = false;
            break;
          }
          pads.push(pad);
        }
        if (!ok) continue;

        const chain: LevelStage[] = [fromStage, ...pads, bestTarget];
        let biOk = true;
        for (let c = 0; c < chain.length - 1; c++) {
          const fwd = checkTransitionValid(chain[c], chain[c + 1], 0.785, 0.0, 5.86);
          const rev = checkTransitionValid(chain[c + 1], chain[c], 0.785, 0.0, 5.86);
          if (!fwd.ok || !rev.ok) {
            biOk = false;
            break;
          }
        }
        if (!biOk) continue;

        idxCounter += K + 4;
        localOcc.push(...pads);
        results.push({
          stages: pads,
          def: {
            id: linkId,
            fromStageId: fromStage.id,
            toStageId: bestTarget.id,
            fromBranch,
            toBranch,
            stageIds: pads.map((p) => p.id),
          },
        });
        return;
      }
    }
  };

  // Every 4-6 jumps along the main spine (staggered L/R every 2-3 steps!), weave oblique cross-stepping links!
  for (let i = 1; i < mainSeg.length - 1; i++) {
    const mSt = mainSeg[i];
    if (mSt.type === 'bridge' || mSt.type === 'sky_slide' || mSt.type === 'ruin_gauntlet') continue;
    if (i % 3 === 1 && leftStages.length > 0) {
      tryWeavePair(mSt, 'main', leftStages, 'left');
    }
    if (i % 3 === 2 && rightStages.length > 0) {
      tryWeavePair(mSt, 'main', rightStages, 'right');
    }
  }
  // Also weave direct Left <-> Right high-altitude cross-cuts wherever the two outer wings pass near each other!
  for (let i = 3; i < leftStages.length - 2; i += 4) {
    const lSt = leftStages[i];
    if (lSt.type === 'bridge' || lSt.type === 'sky_slide' || lSt.type === 'ruin_gauntlet') continue;
    tryWeavePair(lSt, 'left', rightStages, 'right');
  }
  // Guarantee at least 1 left cross-link and 1 right cross-link on shorter segments too!
  if (mainSeg.length >= 3) {
    const hasLeft = results.some((r) => r.def.toBranch === 'left');
    const hasRight = results.some((r) => r.def.toBranch === 'right');
    const midIdx = Math.floor(mainSeg.length * 0.5);
    if (!hasLeft && leftStages.length > 0) {
      for (const offset of [0, -1, 1, -2, 2]) {
        const cand = mainSeg[midIdx + offset];
        if (cand && cand.type !== 'bridge' && cand.type !== 'sky_slide') {
          tryWeavePair(cand, 'main', leftStages, 'left');
          if (results.some((r) => r.def.toBranch === 'left')) break;
        }
      }
    }
    if (!hasRight && rightStages.length > 0) {
      for (const offset of [1, -1, 0, 2, -2]) {
        const cand = mainSeg[midIdx + offset];
        if (cand && cand.type !== 'bridge' && cand.type !== 'sky_slide') {
          tryWeavePair(cand, 'main', rightStages, 'right');
          if (results.some((r) => r.def.toBranch === 'right')) break;
        }
      }
    }
  }

  return results;
}

function buildChaseSpawnPresets(stages: readonly LevelStage[]): Record<20 | 30 | 40, ChaseSpawnPreset> {
  const pickNear = (leadMeters: 20 | 30 | 40, preferredId?: string): ChaseSpawnPreset => {
    let chosen: LevelStage | undefined;
    if (preferredId) {
      chosen = stages.find((s) => s.checkpoint?.id === preferredId || s.id === preferredId);
    }
    if (!chosen) {
      let bestErr = Infinity;
      for (const s of stages) {
        if (s.type !== 'static' || s.isSummit || s.branch === 'cross') continue;
        if (s.size[0] < 3.1) continue;
        const err = Math.abs(s.position[1] - leadMeters);
        if (err < bestErr) {
          bestErr = err;
          chosen = s;
        }
      }
    }
    if (!chosen) chosen = stages[0];
    return {
      leadMeters,
      stageId: chosen.id,
      label: `${chosen.name} (${Math.round(chosen.position[1])}m)`,
      altitude: chosen.position[1],
      spawnPos: [
        round2(chosen.position[0] + (chosen.checkpoint?.spawnOffset?.[0] ?? 0)),
        round2(chosen.position[1] + (chosen.checkpoint?.spawnOffset?.[1] ?? 1.85)),
        round2(chosen.position[2] + (chosen.checkpoint?.spawnOffset?.[2] ?? 0)),
      ],
    };
  };

  return {
    20: pickNear(20),
    30: pickNear(30, 'cp_tundra_mid'),
    40: pickNear(40),
  };
}

// Apply calibrated horizontal translations only once all forks have been built.
function calibrateDecks(stages: LevelStage[]) {
  for (const stage of stages) {
    const offset = courseOffsets[stage.id];
    if (offset) shiftStageXZ(stage, ...offset);
  }
}
const CORE_BUILD = buildCoreCourse();
calibrateDecks(CORE_BUILD.stages);
export const LEVEL_STAGES: LevelStage[] = CORE_BUILD.stages;
export const MAIN_SPINE_STAGES: LevelStage[] = CORE_BUILD.mainStages;
export const SHORTCUT_BRANCHES: ShortcutBranchDef[] = CORE_BUILD.shortcuts;
export const WING_BRANCHES: WingBranchDef[] = CORE_BUILD.wingBranches;
export const CROSS_WEAVE_LINKS: CrossWeaveDef[] = CORE_BUILD.crossLinks;
export const SUMMIT_ALTITUDE_ACTUAL = MAIN_SPINE_STAGES[MAIN_SPINE_STAGES.length - 1].position[1];
export const CHASE_SPAWN_PRESETS: Record<20 | 30 | 40, ChaseSpawnPreset> = buildChaseSpawnPresets(LEVEL_STAGES);

const ENDLESS_BIOME_CYCLE: AltitudeZone[] = ['celestial', 'snowpeak', 'pillars', 'windmill', 'aqueduct'];
export interface EndlessChunkMeta {
  stages: LevelStage[];
  mainStages: LevelStage[];
  wingDef: WingBranchDef | null;
  crossLinks: CrossWeaveDef[];
  endCursor: CursorState;
}
const ENDLESS_CACHE = new Map<number, EndlessChunkMeta>();
// E4 and E14 end on identical windmill checkpoint decks. Repeat their
// calibrated ten-chunk circuit by translation so an unbounded session cannot
// produce unsolved random junctions. Keep independent IDs for state and AI.
function extendCircuit(index: number, fork: LevelStage): EndlessChunkMeta {
  const base = 5 + ((index - 5) % 10);
  const source = ENDLESS_CACHE.get(base)!;
  const origin = ENDLESS_CACHE.get(base - 1)!.endCursor.prevStage.position;
  const [dx, dy, dz] = fork.position.map((v, k) => round2(v - origin[k]));
  const copy = structuredClone(source);
  const rename = (id: string) =>
    id.replace('E' + base + '_', 'E' + index + '_').replace('XW' + (101 + base) + '_', 'XW' + (101 + index) + '_');
  for (const s of copy.stages) {
    s.id = rename(s.id);
    s.name = s.name.replace('#' + base, '#' + index);
    s.index += (index - base) * (s.branch === 'main' ? source.mainStages.length : 200);
    if (s.wingGroupId) s.wingGroupId = rename(s.wingGroupId);
    if (s.crossLinkId) s.crossLinkId = rename(s.crossLinkId);
    shiftStageXZ(s, dx, dz);
    const points = [
      s.position,
      s.bridgeStart,
      s.bridgeEnd,
      s.spanStart,
      s.spanEnd,
      s.boostRamp?.start,
      s.boostRamp?.end,
      s.cantilever?.entryPoint,
      s.cantilever?.exitPoint,
      s.skySlide?.entryPoint,
      s.skySlide?.exitPoint,
      ...(s.skySlide?.segments.map((seg) => seg.center) ?? []),
      s.ruinGauntlet?.entryPoint,
      s.ruinGauntlet?.exitPoint,
      s.ruinGauntlet?.highExitPoint,
    ];
    for (const point of new Set(points)) if (point) point[1] = round2(point[1] + dy);
    if (s.checkpoint) {
      s.checkpoint.id = 'cp_endless_' + index;
      s.checkpoint.label = s.name + ' (' + Math.round(s.position[1]) + 'm)';
    }
  }
  const wing = copy.wingDef;
  if (wing) {
    wing.id = rename(wing.id);
    wing.label = wing.label.replace('#' + base, '#' + index);
    wing.segmentIndex = 100 + index;
    wing.forkStageId = fork.id;
    wing.rejoinStageId = rename(wing.rejoinStageId);
    wing.stageIds = wing.stageIds.map(rename);
  }
  for (const link of copy.crossLinks) {
    link.id = rename(link.id);
    link.fromStageId = rename(link.fromStageId);
    link.toStageId = rename(link.toStageId);
    link.stageIds = link.stageIds.map(rename);
  }
  const cursor = copy.endCursor;
  [cursor.x, cursor.y, cursor.z] = cursor.prevStage.position;
  cursor.index = cursor.prevStage.index;
  return copy;
}

/**
 * v13 Compact Precision + Multi-Path Dragon-Web Endless Generator (Summit -> 1500m+):
 * Generates the main Endless spine PLUS an equal-difficulty parallel flank wing & cross-weave pad!
 * ZERO launch_pad catapults, ZERO moving/swinging/flipping platforms, ZERO ring/wind tubes!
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

  const forkStage = prevCursor.prevStage;
  if(chunkIdx>14){
    const next=extendCircuit(chunkIdx,forkStage);
    ENDLESS_CACHE.set(chunkIdx,next);
    return next.stages;
  }
  const biome = ENDLESS_BIOME_CYCLE[(chunkIdx - 1) % ENDLESS_BIOME_CYCLE.length];
  const tag = `无尽 #${chunkIdx}`;
  const mode = (chunkIdx - 1) % 4;
  const sgn: 1 | -1 = chunkIdx % 2 === 0 ? 1 : -1;

  const pattern: StepSpec[] =
    mode === 0
      ? [
          { kind: 'sky_slide', name: `${tag} 弧形倾云滑道`, zone: biome, turnDeg: sgn * 96, slideCurveDeg: -sgn * 76, slideRise: 4.0 },
          { kind: 'pad', name: `${tag} 游龙接云台`, zone: biome, turnDeg: -sgn * 54 },
          { kind: 'bounce', name: `${tag} 凌云弹跃灵菇`, zone: biome, turnDeg: sgn * 112 },
          { kind: 'ruin_gauntlet', name: `${tag} 立体古殿穿行段`, zone: biome, turnDeg: -sgn * 102 },
          { kind: 'cantilever_ledge', name: `${tag} 悬崖 L 型石阶`, zone: biome, turnDeg: sgn * 108, cantileverTurn: sgn },
          { kind: 'broken_bridge', name: `${tag} 古石凌云拱桥`, zone: biome, turnDeg: -sgn * 52 },
          { kind: 'bounce', name: `${tag} 跨谷弹跃灵菇`, zone: biome, turnDeg: sgn * 74 },
          { kind: 'bridge', name: `${tag} 云霄天梯桥`, zone: biome, turnDeg: -sgn * 98, bridgeLen: 13.8, bridgeRise: 6.8 },
          { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: sgn * 66 },
        ]
      : mode === 1
        ? [
            { kind: 'boost_ramp', name: `${tag} 凌云符文冲刺坡`, zone: biome, turnDeg: -sgn * 104 },
            { kind: 'pillar', name: `${tag} 游龙玉柱 I`, zone: biome, turnDeg: sgn * 74 },
            { kind: 'pillar', name: `${tag} 游龙玉柱 II`, zone: biome, turnDeg: -sgn * 118 },
            { kind: 'bounce', name: `${tag} 失重俯冲弹菇`, zone: biome, turnDeg: sgn * 112, dy: -1.9 },
            { kind: 'broken_bridge', name: `${tag} 凌空断拱桥`, zone: biome, turnDeg: -sgn * 102 },
            { kind: 'sky_slide', name: `${tag} 凌云大弯滑道`, zone: biome, turnDeg: sgn * 72, slideCurveDeg: sgn * 78, slideRise: 4.0 },
            { kind: 'bounce', name: `${tag} 星海弹跃菇`, zone: biome, turnDeg: sgn * 54 },
            { kind: 'bridge', name: `${tag} 星穹石阶桥`, zone: biome, turnDeg: -sgn * 104, bridgeLen: 13.8, bridgeRise: 6.8 },
            { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: sgn * 66 },
          ]
        : mode === 2
          ? [
              { kind: 'narrow_beam', name: `${tag} 凌云古石窄梁`, zone: biome, turnDeg: sgn * 108 },
              { kind: 'broken_bridge', name: `${tag} 星海残拱石桥`, zone: biome, turnDeg: -sgn * 74 },
              { kind: 'ruin_gauntlet', name: `${tag} 天工神殿复合段`, zone: biome, turnDeg: sgn * 74 },
              { kind: 'crumble', name: `${tag} 危石踏板`, zone: biome, turnDeg: -sgn * 112 },
              { kind: 'cantilever_ledge', name: `${tag} 天工悬挑石台`, zone: biome, turnDeg: sgn * 114, cantileverTurn: -sgn as 1 | -1 },
              { kind: 'bounce', name: `${tag} 失重俯冲灵菇`, zone: biome, turnDeg: sgn * 50, dy: -1.9 },
              { kind: 'pillar', name: `${tag} 星海踏云玉柱`, zone: biome, turnDeg: -sgn * 114 },
              { kind: 'bridge', name: `${tag} 天工引桥`, zone: biome, turnDeg: sgn * 104, bridgeLen: 13.8, bridgeRise: 6.8 },
              { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: -sgn * 66 },
            ]
          : [
              { kind: 'boost_ramp', name: `${tag} 穿云加速跳台`, zone: biome, turnDeg: -sgn * 102 },
              { kind: 'pad', name: `${tag} 飞云落坪`, zone: biome, turnDeg: sgn * 72 },
              { kind: 'sky_slide', name: `${tag} 星海弧形云道`, zone: biome, turnDeg: -sgn * 110, slideCurveDeg: -sgn * 76, slideRise: 4.0 },
              { kind: 'narrow_beam', name: `${tag} 悬空古石横梁`, zone: biome, turnDeg: -sgn * 54 },
              { kind: 'bounce', name: `${tag} 星海弹跃灵菇`, zone: biome, turnDeg: sgn * 76 },
              { kind: 'broken_bridge', name: `${tag} 凌云石拱桥`, zone: biome, turnDeg: -sgn * 106 },
              { kind: 'ruin_gauntlet', name: `${tag} 古殿高空长廊`, zone: biome, turnDeg: sgn * 74 },
              { kind: 'bridge', name: `${tag} 云巅天阶`, zone: biome, turnDeg: -sgn * 108, bridgeLen: 13.8, bridgeRise: 6.8 },
              { kind: 'checkpoint', name: `${tag} 云霄补给台`, zone: biome, cpId: `cp_endless_${chunkIdx}`, turnDeg: sgn * 66 },
            ];

  const mainChunkStages: LevelStage[] = [];
  for (let i = 0; i < pattern.length; i++) {
    mainChunkStages.push(createStageFromStep(pattern[i], prevCursor, `E${chunkIdx}_`, i + 1, true));
  }

  // Parallel equal-difficulty flank wing + dragon cross-weave for Endless chunks!
  const rejoinStage = mainChunkStages[mainChunkStages.length - 1];
  const mainSegOnly = mainChunkStages.slice(0, -1);
  const side: 'left' | 'right' = chunkIdx % 2 === 1 ? 'left' : 'right';
  const occ: LevelStage[] = [forkStage, ...mainChunkStages];
  const wing = buildEqualDifficultyWing({
    wingId: `E${chunkIdx}_${side === 'left' ? 'L' : 'R'}`,
    label: `${tag} ${side === 'left' ? '左翼' : '右翼'}游龙线`,
    side,
    segmentIndex: 100 + chunkIdx,
    forkStage,
    rejoinStage,
    mainSegment: mainSegOnly,
    occupied: occ,
    indexBase: 30000 + chunkIdx * 200,
    refSeqBase: 140,
    isEndless: true,
  });

  const extraStages: LevelStage[] = [];
  const crossDefs: CrossWeaveDef[] = [];
  if (wing && wing.stages.length >= 2) {
    extraStages.push(...wing.stages);
    occ.push(...wing.stages);
    const woven = buildCrossWeaveForSegment({
      segIdx: 100 + chunkIdx,
      mainSeg: mainSegOnly,
      leftStages: side === 'left' ? wing.stages : [],
      rightStages: side === 'right' ? wing.stages : [],
      occupied: occ,
      indexBase: 40000 + chunkIdx * 200,
      isEndless: true,
    });
    for (const w of woven) {
      extraStages.push(...w.stages);
      crossDefs.push(w.def);
    }
  }

  const allChunkStages = [...mainChunkStages, ...extraStages];
  calibrateDecks(allChunkStages);
  ENDLESS_CACHE.set(chunkIdx, {
    stages: allChunkStages,
    mainStages: mainChunkStages,
    wingDef: wing?.def ?? null,
    crossLinks: crossDefs,
    endCursor: prevCursor,
  });
  return allChunkStages;
}

export function generateEndlessChunkMeta(chunkIdx: number): EndlessChunkMeta | null {
  if (chunkIdx < 1) return null;
  generateEndlessChunk(chunkIdx);
  return ENDLESS_CACHE.get(chunkIdx) ?? null;
}

export function generateEndlessMainChunk(chunkIdx: number): LevelStage[] {
  generateEndlessChunk(chunkIdx);
  return ENDLESS_CACHE.get(chunkIdx)?.mainStages ?? [];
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
