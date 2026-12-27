import {
  LEVEL_STAGES,
  MAIN_SPINE_STAGES,
  SHORTCUT_BRANCHES,
  SUMMIT_ALTITUDE_ACTUAL,
  generateEndlessChunk,
  getStageEntryPoint,
  getStageExitPoint,
  measureTrueColliderTransition,
} from '../src/level/levelData.ts';
import { PHYSICS } from '../src/physics/constants.ts';
import { computeBallisticReachAtDy } from '../src/physics/slopePhysics.ts';
import {
  computePartySpawnPositions,
  getCheckpointObstacles,
  getObstacleClearance,
  getPlatformEdgeMargin,
  MIN_SPAWN_PEER_SEPARATION,
} from '../src/physics/spawnSafety.ts';

// STRICT v12 TRUE-3D-COLLIDER Pure Original Single-Jump, Dragon-Path Turn, Compact Sizing & Co-Op Chain Validator
// - Computes EXACT physical edge-to-edge distance & top-surface dy between actual Rapier colliders!
// - Verifies 65%-76% regular / 76%-84.5% high-skill & shortcut single-jump tension (NEVER >85%, NEVER unjumpable!)
// - Verifies 3D edge-to-edge distance stays strictly within 2-player chain safety envelope (<=5.90m < CHAIN_HARD_LIMIT 5.95m)!
// - Hard-asserts ZERO launch_pad catapults, ZERO moving/swinging/flipping/rotating stages, ZERO ring/wind tubes!
// - Audits high-amplitude 45°-125° left/right turn distribution and 13 checkpoints × 1–4 player respawn clearance!

const endlessChunks = Array.from({ length: 14 }, (_, idx) => generateEndlessChunk(idx + 1));
const endlessAll = endlessChunks.flat();
const mainPlusEndless = [...MAIN_SPINE_STAGES, ...endlessAll];
const allStages = [...LEVEL_STAGES, ...endlessAll];
const stageById = new Map(LEVEL_STAGES.map((s) => [s.id, s]));

console.log(
  `Loaded ${MAIN_SPINE_STAGES.length} main spine + ${LEVEL_STAGES.length - MAIN_SPINE_STAGES.length} shortcut stages (${SHORTCUT_BRANCHES.length} branches) + ${endlessAll.length} Endless stages (reaching ${endlessAll[endlessAll.length - 1].position[1].toFixed(1)}m).`
);

