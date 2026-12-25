import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, CylinderCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { getAllStagesForSession, LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { networkTransport } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';
import { computeFlushBridgePlacement } from '../graphics/alignmentUtils';
import {
  AqueductArchProp,
  BouncyMushroomProp,
  CheckpointLanternProp,
  RuinArchProp,
  SnowShrineProp,
  SummitTempleAltarProp,
  useExtractedGLBMesh,
  useScenicMaterialSet,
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
      return mats.cliffRock;
    case 'aqueduct':
      return mats.aqueductStone;
    case 'tundra':
    default:
      return stage.propTag === 'ruin_gate' ? mats.stone : mats.grassTop;
  }
}

function selectRimMaterial(stage: LevelStage, mats: MaterialSet) {
  if (stage.zone === 'celestial') return mats.temple;
  if (stage.zone === 'aqueduct') return mats.aqueductStone;
  if (stage.zone === 'pillars') return mats.basaltStone;
  return mats.cliffRock;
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
 * Instanced GLB Island Undersides & Carved Stone Pillar Columns per Chunk:
 * Compresses 25–40 individual island underside & column draw calls down to JUST 4 InstancedMesh calls!
 */
function ChunkInstancedUnderstructures({ stages }: { stages: LevelStage[] }) {
  const heroMesh = useExtractedGLBMesh('/assets/models/cliff_island_hero.glb', '#ffbf78', 0.46);
  const bMesh = useExtractedGLBMesh('/assets/models/floating_island_b.glb', '#ffbf78', 0.46);
  const basaltMesh = useExtractedGLBMesh('/assets/models/cliff_rock_base.glb', '#d4b4f0', 0.46);
  const pillarMesh = useExtractedGLBMesh('/assets/models/stone_pillar.glb', '#ffd494', 0.48);

  const heroRef = useRef<THREE.InstancedMesh>(null);
  const bRef = useRef<THREE.InstancedMesh>(null);
  const basaltRef = useRef<THREE.InstancedMesh>(null);
  const pillarRef = useRef<THREE.InstancedMesh>(null);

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
    const hero: UnderItem[] = [];
    const b: UnderItem[] = [];
    const basalt: UnderItem[] = [];
    const pillars: UnderItem[] = [];

    const pushIsland = (
      list: UnderItem[],
      refAsset: { size: THREE.Vector3 } | null,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      ry = 0
    ) => {
      if (!refAsset) return;
      const sx = (w * 1.16) / Math.max(refAsset.size.x, 0.1);
      const szScale = (d * 1.16) / Math.max(refAsset.size.z, 0.1);
      const targetH = Math.max(h * 1.2, Math.min(w, d) * 0.78);
      const sy = targetH / Math.max(refAsset.size.y, 0.1);
      // Top of normalized GLB sits at local y = 0 -> place at `y - 0.34` cleanly below walkable deck!
      list.push({ x, y: y - 0.34, z, sx, sy, sz: szScale, ry });
    };

    for (const s of stages) {
      const [x, y, z] = s.position;
      const [w, h, d] = s.size;
      if (s.type === 'static') {
        if (s.zone === 'pillars' || s.zone === 'snowpeak') {
          pushIsland(basalt, basaltMesh, x, y, z, w, h, d);
        } else if (s.zone === 'windmill') {
          pushIsland(b, bMesh, x, y, z, w, h, d);
        } else {
          pushIsland(hero, heroMesh, x, y, z, w, h, d);
        }
      } else if (s.type === 'bounce' || s.type === 'updraft') {
        if (s.zone === 'tundra' || s.zone === 'aqueduct') {
          pushIsland(hero, heroMesh, x, y, z, w, h, d);
        } else {
          pushIsland(b, bMesh, x, y, z, w, h, d);
        }
      } else if (s.type === 'pendulum') {
        pushIsland(b, bMesh, x, y, z, w, h, d, s.rotationY ?? 0);
      } else if (s.type === 'pillar' && pillarMesh) {
        const sx = (w * 0.92) / Math.max(pillarMesh.size.x, 0.1);
        const szScale = (w * 0.92) / Math.max(pillarMesh.size.z, 0.1);
        const sy = h / Math.max(pillarMesh.size.y, 0.1);
        pillars.push({ x, y: y - 0.1, z, sx, sy, sz: szScale, ry: s.rotationY ?? 0 });
      }
    }
    return { hero, b, basalt, pillars };
  }, [stages, heroMesh, bMesh, basaltMesh, pillarMesh]);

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
    fill(heroRef.current, buckets.hero);
    fill(bRef.current, buckets.b);
    fill(basaltRef.current, buckets.basalt);
    fill(pillarRef.current, buckets.pillars);
  }, [buckets]);

  return (
    <group name="chunk-instanced-understructures">
      {heroMesh && buckets.hero.length > 0 && (
        <instancedMesh
          ref={heroRef}
          args={[heroMesh.geom, heroMesh.mat, buckets.hero.length]}
          receiveShadow
          frustumCulled={false}
        />
      )}
      {bMesh && buckets.b.length > 0 && (
        <instancedMesh
          ref={bRef}
          args={[bMesh.geom, bMesh.mat, buckets.b.length]}
          receiveShadow
          frustumCulled={false}
        />
      )}
      {basaltMesh && buckets.basalt.length > 0 && (
        <instancedMesh
          ref={basaltRef}
          args={[basaltMesh.geom, basaltMesh.mat, buckets.basalt.length]}
          receiveShadow
          frustumCulled={false}
        />
      )}
      {pillarMesh && buckets.pillars.length > 0 && (
        <instancedMesh
          ref={pillarRef}
          args={[pillarMesh.geom, pillarMesh.mat, buckets.pillars.length]}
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
  const lanternX = x - w * 0.28;
  const lanternZ = z + d * 0.21;
  // Widened pavilion smooth collider radius (0.92m) matches actual pagoda eaves & pillars -> ZERO pavilion clipping!
  useObstacleRegistration(`${stage.id}_cp`, lanternX, y + 1.0, lanternZ, 0.96, chunkActive && hasLantern);

  const hasRuinArch = stage.propTag === 'ruin_gate' || stage.propTag === 'ruin_arch';
  const hasAqueductArch = stage.propTag === 'aqueduct_arch';
  const hasSnowShrine = stage.propTag === 'snow_shrine';
  const hasAnyArch = hasRuinArch || hasAqueductArch || hasSnowShrine;
  const archX = x;
  const archZ = z - d * 0.31;
  const archScale = stage.propTag === 'ruin_gate' ? 1.02 : 0.78;
  const pillarHalfSpan = 2.15 * archScale;
  useObstacleRegistration(`${stage.id}_archL`, archX - pillarHalfSpan, y + 1.6, archZ, 0.68, chunkActive && hasAnyArch && w >= 5.6);
  useObstacleRegistration(`${stage.id}_archR`, archX + pillarHalfSpan, y + 1.6, archZ, 0.68, chunkActive && hasAnyArch && w >= 5.6);

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const useRoundedPlateau = stage.zone !== 'celestial';
  const cylRadius = Math.max(w, d) * 0.52;
  const cylScaleX = w / (cylRadius * 2);
  const cylScaleZ = d / (cylRadius * 2);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w * 0.48, h / 2, d * 0.48]} friction={0.86} restitution={0} />

        {useRoundedPlateau ? (
          <group>
            <mesh
              position={[0, h / 2 - 0.19, 0]}
              scale={[cylScaleX, 1, cylScaleZ]}
              castShadow
              receiveShadow
              material={plateauMats}
            >
              <cylinderGeometry args={[cylRadius * 0.99, cylRadius * 0.92, 0.38, 28]} />
            </mesh>
            <mesh
              position={[0, h / 2 - 0.54, 0]}
              scale={[cylScaleX, 1, cylScaleZ]}
              receiveShadow
              material={rimMat}
            >
              <cylinderGeometry args={[cylRadius * 0.94, cylRadius * 0.78, 0.36, 20]} />
            </mesh>
          </group>
        ) : (
          <group>
            <mesh position={[0, h / 2 - 0.16, 0]} castShadow receiveShadow material={mats.temple}>
              <boxGeometry args={[w, 0.32, d]} />
            </mesh>
            <mesh position={[0, h / 2 - 0.36, 0]} material={mats.goldAccent}>
              <boxGeometry args={[w + 0.18, 0.12, d + 0.18]} />
            </mesh>
            <mesh position={[0, h / 2 - 0.62, 0]} material={mats.temple}>
              <boxGeometry args={[w * 0.9, 0.42, d * 0.9]} />
            </mesh>
          </group>
        )}

        {stage.zone === 'aqueduct' && w >= 4.2 && (
          <group position={[0, h / 2, 0]}>
            {[-1, 1].map((side) => (
              <group key={side} position={[side * (w * 0.43), 0.24, 0]}>
                <CuboidCollider args={[0.17, 0.24, d * 0.28]} friction={0} restitution={0} />
                <mesh castShadow receiveShadow material={mats.aqueductStone}>
                  <boxGeometry args={[0.34, 0.48, d * 0.56]} />
                </mesh>
              </group>
            ))}
          </group>
        )}

        {stage.zone === 'snowpeak' && !stage.isSummit && (
          <mesh
            position={[0, h / 2 + 0.02, 0]}
            scale={[cylScaleX * 0.94, 0.22, cylScaleZ * 0.94]}
            receiveShadow
            material={mats.snowTop}
          >
            <cylinderGeometry args={[cylRadius * 0.86, cylRadius * 0.98, 0.35, 12]} />
          </mesh>
        )}
      </RigidBody>

      {/* Biome-Dedicated Monument Landmarks with full Twin Pillar + Overhead Lintel smooth colliders */}
      {hasAnyArch && w >= 5.6 && (
        <group>
          {hasAqueductArch ? (
            <AqueductArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale * 0.92} />
          ) : hasSnowShrine ? (
            <SnowShrineProp position={[archX, y, archZ]} rotationY={0} scale={archScale * 0.95} />
          ) : (
            <RuinArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale} />
          )}
          <RigidBody type="fixed" position={[archX, y, archZ]} colliders={false}>
            <CylinderCollider position={[-pillarHalfSpan, 2.0 * archScale, 0]} args={[2.0 * archScale, 0.54]} friction={0} />
            <CylinderCollider position={[pillarHalfSpan, 2.0 * archScale, 0]} args={[2.0 * archScale, 0.54]} friction={0} />
            {/* Overhead lintel collider prevents jumping straight through arch crown */}
            <CuboidCollider position={[0, 4.15 * archScale, 0]} args={[pillarHalfSpan + 0.55, 0.48, 0.58]} friction={0} />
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

function PillarPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const [x, y, z] = stage.position;
  const [w] = stage.size;
  const r = w * 0.5;
  const yaw = stage.rotationY ?? 0;

  const deckMat = selectDeckMaterial(stage, mats);
  const accentMat =
    stage.zone === 'celestial'
      ? mats.goldAccent
      : stage.zone === 'snowpeak'
        ? mats.snowTop
        : mats.stone;

  return (
    <RigidBody type="fixed" position={[x, y, z]} rotation={[0, yaw, 0]} colliders={false}>
      <CylinderCollider position={[0, -0.45, 0]} args={[0.45, r * 0.98]} friction={0.88} restitution={0} />
      <mesh position={[0, -0.11, 0]} castShadow receiveShadow material={deckMat}>
        <cylinderGeometry args={[r * 1.02, r * 0.94, 0.22, 8]} />
      </mesh>
      <mesh position={[0, -0.27, 0]} receiveShadow material={accentMat}>
        <cylinderGeometry args={[r * 0.88, r * 0.92, 0.14, 8]} />
      </mesh>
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

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w * 0.48, h / 2, d * 0.48]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[w * 0.5, w * 0.44, 0.38, 14]} />
        </mesh>
      </RigidBody>

      <RigidBody type="fixed" position={[x, y + 0.65, z]} colliders={false}>
        <CylinderCollider args={[0.65, bounce.radius * 0.8]} friction={0.4} restitution={0.2} />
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
      {/* Extended (+0.36m) buttery-smooth zero-friction ramp collider bridging island seams seamlessly! */}
      <CuboidCollider
        position={[0, -geom.thickness * 0.5, 0]}
        args={[geom.width * 0.52, geom.thickness * 0.5, geom.slopeLen * 0.5 + 0.36]}
        friction={0}
        restitution={0}
      />
      {/* Smooth zero-friction invisible side handrail guard colliders preventing rail/post clipping! */}
      <CuboidCollider
        position={[-(geom.width * 0.5 - 0.04), 0.52, 0]}
        args={[0.10, 0.52, geom.slopeLen * 0.48]}
        friction={0}
        restitution={0}
      />
      <CuboidCollider
        position={[geom.width * 0.5 - 0.04, 0.52, 0]}
        args={[0.10, 0.52, geom.slopeLen * 0.48]}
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

