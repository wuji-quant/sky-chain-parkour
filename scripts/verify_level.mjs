import {
  LEVEL_STAGES,
  MAIN_SPINE_STAGES,
  SHORTCUT_BRANCHES,
  SUMMIT_ALTITUDE_ACTUAL,
  generateEndlessChunk,
  getStageEntryPoint,
  getStageExitPoint,
  getStageEntryRadius,
  getStageExitRadius,
} from '../src/level/levelData.ts';
import { PHYSICS } from '../src/physics/constants.ts';
import { computeBallisticReachAtDy, computeDoubleJumpReachAtDy } from '../src/physics/slopePhysics.ts';
import {
  computePartySpawnPositions,
  getCheckpointObstacles,
  getObstacleClearance,
  getPlatformEdgeMargin,
  MIN_SPAWN_PEER_SEPARATION,
} from '../src/physics/spawnSafety.ts';

// Full v10 Dragon-Path Wide-Span Course, 7 New Mechanics, Cloud-Step Double Jump & Endless (1500m+) Validator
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

// 1. Assert ZERO legacy bobbing/jittering stone stages (`moving`) anywhere
const movingStages = allStages.filter((s) => s.type === 'moving');
if (movingStages.length > 0) {
  console.error(`FAIL: Found ${movingStages.length} forbidden legacy moving stone stages!`);
  process.exit(1);
}

// 2. Assert ALL 7 v10 high-playability interactive mechanics exist in both Core AND Endless!
const REQUIRED_V10_MECHANICS = [
  'sky_slide',
  'boost_ring_chain',
  'pendulum_platform',
  'launch_pad',
  'flip_bridge',
  'sky_barge',
  'ruin_gauntlet',
];
const coreTypes = new Set(LEVEL_STAGES.map((s) => s.type));
const endlessTypes = new Set(endlessAll.map((s) => s.type));
for (const m of REQUIRED_V10_MECHANICS) {
  if (!coreTypes.has(m)) {
    console.error(`FAIL: Missing required v10 mechanic '${m}' in core course!`);
    process.exit(1);
  }
  if (!endlessTypes.has(m)) {
    console.error(`FAIL: Missing required v10 mechanic '${m}' in Endless mode!`);
    process.exit(1);
  }
}

