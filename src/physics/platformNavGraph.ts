import {
  CROSS_WEAVE_LINKS,
  getStageEntryPoint,
  getStageExitPoint,
  LEVEL_STAGES,
  type LevelStage,
  MAIN_SPINE_STAGES,
  sampleTrueColliderSurface,
  SHORTCUT_BRANCHES,
  WING_BRANCHES,
} from '../level/levelData.ts';
import { PHYSICS } from './constants.ts';
import { computeBallisticReachAtDy } from './slopePhysics.ts';

export type NavJumpType = 'single' | 'bounce' | 'boost';

export interface NavEdge {
  fromId: string;
  toId: string;
  takeoffPos: [number, number, number];
  landPos: [number, number, number];
  edgeGap: number;
  dy: number;
  jumpType: NavJumpType;
  flightTime: number;
  cost: number;
}

export interface NavNode {
  id: string;
  stage: LevelStage;
  center: [number, number, number];
  walkWaypoints: [number, number, number][];
  edges: NavEdge[];
  inDegree: number;
}

export interface PlatformNavGraph {
  nodes: Map<string, NavNode>;
  nodeList: NavNode[];
  edgeCount: number;
}

export interface NavPathResult {
  nodeIds: string[];
  edges: NavEdge[];
  totalCost: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function buildWalkWaypoints(stage: LevelStage): [number, number, number][] {
  if (stage.type === 'bridge' && stage.bridgeStart && stage.bridgeEnd) {
    return [[...stage.bridgeStart], [...stage.bridgeEnd]];
  }
  if ((stage.type === 'broken_bridge' || stage.type === 'narrow_beam') && stage.spanStart && stage.spanEnd) {
    return [[...stage.spanStart], [...stage.spanEnd]];
  }
  if (stage.type === 'boost_ramp' && stage.boostRamp) {
    return [[...stage.boostRamp.start], [...stage.boostRamp.end]];
  }
  if (stage.type === 'cantilever_ledge' && stage.cantilever) {
    return [[...stage.cantilever.entryPoint], [...stage.position], [...stage.cantilever.exitPoint]];
  }
  if (stage.type === 'sky_slide' && stage.skySlide) {
    return [
      [...stage.skySlide.entryPoint],
      ...stage.skySlide.segments.map((seg) => [...seg.center] as [number, number, number]),
      [...stage.skySlide.exitPoint],
    ];
  }
  if (stage.type === 'ruin_gauntlet' && stage.ruinGauntlet) {
    return [[...stage.ruinGauntlet.entryPoint], [...stage.position], [...stage.ruinGauntlet.exitPoint]];
  }
  return [[...stage.position]];
}

/**
 * Tuck an edge point slightly inward toward the platform's interior spine/center so
 * the AI chaser takes off and lands solidly on walkable deck surface (never hanging over air!).
 */
function tuckPointInsideStage(
  stage: LevelStage,
  px: number,
  py: number,
  pz: number,
  inset: number
): [number, number, number] {
  let refX = stage.position[0];
  let refZ = stage.position[2];
  if (stage.type === 'bridge' && stage.bridgeStart && stage.bridgeEnd) {
    refX = (stage.bridgeStart[0] + stage.bridgeEnd[0]) * 0.5;
    refZ = (stage.bridgeStart[2] + stage.bridgeEnd[2]) * 0.5;
  } else if (stage.type === 'boost_ramp' && stage.boostRamp) {
    refX = (stage.boostRamp.start[0] + stage.boostRamp.end[0]) * 0.5;
    refZ = (stage.boostRamp.start[2] + stage.boostRamp.end[2]) * 0.5;
  } else if (stage.type === 'cantilever_ledge' && stage.cantilever) {
    refX = stage.position[0];
    refZ = stage.position[2];
  }
  const dx = refX - px;
  const dz = refZ - pz;
  const dist = Math.hypot(dx, dz);
  if (dist <= 0.05) return [round2(px), round2(py), round2(pz)];
  const step = Math.min(inset, dist * 0.45);
  return [round2(px + (dx / dist) * step), round2(py), round2(pz + (dz / dist) * step)];
}

function sampleStageJumpSurfaces(stage: LevelStage): { pts: [number, number][]; topY: number; isExitEnd: boolean }[] {
  if (
    stage.type === 'bridge' ||
    stage.type === 'boost_ramp' ||
    stage.type === 'sky_slide' ||
    stage.type === 'cantilever_ledge'
  ) {
    const en = sampleTrueColliderSurface(stage, 'entry');
    const ex = sampleTrueColliderSurface(stage, 'exit');
    return [
      { pts: en.pts, topY: en.topY, isExitEnd: false },
      { pts: ex.pts, topY: ex.topY, isExitEnd: true },
    ];
  }
  const s = sampleTrueColliderSurface(stage, 'exit');
  return [{ pts: s.pts, topY: s.topY, isExitEnd: true }];
}

const _reachCache = new Map<string, ReturnType<typeof computeBallisticReachAtDy>>();
function cachedBallisticReach(dy: number, launchVy: number, runSpeed: number) {
  const key = `${Math.round(dy * 20)}|${Math.round(launchVy * 10)}|${Math.round(runSpeed * 10)}`;
  let res = _reachCache.get(key);
  if (!res) {
    res = computeBallisticReachAtDy(dy, launchVy, runSpeed, false);
    _reachCache.set(key, res);
  }
  return res;
}

function evaluateDirectedEdge(
  fromStage: LevelStage,
  toStage: LevelStage,
  fromSurfs: { pts: [number, number][]; topY: number; isExitEnd: boolean }[],
  toSurfs: { pts: [number, number][]; topY: number; isExitEnd: boolean }[],
  allowGenerousMargin = false
): NavEdge | null {
  let best: NavEdge | null = null;

  for (const fs of fromSurfs) {
    for (const ts of toSurfs) {
      const dy = ts.topY - fs.topY;
      const isBounce = fromStage.type === 'bounce' && fromStage.bounce;
      const isBoost =
        fs.isExitEnd &&
        ((fromStage.type === 'boost_ramp' && fromStage.boostRamp) ||
          (fromStage.type === 'sky_slide' && fromStage.skySlide));

      const maxUpDy = isBounce ? 5.25 : isBoost ? 3.45 : 2.65;
      if (dy > maxUpDy || dy < -7.5) continue;

      let bestDist = Infinity;
      let bestAx = 0;
      let bestAz = 0;
      let bestBx = 0;
      let bestBz = 0;

      for (let i = 0; i < fs.pts.length; i++) {
        const [ax, az] = fs.pts[i];
        for (let j = 0; j < ts.pts.length; j++) {
          const [bx, bz] = ts.pts[j];
          const d = Math.hypot(ax - bx, az - bz);
          if (d < bestDist) {
            bestDist = d;
            bestAx = ax;
            bestAz = az;
            bestBx = bx;
            bestBz = bz;
          }
        }
      }

      if (bestDist > 9.5) continue;

      let launchVy: number = PHYSICS.JUMP_VELOCITY;
      let runSpeed: number = PHYSICS.RUN_SPEED;
      let jumpType: NavJumpType = 'single';
      if (isBounce && fromStage.bounce) {
        launchVy = fromStage.bounce.power;
        jumpType = 'bounce';
      } else if (isBoost && fromStage.boostRamp) {
        launchVy = PHYSICS.JUMP_VELOCITY + fromStage.boostRamp.launchBonusVy;
        runSpeed = PHYSICS.RUN_SPEED * fromStage.boostRamp.speedMult;
        jumpType = 'boost';
      } else if (isBoost && fromStage.skySlide) {
        launchVy = PHYSICS.JUMP_VELOCITY + fromStage.skySlide.launchBonusVy;
        runSpeed = PHYSICS.RUN_SPEED * fromStage.skySlide.speedMult;
        jumpType = 'boost';
      }

      const reach = cachedBallisticReach(dy, launchVy, runSpeed);
      const ratioCap = allowGenerousMargin ? 0.92 : dy < -1.0 ? 0.80 : 0.86;
      if (!reach.reachable || bestDist > reach.maxHorizDist * ratioCap) continue;
      // Avoid giant blind cliff drops across unrelated vertical layers
      if (dy < -2.2 && bestDist > 6.2) continue;

      const takeoffPos = tuckPointInsideStage(fromStage, bestAx, fs.topY, bestAz, 0.24);
      const landPos = tuckPointInsideStage(toStage, bestBx, ts.topY, bestBz, 0.34);

      const jumpHoriz = Math.hypot(landPos[0] - takeoffPos[0], landPos[2] - takeoffPos[2]);
      const g = -PHYSICS.GRAVITY;
      const apexH = jumpType === 'bounce' ? Math.max(2.2, dy + 1.4) : Math.max(1.05, Math.max(0, dy) + 0.85);
      const tUp = Math.sqrt((2 * apexH) / g);
      const tDown = Math.sqrt((2 * Math.max(0.15, apexH - dy)) / g);
      const flightTime = Math.min(1.4, Math.max(0.32, tUp + tDown));

      const traverseDist = Math.hypot(
        fromStage.position[0] - takeoffPos[0],
        fromStage.position[2] - takeoffPos[2]
      );
      const spanLen =
        fromStage.type === 'bridge' || fromStage.type === 'sky_slide'
          ? fromStage.size[2] * 0.72
          : traverseDist;
      const cost = spanLen / PHYSICS.RUN_SPEED + flightTime + jumpHoriz * 0.015 + 0.08;

      if (!best || cost < best.cost) {
        best = {
          fromId: fromStage.id,
          toId: toStage.id,
          takeoffPos,
          landPos,
          edgeGap: round2(bestDist),
          dy: round2(dy),
          jumpType,
          flightTime: round2(flightTime),
          cost: round2(cost),
        };
      }
    }
  }

  return best;
}

/**
 * Automatically builds the complete reachable directed Platform Navigation Graph (Platform NavGraph)
 * covering ALL main spine stages, left/right parallel wings, dragon cross-weave stepping pads,
 * shortcuts, and opportunistic inter-branch jumps!
 */
export function buildPlatformNavGraph(stages: readonly LevelStage[] = LEVEL_STAGES): PlatformNavGraph {
  const nodes = new Map<string, NavNode>();
  const surfsCache = new Map<string, { pts: [number, number][]; topY: number; isExitEnd: boolean }[]>();

  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    nodes.set(s.id, {
      id: s.id,
      stage: s,
      center: [...s.position],
      walkWaypoints: buildWalkWaypoints(s),
      edges: [],
      inDegree: 0,
    });
    surfsCache.set(s.id, sampleStageJumpSurfaces(s));
  }

