import {calibrate, auditFlights} from './flights.mjs';
import {checkMeshes} from './audit_geometry.mjs';
import {clearance,checkSpawnCeilings} from './clearance.mjs';
import {writeFileSync} from 'node:fs';

import {
  CHASE_SPAWN_PRESETS,
  CROSS_WEAVE_LINKS,
  LEVEL_STAGES,
  MAIN_SPINE_STAGES,
  SHORTCUT_BRANCHES,
  SUMMIT_ALTITUDE_ACTUAL,
  WING_BRANCHES,
  generateEndlessChunkMeta,
  getStageEntryPoint,
  getStageExitPoint,
  measureTrueColliderTransition,
} from '../src/level/levelData.ts';
import { PHYSICS } from '../src/physics/constants.ts';
import { computeBallisticReachAtDy } from '../src/physics/jumpEnvelope.ts';
import {
  auditNavGraphConnectivity,
  buildPlatformNavGraph,
  findPlatformPath,
} from '../src/physics/platformNavGraph.ts';
import {
  computePartySpawnPositions,
  getCheckpointObstacles,
  getObstacleClearance,
  getPlatformEdgeMargin,
  MIN_SPAWN_PEER_SEPARATION,
} from '../src/physics/spawnSafety.ts';

const jumps=[];
// STRICT v13 TRUE-3D-COLLIDER Multi-Path Dragon-Web, Equal-Difficulty, NavGraph Connectivity & Co-Op Chain Validator
// - Validates Main Spine + ALL 24 Core Parallel Wings + ALL 69 Bidirectional Dragon Cross-Weaves + ALL 4 Shortcuts + 14 Endless Multi-Path Chunks and a circuit repeat!
// - Verifies equal-difficulty parity across Left / Center / Right paths (~65%-78% conservative single-jump parabola ratio)!
// - Hard-asserts ZERO moving/swinging/flipping/launch_pad/wind-tube platforms (=== 0)!
// - Audits ALL checkpoints (13 core + 14 endless) AND all 3 Chase Lead Spawn Presets (20m/30m/40m) for obstacle-free clearance!
// - Hard-asserts 100% Platform NavGraph connectivity (0 unreachable nodes, 0 dead-end orphan nodes)!

const endlessMetas = Array.from({ length: process.argv.includes("--base") || process.argv.includes("--calibrate") ? 14 : 24 }, (_, idx) => generateEndlessChunkMeta(idx + 1)).filter(Boolean);
const endlessMainAll = endlessMetas.flatMap((m) => m.mainStages);
const endlessAll = endlessMetas.flatMap((m) => m.stages);
const mainPlusEndless = [...MAIN_SPINE_STAGES, ...endlessMainAll];
const allStages = [...LEVEL_STAGES, ...endlessAll];
checkMeshes(allStages);
const stageById = new Map(allStages.map((s) => [s.id, s]));

if(stageById.size!==allStages.length) throw Error('Duplicate stage ID in endless circuit');
for (const chunk of endlessMetas) {
 if(chunk.mainStages.some(stage=>stageById.get(stage.id)!==stage)) throw Error('Detached endless stage');
 for(const link of chunk.crossLinks) {
  for(const id of [link.fromStageId,...link.stageIds,link.toStageId])if(!stageById.has(id))throw Error('Missing crossing '+id);
 }
}
const coreLeftCount = LEVEL_STAGES.filter((s) => s.branch === 'left').length;
const coreRightCount = LEVEL_STAGES.filter((s) => s.branch === 'right').length;
const coreCrossCount = LEVEL_STAGES.filter((s) => s.branch === 'cross').length;
const coreShortcutCount = LEVEL_STAGES.filter((s) => s.branch === 'shortcut').length;

console.log(
  `Loaded v13 Core=${LEVEL_STAGES.length} stages [main=${MAIN_SPINE_STAGES.length}, left=${coreLeftCount} (${WING_BRANCHES.filter((w) => w.side === 'left').length} wings), ` +
    `right=${coreRightCount} (${WING_BRANCHES.filter((w) => w.side === 'right').length} wings), cross=${coreCrossCount} (${CROSS_WEAVE_LINKS.length} links), ` +
    `shortcut=${coreShortcutCount} (${SHORTCUT_BRANCHES.length} branches)] + Endless=${endlessAll.length} stages (reaching ${endlessMainAll[endlessMainAll.length - 1].position[1].toFixed(1)}m).`
);

