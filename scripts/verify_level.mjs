import fs from 'node:fs';
import path from 'node:path';

// Mathematical reachability validator for the 45-stage 4-zone course (0m -> 205.2m)
const srcPath = path.resolve('src/level/levelData.ts');
const text = fs.readFileSync(srcPath, 'utf8');

const stageRegex = /\{\s*id:\s*'([^']+)'[\s\S]*?\n  \},/g;
const stages = [];
let m;
while ((m = stageRegex.exec(text)) !== null) {
  const block = m[0];
  const getStr = (key) => {
    const r = new RegExp(`${key}:\\s*'([^']+)'`).exec(block);
    return r ? r[1] : null;
  };
  const getTuple = (key) => {
    const r = new RegExp(`${key}:\\s*\\[([^\\]]+)\\]`).exec(block);
    if (!r) return null;
    return r[1].split(',').map((s) => Number(s.trim()));
  };
  const updraftBlock = /updraft:\s*\{([\s\S]*?)\}/.exec(block);
  let updraft = null;
  if (updraftBlock) {
    const u = updraftBlock[1];
    const off = /offset:\s*\[([^\]]+)\]/.exec(u)[1].split(',').map(Number);
    const radius = Number(/radius:\s*([0-9.]+)/.exec(u)[1]);
    const height = Number(/height:\s*([0-9.]+)/.exec(u)[1]);
    updraft = { offset: off, radius, height };
  }
  const bounceBlock = /bounce:\s*\{([\s\S]*?)\}/.exec(block);
  let bounce = null;
  if (bounceBlock) {
    const b = bounceBlock[1];
    bounce = {
      power: Number(/power:\s*([0-9.]+)/.exec(b)[1]),
      radius: Number(/radius:\s*([0-9.]+)/.exec(b)[1]),
    };
  }
  const windmillBlock = /windmillWalk:\s*\{([\s\S]*?)\}/.exec(block);
  let windmillWalk = null;
  if (windmillBlock) {
    const w = windmillBlock[1];
    windmillWalk = {
      bladeSpan: Number(/bladeSpan:\s*([0-9.]+)/.exec(w)[1]),
    };
  }

  stages.push({
    id: getStr('id'),
    name: getStr('name'),
    type: getStr('type'),
    zone: getStr('zone'),
    position: getTuple('position'),
    size: getTuple('size'),
    bridgeStart: getTuple('bridgeStart'),
    bridgeEnd: getTuple('bridgeEnd'),
    moveOffset: getTuple('moveOffset'),
    updraft,
    bounce,
    windmillWalk,
  });
}

console.log(`Loaded ${stages.length} stages from levelData.ts`);
if (stages.length < 40) {
  console.error(`FAIL: Expected >= 40 stages, got ${stages.length}`);
  process.exit(1);
}

const maxAlt = Math.max(...stages.map((s) => s.position[1]));
if (maxAlt < 180) {
  console.error(`FAIL: Summit altitude ${maxAlt}m < 180m`);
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
  if (s.type === 'bridge') return 1.3;
  if (s.type === 'windmill_walk' && s.windmillWalk) return s.windmillWalk.bladeSpan * 0.5;
  if (s.type === 'seesaw' || s.type === 'pendulum' || s.type === 'crosswind') {
    return Math.max(s.size[0], s.size[2]) * 0.48;
  }
  return Math.min(s.size[0], s.size[2]) * 0.5;
}

let failures = 0;
for (let i = 0; i < stages.length - 1; i++) {
  const cur = stages[i];
  const next = stages[i + 1];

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

  // Max jump apex = v^2 / (2g) = 12.2^2 / 53 = 2.81m; Bounce mushroom apex = 19^2 / 53 = 6.81m!
  const maxAllowedDy = cur.type === 'bounce' && cur.bounce ? (cur.bounce.power ** 2) / 53 - 0.35 : 2.3;
  const maxAllowedEdgeGap = cur.type === 'updraft' ? 4.8 : cur.type === 'bounce' ? 5.2 : 4.1;

  if (dy > maxAllowedDy || edgeGap > maxAllowedEdgeGap) {
    console.error(
      `FAIL: ${cur.id} -> ${next.id} (${cur.name} -> ${next.name}): dy=${dy.toFixed(2)}m (max ${maxAllowedDy.toFixed(2)}), edgeGap=${edgeGap.toFixed(2)}m (max ${maxAllowedEdgeGap.toFixed(2)})`
    );
    failures++;
  }
}

const types = new Set(stages.map((s) => s.type));
const zones = new Set(stages.map((s) => s.zone));
console.log(`Zones covered (${zones.size}): ${[...zones].join(', ')}`);
console.log(`Mechanics covered (${types.size}): ${[...types].join(', ')}`);
console.log(`Summit altitude: ${maxAlt.toFixed(1)}m`);

if (failures > 0) {
  console.error(`Level verification FAILED with ${failures} unreachable transitions.`);
  process.exit(1);
}
console.log(`PASS: All ${stages.length} stages mathematically verified reachable (0m -> ${maxAlt.toFixed(1)}m).`);
