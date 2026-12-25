import { AltitudeZone } from '../physics/constants';

export type StageType = 'static' | 'bridge' | 'moving' | 'spinner' | 'crumble' | 'updraft';

export type ScenicPropTag =
  | 'start_meadow'
  | 'forest_island'
  | 'timber_bridge'
  | 'moss_slab'
  | 'ruin_gate'
  | 'ruin_arch'
  | 'crumble_stone'
  | 'windmill_deck'
  | 'suspension_bridge'
  | 'relic_lift'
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
  /** Top surface center [x, y, z] for flat platforms; for bridges, computed from start/end */
  position: [number, number, number];
  /** Box dimensions [width, thickness, depth] */
  size: [number, number, number];
  /** Optional bridge endpoints (top-surface center at entry & exit) */
  bridgeStart?: [number, number, number];
  bridgeEnd?: [number, number, number];
  bridgeWidth?: number;
  /** Moving platform oscillation offset from position (goes -offset to +offset) */
  moveOffset?: [number, number, number];
  moveSpeed?: number;
  movePhase?: number;
  /** Rotating sweeper bar mounted above platform */
  spinner?: {
    length: number;
    thickness: number;
    heightOffset: number;
    speed: number; // rad/s
  };
  /** Updraft wind column rising from platform */
  updraft?: {
    offset: [number, number, number]; // local offset from position
    radius: number;
    height: number;
  };
  /** Optional checkpoint shrine placed on this platform */
  checkpoint?: {
    id: string;
    label: string;
    spawnOffset?: [number, number, number];
  };
  /** Marks final summit platform */
  isSummit?: boolean;
  /** Whitebox phase color */
  color: string;
}

/**
 * 34 progressively ascending platforms & mechanics from 0m to 154.2m (1 unit = 1 real meter).
 * Spirals gracefully upward around the starting vista so the 154m Golden Cloud Temple is always visible overhead.
 */