  const edgeKeys = new Set<string>();
  let edgeCount = 0;

  const tryAddEdge = (fromId: string, toId: string, allowGenerous = false) => {
    if (fromId === toId) return;
    const key = `${fromId}->${toId}`;
    if (edgeKeys.has(key)) return;
    const a = nodes.get(fromId);
    const b = nodes.get(toId);
    if (!a || !b) return;
    const edge = evaluateDirectedEdge(
      a.stage,
      b.stage,
      surfsCache.get(fromId)!,
      surfsCache.get(toId)!,
      allowGenerous
    );
    if (!edge) return;
    edgeKeys.add(key);
    a.edges.push(edge);
    b.inDegree += 1;
    edgeCount += 1;
  };

  // 1. Structural chains first (main spine, parallel wings, cross-weaves, shortcuts)
  for (let i = 0; i < MAIN_SPINE_STAGES.length - 1; i++) {
    tryAddEdge(MAIN_SPINE_STAGES[i].id, MAIN_SPINE_STAGES[i + 1].id, true);
    tryAddEdge(MAIN_SPINE_STAGES[i + 1].id, MAIN_SPINE_STAGES[i].id, false);
  }
  for (const w of WING_BRANCHES) {
    const chain = [w.forkStageId, ...w.stageIds, w.rejoinStageId];
    for (let i = 0; i < chain.length - 1; i++) {
      tryAddEdge(chain[i], chain[i + 1], true);
      tryAddEdge(chain[i + 1], chain[i], false);
    }
  }
  for (const xw of CROSS_WEAVE_LINKS) {
    const chain = [xw.fromStageId, ...xw.stageIds, xw.toStageId];
    for (let i = 0; i < chain.length - 1; i++) {
      tryAddEdge(chain[i], chain[i + 1], true);
      tryAddEdge(chain[i + 1], chain[i], true);
    }
  }
  for (const sc of SHORTCUT_BRANCHES) {
    const chain = [sc.forkStageId, ...sc.stageIds, sc.rejoinStageId];
    for (let i = 0; i < chain.length - 1; i++) {
      tryAddEdge(chain[i], chain[i + 1], true);
    }
  }