function MovingPlatform({
  stage,
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const [bx, by, bz] = stage.position;
  const [w, h, d] = stage.size;
  const offset = stage.moveOffset ?? [0, 0, 0];
  const speed = stage.moveSpeed ?? 0.6;
  const phase = stage.movePhase ?? 0;

  useEffect(() => {
    const startPos = new THREE.Vector3(bx, by, bz);
    runtimeRef.movingPlatforms.set(stage.id, {
      id: stage.id,
      position: startPos.clone(),
      prevPosition: startPos.clone(),
      delta: new THREE.Vector3(),
      halfSize: new THREE.Vector3(w / 2, h / 2, d / 2),
    });
    return () => {
      runtimeRef.movingPlatforms.delete(stage.id);
    };
  }, [stage.id, bx, by, bz, w, h, d]);

  useEffect(() => {
    bodyRef.current?.setEnabled(chunkActive);
  }, [chunkActive]);

  useFrame((state) => {
    if (!chunkActive) return;
    const body = bodyRef.current;
    const entry = runtimeRef.movingPlatforms.get(stage.id);
    if (!body || !entry) return;

    const s = Math.sin(state.clock.elapsedTime * speed + phase);
    const nx = bx + offset[0] * s;
    const ny = by + offset[1] * s;
    const nz = bz + offset[2] * s;

    entry.prevPosition.copy(entry.position);
    entry.position.set(nx, ny, nz);
    entry.delta.subVectors(entry.position, entry.prevPosition);

    body.setNextKinematicTranslation({ x: nx, y: ny - h / 2, z: nz });
  });

  return (
    <RigidBody ref={bodyRef} type="kinematicPosition" position={[bx, by - h / 2, bz]} colliders={false}>
      <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.92} restitution={0} />
      <mesh position={[0, 0.08, 0]} castShadow receiveShadow material={mats.movingStone}>
        <cylinderGeometry args={[Math.max(w, d) * 0.56, Math.max(w, d) * 0.44, h * 0.85, 8]} />
      </mesh>
      <mesh position={[0, h / 2 - 0.06, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[Math.max(w, d) * 0.48, 0.085, 6, 16]} />
        <meshStandardMaterial color="#a8f5ff" emissive="#45d1eb" emissiveIntensity={1.3} roughness={0.25} />
      </mesh>
      <mesh position={[0, -h * 0.82, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[Math.min(w, d) * 0.25, 1.25, 6]} />
        <meshStandardMaterial color="#9ef7ff" emissive="#3ac5e0" emissiveIntensity={1.5} roughness={0.2} />
      </mesh>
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
    if (!chunkActive) return;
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

      <RigidBody ref={bodyRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.length / 2, h / 2, cfg.width / 2]} friction={0.92} restitution={0} />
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
    const angle = state.clock.elapsedTime * cfg.speed;
    const dAngle = angle - prevAngleRef.current;
    prevAngleRef.current = angle;

    quatRef.current.setFromAxisAngle(Y_AXIS, angle);
    body.setNextKinematicRotation(quatRef.current);

    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      if (!m.body || !m.grounded) continue;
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
      <RigidBody ref={wheelRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.bladeSpan / 2, h / 2, cfg.bladeWidth / 2]} friction={0.95} restitution={0} />
        <CuboidCollider args={[cfg.bladeWidth / 2, h / 2, cfg.bladeSpan / 2]} friction={0.95} restitution={0} />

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
    const angle = Math.sin(state.clock.elapsedTime * cfg.speed + (cfg.phase ?? 0)) * cfg.maxAngle;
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

      <RigidBody ref={bobRef} type="kinematicPosition" position={[x, pivotY - cfg.armLength, z]} colliders={false}>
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
    const t = state.clock.elapsedTime;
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
  mats,
  chunkActive,
}: {
  stage: LevelStage;
  mats: MaterialSet;
  chunkActive: boolean;
}) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const meshGroupRef = useRef<THREE.Group>(null);
  const crackMatRef = useRef<THREE.MeshStandardMaterial>(null);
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

    if (entry.state === 'shaking') {
      if (prevStateRef.current === 'solid') {
        soundEngine.playCrumbleRumble();
        networkTransport.sendLevelEvent({
          tick: runtimeRef.tick,
          type: 'crumble_trigger',
          platformId: stage.id,
        });
      }
      entry.timer += dt;
      if (entry.timer >= PHYSICS.CRUMBLE_DELAY) {
        entry.state = 'fallen';
        entry.timer = 0;
        dropOffsetRef.current = 0;
        body.setNextKinematicTranslation({ x, y: y - 400, z });
      }
    } else if (entry.state === 'fallen') {
      entry.timer += dt;
      dropOffsetRef.current += dt * (4.8 + entry.timer * 15.0);
      if (entry.timer >= PHYSICS.CRUMBLE_RESPAWN) {
        entry.state = 'solid';
        entry.timer = 0;
        dropOffsetRef.current = 0;
        body.setNextKinematicTranslation({ x, y: y - h / 2, z });
      }
    }

    prevStateRef.current = entry.state;

    if (meshGroupRef.current && crackMatRef.current) {
      if (entry.state === 'solid') {
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(x, y - h / 2, z);
        meshGroupRef.current.scale.setScalar(1);
        crackMatRef.current.color.set('#3d2318');
        crackMatRef.current.emissive.set('#6e250e');
        crackMatRef.current.emissiveIntensity = 0.3;
      } else if (entry.state === 'shaking') {
        const progress = THREE.MathUtils.clamp(entry.timer / PHYSICS.CRUMBLE_DELAY, 0, 1);
        const jitter = 0.04 + progress * 0.14;
        const t = state.clock.elapsedTime * 54;
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(
          x + Math.sin(t) * jitter,
          y - h / 2 + Math.cos(t * 1.3) * jitter * 0.45,
          z + Math.cos(t * 0.9) * jitter
        );
        meshGroupRef.current.scale.setScalar(1);
        crackMatRef.current.color.set('#ff8844');
        crackMatRef.current.emissive.set('#ff4514');
        crackMatRef.current.emissiveIntensity = 1.2 + progress * 2.6;
      } else {
        const visible = entry.timer < 1.1;
        meshGroupRef.current.visible = visible;
        if (visible) {
          meshGroupRef.current.position.set(x, y - h / 2 - dropOffsetRef.current, z);
          meshGroupRef.current.scale.setScalar(Math.max(0.05, 1 - entry.timer / 1.1));
        }
      }
    }
  });

  const slabMat = stage.zone === 'snowpeak' ? mats.snowTop : stage.zone === 'pillars' ? mats.basaltStone : mats.stone;

  return (
    <group>
      <RigidBody ref={bodyRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.86} restitution={0} />
      </RigidBody>

      <group ref={meshGroupRef} position={[x, y - h / 2, z]}>
        <mesh castShadow receiveShadow material={slabMat}>
          <cylinderGeometry args={[w * 0.56, w * 0.42, h, 7]} />
        </mesh>
        <mesh position={[0, -h * 0.72, 0]} rotation={[Math.PI, 0.5, 0]} material={mats.cliffRock}>
          <coneGeometry args={[w * 0.36, 0.85, 6]} />
        </mesh>
        <mesh position={[0, h / 2 + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0.58]}>
          <planeGeometry args={[w * 0.78, 0.15]} />
          <meshStandardMaterial ref={crackMatRef} color="#3d2318" emissive="#6e250e" emissiveIntensity={0.3} />
        </mesh>
        <mesh position={[0, h / 2 + 0.022, 0]} rotation={[-Math.PI / 2, 0, -0.68]}>
          <planeGeometry args={[w * 0.65, 0.13]} />
          <meshStandardMaterial color="#ff7733" emissive="#ff5018" emissiveIntensity={0.85} />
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
    const t = state.clock.elapsedTime;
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

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w * 0.48, h / 2, d * 0.48]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.19, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[w * 0.52, w * 0.46, 0.38, 12]} />
        </mesh>
      </RigidBody>

      <group position={[colX, y, colZ]}>
        <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[up.radius * 0.62, 0.13, 8, 20]} />
          <meshStandardMaterial color="#b4fff5" emissive="#4ce8d2" emissiveIntensity={1.6} />
        </mesh>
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
              ? '#f2e0aa'
              : s.zone === 'snowpeak'
                ? '#c8dff2'
                : s.zone === 'pillars'
                  ? '#8a828f'
                  : s.zone === 'windmill'
                    ? '#b58d6b'
                    : s.zone === 'aqueduct'
                      ? '#87a89e'
                      : '#6ea161';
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

