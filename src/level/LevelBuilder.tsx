import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, CylinderCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { getAllStagesForSession, LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { courseMechanismsRef } from '../physics/courseMechanisms';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { gameSeconds, onlineGame } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';
import { computeFlushBridgePlacement } from '../graphics/alignmentUtils';
import {
  AqueductArchProp,
  BouncyMushroomProp,
  CheckpointLanternProp,
  RuinArchProp,
  SnowShrineProp,
  SummitTempleAltarProp,
  useExtractedV11Mesh,
  useScenicMaterialSet,
  useV11PreparedScene,
} from '../components/ScenicModules';
import { ChunkFoliageEcosystem, FoliageWindTicker } from '../components/FoliageEcosystem';

// Module-level zero-GC constants & scratch objects
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _tmpCol = new THREE.Color();

type MaterialSet = ReturnType<typeof useScenicMaterialSet>;

/**
 * Safely merges multiple Three.js BufferGeometries (Box, Cylinder, Torus, Tube, Octahedron)
 * into ONE draw-call BufferGeometry with guaranteed position + normal + uv attributes.
 */
function mergePartGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const raw of parts) {
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    totalVerts += count;
    normalized.push(g);
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);

  let off = 0;
  for (const g of normalized) {
    const count = g.attributes.position.count;
    pos.set(g.attributes.position.array as Float32Array, off * 3);
    norm.set(g.attributes.normal.array as Float32Array, off * 3);
    if (g.attributes.uv) {
      uv.set(g.attributes.uv.array as Float32Array, off * 2);
    }
    off += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return merged;
}

function makeTransformedGeom(
  geom: THREE.BufferGeometry,
  tx = 0,
  ty = 0,
  tz = 0,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  if (rx) geom.rotateX(rx);
  if (ry) geom.rotateY(ry);
  if (rz) geom.rotateZ(rz);
  if (tx || ty || tz) geom.translate(tx, ty, tz);
  return geom;
}

function selectDeckMaterial(stage: LevelStage, mats: MaterialSet) {
  switch (stage.zone) {
    case 'celestial':
      return mats.temple;
    case 'snowpeak':
      return mats.snowTop;
    case 'pillars':
      return mats.basaltStone;
    case 'windmill':
      return mats.autumnStone;
    case 'aqueduct':
      return mats.aqueductStone;
    case 'tundra':
    default:
      return stage.propTag === 'ruin_gate' ? mats.stone : mats.grassTop;
  }
}

function selectRimMaterial(stage: LevelStage, mats: MaterialSet) {
  if (stage.zone === 'celestial') return mats.temple;
  if (stage.zone === 'snowpeak') return mats.snowTop;
  if (stage.zone === 'aqueduct') return mats.aqueductStone;
  if (stage.zone === 'pillars') return mats.basaltStone;
  if (stage.zone === 'windmill') return mats.autumnStone;
  return mats.stone;
}

function useObstacleRegistration(id: string, x: number, y: number, z: number, radius: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    runtimeRef.obstaclePosts.set(id, { id, x, y, z, radius });
    return () => {
      runtimeRef.obstaclePosts.delete(id);
    };
  }, [id, x, y, z, radius, enabled]);
}

// Shared unit plateau geometries for zero-allocation InstancedMesh batching (top flush at Y=0.000m!)
const SHARED_ROUND_TOP_GEOM = new THREE.CylinderGeometry(0.5, 0.465, 0.38, 24);
const SHARED_ROUND_RIM_GEOM = new THREE.CylinderGeometry(0.47, 0.39, 0.36, 18);
const SHARED_UNIT_BOX_GEOM = new THREE.BoxGeometry(1, 1, 1);

/**
 * v13 Single-Draw-Call Pure bpy + Cycles GPU Baked Instanced Platform & Understructure Batcher:
 * Renders floating island bases, carved stepping pillars, twin-arch stone viaduct bridges,
 * carved stone beams, cantilever stone stairs, boost ramp hulls, AND all static plateau decks/rims
 * in unified InstancedMesh draw calls with accurate world bounding spheres for frustum culling!
 * Every walkable top surface is hard-verified flush at exact stage Y (<= 0.005m error).
 */