  // 2. Spatial bucket discovery pass: discovers all additional natural single-jump & flank links!
  const BUCKET_H = 6.0;
  const buckets = new Map<number, LevelStage[]>();
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    const bIdx = Math.floor(s.position[1] / BUCKET_H);
    const list = buckets.get(bIdx);
    if (list) list.push(s);
    else buckets.set(bIdx, [s]);
  }

  for (let i = 0; i < stages.length; i++) {
    const a = stages[i];
    const baseBucket = Math.floor(a.position[1] / BUCKET_H);
    const aExit = getStageExitPoint(a);
    for (let db = -2; db <= 2; db++) {
      const bucket = buckets.get(baseBucket + db);
      if (!bucket) continue;
      for (let j = 0; j < bucket.length; j++) {
        const b = bucket[j];
        if (a.id === b.id) continue;
        const bEntry = getStageEntryPoint(b);
        const hDist = Math.hypot(aExit[0] - bEntry[0], aExit[2] - bEntry[2]);
        const cDist = Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
        if (Math.min(hDist, cDist) > 19.5) continue;
        tryAddEdge(a.id, b.id, false);
      }
    }
  }

  return {
    nodes,
    nodeList: Array.from(nodes.values()),
    edgeCount,
  };
}

// Fast binary min-heap for A* search (<0.3ms on 830+ nodes!)
interface HeapItem {
  id: string;
  f: number;
}