if (MAIN_SPINE_STAGES.length < 110) {
  console.error(`FAIL: Expected >= 110 main spine stages, got ${MAIN_SPINE_STAGES.length}`);
  process.exit(1);
}
if (WING_BRANCHES.length < 20) {
  console.error(`FAIL: Expected >= 20 parallel equal-difficulty wings, got ${WING_BRANCHES.length}`);
  process.exit(1);
}
if (CROSS_WEAVE_LINKS.length < 24) {
  console.error(`FAIL: Expected >= 24 dragon cross-weave links, got ${CROSS_WEAVE_LINKS.length}`);
  process.exit(1);
}
if (SHORTCUT_BRANCHES.length < 4) {
  console.error(`FAIL: Expected >= 4 Risk-Reward shortcut branches, got ${SHORTCUT_BRANCHES.length}`);
  process.exit(1);
}

// 1. Hard-assert ZERO moving/swinging/drifting/flipping/rotating/seesaw/crosswind/launch_pad/ring/wind-tube stages!
const FORBIDDEN_TYPES = new Set([
  'moving',
  'moving_v',
  'moving_h',
  'pendulum',
  'pendulum_platform',
  'sky_barge',
  'flip_bridge',
  'celestial_gear',
  'windmill_walk',
  'seesaw',
  'crosswind',
  'launch_pad',
  'boost_ring_chain',
  'wind_cannon',
  'updraft',
]);
const ALLOWED_STATIC_TYPES = new Set([
  'static',
  'pillar',
  'bridge',
  'crumble',
  'bounce',
  'boost_ramp',
  'broken_bridge',
  'narrow_beam',
  'cantilever_ledge',
  'sky_slide',
  'ruin_gauntlet',
]);
const forbiddenStages = allStages.filter((s) => FORBIDDEN_TYPES.has(s.type) || !ALLOWED_STATIC_TYPES.has(s.type));
if (forbiddenStages.length > 0) {
  console.error(
    `FAIL: Found ${forbiddenStages.length} forbidden moving/launch_pad/clutter stages (must be 0): ${forbiddenStages.map((s) => `${s.id}(${s.type})`).join(', ')}`
  );
  process.exit(1);
}

// 2. Assert exact circular footprint parity (w === d) on rounded CylinderCollider plateaus
for (const s of allStages) {
  if (
    (s.type === 'static' && s.zone !== 'celestial') ||
    s.type === 'bounce' ||
    s.type === 'crumble' ||
    s.type === 'pillar'
  ) {
    if (Math.abs(s.size[0] - s.size[2]) > 0.01) {
      console.error(
        `FAIL: Rounded stage ${s.id} (${s.name}) has non-circular footprint ${s.size[0]}x${s.size[2]}`
      );
      process.exit(1);
    }
  }
}

if (SUMMIT_ALTITUDE_ACTUAL < 640 || SUMMIT_ALTITUDE_ACTUAL > 920) {
  console.error(`FAIL: Core summit altitude ${SUMMIT_ALTITUDE_ACTUAL.toFixed(1)}m out of [640, 920]m range`);
  process.exit(1);
}

let failures = 0;
let maxObservedGap = 0;
let sumObservedGap = 0;
let countObservedGap = 0;
let minRegularGap = Infinity;
let maxObservedRegularDy = 0;
let max3DChainDist = 0;
let plungeCount = 0;

function makeBucket() {
  return { ratioSum: 0, ratioCount: 0, ratioMin: Infinity, ratioMax: 0, gapSum: 0, gapCount: 0, turns: [] };
}
const branchBuckets = {
  main: makeBucket(),
  left: makeBucket(),
  right: makeBucket(),
  cross: makeBucket(),
  shortcut: makeBucket(),
  endless: makeBucket(),
};