function ChunkInstancedUnderstructures({ stages, mats }: { stages: LevelStage[]; mats: MaterialSet }) {
  const islandBase = useExtractedV11Mesh('/assets/models/v11_sky_island_base.glb', '#ffedc4', 0.40);
  const pillarMesh = useExtractedV11Mesh('/assets/models/v11_carved_pillar.glb', '#ffedc4', 0.42);
  const archBridgeMesh = useExtractedV11Mesh('/assets/models/v11_stone_arch_bridge.glb', '#ffedc4', 0.42);
  const stoneBeamMesh = useExtractedV11Mesh('/assets/models/v11_carved_stone_beam.glb', '#ffe2a6', 0.40);
  const cantileverMesh = useExtractedV11Mesh('/assets/models/v11_cantilever_stone_stairs.glb', '#ffe2a6', 0.44);
  const boostRampMesh = useExtractedV11Mesh('/assets/models/v11_rune_boost_ramp.glb', '#ffe9a8', 0.46);

  const islandRef = useRef<THREE.InstancedMesh>(null);
  const pillarRef = useRef<THREE.InstancedMesh>(null);
  const archBridgeRef = useRef<THREE.InstancedMesh>(null);
  const stoneBeamRef = useRef<THREE.InstancedMesh>(null);
  const cantileverRef = useRef<THREE.InstancedMesh>(null);
  const boostRampRef = useRef<THREE.InstancedMesh>(null);
  const celTopRef = useRef<THREE.InstancedMesh>(null);
  const celGoldRef = useRef<THREE.InstancedMesh>(null);
  const celBaseRef = useRef<THREE.InstancedMesh>(null);

  interface UnderItem {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    ry: number;
    quat?: THREE.Quaternion;
  }

  const buckets = useMemo(() => {
    const islands: UnderItem[] = [];
    const pillars: UnderItem[] = [];
    const brokenBridges: UnderItem[] = [];
    const timberBeams: UnderItem[] = [];
    const cantilevers: UnderItem[] = [];
    const boostRamps: UnderItem[] = [];
    const celTops: UnderItem[] = [];
    const celGolds: UnderItem[] = [];
    const celBases: UnderItem[] = [];
    const roundByBiome = new Map<
      string,
      { deckMat: THREE.Material; rimMat: THREE.Material; tops: UnderItem[]; rims: UnderItem[] }
    >();

    for (const s of stages) {
      const [x, y, z] = s.position;
      const [w, h, d] = s.size;
      const yawJitter = (s.index * 1.37) % (Math.PI * 2);

      if (s.type === 'static') {
        if (s.zone === 'celestial') {
          celTops.push({ x, y: y - 0.16, z, sx: w, sy: 0.32, sz: d, ry: 0 });
          celGolds.push({ x, y: y - 0.36, z, sx: w + 0.14, sy: 0.12, sz: d + 0.14, ry: 0 });
          celBases.push({ x, y: y - 0.62, z, sx: w * 0.9, sy: 0.42, sz: d * 0.9, ry: 0 });
        } else {
          const bKey = s.zone === 'tundra' && s.propTag === 'ruin_gate' ? 'tundra_stone' : s.zone;
          let group = roundByBiome.get(bKey);
          if (!group) {
            group = {
              deckMat: selectDeckMaterial(s, mats),
              rimMat: selectRimMaterial(s, mats),
              tops: [],
              rims: [],
            };
            roundByBiome.set(bKey, group);
          }
          const diam = Math.min(w, d);
          group.tops.push({ x, y: y - 0.19, z, sx: diam, sy: 1, sz: diam, ry: 0 });
          group.rims.push({ x, y: y - 0.54, z, sx: diam, sy: 1, sz: diam, ry: 0 });
        }
      }

      if (
        (s.type === 'static' ||
          s.type === 'bounce' ||
          s.type === 'ruin_gauntlet') &&
        islandBase
      ) {
        const sx = (w * 1.0) / Math.max(islandBase.size.x, 0.1);
        const szScale = (d * 1.0) / Math.max(islandBase.size.z, 0.1);
        const targetH = Math.max(h * 1.18, Math.min(w, d) * 0.68);
        const sy = targetH / Math.max(islandBase.size.y, 0.1);
        islands.push({
          x,
          y: y - 0.34,
          z,
          sx,
          sy,
          sz: szScale,
          ry: s.type === 'ruin_gauntlet' ? (s.rotationY ?? 0) : yawJitter,
        });
      } else if (s.type === 'pillar' && pillarMesh) {
        const sx = (w * 1.0) / Math.max(pillarMesh.size.x, 0.1);
        const szScale = (d * 1.0) / Math.max(pillarMesh.size.z, 0.1);
        const sy = Math.max(h * 0.85, w * 1.55) / Math.max(pillarMesh.size.y, 0.1);
        pillars.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'broken_bridge' && archBridgeMesh) {
        const sx = w / Math.max(archBridgeMesh.size.x, 0.1);
        const sy = Math.max(h * 1.55, w * 0.74) / Math.max(archBridgeMesh.size.y, 0.1);
        const szScale = d / Math.max(archBridgeMesh.size.z, 0.1);
        brokenBridges.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'narrow_beam' && stoneBeamMesh) {
        const sx = w / Math.max(stoneBeamMesh.size.x, 0.1);
        const sy = Math.max(h * 1.05, 0.96) / Math.max(stoneBeamMesh.size.y, 0.1);
        const szScale = d / Math.max(stoneBeamMesh.size.z, 0.1);
        timberBeams.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'cantilever_ledge' && s.cantilever && cantileverMesh) {
        const cfg = s.cantilever;
        const wingLenActual = cfg.wingLen * 0.78 + cfg.wingWidth * 0.45;
        const sx = cfg.wingWidth / Math.max(cantileverMesh.size.x, 0.1);
        const sy = Math.max(h * 1.35, 1.55) / Math.max(cantileverMesh.size.y, 0.1);
        const szScale = wingLenActual / Math.max(cantileverMesh.size.z, 0.1);
        const ent = cfg.entryPoint;
        const ext = cfg.exitPoint;
        const mid1x = (ent[0] + x) * 0.5;
        const mid1z = (ent[2] + z) * 0.5;
        const mid2x = (x + ext[0]) * 0.5;
        const mid2z = (z + ext[2]) * 0.5;
        const outYaw = Math.atan2(ext[0] - x, ext[2] - z);
        cantilevers.push(
          { x: mid1x, y, z: mid1z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 },
          { x: mid2x, y, z: mid2z, sx, sy, sz: szScale, ry: outYaw }
        );
      } else if (s.type === 'boost_ramp' && s.boostRamp && boostRampMesh) {
        const cfg = s.boostRamp;
        const placed = computeFlushBridgePlacement(cfg.start, cfg.end, 0.06);
        const sx = cfg.width / Math.max(boostRampMesh.size.x, 0.1);
        const szScale = placed.slopeLen / Math.max(boostRampMesh.size.z, 0.1);
        boostRamps.push({
          x: placed.mid[0],
          y: placed.mid[1],
          z: placed.mid[2],
          sx,
          sy: 1.0,
          sz: szScale,
          ry: 0,
          quat: placed.quat.clone(),
        });
      }
    }
    return {
      islands,
      pillars,
      brokenBridges,
      timberBeams,
      cantilevers,
      boostRamps,
      celTops,
      celGolds,
      celBases,
      roundGroups: Array.from(roundByBiome.entries()),
    };
  }, [stages, mats, islandBase, pillarMesh, archBridgeMesh, stoneBeamMesh, cantileverMesh, boostRampMesh]);

  const fillInstanced = (mesh: THREE.InstancedMesh | null, items: UnderItem[]) => {
    if (!mesh || items.length === 0) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      _dummy.position.set(it.x, it.y, it.z);
      if (it.quat) _dummy.quaternion.copy(it.quat);
      else _dummy.rotation.set(0, it.ry, 0);
      _dummy.scale.set(it.sx, it.sy, it.sz);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  };

  useEffect(() => {
    fillInstanced(islandRef.current, buckets.islands);
    fillInstanced(pillarRef.current, buckets.pillars);
    fillInstanced(archBridgeRef.current, buckets.brokenBridges);
    fillInstanced(stoneBeamRef.current, buckets.timberBeams);
    fillInstanced(cantileverRef.current, buckets.cantilevers);
    fillInstanced(boostRampRef.current, buckets.boostRamps);
    fillInstanced(celTopRef.current, buckets.celTops);
    fillInstanced(celGoldRef.current, buckets.celGolds);
    fillInstanced(celBaseRef.current, buckets.celBases);
  }, [buckets]);

  return (
    <group name="chunk-instanced-understructures">
      {buckets.roundGroups.map(([bKey, grp]) => (
        <InstancedRoundBiomeBatch
          key={bKey}
          deckMat={grp.deckMat}
          rimMat={grp.rimMat}
          tops={grp.tops}
          rims={grp.rims}
        />
      ))}
      {buckets.celTops.length > 0 && (
        <>
          <instancedMesh
            ref={celTopRef}
            args={[SHARED_UNIT_BOX_GEOM, mats.temple, buckets.celTops.length]}
            castShadow
            receiveShadow
          />
          <instancedMesh
            ref={celGoldRef}
            args={[SHARED_UNIT_BOX_GEOM, mats.goldAccent, buckets.celGolds.length]}
          />
          <instancedMesh
            ref={celBaseRef}
            args={[SHARED_UNIT_BOX_GEOM, mats.temple, buckets.celBases.length]}
          />
        </>
      )}
      {islandBase && buckets.islands.length > 0 && (
        <instancedMesh
          ref={islandRef}
          args={[islandBase.geom, islandBase.mat, buckets.islands.length]}
          receiveShadow
        />
      )}
      {pillarMesh && buckets.pillars.length > 0 && (
        <instancedMesh
          ref={pillarRef}
          args={[pillarMesh.geom, pillarMesh.mat, buckets.pillars.length]}
          castShadow
          receiveShadow
        />
      )}
      {archBridgeMesh && buckets.brokenBridges.length > 0 && (
        <instancedMesh
          ref={archBridgeRef}
          args={[archBridgeMesh.geom, archBridgeMesh.mat, buckets.brokenBridges.length]}
          castShadow
          receiveShadow
        />
      )}
      {stoneBeamMesh && buckets.timberBeams.length > 0 && (
        <instancedMesh
          ref={stoneBeamRef}
          args={[stoneBeamMesh.geom, stoneBeamMesh.mat, buckets.timberBeams.length]}
          castShadow
          receiveShadow
        />
      )}
      {cantileverMesh && buckets.cantilevers.length > 0 && (
        <instancedMesh
          ref={cantileverRef}
          args={[cantileverMesh.geom, cantileverMesh.mat, buckets.cantilevers.length]}
          castShadow
          receiveShadow
        />
      )}
      {boostRampMesh && buckets.boostRamps.length > 0 && (
        <instancedMesh
          ref={boostRampRef}
          args={[boostRampMesh.geom, boostRampMesh.mat, buckets.boostRamps.length]}
          castShadow
          receiveShadow
        />
      )}
    </group>
  );
}