class MinHeap {
  private items: HeapItem[] = [];
  get size(): number {
    return this.items.length;
  }
  push(item: HeapItem): void {
    this.items.push(item);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].f <= this.items[idx].f) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[idx];
      this.items[idx] = tmp;
      idx = parent;
    }
  }
  pop(): HeapItem | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      let idx = 0;
      const n = this.items.length;
      while (true) {
        const left = (idx << 1) + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < n && this.items[left].f < this.items[smallest].f) smallest = left;
        if (right < n && this.items[right].f < this.items[smallest].f) smallest = right;
        if (smallest === idx) break;
        const tmp = this.items[smallest];
        this.items[smallest] = this.items[idx];
        this.items[idx] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

/**
 * Admissible 3D A* Shortest-Time Parkour Pathfinding on PlatformNavGraph.
 */
export function findPlatformPath(
  graph: PlatformNavGraph,
  startId: string,
  goalId: string,
  maxExpanded = 1800
): NavPathResult | null {
  const startNode = graph.nodes.get(startId);
  const goalNode = graph.nodes.get(goalId);
  if (!startNode || !goalNode) return null;
  if (startId === goalId) {
    return { nodeIds: [startId], edges: [], totalCost: 0 };
  }

  const gx = goalNode.center[0];
  const gy = goalNode.center[1];
  const gz = goalNode.center[2];
  const heuristic = (node: NavNode) => {
    const dx = node.center[0] - gx;
    const dy = (node.center[1] - gy) * 1.12;
    const dz = node.center[2] - gz;
    return Math.hypot(dx, dy, dz) / (PHYSICS.RUN_SPEED * 1.15);
  };

  const gScore = new Map<string, number>();
  const cameFromEdge = new Map<string, NavEdge>();
  const closed = new Set<string>();
  const open = new MinHeap();

  gScore.set(startId, 0);
  open.push({ id: startId, f: heuristic(startNode) });

  let expanded = 0;
  while (open.size > 0 && expanded < maxExpanded) {
    const cur = open.pop()!;
    if (closed.has(cur.id)) continue;
    closed.add(cur.id);
    expanded++;

    if (cur.id === goalId) {
      const edges: NavEdge[] = [];
      const nodeIds: string[] = [goalId];
      let walk = goalId;
      while (walk !== startId) {
        const e = cameFromEdge.get(walk);
        if (!e) break;
        edges.push(e);
        nodeIds.push(e.fromId);
        walk = e.fromId;
      }
      edges.reverse();
      nodeIds.reverse();
      return { nodeIds, edges, totalCost: gScore.get(goalId) ?? 0 };
    }

    const node = graph.nodes.get(cur.id)!;
    const curG = gScore.get(cur.id) ?? Infinity;
    for (let i = 0; i < node.edges.length; i++) {
      const e = node.edges[i];
      if (closed.has(e.toId)) continue;
      const nextNode = graph.nodes.get(e.toId);
      if (!nextNode) continue;
      const tentativeG = curG + e.cost;
      if (tentativeG < (gScore.get(e.toId) ?? Infinity)) {
        gScore.set(e.toId, tentativeG);
        cameFromEdge.set(e.toId, e);
        open.push({ id: e.toId, f: tentativeG + heuristic(nextNode) });
      }
    }
  }

  return null;
}

