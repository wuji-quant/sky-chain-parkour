import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, CylinderCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { getAllStagesForSession, LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { courseMechanismsRef } from '../physics/courseMechanisms';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { gameRunning, gameSeconds, onlineGame } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';
import { computeFlushBridgePlacement } from '../graphics/alignmentUtils';
import {
  AqueductArchProp,
  BouncyMushroomProp,
  CheckpointLanternProp,
  RuinArchProp,
  SnowShrineProp,
  SummitTempleAltarProp,
  UpdraftWindTotemProp,
  useExtractedGLBMesh,
  useExtractedV10MultiMesh,
  useScenicMaterialSet,
  useV10PreparedScene,
  WindmillTowerProp,
} from '../components/ScenicModules';
import { ChunkFoliageEcosystem, FoliageWindTicker } from '../components/FoliageEcosystem';

// Module-level zero-GC constants & scratch objects
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _swingQuat = new THREE.Quaternion();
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

/**
 * v10 Crisp Multi-Material Blender 4.2.3 Instanced Island Foundations & Carved Ivory Pillars:
 * Replaces legacy melted-clay AI undersides with beveled Zonai/Eastern terraced ivory-and-bronze
 * architecture (`v10_sky_island_base.glb` & `v10_ivory_pillar.glb`) in minimal InstancedMesh draw calls!
 */
function MultiPartInstancedGroup({
  parts,
  items,
  castShadow = false,
}: {
  parts: { geom: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[];
  items: { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number }[];
  castShadow?: boolean;
}) {
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);

  useEffect(() => {
    if (items.length === 0) return;
    for (let p = 0; p < parts.length; p++) {
      const mesh = refs.current[p];
      if (!mesh) continue;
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
    }
  }, [parts, items]);

  if (items.length === 0) return null;
  return (
    <>
      {parts.map((part, pIdx) => (
        <instancedMesh
          key={pIdx}
          ref={(el) => {
            refs.current[pIdx] = el;
          }}
          args={[part.geom, part.mat, items.length]}
          castShadow={castShadow}
          receiveShadow
          frustumCulled={false}
        />
      ))}
    </>
  );
}

function ChunkInstancedUnderstructures({ stages }: { stages: LevelStage[] }) {
  const v10IslandBase = useExtractedV10MultiMesh('/assets/models/v10_sky_island_base.glb', '#ffebc2', 0.42);
  const v10Pillar = useExtractedV10MultiMesh('/assets/models/v10_ivory_pillar.glb', '#ffebc2', 0.44);
  const brokenBridgeMesh = useExtractedGLBMesh('/assets/models/broken_aqueduct_bridge.glb', '#ffebc2', 0.44);
  const timberBeamMesh = useExtractedGLBMesh('/assets/models/hanging_timber_beam.glb', '#ffdfa0', 0.42);

  const brokenBridgeRef = useRef<THREE.InstancedMesh>(null);
  const timberBeamRef = useRef<THREE.InstancedMesh>(null);

  const buckets = useMemo(() => {
    interface UnderItem {
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      ry: number;
    }
    const islands: UnderItem[] = [];
    const pillars: UnderItem[] = [];
    const brokenBridges: UnderItem[] = [];
    const timberBeams: UnderItem[] = [];

    for (const s of stages) {
      const [x, y, z] = s.position;
      const [w, h, d] = s.size;
      const yawJitter = (s.index * 1.37) % (Math.PI * 2);
      if (
        (s.type === 'static' ||
          s.type === 'bounce' ||
          s.type === 'updraft' ||
          s.type === 'wind_cannon' ||
          s.type === 'boost_ring_chain' ||
          s.type === 'launch_pad' ||
          s.type === 'ruin_gauntlet' ||
          s.type === 'pendulum') &&
        v10IslandBase
      ) {
        const sx = (w * 1.03) / Math.max(v10IslandBase.size.x, 0.1);
        const szScale = (d * 1.03) / Math.max(v10IslandBase.size.z, 0.1);
        const targetH = Math.max(h * 1.25, Math.min(w, d) * 0.72);
        const sy = targetH / Math.max(v10IslandBase.size.y, 0.1);
        islands.push({ x, y: y - 0.34, z, sx, sy, sz: szScale, ry: s.type === 'ruin_gauntlet' || s.type === 'pendulum' ? (s.rotationY ?? 0) : yawJitter });
      } else if (s.type === 'pillar' && v10Pillar) {
        const sx = (w * 1.02) / Math.max(v10Pillar.size.x, 0.1);
        const szScale = (d * 1.02) / Math.max(v10Pillar.size.z, 0.1);
        const sy = Math.max(h * 0.85, w * 1.6) / Math.max(v10Pillar.size.y, 0.1);
        pillars.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'broken_bridge' && brokenBridgeMesh) {
        const sx = (w * 1.03) / Math.max(brokenBridgeMesh.size.x, 0.1);
        const sy = Math.max(h * 1.65, w * 0.92) / Math.max(brokenBridgeMesh.size.y, 0.1);
        const szScale = (d * 1.01) / Math.max(brokenBridgeMesh.size.z, 0.1);
        brokenBridges.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      } else if (s.type === 'narrow_beam' && timberBeamMesh) {
        const sx = (w * 1.02) / Math.max(timberBeamMesh.size.x, 0.1);
        const sy = Math.max(h * 1.12, 0.96) / Math.max(timberBeamMesh.size.y, 0.1);
        const szScale = (d * 1.01) / Math.max(timberBeamMesh.size.z, 0.1);
        timberBeams.push({ x, y, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      }
    }
    return { islands, pillars, brokenBridges, timberBeams };
  }, [stages, v10IslandBase, v10Pillar, brokenBridgeMesh, timberBeamMesh]);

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
    };
    fill(brokenBridgeRef.current, buckets.brokenBridges);
    fill(timberBeamRef.current, buckets.timberBeams);
  }, [buckets]);

  return (
    <group name="chunk-instanced-understructures">
      {v10IslandBase && <MultiPartInstancedGroup parts={v10IslandBase.parts} items={buckets.islands} />}
      {v10Pillar && <MultiPartInstancedGroup parts={v10Pillar.parts} items={buckets.pillars} castShadow />}
      {brokenBridgeMesh && buckets.brokenBridges.length > 0 && (
        <instancedMesh
          ref={brokenBridgeRef}
          args={[brokenBridgeMesh.geom, brokenBridgeMesh.mat, buckets.brokenBridges.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      )}
      {timberBeamMesh && buckets.timberBeams.length > 0 && (
        <instancedMesh
          ref={timberBeamRef}
          args={[timberBeamMesh.geom, timberBeamMesh.mat, buckets.timberBeams.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      )}
    </group>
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
  const archScale = stage.propTag === 'ruin_gate' ? 0.94 : 0.80;
  // Exact measured pillar span from ancient_sky_torii.glb manifest (left x=-1.745, right x=+1.831, r=0.62)
  const pillarLeftX = hasRuinArch ? -1.75 * archScale : -2.05 * archScale;
  const pillarRightX = hasRuinArch ? 1.83 * archScale : 2.05 * archScale;
  const pillarColRadius = hasRuinArch ? 0.56 * archScale : 0.54;
  useObstacleRegistration(`${stage.id}_archL`, archX + pillarLeftX, y + 1.6, archZ, pillarColRadius + 0.08, chunkActive && hasAnyArch && w >= 5.2);
  useObstacleRegistration(`${stage.id}_archR`, archX + pillarRightX, y + 1.6, archZ, pillarColRadius + 0.08, chunkActive && hasAnyArch && w >= 5.2);

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const useRoundedPlateau = stage.zone !== 'celestial';
  // Exact 1:1 visual-to-physics circular radius (zero mismatched square corners!)
  const cylRadius = Math.min(w, d) * 0.5;
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        {useRoundedPlateau ? (
          <>
            <CylinderCollider args={[h / 2, cylRadius]} friction={0.86} restitution={0} />
            <group>
              <mesh
                position={[0, h / 2 - 0.19, 0]}
                castShadow
                receiveShadow
                material={plateauMats}
              >
                <cylinderGeometry args={[cylRadius, cylRadius * 0.93, 0.38, 28]} />
              </mesh>
              <mesh
                position={[0, h / 2 - 0.54, 0]}
                receiveShadow
                material={rimMat}
              >
                <cylinderGeometry args={[cylRadius * 0.94, cylRadius * 0.78, 0.36, 20]} />
              </mesh>
            </group>
          </>
        ) : (
          <>
            <CuboidCollider args={[w * 0.5, h / 2, d * 0.5]} friction={0.86} restitution={0} />
            <group>
              <mesh position={[0, h / 2 - 0.16, 0]} castShadow receiveShadow material={mats.temple}>
                <boxGeometry args={[w, 0.32, d]} />
              </mesh>
              <mesh position={[0, h / 2 - 0.36, 0]} material={mats.goldAccent}>
                <boxGeometry args={[w + 0.14, 0.12, d + 0.14]} />
              </mesh>
              <mesh position={[0, h / 2 - 0.62, 0]} material={mats.temple}>
                <boxGeometry args={[w * 0.9, 0.42, d * 0.9]} />
              </mesh>
            </group>
          </>
        )}

        {stage.zone === 'aqueduct' && w >= 4.2 && (
          <group position={[0, h / 2, 0]}>
            {[-1, 1].map((side) => (
              <mesh
                key={side}
                position={[side * (cylRadius * 0.88), 0.08, 0]}
                castShadow
                receiveShadow
                material={mats.aqueductStone}
              >
                {/* Low decorative carved aqueduct curb (no blocking wall collider -> 360° silky mantling!) */}
                <boxGeometry args={[0.24, 0.16, cylRadius * 0.82]} />
              </mesh>
            ))}
          </group>
        )}

        {stage.zone === 'snowpeak' && !stage.isSummit && (
          <mesh
            position={[0, h / 2 + 0.015, 0]}
            receiveShadow
            material={mats.snowTop}
          >
            <cylinderGeometry args={[cylRadius * 0.82, cylRadius * 0.95, 0.08, 16]} />
          </mesh>
        )}
      </RigidBody>

      {/* Biome-Dedicated Monument Landmarks with full Twin Pillar + Overhead Lintel smooth colliders */}
      {hasAnyArch && w >= 5.2 && (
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

      {stage.propTag === 'temple_sanctuary' && w >= 5.6 && (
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

      {/* Grand 663m Summit Temple Sanctuary with solid altar & temple-wall colliders */}
      {stage.isSummit && (
        <group>
          <SummitTempleAltarProp position={[x, y, z]} chunkActive={chunkActive} />
          <RigidBody type="fixed" position={[x, y, z - 3.4]} colliders={false}>
            <CuboidCollider position={[0, 2.2, -1.55]} args={[3.4, 2.2, 0.85]} friction={0} />
            <CylinderCollider position={[-2.45, 2.1, 0.7]} args={[2.1, 0.52]} friction={0} />
            <CylinderCollider position={[2.45, 2.1, 0.7]} args={[2.1, 0.52]} friction={0} />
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
  const bounce = stage.bounce ?? { power: PHYSICS.BOUNCE_VELOCITY, radius: 1.75 };

  useEffect(() => {
    runtimeRef.bouncePads.set(stage.id, {
      id: stage.id,
      center: new THREE.Vector3(x, y + 1.35, z),
      radius: bounce.radius,
      power: bounce.power,
      lastBounceTime: -10,
    });
    return () => {
      runtimeRef.bouncePads.delete(stage.id);
    };
  }, [stage.id, x, y, z, bounce.radius, bounce.power]);

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);
  const r = Math.min(w, d) * 0.5;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CylinderCollider args={[h / 2, r]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[r, r * 0.9, 0.38, 20]} />
        </mesh>
      </RigidBody>

      <RigidBody type="fixed" position={[x, y + 0.65, z]} colliders={false}>
        {/* Zero friction/restitution cap prevents pre-trigger side skid or bounce flicker before checkBouncePad fires */}
        <CylinderCollider args={[0.65, bounce.radius * 0.78]} friction={0} restitution={0} />
      </RigidBody>
      <BouncyMushroomProp
        position={[x, y, z]}
        lastBounceTimeGetter={() => runtimeRef.bouncePads.get(stage.id)?.lastBounceTime ?? -10}
        chunkActive={chunkActive}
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

/**
 * Merged 2-Draw-Call Dynamic Balance Seesaw + Zero-GC useFrame!
 */
function SeesawPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const angleRef = useRef(0);
  const angVelRef = useRef(0);
  const quatRef = useRef(new THREE.Quaternion());
  const baseQuat = useMemo(
    () => new THREE.Quaternion().setFromAxisAngle(Y_AXIS, stage.rotationY ?? 0),
    [stage.rotationY]
  );
  const tiltQuatRef = useRef(new THREE.Quaternion());
  const localAxisX = useMemo(() => {
    const yaw = stage.rotationY ?? 0;
    return new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  }, [stage.rotationY]);

  const [x, y, z] = stage.position;
  const cfg = stage.seesaw ?? { length: 7.6, width: 2.2, maxTiltRad: 0.34 };
  const h = stage.size[1];

  const mergedWoodGeom = useMemo(() => {
    const parts: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) {
      parts.push(makeTransformedGeom(new THREE.BoxGeometry(cfg.length * 0.98, 0.24, 0.22), 0, -0.09, s * (cfg.width * 0.32)));
    }
    const count = Math.max(10, Math.floor(cfg.length / 0.52));
    for (let i = 0; i < count; i++) {
      const px = ((i + 0.5) / count - 0.5) * cfg.length;
      parts.push(makeTransformedGeom(new THREE.BoxGeometry(0.44, 0.14, cfg.width), px, 0.12, 0));
    }
    return mergePartGeometries(parts);
  }, [cfg.length, cfg.width]);

  useEffect(() => () => mergedWoodGeom.dispose(), [mergedWoodGeom]);
  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((_, delta) => {
    if (!chunkActive || (onlineGame && !gameRunning())) return;
    const body = bodyRef.current;
    if (!body) return;
    const dt = Math.min(delta, 0.04);

    let torque = 0;
    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      if (!m.grounded) continue;
      const dx = m.pos.x - x;
      const dz = m.pos.z - z;
      const dy = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET - y;
      if (Math.abs(dy) > 2.4) continue;
      const along = dx * localAxisX.x + dz * localAxisX.z;
      const perp = Math.abs(-dx * localAxisX.z + dz * localAxisX.x);
      if (Math.abs(along) <= cfg.length * 0.52 && perp <= cfg.width * 0.62) {
        torque -= (along / (cfg.length * 0.5)) * 1.55;
      }
    }

    const springRestore = -angleRef.current * 2.3;
    const damp = -angVelRef.current * 3.5;
    angVelRef.current += (torque + springRestore + damp) * dt;
    angleRef.current = THREE.MathUtils.clamp(
      angleRef.current + angVelRef.current * dt,
      -cfg.maxTiltRad,
      cfg.maxTiltRad
    );
    if (Math.abs(angleRef.current) >= cfg.maxTiltRad - 0.001) {
      angVelRef.current *= 0.25;
    }

    tiltQuatRef.current.setFromAxisAngle(Z_AXIS, angleRef.current);
    quatRef.current.copy(baseQuat).multiply(tiltQuatRef.current);
    body.setNextKinematicRotation(quatRef.current);
  });

  return (
    <group>
      <mesh position={[x, y - 0.95, z]} rotation={[0, stage.rotationY ?? 0, 0]} castShadow material={mats.stone}>
        <cylinderGeometry args={[0.52, 0.9, 1.3, 8]} />
      </mesh>
      <mesh
        position={[x, y - 0.32, z]}
        rotation={[Math.PI / 2, 0, -(stage.rotationY ?? 0)]}
        material={mats.goldAccent}
      >
        <cylinderGeometry args={[0.24, 0.24, cfg.width + 0.45, 10]} />
      </mesh>

      <RigidBody ref={bodyRef} type="kinematicPosition" ccd position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.length / 2, Math.max(0.36, h / 2), cfg.width / 2]} friction={0.92} restitution={0} />
        <mesh geometry={mergedWoodGeom} castShadow receiveShadow material={mats.wood} />
        <mesh position={[0, 0.08, 0]} material={mats.goldAccent}>
          <boxGeometry args={[0.42, 0.32, cfg.width + 0.12]} />
        </mesh>
      </RigidBody>
    </group>
  );
}

/**
 * Merged 3-Draw-Call Giant Rotating 4-Blade Windmill Wheel + Solid Windmill Tower Collider!
 */
function WindmillWalkPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const wheelRef = useRef<RapierRigidBody>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const prevAngleRef = useRef(0);
  const [x, y, z] = stage.position;
  const cfg = stage.windmillWalk ?? { bladeSpan: 10.4, bladeWidth: 2.2, speed: 0.4 };
  const h = stage.size[1];
  const isTemple = stage.zone === 'celestial';
  const towerX = x + (stage.index % 2 === 0 ? 7.2 : -7.2);
  const towerZ = z - 2.4;

  const { mergedSlats, mergedSpars, mergedCrystals } = useMemo(() => {
    const slatParts: THREE.BufferGeometry[] = [];
    const sparParts: THREE.BufferGeometry[] = [
      makeTransformedGeom(new THREE.BoxGeometry(cfg.bladeSpan, 0.24, 0.42), 0, -0.06, 0),
      makeTransformedGeom(new THREE.BoxGeometry(0.42, 0.24, cfg.bladeSpan), 0, -0.06, 0),
    ];
    const half = cfg.bladeSpan * 0.48;
    for (let d = 1.6; d <= half; d += 0.62) {
      for (const off of [d, -d]) {
        slatParts.push(
          makeTransformedGeom(new THREE.BoxGeometry(0.5, 0.14, cfg.bladeWidth), off, 0.14, 0),
          makeTransformedGeom(new THREE.BoxGeometry(cfg.bladeWidth, 0.14, 0.5), 0, 0.14, off)
        );
      }
    }
    const crystalParts = [
      [cfg.bladeSpan * 0.47, 0.38, 0],
      [-cfg.bladeSpan * 0.47, 0.38, 0],
      [0, 0.38, cfg.bladeSpan * 0.47],
      [0, 0.38, -cfg.bladeSpan * 0.47],
    ].map(([lx, ly, lz]) => makeTransformedGeom(new THREE.OctahedronGeometry(0.24, 0), lx, ly, lz));

    return {
      mergedSlats: mergePartGeometries(slatParts),
      mergedSpars: mergePartGeometries(sparParts),
      mergedCrystals: mergePartGeometries(crystalParts),
    };
  }, [cfg.bladeSpan, cfg.bladeWidth]);

  useEffect(() => {
    return () => {
      mergedSlats.dispose();
      mergedSpars.dispose();
      mergedCrystals.dispose();
    };
  }, [mergedSlats, mergedSpars, mergedCrystals]);

  useEffect(() => {
    wheelRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive) return;
    const body = wheelRef.current;
    if (!body) return;
    const angle = (onlineGame ? gameSeconds() : state.clock.elapsedTime) * cfg.speed;
    // Never rotate players through the time spent away from this chunk.
    const dAngle = Math.abs(angle - prevAngleRef.current) < 0.3 ? angle - prevAngleRef.current : 0;
    prevAngleRef.current = angle;

    quatRef.current.setFromAxisAngle(Y_AXIS, angle);
    body.setNextKinematicRotation(quatRef.current);

    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      if (!m.body || !m.grounded || (onlineGame && (runtimeRef.remoteSlots.has(i) || !gameRunning()))) continue;
      const footY = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
      if (Math.abs(footY - y) > 0.65) continue;
      const rx = m.pos.x - x;
      const rz = m.pos.z - z;
      const dist = Math.hypot(rx, rz);
      if (dist > 0.4 && dist <= cfg.bladeSpan * 0.52) {
        const cos = Math.cos(dAngle);
        const sin = Math.sin(dAngle);
        const nx = x + rx * cos + rz * sin;
        const nz = z - rx * sin + rz * cos;
        m.body.setTranslation({ x: nx, y: m.pos.y, z: nz }, true);
        m.pos.x = nx;
        m.pos.z = nz;
      }
    }
  });

  const slatMat = isTemple ? mats.temple : mats.wood;

  return (
    <group>
      <RigidBody ref={wheelRef} type="kinematicPosition" ccd position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.bladeSpan / 2, Math.max(0.37, h / 2), cfg.bladeWidth / 2]} friction={0.95} restitution={0} />
        <CuboidCollider args={[cfg.bladeWidth / 2, Math.max(0.37, h / 2), cfg.bladeSpan / 2]} friction={0.95} restitution={0} />

        <mesh geometry={mergedSpars} castShadow material={isTemple ? mats.goldAccent : mats.wood} />
        <mesh geometry={mergedSlats} castShadow receiveShadow material={slatMat} />
        <mesh position={[0, 0.18, 0]} castShadow material={mats.goldAccent}>
          <cylinderGeometry args={[1.45, 1.68, 0.65, 12]} />
        </mesh>
        <mesh geometry={mergedCrystals}>
          <meshStandardMaterial color="#ffe999" emissive="#f2a22e" emissiveIntensity={1.6} />
        </mesh>
      </RigidBody>

      <RigidBody type="fixed" position={[towerX, y + 1.4, towerZ]} colliders={false}>
        <CylinderCollider args={[4.0, 2.0]} friction={0} />
      </RigidBody>
      <WindmillTowerProp position={[towerX, y - 2.6, towerZ]} rotationY={stage.index * 0.8} scale={0.98} />
    </group>
  );
}

function PendulumPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const bobRef = useRef<RapierRigidBody>(null);
  const armVisRef = useRef<THREE.Group>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const yaw = stage.rotationY ?? 0;
  const cfg = stage.pendulum ?? { pivotHeight: 6.1, armLength: 4.9, maxAngle: 0.74, speed: 1.4, phase: 0 };

  const baseQuat = useMemo(() => new THREE.Quaternion().setFromAxisAngle(Y_AXIS, yaw), [yaw]);
  const swingLocalX = useMemo(() => new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), [yaw]);
  const pivotY = y + cfg.pivotHeight;

  useEffect(() => {
    bobRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive) return;
    const angle = Math.sin((onlineGame ? gameSeconds() : state.clock.elapsedTime) * cfg.speed + (cfg.phase ?? 0)) * cfg.maxAngle;
    if (armVisRef.current) {
      armVisRef.current.rotation.z = angle;
    }
    if (bobRef.current) {
      const horiz = Math.sin(angle) * cfg.armLength;
      const vert = -Math.cos(angle) * cfg.armLength;
      bobRef.current.setNextKinematicTranslation({
        x: x + swingLocalX.x * horiz,
        y: pivotY + vert,
        z: z + swingLocalX.z * horiz,
      });
      _swingQuat.setFromAxisAngle(Z_AXIS, angle);
      quatRef.current.copy(baseQuat).multiply(_swingQuat);
      bobRef.current.setNextKinematicRotation(quatRef.current);
    }
  });

  const deckMat = selectDeckMaterial(stage, mats);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.86} restitution={0} />
        <mesh position={[0, h / 2 - 0.18, 0]} castShadow receiveShadow material={deckMat}>
          <boxGeometry args={[w, 0.36, d]} />
        </mesh>
      </RigidBody>

      <group position={[x, y, z]} rotation={[0, yaw, 0]}>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * (w * 0.56), cfg.pivotHeight / 2, 0]} castShadow material={mats.stone}>
            <cylinderGeometry args={[0.32, 0.42, cfg.pivotHeight, 8]} />
          </mesh>
        ))}
        <mesh position={[0, cfg.pivotHeight, 0]} castShadow material={mats.wood}>
          <boxGeometry args={[w * 1.24, 0.56, 0.62]} />
        </mesh>

        <group ref={armVisRef} position={[0, cfg.pivotHeight, 0]}>
          <mesh position={[0, -cfg.armLength / 2, 0]} material={mats.ironDark}>
            <cylinderGeometry args={[0.09, 0.09, cfg.armLength, 8]} />
          </mesh>
        </group>
      </group>

      <RigidBody ref={bobRef} type="kinematicPosition" ccd position={[x, pivotY - cfg.armLength, z]} colliders={false}>
        <CuboidCollider args={[0.62, 0.62, 2.0]} friction={0.15} restitution={0.65} />
        <mesh castShadow material={mats.wood} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.56, 0.56, 3.9, 10]} />
        </mesh>
        <mesh position={[0, 0, 1.3]} rotation={[Math.PI / 2, 0, 0]} material={mats.goldAccent}>
          <cylinderGeometry args={[0.62, 0.62, 0.32, 10]} />
        </mesh>
        <mesh position={[0, 0, -1.3]} rotation={[Math.PI / 2, 0, 0]} material={mats.goldAccent}>
          <cylinderGeometry args={[0.62, 0.62, 0.32, 10]} />
        </mesh>
      </RigidBody>
    </group>
  );
}

function CrosswindPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const streaksRef = useRef<THREE.Group>(null);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const yaw = stage.rotationY ?? 0;
  const cw = stage.crosswind ?? { force: [4.5, 0, 0], zoneSize: [8.5, 5, 5] };

  useEffect(() => {
    runtimeRef.crosswindVolumes.set(stage.id, {
      id: stage.id,
      center: new THREE.Vector3(x, y + 2.2, z),
      halfSize: new THREE.Vector3(cw.zoneSize[0] / 2, cw.zoneSize[1] / 2, cw.zoneSize[2] / 2),
      force: new THREE.Vector3(cw.force[0], cw.force[1], cw.force[2]),
    });
    return () => {
      runtimeRef.crosswindVolumes.delete(stage.id);
    };
  }, [stage.id, x, y, z, cw.force, cw.zoneSize]);

  const windYaw = useMemo(() => Math.atan2(cw.force[0], cw.force[2]), [cw.force]);

  const { mergedLogs, mergedRopes } = useMemo(() => {
    const logParts = [-0.36, 0, 0.36].map((oz, idx) =>
      makeTransformedGeom(new THREE.CylinderGeometry(0.24, 0.25, w, 9), 0, idx === 1 ? 0.04 : -0.02, oz * d, 0, 0, Math.PI / 2)
    );
    const ropeParts = [-w * 0.36, 0, w * 0.36].map((bx) =>
      makeTransformedGeom(new THREE.BoxGeometry(0.24, 0.56, d + 0.08), bx, 0, 0)
    );
    return { mergedLogs: mergePartGeometries(logParts), mergedRopes: mergePartGeometries(ropeParts) };
  }, [w, d]);

  useEffect(() => {
    return () => {
      mergedLogs.dispose();
      mergedRopes.dispose();
    };
  }, [mergedLogs, mergedRopes]);

  useFrame((state) => {
    if (!chunkActive || !streaksRef.current) return;
    const t = (onlineGame ? gameSeconds() : state.clock.elapsedTime);
    const kids = streaksRef.current.children;
    for (let idx = 0; idx < kids.length; idx++) {
      const phase = ((t * 1.45 + idx * 0.19) % 1) - 0.5;
      kids[idx].position.z = phase * 8.5;
    }
  });

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.92} restitution={0} />
        <mesh geometry={mergedLogs} castShadow receiveShadow material={mats.wood} />
        <mesh geometry={mergedRopes} receiveShadow material={mats.hempRope} />
      </RigidBody>

      <group position={[x, y + 1.4, z]} rotation={[0, windYaw, 0]} ref={streaksRef}>
        {[-2.8, -1.4, 0, 1.4, 2.8].map((ox, idx) => (
          <mesh key={idx} position={[ox, (idx % 3) * 0.72 - 0.3, 0]}>
            <boxGeometry args={[0.08, 0.08, 2.6]} />
            <meshBasicMaterial color="#d8f7ff" transparent opacity={0.48} depthWrite={false} />
          </mesh>
        ))}
      </group>
    </group>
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
  const slabAsset = useExtractedGLBMesh('/assets/models/crumble_rune_slab.glb', '#ffa047', 0.62);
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
      (w * 1.02) / Math.max(slabAsset.size.x, 0.1),
      Math.max(h * 0.92, 0.96) / Math.max(slabAsset.size.y, 0.1),
      (d * 1.02) / Math.max(slabAsset.size.z, 0.1),
    ];
  }, [slabAsset, w, h, d]);

  return (
    <group>
      <RigidBody ref={bodyRef} type="kinematicPosition" ccd position={[x, y - h / 2, z]} colliders={false}>
        {/* Exact circular CylinderCollider matching the flat-top A100 crumble_rune_slab.glb perimeter & >=1.1m thickness! */}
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

function UpdraftPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const ringsRef = useRef<THREE.Group>(null);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const up = stage.updraft ?? { offset: [0, 0, 0], radius: 3.4, height: 22 };
  const colX = x + up.offset[0];
  const colZ = z + up.offset[2];

  useEffect(() => {
    runtimeRef.updraftVolumes.set(stage.id, {
      id: stage.id,
      center: new THREE.Vector3(colX, y, colZ),
      radius: up.radius,
      baseY: y,
      height: up.height,
    });
    return () => {
      runtimeRef.updraftVolumes.delete(stage.id);
    };
  }, [stage.id, colX, y, colZ, up.radius, up.height]);

  useFrame((state) => {
    if (!chunkActive || !ringsRef.current) return;
    const t = (onlineGame ? gameSeconds() : state.clock.elapsedTime);
    const kids = ringsRef.current.children;
    for (let idx = 0; idx < kids.length; idx++) {
      const child = kids[idx];
      const phase = (t * 0.62 + idx / 6) % 1;
      child.position.y = phase * up.height;
      child.rotation.y = t * 1.65 + idx;
      const s = 0.72 + Math.sin(phase * Math.PI) * 0.36;
      child.scale.set(s, 1, s);
    }
  });

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);
  const r = Math.min(w, d) * 0.5;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CylinderCollider args={[h / 2, r]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[r, r * 0.9, 0.38, 20]} />
        </mesh>
      </RigidBody>

      {/* Carved hollow A100 stone wind-shrine halo anchoring the updraft column (1.3m open inner walk-in!) */}
      <UpdraftWindTotemProp position={[x, y, z]} scale={Math.min(1.06, (r * 0.86) / 1.75)} />

      <group position={[colX, y, colZ]}>
        <mesh position={[0, up.height / 2, 0]}>
          <cylinderGeometry args={[up.radius * 0.86, up.radius * 0.7, up.height, 14, 1, true]} />
          <meshBasicMaterial
            color="#a6fff2"
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <group ref={ringsRef}>
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <mesh key={idx} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[up.radius * 0.64, 0.072, 6, 16]} />
              <meshStandardMaterial
                color="#e2fffb"
                emissive="#72f5e2"
                emissiveIntensity={1.5}
                transparent
                opacity={0.68}
                depthWrite={false}
              />
            </mesh>
          ))}
        </group>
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

        if (s.type === 'bridge' && s.bridgeStart && s.bridgeEnd && bridgeRef.current && bIdx < 64) {
          const placed = computeFlushBridgePlacement(s.bridgeStart, s.bridgeEnd, 0.14);
          _dummy.position.set(placed.mid[0], placed.mid[1], placed.mid[2]);
          _dummy.quaternion.copy(placed.quat);
          _dummy.scale.set(s.bridgeWidth ?? w, 1, placed.slopeLen);
          _dummy.updateMatrix();
          bridgeRef.current.setMatrixAt(bIdx, _dummy.matrix);
          _tmpCol.set(s.zone === 'celestial' ? '#f2dfa8' : '#8f6b47');
          bridgeRef.current.setColorAt(bIdx, _tmpCol);
          bIdx++;
        } else if (islandRef.current && iIdx < 160) {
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
      <instancedMesh ref={islandRef} args={[islandGeom, distantMat, 160]} frustumCulled={false} />
      <instancedMesh ref={bridgeRef} args={[bridgeGeom, distantMat, 64]} frustumCulled={false} />
    </group>
  );
}

