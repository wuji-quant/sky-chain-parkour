import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { TrimeshCollider, CuboidCollider, CylinderCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getAllStagesForSession, LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { courseMechanismsRef } from '../physics/courseMechanisms';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { gameSeconds, onlineGame } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';
import { computeFlushBridgePlacement } from '../graphics/alignmentUtils';
import {
  AqueductArchProp,
  CheckpointLanternProp,
  RuinArchProp,
  SnowShrineProp,
  SummitTempleAltarProp,
  useExtractedV11Mesh,
  useScenicMaterialSet,
  useV11PreparedScene,
} from '../components/ScenicModules';
import { ChunkFoliageEcosystem, FoliageWindTicker } from '../components/FoliageEcosystem';
import { resolveAssetUrl } from '../platform/platformAdapter';

// Module-level zero-GC constants & scratch objects
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _tmpCol = new THREE.Color();

type MaterialSet = ReturnType<typeof useScenicMaterialSet>;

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
const SHARED_ROUND_TOP_GEOM = new THREE.CylinderGeometry(0.5, 0.465, 0.38, 64);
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
  const lotus = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_lotus_bounce_dais.glb'));
  const lotusRef = useRef<THREE.InstancedMesh>(null);
  const islandBase = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_sky_island_base.glb'), '#ffedc4', 0.40);
  const pillarMesh = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_carved_pillar.glb'), '#ffedc4', 0.42);
  const archBridgeMesh = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_stone_arch_bridge.glb'), '#ffedc4', 0.42);
  const stoneBeamMesh = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_carved_stone_beam.glb'), '#ffe2a6', 0.40);
  const cantileverMesh = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_cantilever_stone_stairs.glb'), '#ffe2a6', 0.44);
  const boostRampMesh = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_rune_boost_ramp.glb'), '#ffe9a8', 0.46);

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
    const pads: UnderItem[] = [];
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
          celGolds.push({ x, y: y - 0.36, z, sx: w, sy: 0.12, sz: d, ry: 0 });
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
        const diameter = Math.min(w, d);
        const sx = diameter / islandBase.size.x;
        const inset = s.type === 'bounce' ? diameter * 0.30 : 0.34;
        const sy = Math.min(sx, (h - inset) / islandBase.size.y);
        islands.push({ x, y: y - inset, z, sx, sy, sz: sx, ry: yawJitter });
        if (s.type === 'bounce' && lotus) {
          const scale = diameter / lotus.size.x;
          pads.push({ x, y, z, sx: scale, sy: scale, sz: scale, ry: yawJitter });
        }
      } else if (s.type === 'bridge' && archBridgeMesh) {
        const placed = computeFlushBridgePlacement(s.bridgeStart!, s.bridgeEnd!, 0);
        const width = s.bridgeWidth ?? w;
        const count = Math.max(1, Math.round(placed.slopeLen / (width * 2.83)));
        const length = placed.slopeLen / count;
        for (let i = 0; i < count; i++) {
          const center = new THREE.Vector3(0, 0, (i + 0.5 - count / 2) * length)
            .applyQuaternion(placed.quat).add(new THREE.Vector3(...placed.mid));
          brokenBridges.push({ x: center.x, y: center.y, z: center.z, sx: width / archBridgeMesh.size.x,
            sy: h / archBridgeMesh.size.y, sz: length / archBridgeMesh.size.z, ry: 0, quat: placed.quat });
        }
      } else if (s.type === 'pillar' && pillarMesh) {
        const sx = (w * 1.0) / Math.max(pillarMesh.size.x, 0.1);
        const szScale = (d * 1.0) / Math.max(pillarMesh.size.z, 0.1);
        const sy = h * 0.94 / Math.max(pillarMesh.size.y, 0.1);
        pillars.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'broken_bridge' && archBridgeMesh) {
        const sx = w / Math.max(archBridgeMesh.size.x, 0.1);
        const sy = h / Math.max(archBridgeMesh.size.y, 0.1);
        const szScale = d / Math.max(archBridgeMesh.size.z, 0.1);
        brokenBridges.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'narrow_beam' && stoneBeamMesh) {
        const sx = w / Math.max(stoneBeamMesh.size.x, 0.1);
        const sy = h / Math.max(stoneBeamMesh.size.y, 0.1);
        const szScale = d / Math.max(stoneBeamMesh.size.z, 0.1);
        timberBeams.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'cantilever_ledge' && s.cantilever && cantileverMesh) {
        const cfg = s.cantilever;
        const wingLenActual = cfg.wingLen * 0.78 + cfg.wingWidth * 0.45;
        const sx = cfg.wingWidth / Math.max(cantileverMesh.size.x, 0.1);
        const sy = h / Math.max(cantileverMesh.size.y, 0.1);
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
        const placed = computeFlushBridgePlacement(cfg.start, cfg.end, 0);
        const sx = cfg.width / Math.max(boostRampMesh.size.x, 0.1);
        const count = Math.max(1, Math.round(placed.slopeLen / (cfg.width * 3.6 / 3.9)));
        const length = placed.slopeLen / count;
        for (let i = 0; i < count; i++) {
          const center = new THREE.Vector3(0, 0, (i + 0.5 - count / 2) * length)
            .applyQuaternion(placed.quat).add(new THREE.Vector3(...placed.mid));
          boostRamps.push({ x: center.x, y: center.y, z: center.z, sx,
            sy: 0.78 / boostRampMesh.size.y, sz: length / boostRampMesh.size.z, ry: 0, quat: placed.quat });
        }
      }
    }
    return {
      pads, islands,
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
  }, [stages, mats, lotus, islandBase, pillarMesh, archBridgeMesh, stoneBeamMesh, cantileverMesh, boostRampMesh]);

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
    fillInstanced(lotusRef.current, buckets.pads);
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
      {lotus && buckets.pads.length > 0 && (
        <instancedMesh ref={lotusRef} args={[lotus.geom, lotus.mat, buckets.pads.length]} receiveShadow />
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
          <CylinderCollider position={[0, 1.13, 0]} args={[1.13, 0.65]} friction={0} restitution={0} />
          <CheckpointLanternProp active={cpActive} scale={0.68} chunkActive={chunkActive} />
        </RigidBody>
      )}

      {/* Grand Summit Temple Sanctuary with 1:1 scaled altar & temple-wall colliders */}
      {stage.isSummit && (
        <group>
          <SummitTempleAltarProp position={[x, y - 0.485 * summitScale, z]} chunkActive={chunkActive} scale={summitScale} />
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

function BouncePlatform({ stage }: { stage: LevelStage }) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const r = Math.min(w, d) / 2;
  useEffect(() => {
    runtimeRef.bouncePads.set(stage.id, {
      id: stage.id, center: new THREE.Vector3(x, y, z), radius: r,
      power: stage.bounce?.power ?? PHYSICS.BOUNCE_VELOCITY, lastBounceTime: -10,
    });
    return () => { runtimeRef.bouncePads.delete(stage.id); };
  }, [stage, x, y, z, r]);
  return (
    <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
      <CylinderCollider args={[h / 2, r]} friction={0.85} restitution={0} />
    </RigidBody>
  );
}

function BridgePlatform({ stage }: { stage: LevelStage }) {
  const { mid, quat, slopeLen } = computeFlushBridgePlacement(stage.bridgeStart!, stage.bridgeEnd!, 0);
  const [w, h] = stage.size;
  return (
    <RigidBody type="fixed" position={mid} quaternion={quat} colliders={false}>
      <CuboidCollider position={[0, -h/2, 0]} args={[(stage.bridgeWidth ?? w)/2, h/2, slopeLen/2]} friction={0} />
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
  const slabAsset = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_crumble_rune_slab.glb'), '#ffbb66', 0.50);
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
    bodyRef.current?.setEnabled(chunkActive && prevStateRef.current !== 'fallen');
  }, [chunkActive]);

  useFrame((_, delta) => {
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
        body.setEnabled(entry.state !== 'fallen');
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
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(x, y, z);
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
      h / Math.max(slabAsset.size.y, 0.1),
      d / Math.max(slabAsset.size.z, 0.1),
    ];
  }, [slabAsset, w, h, d]);

  return (
    <group>
      <RigidBody ref={bodyRef} type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        {/* Exact circular CylinderCollider matching flat-top v11_crumble_rune_slab.glb perimeter & >=1.1m thickness! */}
        <CylinderCollider args={[h / 2, r]} friction={0.86} restitution={0} />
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
        <mesh position={[0, -0.052, 0]} rotation={[Math.PI / 2, 0, 0]}>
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
          const placed = computeFlushBridgePlacement(s.bridgeStart, s.bridgeEnd, 0);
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
  const placed = useMemo(() => computeFlushBridgePlacement(cfg.start, cfg.end, 0), [cfg.start, cfg.end]);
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
        args={[cfg.width * 0.5, 0.39, placed.slopeLen * 0.5]}
        friction={0}
        restitution={0}
      />
      <group ref={chevronsRef} position={[0, 0.004, 0]}>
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
      <group position={[cx, cy + 0.004, cz]} rotation={[0, cornerChevronYaw, 0]}>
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
 * 6 joined carved ivory-and-bronze banked curved segments (`v11_rune_boost_ramp.glb`)!
 */
function BankedSkySlidePlatform({ stage }: { stage: LevelStage }) {
  const slideAsset = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_rune_boost_ramp.glb'), '#ffedc4', 0.44);
  const cfg = stage.skySlide!;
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
        halfLen: seg.length * 0.5,
        speedMult: cfg.speedMult,
        launchBonusVy: cfg.launchBonusVy,
        isExitLip: idx >= cfg.segments.length - 2,
      });
    });
    return () => {
      ids.forEach((id) => courseMechanismsRef.skySlideSegments.delete(id));
    };
  }, [stage.id, cfg.segments, cfg.width, cfg.speedMult, cfg.launchBonusVy, segmentQuats]);

  // Adjacent modules share a single banked cross-section. Map the exported
  // deck corners to that section and use the same diagonal for Rapier.
  const ribbon = useMemo(() => {
    if (!slideAsset) return null;
    const ends = cfg.segments.map((seg, i) => {
      const c = new THREE.Vector3(...seg.center);
      const d = segmentQuats[i].fwd.clone().multiplyScalar(seg.length / 2);
      return { start: c.clone().sub(d), end: c.add(d) };
    });
    const vertices: number[] = [], indices: number[] = [];
    const sections = Array.from({length: ends.length + 1}, (_, i) => {
      const c = i === 0 ? new THREE.Vector3(...cfg.entryPoint) :
        i === ends.length ? new THREE.Vector3(...cfg.exitPoint) :
        ends[i-1].end.clone().lerp(ends[i].start, .5);
      const side = i === 0 || i === ends.length
        ? new THREE.Vector3(Math.cos(cfg.segments[i ? i-1 : 0].yaw), 0, -Math.sin(cfg.segments[i ? i-1 : 0].yaw))
        : segmentQuats[i-1].right.clone().add(segmentQuats[i].right).normalize();
      const left = c.clone().addScaledVector(side, -cfg.width/2);
      const right = c.clone().addScaledVector(side, cfg.width/2);
      vertices.push(...left.toArray(), ...right.toArray());
      return [left, right];
    });
    const parts = cfg.segments.map((_, i) => {
      const geom = slideAsset.geom.clone();
      const pos = geom.getAttribute('position');
      const normal = geom.getAttribute('normal');
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      const corners = new Map<number,number>();
      for (let k=0; k<pos.count; k++) {
        let u = pos.getX(k)/slideAsset.size.x + .5;
        let v = pos.getZ(k)/slideAsset.size.z + .5;
        const y = pos.getY(k);
        if (Math.min(u,1-u)<.002 && Math.min(v,1-v)<.002 && y>-.008) {
          u=Math.round(u); v=Math.round(v);
          corners.set(k,2*(i+v)+u);
        }
        a.lerpVectors(sections[i][0], sections[i][1], u);
        b.lerpVectors(sections[i+1][0], sections[i+1][1], u);
        a.lerp(b,v);
        pos.setXYZ(k,a.x,a.y+(corners.has(k)?0:y),a.z);
        b.fromBufferAttribute(normal,k).applyQuaternion(segmentQuats[i].q);
        normal.setXYZ(k,b.x,b.y,b.z);
      }
      const ix=geom.getIndex()!;
      for(let k=0;k<ix.count;k+=3){
        const tri=[0,1,2].map(j=>corners.get(ix.getX(k+j)));
        if(!tri.includes(undefined) && new Set(tri).size===3) indices.push(...tri as number[]);
      }
      return geom;
    });
    if (indices.length !== parts.length*6) throw Error('Unexpected slide deck topology');
    const geometry=mergeGeometries(parts);
    for(const p of parts)p.dispose();
    return {geometry, positions:new Float32Array(vertices), indices:new Uint32Array(indices)};
  }, [cfg, segmentQuats, slideAsset]);
  useEffect(()=>()=>ribbon?.geometry.dispose(),[ribbon]);
  return (
    <group name={`sky-slide-${stage.id}`}>
      {ribbon && slideAsset && (
        <RigidBody type="fixed" colliders={false}>
          <mesh geometry={ribbon.geometry} material={slideAsset.mat} receiveShadow />
          <TrimeshCollider args={[ribbon.positions,ribbon.indices]} friction={0} restitution={0} />
        </RigidBody>
      )}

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
  const archModel = useV11PreparedScene(resolveAssetUrl('assets/models/v11_celestial_ruin_arch.glb'), 'celestial_ruin_arch', '#ffedc4', 0.44);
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
        <boxGeometry args={[w, 0.12, d]} />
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
      return <BankedSkySlidePlatform key={stage.id} stage={stage} />;
    case 'ruin_gauntlet':
      return <RuinGauntletPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'pillar':
      return <PillarPlatform key={stage.id} stage={stage} />;
    case 'bounce':
      return <BouncePlatform key={stage.id} stage={stage} />;
    case 'bridge':
      return <BridgePlatform key={stage.id} stage={stage} />;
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