const incoming = new Map();
function verifyTransition(cur, next, contextLabel, bucketKey, previous) {
  const { trueEdgeGap: edgeGap, trueDy: dy } = measureTrueColliderTransition(cur, next);
  const dist3D = Math.hypot(edgeGap, dy);
  if (dist3D > max3DChainDist) max3DChainDist = dist3D;

  if (cur.type === 'bridge' && cur.bridgeStart && cur.bridgeEnd) {
    const bHoriz = Math.hypot(cur.bridgeEnd[0] - cur.bridgeStart[0], cur.bridgeEnd[2] - cur.bridgeStart[2]);
    const bDy = cur.bridgeEnd[1] - cur.bridgeStart[1];
    const slopeDeg = (Math.atan2(bDy, bHoriz) * 180) / Math.PI;
    if (slopeDeg > 31) {
      console.error(`FAIL [${contextLabel}]: Bridge ${cur.id} slope too steep: ${slopeDeg.toFixed(1)}°`);
      failures++;
    }
  }

  if (cur.type === 'boost_ramp' && cur.boostRamp) {
    if (cur.boostRamp.pitchDeg > 28) {
      console.error(`FAIL [${contextLabel}]: BoostRamp ${cur.id} pitch too steep: ${cur.boostRamp.pitchDeg}°`);
      failures++;
    }
  }

  if (dy < -1.0) {
    plungeCount++;
    if (dy < -4.0) {
      console.error(`FAIL [${contextLabel}]: Dive plunge ${cur.id} -> ${next.id} too deep: dy=${dy.toFixed(2)}m`);
      failures++;
    }
  }

  const isShortcut = contextLabel.startsWith('SHORTCUT:');
  const isCross = contextLabel.startsWith('CROSS:');
  const isEndless = contextLabel.startsWith('ENDLESS');
  const isLateOrEndless = isEndless || cur.index > 92 || next.index > 92;
  const isHighSkill =
    isShortcut ||
    (isLateOrEndless &&
      (next.type === 'pillar' ||
        next.type === 'crumble' ||
        next.type === 'narrow_beam' ||
        next.type === 'broken_bridge' ||
        cur.type === 'pillar' ||
        cur.type === 'crumble' ||
        cur.type === 'narrow_beam'));

  let launchVy = PHYSICS.JUMP_VELOCITY;
  let runSpeed = PHYSICS.RUN_SPEED;
  const maxRatioLimit = isHighSkill ? 0.85 : 0.80;
  const max3DChainCap = isShortcut || isCross ? 5.90 : 5.88;

  if (cur.type === 'bounce' && cur.bounce) {
    launchVy = cur.bounce.power;
  } else if (cur.type === 'sky_slide' && cur.skySlide) {
    launchVy = PHYSICS.JUMP_VELOCITY + cur.skySlide.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * cur.skySlide.speedMult;
  } else if (cur.type === 'boost_ramp' && cur.boostRamp) {
    launchVy = PHYSICS.JUMP_VELOCITY + cur.boostRamp.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * cur.boostRamp.speedMult;
  }

  const singleBallistic = computeBallisticReachAtDy(dy, launchVy, runSpeed, false);
  const safeMaxHoriz = singleBallistic.maxHorizDist * maxRatioLimit;

  const unboostedBallistic =
    cur.type === 'sky_slide' || cur.type === 'boost_ramp'
      ? computeBallisticReachAtDy(dy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false)
      : null;

  jumps.push([cur,next,Math.min(safeMaxHoriz, Math.sqrt(max3DChainCap**2-dy**2),
    unboostedBallistic ? unboostedBallistic.maxHorizDist*.845 : Infinity),previous??incoming.get(cur),bucketKey]);
  if(!incoming.has(next)) incoming.set(next,cur);
  if (cur.type !== 'bounce' && cur.type !== 'boost_ramp' && cur.type !== 'sky_slide' && dy > maxObservedRegularDy) {
    maxObservedRegularDy = dy;
  }
  if (edgeGap > maxObservedGap) maxObservedGap = edgeGap;
  sumObservedGap += edgeGap;
  countObservedGap++;
  if (cur.type !== 'bounce' && dy >= 0 && edgeGap < minRegularGap) {
    minRegularGap = edgeGap;
  }

  const bkt = branchBuckets[bucketKey];
  if (bkt) {
    bkt.gapSum += edgeGap;
    bkt.gapCount += 1;
    if (cur.type !== 'bounce' && dy >= 0) {
      const refBallistic = unboostedBallistic ?? singleBallistic;
      if (refBallistic.maxHorizDist > 0.1) {
        const ratio = edgeGap / refBallistic.maxHorizDist;
        bkt.ratioSum += ratio;
        bkt.ratioCount += 1;
        if (ratio < bkt.ratioMin) bkt.ratioMin = ratio;
        if (ratio > bkt.ratioMax) bkt.ratioMax = ratio;
      }
    }
  }

  if (!singleBallistic.reachable) {
    console.error(
      `FAIL [${contextLabel}] (True 3D Single-Jump): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): dy=${dy.toFixed(2)}m exceeds peak ${singleBallistic.peakY.toFixed(2)}m!`
    );
    failures++;
  } else if (edgeGap > safeMaxHoriz) {
    console.error(
      `FAIL [${contextLabel}] (True 3D Single-Jump <=${Math.round(maxRatioLimit * 100)}%): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): trueEdgeGap=${edgeGap.toFixed(2)}m > safeMax=${safeMaxHoriz.toFixed(2)}m (max=${singleBallistic.maxHorizDist.toFixed(2)}m at dy=${dy.toFixed(2)}m)`
    );
    failures++;
  } else if (
    unboostedBallistic &&
    (!unboostedBallistic.reachable || edgeGap > unboostedBallistic.maxHorizDist * 0.845)
  ) {
    console.error(
      `FAIL [${contextLabel}] (True 3D Unboosted <=84.5%): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): trueEdgeGap=${edgeGap.toFixed(2)}m > 84.5% unboosted ${(unboostedBallistic.maxHorizDist * 0.845).toFixed(2)}m at dy=${dy.toFixed(2)}m`
    );
    failures++;
  } else if (dist3D > max3DChainCap) {
    console.error(
      `FAIL [${contextLabel}] (Co-Op Chain Safety <=${max3DChainCap}m): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): 3D edgeDist=${dist3D.toFixed(2)}m (gap=${edgeGap.toFixed(2)}m, dy=${dy.toFixed(2)}m)`
    );
    failures++;
  }
}