// 3. Assert exact circular footprint parity (w === d) on rounded CylinderCollider plateaus
for (const s of allStages) {
  if (
    (s.type === 'static' && s.zone !== 'celestial') ||
    s.type === 'bounce' ||
    s.type === 'updraft' ||
    s.type === 'wind_cannon' ||
    s.type === 'boost_ring_chain' ||
    s.type === 'launch_pad' ||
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

if (SUMMIT_ALTITUDE_ACTUAL < 650 || SUMMIT_ALTITUDE_ACTUAL > 920) {
  console.error(`FAIL: Core summit altitude ${SUMMIT_ALTITUDE_ACTUAL.toFixed(1)}m out of [650, 920]m range`);
  process.exit(1);
}

let failures = 0;
let maxObservedGap = 0;
let minRegularGap = Infinity;
let maxObservedRegularDy = 0;
let worstReachRatio = 0;
let plungeCount = 0;
let dragonTurnCount = 0;

function verifyTransition(cur, next, contextLabel) {
  const exitPt = getStageExitPoint(cur);
  const entryPt = getStageEntryPoint(next);

  const centerDist = Math.hypot(entryPt[0] - exitPt[0], entryPt[2] - exitPt[2]);
  const exitRadius = getStageExitRadius(cur);
  const entryRadius = getStageEntryRadius(next);
  const edgeGap = Math.max(0, centerDist - exitRadius - entryRadius);
  const dy = entryPt[1] - exitPt[1];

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

  if (cur.type === 'wind_cannon' && cur.windCannon) {
    if (cur.windCannon.targetSpeed < 17.5) {
      console.error(`FAIL [${contextLabel}]: WindCannon ${cur.id} targetSpeed too weak`);
      failures++;
    }
    if (edgeGap > 4.6 || dy > 2.4 || dy < -4.8) {
      console.error(
        `FAIL [${contextLabel}]: WindCannon ${cur.id} -> ${next.id} exit off-target: gap=${edgeGap.toFixed(2)}m, dy=${dy.toFixed(2)}m`
      );
      failures++;
    }
    return;
  }

  if (cur.type === 'boost_ring_chain' && cur.boostRingChain) {
    if (cur.boostRingChain.rings.length < 3) {
      console.error(`FAIL [${contextLabel}]: BoostRingChain ${cur.id} has < 3 rings`);
      failures++;
    }
    if (edgeGap > 4.6 || dy > 2.6 || dy < -4.8) {
      console.error(
        `FAIL [${contextLabel}]: BoostRingChain ${cur.id} -> ${next.id} exit landing off-target: gap=${edgeGap.toFixed(2)}m, dy=${dy.toFixed(2)}m`
      );
      failures++;
    }
    return;
  }

  if (cur.type === 'launch_pad' && cur.launchPad) {
    if (edgeGap > 4.6 || dy > 2.6 || dy < -4.8) {
      console.error(
        `FAIL [${contextLabel}]: LaunchPad ${cur.id} -> ${next.id} exit landing off-target: gap=${edgeGap.toFixed(2)}m, dy=${dy.toFixed(2)}m`
      );
      failures++;
    }
    return;
  }

  if (cur.type === 'updraft') {
    if (edgeGap > 4.6 || dy > 2.6 || dy < -4.8) {
      console.error(
        `FAIL [${contextLabel}]: Updraft ${cur.id} -> ${next.id} exit landing off-target: gap=${edgeGap.toFixed(2)}m, dy=${dy.toFixed(2)}m`
      );
      failures++;
    }
    return;
  }

  if (dy < -1.0) {
    plungeCount++;
    if (dy < -4.9) {
      console.error(`FAIL [${contextLabel}]: Dive plunge ${cur.id} -> ${next.id} too deep: dy=${dy.toFixed(2)}m`);
      failures++;
    }
  }

  // Exact ballistic parabolic check (incorporating both single-jump & Cloud-Step double-jump + 2P chain max 5.0m cap!)
  let launchVy = PHYSICS.JUMP_VELOCITY;
  let runSpeed = PHYSICS.RUN_SPEED;
  let chainSafeCap = 4.75; // Safely below CHAIN_MAX_LENGTH (5.0m) so 2–4 chained players glide together cleanly!

  if (cur.type === 'bounce' && cur.bounce) {
    launchVy = cur.bounce.power;
    chainSafeCap = 4.95;
  } else if (cur.type === 'sky_slide' && cur.skySlide) {
    launchVy = PHYSICS.JUMP_VELOCITY + cur.skySlide.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * cur.skySlide.speedMult;
    chainSafeCap = 7.4;
  } else if (cur.type === 'boost_ramp' && cur.boostRamp) {
    launchVy = PHYSICS.JUMP_VELOCITY + cur.boostRamp.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * cur.boostRamp.speedMult;
    chainSafeCap = 6.8;
  } else if (dy < -1.0) {
    chainSafeCap = 4.85;
  }

  const singleBallistic = computeBallisticReachAtDy(dy, launchVy, runSpeed, false);
  const doubleBallistic = computeDoubleJumpReachAtDy(dy, launchVy, PHYSICS.DOUBLE_JUMP_VELOCITY, runSpeed, false);
  const effectiveMaxHoriz = Math.max(singleBallistic.maxHorizDist, doubleBallistic.maxHorizDist * 0.72);
  const safeMaxHoriz = effectiveMaxHoriz * 0.82;
  const allowedGap = Math.min(safeMaxHoriz, chainSafeCap);

  if (cur.type !== 'bounce' && cur.type !== 'boost_ramp' && cur.type !== 'sky_slide' && dy > maxObservedRegularDy) {
    maxObservedRegularDy = dy;
  }
  if (edgeGap > maxObservedGap) maxObservedGap = edgeGap;
  if (
    cur.type !== 'bridge' &&
    next.type !== 'bridge' &&
    cur.type !== 'boost_ramp' &&
    cur.type !== 'sky_slide' &&
    cur.type !== 'cantilever_ledge' &&
    edgeGap < minRegularGap
  ) {
    minRegularGap = edgeGap;
  }
  if (effectiveMaxHoriz > 0.1) {
    worstReachRatio = Math.max(worstReachRatio, edgeGap / effectiveMaxHoriz);
  }

  if (!singleBallistic.reachable && !doubleBallistic.reachable) {
    console.error(
      `FAIL [${contextLabel}]: ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): dy=${dy.toFixed(2)}m exceeds double-jump peak ${doubleBallistic.peakY.toFixed(2)}m!`
    );
    failures++;
  } else if (edgeGap > allowedGap) {
    console.error(
      `FAIL [${contextLabel}]: ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): edgeGap=${edgeGap.toFixed(2)}m > safeMax=${allowedGap.toFixed(2)}m (single=${singleBallistic.maxHorizDist.toFixed(2)}m, double=${doubleBallistic.maxHorizDist.toFixed(2)}m at dy=${dy.toFixed(2)}m)`
    );
    failures++;
  }
}

// 4. Validate Main Spine + Endless Chunks (up to 1500m+) + measure sweeping Dragon-Path turns (>=60°)!
let prevVec = null;
for (let i = 0; i < mainPlusEndless.length - 1; i++) {
  const cur = mainPlusEndless[i];
  const next = mainPlusEndless[i + 1];
  verifyTransition(cur, next, i < MAIN_SPINE_STAGES.length - 1 ? 'MAIN' : 'ENDLESS');

  if (i < MAIN_SPINE_STAGES.length - 1) {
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
        if (turnDeg >= 60) dragonTurnCount++;
      }
      prevVec = [ux, uz];
    }
  }
}

