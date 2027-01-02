import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  CROSS_WEAVE_LINKS,
  getAllStagesForSession,
  LEVEL_STAGES,
  MAIN_SPINE_STAGES,
  SHORTCUT_BRANCHES,
  WING_BRANCHES,
  type LevelStage,
} from '../level/levelData';
import { deck, planJump } from '../level/jumpPlan';
import { PHYSICS } from '../physics/constants';
import { useAdStore } from '../store/adStore';
import { runtimeRef, useGameStore } from '../store/gameStore';

interface NextStageLink {
  nextStage: LevelStage;
  prevStage?: LevelStage;
}

interface CachedJumpGuidance {
  takeoffX: number;
  takeoffY: number;
  takeoffZ: number;
  landX: number;
  landY: number;
  landZ: number;
  landNormalX: number;
  landNormalY: number;
  landNormalZ: number;
  launchYaw: number;
  ringRadius: number;
  arcBeads: readonly [number, number, number][];
}

const ARC_BEAD_COUNT = 5;
const MAX_PLAN_CACHE = 256;

// Precomputed read-only directed route map built directly from `levelData.ts`
const CORE_STAGES_BY_ID = new Map<string, LevelStage>(LEVEL_STAGES.map((s) => [s.id, s]));
const CORE_NEXT_LINK = new Map<string, NextStageLink>();

function buildCoreRouteLinks(): void {
  const linkChain = (ids: string[], overwrite = false) => {
    for (let i = 0; i < ids.length - 1; i++) {
      const curId = ids[i];
      if (!overwrite && CORE_NEXT_LINK.has(curId)) continue;
      const nextStage = CORE_STAGES_BY_ID.get(ids[i + 1]);
      if (!nextStage) continue;
      const prevStage = i > 0 ? CORE_STAGES_BY_ID.get(ids[i - 1]) : undefined;
      CORE_NEXT_LINK.set(curId, { nextStage, prevStage });
    }
  };

  // Main spine upward route
  linkChain(
    MAIN_SPINE_STAGES.map((s) => s.id),
    true
  );

  // Parallel wings (only assign internal wing stages so fork stages keep main spine default)
  for (const wing of WING_BRANCHES) {
    const chain = [wing.forkStageId, ...wing.stageIds, wing.rejoinStageId];
    for (let i = 1; i < chain.length - 1; i++) {
      const curId = chain[i];
      const nextStage = CORE_STAGES_BY_ID.get(chain[i + 1]);
      if (!nextStage) continue;
      const prevStage = CORE_STAGES_BY_ID.get(chain[i - 1]);
      CORE_NEXT_LINK.set(curId, { nextStage, prevStage });
    }
  }

  // Shortcuts
  for (const sc of SHORTCUT_BRANCHES) {
    const chain = [sc.forkStageId, ...sc.stageIds, sc.rejoinStageId];
    for (let i = 1; i < chain.length - 1; i++) {
      const curId = chain[i];
      const nextStage = CORE_STAGES_BY_ID.get(chain[i + 1]);
      if (!nextStage) continue;
      const prevStage = CORE_STAGES_BY_ID.get(chain[i - 1]);
      CORE_NEXT_LINK.set(curId, { nextStage, prevStage });
    }
  }

  // Cross-weave stepping stones
  for (const xw of CROSS_WEAVE_LINKS) {
    const fromStage = CORE_STAGES_BY_ID.get(xw.fromStageId);
    const toStage = CORE_STAGES_BY_ID.get(xw.toStageId);
    const upwardChain =
      fromStage && toStage && fromStage.position[1] > toStage.position[1]
        ? [xw.toStageId, ...[...xw.stageIds].reverse(), xw.fromStageId]
        : [xw.fromStageId, ...xw.stageIds, xw.toStageId];
    for (let i = 1; i < upwardChain.length - 1; i++) {
      const curId = upwardChain[i];
      const nextStage = CORE_STAGES_BY_ID.get(upwardChain[i + 1]);
      if (!nextStage) continue;
      const prevStage = CORE_STAGES_BY_ID.get(upwardChain[i - 1]);
      CORE_NEXT_LINK.set(curId, { nextStage, prevStage });
    }
  }
}

buildCoreRouteLinks();

