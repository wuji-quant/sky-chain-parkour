import * as THREE from 'three';
import type { ObstaclePostRuntime } from '../store/gameStore';
import type { PlayerAnimState } from '../network/syncProtocol';
import { PHYSICS } from './constants';
import {
  findNearestNavNode,
  findPlatformPath,
  getCorePlatformNavGraph,
  type NavEdge,
  type NavPathResult,
  pickInterceptGoalId,
  type PlatformNavGraph,
  sampleStageDeckTopY,
} from './platformNavGraph';

export type AIDifficulty = 'standard' | 'pressure' | 'hunter';

export interface AIDifficultyProfile {
  id: AIDifficulty;
  label: string;
  subtitle: string;
  runSpeed: number;
  jumpPauseSec: number;
  replanIntervalSec: number;
  lookaheadHops: number;
  airSpeedMult: number;
}

export const AI_DIFFICULTY_PROFILES: Record<AIDifficulty, AIDifficultyProfile> = {
  standard: {
    id: 'standard',
    label: '标准',
    subtitle: '稳健追击 · 适合熟悉多路径织网',
    runSpeed: 8.15,
    jumpPauseSec: 0.16,
    replanIntervalSec: 0.42,
    lookaheadHops: 0,
    airSpeedMult: 0.96,
  },
  pressure: {
    id: 'pressure',
    label: '压迫',
    subtitle: '高速连跳 · 会走横切近道截击',
    runSpeed: 8.85,
    jumpPauseSec: 0.08,
    replanIntervalSec: 0.24,
    lookaheadHops: 1,
    airSpeedMult: 1.02,
  },
  hunter: {
    id: 'hunter',
    label: '猎手',
    subtitle: '极限压迫 · 预判走位交叉包抄',
    runSpeed: 9.45,
    jumpPauseSec: 0.02,
    replanIntervalSec: 0.14,
    lookaheadHops: 2,
    airSpeedMult: 1.08,
  },
};

export interface ChaserStepOutput {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  grounded: boolean;
  anim: PlayerAnimState;
  landImpactTimer: number;
  jumpLaunchTimer: number;
  justLanded: boolean;
  justJumped: boolean;
  currentStageId: string;
  plannedPathLen: number;
  phase: 'run' | 'pause' | 'jump' | 'pursue';
}

interface ActiveJumpArc {
  edge: NavEdge;
  startX: number;
  startY: number;
  startZ: number;
  endX: number;
  endY: number;
  endZ: number;
  vx: number;
  vy0: number;
  vz: number;
  duration: number;
  elapsed: number;
  gravity: number;
}

/**
 * Real Grounded Platform-NavGraph A* Parkour AI Chaser (`v13`):
 * - Runs physically on solid decks across ALL main spine, left/right wings, shortcuts & dragon cross-weaves!
 * - Executes genuine parabolic jump arcs from platform rims to landing decks (ZERO straight-line wall clipping!)
 * - Dynamically replans via A* whenever the runner cuts across a dragon cross-weave pad.
 * - Uses ONLY restrained out-of-sight safe catch-up reconnect if left > 66m behind (NEVER teleports in front of player!).
 */
export class ChaserAIController {
  private graph: PlatformNavGraph;
  private profile: AIDifficultyProfile;
  private currentStageId = 'S01';
  private pos = new THREE.Vector3(0, PHYSICS.PLAYER_FOOT_OFFSET + 0.02, 0.8);
  private vel = new THREE.Vector3();
  private yaw = Math.PI;
  private phase: 'run' | 'pause' | 'jump' | 'pursue' = 'run';
  private pauseTimer = 0;
  private pendingEdge: NavEdge | null = null;
  private activeJump: ActiveJumpArc | null = null;
  private currentPath: NavPathResult | null = null;
  private replanTimer = 0;
  private landImpactTimer = 0;
  private jumpLaunchTimer = 0;
  private catchupCooldown = 6.0;
  private totalJumpsExecuted = 0;
  private totalReplans = 0;
  private outOfSightCatchups = 0;
  private lastRunnerStageId = '';