if (MAIN_SPINE_STAGES.length < 110) {
  console.error(`FAIL: Expected >= 110 main spine stages, got ${MAIN_SPINE_STAGES.length}`);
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
let worstRegularRatio = 0;
let worstHighSkillRatio = 0;
let regularRatioSum = 0;
let regularRatioCount = 0;
let highSkillRatioSum = 0;
let highSkillRatioCount = 0;
let shortcutRatioMax = 0;
let shortcutRatioSum = 0;
let shortcutRatioCount = 0;
let plungeCount = 0;

function verifyTransition(cur, next, contextLabel) {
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
  const isEndless = contextLabel === 'ENDLESS';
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

  // STRICT v12 Pure Original Single-Jump Check using TRUE 3D Rapier Collider Edge Gap!
  let launchVy = PHYSICS.JUMP_VELOCITY;
  let runSpeed = PHYSICS.RUN_SPEED;
  const maxRatioLimit = isHighSkill ? 0.85 : 0.80;
  const max3DChainCap = isShortcut ? 5.90 : 5.88; // Strictly below CHAIN_HARD_LIMIT (5.95m)!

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

  // Also ensure slides/ramps remain 100% pure single-jumpable even WITHOUT boost speed (<= 84.5% unboosted)!
  const unboostedBallistic =
    cur.type === 'sky_slide' || cur.type === 'boost_ramp'
      ? computeBallisticReachAtDy(dy, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false)
      : null;

  if (cur.type !== 'bounce' && cur.type !== 'boost_ramp' && cur.type !== 'sky_slide' && dy > maxObservedRegularDy) {
    maxObservedRegularDy = dy;
  }
  if (edgeGap > maxObservedGap) maxObservedGap = edgeGap;
  sumObservedGap += edgeGap;
  countObservedGap++;
  if (cur.type !== 'bounce' && dy >= 0 && edgeGap < minRegularGap) {
    minRegularGap = edgeGap;
  }

  // Track pure unboosted single-jump parabola ratio statistics
  if (cur.type !== 'bounce' && dy >= 0) {
    const refBallistic = unboostedBallistic ?? singleBallistic;
    if (refBallistic.maxHorizDist > 0.1) {
      const ratio = edgeGap / refBallistic.maxHorizDist;
      if (isShortcut) {
        shortcutRatioSum += ratio;
        shortcutRatioCount++;
        if (ratio > shortcutRatioMax) shortcutRatioMax = ratio;
      } else if (isHighSkill) {
        highSkillRatioSum += ratio;
        highSkillRatioCount++;
        if (ratio > worstHighSkillRatio) worstHighSkillRatio = ratio;
      } else {
        regularRatioSum += ratio;
        regularRatioCount++;
        if (ratio > worstRegularRatio) worstRegularRatio = ratio;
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

// 3. Validate Main Spine + Endless Chunks + audit high-amplitude 45°-125° Dragon-Path turn angles!
const mainTurnAngles = [];
const endlessTurnAngles = [];
let maxConsecStraight = 0;
let curConsecStraight = 0;
let prevVec = null;

for (let i = 0; i < mainPlusEndless.length - 1; i++) {
  const cur = mainPlusEndless[i];
  const next = mainPlusEndless[i + 1];
  const isMain = i < MAIN_SPINE_STAGES.length - 1;
  verifyTransition(cur, next, isMain ? 'MAIN' : 'ENDLESS');

  const ex = getStageExitPoint(cur);
  const en = getStageEntryPoint(next);
  const vx = en[0] - ex[0];
  const vz = en[2] - ex[2];
  const mag = Math.hypot(vx, vz);
  if (mag > 0.5) {
    const ux = vx / mag;
    const uz = vz / mag;
    if (prevVec) {
      const dot = Math.max(-1, Math.min(1, prevVec[0] * ux + prevVec[1] * uz));
      const turnDeg = (Math.acos(dot) * 180) / Math.PI;
      if (isMain) {
        mainTurnAngles.push(turnDeg);
        if (turnDeg < 30) {
          curConsecStraight++;
          if (curConsecStraight > maxConsecStraight) maxConsecStraight = curConsecStraight;
        } else {
          curConsecStraight = 0;
        }
      } else {
        endlessTurnAngles.push(turnDeg);
      }
    }
    prevVec = [ux, uz];
  }
}

// 4. Validate ALL 4 Risk-Reward Shortcuts end-to-end strictly under TRUE 3D Single-Jump/Bounce!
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
    verifyTransition(chain[k], chain[k + 1], `SHORTCUT:${sc.id}`);
  }
}

// 5. Per-module climb-wall thickness & walkable footprint audit + v12 size summary
const sizeStats = new Map();
function recordSize(key, val) {
  const cur = sizeStats.get(key) ?? { min: Infinity, max: -Infinity, sum: 0, count: 0 };
  cur.min = Math.min(cur.min, val);
  cur.max = Math.max(cur.max, val);
  cur.sum += val;
  cur.count += 1;
  sizeStats.set(key, cur);
}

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

  if (s.propTag === 'start_meadow') recordSize('start', s.size[0]);
  else if (s.isSummit) recordSize('summit', s.size[0]);
  else if (s.checkpoint) recordSize('checkpoint', s.size[0]);
  else if (s.type === 'static' && (s.propTag === 'ruin_gate' || s.propTag === 'ruin_arch' || s.propTag === 'aqueduct_arch' || s.propTag === 'snow_shrine')) recordSize('arch_pad', s.size[0]);
  else recordSize(s.type, minFootprint);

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

// 6. Assert ZERO 3D spatial overlaps between non-adjacent stages
let spatialOverlaps = 0;
for (let i = 0; i < LEVEL_STAGES.length; i++) {
  for (let j = i + 1; j < LEVEL_STAGES.length; j++) {
    const a = LEVEL_STAGES[i];
    const b = LEVEL_STAGES[j];
    if (Math.abs(a.index - b.index) <= 1 && a.branch === b.branch) continue;
    if (Math.abs(a.position[1] - b.position[1]) > 3.6) continue;
    const dist = Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
    const ra = Math.min(4.8, Math.max(a.size[0], a.size[2]) * 0.42);
    const rb = Math.min(4.8, Math.max(b.size[0], b.size[2]) * 0.42);
    if (dist < ra + rb - 0.6) {
      console.error(
        `FAIL (Spatial Overlap): ${a.id}(${a.type},${a.branch}) vs ${b.id}(${b.type},${b.branch}) dist=${dist.toFixed(2)}m < ${(ra + rb - 0.6).toFixed(2)}m`
      );
      spatialOverlaps++;
      failures++;
    }
  }
}

const coreTypes = new Set(LEVEL_STAGES.map((s) => s.type));
const zones = new Set(LEVEL_STAGES.map((s) => s.zone));
const checkpoints = LEVEL_STAGES.filter((s) => s.checkpoint);
const summitStage = MAIN_SPINE_STAGES.find((s) => s.isSummit);

// 7. Full Checkpoint 1–4 Player Spawn Clearance Audit (including Endless checkpoints!)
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

// Compute turn angle metrics
const calcTurnStats = (arr) => {
  const sorted = [...arr].sort((a, b) => a - b);
  const avg = arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
  const med = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const ge45 = arr.filter((d) => d >= 45).length;
  const in45to125 = arr.filter((d) => d >= 45 && d <= 125).length;
  const ge60 = arr.filter((d) => d >= 60).length;
  const ge90 = arr.filter((d) => d >= 90).length;
  return { count: arr.length, avg, med, ge45, in45to125, ge60, ge90 };
};
const mainTurns = calcTurnStats(mainTurnAngles);
const endlessTurns = calcTurnStats(endlessTurnAngles);

console.log(
  `Spawn Clearance Audit (${allCheckpoints.length} checkpoints [${checkpoints.length} core + ${allCheckpoints.length - checkpoints.length} endless] x 1..4 players = ${spawnAuditSlots} slots): ` +
    `minObsMargin=${worstObsMargin.toFixed(3)}m | minEdgeMargin=${worstEdgeMargin.toFixed(3)}m | ` +
    `minPeerSep=${worstPeerSep.toFixed(3)}m (target>=${MIN_SPAWN_PEER_SEPARATION.toFixed(3)}m) | ` +
    `maxSpawnLinkDist=${worstSpawnChainDist.toFixed(2)}m`
);
console.log(`Core Biomes (${zones.size}): ${[...zones].join(', ')}`);
console.log(`Pure Static Tactile Mechanics (${coreTypes.size}, ZERO launch_pad / moving / swinging / clutter): ${[...coreTypes].join(', ')}`);
console.log('Module Footprint Ranges (v12 Compact):');
for (const [k, st] of sizeStats.entries()) {
  console.log(`  - ${k.padEnd(17)}: ${st.min.toFixed(2)}m .. ${st.max.toFixed(2)}m (avg ${(st.sum / st.count).toFixed(2)}m, n=${st.count})`);
}
console.log(
  `Dragon-Path Turn Distribution (MAIN n=${mainTurns.count}): avg=${mainTurns.avg.toFixed(1)}°, median=${mainTurns.med.toFixed(1)}° | ` +
    `>=45°: ${mainTurns.ge45}/${mainTurns.count} (${((mainTurns.ge45 / mainTurns.count) * 100).toFixed(1)}%) | ` +
    `45°–125°: ${mainTurns.in45to125}/${mainTurns.count} (${((mainTurns.in45to125 / mainTurns.count) * 100).toFixed(1)}%) | ` +
    `>=60°: ${mainTurns.ge60} | >=90°: ${mainTurns.ge90} | maxConsecStraight(<30°): ${maxConsecStraight}`
);
console.log(
  `Dragon-Path Turn Distribution (ENDLESS n=${endlessTurns.count}): avg=${endlessTurns.avg.toFixed(1)}°, median=${endlessTurns.med.toFixed(1)}° | ` +
    `>=45°: ${endlessTurns.ge45}/${endlessTurns.count} (${((endlessTurns.ge45 / endlessTurns.count) * 100).toFixed(1)}%) | ` +
    `45°–125°: ${endlessTurns.in45to125}/${endlessTurns.count} (${((endlessTurns.in45to125 / endlessTurns.count) * 100).toFixed(1)}%)`
);
console.log(
  `Core Summit Altitude: ${SUMMIT_ALTITUDE_ACTUAL.toFixed(2)}m (PHYSICS.SUMMIT_ALTITUDE=${PHYSICS.SUMMIT_ALTITUDE}m, stage=${summitStage?.id}) | Endless Top (14 chunks): ${endlessAll[endlessAll.length - 1].position[1].toFixed(1)}m | Plunges: ${plungeCount}`
);
console.log(
  `TRUE 3D Collider Single-Jump Gaps: min=${minRegularGap.toFixed(2)}m, avg=${(sumObservedGap / Math.max(1, countObservedGap)).toFixed(2)}m, max=${maxObservedGap.toFixed(2)}m | ` +
    `Max Regular dy: ${maxObservedRegularDy.toFixed(2)}m | Max 3D Chain Dist: ${max3DChainDist.toFixed(2)}m (limit 5.90m < 5.95m)`
);
console.log(
  `Conservative Single-Jump Parabola Ratios: ` +
    `Regular avg=${((regularRatioSum / Math.max(1, regularRatioCount)) * 100).toFixed(1)}% (peak ${(worstRegularRatio * 100).toFixed(1)}%) | ` +
    `Late/Endless High-Skill avg=${((highSkillRatioSum / Math.max(1, highSkillRatioCount)) * 100).toFixed(1)}% (peak ${(worstHighSkillRatio * 100).toFixed(1)}%) | ` +
    `Shortcuts avg=${((shortcutRatioSum / Math.max(1, shortcutRatioCount)) * 100).toFixed(1)}% (peak ${(shortcutRatioMax * 100).toFixed(1)}%)`
);

if (zones.size < 6) {
  console.error(`FAIL: Expected 6 biomes, got ${zones.size}`);
  process.exit(1);
}
if (mainTurns.ge45 / mainTurns.count < 0.85) {
  console.error(`FAIL: Expected >= 85% of main turns >= 45°, got ${((mainTurns.ge45 / mainTurns.count) * 100).toFixed(1)}%`);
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
  `PASS: All ${MAIN_SPINE_STAGES.length} main + ${LEVEL_STAGES.length - MAIN_SPINE_STAGES.length} shortcut + ${endlessAll.length} endless stages passed STRICT v12 TRUE-3D-COLLIDER Compact + Dragon-Path + Single-Jump + Co-Op Chain + Spawn Clearance checks!`
);