const JUMP_GUIDANCE_CACHE = new Map<string, CachedJumpGuidance>();

function computeJumpGuidance(
  from: LevelStage,
  to: LevelStage,
  prev?: LevelStage
): CachedJumpGuidance {
  const key = `${from.id}->${to.id}`;
  const cached = JUMP_GUIDANCE_CACHE.get(key);
  if (cached) return cached;

  const deckFrom = deck(from, true);
  const deckTo = deck(to, false);

  let takeoffX = deckFrom.x;
  let takeoffZ = deckFrom.z;
  let takeoffY = deckFrom.height({ x: takeoffX, z: takeoffZ });

  let landX = deckTo.x;
  let landZ = deckTo.z;
  let landY = deckTo.height({ x: landX, z: landZ });
  let arcBeads: [number, number, number][] = [];

  try {
    const plan = planJump(from, to, prev);
    const pts = plan.points;
    if (pts.length >= 2) {
      const startPt = pts[0];
      const endPt = pts[pts.length - 1];
      takeoffX = startPt.x;
      takeoffY = deckFrom.height(startPt);
      takeoffZ = startPt.z;
      landX = endPt.x;
      landY = deckTo.height(endPt);
      landZ = endPt.z;

      for (let i = 1; i <= ARC_BEAD_COUNT; i++) {
        const frac = i / (ARC_BEAD_COUNT + 1);
        const idx = Math.min(pts.length - 1, Math.max(0, Math.round(frac * (pts.length - 1))));
        const p = pts[idx];
        arcBeads.push([p.x, p.y + 0.16, p.z]);
      }
    }
  } catch {
    // Fallback to direct deck edge projection if planJump encounters an unusual endless pair
    const lip = deckFrom.project({ x: deckTo.x, z: deckTo.z }, 0.92);
    const target = deckTo.project(lip, 0.35);
    takeoffX = lip.x;
    takeoffZ = lip.z;
    takeoffY = deckFrom.height(lip);
    landX = target.x;
    landZ = target.z;
    landY = deckTo.height(target);
  }

  if (arcBeads.length !== ARC_BEAD_COUNT) {
    arcBeads = [];
    const apexBoost = Math.max(1.05, Math.abs(landY - takeoffY) * 0.45 + 0.9);
    for (let i = 1; i <= ARC_BEAD_COUNT; i++) {
      const u = i / (ARC_BEAD_COUNT + 1);
      const bx = takeoffX + (landX - takeoffX) * u;
      const bz = takeoffZ + (landZ - takeoffZ) * u;
      const by = takeoffY + (landY - takeoffY) * u + 4 * apexBoost * u * (1 - u) + 0.16;
      arcBeads.push([bx, by, bz]);
    }
  }

  const normal = deckTo.normal({ x: landX, z: landZ });
  const launchYaw = Math.atan2(landX - takeoffX, landZ - takeoffZ);
  const footSpan = Math.min(to.size[0], to.size[2]);
  const ringRadius = Math.max(0.55, Math.min(1.25, footSpan * 0.28));

  const guidance: CachedJumpGuidance = {
    takeoffX,
    takeoffY,
    takeoffZ,
    landX,
    landY,
    landZ,
    landNormalX: normal.x,
    landNormalY: normal.y,
    landNormalZ: normal.z,
    launchYaw,
    ringRadius,
    arcBeads,
  };

  if (JUMP_GUIDANCE_CACHE.size >= MAX_PLAN_CACHE) {
    JUMP_GUIDANCE_CACHE.clear();
  }
  JUMP_GUIDANCE_CACHE.set(key, guidance);
  return guidance;
}

function findNearestStageForPlayer(
  stages: readonly LevelStage[],
  px: number,
  py: number,
  pz: number
): LevelStage | null {
  if (stages.length === 0) return null;
  const footY = py - PHYSICS.PLAYER_FOOT_OFFSET;
  let bestStage: LevelStage | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    const dy = footY - s.position[1];
    if (Math.abs(dy) > 16) continue;
    const hDist = Math.hypot(px - s.position[0], pz - s.position[2]);
    const halfFoot = Math.max(s.size[0], s.size[2]) * 0.5;
    const outside = Math.max(0, hDist - halfFoot);
    const score = outside * 2.1 + Math.abs(dy) * 1.85 + hDist * 0.14;
    if (score < bestScore) {
      bestScore = score;
      bestStage = s;
    }
  }

  if (bestStage) return bestStage;

  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    const d = Math.hypot(px - s.position[0], (footY - s.position[1]) * 1.35, pz - s.position[2]);
    if (d < bestScore) {
      bestScore = d;
      bestStage = s;
    }
  }
  return bestStage;
}

