import { AltitudeZone } from '../physics/constants';

export type StageType =
  | 'static'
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
  | 'mushroom_isle'
  | 'timber_bridge'
  | 'moss_slab'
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
  /** Box dimensions [width, thickness, depth] */
  size: [number, number, number];
  /** Optional Y rotation (radians) for seesaws, pendulums, narrow bridges */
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
    bladeSpan: number; // full tip-to-tip diameter
    bladeWidth: number;
    speed: number; // rad/s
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
}

/**
 * 45 progressively ascending vertical stages from 0m to 205.2m across 4 visual & gameplay zones:
 *  - Zone 1 (0-52m):    晨暮浮岛林间 (Dusk Forest Isles)
 *  - Zone 2 (52-106m):  断壁风车遗迹 (Windmill Sky Ruins)
 *  - Zone 3 (106-158m): 飓风断崖峡谷 (Gale Chasm Cliffs)
 *  - Zone 4 (158-205m): 金色云巅神庙 (Golden Cloud Temple)
 */
export const LEVEL_STAGES: LevelStage[] = [
  // ===================== ZONE 1: 晨暮浮岛林间 (0m – 52m) =====================
  {
    id: 'S01',
    index: 1,
    name: '起始草坪浮岛',
    zone: 'tundra',
    type: 'static',
    propTag: 'start_meadow',
    position: [0, 0, 0],
    size: [14.5, 3.2, 14.5],
    checkpoint: { id: 'start', label: '起始草坪浮岛 (0m)', spawnOffset: [0, 1.85, 0.8] },
  },
  {
    id: 'S02',
    index: 2,
    name: '苔石起跳台',
    zone: 'tundra',
    type: 'static',
    propTag: 'forest_island',
    position: [0, 1.6, -10.4],
    size: [6.4, 2.2, 5.6],
  },
  {
    id: 'S03',
    index: 3,
    name: '林间弹性蘑菇台',
    zone: 'tundra',
    type: 'bounce',
    propTag: 'mushroom_isle',
    position: [5.8, 3.2, -14.2],
    size: [6.0, 2.2, 6.0],
    bounce: { power: 19.0, radius: 1.85 },
  },
  {
    id: 'S04',
    index: 4,
    name: '松崖高跃落点',
    zone: 'tundra',
    type: 'static',
    propTag: 'forest_island',
    position: [12.0, 8.0, -12.2],
    size: [7.0, 2.4, 6.6],
  },
  {
    id: 'S05',
    index: 5,
    name: '林间原木斜桥',
    zone: 'tundra',
    type: 'bridge',
    propTag: 'timber_bridge',
    position: [16.5, 11.6, -3.4],
    size: [3.6, 0.65, 14.8],
    bridgeStart: [14.6, 8.1, -9.2],
    bridgeEnd: [18.4, 15.1, 3.6],
    bridgeWidth: 3.6,
  },
  {
    id: 'S06',
    index: 6,
    name: '林冠空地浮岛',
    zone: 'tundra',
    type: 'static',
    propTag: 'forest_island',
    position: [18.6, 15.5, 7.6],
    size: [7.6, 2.6, 7.2],
  },
  {
    id: 'S07',
    index: 7,
    name: '林雾往返石板',
    zone: 'tundra',
    type: 'moving',
    propTag: 'moss_slab',
    position: [11.2, 16.9, 13.4],
    size: [5.4, 1.4, 5.0],
    moveOffset: [4.2, 0, -2.2],
    moveSpeed: 0.58,
    movePhase: 0,
  },
  {
    id: 'S08',
    index: 8,
    name: '二号弹性蘑菇台',
    zone: 'tundra',
    type: 'bounce',
    propTag: 'mushroom_isle',
    position: [2.2, 18.3, 16.6],
    size: [6.4, 2.4, 6.2],
    bounce: { power: 19.2, radius: 1.85 },
  },
  {
    id: 'S09',
    index: 9,
    name: '蘑菇林冠观景台',
    zone: 'tundra',
    type: 'static',
    propTag: 'forest_island',
    position: [-4.8, 23.8, 15.4],
    size: [8.4, 2.6, 7.8],
    checkpoint: { id: 'cp1', label: '蘑菇林冠观景台 (24m)' },
  },
  {
    id: 'S10',
    index: 10,
    name: '林海上升气流柱',
    zone: 'tundra',
    type: 'updraft',
    propTag: 'forest_island',
    position: [-12.0, 25.2, 11.4],
    size: [6.8, 2.4, 6.8],
    updraft: { offset: [-1.8, 0, -1.8], radius: 3.7, height: 18.5 },
  },
  {
    id: 'S11',
    index: 11,
    name: '古根云缘长栈道',
    zone: 'tundra',
    type: 'bridge',
    propTag: 'timber_bridge',
    position: [-15.8, 46.5, -2.0],
    size: [3.6, 0.65, 17.5],
    bridgeStart: [-15.2, 42.2, 6.4],
    bridgeEnd: [-16.4, 50.8, -10.2],
    bridgeWidth: 3.6,
  },
  {
    id: 'S12',
    index: 12,
    name: '遗迹古门露台',
    zone: 'aqueduct',
    type: 'static',
    propTag: 'ruin_gate',
    position: [-11.2, 51.4, -16.6],
    size: [9.6, 2.8, 8.6],
    checkpoint: { id: 'cp2', label: '遗迹古门露台 (51m)' },
  },

  // ===================== ZONE 2: 断壁风车遗迹 (52m – 106m) =====================
  {
    id: 'S13',
    index: 13,
    name: '断崖动态跷跷板 I',
    zone: 'aqueduct',
    type: 'seesaw',
    propTag: 'seesaw_plank',
    position: [-1.4, 52.6, -18.6],
    size: [9.6, 0.55, 2.8],
    rotationY: -0.1,
    seesaw: { length: 9.6, width: 2.8, maxTiltRad: 0.34 },
  },
  {
    id: 'S14',
    index: 14,
    name: '雕花拱门石台',
    zone: 'aqueduct',
    type: 'static',
    propTag: 'ruin_arch',
    position: [7.4, 54.0, -17.4],
    size: [7.4, 2.4, 6.6],
  },
  {
    id: 'S15',
    index: 15,
    name: '脆裂古砖跳台',
    zone: 'aqueduct',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [14.2, 55.4, -13.0],
    size: [4.6, 1.2, 4.6],
  },
  {
    id: 'S16',
    index: 16,
    name: '可踩踏巨型风车叶片 I',
    zone: 'aqueduct',
    type: 'windmill_walk',
    propTag: 'windmill_deck',
    position: [18.6, 56.8, -3.4],
    size: [12.4, 0.55, 2.6],
    windmillWalk: { bladeSpan: 12.4, bladeWidth: 2.6, speed: 0.38 },
  },
  {
    id: 'S17',
    index: 17,
    name: '巨型钟摆遗迹长廊',
    zone: 'aqueduct',
    type: 'pendulum',
    propTag: 'ruin_arch',
    position: [16.8, 58.2, 8.6],
    size: [6.8, 2.2, 10.6],
    rotationY: 0.2,
    pendulum: { pivotHeight: 6.2, armLength: 5.0, maxAngle: 0.72, speed: 1.35, phase: 0 },
  },
  {
    id: 'S18',
    index: 18,
    name: '遗迹斜升浮石',
    zone: 'aqueduct',
    type: 'moving',
    propTag: 'relic_lift',
    position: [10.4, 64.2, 16.4],
    size: [5.6, 1.5, 5.4],
    moveOffset: [3.6, -4.6, -2.2],
    moveSpeed: 0.46,
    movePhase: 0,
  },
  {
    id: 'S19',
    index: 19,
    name: '悬空脆裂危石',
    zone: 'aqueduct',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [2.6, 69.8, 19.6],
    size: [4.6, 1.2, 4.6],
  },
  {
    id: 'S20',
    index: 20,
    name: '遗迹蘑菇弹跳台',
    zone: 'aqueduct',
    type: 'bounce',
    propTag: 'mushroom_isle',
    position: [-4.4, 71.2, 19.0],
    size: [6.4, 2.4, 6.2],
    bounce: { power: 19.4, radius: 1.85 },
  },
  {
    id: 'S21',
    index: 21,
    name: '风车哨塔广场',
    zone: 'aqueduct',
    type: 'static',
    propTag: 'ruin_arch',
    position: [-12.0, 77.4, 15.6],
    size: [8.8, 2.6, 8.2],
    checkpoint: { id: 'cp3', label: '风车哨塔广场 (77m)' },
  },
  {
    id: 'S22',
    index: 22,
    name: '古塔强上升气流',
    zone: 'aqueduct',
    type: 'updraft',
    propTag: 'ruin_arch',
    position: [-18.6, 78.8, 9.2],
    size: [6.8, 2.4, 6.8],
    updraft: { offset: [-1.0, 0, -2.2], radius: 3.8, height: 20.5 },
  },
  {
    id: 'S23',
    index: 23,
    name: '高空悬索木栈桥',
    zone: 'aqueduct',
    type: 'bridge',
    propTag: 'suspension_bridge',
    position: [-16.8, 101.6, -5.8],
    size: [3.2, 0.6, 16.5],
    bridgeStart: [-18.6, 97.4, 2.0],
    bridgeEnd: [-15.0, 105.6, -13.6],
    bridgeWidth: 3.2,
  },
  {
    id: 'S24',
    index: 24,
    name: '飓风断崖门廊',
    zone: 'pillars',
    type: 'static',
    propTag: 'cliff_ledge',
    position: [-7.4, 106.2, -18.0],
    size: [9.6, 2.8, 8.6],
    checkpoint: { id: 'cp4', label: '飓风断崖门廊 (106m)' },
  },

  // ===================== ZONE 3: 飓风断崖峡谷 (106m – 158m) =====================
  {
    id: 'S25',
    index: 25,
    name: '横风窄独木桥 I',
    zone: 'pillars',
    type: 'crosswind',
    propTag: 'narrow_log',
    position: [2.2, 107.2, -19.2],
    size: [9.4, 0.55, 1.7],
    rotationY: 0.08,
    crosswind: { force: [0, 0, 4.6], zoneSize: [10.0, 5.5, 4.8] },
  },
  {
    id: 'S26',
    index: 26,
    name: '断崖锁链拉扯位',
    zone: 'pillars',
    type: 'static',
    propTag: 'cliff_ledge',
    position: [10.8, 108.6, -17.2],
    size: [6.4, 2.4, 6.0],
  },
  {
    id: 'S27',
    index: 27,
    name: '断崖脆石连跳 I',
    zone: 'pillars',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [16.8, 110.2, -11.4],
    size: [4.6, 1.2, 4.6],
  },
  {
    id: 'S28',
    index: 28,
    name: '峡谷钟摆通道',
    zone: 'pillars',
    type: 'pendulum',
    propTag: 'cliff_ledge',
    position: [19.2, 111.8, -1.6],
    size: [6.6, 2.2, 10.6],
    rotationY: 0.12,
    pendulum: { pivotHeight: 6.4, armLength: 5.2, maxAngle: 0.78, speed: 1.5, phase: 1.2 },
  },
  {
    id: 'S29',
    index: 29,
    name: '联动移动石阶 I',
    zone: 'pillars',
    type: 'moving',
    propTag: 'linked_stair',
    position: [15.8, 115.6, 7.4],
    size: [5.0, 1.3, 4.6],
    moveOffset: [0, 2.4, 0],
    moveSpeed: 0.65,
    movePhase: 0,
  },
  {
    id: 'S30',
    index: 30,
    name: '联动移动石阶 II',
    zone: 'pillars',
    type: 'moving',
    propTag: 'linked_stair',
    position: [10.8, 119.4, 12.8],
    size: [5.0, 1.3, 4.6],
    moveOffset: [0, 2.6, 0],
    moveSpeed: 0.65,
    movePhase: 1.4,
  },
  {
    id: 'S31',
    index: 31,
    name: '联动移动石阶 III',
    zone: 'pillars',
    type: 'moving',
    propTag: 'linked_stair',
    position: [5.0, 123.6, 16.4],
    size: [5.0, 1.3, 4.6],
    moveOffset: [0, 2.8, 0],
    moveSpeed: 0.65,
    movePhase: 2.8,
  },
  {
    id: 'S32',
    index: 32,
    name: '飓风绝壁露台',
    zone: 'pillars',
    type: 'static',
    propTag: 'cliff_ledge',
    position: [-2.4, 126.6, 18.2],
    size: [8.8, 2.6, 7.8],
    checkpoint: { id: 'cp5', label: '飓风绝壁露台 (126m)' },
  },
  {
    id: 'S33',
    index: 33,
    name: '绝壁动态跷跷板 II',
    zone: 'pillars',
    type: 'seesaw',
    propTag: 'seesaw_plank',
    position: [-11.4, 128.0, 15.2],
    size: [9.6, 0.55, 2.5],
    rotationY: -0.45,
    seesaw: { length: 9.6, width: 2.5, maxTiltRad: 0.36 },
  },
  {
    id: 'S34',
    index: 34,
    name: '峡谷横风起跳台',
    zone: 'pillars',
    type: 'crosswind',
    propTag: 'cliff_ledge',
    position: [-18.4, 129.6, 9.6],
    size: [6.8, 2.2, 6.6],
    crosswind: { force: [4.4, 0, -2.4], zoneSize: [7.8, 5.5, 7.6] },
  },
  {
    id: 'S35',
    index: 35,
    name: '峡谷飓风上升气流',
    zone: 'pillars',
    type: 'updraft',
    propTag: 'cliff_ledge',
    position: [-20.0, 131.0, 1.2],
    size: [6.8, 2.4, 6.8],
    updraft: { offset: [1.0, 0, -2.2], radius: 3.9, height: 21.0 },
  },
  {
    id: 'S36',
    index: 36,
    name: '云巅朝圣石阶',
    zone: 'pillars',
    type: 'bridge',
    propTag: 'temple_stairs',
    position: [-12.8, 153.8, -11.0],
    size: [4.2, 0.75, 14.5],
    bridgeStart: [-16.4, 149.8, -5.2],
    bridgeEnd: [-9.2, 157.8, -16.8],
    bridgeWidth: 4.2,
  },
  {
    id: 'S37',
    index: 37,
    name: '云巅圣殿前庭',
    zone: 'celestial',
    type: 'static',
    propTag: 'temple_sanctuary',
    position: [-2.4, 158.4, -20.0],
    size: [9.8, 2.8, 8.6],
    checkpoint: { id: 'cp6', label: '云巅圣殿前庭 (158m)' },
  },

  // ===================== ZONE 4: 金色云巅神庙 (158m – 205m+) =====================
  {
    id: 'S38',
    index: 38,
    name: '云巅旋转黄金星盘叶片',
    zone: 'celestial',
    type: 'windmill_walk',
    propTag: 'golden_astrolabe',
    position: [8.8, 159.8, -16.8],
    size: [12.4, 0.55, 2.5],
    windmillWalk: { bladeSpan: 12.4, bladeWidth: 2.5, speed: -0.44 },
  },
  {
    id: 'S39',
    index: 39,
    name: '神庙光菇弹跃台',
    zone: 'celestial',
    type: 'bounce',
    propTag: 'mushroom_isle',
    position: [16.8, 161.4, -8.8],
    size: [6.4, 2.4, 6.4],
    bounce: { power: 19.6, radius: 1.9 },
  },
  {
    id: 'S40',
    index: 40,
    name: '黄金巨摆圣殿桥',
    zone: 'celestial',
    type: 'pendulum',
    propTag: 'temple_sanctuary',
    position: [16.2, 167.8, 1.6],
    size: [6.8, 2.2, 10.6],
    rotationY: -0.15,
    pendulum: { pivotHeight: 6.4, armLength: 5.1, maxAngle: 0.8, speed: 1.58, phase: 2.1 },
  },
  {
    id: 'S41',
    index: 41,
    name: '云海强横风独木桥 II',
    zone: 'celestial',
    type: 'crosswind',
    propTag: 'narrow_log',
    position: [10.4, 169.4, 11.4],
    size: [9.4, 0.55, 1.85],
    rotationY: -0.58,
    crosswind: { force: [-4.2, 0, 2.8], zoneSize: [9.8, 5.5, 5.5] },
  },
  {
    id: 'S42',
    index: 42,
    name: '碎金试炼石板',
    zone: 'celestial',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [2.6, 171.0, 15.8],
    size: [4.8, 1.2, 4.8],
  },
  {
    id: 'S43',
    index: 43,
    name: '升天金色风暴柱',
    zone: 'celestial',
    type: 'updraft',
    propTag: 'temple_sanctuary',
    position: [-5.2, 172.6, 14.0],
    size: [7.2, 2.4, 7.2],
    updraft: { offset: [-1.2, 0, -2.4], radius: 4.1, height: 25.0 },
  },
  {
    id: 'S44',
    index: 44,
    name: '金色圣殿列柱天阶',
    zone: 'celestial',
    type: 'bridge',
    propTag: 'temple_stairs',
    position: [-4.5, 200.6, -4.2],
    size: [5.4, 0.85, 18.2],
    bridgeStart: [-7.8, 196.2, 4.2],
    bridgeEnd: [-1.2, 205.0, -12.6],
    bridgeWidth: 5.4,
  },
  {
    id: 'S45',
    index: 45,
    name: '金色云巅神庙终点',
    zone: 'celestial',
    type: 'static',
    propTag: 'summit_altar',
    position: [0, 205.2, -21.2],
    size: [15.5, 3.2, 15.5],
    checkpoint: { id: 'summit', label: '金色云巅神庙 (205m)', spawnOffset: [0, 1.85, 3.2] },
    isSummit: true,
  },
];

export const CHECKPOINT_LIST = LEVEL_STAGES.filter((s) => s.checkpoint).map((s) => ({
  id: s.checkpoint!.id,
  stageId: s.id,
  label: s.checkpoint!.label,
  altitude: s.position[1],
  spawnPos: [
    s.position[0] + (s.checkpoint!.spawnOffset?.[0] ?? 0),
    s.position[1] + (s.checkpoint!.spawnOffset?.[1] ?? 1.85),
    s.position[2] + (s.checkpoint!.spawnOffset?.[2] ?? 0),
  ] as [number, number, number],
}));