/**
 * Finds the exact walkable platform stage matching a world position `(x, y, z)` (foot Y = `y - footOffset`).
 */
export function findNearestNavNode(
  graph: PlatformNavGraph,
  pos: { x: number; y: number; z: number },
  footOffset: number = PHYSICS.PLAYER_FOOT_OFFSET
): NavNode {
  const footY = pos.y - footOffset;
  let bestNode = graph.nodeList[0];
  let bestScore = Infinity;

  for (let i = 0; i < graph.nodeList.length; i++) {
    const node = graph.nodeList[i];
    const s = node.stage;
    const dy = footY - s.position[1];
    // Quick vertical window reject for distant altitudes
    if (Math.abs(dy) > 14) continue;

    let minHoriz = Math.hypot(pos.x - s.position[0], pos.z - s.position[2]);
    let effectiveY = s.position[1];

    if (s.type === 'bridge' && s.bridgeStart && s.bridgeEnd) {
      const res = closestPointOnSegmentXZ(
        pos.x,
        pos.z,
        s.bridgeStart[0],
        s.bridgeStart[1],
        s.bridgeStart[2],
        s.bridgeEnd[0],
        s.bridgeEnd[1],
        s.bridgeEnd[2]
      );
      minHoriz = res.dist;
      effectiveY = res.y;
    } else if (s.type === 'boost_ramp' && s.boostRamp) {
      const res = closestPointOnSegmentXZ(
        pos.x,
        pos.z,
        s.boostRamp.start[0],
        s.boostRamp.start[1],
        s.boostRamp.start[2],
        s.boostRamp.end[0],
        s.boostRamp.end[1],
        s.boostRamp.end[2]
      );
      minHoriz = res.dist;
      effectiveY = res.y;
    } else if ((s.type === 'broken_bridge' || s.type === 'narrow_beam') && s.spanStart && s.spanEnd) {
      const res = closestPointOnSegmentXZ(
        pos.x,
        pos.z,
        s.spanStart[0],
        s.spanStart[1],
        s.spanStart[2],
        s.spanEnd[0],
        s.spanEnd[1],
        s.spanEnd[2]
      );
      minHoriz = res.dist;
      effectiveY = res.y;
    } else if (s.type === 'sky_slide' && s.skySlide) {
      const res = closestPointOnSegmentXZ(
        pos.x,
        pos.z,
        s.skySlide.entryPoint[0],
        s.skySlide.entryPoint[1],
        s.skySlide.entryPoint[2],
        s.skySlide.exitPoint[0],
        s.skySlide.exitPoint[1],
        s.skySlide.exitPoint[2]
      );
      minHoriz = res.dist;
      effectiveY = res.y;
    }

    const halfFoot = Math.max(s.size[0], s.size[2]) * 0.5;
    const outside = Math.max(0, minHoriz - halfFoot);
    const vErr = Math.abs(footY - effectiveY);
    const score = outside * 2.2 + vErr * 1.9 + minHoriz * 0.15;
    if (score < bestScore) {
      bestScore = score;
      bestNode = node;
    }
  }

  // Fallback global 3D scan if player is far in mid-air or below start
  if (bestScore === Infinity) {
    for (let i = 0; i < graph.nodeList.length; i++) {
      const node = graph.nodeList[i];
      const d = Math.hypot(
        pos.x - node.center[0],
        (footY - node.center[1]) * 1.4,
        pos.z - node.center[2]
      );
      if (d < bestScore) {
        bestScore = d;
        bestNode = node;
      }
    }
  }

  return bestNode;
}