function InstancedRoundBiomeBatch({
  deckMat,
  rimMat,
  tops,
  rims,
}: {
  deckMat: THREE.Material;
  rimMat: THREE.Material;
  tops: { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }[];
  rims: { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }[];
}) {
  const topRef = useRef<THREE.InstancedMesh>(null);
  const rimRef = useRef<THREE.InstancedMesh>(null);
  const topMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  useEffect(() => {
    const fill = (
      mesh: THREE.InstancedMesh | null,
      items: { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }[]
    ) => {
      if (!mesh || items.length === 0) return;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        _dummy.position.set(it.x, it.y, it.z);
        _dummy.rotation.set(0, it.ry, 0);
        _dummy.scale.set(it.sx, it.sy, it.sz);
        _dummy.updateMatrix();
        mesh.setMatrixAt(i, _dummy.matrix);
      }
      mesh.count = items.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    };
    fill(topRef.current, tops);
    fill(rimRef.current, rims);
  }, [tops, rims]);

  return (
    <>
      <instancedMesh
        ref={topRef}
        args={[SHARED_ROUND_TOP_GEOM, topMats, tops.length]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={rimRef}
        args={[SHARED_ROUND_RIM_GEOM, rimMat, rims.length]}
        receiveShadow
      />
    </>
  );
}

function StaticPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const unlockedCheckpoints = useGameStore((s) => s.unlockedCheckpoints);
  const cpActive = stage.checkpoint ? unlockedCheckpoints.includes(stage.checkpoint.id) : false;

  const hasLantern = Boolean(stage.checkpoint && !stage.isSummit);
  const lanternX = x - w * 0.25;
  const lanternZ = z + d * 0.19;
  // Smooth collider radius matched to pagoda eaves & pillars -> ZERO pavilion clipping!
  useObstacleRegistration(`${stage.id}_cp`, lanternX, y + 1.0, lanternZ, 0.92, chunkActive && hasLantern);

  const hasRuinArch = stage.propTag === 'ruin_gate' || stage.propTag === 'ruin_arch';
  const hasAqueductArch = stage.propTag === 'aqueduct_arch';
  const hasSnowShrine = stage.propTag === 'snow_shrine';
  const hasAnyArch = hasRuinArch || hasAqueductArch || hasSnowShrine;
  const archX = x;
  const archZ = z - d * 0.24;
  const baseArchScale = stage.propTag === 'ruin_gate' ? 0.94 : 0.80;
  const archScale = Math.round(baseArchScale * Math.min(1, w / 6.2) * 100) / 100;
  // Exact measured pillar span matching v11_sky_torii_arch.glb & spawnSafety.ts (left x=-1.75, right x=+1.83)
  const pillarLeftX = hasRuinArch ? -1.75 * archScale : -2.05 * archScale;
  const pillarRightX = hasRuinArch ? 1.83 * archScale : 2.05 * archScale;
  const pillarColRadius = hasRuinArch ? 0.56 * archScale : 0.54 * Math.min(1, w / 6.2);
  useObstacleRegistration(`${stage.id}_archL`, archX + pillarLeftX, y + 1.6, archZ, pillarColRadius + 0.08, chunkActive && hasAnyArch && w >= 4.4);
  useObstacleRegistration(`${stage.id}_archR`, archX + pillarRightX, y + 1.6, archZ, pillarColRadius + 0.08, chunkActive && hasAnyArch && w >= 4.4);

  const summitScale = stage.isSummit ? Math.min(1, w / 11.8) : 1;
  const summitOffZ = -3.4 * summitScale;

  const useRoundedPlateau = stage.zone !== 'celestial';
  // Exact 1:1 visual-to-physics circular radius (visual decks & rims are batch-instanced in ChunkInstancedUnderstructures!)
  const cylRadius = Math.min(w, d) * 0.5;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        {useRoundedPlateau ? (
          <CylinderCollider args={[h / 2, cylRadius]} friction={0.86} restitution={0} />
        ) : (
          <CuboidCollider args={[w * 0.5, h / 2, d * 0.5]} friction={0.86} restitution={0} />
        )}

        {stage.zone === 'aqueduct' && w >= 4.2 && (
          <group position={[0, h / 2, 0]}>
            {[-1, 1].map((side) => (
              <mesh
                key={side}
                position={[side * (cylRadius * 0.88), -0.02, 0]}
                receiveShadow
                material={mats.goldAccent}
              >
                {/* Flush inlaid bronze trim strips on aqueduct terraces (zero raised lip!) */}
                <boxGeometry args={[0.14, 0.04, cylRadius * 0.78]} />
              </mesh>
            ))}
          </group>
        )}
      </RigidBody>

      {/* Biome-Dedicated Monument Landmarks with full Twin Pillar + Overhead Lintel smooth colliders */}
      {hasAnyArch && w >= 4.4 && (
        <group>
          {hasAqueductArch ? (
            <AqueductArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale * 0.92} />
          ) : hasSnowShrine ? (
            <SnowShrineProp position={[archX, y, archZ]} rotationY={0} scale={archScale * 0.95} />
          ) : (
            <RuinArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale} />
          )}
          <RigidBody type="fixed" position={[archX, y, archZ]} colliders={false}>
            <CylinderCollider position={[pillarLeftX, 2.2 * archScale, 0]} args={[2.2 * archScale, pillarColRadius]} friction={0} />
            <CylinderCollider position={[pillarRightX, 2.2 * archScale, 0]} args={[2.2 * archScale, pillarColRadius]} friction={0} />
            {/* Overhead lintel collider prevents jumping straight through arch crown */}
            <CuboidCollider position={[0, 4.45 * archScale, 0]} args={[Math.abs(pillarRightX) + 0.75 * archScale, 0.42 * archScale, 0.55 * archScale]} friction={0} />
          </RigidBody>
        </group>
      )}

      {stage.propTag === 'temple_sanctuary' && w >= 5.2 && (
        <group position={[x, y, z]}>
          {[-1, 1].map((side) => (
            <group key={side} position={[side * (w * 0.36), 0, -d * 0.3]}>
              <RigidBody type="fixed" position={[0, 2.1, 0]} colliders={false}>
                <CylinderCollider args={[2.1, 0.38]} friction={0} />
                <mesh castShadow material={mats.temple}>
                  <cylinderGeometry args={[0.28, 0.34, 4.2, 10]} />
                </mesh>
              </RigidBody>
              <mesh position={[0, 4.32, 0]} material={mats.goldAccent}>
                <cylinderGeometry args={[0.44, 0.32, 0.3, 10]} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Ornate Pagoda Shrine Lantern with generous smooth anti-clip CylinderCollider */}
      {hasLantern && (
        <RigidBody type="fixed" position={[lanternX, y, lanternZ]} colliders={false}>
          <CylinderCollider position={[0, 1.25, 0]} args={[1.25, 0.90]} friction={0} restitution={0} />
          <CheckpointLanternProp active={cpActive} scale={0.68} chunkActive={chunkActive} />
        </RigidBody>
      )}

      {/* Grand Summit Temple Sanctuary with 1:1 scaled altar & temple-wall colliders */}
      {stage.isSummit && (
        <group>
          <SummitTempleAltarProp position={[x, y, z]} chunkActive={chunkActive} scale={summitScale} />
          <RigidBody type="fixed" position={[x, y, z + summitOffZ]} colliders={false}>
            <CuboidCollider position={[0, 2.2 * summitScale, -1.55 * summitScale]} args={[3.4 * summitScale, 2.2 * summitScale, 0.85 * summitScale]} friction={0} />
            <CylinderCollider position={[-2.45 * summitScale, 2.1 * summitScale, 0.7 * summitScale]} args={[2.1 * summitScale, 0.52 * summitScale]} friction={0} />
            <CylinderCollider position={[2.45 * summitScale, 2.1 * summitScale, 0.7 * summitScale]} args={[2.1 * summitScale, 0.52 * summitScale]} friction={0} />
          </RigidBody>
        </group>
      )}
    </group>
  );
}

function PillarPlatform({ stage }: { stage: LevelStage }) {
  const [x, y, z] = stage.position;
  const [w, h] = stage.size;
  const r = w * 0.5;
  const yaw = stage.rotationY ?? 0;

  return (
    <RigidBody type="fixed" position={[x, y, z]} rotation={[0, yaw, 0]} colliders={false}>
      {/* Continuous smooth 1.56m grab-zone CylinderCollider (ZERO capital overhang lip!) + deep column shaft collider */}
      <CylinderCollider position={[0, -0.78, 0]} args={[0.78, r]} friction={0.86} restitution={0} />
      <CylinderCollider
        position={[0, -Math.max(1.5, h * 0.52), 0]}
        args={[Math.max(1.0, h * 0.42), r * 0.85]}
        friction={0}
        restitution={0}
      />
    </RigidBody>
  );
}

function BouncePlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const bounce = stage.bounce ?? { power: PHYSICS.BOUNCE_VELOCITY, radius: 1.5 };
  const r = Math.min(w, d) * 0.5;
  // Scale lotus dais 1:1 with compact v12 bounce pad diameter (4.5m baseline -> scale 1.0)
  const lotusScale = Math.min(1.0, Math.min(w, d) / 4.5);

  useEffect(() => {
    runtimeRef.bouncePads.set(stage.id, {
      id: stage.id,
      center: new THREE.Vector3(x, y + 1.35 * lotusScale, z),
      radius: bounce.radius,
      power: bounce.power,
      lastBounceTime: -10,
    });
    return () => {
      runtimeRef.bouncePads.delete(stage.id);
    };
  }, [stage.id, x, y, z, bounce.radius, bounce.power, lotusScale]);

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CylinderCollider args={[h / 2, r]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[r, r * 0.9, 0.38, 20]} />
        </mesh>
      </RigidBody>

      <RigidBody type="fixed" position={[x, y + 0.55 * lotusScale, z]} colliders={false}>
        {/* Compact zero-friction inner cap scaled 1:1 with lotus dais inside glowing bounce ring */}
        <CylinderCollider args={[0.55 * lotusScale, bounce.radius * 0.62]} friction={0} restitution={0} />
      </RigidBody>
      <BouncyMushroomProp
        position={[x, y, z]}
        lastBounceTimeGetter={() => runtimeRef.bouncePads.get(stage.id)?.lastBounceTime ?? -10}
        chunkActive={chunkActive}
        scale={lotusScale}
      />
    </group>
  );
}

