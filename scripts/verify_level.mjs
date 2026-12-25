import { LEVEL_STAGES, generateEndlessChunk } from '../src/level/levelData.ts';

// Full mathematical reachability validator for the 150+ stage 6-biome course (0m -> 662m+) + Endless Ascent chunks
const endless1 = generateEndlessChunk(1);
const endless2 = generateEndlessChunk(2);
const allStages = [...LEVEL_STAGES, ...endless1, ...endless2];

console.log(`Loaded ${LEVEL_STAGES.length} core stages + ${endless1.length + endless2.length} Endless sample stages.`);

if (LEVEL_STAGES.length < 130) {
  console.error(`FAIL: Expected >= 130 core stages, got ${LEVEL_STAGES.length}`);
  process.exit(1);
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
  if (s.type === 'moving' && s.moveOffset) {
    const a = s.position.map((v, k) => v + s.moveOffset[k]);
    const b = s.position.map((v, k) => v - s.moveOffset[k]);
    return a[1] >= b[1] ? a : b;
  }
  return s.position;
}

function getEntryPoint(s) {
  if (s.type === 'bridge' && s.bridgeStart) return s.bridgeStart;
  if (s.type === 'moving' && s.moveOffset) {
    const a = s.position.map((v, k) => v + s.moveOffset[k]);
    const b = s.position.map((v, k) => v - s.moveOffset[k]);
    return a[1] <= b[1] ? a : b;
  }
  return s.position;
}

function getReachRadius(s) {
  if (s.type === 'bridge') return 1.15;
  if (s.type === 'windmill_walk' && s.windmillWalk) return s.windmillWalk.bladeSpan * 0.5;
  if (s.type === 'seesaw' || s.type === 'pendulum' || s.type === 'crosswind') {
    return Math.max(s.size[0], s.size[2]) * 0.48;
  }
  return Math.min(s.size[0], s.size[2]) * 0.5;
}

let failures = 0;
let maxObservedGap = 0;
let maxObservedRegularDy = 0;

for (let i = 0; i < allStages.length - 1; i++) {
  const cur = allStages[i];
  const next = allStages[i + 1];

  let exitPt = getExitPoint(cur);
  let entryPt = getEntryPoint(next);

  if (cur.type === 'moving' && cur.moveOffset && cur.moveOffset[1] === 0) {
    const p1 = cur.position.map((v, k) => v + cur.moveOffset[k]);
    const p2 = cur.position.map((v, k) => v - cur.moveOffset[k]);
    exitPt =
      Math.hypot(p1[0] - entryPt[0], p1[2] - entryPt[2]) <
      Math.hypot(p2[0] - entryPt[0], p2[2] - entryPt[2])
        ? p1
        : p2;
  }
  if (next.type === 'moving' && next.moveOffset && next.moveOffset[1] === 0) {
    const p1 = next.position.map((v, k) => v + next.moveOffset[k]);
    const p2 = next.position.map((v, k) => v - next.moveOffset[k]);
    entryPt =
      Math.hypot(p1[0] - exitPt[0], p1[2] - exitPt[2]) <
      Math.hypot(p2[0] - exitPt[0], p2[2] - exitPt[2])
        ? p1
        : p2;
  }

  const centerDist = Math.hypot(entryPt[0] - exitPt[0], entryPt[2] - exitPt[2]);
  const exitRadius = cur.type === 'updraft' ? cur.updraft.radius : getReachRadius(cur);
  const entryRadius = getReachRadius(next);
  const edgeGap = Math.max(0, centerDist - exitRadius - entryRadius);
  const dy = entryPt[1] - exitPt[1];

  if (cur.type === 'bridge' && cur.bridgeStart && cur.bridgeEnd) {
    const bHoriz = Math.hypot(
      cur.bridgeEnd[0] - cur.bridgeStart[0],
      cur.bridgeEnd[2] - cur.bridgeStart[2]
    );
    const bDy = cur.bridgeEnd[1] - cur.bridgeStart[1];
    const slopeDeg = (Math.atan2(bDy, bHoriz) * 180) / Math.PI;
    if (slopeDeg > 31) {
      console.error(`FAIL: Bridge ${cur.id} slope too steep: ${slopeDeg.toFixed(1)}°`);
      failures++;
    }
  }

  // Max normal jump apex = 12.3^2 / 53 = 2.85m; Bounce mushroom apex = 19.3^2 / 53 = 7.03m!
  const maxAllowedDy = cur.type === 'bounce' && cur.bounce ? (cur.bounce.power ** 2) / 53 - 0.35 : 2.35;
  const maxAllowedEdgeGap = cur.type === 'updraft' ? 4.8 : cur.type === 'bounce' ? 5.2 : 4.2;

  if (cur.type !== 'bounce' && dy > maxObservedRegularDy) maxObservedRegularDy = dy;
  if (edgeGap > maxObservedGap) maxObservedGap = edgeGap;

  if (dy > maxAllowedDy || edgeGap > maxAllowedEdgeGap) {
    console.error(
      `FAIL: ${cur.id} -> ${next.id} (${cur.name} -> ${next.name}): dy=${dy.toFixed(2)}m (max ${maxAllowedDy.toFixed(2)}), edgeGap=${edgeGap.toFixed(2)}m (max ${maxAllowedEdgeGap.toFixed(2)})`
    );
    failures++;
  }
}

const types = new Set(LEVEL_STAGES.map((s) => s.type));
const zones = new Set(LEVEL_STAGES.map((s) => s.zone));
const checkpoints = LEVEL_STAGES.filter((s) => s.checkpoint);

console.log(`Core Biomes (${zones.size}): ${[...zones].join(', ')}`);
console.log(`Core Mechanics (${types.size}): ${[...types].join(', ')}`);
console.log(`Core Checkpoints (${checkpoints.length}): ${checkpoints.map((c) => `${c.checkpoint.id}@${Math.round(c.position[1])}m`).join(' | ')}`);
console.log(`Core Summit Altitude: ${coreMaxAlt.toFixed(1)}m | Endless Chunk 2 Top: ${endless2[endless2.length - 1].position[1].toFixed(1)}m`);
console.log(`Max Regular dy: ${maxObservedRegularDy.toFixed(2)}m | Max Edge Gap: ${maxObservedGap.toFixed(2)}m`);

if (zones.size < 6) {
  console.error(`FAIL: Expected 6 biomes, got ${zones.size}`);
  process.exit(1);
}
if (failures > 0) {
  console.error(`Level verification FAILED with ${failures} unreachable transitions.`);
  process.exit(1);
}
console.log(`PASS: All ${LEVEL_STAGES.length} core + ${endless1.length + endless2.length} endless stages mathematically verified reachable!`);