function renderInteractiveStage(stage: LevelStage, mats: MaterialSet, chunkActive: boolean) {
  switch (stage.type) {
    case 'pillar':
      return <PillarPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'bounce':
      return <BouncePlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'bridge':
      return <BridgePlatform key={stage.id} stage={stage} mats={mats} />;
    case 'moving':
      return <MovingPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'seesaw':
      return <SeesawPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'windmill_walk':
      return <WindmillWalkPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'pendulum':
      return <PendulumPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'crosswind':
      return <CrosswindPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'crumble':
      return <CrumblePlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
    case 'updraft':
      return <UpdraftPlatform key={stage.id} stage={stage} mats={mats} chunkActive={chunkActive} />;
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

  const summitPos = LEVEL_STAGES[LEVEL_STAGES.length - 1].position;
  const activeY = activeChunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;

  return (
    <group name="level-root">
      <FoliageWindTicker />

      {/* Pre-mounted persistent chunk pool: toggle `.visible` & pause kinematic ticks with ZERO unmount hitch! */}
      {chunks.map(([chunkIdx, stages]) => {
        const chunkCenterY = chunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;
        const dy = Math.abs(chunkCenterY - activeY);
        const isActive = dy <= PHYSICS.ACTIVE_PHYSICS_WINDOW + 12;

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