/**
 * v8 Rune Boost Ramp (`angled_rune_ramp.glb`):
 * - Coplanar zero-friction tilted CuboidCollider + flat-top glowing chevron GLB deck -> 0 clipping!
 * - Animated cyan-gold speed chevrons + directional BoostRampVolume registration.
 */
function BoostRampPlatform({ stage, chunkActive }: { stage: LevelStage; chunkActive: boolean }) {
  const slideAsset = useExtractedV10MultiMesh('/assets/models/v10_banked_sky_slide.glb', '#ffe9a8', 0.52);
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

  const modelScale = useMemo<[number, number, number]>(() => {
    if (!slideAsset) return [cfg.width / 3.8, 1, placed.slopeLen / 3.6];
    return [
      cfg.width / Math.max(slideAsset.size.x, 0.1),
      1.0,
      placed.slopeLen / Math.max(slideAsset.size.z, 0.1),
    ];
  }, [slideAsset, cfg.width, placed.slopeLen]);

  return (
    <RigidBody type="fixed" position={placed.mid} quaternion={placed.quat} colliders={false}>
      <CuboidCollider
        position={[0, -0.39, 0]}
        args={[cfg.width * 0.5, 0.39, placed.slopeLen * 0.5 + 0.24]}
        friction={0}
        restitution={0}
      />
      {slideAsset && (
        <group scale={modelScale} rotation={[0, Math.PI, 0]}>
          {slideAsset.parts.map((part, idx) => (
            <mesh key={idx} geometry={part.geom} material={part.mat} castShadow receiveShadow />
          ))}
        </group>
      )}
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
 * v8 3D Directional Wind Cannon (`directional_wind_cannon.glb`):
 * - Hollow carved cyan stone nozzle ring oriented along exact 3D jet vector (ZERO solid center blocker!)
 * - Animated streaking jet rings show exact diagonal launch trajectory across the cloud sea!
 */
function WindCannonPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const cannonAsset = useExtractedGLBMesh('/assets/models/directional_wind_cannon.glb', '#6ef7ff', 0.68, undefined, undefined, 'center');
  const jetRingsRef = useRef<THREE.Group>(null);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const cfg = stage.windCannon!;
  const r = Math.min(w, d) * 0.5;
  const isShortcut = stage.branch === 'shortcut';

  const { jetQuat, jetDirVec } = useMemo(() => {
    const dir = new THREE.Vector3(...cfg.dir).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dir);
    return { jetQuat: q, jetDirVec: dir };
  }, [cfg.dir]);

  useEffect(() => {
    courseMechanismsRef.windCannons.set(stage.id, {
      id: stage.id,
      origin: new THREE.Vector3(...cfg.origin),
      dir: jetDirVec.clone(),
      length: cfg.length,
      radius: cfg.radius,
      targetSpeed: cfg.targetSpeed,
      accel: 64.0,
    });
    return () => {
      courseMechanismsRef.windCannons.delete(stage.id);
    };
  }, [stage.id, cfg.origin, jetDirVec, cfg.length, cfg.radius, cfg.targetSpeed]);

  useFrame((state) => {
    if (!chunkActive || !jetRingsRef.current) return;
    const t = onlineGame ? gameSeconds() : state.clock.elapsedTime;
    const kids = jetRingsRef.current.children;
    for (let i = 0; i < kids.length; i++) {
      const phase = (t * 0.95 + i / kids.length) % 1;
      kids[i].position.z = 0.8 + phase * (cfg.length - 0.8);
      kids[i].rotation.z = t * 2.2 + i;
      const sc = 0.72 + Math.sin(phase * Math.PI) * 0.42;
      kids[i].scale.set(sc, sc, 1);
    }
  });

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  const ringScale = useMemo<[number, number, number]>(() => {
    if (!cannonAsset) return [1.85, 1.85, 1.85];
    const targetOuter = 2.05;
    const sc = targetOuter / Math.max(cannonAsset.size.x * 0.5, cannonAsset.size.y * 0.5, 0.1);
    return [sc, sc, sc];
  }, [cannonAsset]);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CylinderCollider args={[h / 2, r]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[r, r * 0.9, 0.38, 20]} />
        </mesh>
      </RigidBody>

      {/* Aimed hollow stone wind-cannon ring + visible 3D jet corridor */}
      <group position={cfg.origin} quaternion={jetQuat}>
        {cannonAsset && (
          <mesh geometry={cannonAsset.geom} material={cannonAsset.mat} scale={ringScale} castShadow receiveShadow />
        )}
        <mesh position={[0, 0, cfg.length * 0.5]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[cfg.radius * 0.72, cfg.radius * 0.56, cfg.length, 12, 1, true]} />
          <meshBasicMaterial
            color={isShortcut ? '#ffe588' : '#a8f5dc'}
            transparent
            opacity={0.11}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <group ref={jetRingsRef}>
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <mesh key={idx}>
              <torusGeometry args={[cfg.radius * 0.56, 0.075, 6, 16]} />
              <meshStandardMaterial
                color={isShortcut ? '#fff0b8' : '#e2fff2'}
                emissive={isShortcut ? '#f2a82e' : '#4ce6b4'}
                emissiveIntensity={1.65}
                transparent
                opacity={0.72}
                depthWrite={false}
              />
            </mesh>
          ))}
        </group>
      </group>
    </group>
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
 * v8 Rotating Celestial Bronze Gear Ring (`celestial_gear_ring.glb`):
 * - Exact hollow composite colliders (8 outer toothed-ring arc segments + 2 orthogonal spokes + hub)!
 * - Open gaps between spokes stay genuinely open; deterministic rotation + angular player carry!
 */