function resolveNextUpwardStage(
  current: LevelStage,
  stages: readonly LevelStage[]
): NextStageLink | null {
  if (current.isSummit && stages.length <= LEVEL_STAGES.length) {
    return null;
  }

  const coreLink = CORE_NEXT_LINK.get(current.id);
  if (coreLink) return coreLink;

  // Endless or fallback lookup: pick nearest reachable higher stage
  const curIdx = stages.indexOf(current);
  if (curIdx >= 0 && curIdx + 1 < stages.length) {
    const candidate = stages[curIdx + 1];
    const hDist = Math.hypot(
      candidate.position[0] - current.position[0],
      candidate.position[2] - current.position[2]
    );
    const dy = candidate.position[1] - current.position[1];
    if (hDist <= 22 && dy >= -3 && dy <= 10) {
      return {
        nextStage: candidate,
        prevStage: curIdx > 0 ? stages[curIdx - 1] : undefined,
      };
    }
  }

  let bestNext: LevelStage | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    if (s.id === current.id) continue;
    const dy = s.position[1] - current.position[1];
    if (dy < -1.5 || dy > 8.5) continue;
    const hDist = Math.hypot(s.position[0] - current.position[0], s.position[2] - current.position[2]);
    if (hDist > 18) continue;
    const score = hDist - Math.max(0, dy) * 0.45;
    if (score < bestScore) {
      bestScore = score;
      bestNext = s;
    }
  }
  return bestNext ? { nextStage: bestNext } : null;
}

// Module-level zero-GC scratch objects for `useFrame`
const _upVec = new THREE.Vector3(0, 1, 0);
const _normalVec = new THREE.Vector3();
const _ringQuat = new THREE.Quaternion();

interface ActiveGuideProps {
  endlessMode: boolean;
  endlessChunksGenerated: number;
}

