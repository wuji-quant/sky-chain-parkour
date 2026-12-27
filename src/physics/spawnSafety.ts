import { PHYSICS } from './constants.ts';

export type SpawnObstacle =
  | { kind: 'circle'; x: number; z: number; radius: number; label: string }
  | { kind: 'box'; x: number; z: number; halfX: number; halfZ: number; label: string };

export interface CheckpointPlatformSpec {
  id: string;
  zone: string;
  position: readonly [number, number, number];
  size: readonly [number, number, number];
  propTag?: string;
  isSummit?: boolean;
  hasCheckpoint: boolean;
  spawnOffset?: readonly [number, number, number];
}

export interface SpawnSlotResult {
  x: number;
  z: number;
  minObstacleMargin: number;
  edgeMargin: number;
}

export const MIN_SPAWN_PEER_SEPARATION = PHYSICS.PLAYER_RADIUS * 2.55; // 0.867m (> 2.4 * radius = 0.816m)
export const SPAWN_EDGE_BUFFER = 0.28; // Capsule outer skin stays >= 0.28m inside platform rim
export const SPAWN_OBSTACLE_BUFFER = 0.16; // Extra breathing room around lanterns/pillars/altar

/**
 * Exact 2D top-down footprint of all solid static props mounted on checkpoint platforms,
 * kept strictly synchronized with `src/level/LevelBuilder.tsx` `StaticPlatform`.
 */
export function getCheckpointObstacles(stage: CheckpointPlatformSpec): SpawnObstacle[] {
  const [x, , z] = stage.position;
  const [w, , d] = stage.size;
  const out: SpawnObstacle[] = [];

  if (stage.hasCheckpoint && !stage.isSummit) {
    out.push({
      kind: 'circle',
      x: x - w * 0.25,
      z: z + d * 0.19,
      radius: 0.65,
      label: 'checkpoint_lantern',
    });
  }

  const hasRuinArch = stage.propTag === 'ruin_gate' || stage.propTag === 'ruin_arch';
  const hasAqueductArch = stage.propTag === 'aqueduct_arch';
  const hasSnowShrine = stage.propTag === 'snow_shrine';
  const hasAnyArch = hasRuinArch || hasAqueductArch || hasSnowShrine;

  if (hasAnyArch && w >= 4.4) {
    const baseArchScale = stage.propTag === 'ruin_gate' ? 0.94 : 0.80;
    const archScale = Math.round(baseArchScale * Math.min(1, w / 6.2) * 100) / 100;
    const archZ = z - d * 0.24;
    const pillarLeftX = hasRuinArch ? -1.75 * archScale : -2.05 * archScale;
    const pillarRightX = hasRuinArch ? 1.83 * archScale : 2.05 * archScale;
    const pillarColRadius = hasRuinArch ? 0.56 * archScale : 0.54 * Math.min(1, w / 6.2);
    out.push({ kind: 'circle', x: x + pillarLeftX, z: archZ, radius: pillarColRadius, label: 'arch_pillar_l' });
    out.push({ kind: 'circle', x: x + pillarRightX, z: archZ, radius: pillarColRadius, label: 'arch_pillar_r' });
  }

  if (stage.propTag === 'temple_sanctuary' && w >= 5.2) {
    out.push({ kind: 'circle', x: x - w * 0.36, z: z - d * 0.3, radius: 0.38, label: 'temple_pillar_l' });
    out.push({ kind: 'circle', x: x + w * 0.36, z: z - d * 0.3, radius: 0.38, label: 'temple_pillar_r' });
  }

  if (stage.isSummit) {
    const tScale = Math.min(1, w / 11.8);
    const tOffZ = -3.4 * tScale;
    out.push({ kind: 'box', x, z: z + tOffZ - 1.55 * tScale, halfX: 3.4 * tScale, halfZ: 0.85 * tScale, label: 'summit_altar_wall' });
    out.push({ kind: 'circle', x: x - 2.45 * tScale, z: z + tOffZ + 0.7 * tScale, radius: 0.52 * tScale, label: 'summit_pillar_l' });
    out.push({ kind: 'circle', x: x + 2.45 * tScale, z: z + tOffZ + 0.7 * tScale, radius: 0.52 * tScale, label: 'summit_pillar_r' });
  }

  // Mirror `FoliageEcosystem.tsx` S01 start meadow hero trees
  if (stage.id === 'S01') {
    const sRatio = w / 8.8;
    out.push({ kind: 'circle', x: x - 2.85 * sRatio, z: z - 1.95 * sRatio, radius: 0.34 * 0.88, label: 'start_tree_l' });
    out.push({ kind: 'circle', x: x + 2.80 * sRatio, z: z - 1.70 * sRatio, radius: 0.34 * 0.84, label: 'start_tree_r' });
  }

  // Mirror `FoliageEcosystem.tsx` checkpoint tree trunk collider (worst-case scale=0.88 -> r=0.30m)
  if (
    stage.hasCheckpoint &&
    !stage.isSummit &&
    stage.id !== 'S01' &&
    w >= 4.8 &&
    (stage.zone === 'tundra' || stage.zone === 'aqueduct' || stage.zone === 'windmill' || stage.zone === 'snowpeak')
  ) {
    out.push({
      kind: 'circle',
      x: x + w * 0.36,
      z: z + d * 0.26,
      radius: 0.34 * 0.9,
      label: 'checkpoint_tree_trunk',
    });
  }

  return out;
}