  constructor(difficulty: AIDifficulty = 'pressure', graph?: PlatformNavGraph) {
    this.graph = graph ?? getCorePlatformNavGraph();
    this.profile = AI_DIFFICULTY_PROFILES[difficulty];
  }

  public setDifficulty(difficulty: AIDifficulty): void {
    this.profile = AI_DIFFICULTY_PROFILES[difficulty];
  }

  public getDiagnostics() {
    return {
      currentStageId: this.currentStageId,
      phase: this.phase,
      pathRemainingHops: this.currentPath?.edges.length ?? 0,
      totalJumpsExecuted: this.totalJumpsExecuted,
      totalReplans: this.totalReplans,
      outOfSightCatchups: this.outOfSightCatchups,
      pos: [this.pos.x, this.pos.y, this.pos.z] as [number, number, number],
    };
  }

  public reset(startStageId = 'S01', spawnPos?: readonly [number, number, number]): void {
    const node = this.graph.nodes.get(startStageId) ?? this.graph.nodeList[0];
    this.currentStageId = node.id;
    if (spawnPos) {
      this.pos.set(spawnPos[0], spawnPos[1], spawnPos[2]);
    } else {
      this.pos.set(node.center[0], node.center[1] + PHYSICS.PLAYER_FOOT_OFFSET + 0.02, node.center[2] + 0.45);
    }
    this.vel.set(0, 0, 0);
    this.yaw = Math.PI;
    this.phase = 'run';
    this.pauseTimer = 0;
    this.pendingEdge = null;
    this.activeJump = null;
    this.currentPath = null;
    this.replanTimer = 0;
    this.landImpactTimer = 0;
    this.jumpLaunchTimer = 0;
    this.catchupCooldown = 8.0;
    this.totalJumpsExecuted = 0;
    this.totalReplans = 0;
    this.outOfSightCatchups = 0;
    this.lastRunnerStageId = '';
  }