/**
 * MERGED 3-Draw-Call 3D Multi-Plank Hanging Rope Bridge / Stepped Marble Celestial Stairs!
 * - Compresses ~120 separate plank/post/knot/rope meshes into JUST 3 merged draw calls!
 * - Extended +0.36m flush transition ramp collider + smooth zero-friction invisible side handrail guard colliders!
 */
function BridgePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const isTempleStairs = stage.propTag === 'temple_stairs' || stage.zone === 'celestial';

  const geom = useMemo(() => {
    const start = stage.bridgeStart ?? stage.position;
    const end = stage.bridgeEnd ?? [stage.position[0], stage.position[1], stage.position[2] - 10];
    const width = stage.bridgeWidth ?? stage.size[0];
    const thickness = stage.size[1];
    const placed = computeFlushBridgePlacement(start, end, 0.14);

    const plankStep = isTempleStairs ? 0.62 : 0.48;
    const plankCount = Math.max(8, Math.floor(placed.slopeLen / plankStep));
    const postCount = Math.max(4, Math.round(placed.slopeLen / 2.75) + 1);
    const postZ = Array.from(
      { length: postCount },
      (_, i) => -placed.slopeLen * 0.47 + (i / (postCount - 1)) * placed.slopeLen * 0.94
    );

    const deckParts: THREE.BufferGeometry[] = [];
    const ropeParts: THREE.BufferGeometry[] = [];
    const crystalParts: THREE.BufferGeometry[] = [];

    // Twin heavy underside stringers
    for (const side of [-1, 1]) {
      deckParts.push(
        makeTransformedGeom(new THREE.BoxGeometry(0.24, 0.24, placed.slopeLen * 0.98), side * (width * 0.34), -0.26, 0)
      );
    }

    // Individual 3D beveled planks or stepped marble risers merged into ONE draw call!
    for (let i = 0; i < plankCount; i++) {
      const t = (i + 0.5) / plankCount - 0.5;
      const zLocal = t * placed.slopeLen;
      if (isTempleStairs) {
        deckParts.push(
          makeTransformedGeom(new THREE.BoxGeometry(width, 0.22, plankStep * 0.88), 0, -0.09, zLocal)
        );
        ropeParts.push(
          makeTransformedGeom(new THREE.BoxGeometry(width + 0.06, 0.04, 0.09), 0, 0.025, zLocal + plankStep * 0.36)
        );
      } else {
        const seed = Math.sin(stage.index * 19.3 + i * 7.7);
        const wJit = seed * 0.08;
        const rJit = Math.cos(stage.index * 11 + i * 5.3) * 0.025;
        const yJit = seed * 0.014;
        deckParts.push(
          makeTransformedGeom(
            new THREE.BoxGeometry(width + wJit, 0.13, plankStep - 0.07),
            0,
            -0.075 + yJit,
            zLocal,
            0,
            0,
            rJit
          )
        );
        if (i % 3 === 0) {
          ropeParts.push(
            makeTransformedGeom(new THREE.BoxGeometry(0.14, 0.22, 0.11), width * 0.35, -0.155 + yJit, zLocal),
            makeTransformedGeom(new THREE.BoxGeometry(0.14, 0.22, 0.11), -width * 0.35, -0.155 + yJit, zLocal)
          );
        }
      }
    }

    const buildCatenaryRope = (xOff: number, railHeight: number, sagDepth: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < postZ.length - 1; i++) {
        const z0 = postZ[i];
        const z1 = postZ[i + 1];
        const sub = 5;
        for (let k = 0; k < sub; k++) {
          const u = k / sub;
          const sag = Math.sin(u * Math.PI) * sagDepth;
          pts.push(new THREE.Vector3(xOff, railHeight - sag, THREE.MathUtils.lerp(z0, z1, u)));
        }
      }
      pts.push(new THREE.Vector3(xOff, railHeight, postZ[postZ.length - 1]));
      const curve = new THREE.CatmullRomCurve3(pts);
      return new THREE.TubeGeometry(curve, Math.max(14, (postZ.length - 1) * 6), isTempleStairs ? 0.055 : 0.048, 5, false);
    };

    for (const side of [-1, 1]) {
      const xOff = side * (width * 0.5 - 0.12);
      ropeParts.push(buildCatenaryRope(xOff, 0.92, isTempleStairs ? 0.02 : 0.16));
      ropeParts.push(buildCatenaryRope(xOff, 0.48, isTempleStairs ? 0.01 : 0.11));

      for (let idx = 0; idx < postZ.length; idx++) {
        const pz = postZ[idx];
        deckParts.push(makeTransformedGeom(new THREE.CylinderGeometry(0.085, 0.105, 1.12, 7), xOff, 0.48, pz));
        ropeParts.push(
          makeTransformedGeom(new THREE.TorusGeometry(0.105, 0.032, 5, 9), xOff, 0.90, pz, Math.PI / 2),
          makeTransformedGeom(new THREE.TorusGeometry(0.11, 0.028, 5, 9), xOff, 0.46, pz, Math.PI / 2)
        );
        if (idx % 2 === 0) {
          crystalParts.push(makeTransformedGeom(new THREE.OctahedronGeometry(0.13, 0), xOff, 1.12, pz));
        }
      }
    }

    return {
      ...placed,
      width,
      thickness,
      mergedDeck: mergePartGeometries(deckParts),
      mergedRope: mergePartGeometries(ropeParts),
      mergedCrystals: crystalParts.length > 0 ? mergePartGeometries(crystalParts) : null,
    };
  }, [stage, isTempleStairs]);

  useEffect(() => {
    return () => {
      geom.mergedDeck.dispose();
      geom.mergedRope.dispose();
      geom.mergedCrystals?.dispose();
    };
  }, [geom]);

  const deckMat = isTempleStairs ? mats.temple : mats.wood;
  const ropeMat = isTempleStairs ? mats.goldAccent : mats.hempRope;

  return (
    <RigidBody type="fixed" position={geom.mid} quaternion={geom.quat} colliders={false}>
      {/* Extended (+0.34m) deep zero-friction ramp collider (min 0.74m thick -> ZERO high-speed drop tunneling!) */}
      <CuboidCollider
        position={[0, -Math.max(0.37, geom.thickness * 0.5), 0]}
        args={[geom.width * 0.5, Math.max(0.37, geom.thickness * 0.5), geom.slopeLen * 0.5 + 0.34]}
        friction={0}
        restitution={0}
      />
      {/* Smooth zero-friction invisible side handrail guard colliders pulled back at bridge ends for clean oblique entries! */}
      <CuboidCollider
        position={[-(geom.width * 0.5 - 0.06), 0.52, 0]}
        args={[0.10, 0.52, geom.slopeLen * 0.44]}
        friction={0}
        restitution={0}
      />
      <CuboidCollider
        position={[geom.width * 0.5 - 0.06, 0.52, 0]}
        args={[0.10, 0.52, geom.slopeLen * 0.44]}
        friction={0}
        restitution={0}
      />

      {/* JUST 3 Draw Calls total for the entire detailed 3D plank bridge! */}
      <mesh geometry={geom.mergedDeck} material={deckMat} castShadow receiveShadow />
      <mesh geometry={geom.mergedRope} material={ropeMat} receiveShadow />
      {geom.mergedCrystals && (
        <mesh geometry={geom.mergedCrystals}>
          <meshStandardMaterial color="#fff0b8" emissive="#ffaa38" emissiveIntensity={1.6} />
        </mesh>
      )}
    </RigidBody>
  );
}