function closestPointOnSegmentXZ(
  px: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number
): { dist: number; t: number; y: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq > 1e-5 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq)) : 0;
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return { dist: Math.hypot(px - cx, pz - cz), t, y: ay + (by - ay) * t };
}

/**
 * Evaluates exact walkable deck top Y at world `(x, z)` for any static stage type
 * (flat plateau, inclined bridge, boost ramp, banked sky slide, cantilever, ruin gauntlet).
 */
export function sampleStageDeckTopY(stage: LevelStage, x: number, z: number): number {
  if (stage.type === 'bridge' && stage.bridgeStart && stage.bridgeEnd) {
    return closestPointOnSegmentXZ(
      x,
      z,
      stage.bridgeStart[0],
      stage.bridgeStart[1],
      stage.bridgeStart[2],
      stage.bridgeEnd[0],
      stage.bridgeEnd[1],
      stage.bridgeEnd[2]
    ).y;
  }
  if (stage.type === 'boost_ramp' && stage.boostRamp) {
    return closestPointOnSegmentXZ(
      x,
      z,
      stage.boostRamp.start[0],
      stage.boostRamp.start[1],
      stage.boostRamp.start[2],
      stage.boostRamp.end[0],
      stage.boostRamp.end[1],
      stage.boostRamp.end[2]
    ).y;
  }
  if (stage.type === 'sky_slide' && stage.skySlide) {
    const segs = stage.skySlide.segments;
    let bestD = Infinity;
    let bestY = stage.position[1];
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const d = Math.hypot(x - seg.center[0], z - seg.center[2]);
      if (d < bestD) {
        bestD = d;
        bestY = seg.center[1];
      }
    }
    return bestY;
  }
  return stage.position[1];
}

/**
 * Predicts 1..lookaheadHops ahead along the runner's current movement vector so high-tier
 * AI chasers (`压迫` / `猎手`) take cross-weave shortcuts to intercept the runner!
 */