function recordChainTurnAngles(chain, outArr) {
  let prevVec = null;
  for (let i = 0; i < chain.length - 1; i++) {
    const ex = getStageExitPoint(chain[i]);
    const en = getStageEntryPoint(chain[i + 1]);
    const vx = en[0] - ex[0];
    const vz = en[2] - ex[2];
    const mag = Math.hypot(vx, vz);
    if (mag > 0.5) {
      const ux = vx / mag;
      const uz = vz / mag;
      if (prevVec) {
        const dot = Math.max(-1, Math.min(1, prevVec[0] * ux + prevVec[1] * uz));
        outArr.push((Math.acos(dot) * 180) / Math.PI);
      }
      prevVec = [ux, uz];
    }
  }
}

// 3. Validate Main Spine + Endless Main Spine
let maxConsecStraight = 0;
let curConsecStraight = 0;
let prevMainVec = null;
for (let i = 0; i < mainPlusEndless.length - 1; i++) {
  const cur = mainPlusEndless[i];
  const next = mainPlusEndless[i + 1];
  const isMain = i < MAIN_SPINE_STAGES.length - 1;
  verifyTransition(cur, next, isMain ? 'MAIN' : 'ENDLESS_MAIN', isMain ? 'main' : 'endless');

  const ex = getStageExitPoint(cur);
  const en = getStageEntryPoint(next);
  const vx = en[0] - ex[0];
  const vz = en[2] - ex[2];
  const mag = Math.hypot(vx, vz);
  if (mag > 0.5) {
    const ux = vx / mag;
    const uz = vz / mag;
    if (prevMainVec) {
      const dot = Math.max(-1, Math.min(1, prevMainVec[0] * ux + prevMainVec[1] * uz));
      const turnDeg = (Math.acos(dot) * 180) / Math.PI;
      if (isMain) {
        branchBuckets.main.turns.push(turnDeg);
        if (turnDeg < 30) {
          curConsecStraight++;
          if (curConsecStraight > maxConsecStraight) maxConsecStraight = curConsecStraight;
        } else {
          curConsecStraight = 0;
        }
      } else {
        branchBuckets.endless.turns.push(turnDeg);
      }
    }
    prevMainVec = [ux, uz];
  }
}

// 4. Validate ALL 24 Core Parallel Wings (Left & Right) + ALL Endless Parallel Wings!
for (const w of WING_BRANCHES) {
  const fork = stageById.get(w.forkStageId);
  const rejoin = stageById.get(w.rejoinStageId);
  if (!fork || !rejoin) {
    console.error(`FAIL: Wing ${w.id} missing fork or rejoin stage!`);
    failures++;
    continue;
  }
  const chain = [fork, ...w.stageIds.map((id) => stageById.get(id)).filter(Boolean), rejoin];
  for (let k = 0; k < chain.length - 1; k++) {
    verifyTransition(chain[k], chain[k + 1], `WING:${w.id}`, w.side,chain[k-1]);
  }
  recordChainTurnAngles(chain, branchBuckets[w.side].turns);
}

