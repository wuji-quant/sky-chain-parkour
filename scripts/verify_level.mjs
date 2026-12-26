import { LEVEL_STAGES, generateEndlessChunk } from '../src/level/levelData.ts';
import { PHYSICS } from '../src/physics/constants.ts';
import { computeBallisticReachAtDy } from '../src/physics/slopePhysics.ts';

// Full ballistic & anti-floating-stone validator for the v7 compact high-tempo course + Endless Ascent
const endless1 = generateEndlessChunk(1);
const endless2 = generateEndlessChunk(2);
const allStages = [...LEVEL_STAGES, ...endless1, ...endless2];

console.log(`Loaded ${LEVEL_STAGES.length} core stages + ${endless1.length + endless2.length} Endless sample stages.`);

if (LEVEL_STAGES.length < 130) {
  console.error(`FAIL: Expected >= 130 core stages, got ${LEVEL_STAGES.length}`);
  process.exit(1);
}

// 1. Assert ZERO floating/bobbing stone stages remain anywhere in Core + Endless!
const movingStages = allStages.filter((s) => s.type === 'moving' || s.moveOffset);
if (movingStages.length > 0) {
  console.error(`FAIL: Found ${movingStages.length} forbidden floating/moving stone stages: ${movingStages.map((s) => s.id).join(', ')}`);
  process.exit(1);
}

// 2. Assert exact circular footprint parity (w === d) on rounded plateaus so CylinderCollider matches 100%!
for (const s of allStages) {
  if ((s.type === 'static' && s.zone !== 'celestial') || s.type === 'bounce' || s.type === 'updraft' || s.type === 'crumble' || s.type === 'pillar') {
    if (Math.abs(s.size[0] - s.size[2]) > 0.01) {
      console.error(`FAIL: Rounded stage ${s.id} (${s.name}) has non-circular footprint ${s.size[0]}x${s.size[2]} (mismatches CylinderCollider!)`);
      process.exit(1);
    }
  }
}

const coreMaxAlt = Math.max(...LEVEL_STAGES.map((s) => s.position[1]));
if (coreMaxAlt < 650) {
  console.error(`FAIL: Core summit altitude ${coreMaxAlt.toFixed(1)}m < 650m`);
  process.exit(1);
}

function getExitPoint(s) {
  if (s.type === 'bridge' && s.bridgeEnd) return s.bridgeEnd;
  if (s.type === 'updraft' && s.updraft) {
    return [
      s.position[0] + s.updraft.offset[0],
      s.position[1] + s.updraft.height,
      s.position[2] + s.updraft.offset[2],
    ];
  }
  return s.position;
}

function getEntryPoint(s) {
  if (s.type === 'bridge' && s.bridgeStart) return s.bridgeStart;
  return s.position;
}

function getReachRadius(s) {
  if (s.type === 'bridge') return 0.9;
  if (s.type === 'windmill_walk' && s.windmillWalk) return s.windmillWalk.bladeSpan * 0.5;
  if (s.type === 'seesaw' || s.type === 'crosswind') return s.size[0] * 0.48;
  if (s.type === 'pendulum') return s.size[2] * 0.48;
  return Math.min(s.size[0], s.size[2]) * 0.5;
}

let failures = 0;
let maxObservedGap = 0;
let minRegularGap = Infinity;
let maxObservedRegularDy = 0;
let worstReachRatio = 0;