  public update(params: {
    runnerPos: THREE.Vector3;
    runnerVel: THREE.Vector3;
    cameraForwardXZ: { x: number; z: number };
    obstacles: Iterable<ObstaclePostRuntime>;
    frozen: boolean;
    dt: number;
  }): ChaserStepOutput {
    const { runnerPos, runnerVel, cameraForwardXZ, obstacles, frozen, dt } = params;
    let justLanded = false;
    let justJumped = false;

    this.landImpactTimer = Math.max(0, this.landImpactTimer - dt);
    this.jumpLaunchTimer = Math.max(0, this.jumpLaunchTimer - dt);
    this.catchupCooldown = Math.max(0, this.catchupCooldown - dt);

    if (frozen) {
      this.vel.set(0, 0, 0);
      const dx = runnerPos.x - this.pos.x;
      const dz = runnerPos.z - this.pos.z;
      if (Math.hypot(dx, dz) > 0.2) this.yaw = Math.atan2(dx, dz);
      return this.buildOutput(true, 'idle', false, false);
    }

    // 1. Mid-air parabolic jump flight — NEVER cancel mid-air (zero teleporting / zero air-snap!)
    if (this.phase === 'jump' && this.activeJump) {
      const arc = this.activeJump;
      arc.elapsed += dt;
      const t = Math.min(arc.elapsed, arc.duration);
      const x = arc.startX + arc.vx * t;
      const z = arc.startZ + arc.vz * t;
      const y = arc.startY + arc.vy0 * t - 0.5 * arc.gravity * t * t;
      const vy = arc.vy0 - arc.gravity * t;

      this.pos.set(x, y, z);
      this.vel.set(arc.vx, vy, arc.vz);
      if (Math.hypot(arc.vx, arc.vz) > 0.2) {
        this.yaw = Math.atan2(arc.vx, arc.vz);
      }

      if (arc.elapsed >= arc.duration) {
        // Touchdown solidly on destination platform!
        this.pos.set(arc.endX, arc.endY, arc.endZ);
        this.vel.set(arc.vx * 0.45, 0, arc.vz * 0.45);
        this.currentStageId = arc.edge.toId;
        this.activeJump = null;
        this.phase = 'run';
        this.landImpactTimer = 0.22;
        this.replanTimer = 0; // Immediately re-evaluate A* on landing!
        justLanded = true;
        return this.buildOutput(true, 'land', true, false);
      }

      const anim: PlayerAnimState =
        this.jumpLaunchTimer > 0 && vy > 0
          ? 'jump_start'
          : vy > 2.2
            ? 'jump_ascend'
            : vy >= -2.2
              ? 'jump_apex'
              : 'fall';
      return this.buildOutput(false, anim, false, false);
    }

    // 2. Grounded stage tracking & real-time A* replanning
    const runnerNode = findNearestNavNode(this.graph, runnerPos);
    const runnerStageChanged = runnerNode.id !== this.lastRunnerStageId;
    this.lastRunnerStageId = runnerNode.id;

    // Restrained Out-Of-Sight Catch-Up Reconnect:
    // ONLY triggers when left far behind (>66m 3D OR >50m altitude below runner) and strictly BEHIND camera view!
    const distToRunner3D = this.pos.distanceTo(runnerPos);
    const altDeficit = runnerPos.y - this.pos.y;
    if (this.catchupCooldown <= 0 && (distToRunner3D > 66 || altDeficit > 50)) {
      const reconnectNode = this.findOutOfSightReconnectNode(runnerPos, runnerNode.id, cameraForwardXZ);
      if (reconnectNode) {
        this.currentStageId = reconnectNode.id;
        const deckY = sampleStageDeckTopY(reconnectNode.stage, reconnectNode.center[0], reconnectNode.center[2]);
        this.pos.set(reconnectNode.center[0], deckY + PHYSICS.PLAYER_FOOT_OFFSET + 0.02, reconnectNode.center[2]);
        this.vel.set(0, 0, 0);
        this.phase = 'run';
        this.pendingEdge = null;
        this.currentPath = null;
        this.replanTimer = 0;
        this.catchupCooldown = 10.0;
        this.outOfSightCatchups += 1;
      }
    }

    const curNode = this.graph.nodes.get(this.currentStageId) ?? findNearestNavNode(this.graph, this.pos);
    this.currentStageId = curNode.id;

    // 3. Direct Same-Platform Pursuit (when chaser & runner share the exact same deck!)
    const horizDistToRunner = Math.hypot(runnerPos.x - this.pos.x, runnerPos.z - this.pos.z);
    const dyToRunner = Math.abs(runnerPos.y - this.pos.y);
    if (curNode.id === runnerNode.id && dyToRunner < 3.0) {
      this.phase = 'pursue';
      this.steerGroundedToward(
        curNode.stage,
        runnerPos.x,
        runnerPos.z,
        this.profile.runSpeed * 1.03,
        obstacles,
        dt,
        true
      );
      const spd = Math.hypot(this.vel.x, this.vel.z);
      return this.buildOutput(true, spd > 3.6 ? 'run' : spd > 0.35 ? 'walk' : 'idle', false, false);
    }

    // 4. Pre-jump brief anticipation pause
    if (this.phase === 'pause' && this.pendingEdge) {
      this.pauseTimer -= dt;
      this.vel.multiplyScalar(Math.max(0, 1 - dt * 10));
      const dx = this.pendingEdge.landPos[0] - this.pos.x;
      const dz = this.pendingEdge.landPos[2] - this.pos.z;
      if (Math.hypot(dx, dz) > 0.1) this.yaw = Math.atan2(dx, dz);
      if (this.pauseTimer <= 0) {
        this.launchJump(this.pendingEdge);
        this.pendingEdge = null;
        justJumped = true;
        return this.buildOutput(false, 'jump_start', false, true);
      }
      return this.buildOutput(true, 'idle', false, false);
    }

    // 5. Recompute A* path cleanly whenever timer expires, path exhausted, or runner changed platforms!
    this.replanTimer -= dt;
    if (!this.currentPath || this.currentPath.edges.length === 0 || this.replanTimer <= 0 || runnerStageChanged) {
      const useIntercept = horizDistToRunner > 11.5 && this.profile.lookaheadHops > 0;
      const goalId = useIntercept
        ? pickInterceptGoalId(this.graph, runnerNode.id, runnerVel, this.profile.lookaheadHops)
        : runnerNode.id;
      let path = findPlatformPath(this.graph, this.currentStageId, goalId);
      if (!path && goalId !== runnerNode.id) {
        path = findPlatformPath(this.graph, this.currentStageId, runnerNode.id);
      }
      this.currentPath = path;
      this.replanTimer = this.profile.replanIntervalSec;
      this.totalReplans += 1;
    }

    const nextEdge = this.currentPath?.edges[0];
    if (!nextEdge || nextEdge.fromId !== this.currentStageId) {
      // Fallback: pick best neighbor reducing distance to runner (never freezes!)
      let bestE: NavEdge | null = null;
      let bestD = Infinity;
      for (const e of curNode.edges) {
        const nxt = this.graph.nodes.get(e.toId);
        if (!nxt) continue;
        const d = Math.hypot(
          nxt.center[0] - runnerPos.x,
          (nxt.center[1] - (runnerPos.y - PHYSICS.PLAYER_FOOT_OFFSET)) * 1.4,
          nxt.center[2] - runnerPos.z
        );
        if (d < bestD) {
          bestD = d;
          bestE = e;
        }
      }
      if (!bestE) {
        this.vel.set(0, 0, 0);
        return this.buildOutput(true, 'idle', false, false);
      }
      this.currentPath = { nodeIds: [curNode.id, bestE.toId], edges: [bestE], totalCost: bestE.cost };
    }

    const edge = this.currentPath!.edges[0];
    this.phase = 'run';

    // Determine intermediate deck waypoint (e.g., center of cantilever corner or bridge spine) before takeoff rim!
    let targetX = edge.takeoffPos[0];
    let targetZ = edge.takeoffPos[2];
    const distToTakeoff = Math.hypot(targetX - this.pos.x, targetZ - this.pos.z);

    if (curNode.stage.type === 'cantilever_ledge' && distToTakeoff > 2.8) {
      const cornerX = curNode.stage.position[0];
      const cornerZ = curNode.stage.position[2];
      const dCorner = Math.hypot(cornerX - this.pos.x, cornerZ - this.pos.z);
      const cornerToTakeoff = Math.hypot(targetX - cornerX, targetZ - cornerZ);
      if (dCorner > 0.9 && distToTakeoff > cornerToTakeoff + 0.5) {
        targetX = cornerX;
        targetZ = cornerZ;
      }
    } else if (curNode.stage.type === 'sky_slide' && curNode.stage.skySlide && distToTakeoff > 3.2) {
      // Follow curved banked slide segments smoothly so AI never cuts through empty air inside the bend!
      const segs = curNode.stage.skySlide.segments;
      let closestIdx = 0;
      let closestD = Infinity;
      for (let k = 0; k < segs.length; k++) {
        const d = Math.hypot(segs[k].center[0] - this.pos.x, segs[k].center[2] - this.pos.z);
        if (d < closestD) {
          closestD = d;
          closestIdx = k;
        }
      }
      const nextSegIdx = Math.min(segs.length - 1, closestIdx + 1);
      if (nextSegIdx < segs.length - 1) {
        targetX = segs[nextSegIdx].center[0];
        targetZ = segs[nextSegIdx].center[2];
      }
    }

    const speedBonus =
      curNode.stage.type === 'boost_ramp' || curNode.stage.type === 'sky_slide' ? 1.28 : 1.0;
    this.steerGroundedToward(
      curNode.stage,
      targetX,
      targetZ,
      this.profile.runSpeed * speedBonus,
      obstacles,
      dt,
      false
    );

    const newDistToTakeoff = Math.hypot(edge.takeoffPos[0] - this.pos.x, edge.takeoffPos[2] - this.pos.z);
    if (newDistToTakeoff <= 0.62) {
      if (this.profile.jumpPauseSec <= 0.03) {
        this.launchJump(edge);
        justJumped = true;
        return this.buildOutput(false, 'jump_start', false, true);
      } else {
        this.phase = 'pause';
        this.pendingEdge = edge;
        this.pauseTimer = this.profile.jumpPauseSec;
      }
    }

    const hSpd = Math.hypot(this.vel.x, this.vel.z);
    return this.buildOutput(true, hSpd > 3.6 ? 'run' : hSpd > 0.35 ? 'walk' : 'idle', justLanded, justJumped);
  }