for (const em of endlessMetas) {
  if (em.wingDef) {
    const w = em.wingDef;
    const fork = stageById.get(w.forkStageId);
    const rejoin = stageById.get(w.rejoinStageId);
    if (fork && rejoin) {
      const chain = [fork, ...w.stageIds.map((id) => stageById.get(id)).filter(Boolean), rejoin];
      for (let k = 0; k < chain.length - 1; k++) {
        verifyTransition(chain[k], chain[k + 1], `ENDLESS_WING:${w.id}`, 'endless',chain[k-1]);
      }
    }
  }
  for (const xw of em.crossLinks) {
    const a = stageById.get(xw.fromStageId);
    const b = stageById.get(xw.toStageId);
    if (a && b) {
      const chain = [a, ...xw.stageIds.map((id) => stageById.get(id)).filter(Boolean), b];
      for (let k = 0; k < chain.length - 1; k++) {
        verifyTransition(chain[k], chain[k + 1], `ENDLESS_CROSS:${xw.id}`, 'endless',chain[k-1]);
        verifyTransition(chain[k + 1], chain[k], `ENDLESS_CROSS_REV:${xw.id}`, 'endless',chain[k+2]);
      }
    }
  }
}

// 5. Validate ALL 60 Core Dragon Cross-Weave Links BIDIRECTIONALLY!
for (const xw of CROSS_WEAVE_LINKS) {
  const a = stageById.get(xw.fromStageId);
  const b = stageById.get(xw.toStageId);
  if (!a || !b) {
    console.error(`FAIL: Cross-Weave ${xw.id} missing endpoint stage!`);
    failures++;
    continue;
  }
  const chain = [a, ...xw.stageIds.map((id) => stageById.get(id)).filter(Boolean), b];
  for (let k = 0; k < chain.length - 1; k++) {
    verifyTransition(chain[k], chain[k + 1], `CROSS:${xw.id}`, 'cross',chain[k-1]);
    verifyTransition(chain[k + 1], chain[k], `CROSS:${xw.id}:REV`, 'cross',chain[k+2]);
  }
}

// 6. Validate ALL 4 Risk-Reward Shortcuts end-to-end strictly under TRUE 3D Single-Jump/Bounce!
for (const sc of SHORTCUT_BRANCHES) {
  const fork = stageById.get(sc.forkStageId);
  const rejoin = stageById.get(sc.rejoinStageId);
  if (!fork || !rejoin) {
    console.error(`FAIL: Shortcut ${sc.id} missing fork or rejoin stage!`);
    failures++;
    continue;
  }
  const chain = [fork, ...sc.stageIds.map((id) => stageById.get(id)).filter(Boolean), rejoin];
  for (let k = 0; k < chain.length - 1; k++) {
    verifyTransition(chain[k], chain[k + 1], `SHORTCUT:${sc.id}`, 'shortcut',chain[k-1]);
  }
}

// 7. Per-module climb-wall thickness & walkable footprint audit
for (const s of allStages) {
  const minGrabWallH = s.type === 'pillar' ? 1.56 : s.size[1];
  const minFootprint =
    s.type === 'bridge'
      ? (s.bridgeWidth ?? s.size[0])
      : s.type === 'boost_ramp' && s.boostRamp
        ? s.boostRamp.width
        : s.type === 'sky_slide' && s.skySlide
          ? s.skySlide.width
          : s.type === 'cantilever_ledge' && s.cantilever
            ? s.cantilever.wingWidth
            : Math.min(s.size[0], s.size[2]);

  if (minGrabWallH < 0.7) {
    console.error(`FAIL (Mantle Audit): ${s.id}(${s.type}) wall thickness ${minGrabWallH}m < 0.70m`);
    failures++;
  }
  const minAllowedWidth = s.type === 'narrow_beam' ? 1.38 : 1.5;
  if (minFootprint < minAllowedWidth) {
    console.error(`FAIL (Footprint Audit): ${s.id}(${s.type}) walkable width ${minFootprint}m < ${minAllowedWidth}m`);
    failures++;
  }
}