// 5. Validate ALL 4 Risk-Reward Shortcuts end-to-end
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

// 6. Per-module climb-wall thickness & walkable footprint audit
const moduleStats = new Map();
for (const s of allStages) {
  const minGrabWallH = s.type === 'pillar' ? 1.56 : s.size[1];
  const minFootprint =
    s.type === 'bridge'
      ? (s.bridgeWidth ?? s.size[0])
      : s.type === 'boost_ramp' && s.boostRamp
        ? s.boostRamp.width
        : s.type === 'sky_slide' && s.skySlide
          ? s.skySlide.width
          : s.type === 'flip_bridge' && s.flipBridge
            ? Math.min(s.flipBridge.panelWidth, s.flipBridge.panelDepth)
            : s.type === 'sky_barge' && s.skyBarge
              ? Math.min(s.skyBarge.deckWidth, s.skyBarge.deckDepth)
              : s.type === 'pendulum_platform' && s.pendulumPlatform
                ? s.pendulumPlatform.deckRadius * 2
                : s.type === 'cantilever_ledge' && s.cantilever
                  ? s.cantilever.wingWidth
                  : s.type === 'celestial_gear' && s.celestialGear
                    ? s.celestialGear.rimWidth
                    : Math.min(s.size[0], s.size[2]);

  if (minGrabWallH < 0.7) {
    console.error(`FAIL (Mantle Audit): ${s.id}(${s.type}) wall thickness ${minGrabWallH}m < 0.70m`);
    failures++;
  }
  const minAllowedWidth = s.type === 'narrow_beam' ? 1.32 : 1.50;
  if (minFootprint < minAllowedWidth) {
    console.error(`FAIL (Footprint Audit): ${s.id}(${s.type}) walkable width ${minFootprint}m < ${minAllowedWidth}m`);
    failures++;
  }
  const st = moduleStats.get(s.type) ?? { count: 0, minW: Infinity, minH: Infinity };
  st.count += 1;
  st.minW = Math.min(st.minW, minFootprint);
  st.minH = Math.min(st.minH, minGrabWallH);
  moduleStats.set(s.type, st);
}