  private launchJump(edge: NavEdge): void {
    const startX = this.pos.x;
    const startY = this.pos.y;
    const startZ = this.pos.z;
    const endX = edge.landPos[0];
    const endY = edge.landPos[1] + PHYSICS.PLAYER_FOOT_OFFSET + 0.02;
    const endZ = edge.landPos[2];

    const g = -PHYSICS.GRAVITY; // positive magnitude (~27.2)
    const dy = endY - startY;
    const horizDist = Math.hypot(endX - startX, endZ - startZ);

    // Authentic parabolic apex strictly respecting single-jump / bounce height envelope!
    const apexClearance =
      edge.jumpType === 'bounce'
        ? Math.min(4.8, Math.max(2.1, dy + 1.55))
        : edge.jumpType === 'boost'
          ? Math.min(3.3, Math.max(1.35, dy + 1.05))
          : Math.min(2.85, Math.max(1.0, Math.max(0, dy) + 0.72 + horizDist * 0.06));
    const apexY = Math.max(startY, endY) + Math.max(0.55, apexClearance - Math.max(0, dy));

    const tUp = Math.sqrt((2 * Math.max(0.25, apexY - startY)) / g);
    const tDown = Math.sqrt((2 * Math.max(0.25, apexY - endY)) / g);
    const rawDuration = tUp + tDown;
    const duration = Math.min(1.42, Math.max(0.32, rawDuration / this.profile.airSpeedMult));

    // Recompute exact vy0 matching `(duration, g, dy)` so parabola starts at startY and lands EXACTLY at endY!
    const vy0 = (dy + 0.5 * g * duration * duration) / duration;
    const vx = (endX - startX) / duration;
    const vz = (endZ - startZ) / duration;

    this.activeJump = {
      edge,
      startX,
      startY,
      startZ,
      endX,
      endY,
      endZ,
      vx,
      vy0,
      vz,
      duration,
      elapsed: 0,
      gravity: g,
    };
    this.phase = 'jump';
    this.jumpLaunchTimer = 0.14;
    this.vel.set(vx, vy0, vz);
    if (Math.hypot(vx, vz) > 0.1) this.yaw = Math.atan2(vx, vz);
    this.totalJumpsExecuted += 1;
    if (this.currentPath && this.currentPath.edges[0] === edge) {
      this.currentPath = {
        nodeIds: this.currentPath.nodeIds.slice(1),
        edges: this.currentPath.edges.slice(1),
        totalCost: Math.max(0, this.currentPath.totalCost - edge.cost),
      };
    }
  }

