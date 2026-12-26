import {
  LEVEL_STAGES,
  MAIN_SPINE_STAGES,
  SHORTCUT_BRANCHES,
  SUMMIT_ALTITUDE_ACTUAL,
  generateEndlessChunk,
  getStageEntryPoint,
  getStageExitPoint,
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

// STRICT TRUE-3D-COLLIDER Pure Original Single-Jump Validator
// - Computes EXACT physical edge-to-edge distance & top-surface dy between actual Rapier colliders!
// - Hard-asserts ZERO launch_pad catapults, ZERO moving/swinging/flipping/rotating stages, ZERO ring/wind tubes!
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

/**
 * Sample true walkable Rapier collider boundary points in XZ + exact top surface Y.
 * Eliminates any false-green from isotropic circle approximations!
 */
function sampleTrueColliderSurface(stage, mode) {
  const [x, y, z] = stage.position;
  const [w, , d] = stage.size;
  const pts = [];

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
    // Include slight end extension matching wingLenActual in CantileverLedgePlatform
    for (let t = -0.1; t <= 1.1; t += 0.2) {
      for (const s of [-1, 0, 1]) {
        pts.push([a[0] + dx * t + rx * s * hw, a[2] + dz * t + rz * s * hw]);
      }
    }
    return { pts, topY: y };
  }

  // Circular CylinderCollider plateaus (static, pillar, bounce, crumble)
  const r = Math.min(w, d) * 0.5;
  for (let k = 0; k < 24; k++) {
    const ang = (k / 24) * Math.PI * 2;
    pts.push([x + Math.cos(ang) * r, z + Math.sin(ang) * r]);
  }
  return { pts, topY: y };
}

function measureTrueColliderTransition(cur, next) {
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

let failures = 0;
let maxObservedGap = 0;
let sumObservedGap = 0;
let countObservedGap = 0;
let minRegularGap = Infinity;
let maxObservedRegularDy = 0;
let worstReachRatio = 0;
let plungeCount = 0;
let dragonTurnCount = 0;

function verifyTransition(cur, next, contextLabel) {
  const { trueEdgeGap: edgeGap, trueDy: dy } = measureTrueColliderTransition(cur, next);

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

  // STRICT Fast-Flow Pure Original Single-Jump Check using TRUE 3D Rapier Collider Edge Gap (<= 58%!)
  let launchVy = PHYSICS.JUMP_VELOCITY;
  let runSpeed = PHYSICS.RUN_SPEED;
  let chainSafeCap = 2.65;

  if (cur.type === 'bounce' && cur.bounce) {
    launchVy = cur.bounce.power;
    chainSafeCap = 2.95;
  } else if (cur.type === 'sky_slide' && cur.skySlide) {
    launchVy = PHYSICS.JUMP_VELOCITY + cur.skySlide.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * cur.skySlide.speedMult;
    chainSafeCap = 3.0;
  } else if (cur.type === 'boost_ramp' && cur.boostRamp) {
    launchVy = PHYSICS.JUMP_VELOCITY + cur.boostRamp.launchBonusVy;
    runSpeed = PHYSICS.RUN_SPEED * cur.boostRamp.speedMult;
    chainSafeCap = 3.0;
  } else if (dy < -1.0) {
    chainSafeCap = 2.75;
  }

  const singleBallistic = computeBallisticReachAtDy(dy, launchVy, runSpeed, false);
  const safeMaxHoriz = singleBallistic.maxHorizDist * 0.58;
  const allowedGap = Math.min(safeMaxHoriz, chainSafeCap);

  // Also ensure slides/ramps remain comfortably single-jumpable even WITHOUT full boost speed (<= 58% unboosted)!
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
  if (singleBallistic.maxHorizDist > 0.1) {
    worstReachRatio = Math.max(worstReachRatio, edgeGap / singleBallistic.maxHorizDist);
  }

  if (!singleBallistic.reachable) {
    console.error(
      `FAIL [${contextLabel}] (True 3D Single-Jump): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): dy=${dy.toFixed(2)}m exceeds peak ${singleBallistic.peakY.toFixed(2)}m!`
    );
    failures++;
  } else if (edgeGap > allowedGap) {
    console.error(
      `FAIL [${contextLabel}] (True 3D Single-Jump <=58%): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): trueEdgeGap=${edgeGap.toFixed(2)}m > safeMax=${allowedGap.toFixed(2)}m (max=${singleBallistic.maxHorizDist.toFixed(2)}m at dy=${dy.toFixed(2)}m)`
    );
    failures++;
  } else if (unboostedBallistic && (!unboostedBallistic.reachable || edgeGap > unboostedBallistic.maxHorizDist * 0.58)) {
    console.error(
      `FAIL [${contextLabel}] (True 3D Unboosted <=58%): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}): trueEdgeGap=${edgeGap.toFixed(2)}m > 58% unboosted ${(unboostedBallistic.maxHorizDist * 0.58).toFixed(2)}m at dy=${dy.toFixed(2)}m`
    );
    failures++;
  }
}

// 3. Validate Main Spine + Endless Chunks + count sweeping Dragon-Path turns (>=60°)!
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

// 5. Per-module climb-wall thickness & walkable footprint audit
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
  const minAllowedWidth = s.type === 'narrow_beam' ? 1.32 : 1.5;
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

const coreTypes = new Set(LEVEL_STAGES.map((s) => s.type));
const zones = new Set(LEVEL_STAGES.map((s) => s.zone));
const checkpoints = LEVEL_STAGES.filter((s) => s.checkpoint);
const summitStage = MAIN_SPINE_STAGES.find((s) => s.isSummit);

// 7. Full Checkpoint 1–4 Player Spawn Clearance Audit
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
console.log(`Pure Static Tactile Mechanics (${coreTypes.size}, ZERO launch_pad / moving / swinging / clutter): ${[...coreTypes].join(', ')}`);
console.log(
  `Dragon-Path Diversity: ${dragonTurnCount} sweeping >=60° turns | ${plungeCount} dive-launch plunges | ${SHORTCUT_BRANCHES.length} shortcuts`
);
console.log(
  `Core Summit Altitude: ${SUMMIT_ALTITUDE_ACTUAL.toFixed(2)}m (PHYSICS.SUMMIT_ALTITUDE=${PHYSICS.SUMMIT_ALTITUDE}m, stage=${summitStage?.id}) | Endless Top (14 chunks): ${endlessAll[endlessAll.length - 1].position[1].toFixed(1)}m`
);
console.log(
  `TRUE 3D Collider Single-Jump Gaps: min=${minRegularGap.toFixed(2)}m, avg=${(sumObservedGap / Math.max(1, countObservedGap)).toFixed(2)}m, max=${maxObservedGap.toFixed(2)}m | Max Regular dy: ${maxObservedRegularDy.toFixed(2)}m | Peak Single-Jump Usage: ${(worstReachRatio * 100).toFixed(1)}% (strict limit 58%)`
);

if (zones.size < 6) {
  console.error(`FAIL: Expected 6 biomes, got ${zones.size}`);
  process.exit(1);
}
if (dragonTurnCount < 25) {
  console.error(`FAIL: Expected >= 25 sweeping turns (>=60°), got ${dragonTurnCount}`);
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
  `PASS: All ${MAIN_SPINE_STAGES.length} main + ${LEVEL_STAGES.length - MAIN_SPINE_STAGES.length} shortcut + ${endlessAll.length} endless stages passed STRICT TRUE-3D-COLLIDER 100% Static & <=58% Single-Jump checks!`
);