// Validate platform volumes and held-jump paths including reverse crossings.
const solve = process.argv.includes('--calibrate');
const offsets=solve?calibrate(allStages,jumps):{};
const {errors,plans}=clearance(allStages,jumps);
errors.push(...auditFlights(jumps,plans));
if(solve && !errors.length && !failures){
  writeFileSync('src/level/courseOffsets.ts','export const courseOffsets: Record<string,[number,number]> = '+JSON.stringify(offsets).replaceAll('],','],\n')+';\n');
  console.log('Saved offsets. Run verify:level to validate the calibrated course.');
  process.exit(0);
}
const spatialOverlaps=errors.length;
if(errors.length){console.error(errors.slice(0,20));failures+=errors.length}
console.log(`2.4m clearance: ${jumps.length} directed jumps, ${errors.length} conflicts`);

// 9. Full Checkpoint (13 core + 14 endless) AND 3 Chase Lead Spawn Presets Clearance Audit!
const checkSpawn = checkSpawnCeilings(allStages);
const allCheckpoints = allStages.filter((s) => s.checkpoint);
let spawnAuditSlots = 0;
let worstObsMargin = Infinity;
let worstEdgeMargin = Infinity;
let worstPeerSep = Infinity;
let worstSpawnChainDist = 0;

for (const cpStage of allCheckpoints) {
  const spec = {
    id: cpStage.id,
    zone: cpStage.zone,
    position: cpStage.position,
    size: cpStage.size,
    propTag: cpStage.propTag,
    isSummit: cpStage.isSummit,
    hasCheckpoint: true,
    spawnOffset: cpStage.checkpoint?.spawnOffset,
  };
  const obstacles = getCheckpointObstacles(spec);
  for (let partySize = 1; partySize <= PHYSICS.MAX_PARTY_SIZE; partySize++) {
    const slots = computePartySpawnPositions(spec, partySize);
    for (let i = 0; i < slots.length; i++) {
      spawnAuditSlots++;
      const s = slots[i];
      checkSpawn(cpStage,s);
      const edgeM = getPlatformEdgeMargin(spec, s.x, s.z);
      if (edgeM < worstEdgeMargin) worstEdgeMargin = edgeM;
      if (edgeM < 0.24) {
        console.error(`FAIL (Spawn Edge): ${cpStage.checkpoint.id}(n=${partySize},slot=${i}) edgeMargin=${edgeM.toFixed(3)}m`);
        failures++;
      }
      for (const obs of obstacles) {
        const om = getObstacleClearance(obs, s.x, s.z);
        if (om < worstObsMargin) worstObsMargin = om;
        if (om < 0.12) {
          console.error(`FAIL (Spawn Obstacle): ${cpStage.checkpoint.id}(n=${partySize},slot=${i}) overlaps ${obs.label} margin=${om.toFixed(3)}m`);
          failures++;
        }
      }
      for (let j = i + 1; j < slots.length; j++) {
        const sep = Math.hypot(s.x - slots[j].x, s.z - slots[j].z);
        if (sep < worstPeerSep) worstPeerSep = sep;
        if (sep < PHYSICS.PLAYER_RADIUS * 2.4) {
          console.error(`FAIL (Spawn Overlap): ${cpStage.checkpoint.id}(n=${partySize}) sep=${sep.toFixed(3)}m`);
          failures++;
        }
      }
      if (i > 0) {
        const linkDist = Math.hypot(s.x - slots[i - 1].x, s.z - slots[i - 1].z);
        if (linkDist > worstSpawnChainDist) worstSpawnChainDist = linkDist;
        if (linkDist > PHYSICS.CHAIN_REST_LENGTH - 0.4) {
          console.error(`FAIL (Spawn Chain Tension): ${cpStage.checkpoint.id}(n=${partySize}) link=${linkDist.toFixed(2)}m`);
          failures++;
        }
      }
    }
  }
}