function CrumblePlatform({
  stage,
  chunkActive,
}: {
  stage: LevelStage;
  chunkActive: boolean;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const meshGroupRef = useRef<THREE.Group>(null);
  const warnRingMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const slabAsset = useExtractedV11Mesh('/assets/models/v11_crumble_rune_slab.glb', '#ffbb66', 0.50);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const dropOffsetRef = useRef(0);
  const prevStateRef = useRef<'solid' | 'shaking' | 'fallen'>('solid');

  useEffect(() => {
    runtimeRef.crumblePlatforms.set(stage.id, {
      id: stage.id,
      center: new THREE.Vector3(x, y, z),
      halfSize: new THREE.Vector3(w / 2, h / 2, d / 2),
      state: 'solid',
      timer: 0,
    });
    return () => {
      runtimeRef.crumblePlatforms.delete(stage.id);
    };
  }, [stage.id, x, y, z, w, h, d]);

  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((state, delta) => {
    if (!chunkActive) return;
    const dt = Math.min(delta, 0.05);
    const entry = runtimeRef.crumblePlatforms.get(stage.id);
    const body = bodyRef.current;
    if (!entry || !body) return;

    if (onlineGame) {
      // Only an acknowledged trigger can start an online collapse. Derive
      // both visual and collision state from the same paused room clock.
      const beganAt = runtimeRef.crumbleStarts.get(stage.id);
      const age = beganAt === undefined ? Infinity : Math.max(0, gameSeconds() - beganAt);
      if (age >= PHYSICS.CRUMBLE_DELAY + PHYSICS.CRUMBLE_RESPAWN) {
        if (beganAt !== undefined) runtimeRef.crumbleStarts.delete(stage.id);
        entry.state = 'solid';
        entry.timer = 0;
      } else if (age < PHYSICS.CRUMBLE_DELAY) {
        entry.state = 'shaking';
        entry.timer = age;
      } else {
        entry.state = 'fallen';
        entry.timer = age - PHYSICS.CRUMBLE_DELAY;
        dropOffsetRef.current = entry.timer * (4.8 + 7.5 * entry.timer);
      }
    } else if (entry.state === 'shaking') {
      entry.timer += dt;
      if (entry.timer >= PHYSICS.CRUMBLE_DELAY) {
        entry.state = 'fallen';
        entry.timer = 0;
        dropOffsetRef.current = 0;
      }
    } else if (entry.state === 'fallen') {
      entry.timer += dt;
      dropOffsetRef.current += dt * (4.8 + entry.timer * 15.0);
      if (entry.timer >= PHYSICS.CRUMBLE_RESPAWN) {
        entry.state = 'solid';
        entry.timer = 0;
      }
    }

    if (entry.state !== prevStateRef.current) {
      if (entry.state === 'shaking') soundEngine.playCrumbleRumble();
      if (entry.state === 'fallen' || prevStateRef.current === 'fallen') {
        body.setNextKinematicTranslation({ x, y: entry.state === 'fallen' ? y - 400 : y - h / 2, z });
      }
    }
    prevStateRef.current = entry.state;

    if (meshGroupRef.current && warnRingMatRef.current) {
      if (entry.state === 'solid') {
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(x, y, z);
        meshGroupRef.current.scale.setScalar(1);
        warnRingMatRef.current.emissive.set('#ff8f32');
        warnRingMatRef.current.emissiveIntensity = 0.55;
        warnRingMatRef.current.opacity = 0.28;
      } else if (entry.state === 'shaking') {
        const progress = THREE.MathUtils.clamp(entry.timer / PHYSICS.CRUMBLE_DELAY, 0, 1);
        const jitter = 0.04 + progress * 0.14;
        const t = (onlineGame ? gameSeconds() : state.clock.elapsedTime) * 54;
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(
          x + Math.sin(t) * jitter,
          y + Math.cos(t * 1.3) * jitter * 0.45,
          z + Math.cos(t * 0.9) * jitter
        );
        meshGroupRef.current.scale.setScalar(1);
        warnRingMatRef.current.emissive.set('#ff3d0e');
        warnRingMatRef.current.emissiveIntensity = 1.6 + progress * 3.0;
        warnRingMatRef.current.opacity = 0.65 + progress * 0.35;
      } else {
        const visible = entry.timer < 1.1;
        meshGroupRef.current.visible = visible;
        if (visible) {
          meshGroupRef.current.position.set(x, y - dropOffsetRef.current, z);
          meshGroupRef.current.scale.setScalar(Math.max(0.05, 1 - entry.timer / 1.1));
        }
      }
    }
  });

  const r = Math.min(w, d) * 0.5;
  const slabScale = useMemo<[number, number, number]>(() => {
    if (!slabAsset) return [w, h, d];
    return [
      w / Math.max(slabAsset.size.x, 0.1),
      Math.max(h * 0.92, 0.96) / Math.max(slabAsset.size.y, 0.1),
      d / Math.max(slabAsset.size.z, 0.1),
    ];
  }, [slabAsset, w, h, d]);

  return (
    <group>
      <RigidBody ref={bodyRef} type="kinematicPosition" ccd position={[x, y - h / 2, z]} colliders={false}>
        {/* Exact circular CylinderCollider matching flat-top v11_crumble_rune_slab.glb perimeter & >=1.1m thickness! */}
        <CylinderCollider args={[Math.max(0.55, h / 2), r]} friction={0.86} restitution={0} />
      </RigidBody>

      <group ref={meshGroupRef} position={[x, y, z]}>
        {slabAsset && (
          <mesh
            geometry={slabAsset.geom}
            material={slabAsset.mat}
            scale={slabScale}
            castShadow
            receiveShadow
          />
        )}
        <mesh position={[0, -0.04, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r * 0.97, 0.045, 6, 20]} />
          <meshStandardMaterial
            ref={warnRingMatRef}
            color="#ffba6b"
            emissive="#ff8f32"
            emissiveIntensity={0.55}
            transparent
            opacity={0.28}
            depthWrite={false}
          />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Global 2-Draw-Call Instanced Distant Landmarks Renderer (`72m < |dy| <= 185m`):
 * Replaces ~50 individual distant chunk meshes with just TWO InstancedMeshes (1 for islands, 1 for bridges)!
 */
function DistantLandmarksInstanced({
  chunks,
  activeChunkIdx,
}: {
  chunks: [number, LevelStage[]][];
  activeChunkIdx: number;
}) {
  const islandRef = useRef<THREE.InstancedMesh>(null);
  const bridgeRef = useRef<THREE.InstancedMesh>(null);

  const { islandGeom, bridgeGeom, distantMat } = useMemo(() => {
    const ig = new THREE.CylinderGeometry(0.48, 0.28, 1, 8);
    const bg = new THREE.BoxGeometry(1, 0.45, 1);
    const m = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.88,
      metalness: 0.05,
    });
    return { islandGeom: ig, bridgeGeom: bg, distantMat: m };
  }, []);

  useEffect(() => {
    return () => {
      islandGeom.dispose();
      bridgeGeom.dispose();
      distantMat.dispose();
    };
  }, [islandGeom, bridgeGeom, distantMat]);

  useEffect(() => {
    const activeY = activeChunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;
    let iIdx = 0;
    let bIdx = 0;

    for (const [chunkIdx, stages] of chunks) {
      const chunkCenterY = chunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;
      const dy = Math.abs(chunkCenterY - activeY);
      if (dy <= PHYSICS.ACTIVE_PHYSICS_WINDOW + 12 || dy > PHYSICS.VISIBLE_LANDMARK_WINDOW + 25) {
        continue;
      }

      for (const s of stages) {
        const [x, y, z] = s.position;
        const [w, h, d] = s.size;

        if (s.type === 'bridge' && s.bridgeStart && s.bridgeEnd && bridgeRef.current && bIdx < 160) {
          const placed = computeFlushBridgePlacement(s.bridgeStart, s.bridgeEnd, 0.14);
          _dummy.position.set(placed.mid[0], placed.mid[1], placed.mid[2]);
          _dummy.quaternion.copy(placed.quat);
          _dummy.scale.set(s.bridgeWidth ?? w, 1, placed.slopeLen);
          _dummy.updateMatrix();
          bridgeRef.current.setMatrixAt(bIdx, _dummy.matrix);
          _tmpCol.set(s.zone === 'celestial' ? '#f2dfa8' : '#8f6b47');
          bridgeRef.current.setColorAt(bIdx, _tmpCol);
          bIdx++;
        } else if (islandRef.current && iIdx < 640) {
          const rad = Math.max(w, d);
          const height = Math.max(1.2, h * 0.9);
          _dummy.position.set(x, y - h * 0.35, z);
          _dummy.rotation.set(0, 0, 0);
          _dummy.scale.set(rad, height, rad);
          _dummy.updateMatrix();
          islandRef.current.setMatrixAt(iIdx, _dummy.matrix);
          const hex =
            s.zone === 'celestial'
              ? '#efe0b4'
              : s.zone === 'snowpeak'
                ? '#dce2ea'
                : s.zone === 'pillars'
                  ? '#c8c0b2'
                  : s.zone === 'windmill'
                    ? '#d2b678'
                    : s.zone === 'aqueduct'
                      ? '#b8c8bc'
                      : '#7ea16c';
          _tmpCol.set(hex);
          islandRef.current.setColorAt(iIdx, _tmpCol);
          iIdx++;
        }
      }
    }

    if (islandRef.current) {
      islandRef.current.count = iIdx;
      islandRef.current.instanceMatrix.needsUpdate = true;
      if (islandRef.current.instanceColor) islandRef.current.instanceColor.needsUpdate = true;
    }
    if (bridgeRef.current) {
      bridgeRef.current.count = bIdx;
      bridgeRef.current.instanceMatrix.needsUpdate = true;
      if (bridgeRef.current.instanceColor) bridgeRef.current.instanceColor.needsUpdate = true;
    }
  }, [chunks, activeChunkIdx]);

  return (
    <group name="distant-landmarks-instanced">
      <instancedMesh ref={islandRef} args={[islandGeom, distantMat, 640]} frustumCulled={false} />
      <instancedMesh ref={bridgeRef} args={[bridgeGeom, distantMat, 160]} frustumCulled={false} />
    </group>
  );
}

/**
 * v13 Rune Boost Ramp:
 * - Coplanar zero-friction tilted CuboidCollider; ramp body GLB is batch-instanced in ChunkInstancedUnderstructures!
 * - Animated cyan-gold speed chevrons + directional BoostRampVolume registration.
 */
function BoostRampPlatform({ stage, chunkActive }: { stage: LevelStage; chunkActive: boolean }) {
  const chevronsRef = useRef<THREE.Group>(null);
  const cfg = stage.boostRamp!;
  const placed = useMemo(() => computeFlushBridgePlacement(cfg.start, cfg.end, 0.06), [cfg.start, cfg.end]);
  const isShortcut = stage.branch === 'shortcut';

  useEffect(() => {
    const startV = new THREE.Vector3(...cfg.start);
    const endV = new THREE.Vector3(...cfg.end);
    const center = startV.clone().add(endV).multiplyScalar(0.5);
    const forward = endV.clone().sub(startV).normalize();
    const right = new THREE.Vector3().crossVectors(forward, Y_AXIS).normalize();
    const normal = new THREE.Vector3().crossVectors(right, forward).normalize();
    courseMechanismsRef.boostRamps.set(stage.id, {
      id: stage.id,
      center,
      forward,
      right,
      normal,
      halfWidth: cfg.width * 0.5,
      halfLen: placed.slopeLen * 0.5,
      speedMult: cfg.speedMult,
      launchBonusVy: cfg.launchBonusVy,
    });
    return () => {
      courseMechanismsRef.boostRamps.delete(stage.id);
    };
  }, [stage.id, cfg.start, cfg.end, cfg.width, cfg.speedMult, cfg.launchBonusVy, placed.slopeLen]);

  useFrame((state) => {
    if (!chunkActive || !chevronsRef.current) return;
    const t = onlineGame ? gameSeconds() : state.clock.elapsedTime;
    const kids = chevronsRef.current.children;
    for (let i = 0; i < kids.length; i++) {
      const phase = (t * 2.2 + i / kids.length) % 1;
      kids[i].position.z = (0.45 - phase * 0.9) * placed.slopeLen;
      const sc = 0.78 + Math.sin(phase * Math.PI) * 0.3;
      kids[i].scale.set(sc, 1, sc);
    }
  });

  return (
    <RigidBody type="fixed" position={placed.mid} quaternion={placed.quat} colliders={false}>
      <CuboidCollider
        position={[0, -0.39, 0]}
        args={[cfg.width * 0.5, 0.39, placed.slopeLen * 0.5 + 0.24]}
        friction={0}
        restitution={0}
      />
      <group ref={chevronsRef} position={[0, 0.055, 0]}>
        {[0, 1, 2].map((idx) => (
          <mesh key={idx} rotation={[-Math.PI / 2, 0, Math.PI / 2]}>
            <ringGeometry args={[0.38, 0.58, 3]} />
            <meshStandardMaterial
              color={isShortcut ? '#ffe899' : '#d8ffec'}
              emissive={isShortcut ? '#f2a22e' : '#3ee0a8'}
              emissiveIntensity={1.85}
              side={THREE.DoubleSide}
              transparent
              opacity={0.82}
              depthWrite={false}
            />
          </mesh>
        ))}
      </group>
    </RigidBody>
  );
}

/**
 * v8 Broken Stone Viaduct Bridge & Iron-Banded Hanging Timber Beam:
 * Exact 1:1 non-circular CuboidCollider; visuals are batch-instanced in ChunkInstancedUnderstructures!
 */
function NonCircularSpanPlatform({ stage }: { stage: LevelStage }) {
  const [x, y, z] = stage.position;
  const [w, h, len] = stage.size;
  const yaw = stage.rotationY ?? 0;

  return (
    <RigidBody type="fixed" position={[x, y - h / 2, z]} rotation={[0, yaw, 0]} colliders={false}>
      <CuboidCollider args={[w * 0.5, h * 0.5, len * 0.5]} friction={0.86} restitution={0} />
    </RigidBody>
  );
}

/**
 * v13 90-Degree L-Shaped Cantilever Stone Corner Terrace:
 * - Exact 2-wing composite L-shaped CuboidColliders (visual wings batch-instanced in ChunkInstancedUnderstructures!)
 * - Clear glowing corner chevron guide indicates the ±90° turn direction!
 */
function CantileverLedgePlatform({ stage }: { stage: LevelStage }) {
  const [cx, cy, cz] = stage.position;
  const h = stage.size[1];
  const cfg = stage.cantilever!;
  const yaw = stage.rotationY ?? 0;

  const { w1Pos, w2Pos, w2Quat, cornerChevronYaw } = useMemo(() => {
    const ent = new THREE.Vector3(...cfg.entryPoint);
    const cor = new THREE.Vector3(cx, cy, cz);
    const ext = new THREE.Vector3(...cfg.exitPoint);
    const mid1 = ent.clone().add(cor).multiplyScalar(0.5);
    const mid2 = cor.clone().add(ext).multiplyScalar(0.5);
    const outDir = ext.clone().sub(cor).normalize();
    const outYaw = Math.atan2(outDir.x, outDir.z);
    return {
      w1Pos: [mid1.x, cy - h * 0.5, mid1.z] as [number, number, number],
      w2Pos: [mid2.x, cy - h * 0.5, mid2.z] as [number, number, number],
      w2Quat: outYaw,
      cornerChevronYaw: outYaw,
    };
  }, [cfg.entryPoint, cfg.exitPoint, cx, cy, cz, h]);

  const wingLenActual = cfg.wingLen * 0.78 + cfg.wingWidth * 0.45;

  return (
    <group>
      {/* Wing 1: Entry Leg */}
      <RigidBody type="fixed" position={w1Pos} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[cfg.wingWidth * 0.5, h * 0.5, wingLenActual * 0.5]} friction={0.86} restitution={0} />
      </RigidBody>

      {/* Wing 2: 90° Turned Exit Leg */}
      <RigidBody type="fixed" position={w2Pos} rotation={[0, w2Quat, 0]} colliders={false}>
        <CuboidCollider args={[cfg.wingWidth * 0.5, h * 0.5, wingLenActual * 0.5]} friction={0.86} restitution={0} />
      </RigidBody>

      {/* Subtle golden corner turn guide chevron pointing cleanly along outgoing Wing 2 */}
      <group position={[cx, cy + 0.045, cz]} rotation={[0, cornerChevronYaw, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
          <ringGeometry args={[0.42, 0.64, 3]} />
          <meshStandardMaterial color="#ffe899" emissive="#f5a623" emissiveIntensity={1.5} side={THREE.DoubleSide} />
        </mesh>
      </group>
    </group>
  );
}

// ============================================================================
// v10 Seven High-Playability Interactive Mechanics (100% deterministic `gameSeconds()`)
// ============================================================================

/**
 * v10 Mechanic #1: Banked Curved Sky-Slide (`弧形倾斜云道 / 竞速滑道`)
 * 6 seamlessly overlapping carved ivory-and-bronze banked curved segments (`v11_rune_boost_ramp.glb`)!
 */
function BankedSkySlidePlatform({ stage, chunkActive }: { stage: LevelStage; chunkActive: boolean }) {
  const slideAsset = useExtractedV11Mesh('/assets/models/v11_rune_boost_ramp.glb', '#ffedc4', 0.44);
  const cfg = stage.skySlide!;
  const chevronsRef = useRef<THREE.Group>(null);

  const segmentQuats = useMemo(() => {
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    return cfg.segments.map((seg) => {
      euler.set(-seg.pitch, seg.yaw, seg.roll, 'YXZ');
      const q = new THREE.Quaternion().setFromEuler(euler);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q).normalize();
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize();
      const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(q).normalize();
      return { q, fwd, right, normal };
    });
  }, [cfg.segments]);

  useEffect(() => {
    const ids: string[] = [];
    cfg.segments.forEach((seg, idx) => {
      const sid = `${stage.id}_seg${idx}`;
      ids.push(sid);
      const frame = segmentQuats[idx];
      courseMechanismsRef.skySlideSegments.set(sid, {
        id: sid,
        center: new THREE.Vector3(...seg.center),
        forward: frame.fwd,
        right: frame.right,
        normal: frame.normal,
        halfWidth: cfg.width * 0.5,
        halfLen: seg.length * 0.5 + 0.35,
        speedMult: cfg.speedMult,
        launchBonusVy: cfg.launchBonusVy,
        isExitLip: idx >= cfg.segments.length - 2,
      });
    });
    return () => {
      ids.forEach((id) => courseMechanismsRef.skySlideSegments.delete(id));
    };
  }, [stage.id, cfg.segments, cfg.width, cfg.speedMult, cfg.launchBonusVy, segmentQuats]);

  useFrame((state) => {
    if (!chunkActive || !chevronsRef.current) return;
    const t = onlineGame ? gameSeconds() : state.clock.elapsedTime;
    const kids = chevronsRef.current.children;
    for (let i = 0; i < kids.length; i++) {
      const pulse = 0.72 + 0.28 * Math.sin(t * 5.2 - i * 0.85);
      kids[i].scale.setScalar(pulse);
    }
  });

  const segScale = useMemo<[number, number, number]>(() => {
    if (!slideAsset) return [1, 1, 1];
    const segLen = cfg.segments[0]?.length ?? 3.1;
    return [
      cfg.width / Math.max(slideAsset.size.x, 0.1),
      1.0,
      (segLen + 0.36) / Math.max(slideAsset.size.z, 0.1),
    ];
  }, [slideAsset, cfg.width, cfg.segments]);

  const instRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const mesh = instRef.current;
    if (!slideAsset || !mesh) return;
    for (let i = 0; i < cfg.segments.length; i++) {
      const seg = cfg.segments[i];
      _dummy.position.set(seg.center[0], seg.center[1], seg.center[2]);
      _dummy.quaternion.copy(segmentQuats[i].q);
      _dummy.scale.set(segScale[0], segScale[1], segScale[2]);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.count = cfg.segments.length;
    mesh.instanceMatrix.needsUpdate = true;
  }, [slideAsset, cfg.segments, segmentQuats, segScale]);

  return (
    <group name={`sky-slide-${stage.id}`}>
      {/* Single instanced visual pass for all curved banked segments (1 draw call total!) */}
      {slideAsset && (
        <instancedMesh
          ref={instRef}
          args={[slideAsset.geom, slideAsset.mat, cfg.segments.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      )}
      {cfg.segments.map((seg, idx) => (
        <RigidBody
          key={idx}
          type="fixed"
          position={seg.center}
          quaternion={segmentQuats[idx].q}
          colliders={false}
        >
          {/* Flush zero-friction curved slide deck (extended +0.34m at ends -> zero segment seams!) */}
          <CuboidCollider
            position={[0, -0.39, 0]}
            args={[cfg.width * 0.5, 0.39, seg.length * 0.5 + 0.34]}
            friction={0}
            restitution={0}
          />
        </RigidBody>
      ))}
      <group ref={chevronsRef}>
        {cfg.segments.map((seg, idx) => (
          <mesh
            key={idx}
            position={[seg.center[0], seg.center[1] + 0.14, seg.center[2]]}
            quaternion={segmentQuats[idx].q}
          >
            <boxGeometry args={[0.35, 0.04, 0.85]} />
            <meshStandardMaterial
              color="#fff0b8"
              emissive="#f2b838"
              emissiveIntensity={1.65}
              transparent
              opacity={0.78}
              depthWrite={false}
            />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/**
 * v10 Mechanic #7: Multi-Route Celestial Ruin Gauntlet (`多路径立体古殿复合段`)
 * Wide sanctuary terrace crowned by sculpted pure-bpy `v11_celestial_ruin_arch.glb`:
 * - Center 3.8m walk-through arch
 * - Outer-eave stepped mantle climb ledges (`Y = +1.15m` step -> `Y = +2.65m` eave -> `Y = +4.90m` high roof beam!)
 */
function RuinGauntletPlatform({
  stage,
  mats,
}: {
  stage: LevelStage;
  mats: MaterialSet;
}) {
  const archModel = useV11PreparedScene('/assets/models/v11_celestial_ruin_arch.glb', 'celestial_ruin_arch', '#ffedc4', 0.44);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const cfg = stage.ruinGauntlet!;
  const yaw = cfg.archYaw;
  const gScale = Math.min(1.0, w / 9.4);

  const deckMat = selectDeckMaterial(stage, mats);

  return (
    <RigidBody type="fixed" position={[x, y, z]} rotation={[0, yaw, 0]} colliders={false}>
      {/* Main sanctuary deck (top flush at local Y=0) */}
      <CuboidCollider position={[0, -h * 0.5, 0]} args={[w * 0.5, h * 0.5, d * 0.5]} friction={0.88} restitution={0} />
      <mesh position={[0, -0.18, 0]} castShadow receiveShadow material={deckMat}>
        <boxGeometry args={[w, 0.36, d]} />
      </mesh>
      <mesh position={[0, -0.40, 0]} material={mats.goldAccent}>
        <boxGeometry args={[w + 0.12, 0.12, d + 0.12]} />
      </mesh>

      {/* Monumental pure-bpy Cycles-baked Celestial Ruin Gatehouse scaled 1:1 with compact deck */}
      <primitive object={archModel} scale={gScale} />

      {/* Exact 1:1 Archway Colliders scaled proportionally with v11_celestial_ruin_arch.glb */}
      <CuboidCollider position={[-2.45 * gScale, 2.15 * gScale, 0]} args={[0.56 * gScale, 2.15 * gScale, 0.58 * gScale]} friction={0} />
      <CuboidCollider position={[2.45 * gScale, 2.15 * gScale, 0]} args={[0.56 * gScale, 2.15 * gScale, 0.58 * gScale]} friction={0} />

      {/* Flanking low stone climb steps -> intuitive outer-eave mantle route */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <CuboidCollider position={[sx * 3.75 * gScale, 0.575 * gScale, -1.65 * gScale]} args={[0.85 * gScale, 0.575 * gScale, 0.92 * gScale]} friction={0.88} />
          <mesh position={[sx * 3.75 * gScale, 0.575 * gScale, -1.65 * gScale]} castShadow receiveShadow material={mats.stone}>
            <boxGeometry args={[1.7 * gScale, 1.15 * gScale, 1.84 * gScale]} />
          </mesh>
          {/* Outer Eave Walkable Mantle Shelf (top strictly at Y=2.65*gScale!) */}
          <CuboidCollider position={[sx * 3.45 * gScale, 2.43 * gScale, 0]} args={[0.82 * gScale, 0.22 * gScale, 0.92 * gScale]} friction={0.88} />
        </group>
      ))}

      {/* Grand High Speedrun Roof Beam (flat walkable top strictly at Y=4.90*gScale!) */}
      <CuboidCollider position={[0, 4.55 * gScale, 0]} args={[3.9 * gScale, 0.35 * gScale, 0.92 * gScale]} friction={0.88} />
    </RigidBody>
  );
}

function renderInteractiveStage(stage: LevelStage, mats: MaterialSet, chunkActive: boolean) {
  switch (stage.type) {
    case 'sky_slide':
      return <BankedSkySlidePlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'ruin_gauntlet':
      return <RuinGauntletPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'pillar':
      return <PillarPlatform key={stage.id} stage={stage} />;
    case 'bounce':
      return <BouncePlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'bridge':
      return <BridgePlatform key={stage.id} stage={stage} mats={mats} />;
    case 'crumble':
      return <CrumblePlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'boost_ramp':
      return <BoostRampPlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'broken_bridge':
    case 'narrow_beam':
      return <NonCircularSpanPlatform key={stage.id} stage={stage} />;
    case 'cantilever_ledge':
      return <CantileverLedgePlatform key={stage.id} stage={stage} />;
    case 'static':
    default:
      return <StaticPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
  }
}

/**
 * Production Zero-Hitch Pre-Mounted Chunk Pool (160 Core Stages + Endless Ascent):
 * - All 15 core vertical chunks stay persistently mounted and toggle `.visible` + Rapier `setEnabled`
 *   when crossing 45m thresholds -> ZERO React mount/unmount stutter & ZERO mid-climb shader stalls!
 * - Distant chunks (72m..185m) render via a single 2-draw-call `DistantLandmarksInstanced` vista layer.
 */
export function LevelBuilder() {
  const mats = useScenicMaterialSet();
  const activeChunkIdx = useGameStore((s) => s.activeChunkIdx);
  const endlessMode = useGameStore((s) => s.endlessMode);
  const endlessChunksGenerated = useGameStore((s) => s.endlessChunksGenerated);

  const chunks = useMemo(() => {
    const allStages = getAllStagesForSession(endlessMode, endlessChunksGenerated);
    const map = new Map<number, LevelStage[]>();
    for (const s of allStages) {
      const cIdx = Math.max(0, Math.floor(s.position[1] / PHYSICS.CHUNK_HEIGHT));
      const arr = map.get(cIdx);
      if (arr) arr.push(s);
      else map.set(cIdx, [s]);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [endlessMode, endlessChunksGenerated]);

  const summitStage = LEVEL_STAGES.find((s) => s.isSummit) ?? LEVEL_STAGES[LEVEL_STAGES.length - 1];
  const summitPos = summitStage.position;
  const summitSpireOffZ = -3.4 * Math.min(1, summitStage.size[0] / 11.8);
  const activeY = activeChunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;

  return (
    <group name="level-root">
      <FoliageWindTicker />

      {/* Pre-mounted persistent chunk pool: toggle `.visible` & pause kinematic ticks with ZERO unmount hitch! */}
      {chunks.map(([chunkIdx, stages]) => {
        const chunkCenterY = chunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;
        const dy = Math.abs(chunkCenterY - activeY);
        const isActive = dy <= PHYSICS.ACTIVE_PHYSICS_WINDOW + 4;

        return (
          <group key={`chunk-pool-${chunkIdx}`} name={`chunk-pool-${chunkIdx}`} visible={isActive}>
            {stages.map((stage) => renderInteractiveStage(stage, mats, isActive))}
            <ChunkInstancedUnderstructures stages={stages} mats={mats} />
            <ChunkFoliageEcosystem stages={stages} groundMap={mats.grassAlbedoTex} active={isActive} />
          </group>
        );
      })}

      {/* 2-Draw-Call Global Distant Spire Silhouettes */}
      <DistantLandmarksInstanced chunks={chunks} activeChunkIdx={activeChunkIdx} />

      {/* Always-visible Distant Celestial Light Spire rising cleanly from the Summit Temple crown */}
      <mesh position={[summitPos[0], summitPos[1] + 64, summitPos[2] + summitSpireOffZ]}>
        <cylinderGeometry args={[0.65, 1.85, 110, 12, 1, true]} />
        <meshBasicMaterial
          color="#ffe388"
          transparent
          opacity={0.12}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