function CelestialGearPlatform({
  stage,
  chunkActive,
}: {
  stage: LevelStage;
  chunkActive: boolean;
}) {
  const gearAsset = useExtractedGLBMesh('/assets/models/celestial_gear_ring.glb', '#ffe299', 0.62);
  const bodyRef = useRef<RapierRigidBody>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const prevAngleRef = useRef(0);
  const [x, y, z] = stage.position;
  const cfg = stage.celestialGear!;
  const r = cfg.radius;
  const h = stage.size[1];

  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive || (onlineGame && !gameRunning())) return;
    const body = bodyRef.current;
    if (!body) return;
    const angle = (onlineGame ? gameSeconds() : state.clock.elapsedTime) * cfg.speed;
    const dAngle = Math.abs(angle - prevAngleRef.current) < 0.3 ? angle - prevAngleRef.current : 0;
    prevAngleRef.current = angle;

    quatRef.current.setFromAxisAngle(Y_AXIS, angle);
    body.setNextKinematicRotation(quatRef.current);

    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      if (!m.body || !m.grounded || (onlineGame && (runtimeRef.remoteSlots.has(i) || !gameRunning()))) continue;
      const footY = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
      if (Math.abs(footY - y) > 0.68) continue;
      const rx = m.pos.x - x;
      const rz = m.pos.z - z;
      const dist = Math.hypot(rx, rz);
      if (dist > 0.35 && dist <= r + 0.35) {
        const cos = Math.cos(dAngle);
        const sin = Math.sin(dAngle);
        const nx = x + rx * cos + rz * sin;
        const nz = z - rx * sin + rz * cos;
        m.body.setTranslation({ x: nx, y: m.pos.y, z: nz }, true);
        m.pos.x = nx;
        m.pos.z = nz;
      }
    }
  });

  const gearScale = useMemo<[number, number, number]>(() => {
    if (!gearAsset) return [r, 1, r];
    const sx = (r * 2.02) / Math.max(gearAsset.size.x, 0.1);
    const sz = (r * 2.02) / Math.max(gearAsset.size.z, 0.1);
    const sy = Math.max(h * 1.15, 0.92) / Math.max(gearAsset.size.y, 0.1);
    return [sx, sy, sz];
  }, [gearAsset, r, h]);

  // 8 outer walkable ring arc colliders forming a true hollow ring at radius r * 0.84
  const ringSegments = useMemo(() => {
    const ringR = r * 0.84;
    const segLen = (2 * Math.PI * ringR) / 8 * 0.56;
    return Array.from({ length: 8 }, (_, k) => {
      const a = (k / 8) * Math.PI * 2;
      return {
        px: Math.cos(a) * ringR,
        pz: Math.sin(a) * ringR,
        rotY: -a,
        halfW: cfg.rimWidth * 0.5,
        halfL: segLen,
      };
    });
  }, [r, cfg.rimWidth]);

  return (
    <RigidBody ref={bodyRef} type="kinematicPosition" ccd position={[x, y, z]} colliders={false}>
      {/* Central hub */}
      <CylinderCollider position={[0, -h * 0.5, 0]} args={[h * 0.5, r * 0.3]} friction={0.92} restitution={0} />
      {/* 2 orthogonal cross-spokes */}
      <CuboidCollider position={[0, -h * 0.5, 0]} args={[r * 0.95, h * 0.5, cfg.spokeWidth * 0.5]} friction={0.92} restitution={0} />
      <CuboidCollider position={[0, -h * 0.5, 0]} args={[cfg.spokeWidth * 0.5, h * 0.5, r * 0.95]} friction={0.92} restitution={0} />
      {/* 8-segment outer hollow walkable ring (preserves open gaps between spokes!) */}
      {ringSegments.map((seg, idx) => (
        <CuboidCollider
          key={idx}
          position={[seg.px, -h * 0.5, seg.pz]}
          rotation={[0, seg.rotY, 0]}
          args={[seg.halfW, h * 0.5, seg.halfL]}
          friction={0.92}
          restitution={0}
        />
      ))}
      {gearAsset && (
        <mesh geometry={gearAsset.geom} material={gearAsset.mat} scale={gearScale} castShadow receiveShadow />
      )}
    </RigidBody>
  );
}