export const LEVEL_STAGES: LevelStage[] = [
  // ===================== ZONE 1: 云海浮岛林间 (0m – 50m) =====================
  {
    id: 'S01',
    index: 1,
    name: '起始草坪浮岛',
    zone: 'forest',
    type: 'static',
    propTag: 'start_meadow',
    position: [0, 0, 0],
    size: [14, 3.2, 14],
    checkpoint: { id: 'start', label: '起始草坪浮岛 (0m)', spawnOffset: [0, 1.6, 1.2] },
    color: '#5fa85a',
  },
  {
    id: 'S02',
    index: 2,
    name: '苔石起跳台',
    zone: 'forest',
    type: 'static',
    propTag: 'forest_island',
    position: [0, 1.5, -10.2],
    size: [6.2, 2.2, 5.4],
    color: '#67b261',
  },
  {
    id: 'S03',
    index: 3,
    name: '青松林阶',
    zone: 'forest',
    type: 'static',
    propTag: 'forest_island',
    position: [5.6, 3.1, -13.8],
    size: [6.0, 2.4, 5.6],
    color: '#6bb864',
  },
  {
    id: 'S04',
    index: 4,
    name: '双岩林坡',
    zone: 'forest',
    type: 'static',
    propTag: 'forest_island',
    position: [12.4, 4.7, -12.8],
    size: [6.0, 2.4, 5.8],
    color: '#60aa5c',
  },
  {
    id: 'S05',
    index: 5,
    name: '林间原木斜桥',
    zone: 'forest',
    type: 'bridge',
    propTag: 'timber_bridge',
    position: [16.8, 8.1, -4.2],
    size: [3.8, 0.7, 14.5],
    bridgeStart: [14.8, 4.9, -10.2],
    bridgeEnd: [18.8, 11.4, 2.8],
    bridgeWidth: 3.8,
    color: '#a97448',
  },
  {
    id: 'S06',
    index: 6,
    name: '林冠空地浮岛',
    zone: 'forest',
    type: 'static',
    propTag: 'forest_island',
    position: [19.0, 11.8, 6.8],
    size: [7.6, 2.6, 7.2],
    color: '#67b261',
  },
  {
    id: 'S07',
    index: 7,
    name: '林雾往返石板',
    zone: 'forest',
    type: 'moving',
    propTag: 'moss_slab',
    position: [11.6, 13.4, 12.6],
    size: [5.4, 1.4, 5.0],
    moveOffset: [4.2, 0, -2.2],
    moveSpeed: 0.55,
    movePhase: 0,
    color: '#4fa3b8',
  },
  {
    id: 'S08',
    index: 8,
    name: '松风观景台',
    zone: 'forest',
    type: 'static',
    propTag: 'forest_island',
    position: [2.2, 15.0, 16.2],
    size: [7.6, 2.6, 6.8],
    checkpoint: { id: 'cp1', label: '松风观景台 (15m)' },
    color: '#70be67',
  },
  {
    id: 'S09',
    index: 9,
    name: '林间上升气流柱',
    zone: 'forest',
    type: 'updraft',
    propTag: 'forest_island',
    position: [-5.8, 16.5, 14.8],
    size: [6.4, 2.2, 6.4],
    updraft: {
      offset: [-2.0, 0, -1.6],
      radius: 3.6,
      height: 18.0,
    },
    color: '#46c8b7',
  },
  {
    id: 'S10',
    index: 10,
    name: '云缘松崖',
    zone: 'forest',
    type: 'static',
    propTag: 'forest_island',
    position: [-13.0, 32.5, 9.6],
    size: [8.4, 2.8, 8.2],
    color: '#68b263',
  },
  {
    id: 'S11',
    index: 11,
    name: '古根斜栈道',
    zone: 'forest',
    type: 'bridge',
    propTag: 'timber_bridge',
    position: [-16.2, 36.3, -2.0],
    size: [3.8, 0.7, 15.5],
    bridgeStart: [-15.2, 32.6, 5.6],
    bridgeEnd: [-17.2, 40.0, -9.4],
    bridgeWidth: 3.8,
    color: '#9e6b43',
  },
  {
    id: 'S12',
    index: 12,
    name: '林冠升降浮石',
    zone: 'forest',
    type: 'moving',
    propTag: 'relic_lift',
    position: [-15.4, 44.5, -14.4],
    size: [5.8, 1.5, 5.8],
    moveOffset: [0, 4.4, 0],
    moveSpeed: 0.52,
    movePhase: -Math.PI / 2,
    color: '#4b9cb8',
  },
  {
    id: 'S13',
    index: 13,
    name: '遗迹石门露台',
    zone: 'forest',
    type: 'static',
    propTag: 'ruin_gate',
    position: [-8.2, 49.0, -18.2],
    size: [9.4, 2.8, 8.4],
    checkpoint: { id: 'cp2', label: '遗迹石门露台 (49m)' },
    color: '#9c927d',
  },

  // ===================== ZONE 2: 空中石质遗迹 (50m – 110m) =====================
  {
    id: 'S14',
    index: 14,
    name: '断壁拱门残道',
    zone: 'ruins',
    type: 'static',
    propTag: 'ruin_arch',
    position: [1.0, 50.6, -19.2],
    size: [7.4, 2.4, 5.8],
    color: '#a89a82',
  },
  {
    id: 'S15',
    index: 15,
    name: '危石跳台 I',
    zone: 'ruins',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [8.4, 52.2, -17.2],
    size: [4.8, 1.2, 4.8],
    color: '#c96f53',
  },
  {
    id: 'S16',
    index: 16,
    name: '危石跳台 II',
    zone: 'ruins',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [14.2, 53.8, -12.4],
    size: [4.8, 1.2, 4.8],
    color: '#c96f53',
  },
  {
    id: 'S17',
    index: 17,
    name: '风车横杆石台 I',
    zone: 'ruins',
    type: 'spinner',
    propTag: 'windmill_deck',
    position: [18.4, 55.4, -4.6],
    size: [8.8, 2.4, 8.8],
    spinner: {
      length: 8.4,
      thickness: 0.42,
      heightOffset: 0.68,
      speed: 0.72,
    },
    color: '#d49a4a',
  },
  {
    id: 'S18',
    index: 18,
    name: '空中悬索木栈桥',
    zone: 'ruins',
    type: 'bridge',
    propTag: 'suspension_bridge',
    position: [16.8, 59.4, 7.2],
    size: [3.6, 0.7, 15.6],
    bridgeStart: [18.4, 55.5, -0.3],
    bridgeEnd: [15.0, 63.4, 14.8],
    bridgeWidth: 3.6,
    color: '#9c6c46',
  },
  {
    id: 'S19',
    index: 19,
    name: '钟摆移动石板',
    zone: 'ruins',
    type: 'moving',
    propTag: 'relic_lift',
    position: [7.2, 68.5, 18.2],
    size: [5.6, 1.5, 5.2],
    moveOffset: [4.4, -4.6, -1.6],
    moveSpeed: 0.46,
    movePhase: 0,
    color: '#4e9bb5',
  },
  {
    id: 'S20',
    index: 20,
    name: '古渠哨塔平台',
    zone: 'ruins',
    type: 'static',
    propTag: 'ruin_arch',
    position: [-3.8, 73.5, 19.2],
    size: [8.8, 2.6, 7.8],
    checkpoint: { id: 'cp3', label: '古渠哨塔平台 (73m)' },
    color: '#a89a82',
  },
  {
    id: 'S21',
    index: 21,
    name: '双翼风车扫杆台',
    zone: 'ruins',
    type: 'spinner',
    propTag: 'windmill_deck',
    position: [-13.2, 75.0, 14.8],
    size: [8.8, 2.4, 8.8],
    spinner: {
      length: 8.6,
      thickness: 0.44,
      heightOffset: 0.70,
      speed: -0.88,
    },
    color: '#d49a4a',
  },
  {
    id: 'S22',
    index: 22,
    name: '裂纹碉楼碎石台',
    zone: 'ruins',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [-19.0, 76.5, 7.2],
    size: [4.8, 1.2, 4.8],
    color: '#c96f53',
  },
  {
    id: 'S23',
    index: 23,
    name: '遗迹强气流风柱',
    zone: 'ruins',
    type: 'updraft',
    propTag: 'ruin_arch',
    position: [-20.0, 78.0, -1.2],
    size: [6.8, 2.4, 6.8],
    updraft: {
      offset: [1.2, 0, -2.2],
      radius: 3.7,
      height: 20.0,
    },
    color: '#46c8b7',
  },
  {
    id: 'S24',
    index: 24,
    name: '云中回廊平台',
    zone: 'ruins',
    type: 'static',
    propTag: 'ruin_arch',
    position: [-14.2, 96.0, -11.0],
    size: [8.4, 2.6, 8.4],
    color: '#ab9c85',
  },
  {
    id: 'S25',
    index: 25,
    name: '遗迹垂直升空石板',
    zone: 'ruins',
    type: 'moving',
    propTag: 'relic_lift',
    position: [-6.4, 102.5, -16.2],
    size: [6.0, 1.6, 6.0],
    moveOffset: [0, 6.6, 0],
    moveSpeed: 0.42,
    movePhase: -Math.PI / 2,
    color: '#4e9bb5',
  },
  {
    id: 'S26',
    index: 26,
    name: '云巅圣殿入口台',
    zone: 'ruins',
    type: 'static',
    propTag: 'ruin_gate',
    position: [2.4, 109.5, -17.4],
    size: [9.6, 2.8, 8.6],
    checkpoint: { id: 'cp4', label: '云巅圣殿入口台 (109m)' },
    color: '#c9b07a',
  },

  // ===================== ZONE 3: 金色云巅神庙 (110m – 154m+) =====================
  {
    id: 'S27',
    index: 27,
    name: '黄金朝圣石阶',
    zone: 'temple',
    type: 'bridge',
    propTag: 'temple_stairs',
    position: [11.8, 113.6, -9.8],
    size: [4.4, 0.8, 15.8],
    bridgeStart: [7.0, 109.6, -15.8],
    bridgeEnd: [16.2, 117.6, -3.6],
    bridgeWidth: 4.4,
    color: '#ddb458',
  },
  {
    id: 'S28',
    index: 28,
    name: '暮光碎金石板',
    zone: 'temple',
    type: 'crumble',
    propTag: 'crumble_stone',
    position: [15.8, 118.4, 2.8],
    size: [5.0, 1.2, 5.0],
    color: '#d97a4a',
  },
  {
    id: 'S29',
    index: 29,
    name: '金色星盘旋转台',
    zone: 'temple',
    type: 'spinner',
    propTag: 'golden_astrolabe',
    position: [11.0, 120.0, 11.2],
    size: [8.8, 2.4, 8.8],
    spinner: {
      length: 8.4,
      thickness: 0.44,
      heightOffset: 0.70,
      speed: 0.94,
    },
    color: '#e5b953',
  },
  {
    id: 'S30',
    index: 30,
    name: '光环渡空石板',
    zone: 'temple',
    type: 'moving',
    propTag: 'relic_lift',
    position: [2.0, 125.0, 14.8],
    size: [5.6, 1.5, 5.4],
    moveOffset: [4.2, -4.4, -1.2],
    moveSpeed: 0.44,
    movePhase: 0,
    color: '#63b7cf',
  },
  {
    id: 'S31',
    index: 31,
    name: '云海圣坛观景台',
    zone: 'temple',
    type: 'static',
    propTag: 'temple_sanctuary',
    position: [-9.2, 129.6, 13.4],
    size: [8.8, 2.6, 8.2],
    checkpoint: { id: 'cp5', label: '云海圣坛观景台 (129m)' },
    color: '#e8c468',
  },
  {
    id: 'S32',
    index: 32,
    name: '升天金风气流柱',
    zone: 'temple',
    type: 'updraft',
    propTag: 'temple_sanctuary',
    position: [-13.2, 131.0, 5.4],
    size: [6.8, 2.4, 6.8],
    updraft: {
      offset: [1.8, 0, -2.4],
      radius: 3.9,
      height: 18.5,
    },
    color: '#6ce0d0',
  },
  {
    id: 'S33',
    index: 33,
    name: '圣殿列柱天阶',
    zone: 'temple',
    type: 'bridge',
    propTag: 'temple_stairs',
    position: [-5.0, 150.5, -8.0],
    size: [5.2, 0.9, 13.8],
    bridgeStart: [-8.6, 147.0, -2.2],
    bridgeEnd: [-1.2, 154.0, -13.6],
    bridgeWidth: 5.2,
    color: '#ecc662',
  },
  {
    id: 'S34',
    index: 34,
    name: '金色云巅神庙终点',
    zone: 'temple',
    type: 'static',
    propTag: 'summit_altar',
    position: [0, 154.2, -21.8],
    size: [14.5, 3.2, 14.5],
    checkpoint: { id: 'summit', label: '金色云巅神庙 (154m)', spawnOffset: [0, 1.8, 2.0] },
    isSummit: true,
    color: '#ffd966',
  },
];

export const CHECKPOINT_LIST = LEVEL_STAGES.filter((s) => s.checkpoint).map((s) => ({
  id: s.checkpoint!.id,
  stageId: s.id,
  label: s.checkpoint!.label,
  altitude: s.position[1],
  spawnPos: [
    s.position[0] + (s.checkpoint!.spawnOffset?.[0] ?? 0),
    s.position[1] + (s.checkpoint!.spawnOffset?.[1] ?? 1.6),
    s.position[2] + (s.checkpoint!.spawnOffset?.[2] ?? 0),
  ] as [number, number, number],
}));