  private steerGroundedToward(
    stage: PlatformNavGraph['nodeList'][number]['stage'],
    tx: number,
    tz: number,
    maxSpeed: number,
    obstacles: Iterable<ObstaclePostRuntime>,
    dt: number,
    clampToPlatform: boolean
  ): void {
    let dx = tx - this.pos.x;
    let dz = tz - this.pos.z;
    const dist = Math.hypot(dx, dz);

    let dirX = dist > 0.05 ? dx / dist : 0;
    let dirZ = dist > 0.05 ? dz / dist : 0;

    // Smoothly steer around solid lantern/arch obstacle posts on checkpoint terraces!
    for (const obs of obstacles) {
      if (Math.abs(obs.y - this.pos.y) > 2.8) continue;
      const ox = this.pos.x - obs.x;
      const oz = this.pos.z - obs.z;
      const d = Math.hypot(ox, oz);
      const safeR = obs.radius + PHYSICS.PLAYER_RADIUS + 0.35;
      if (d < safeR && d > 0.01) {
        const push = (safeR - d) / safeR;
        dirX += (ox / d) * push * 1.8;
        dirZ += (oz / d) * push * 1.8;
      }
    }

    const dLen = Math.hypot(dirX, dirZ);
    if (dLen > 1e-4) {
      dirX /= dLen;
      dirZ /= dLen;
    }

    const desiredSpeed = dist < 0.45 ? maxSpeed * (dist / 0.45) : maxSpeed;
    const targetVx = dirX * desiredSpeed;
    const targetVz = dirZ * desiredSpeed;
    const maxStep = PHYSICS.GROUND_ACCEL * 0.85 * dt;
    const dvx = targetVx - this.vel.x;
    const dvz = targetVz - this.vel.z;
    const dv = Math.hypot(dvx, dvz);
    if (dv <= maxStep) {
      this.vel.x = targetVx;
      this.vel.z = targetVz;
    } else if (dv > 1e-5) {
      this.vel.x += (dvx / dv) * maxStep;
      this.vel.z += (dvz / dv) * maxStep;
    }

    let nx = this.pos.x + this.vel.x * dt;
    let nz = this.pos.z + this.vel.z * dt;

    // During same-platform pursuit, keep AI safely inside circular platform perimeter (never blindly step into void!)
    if (
      clampToPlatform &&
      (stage.type === 'static' || stage.type === 'pillar' || stage.type === 'bounce' || stage.type === 'crumble') &&
      stage.zone !== 'celestial'
    ) {
      const rMax = Math.max(0.4, Math.min(stage.size[0], stage.size[2]) * 0.5 - PHYSICS.PLAYER_RADIUS * 0.7);
      const rx = nx - stage.position[0];
      const rz = nz - stage.position[2];
      const rDist = Math.hypot(rx, rz);
      if (rDist > rMax && rDist > 1e-4) {
        nx = stage.position[0] + (rx / rDist) * rMax;
        nz = stage.position[2] + (rz / rDist) * rMax;
      }
    }

    const deckY = sampleStageDeckTopY(stage, nx, nz);
    const targetY = deckY + PHYSICS.PLAYER_FOOT_OFFSET + 0.02;
    this.vel.y = (targetY - this.pos.y) / Math.max(dt, 0.008);
    this.pos.set(nx, targetY, nz);

    if (Math.hypot(this.vel.x, this.vel.z) > 0.25) {
      this.yaw = Math.atan2(this.vel.x, this.vel.z);
    }
  }