/**
 * v8 90-Degree L-Shaped Cantilever Stone Corner Terrace (`cliff_cantilever_stairs.glb`):
 * - Exact 2-wing composite L-shaped CuboidColliders (ZERO invisible corner in empty quadrant!)
 * - Clear glowing corner chevron guide indicates the ±90° turn direction!
 */
function CantileverLedgePlatform({ stage }: { stage: LevelStage }) {
  const terraceAsset = useExtractedGLBMesh('/assets/models/cliff_cantilever_stairs.glb', '#ffd694', 0.5);
  const [cx, cy, cz] = stage.position;
  const h = stage.size[1];
  const cfg = stage.cantilever!;
  const yaw = stage.rotationY ?? 0;

  // Local +Z aligns with entry travel direction; wing1 runs from -wingLen*0.72 to +wingWidth*0.5 along local Z;
  // wing2 turns cleanly ±90° along local X (right = -X when facing +Z in right-handed Y-up! Wait: check cross(fwd, up)!)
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
  const wingScale = useMemo<[number, number, number]>(() => {
    if (!terraceAsset) return [cfg.wingWidth, h, wingLenActual];
    return [
      (cfg.wingWidth * 1.04) / Math.max(terraceAsset.size.x, 0.1),
      Math.max(h * 1.35, 1.75) / Math.max(terraceAsset.size.y, 0.1),
      (wingLenActual * 1.02) / Math.max(terraceAsset.size.z, 0.1),
    ];
  }, [terraceAsset, cfg.wingWidth, h, wingLenActual]);

  return (
    <group>
      {/* Wing 1: Entry Leg */}
      <RigidBody type="fixed" position={w1Pos} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[cfg.wingWidth * 0.5, h * 0.5, wingLenActual * 0.5]} friction={0.86} restitution={0} />
        {terraceAsset && (
          <mesh position={[0, h * 0.5, 0]} geometry={terraceAsset.geom} material={terraceAsset.mat} scale={wingScale} castShadow receiveShadow />
        )}
      </RigidBody>

      {/* Wing 2: 90° Turned Exit Leg */}
      <RigidBody type="fixed" position={w2Pos} rotation={[0, w2Quat, 0]} colliders={false}>
        <CuboidCollider args={[cfg.wingWidth * 0.5, h * 0.5, wingLenActual * 0.5]} friction={0.86} restitution={0} />
        {terraceAsset && (
          <mesh position={[0, h * 0.5, 0]} geometry={terraceAsset.geom} material={terraceAsset.mat} scale={wingScale} castShadow receiveShadow />
        )}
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
 * 6 seamlessly overlapping carved ivory-and-bronze banked curved segments (`v10_banked_sky_slide.glb`)!
 */
function BankedSkySlidePlatform({ stage, chunkActive }: { stage: LevelStage; chunkActive: boolean }) {
  const slideAsset = useExtractedV10MultiMesh('/assets/models/v10_banked_sky_slide.glb', '#ffebc2', 0.48);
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
    return [
      cfg.width / Math.max(slideAsset.size.x, 0.1),
      1.0,
      3.72 / Math.max(slideAsset.size.z, 0.1),
    ];
  }, [slideAsset, cfg.width]);

  const partRefs = useRef<(THREE.InstancedMesh | null)[]>([]);
  useEffect(() => {
    if (!slideAsset) return;
    for (let p = 0; p < slideAsset.parts.length; p++) {
      const mesh = partRefs.current[p];
      if (!mesh) continue;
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
    }
  }, [slideAsset, cfg.segments, segmentQuats, segScale]);

  return (
    <group name={`sky-slide-${stage.id}`}>
      {/* Single instanced multi-part visual pass for all 6 curved banked segments (4 draw calls total!) */}
      {slideAsset &&
        slideAsset.parts.map((part, pIdx) => (
          <instancedMesh
            key={pIdx}
            ref={(el) => {
              partRefs.current[pIdx] = el;
            }}
            args={[part.geom, part.mat, cfg.segments.length]}
            castShadow
            receiveShadow
            frustumCulled={false}
          />
        ))}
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
 * v10 Mechanic #2: Suspended 3-Ring Aerial Boost Tunnel (`串联空中风环加速隧道`)
 * Anchor island + 3 floating carved gilded `v10_sky_boost_ring.glb` halos accelerating travelers along a dragon arc!
 */
function BoostRingChainPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const ringAsset = useExtractedV10MultiMesh('/assets/models/v10_sky_boost_ring.glb', '#ffe999', 0.56);
  const ringsGroupRef = useRef<THREE.Group>(null);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const cfg = stage.boostRingChain!;
  const r = Math.min(w, d) * 0.5;

  const ringQuats = useMemo(
    () =>
      cfg.rings.map((ring) => {
        const dir = new THREE.Vector3(...ring.dir).normalize();
        return new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dir);
      }),
    [cfg.rings]
  );

  useEffect(() => {
    const ids: string[] = [];
    cfg.rings.forEach((ring, idx) => {
      const rid = `${stage.id}_ring${idx}`;
      ids.push(rid);
      courseMechanismsRef.boostRings.set(rid, {
        id: rid,
        chainIndex: idx,
        center: new THREE.Vector3(...ring.center),
        dir: new THREE.Vector3(...ring.dir).normalize(),
        radius: ring.radius,
        launchVel: new THREE.Vector3(...ring.launchVel),
        lastTriggered: [-10, -10, -10, -10],
      });
    });
    return () => {
      ids.forEach((id) => courseMechanismsRef.boostRings.delete(id));
    };
  }, [stage.id, cfg.rings]);

  useFrame((state) => {
    if (!chunkActive || !ringsGroupRef.current) return;
    const t = onlineGame ? gameSeconds() : state.clock.elapsedTime;
    const kids = ringsGroupRef.current.children;
    for (let i = 0; i < kids.length; i++) {
      const sc = 1.0 + Math.sin(t * 2.6 - i * 0.9) * 0.04;
      kids[i].scale.setScalar(sc);
    }
  });

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  return (
    <group name={`boost-ring-chain-${stage.id}`}>
      {/* Solid carved entry launch terrace */}
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CylinderCollider args={[h / 2, r]} friction={0.86} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[r, r * 0.92, 0.38, 22]} />
        </mesh>
      </RigidBody>

      {/* 3 Floating Gilded Boost Rings (ZERO solid interior obstruction -> rope & teammates soar right through!) */}
      <group ref={ringsGroupRef}>
        {cfg.rings.map((ring, idx) => (
          <group key={idx} position={ring.center} quaternion={ringQuats[idx]}>
            {ringAsset &&
              ringAsset.parts.map((part, pIdx) => (
                <mesh key={pIdx} geometry={part.geom} material={part.mat} castShadow receiveShadow />
              ))}
            <mesh>
              <torusGeometry args={[1.95, 0.08, 8, 24]} />
              <meshStandardMaterial
                color="#fff3c2"
                emissive="#f5ba38"
                emissiveIntensity={2.1}
                transparent
                opacity={0.78}
                depthWrite={false}
              />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}

/**
 * v10 Mechanic #3: Giant Slow-Swing Pendulum Cradle Platform (`巨型天工摆锤浮台`)
 * Wide 5.2m octagonal stone cradle (`v10_pendulum_cradle.glb`) swinging slowly & predictably while staying level!
 */
function PendulumSwingPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const cradleModel = useV10PreparedScene('/assets/models/v10_pendulum_cradle.glb', 'pendulum_cradle', '#ffebc2', 0.45);
  const bodyRef = useRef<RapierRigidBody>(null);
  const cableVisRef = useRef<THREE.Group>(null);
  const cfg = stage.pendulumPlatform!;
  const [px, py, pz] = cfg.pivot;
  const fwdX = Math.sin(cfg.swingAxisYaw);
  const fwdZ = Math.cos(cfg.swingAxisYaw);
  const baseQuat = useMemo(
    () => new THREE.Quaternion().setFromAxisAngle(Y_AXIS, cfg.swingAxisYaw),
    [cfg.swingAxisYaw]
  );

  const mpId = `${stage.id}_pendulum_cradle`;
  const prevPosRef = useRef(new THREE.Vector3(px, py - cfg.armLength, pz));
  const initCarryRef = useRef(false);

  useEffect(() => {
    runtimeRef.movingPlatforms.set(mpId, {
      id: mpId,
      position: new THREE.Vector3(px, py - cfg.armLength, pz),
      prevPosition: new THREE.Vector3(px, py - cfg.armLength, pz),
      delta: new THREE.Vector3(),
      halfSize: new THREE.Vector3(cfg.deckRadius, 0.6, cfg.deckRadius),
    });
    return () => {
      runtimeRef.movingPlatforms.delete(mpId);
    };
  }, [mpId, px, py, pz, cfg.armLength, cfg.deckRadius]);

  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
    initCarryRef.current = false;
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive) return;
    const body = bodyRef.current;
    if (!body) return;
    const t = onlineGame ? gameSeconds() : state.clock.elapsedTime;
    const angle = Math.sin(t * cfg.speed + cfg.phase) * cfg.maxAngle;
    const horiz = Math.sin(angle) * cfg.armLength;
    const vert = -Math.cos(angle) * cfg.armLength;

    const nx = px + fwdX * horiz;
    const ny = py + vert;
    const nz = pz + fwdZ * horiz;

    body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    body.setNextKinematicRotation(baseQuat);

    if (cableVisRef.current) {
      cableVisRef.current.rotation.x = -angle;
    }

    const mp = runtimeRef.movingPlatforms.get(mpId);
    if (mp) {
      if (!initCarryRef.current) {
        mp.position.set(nx, ny, nz);
        mp.prevPosition.set(nx, ny, nz);
        mp.delta.set(0, 0, 0);
        prevPosRef.current.set(nx, ny, nz);
        initCarryRef.current = true;
      } else {
        mp.prevPosition.copy(prevPosRef.current);
        mp.position.set(nx, ny, nz);
        const dx = nx - prevPosRef.current.x;
        const dy = ny - prevPosRef.current.y;
        const dz = nz - prevPosRef.current.z;
        if (dx * dx + dy * dy + dz * dz < 4.0) {
          mp.delta.set(dx, dy, dz);
        } else {
          mp.delta.set(0, 0, 0);
        }
        prevPosRef.current.set(nx, ny, nz);
      }
    }
  });

  const cableLen = Math.max(1.2, cfg.armLength - 4.15);

  return (
    <group name={`pendulum-platform-${stage.id}`}>
      {/* Overhead ornate celestial bronze gantry beam */}
      <group position={[px, py, pz]} rotation={[0, cfg.swingAxisYaw, 0]}>
        <mesh castShadow material={mats.goldAccent}>
          <boxGeometry args={[7.4, 0.58, 0.72]} />
        </mesh>
        {[-3.4, 3.4].map((ox, i) => (
          <mesh key={i} position={[ox, 0.45, 0]} material={mats.stone}>
            <octahedronGeometry args={[0.52, 0]} />
          </mesh>
        ))}
        {/* Upper suspension cable swinging smoothly down to the cradle yoke */}
        <group ref={cableVisRef}>
          <mesh position={[0, -cableLen * 0.5, 0]} material={mats.goldAccent}>
            <cylinderGeometry args={[0.09, 0.09, cableLen, 8]} />
          </mesh>
        </group>
      </group>

      {/* Level swinging octagonal carved stone cradle (flush top at local Y=0!) */}
      <RigidBody
        ref={bodyRef}
        type="kinematicPosition"
        ccd
        position={[px, py - cfg.armLength, pz]}
        rotation={[0, cfg.swingAxisYaw, 0]}
        colliders={false}
      >
        <CylinderCollider position={[0, -0.52, 0]} args={[0.52, cfg.deckRadius]} friction={0.94} restitution={0} />
        <primitive object={cradleModel} />
      </RigidBody>
    </group>
  );
}