function SweetSpotGuide3DActive({ endlessMode, endlessChunksGenerated }: ActiveGuideProps) {
  const arrowGroupRef = useRef<THREE.Group>(null);
  const ringGroupRef = useRef<THREE.Group>(null);
  const outerRingMeshRef = useRef<THREE.Mesh>(null);
  const innerRingMeshRef = useRef<THREE.Mesh>(null);
  const beaconMeshRef = useRef<THREE.Mesh>(null);
  const beadRefs = useRef<(THREE.Mesh | null)[]>(new Array(ARC_BEAD_COUNT).fill(null));

  const lastCheckAtRef = useRef(0);
  const lastPlayerXRef = useRef(Number.NaN);
  const lastPlayerYRef = useRef(Number.NaN);
  const lastPlayerZRef = useRef(Number.NaN);
  const guidanceRef = useRef<CachedJumpGuidance | null>(null);

  const stages = useMemo(
    () => getAllStagesForSession(endlessMode, endlessChunksGenerated),
    [endlessMode, endlessChunksGenerated]
  );

  // Pre-allocate all geometries & materials once; dispose cleanly on unmount
  const resources = useMemo(() => {
    const shaftGeo = new THREE.CylinderGeometry(0.065, 0.09, 0.85, 10);
    shaftGeo.rotateX(Math.PI / 2);
    shaftGeo.translate(0, 0, -0.08);

    const headGeo = new THREE.ConeGeometry(0.22, 0.46, 12);
    headGeo.rotateX(Math.PI / 2);
    headGeo.translate(0, 0, 0.52);

    const arrowHaloGeo = new THREE.RingGeometry(0.24, 0.34, 24);
    arrowHaloGeo.rotateX(-Math.PI / 2);

    const outerRingGeo = new THREE.RingGeometry(0.84, 1.04, 36);
    outerRingGeo.rotateX(-Math.PI / 2);

    const innerRingGeo = new THREE.RingGeometry(0.32, 0.48, 28);
    innerRingGeo.rotateX(-Math.PI / 2);

    const coreDiscGeo = new THREE.CircleGeometry(0.24, 24);
    coreDiscGeo.rotateX(-Math.PI / 2);

    const beaconGeo = new THREE.CylinderGeometry(0.14, 0.46, 1.35, 18, 1, true);
    beaconGeo.translate(0, 0.675, 0);

    const beadGeo = new THREE.SphereGeometry(0.1, 10, 10);

    const arrowMat = new THREE.MeshBasicMaterial({
      color: '#ffdf78',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const cyanAccentMat = new THREE.MeshBasicMaterial({
      color: '#64f5e8',
      transparent: true,
      opacity: 0.86,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const goldRingMat = new THREE.MeshBasicMaterial({
      color: '#ffd86b',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const beaconMat = new THREE.MeshBasicMaterial({
      color: '#5ef2e6',
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const beadMat = new THREE.MeshBasicMaterial({
      color: '#a8fff4',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    return {
      shaftGeo,
      headGeo,
      arrowHaloGeo,
      outerRingGeo,
      innerRingGeo,
      coreDiscGeo,
      beaconGeo,
      beadGeo,
      arrowMat,
      cyanAccentMat,
      goldRingMat,
      beaconMat,
      beadMat,
    };
  }, []);

  useEffect(() => {
    return () => {
      resources.shaftGeo.dispose();
      resources.headGeo.dispose();
      resources.arrowHaloGeo.dispose();
      resources.outerRingGeo.dispose();
      resources.innerRingGeo.dispose();
      resources.coreDiscGeo.dispose();
      resources.beaconGeo.dispose();
      resources.beadGeo.dispose();
      resources.arrowMat.dispose();
      resources.cyanAccentMat.dispose();
      resources.goldRingMat.dispose();
      resources.beaconMat.dispose();
      resources.beadMat.dispose();
    };
  }, [resources]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const leadIdx = runtimeRef.activeLeadIndex;
    const lead = runtimeRef.party[leadIdx] ?? runtimeRef.party[0];
    if (!lead) return;

    const px = lead.pos.x;
    const py = lead.pos.y;
    const pz = lead.pos.z;

    const movedFar =
      Number.isNaN(lastPlayerXRef.current) ||
      Math.abs(px - lastPlayerXRef.current) > 0.65 ||
      Math.abs(py - lastPlayerYRef.current) > 0.55 ||
      Math.abs(pz - lastPlayerZRef.current) > 0.65;

    if (movedFar || t - lastCheckAtRef.current > 0.18) {
      lastCheckAtRef.current = t;
      lastPlayerXRef.current = px;
      lastPlayerYRef.current = py;
      lastPlayerZRef.current = pz;

      const curStage = findNearestStageForPlayer(stages, px, py, pz);
      const nextLink = curStage ? resolveNextUpwardStage(curStage, stages) : null;
      guidanceRef.current =
        curStage && nextLink
          ? computeJumpGuidance(curStage, nextLink.nextStage, nextLink.prevStage)
          : null;
    }

    const g = guidanceRef.current;
    const visible = g !== null;

    if (arrowGroupRef.current) {
      arrowGroupRef.current.visible = visible;
      if (g) {
        const bob = Math.sin(t * 4.2) * 0.14;
        const nudge = Math.sin(t * 4.2) * 0.12;
        arrowGroupRef.current.position.set(
          g.takeoffX + Math.sin(g.launchYaw) * nudge,
          g.takeoffY + 0.72 + bob,
          g.takeoffZ + Math.cos(g.launchYaw) * nudge
        );
        arrowGroupRef.current.rotation.set(0, g.launchYaw, 0);
      }
    }

    if (ringGroupRef.current) {
      ringGroupRef.current.visible = visible;
      if (g) {
        // Flush on top of `nextStage` surface (+0.05 avoids z-fighting)
        ringGroupRef.current.position.set(g.landX, g.landY + 0.05, g.landZ);
        _normalVec.set(g.landNormalX, g.landNormalY, g.landNormalZ).normalize();
        _ringQuat.setFromUnitVectors(_upVec, _normalVec);
        ringGroupRef.current.quaternion.copy(_ringQuat);
        ringGroupRef.current.scale.setScalar(g.ringRadius);
      }
    }

    const pulse = 0.5 + 0.5 * Math.sin(t * 4.6);
    if (outerRingMeshRef.current) {
      const s = 0.94 + pulse * 0.18;
      outerRingMeshRef.current.scale.set(s, 1, s);
    }
    if (innerRingMeshRef.current) {
      innerRingMeshRef.current.rotation.y = t * 1.4;
    }
    if (beaconMeshRef.current) {
      beaconMeshRef.current.scale.set(0.95 + pulse * 0.1, 0.88 + pulse * 0.24, 0.95 + pulse * 0.1);
    }

    resources.cyanAccentMat.opacity = 0.65 + pulse * 0.3;
    resources.goldRingMat.opacity = 0.74 + pulse * 0.24;
    resources.beaconMat.opacity = 0.14 + pulse * 0.12;

    for (let i = 0; i < ARC_BEAD_COUNT; i++) {
      const mesh = beadRefs.current[i];
      if (!mesh) continue;
      mesh.visible = visible;
      if (g) {
        const pt = g.arcBeads[i];
        const wave = 0.5 + 0.5 * Math.sin(t * 5.4 - i * 0.85);
        mesh.position.set(pt[0], pt[1] + wave * 0.07, pt[2]);
        mesh.scale.setScalar(0.75 + wave * 0.55);
      }
    }
  });

  return (
    <group name="taptap-sweetspot-guide">
      {/* Golden-cyan floating directional launch arrow at current stage takeoff edge */}
      <group ref={arrowGroupRef} visible={false}>
        <mesh geometry={resources.shaftGeo} material={resources.cyanAccentMat} frustumCulled={false} />
        <mesh geometry={resources.headGeo} material={resources.arrowMat} frustumCulled={false} />
        <mesh
          geometry={resources.arrowHaloGeo}
          material={resources.goldRingMat}
          position={[0, -0.58, 0]}
          frustumCulled={false}
        />
      </group>

      {/* Pulsing luminous target sweet-spot landing ring on top of nextStage */}
      <group ref={ringGroupRef} visible={false}>
        <mesh
          ref={outerRingMeshRef}
          geometry={resources.outerRingGeo}
          material={resources.cyanAccentMat}
          frustumCulled={false}
        />
        <mesh
          ref={innerRingMeshRef}
          geometry={resources.innerRingGeo}
          material={resources.goldRingMat}
          position={[0, 0.015, 0]}
          frustumCulled={false}
        />
        <mesh
          geometry={resources.coreDiscGeo}
          material={resources.cyanAccentMat}
          position={[0, 0.02, 0]}
          frustumCulled={false}
        />
        <mesh
          ref={beaconMeshRef}
          geometry={resources.beaconGeo}
          material={resources.beaconMat}
          frustumCulled={false}
        />
      </group>

      {/* Subtle golden-cyan jump trajectory beads */}
      {Array.from({ length: ARC_BEAD_COUNT }, (_, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            beadRefs.current[idx] = el;
          }}
          geometry={resources.beadGeo}
          material={resources.beadMat}
          visible={false}
          frustumCulled={false}
        />
      ))}
    </group>
  );
}

/**
 * 3D Landing Sweet-Spot Guidance powered read-only by `jumpPlan.ts` & `levelData.ts`.
 * Completely unmounted (`null`) with zero frame overhead when inactive or expired.
 */
export function SweetSpotGuide3D() {
  const sweetSpotGuideUntilMs = useAdStore((s) => s.sweetSpotGuideUntilMs);
  const endlessMode = useGameStore((s) => s.endlessMode);
  const endlessChunksGenerated = useGameStore((s) => s.endlessChunksGenerated);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const current = Date.now();
    setNowMs(current);
    if (sweetSpotGuideUntilMs <= current) return;
    const remaining = sweetSpotGuideUntilMs - current;
    const id = window.setTimeout(() => {
      setNowMs(Date.now());
    }, remaining + 60);
    return () => window.clearTimeout(id);
  }, [sweetSpotGuideUntilMs]);

  if (sweetSpotGuideUntilMs <= nowMs) {
    return null;
  }

  return (
    <SweetSpotGuide3DActive
      endlessMode={endlessMode}
      endlessChunksGenerated={endlessChunksGenerated}
    />
  );
}