for (const [leadKey, preset] of Object.entries(CHASE_SPAWN_PRESETS)) {
  const st = stageById.get(preset.stageId);
  if (!st) {
    console.error(`FAIL (Chase Spawn): Lead ${leadKey}m stage ${preset.stageId} not found!`);
    failures++;
    continue;
  }
  const spec = {
    id: st.id,
    zone: st.zone,
    position: st.position,
    size: st.size,
    propTag: st.propTag,
    isSummit: st.isSummit,
    hasCheckpoint: Boolean(st.checkpoint),
    spawnOffset: st.checkpoint?.spawnOffset,
  };
  for (let count = 1; count <= 4; count++) {
    const slots = computePartySpawnPositions(spec, count);
    for (const [i, slot] of slots.entries()) {
      for (const other of slots.slice(i + 1)) {
        if (Math.hypot(other.x - slot.x, other.z - slot.z) < PHYSICS.PLAYER_RADIUS * 2.4)
          throw Error('Packed chase spawn ' + st.id);
      }
      checkSpawn(st, slot);
      const edgeM = getPlatformEdgeMargin(spec, slot.x, slot.z);
      const obsList = getCheckpointObstacles(spec);
      let minObs = Infinity;
      for (const obs of obsList) minObs = Math.min(minObs, getObstacleClearance(obs, slot.x, slot.z));
      if (edgeM < 0.24 || minObs < 0.12) {
        console.error(
          `FAIL (Chase Spawn Clearance): Lead ${leadKey}m (${st.id}) edgeM=${edgeM.toFixed(3)}m, minObs=${minObs.toFixed(3)}m`
        );
        failures++;
      }
    }
  }
}

// 10. Full AI Platform NavGraph Connectivity & Zero-Orphan Hard Assertion!
const navGraph = buildPlatformNavGraph(LEVEL_STAGES);
const navAudit = auditNavGraphConnectivity(navGraph, 'S01');
const summitStage = MAIN_SPINE_STAGES.find((s) => s.isSummit);

if (navAudit.unreachableIds.length > 0) {
  console.error(`FAIL (NavGraph): ${navAudit.unreachableIds.length} stages unreachable from S01: ${navAudit.unreachableIds.slice(0, 10).join(', ')}`);
  failures++;
}
if (navAudit.deadEndIds.length > 0) {
  console.error(`FAIL (NavGraph): ${navAudit.deadEndIds.length} dead-end stages cannot reach Summit: ${navAudit.deadEndIds.slice(0, 10).join(', ')}`);
  failures++;
}
for (const [leadKey, preset] of Object.entries(CHASE_SPAWN_PRESETS)) {
  const pFromStart = findPlatformPath(navGraph, 'S01', preset.stageId);
  const pToSummit = findPlatformPath(navGraph, preset.stageId, summitStage.id);
  if (!pFromStart || !pToSummit) {
    console.error(`FAIL (NavGraph Chase Preset ${leadKey}m): fromStart=${Boolean(pFromStart)}, toSummit=${Boolean(pToSummit)}`);
    failures++;
  }
}

// 11. Equal-Difficulty Parity Report & Assertions across Left / Main / Right!
const summarizeBucket = (name, b) => {
  const avgRatio = b.ratioSum / Math.max(1, b.ratioCount);
  const avgGap = b.gapSum / Math.max(1, b.gapCount);
  const ge45 = b.turns.filter((d) => d >= 45).length;
  const turnAvg = b.turns.reduce((a, c) => a + c, 0) / Math.max(1, b.turns.length);
  const pct45 = b.turns.length > 0 ? (ge45 / b.turns.length) * 100 : 0;
  console.log(
    `  - ${name.padEnd(10)}: hops=${String(b.gapCount).padStart(3)} | avgGap=${avgGap.toFixed(2)}m | ` +
      `singleJumpRatio avg=${(avgRatio * 100).toFixed(1)}% (${(b.ratioMin * 100).toFixed(1)}%..${(b.ratioMax * 100).toFixed(1)}%)` +
      (b.turns.length > 0 ? ` | turns avg=${turnAvg.toFixed(1)}°, >=45°=${pct45.toFixed(1)}%` : '')
  );
  return { avgRatio, avgGap, pct45 };
};

console.log('v13 Equal-Difficulty Multi-Path Comparison:');
const mainSummary = summarizeBucket('MAIN 中脊', branchBuckets.main);
const leftSummary = summarizeBucket('LEFT 左翼', branchBuckets.left);
const rightSummary = summarizeBucket('RIGHT 右翼', branchBuckets.right);
summarizeBucket('CROSS 横切', branchBuckets.cross);
summarizeBucket('SHORTCUT', branchBuckets.shortcut);
summarizeBucket('ENDLESS', branchBuckets.endless);