/**
 * v10 Mechanic #4: Directional Lotus Launch Pad (`定向弹射莲台 / 风压发射台`)
 * Sculpted 8-petal `v10_lotus_launch_pad.glb` + floating luminous parabolic trajectory guide motes!
 */
function LotusLaunchPadPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const lotusModel = useV10PreparedScene('/assets/models/v10_lotus_launch_pad.glb', 'lotus_launch_pad', '#ffe8a3', 0.52);
  const pulseRef = useRef<THREE.Group>(null);
  const motesRef = useRef<THREE.Group>(null);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const cfg = stage.launchPad!;
  const r = Math.min(w, d) * 0.5;
  const yaw = stage.rotationY ?? 0;

  useEffect(() => {
    courseMechanismsRef.launchPads.set(stage.id, {
      id: stage.id,
      center: new THREE.Vector3(x, y, z),
      radius: cfg.radius,
      launchVel: new THREE.Vector3(...cfg.launchVel),
      lastLaunchTime: -10,
      lastTriggeredByPlayer: [-10, -10, -10, -10],
    });
    return () => {
      courseMechanismsRef.launchPads.delete(stage.id);
    };
  }, [stage.id, x, y, z, cfg.radius, cfg.launchVel]);

  // Precompute 8 analytical parabolic arc points guiding the player's eye across the cloud valley!
  const arcPoints = useMemo(() => {
    const pts: [number, number, number][] = [];
    const [vx, vy, vz] = cfg.launchVel;
    const g = PHYSICS.GRAVITY;
    for (let k = 1; k <= 8; k++) {
      const t = (k / 9) * cfg.flightTime;
      pts.push([x + vx * t, y + 0.9 + vy * t + 0.5 * g * t * t, z + vz * t]);
    }
    return pts;
  }, [x, y, z, cfg.launchVel, cfg.flightTime]);

  useFrame((state) => {
    if (!chunkActive) return;
    const t = state.clock.elapsedTime;
    const pad = courseMechanismsRef.launchPads.get(stage.id);
    if (pulseRef.current && pad) {
      const since = t - pad.lastLaunchTime;
      if (since >= 0 && since < 0.55) {
        const sp = Math.sin(since * 20) * Math.exp(-since * 5) * 0.25;
        pulseRef.current.scale.set(1 - sp * 0.4, 1 + sp, 1 - sp * 0.4);
      } else {
        pulseRef.current.scale.setScalar(1);
      }
    }
    if (motesRef.current) {
      const kids = motesRef.current.children;
      for (let i = 0; i < kids.length; i++) {
        const sc = 0.72 + 0.35 * Math.sin(t * 4.2 - i * 0.65);
        kids[i].scale.setScalar(sc);
      }
    }
  });

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  return (
    <group name={`launch-pad-${stage.id}`}>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CylinderCollider args={[h / 2, r]} friction={0.86} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[r, r * 0.92, 0.38, 22]} />
        </mesh>
      </RigidBody>

      <group position={[x, y + 0.04, z]} rotation={[0, yaw, 0]} ref={pulseRef}>
        <primitive object={lotusModel} />
      </group>

      {/* Floating Jade-Gold Parabolic Trajectory Sightline Motes */}
      <group ref={motesRef}>
        {arcPoints.map((pt, idx) => (
          <mesh key={idx} position={pt}>
            <octahedronGeometry args={[0.24, 0]} />
            <meshStandardMaterial
              color="#d8ffec"
              emissive="#4ee6b4"
              emissiveIntensity={1.9}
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
 * v10 Mechanic #5: Rhythm Flip-Bridge (`节奏翻转石板桥`)
 * 3 sequential beveled ivory & bronze slabs (`v10_rhythm_flip_slab.glb`) with clear golden warning telegraph!
 */
function FlipBridgePanel({
  panel,
  cycleSec,
  panelWidth,
  panelDepth,
  slabParts,
  chunkActive,
}: {
  panel: NonNullable<LevelStage['flipBridge']>['panels'][number];
  cycleSec: number;
  panelWidth: number;
  panelDepth: number;
  slabParts: { geom: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }[] | null;
  chunkActive: boolean;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const warnMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const baseQuat = useMemo(() => new THREE.Quaternion().setFromAxisAngle(Y_AXIS, panel.yaw), [panel.yaw]);
  const flipQuat = useMemo(() => new THREE.Quaternion(), []);
  const finalQuat = useMemo(() => new THREE.Quaternion(), []);
  const X_AXIS = useMemo(() => new THREE.Vector3(1, 0, 0), []);

  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive) return;
    const body = bodyRef.current;
    if (!body) return;
    const t = (onlineGame ? gameSeconds() : state.clock.elapsedTime) + panel.phaseOffset;
    const cycles = Math.floor(t / cycleSec);
    const localT = t - cycles * cycleSec;

    // 0..2.35s: Flat safe | 2.35..3.25s: 0.9s golden telegraph shimmer | 3.25..4.05s: Smooth 180° flip | 4.05..4.40s: Settled
    let flipAngle = cycles * Math.PI;
    let warnIntensity = 0.35;
    if (localT >= 2.35 && localT < 3.25) {
      const u = (localT - 2.35) / 0.9;
      flipAngle += Math.sin(u * Math.PI * 6) * 0.055 * (0.4 + 0.6 * u);
      warnIntensity = 1.6 + u * 2.4;
    } else if (localT >= 3.25 && localT < 4.05) {
      const u = (localT - 3.25) / 0.8;
      const eased = 0.5 - 0.5 * Math.cos(u * Math.PI);
      flipAngle += eased * Math.PI;
      warnIntensity = 2.8;
    } else if (localT >= 4.05) {
      flipAngle += Math.PI;
      warnIntensity = 0.45;
    }

    flipQuat.setFromAxisAngle(X_AXIS, flipAngle);
    finalQuat.copy(baseQuat).multiply(flipQuat);
    body.setNextKinematicRotation(finalQuat);

    if (warnMatRef.current) {
      warnMatRef.current.emissiveIntensity = warnIntensity;
    }
  });

  const [cx, cy, cz] = panel.center;

  return (
    <RigidBody
      ref={bodyRef}
      type="kinematicPosition"
      ccd
      position={[cx, cy - 0.26, cz]}
      rotation={[0, panel.yaw, 0]}
      colliders={false}
    >
      <CuboidCollider args={[panelWidth * 0.5, 0.26, panelDepth * 0.5]} friction={0.92} restitution={0} />
      {slabParts &&
        slabParts.map((part, idx) => (
          <mesh key={idx} geometry={part.geom} material={part.mat} castShadow receiveShadow />
        ))}
      {/* Glowing warning strip along front/back edges (brightens sharply 0.9s before flipping!) */}
      <mesh position={[0, 0, 0]}>
        <boxGeometry args={[panelWidth + 0.08, 0.55, 0.14]} />
        <meshStandardMaterial
          ref={warnMatRef}
          color="#ffe699"
          emissive="#f59822"
          emissiveIntensity={0.35}
          roughness={0.25}
        />
      </mesh>
    </RigidBody>
  );
}

function RhythmFlipBridgePlatform({ stage, chunkActive }: { stage: LevelStage; chunkActive: boolean }) {
  const slabAsset = useExtractedV10MultiMesh('/assets/models/v10_rhythm_flip_slab.glb', '#ffe5a8', 0.46);
  const cfg = stage.flipBridge!;

  return (
    <group name={`flip-bridge-${stage.id}`}>
      {cfg.panels.map((panel, idx) => (
        <FlipBridgePanel
          key={idx}
          panel={panel}
          cycleSec={cfg.cycleSec}
          panelWidth={cfg.panelWidth}
          panelDepth={cfg.panelDepth}
          slabParts={slabAsset?.parts ?? null}
          chunkActive={chunkActive}
        />
      ))}
    </group>
  );
}

/**
 * v10 Mechanic #6: Wide Smooth Drifting Sky-Barge (`宽幅巡航浮空石舟`)
 * Broad 6.0m × 4.8m carved sky ferry (`v10_drifting_sky_barge.glb`) gliding serenely along a curved cloud arc!
 */
function DriftingSkyBargePlatform({ stage, chunkActive }: { stage: LevelStage; chunkActive: boolean }) {
  const bargeModel = useV10PreparedScene('/assets/models/v10_drifting_sky_barge.glb', 'drifting_sky_barge', '#ffebc2', 0.46);
  const bodyRef = useRef<RapierRigidBody>(null);
  const cfg = stage.skyBarge!;
  const mpId = `${stage.id}_sky_barge`;

  const p0 = useMemo(() => new THREE.Vector3(...cfg.startPoint), [cfg.startPoint]);
  const p1 = useMemo(() => new THREE.Vector3(...cfg.arcBow), [cfg.arcBow]);
  const p2 = useMemo(() => new THREE.Vector3(...cfg.endPoint), [cfg.endPoint]);
  const baseQuat = useMemo(() => new THREE.Quaternion().setFromAxisAngle(Y_AXIS, cfg.yaw), [cfg.yaw]);
  const prevPosRef = useRef(p0.clone());
  const initCarryRef = useRef(false);

  useEffect(() => {
    runtimeRef.movingPlatforms.set(mpId, {
      id: mpId,
      position: p0.clone(),
      prevPosition: p0.clone(),
      delta: new THREE.Vector3(),
      halfSize: new THREE.Vector3(cfg.deckWidth * 0.55, 0.72, cfg.deckDepth * 0.55),
    });
    return () => {
      runtimeRef.movingPlatforms.delete(mpId);
    };
  }, [mpId, p0, cfg.deckWidth, cfg.deckDepth]);

  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
    initCarryRef.current = false;
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive) return;
    const body = bodyRef.current;
    if (!body) return;
    const t = onlineGame ? gameSeconds() : state.clock.elapsedTime;
    const raw = 0.5 - 0.5 * Math.cos(t * cfg.speed + cfg.phase);
    // Soft boarding dwell pauses at start (raw <= 0.08) and end (raw >= 0.92)!
    const u = THREE.MathUtils.smoothstep(raw, 0.08, 0.92);
    const inv = 1 - u;

    const nx = inv * inv * p0.x + 2 * inv * u * p1.x + u * u * p2.x;
    const ny = inv * inv * p0.y + 2 * inv * u * p1.y + u * u * p2.y;
    const nz = inv * inv * p0.z + 2 * inv * u * p1.z + u * u * p2.z;

    body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    body.setNextKinematicRotation(baseQuat);

    const mp = runtimeRef.movingPlatforms.get(mpId);
    if (mp) {
      if (!initCarryRef.current) {
        mp.position.set(nx, ny, nz);
        mp.prevPosition.set(nx, ny, nz);
        mp.delta.set(0, 0, 0);
        prevPosRef.current.set(nx, ny, nz);
        initCarryRef.current = true;
      } else {
        mp.prevPosition.copy(prevPosRef.current);
        mp.position.set(nx, ny, nz);
        const dx = nx - prevPosRef.current.x;
        const dy = ny - prevPosRef.current.y;
        const dz = nz - prevPosRef.current.z;
        if (dx * dx + dy * dy + dz * dz < 4.0) {
          mp.delta.set(dx, dy, dz);
        } else {
          mp.delta.set(0, 0, 0);
        }
        prevPosRef.current.set(nx, ny, nz);
      }
    }
  });

  return (
    <group name={`sky-barge-${stage.id}`}>
      {/* Subtle luminous boarding beacon rings marking start & end cruise moorings */}
      {[cfg.startPoint, cfg.endPoint].map((pt, idx) => (
        <mesh key={idx} position={[pt[0], pt[1] - 0.12, pt[2]]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[1.65, 0.06, 6, 20]} />
          <meshStandardMaterial
            color="#d8ffec"
            emissive="#4ee6b4"
            emissiveIntensity={1.55}
            transparent
            opacity={0.55}
            depthWrite={false}
          />
        </mesh>
      ))}

      <RigidBody
        ref={bodyRef}
        type="kinematicPosition"
        ccd
        position={cfg.startPoint}
        rotation={[0, cfg.yaw, 0]}
        colliders={false}
      >
        {/* Exact flush wide ferry deck collider (top strictly at local Y=0!) */}
        <CuboidCollider
          position={[0, -0.68, 0]}
          args={[cfg.deckWidth * 0.5, 0.68, cfg.deckDepth * 0.5]}
          friction={0.95}
          restitution={0}
        />
        <primitive object={bargeModel} />
      </RigidBody>
    </group>
  );
}