export function pickInterceptGoalId(
  graph: PlatformNavGraph,
  runnerNodeId: string,
  runnerVel: { x: number; y: number; z: number },
  lookaheadHops: number
): string {
  if (lookaheadHops <= 0) return runnerNodeId;
  let curId = runnerNodeId;
  const spd = Math.hypot(runnerVel.x, runnerVel.z);
  const vx = spd > 0.6 ? runnerVel.x / spd : 0;
  const vz = spd > 0.6 ? runnerVel.z / spd : 0;

  for (let hop = 0; hop < lookaheadHops; hop++) {
    const node = graph.nodes.get(curId);
    if (!node || node.edges.length === 0) break;
    let bestNext: string | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < node.edges.length; i++) {
      const e = node.edges[i];
      const nxt = graph.nodes.get(e.toId);
      if (!nxt) continue;
      const dx = nxt.center[0] - node.center[0];
      const dz = nxt.center[2] - node.center[2];
      const d = Math.hypot(dx, dz) || 1;
      const align = spd > 0.6 ? (dx / d) * vx + (dz / d) * vz : 0;
      const climbBias = e.dy > 0 ? 0.55 : -0.35;
      const sc = align * 1.4 + climbBias;
      if (sc > bestScore) {
        bestScore = sc;
        bestNext = e.toId;
      }
    }
    if (!bestNext || bestNext === curId) break;
    curId = bestNext;
  }
  return curId;
}

/**
 * Graph connectivity audit helper for `scripts/verify_level.mjs`:
 * Computes BFS reachability from `startId` and reverse reachability to `summitId`.
 */
export function auditNavGraphConnectivity(
  graph: PlatformNavGraph,
  startId = 'S01',
  summitId?: string
): {
  totalNodes: number;
  totalEdges: number;
  reachableFromStart: number;
  canReachSummit: number;
  unreachableIds: string[];
  deadEndIds: string[];
} {
  const actualSummitId =
    summitId ?? graph.nodeList.find((n) => n.stage.isSummit)?.id ?? graph.nodeList[graph.nodeList.length - 1].id;

  // Forward BFS from start
  const visitedFwd = new Set<string>();
  const qFwd: string[] = [startId];
  visitedFwd.add(startId);
  while (qFwd.length > 0) {
    const cur = qFwd.shift()!;
    const node = graph.nodes.get(cur);
    if (!node) continue;
    for (const e of node.edges) {
      if (!visitedFwd.has(e.toId)) {
        visitedFwd.add(e.toId);
        qFwd.push(e.toId);
      }
    }
  }

  // Reverse BFS from summit
  const revAdj = new Map<string, string[]>();
  for (const n of graph.nodeList) {
    for (const e of n.edges) {
      const arr = revAdj.get(e.toId);
      if (arr) arr.push(e.fromId);
      else revAdj.set(e.toId, [e.fromId]);
    }
  }
  const visitedRev = new Set<string>();
  const qRev: string[] = [actualSummitId];
  visitedRev.add(actualSummitId);
  while (qRev.length > 0) {
    const cur = qRev.shift()!;
    const parents = revAdj.get(cur);
    if (!parents) continue;
    for (const p of parents) {
      if (!visitedRev.has(p)) {
        visitedRev.add(p);
        qRev.push(p);
      }
    }
  }

  const unreachableIds: string[] = [];
  const deadEndIds: string[] = [];
  for (const n of graph.nodeList) {
    if (!visitedFwd.has(n.id)) unreachableIds.push(n.id);
    if (!visitedRev.has(n.id)) deadEndIds.push(n.id);
  }

  return {
    totalNodes: graph.nodeList.length,
    totalEdges: graph.edgeCount,
    reachableFromStart: visitedFwd.size,
    canReachSummit: visitedRev.size,
    unreachableIds,
    deadEndIds,
  };
}

let _cachedCoreNavGraph: PlatformNavGraph | null = null;
export function getCorePlatformNavGraph(): PlatformNavGraph {
  if (!_cachedCoreNavGraph) {
    _cachedCoreNavGraph = buildPlatformNavGraph(LEVEL_STAGES);
  }
  return _cachedCoreNavGraph;
}