export function getPlatformEdgeMargin(
  stage: CheckpointPlatformSpec,
  px: number,
  pz: number
): number {
  const [cx, , cz] = stage.position;
  const [w, , d] = stage.size;
  const dx = px - cx;
  const dz = pz - cz;
  if (stage.zone === 'celestial') {
    return Math.min(w * 0.5 - Math.abs(dx), d * 0.5 - Math.abs(dz)) - PHYSICS.PLAYER_RADIUS;
  }
  const cylRadius = Math.min(w, d) * 0.5;
  return cylRadius - Math.hypot(dx, dz) - PHYSICS.PLAYER_RADIUS;
}

export function getObstacleClearance(obs: SpawnObstacle, px: number, pz: number): number {
  if (obs.kind === 'circle') {
    return Math.hypot(px - obs.x, pz - obs.z) - obs.radius - PHYSICS.PLAYER_RADIUS;
  }
  const clampedX = Math.max(obs.x - obs.halfX, Math.min(obs.x + obs.halfX, px));
  const clampedZ = Math.max(obs.z - obs.halfZ, Math.min(obs.z + obs.halfZ, pz));
  const inside = px >= obs.x - obs.halfX && px <= obs.x + obs.halfX && pz >= obs.z - obs.halfZ && pz <= obs.z + obs.halfZ;
  if (inside) {
    const penX = Math.min(px - (obs.x - obs.halfX), obs.x + obs.halfX - px);
    const penZ = Math.min(pz - (obs.z - obs.halfZ), obs.z + obs.halfZ - pz);
    return -Math.min(penX, penZ) - PHYSICS.PLAYER_RADIUS;
  }
  return Math.hypot(px - clampedX, pz - clampedZ) - PHYSICS.PLAYER_RADIUS;
}

function minObsMargin(obstacles: readonly SpawnObstacle[], px: number, pz: number): number {
  let best = Infinity;
  for (let i = 0; i < obstacles.length; i++) {
    const m = getObstacleClearance(obstacles[i], px, pz);
    if (m < best) best = m;
  }
  return best;
}

/**
 * Computes deterministic, non-overlapping, obstacle-free safe spawn coordinates
 * for 1–4 chained travelers strictly inside a checkpoint platform's safe inner radius.
 * Every adjacent pair stays strictly well below CHAIN_REST_LENGTH (3.6m) so the chain
 * starts completely slack with zero pull!
 */