  private findOutOfSightReconnectNode(
    runnerPos: THREE.Vector3,
    runnerNodeId: string,
    camFwdXZ: { x: number; z: number }
  ) {
    const runnerFootY = runnerPos.y - PHYSICS.PLAYER_FOOT_OFFSET;
    let bestNode = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.graph.nodeList.length; i++) {
      const n = this.graph.nodeList[i];
      if (n.stage.type !== 'static' && n.stage.type !== 'pillar') continue;
      if (n.stage.isSummit) continue;
      const dy = runnerFootY - n.center[1];
      if (dy < 14 || dy > 36) continue;
      const dist3D = Math.hypot(
        runnerPos.x - n.center[0],
        runnerFootY - n.center[1],
        runnerPos.z - n.center[2]
      );
      if (dist3D < 26 || dist3D > 44) continue;

      // STRICT Out-Of-Sight Guard: node MUST be behind player's camera forward vector!
      const toX = n.center[0] - runnerPos.x;
      const toZ = n.center[2] - runnerPos.z;
      const toLen = Math.hypot(toX, toZ) || 1;
      const viewDot = (toX / toLen) * camFwdXZ.x + (toZ / toLen) * camFwdXZ.z;
      if (viewDot > -0.15) continue;

      // Must have a real valid path to runner!
      const path = findPlatformPath(this.graph, n.id, runnerNodeId, 450);
      if (!path) continue;

      const score = -Math.abs(dist3D - 33) - viewDot * 18 - path.totalCost * 0.4;
      if (score > bestScore) {
        bestScore = score;
        bestNode = n;
      }
    }
    return bestNode;
  }

  private buildOutput(
    grounded: boolean,
    anim: PlayerAnimState,
    justLanded: boolean,
    justJumped: boolean
  ): ChaserStepOutput {
    return {
      pos: this.pos,
      vel: this.vel,
      yaw: this.yaw,
      grounded,
      anim,
      landImpactTimer: this.landImpactTimer,
      jumpLaunchTimer: this.jumpLaunchTimer,
      justLanded,
      justJumped,
      currentStageId: this.currentStageId,
      plannedPathLen: this.currentPath?.edges.length ?? 0,
      phase: this.phase,
    };
  }
}