/**
 * v10 Mechanic #7: Multi-Route Celestial Ruin Gauntlet (`多路径立体古殿复合段`)
 * Wide sanctuary terrace crowned by sculpted Blender `v10_celestial_ruin_arch.glb`:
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
  const archModel = useV10PreparedScene('/assets/models/v10_celestial_ruin_arch.glb', 'celestial_ruin_arch', '#ffebc2', 0.46);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const cfg = stage.ruinGauntlet!;
  const yaw = cfg.archYaw;

  const deckMat = selectDeckMaterial(stage, mats);

  return (
    <RigidBody type="fixed" position={[x, y, z]} rotation={[0, yaw, 0]} colliders={false}>
      {/* Main sanctuary deck (top flush at local Y=0) */}
      <CuboidCollider position={[0, -h * 0.5, 0]} args={[w * 0.5, h * 0.5, d * 0.5]} friction={0.88} restitution={0} />
      <mesh position={[0, -0.18, 0]} castShadow receiveShadow material={deckMat}>
        <boxGeometry args={[w, 0.36, d]} />
      </mesh>
      <mesh position={[0, -0.40, 0]} material={mats.goldAccent}>
        <boxGeometry args={[w + 0.16, 0.12, d + 0.16]} />
      </mesh>

      {/* Monumental Blender 4.2.3 Celestial Ruin Gatehouse (`v10_celestial_ruin_arch.glb`) */}
      <primitive object={archModel} />

      {/* Exact 1:1 Archway Colliders matched to manifest_v10.json (pillarOffsetX=±2.45, eaveTopY=2.65, highBeamTopY=4.90) */}
      <CuboidCollider position={[-2.45, 2.15, 0]} args={[0.56, 2.15, 0.58]} friction={0} />
      <CuboidCollider position={[2.45, 2.15, 0]} args={[0.56, 2.15, 0.58]} friction={0} />

      {/* Flanking low stone climb steps (Y = +1.15m) -> intuitive outer-eave mantle route! */}
      {[-1, 1].map((sx) => (
        <group key={sx}>
          <CuboidCollider position={[sx * 3.75, 0.575, -1.65]} args={[0.85, 0.575, 0.92]} friction={0.88} />
          <mesh position={[sx * 3.75, 0.575, -1.65]} castShadow receiveShadow material={mats.stone}>
            <boxGeometry args={[1.7, 1.15, 1.84]} />
          </mesh>
          {/* Outer Eave Walkable Mantle Shelf (top strictly at Y=2.65m!) */}
          <CuboidCollider position={[sx * 3.45, 2.43, 0]} args={[0.82, 0.22, 0.92]} friction={0.88} />
        </group>
      ))}

      {/* Grand High Speedrun Roof Beam (flat walkable top strictly at Y=4.90m!) */}
      <CuboidCollider position={[0, 4.55, 0]} args={[3.9, 0.35, 0.92]} friction={0.88} />
    </RigidBody>
  );
}