for (let i = 0; i < allStages.length - 1; i++) {
  const cur = allStages[i];
  const next = allStages[i + 1];

  const exitPt = getExitPoint(cur);
  const entryPt = getEntryPoint(next);

  const centerDist = Math.hypot(entryPt[0] - exitPt[0], entryPt[2] - exitPt[2]);
  const exitRadius = cur.type === 'updraft' ? cur.updraft.radius : getReachRadius(cur);
  const entryRadius = getReachRadius(next);
  const edgeGap = Math.max(0, centerDist - exitRadius - entryRadius);
  const dy = entryPt[1] - exitPt[1];

  if (cur.type === 'bridge' && cur.bridgeStart && cur.bridgeEnd) {
    const bHoriz = Math.hypot(cur.bridgeEnd[0] - cur.bridgeStart[0], cur.bridgeEnd[2] - cur.bridgeStart[2]);
    const bDy = cur.bridgeEnd[1] - cur.bridgeStart[1];
    const slopeDeg = (Math.atan2(bDy, bHoriz) * 180) / Math.PI;
    if (slopeDeg > 31) {
      console.error(`FAIL: Bridge ${cur.id} slope too steep: ${slopeDeg.toFixed(1)}°`);
      failures++;
    }
  }

  // Exact ballistic parabolic check (conservative: WITHOUT apex hold bonus!)
  const launchVy = cur.type === 'bounce' && cur.bounce ? cur.bounce.power : PHYSICS.JUMP_VELOCITY;
  const ballistic = computeBallisticReachAtDy(dy, launchVy, PHYSICS.RUN_SPEED, false);
  const safeMaxHoriz = cur.type === 'updraft' ? 4.6 : ballistic.maxHorizDist * 0.80;
  const chainSafeCap = cur.type === 'bounce' ? 4.5 : 4.4;
  const allowedGap = Math.min(safeMaxHoriz, chainSafeCap);

  if (cur.type !== 'bounce' && dy > maxObservedRegularDy) maxObservedRegularDy = dy;
  if (edgeGap > maxObservedGap) maxObservedGap = edgeGap;
  if (cur.type !== 'bridge' && next.type !== 'bridge' && cur.type !== 'updraft' && edgeGap < minRegularGap) {
    minRegularGap = edgeGap;
  }
  if (cur.type !== 'updraft' && ballistic.maxHorizDist > 0.1) {
    worstReachRatio = Math.max(worstReachRatio, edgeGap / ballistic.maxHorizDist);
  }

  if (cur.type !== 'updraft' && !ballistic.reachable) {
    console.error(`FAIL: ${cur.id} -> ${next.id} (${cur.name} -> ${next.name}): dy=${dy.toFixed(2)}m exceeds ballistic peak ${ballistic.peakY.toFixed(2)}m!`);
    failures++;
  } else if (edgeGap > allowedGap) {
    console.error(
      `FAIL: ${cur.id} -> ${next.id} (${cur.name} -> ${next.name}): edgeGap=${edgeGap.toFixed(2)}m > safeMax=${allowedGap.toFixed(2)}m (ballistic max=${ballistic.maxHorizDist.toFixed(2)}m at dy=${dy.toFixed(2)}m)`
    );
    failures++;
  }

  // Per-module flow & climbability rhythm audit (checks precision targets & bounce vaults!)
  const nextIsPrecision =
    next.type === 'pillar' || next.type === 'crumble' || next.type === 'crosswind' || next.type === 'seesaw';
  if (cur.type === 'bounce' && nextIsPrecision && (dy > 5.95 || edgeGap > 2.75)) {
    console.error(
      `FAIL (Flow Audit): ${cur.id}(bounce) -> ${next.id}(${next.type}) too tight for smooth flow: dy=${dy.toFixed(2)}m, gap=${edgeGap.toFixed(2)}m`
    );
    failures++;
  }
  if (cur.type !== 'bounce' && cur.type !== 'updraft' && nextIsPrecision && (dy > 2.25 || edgeGap > 3.15)) {
    console.error(
      `FAIL (Flow Audit): ${cur.id}(${cur.type}) -> ${next.id}(${next.type}) breaks bunny-hop rhythm: dy=${dy.toFixed(2)}m, gap=${edgeGap.toFixed(2)}m`
    );
    failures++;
  }
}

// Per-module collider climb-wall thickness & footprint audit (all 10 module types must support Rim Step + Cylindrical Mantle!)
const moduleStats = new Map();
for (const s of allStages) {
  const minGrabWallH = s.type === 'pillar' ? 1.56 : s.size[1];
  const minFootprint = s.type === 'bridge' ? (s.bridgeWidth ?? s.size[0]) : Math.min(s.size[0], s.size[2]);
  if (minGrabWallH < 0.7) {
    console.error(`FAIL (Mantle Audit): ${s.id}(${s.type}) collider wall thickness ${minGrabWallH}m < 0.70m`);
    failures++;
  }
  if (minFootprint < 1.55) {
    console.error(`FAIL (Footprint Audit): ${s.id}(${s.type}) walkable width ${minFootprint}m < 1.55m`);
    failures++;
  }
  const st = moduleStats.get(s.type) ?? { count: 0, minW: Infinity, minH: Infinity };
  st.count += 1;
  st.minW = Math.min(st.minW, minFootprint);
  st.minH = Math.min(st.minH, minGrabWallH);
  moduleStats.set(s.type, st);
}

const types = new Set(LEVEL_STAGES.map((s) => s.type));
const zones = new Set(LEVEL_STAGES.map((s) => s.zone));
const checkpoints = LEVEL_STAGES.filter((s) => s.checkpoint);

console.log(`Core Biomes (${zones.size}): ${[...zones].join(', ')}`);
console.log(`Core Mechanics (${types.size}, ZERO moving stones): ${[...types].join(', ')}`);
console.log(
  'Module Climb/Footprint Audit: ' +
    [...moduleStats.entries()].map(([k, v]) => `${k}(n=${v.count},minW=${v.minW.toFixed(2)}m,wall=${v.minH.toFixed(2)}m)`).join(' | ')
);
console.log(`Core Checkpoints (${checkpoints.length}): ${checkpoints.map((c) => `${c.checkpoint.id}@${Math.round(c.position[1])}m`).join(' | ')}`);
console.log(`Core Summit Altitude: ${coreMaxAlt.toFixed(1)}m | Endless Chunk 2 Top: ${endless2[endless2.length - 1].position[1].toFixed(1)}m`);
console.log(
  `Regular Gaps: min=${minRegularGap.toFixed(2)}m, max=${maxObservedGap.toFixed(2)}m | Max Regular dy: ${maxObservedRegularDy.toFixed(2)}m | Peak Ballistic Usage: ${(worstReachRatio * 100).toFixed(1)}% (limit 80%)`
);

if (zones.size < 6) {
  console.error(`FAIL: Expected 6 biomes, got ${zones.size}`);
  process.exit(1);
}
if (failures > 0) {
  console.error(`Level verification FAILED with ${failures} audit failures.`);
  process.exit(1);
}
console.log(`PASS: All ${LEVEL_STAGES.length} core + ${endless1.length + endless2.length} endless stages passed 10-module climbability, bunny-hop rhythm, circular collider parity & 100% ballistic checks!`);