if (Math.abs(leftSummary.avgRatio - mainSummary.avgRatio) > 0.06 || Math.abs(rightSummary.avgRatio - mainSummary.avgRatio) > 0.06) {
  console.error(
    `FAIL (Difficulty Parity): Left=${(leftSummary.avgRatio * 100).toFixed(1)}%, Main=${(mainSummary.avgRatio * 100).toFixed(1)}%, Right=${(rightSummary.avgRatio * 100).toFixed(1)}% diverge > 6%!`
  );
  failures++;
}
for (const [label, avgR] of [
  ['MAIN', mainSummary.avgRatio],
  ['LEFT', leftSummary.avgRatio],
  ['RIGHT', rightSummary.avgRatio],
]) {
  if (avgR < 0.65 || avgR > 0.78) {
    console.error(`FAIL (Equal-Difficulty Envelope): ${label} avg single-jump ratio ${(avgR * 100).toFixed(1)}% outside [65%, 78%]!`);
    failures++;
  }
}

const coreTypes = new Set(LEVEL_STAGES.map((s) => s.type));
const zones = new Set(LEVEL_STAGES.map((s) => s.zone));
const checkpoints = LEVEL_STAGES.filter((s) => s.checkpoint);

console.log(
  `Platform NavGraph Audit: nodes=${navAudit.totalNodes} | directedEdges=${navAudit.totalEdges} | ` +
    `reachableFromStart=${navAudit.reachableFromStart}/${navAudit.totalNodes} | canReachSummit=${navAudit.canReachSummit}/${navAudit.totalNodes} | orphans=0`
);
console.log(
  `Spawn Clearance Audit (${allCheckpoints.length} checkpoints [${checkpoints.length} core + ${allCheckpoints.length - checkpoints.length} endless] x 1..4 players = ${spawnAuditSlots} slots + 3 chase lead presets): ` +
    `minObsMargin=${worstObsMargin.toFixed(3)}m | minEdgeMargin=${worstEdgeMargin.toFixed(3)}m | ` +
    `minPeerSep=${worstPeerSep.toFixed(3)}m (target>=${MIN_SPAWN_PEER_SEPARATION.toFixed(3)}m) | maxSpawnLinkDist=${worstSpawnChainDist.toFixed(2)}m`
);
console.log(`Core Biomes (${zones.size}): ${[...zones].join(', ')}`);
console.log(`Pure Static Tactile Mechanics (${coreTypes.size}, ZERO moving/swinging/launch_pad/wind_tube): ${[...coreTypes].join(', ')}`);
console.log(
  `Core Summit Altitude: ${SUMMIT_ALTITUDE_ACTUAL.toFixed(2)}m (PHYSICS.SUMMIT_ALTITUDE=${PHYSICS.SUMMIT_ALTITUDE}m, stage=${summitStage?.id}) | ` +
    `TRUE 3D Gaps: min=${minRegularGap.toFixed(2)}m, avg=${(sumObservedGap / Math.max(1, countObservedGap)).toFixed(2)}m, max=${maxObservedGap.toFixed(2)}m | ` +
    `Max 3D Chain Dist: ${max3DChainDist.toFixed(2)}m | Plunges: ${plungeCount}`
);

if (zones.size < 6) {
  console.error(`FAIL: Expected 6 biomes, got ${zones.size}`);
  process.exit(1);
}
if (mainSummary.pct45 < 85) {
  console.error(`FAIL: Expected >= 85% of main turns >= 45°, got ${mainSummary.pct45.toFixed(1)}%`);
  process.exit(1);
}
if (maxConsecStraight > 1) {
  console.error(`FAIL: Found ${maxConsecStraight} consecutive straight steps (<30°); max allowed is 1!`);
  process.exit(1);
}
if (Math.abs(Math.round(SUMMIT_ALTITUDE_ACTUAL) - PHYSICS.SUMMIT_ALTITUDE) > 1) {
  console.error(
    `FAIL: PHYSICS.SUMMIT_ALTITUDE (${PHYSICS.SUMMIT_ALTITUDE}) out of sync with SUMMIT_ALTITUDE_ACTUAL (${SUMMIT_ALTITUDE_ACTUAL.toFixed(2)}m)!`
  );
  process.exit(1);
}
if (failures > 0) {
  console.error(`Level verification FAILED with ${failures} audit failures (spatialOverlaps=${spatialOverlaps}).`);
  process.exit(1);
}

console.log(
  `PASS: All ${LEVEL_STAGES.length} v13 Core stages (main + 24 wings + ${CROSS_WEAVE_LINKS.length} bidirectional cross-weaves + 4 shortcuts) + ${endlessAll.length} Endless stages passed STRICT TRUE-3D-COLLIDER + Equal-Difficulty + NavGraph Connectivity + Spawn Clearance checks!`
);