// 7. Assert ZERO 3D spatial overlaps between non-adjacent stages
let spatialOverlaps = 0;
for (let i = 0; i < LEVEL_STAGES.length; i++) {
  for (let j = i + 1; j < LEVEL_STAGES.length; j++) {
    const a = LEVEL_STAGES[i];
    const b = LEVEL_STAGES[j];
    if (Math.abs(a.index - b.index) <= 1 && a.branch === b.branch) continue;
    if (Math.abs(a.position[1] - b.position[1]) > 3.6) continue;
    const dist = Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
    const ra = Math.min(5.2, Math.max(a.size[0], a.size[2]) * 0.42);
    const rb = Math.min(5.2, Math.max(b.size[0], b.size[2]) * 0.42);
    if (dist < ra + rb - 0.6) {
      console.error(
        `FAIL (Spatial Overlap): ${a.id}(${a.type},${a.branch}) vs ${b.id}(${b.type},${b.branch}) dist=${dist.toFixed(2)}m < ${(ra + rb - 0.6).toFixed(2)}m`
      );
      spatialOverlaps++;
      failures++;
    }
  }
}

const zones = new Set(LEVEL_STAGES.map((s) => s.zone));
const checkpoints = LEVEL_STAGES.filter((s) => s.checkpoint);
const summitStage = MAIN_SPINE_STAGES.find((s) => s.isSummit);

// 8. Full Checkpoint 1–4 Player Spawn Clearance Audit
let spawnAuditSlots = 0;
let worstObsMargin = Infinity;
let worstEdgeMargin = Infinity;
let worstPeerSep = Infinity;
let worstSpawnChainDist = 0;
for (const cpStage of checkpoints) {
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

console.log(
  `Spawn Clearance Audit (${checkpoints.length} checkpoints x 1..4 players = ${spawnAuditSlots} slots): ` +
    `minObsMargin=${worstObsMargin.toFixed(3)}m | minEdgeMargin=${worstEdgeMargin.toFixed(3)}m | ` +
    `minPeerSep=${worstPeerSep.toFixed(3)}m (target>=${MIN_SPAWN_PEER_SEPARATION.toFixed(3)}m) | ` +
    `maxSpawnLinkDist=${worstSpawnChainDist.toFixed(2)}m`
);
console.log(`Core Biomes (${zones.size}): ${[...zones].join(', ')}`);
console.log(`Core Mechanics (${coreTypes.size}, ALL 7 v10 mechanics verified): ${[...coreTypes].join(', ')}`);
console.log(
  `Dragon-Path Diversity: ${dragonTurnCount} sweeping >=60° dragon turns | ${plungeCount} dive-launch plunges | ${SHORTCUT_BRANCHES.length} shortcuts`
);
console.log(
  `Core Summit Altitude: ${SUMMIT_ALTITUDE_ACTUAL.toFixed(2)}m (PHYSICS.SUMMIT_ALTITUDE=${PHYSICS.SUMMIT_ALTITUDE}m, stage=${summitStage?.id}) | Endless Top (14 chunks): ${endlessAll[endlessAll.length - 1].position[1].toFixed(1)}m`
);
console.log(
  `Observed Gaps: min=${minRegularGap.toFixed(2)}m, max=${maxObservedGap.toFixed(2)}m | Max Regular dy: ${maxObservedRegularDy.toFixed(2)}m | Peak Reach Usage: ${(worstReachRatio * 100).toFixed(1)}%`
);

if (zones.size < 6) {
  console.error(`FAIL: Expected 6 biomes, got ${zones.size}`);
  process.exit(1);
}
if (dragonTurnCount < 25) {
  console.error(`FAIL: Expected >= 25 sweeping dragon-path turns (>=60°), got ${dragonTurnCount}`);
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
  `PASS: All ${MAIN_SPINE_STAGES.length} main + ${LEVEL_STAGES.length - MAIN_SPINE_STAGES.length} shortcut + ${endlessAll.length} endless stages passed v10 Dragon-Path, 7-mechanic, Double-Jump & 100% ballistic/spawn checks!`
);