export function computePartySpawnPositions(
  stage: CheckpointPlatformSpec,
  partySize: number
): SpawnSlotResult[] {
  const n = Math.max(1, Math.min(PHYSICS.MAX_PARTY_SIZE, Math.round(partySize)));
  const [cx, , cz] = stage.position;
  const [w, , d] = stage.size;
  const obstacles = getCheckpointObstacles(stage);

  const anchorX = cx + (stage.spawnOffset?.[0] ?? 0);
  const anchorZ = cz + (stage.spawnOffset?.[2] ?? 0);

  // Build dense candidate lattice strictly inside the platform safe inner footprint
  const halfW = Math.max(0.5, w * 0.5 - PHYSICS.PLAYER_RADIUS - SPAWN_EDGE_BUFFER);
  const halfD = Math.max(0.5, d * 0.5 - PHYSICS.PLAYER_RADIUS - SPAWN_EDGE_BUFFER);
  const step = 0.24;

  const candidates: { x: number; z: number; obsMargin: number; edgeMargin: number; score: number }[] = [];
  for (let ox = -halfW; ox <= halfW + 1e-4; ox += step) {
    for (let oz = -halfD; oz <= halfD + 1e-4; oz += step) {
      const px = cx + ox;
      const pz = cz + oz;
      const edgeMargin = getPlatformEdgeMargin(stage, px, pz);
      if (edgeMargin < SPAWN_EDGE_BUFFER) continue;
      const obsMargin = minObsMargin(obstacles, px, pz);
      if (obsMargin < SPAWN_OBSTACLE_BUFFER) continue;
      const distAnchor = Math.hypot(px - anchorX, pz - anchorZ);
      // Prefer open, centered spots near spawnOffset with generous obstacle & edge breathing room
      const score =
        Math.min(obsMargin, 1.0) * 1.35 +
        Math.min(edgeMargin, 1.2) * 0.75 -
        distAnchor * 0.65;
      candidates.push({ x: px, z: pz, obsMargin, edgeMargin, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Try preferred symmetric formation first if all seats satisfy full obstacle + edge + peer checks
  const preferred: [number, number][] =
    n === 1
      ? [[0, 0]]
      : n === 2
        ? [[-0.58, 0.05], [0.58, 0.05]]
        : n === 3
          ? [[0.0, -0.45], [0.85, 0.45], [0.0, 0.75]]
          : [[-0.15, -0.55], [0.95, -0.35], [0.05, 0.55], [1.10, 0.62]];

  const prefValid: SpawnSlotResult[] = [];
  for (let i = 0; i < n; i++) {
    const px = anchorX + preferred[i][0];
    const pz = anchorZ + preferred[i][1];
    const edgeMargin = getPlatformEdgeMargin(stage, px, pz);
    const obsMargin = minObsMargin(obstacles, px, pz);
    const sepOk = prefValid.every(
      (p) => Math.hypot(px - p.x, pz - p.z) >= MIN_SPAWN_PEER_SEPARATION
    );
    const chainOk = i === 0 || Math.hypot(px - prefValid[i - 1].x, pz - prefValid[i - 1].z) <= PHYSICS.CHAIN_REST_LENGTH - 0.8;
    if (edgeMargin >= SPAWN_EDGE_BUFFER && obsMargin >= SPAWN_OBSTACLE_BUFFER && sepOk && chainOk) {
      prefValid.push({ x: px, z: pz, minObstacleMargin: obsMargin, edgeMargin });
    } else {
      break;
    }
  }
  if (prefValid.length === n) {
    return prefValid;
  }

  // Greedy max-clearance placement inside verified open lattice (always keeps peers linked slackly!)
  const chosen: SpawnSlotResult[] = [];
  if (candidates.length > 0) {
    const first = candidates[0];
    chosen.push({ x: first.x, z: first.z, minObstacleMargin: first.obsMargin, edgeMargin: first.edgeMargin });

    while (chosen.length < n) {
      const prev = chosen[chosen.length - 1];
      let bestCand: (typeof candidates)[number] | null = null;
      let bestMetric = -Infinity;

      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const prevDist = Math.hypot(c.x - prev.x, c.z - prev.z);
        if (prevDist > PHYSICS.CHAIN_REST_LENGTH - 0.6) continue;
        let minPeer = Infinity;
        for (let j = 0; j < chosen.length; j++) {
          const pd = Math.hypot(c.x - chosen[j].x, c.z - chosen[j].z);
          if (pd < minPeer) minPeer = pd;
        }
        if (minPeer < MIN_SPAWN_PEER_SEPARATION) continue;

        const targetGap = 1.28;
        const metric =
          c.score +
          Math.min(minPeer, 1.45) * 0.45 -
          Math.abs(prevDist - targetGap) * 0.55;
        if (metric > bestMetric) {
          bestMetric = metric;
          bestCand = c;
        }
      }

      if (!bestCand) break;
      chosen.push({
        x: bestCand.x,
        z: bestCand.z,
        minObstacleMargin: bestCand.obsMargin,
        edgeMargin: bestCand.edgeMargin,
      });
    }
  }

  // Absolute fallback (never leaves caller short-handed even on extreme tiny custom platforms)
  while (chosen.length < n) {
    const i = chosen.length;
    const ang = (i / Math.max(1, n)) * Math.PI * 2;
    const r = Math.min(0.95, Math.min(w, d) * 0.28);
    const px = cx + Math.cos(ang) * r;
    const pz = cz + Math.sin(ang) * r;
    chosen.push({
      x: px,
      z: pz,
      minObstacleMargin: minObsMargin(obstacles, px, pz),
      edgeMargin: getPlatformEdgeMargin(stage, px, pz),
    });
  }

  return chosen;
}

/**
 * Computes the safe inner radius of a platform for runtime Rapier clearance search.
 */
export function getPlatformSafeInnerRadius(stage: CheckpointPlatformSpec): number {
  const [w, , d] = stage.size;
  return Math.max(0.5, Math.min(w, d) * 0.5 - PHYSICS.PLAYER_RADIUS - SPAWN_EDGE_BUFFER);
}