function renderInteractiveStage(stage: LevelStage, mats: MaterialSet, chunkActive: boolean) {
  switch (stage.type) {
    case 'sky_slide':
      return <BankedSkySlidePlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'boost_ring_chain':
      return <BoostRingChainPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'pendulum_platform':
      return <PendulumSwingPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'launch_pad':
      return <LotusLaunchPadPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'flip_bridge':
      return <RhythmFlipBridgePlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'sky_barge':
      return <DriftingSkyBargePlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'ruin_gauntlet':
      return <RuinGauntletPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'pillar':
      return <PillarPlatform key={stage.id} stage={stage} />;
    case 'bounce':
      return <BouncePlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'bridge':
      return <BridgePlatform key={stage.id} stage={stage} mats={mats} />;
    case 'seesaw':
      return <SeesawPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'windmill_walk':
      return <WindmillWalkPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'pendulum':
      return <PendulumPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'crosswind':
      return <CrosswindPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'crumble':
      return <CrumblePlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'updraft':
      return <UpdraftPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'boost_ramp':
      return <BoostRampPlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
    case 'wind_cannon':
      return <WindCannonPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'broken_bridge':
    case 'narrow_beam':
      return <NonCircularSpanPlatform key={stage.id} stage={stage} />;
    case 'celestial_gear':
      return <CelestialGearPlatform key={stage.id} stage={stage} chunkActive={chunkActive} />;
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

  const summitPos = (LEVEL_STAGES.find((s) => s.isSummit) ?? LEVEL_STAGES[LEVEL_STAGES.length - 1]).position;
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
            <ChunkInstancedUnderstructures stages={stages} />
            <ChunkFoliageEcosystem stages={stages} groundMap={mats.grassAlbedoTex} active={isActive} />
          </group>
        );
      })}

      {/* 2-Draw-Call Global Distant Spire Silhouettes */}
      <DistantLandmarksInstanced chunks={chunks} activeChunkIdx={activeChunkIdx} />

      {/* Always-visible 663m Distant Celestial Light Spire */}
      <mesh position={[summitPos[0], summitPos[1] + 55, summitPos[2]]}>
        <cylinderGeometry args={[0.7, 2.2, 110, 12, 1, true]} />
        <meshBasicMaterial
          color="#ffe388"
          transparent
          opacity={0.14}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
