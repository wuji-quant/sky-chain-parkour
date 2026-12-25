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
  FloatingIslandUnderside,
  FoliageBushProp,
  RuinArchProp,
  SnowShrineProp,
  StonePillarColumnProp,
  SummitTempleAltarProp,
  useScenicMaterialSet,
  WindmillTowerProp,
} from '../components/ScenicModules';
import { ChunkFoliageEcosystem, FoliageWindTicker } from '../components/FoliageEcosystem';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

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

/**
 * Registers a solid post/pillar obstacle both physically AND inside runtimeRef.obstaclePosts
 * so Companion AI steers cleanly around lanterns & arch pillars without clipping.
 */
function useObstacleRegistration(id: string, x: number, y: number, z: number, radius: number, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    runtimeRef.obstaclePosts.set(id, { id, x, y, z, radius });
    return () => {
      runtimeRef.obstaclePosts.delete(id);
    };
  }, [id, x, y, z, radius, enabled]);
}

function StaticPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const unlockedCheckpoints = useGameStore((s) => s.unlockedCheckpoints);
  const cpActive = stage.checkpoint ? unlockedCheckpoints.includes(stage.checkpoint.id) : false;

  const hasLantern = Boolean(stage.checkpoint && !stage.isSummit);
  // Seated comfortably inside rounded 14-sided checkpoint plateaus (r = 0.356w < 0.48w) — zero edge overhang!
  const lanternX = x - w * 0.28;
  const lanternZ = z + d * 0.21;
  useObstacleRegistration(`${stage.id}_cp`, lanternX, y + 1.0, lanternZ, 0.56, hasLantern);

  const hasRuinArch = stage.propTag === 'ruin_gate' || stage.propTag === 'ruin_arch';
  const hasAqueductArch = stage.propTag === 'aqueduct_arch';
  const hasSnowShrine = stage.propTag === 'snow_shrine';
  const hasAnyArch = hasRuinArch || hasAqueductArch || hasSnowShrine;
  const archX = x;
  const archZ = z - d * 0.31;
  const archScale = stage.propTag === 'ruin_gate' ? 1.02 : 0.78;
  const pillarHalfSpan = 2.15 * archScale;
  useObstacleRegistration(`${stage.id}_archL`, archX - pillarHalfSpan, y + 1.6, archZ, 0.65, hasAnyArch && w >= 5.6);
  useObstacleRegistration(`${stage.id}_archR`, archX + pillarHalfSpan, y + 1.6, archZ, 0.65, hasAnyArch && w >= 5.6);

  const deckMat = selectDeckMaterial(stage, mats);
  const rimMat = selectRimMaterial(stage, mats);
  const islandVariant: 'a' | 'b' | 'basalt' =
    stage.zone === 'pillars' || stage.zone === 'snowpeak'
      ? 'basalt'
      : stage.zone === 'tundra' || stage.zone === 'aqueduct'
        ? 'a'
        : 'b';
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
            {/* Sculpted beveled 14-sided stone & grass/snow plateau with stepped lower stone rim */}
            <mesh
              position={[0, h / 2 - 0.19, 0]}
              scale={[cylScaleX, 1, cylScaleZ]}
              castShadow
              receiveShadow
              material={plateauMats}
            >
              <cylinderGeometry args={[cylRadius * 0.99, cylRadius * 0.91, 0.38, 14]} />
            </mesh>
            <mesh
              position={[0, h / 2 - 0.54, 0]}
              scale={[cylScaleX, 1, cylScaleZ]}
              castShadow
              receiveShadow
              material={rimMat}
            >
              <cylinderGeometry args={[cylRadius * 0.93, cylRadius * 0.78, 0.36, 12]} />
            </mesh>
          </group>
        ) : (
          /* Celestial Tiered Marble & Gold Pedestal Slab */
          <group>
            <mesh position={[0, h / 2 - 0.16, 0]} castShadow receiveShadow material={mats.temple}>
              <boxGeometry args={[w, 0.32, d]} />
            </mesh>
            <mesh position={[0, h / 2 - 0.36, 0]} material={mats.goldAccent}>
              <boxGeometry args={[w + 0.18, 0.12, d + 0.18]} />
            </mesh>
            <mesh position={[0, h / 2 - 0.62, 0]} castShadow material={mats.temple}>
              <boxGeometry args={[w * 0.9, 0.42, d * 0.9]} />
            </mesh>
          </group>
        )}

        {/* Aqueduct Biome: 3D Carved Ancient Stone Side Parapets along flank */}
        {stage.zone === 'aqueduct' && w >= 4.2 && (
          <group position={[0, h / 2, 0]}>
            {[-1, 1].map((side) => (
              <mesh
                key={side}
                position={[side * (w * 0.43), 0.24, 0]}
                castShadow
                receiveShadow
                material={mats.aqueductStone}
              >
                <boxGeometry args={[0.34, 0.48, d * 0.56]} />
              </mesh>
            ))}
          </group>
        )}

        {/* Snowpeak Biome: Sculpted 3D Rim Snowdrifts */}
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

        {/* Organic Hunyuan3D-2 Floating Island Cliff Underside */}
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant={islandVariant} />
      </RigidBody>

      {/* Biome-Dedicated Hunyuan3D-2 Monument Landmarks (Ruin Arch / Aqueduct Gate / Snow Shrine) */}
      {hasAnyArch && w >= 5.6 && (
        <group>
          {hasAqueductArch ? (
            <AqueductArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale * 0.92} />
          ) : hasSnowShrine ? (
            <SnowShrineProp position={[archX, y, archZ]} rotationY={0} scale={archScale * 0.95} />
          ) : (
            <RuinArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale} />
          )}
          <RigidBody type="fixed" position={[archX - pillarHalfSpan, y + 2.0, archZ]} colliders={false}>
            <CylinderCollider args={[2.0, 0.52]} />
          </RigidBody>
          <RigidBody type="fixed" position={[archX + pillarHalfSpan, y + 2.0, archZ]} colliders={false}>
            <CylinderCollider args={[2.0, 0.52]} />
          </RigidBody>
        </group>
      )}

      {/* Hunyuan3D-2 Sculpted Flowering Moss Shrubs on Start Meadow & Lush Biome Platforms */}
      {stage.propTag === 'start_meadow' && (
        <group position={[x, y, z]}>
          <FoliageBushProp position={[-2.95, 0, -2.95]} rotationY={0.4} scale={0.78} />
          <FoliageBushProp position={[3.05, 0, -2.85]} rotationY={2.1} scale={0.72} />
          <FoliageBushProp position={[3.2, 0, 2.2]} rotationY={4.0} scale={0.84} />
        </group>
      )}
      {stage.propTag !== 'start_meadow' &&
        !stage.isSummit &&
        w >= 4.2 &&
        (stage.zone === 'tundra' || stage.zone === 'aqueduct' || stage.zone === 'windmill') &&
        stage.index % 2 === 0 && (
          <FoliageBushProp
            position={[x + (stage.index % 4 === 0 ? 1 : -1) * w * 0.34, y, z + d * 0.22]}
            rotationY={stage.index * 1.4}
            scale={0.58}
          />
        )}

      {/* Celestial Biome Fluted Sanctuary Columns */}
      {stage.propTag === 'temple_sanctuary' && w >= 5.6 && (
        <group position={[x, y, z]}>
          {[-1, 1].map((side) => (
            <group key={side} position={[side * (w * 0.36), 0, -d * 0.3]}>
              <RigidBody type="fixed" position={[0, 2.1, 0]} colliders={false}>
                <CylinderCollider args={[2.1, 0.38]} />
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

      {/* Checkpoint Stone Lantern Shrine with solid collider */}
      {hasLantern && (
        <RigidBody type="fixed" position={[lanternX, y, lanternZ]} colliders={false}>
          <CylinderCollider position={[0, 1.2, 0]} args={[1.2, 0.44]} />
          <mesh position={[0, 0.22, 0]} castShadow material={mats.stone}>
            <cylinderGeometry args={[0.4, 0.5, 0.44, 8]} />
          </mesh>
          <mesh position={[0, 1.2, 0]} castShadow material={mats.stone}>
            <cylinderGeometry args={[0.16, 0.23, 1.65, 8]} />
          </mesh>
          <mesh position={[0, 2.1, 0]} castShadow material={mats.stone}>
            <cylinderGeometry args={[0.42, 0.32, 0.16, 6]} />
          </mesh>
          <mesh position={[0, 2.48, 0]}>
            <octahedronGeometry args={[0.38, 0]} />
            <meshStandardMaterial
              color={cpActive ? '#a8ffe0' : '#ffd08a'}
              emissive={cpActive ? '#3df2b4' : '#e68829'}
              emissiveIntensity={cpActive ? 2.2 : 0.92}
              roughness={0.22}
            />
          </mesh>
        </RigidBody>
      )}

      {/* Grand 663m Hunyuan3D-2 Summit Temple Sanctuary */}
      {stage.isSummit && <SummitTempleAltarProp position={[x, y, z]} />}
    </group>
  );
}

/**
 * True 3D Carved Floating Stone Pillar (`pillar` stage type — compact 2.35m stepping column!).
 * Combines a crisp walkable PBR capital plate with our Hunyuan3D-2 carved rune stone column (`stone_pillar.glb`)
 * hanging seamlessly underneath!
 */
function PillarPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const [x, y, z] = stage.position;
  const [w, h] = stage.size;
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

      {/* Crisp flat walkable PBR capital plate */}
      <mesh position={[0, -0.11, 0]} castShadow receiveShadow material={deckMat}>
        <cylinderGeometry args={[r * 1.02, r * 0.94, 0.22, 8]} />
      </mesh>
      {/* Biome trim ring right beneath capital */}
      <mesh position={[0, -0.27, 0]} castShadow receiveShadow material={accentMat}>
        <cylinderGeometry args={[r * 0.88, r * 0.92, 0.14, 8]} />
      </mesh>
      {/* Hunyuan3D-2 Carved Ancient Rune Stone Monolith Column hanging directly beneath! */}
      <StonePillarColumnProp diameter={w * 0.96} height={h} rotationY={yaw} />
    </RigidBody>
  );
}

function BouncePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant={stage.zone === 'tundra' ? 'a' : 'b'} />
      </RigidBody>

      <RigidBody type="fixed" position={[x, y + 0.65, z]} colliders={false}>
        <CylinderCollider args={[0.65, bounce.radius * 0.8]} friction={0.4} restitution={0.2} />
      </RigidBody>
      <BouncyMushroomProp
        position={[x, y, z]}
        lastBounceTimeGetter={() => runtimeRef.bouncePads.get(stage.id)?.lastBounceTime ?? -10}
      />
    </group>
  );
}

/**
 * TRUE 3D Multi-Plank Hanging Rope Bridge & Stepped Marble Celestial Stairs!
 * ZERO flat sticker-covered boxes:
 * - Wooden bridges render individual beveled 3D wooden planks with micro-gaps, twin timber stringers,
 *   side fence posts with 3D hemp-rope collar lashings, and sagging catenary 3D hemp-rope handrails!
 * - Celestial stairs render individual 3D marble-and-gold stepped risers + fluted balusters!
 * - Physics remains one buttery-smooth invisible CuboidCollider so climbing never snags feet.
 */
function BridgePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const isTempleStairs = stage.propTag === 'temple_stairs' || stage.zone === 'celestial';

  const geom = useMemo(() => {
    const start = stage.bridgeStart ?? stage.position;
    const end = stage.bridgeEnd ?? [stage.position[0], stage.position[1], stage.position[2] - 10];
    const width = stage.bridgeWidth ?? stage.size[0];
    const thickness = stage.size[1];
    const placed = computeFlushBridgePlacement(start, end, 0.14);

    // Individual 3D planks spaced every ~0.48m with crisp 0.06m open gap between planks!
    const plankStep = isTempleStairs ? 0.62 : 0.48;
    const plankCount = Math.max(8, Math.floor(placed.slopeLen / plankStep));
    const planks = Array.from({ length: plankCount }, (_, i) => {
      const t = (i + 0.5) / plankCount - 0.5;
      const zLocal = t * placed.slopeLen;
      // Subtle organic carpentry variation on wood planks (level & crisp on marble stairs)
      const seed = Math.sin(stage.index * 19.3 + i * 7.7);
      return {
        zLocal,
        widthJitter: isTempleStairs ? 0 : seed * 0.08,
        rollJitter: isTempleStairs ? 0 : Math.cos(stage.index * 11 + i * 5.3) * 0.025,
        yJitter: isTempleStairs ? 0 : seed * 0.014,
      };
    });

    // Side fence posts spaced every ~2.7m
    const postCount = Math.max(4, Math.round(placed.slopeLen / 2.75) + 1);
    const postZ = Array.from(
      { length: postCount },
      (_, i) => -placed.slopeLen * 0.47 + (i / (postCount - 1)) * placed.slopeLen * 0.94
    );

    // Build sagging 3D catenary hemp-rope handrail curves between every adjacent pair of posts!
    const buildCatenaryRope = (railHeight: number, sagDepth: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i < postZ.length - 1; i++) {
        const z0 = postZ[i];
        const z1 = postZ[i + 1];
        const sub = 6;
        for (let k = 0; k < sub; k++) {
          const u = k / sub;
          const sag = Math.sin(u * Math.PI) * sagDepth;
          pts.push(new THREE.Vector3(0, railHeight - sag, THREE.MathUtils.lerp(z0, z1, u)));
        }
      }
      pts.push(new THREE.Vector3(0, railHeight, postZ[postZ.length - 1]));
      const curve = new THREE.CatmullRomCurve3(pts);
      return new THREE.TubeGeometry(curve, Math.max(16, (postZ.length - 1) * 7), isTempleStairs ? 0.055 : 0.048, 6, false);
    };

    const topRopeGeom = buildCatenaryRope(0.92, isTempleStairs ? 0.02 : 0.16);
    const midRopeGeom = buildCatenaryRope(0.48, isTempleStairs ? 0.01 : 0.11);

    return { ...placed, width, thickness, planks, plankStep, postZ, topRopeGeom, midRopeGeom };
  }, [stage, isTempleStairs]);

  useEffect(() => {
    return () => {
      geom.topRopeGeom.dispose();
      geom.midRopeGeom.dispose();
    };
  }, [geom]);

  const ropeMat = isTempleStairs ? mats.goldAccent : mats.hempRope;
  const postMat = isTempleStairs ? mats.temple : mats.wood;

  return (
    <RigidBody type="fixed" position={geom.mid} quaternion={geom.quat} colliders={false}>
      {/* Single buttery-smooth zero-friction invisible ramp collider extended +0.26m flush into adjoining decks! */}
      <CuboidCollider
        position={[0, -geom.thickness * 0.5, 0]}
        args={[geom.width * 0.5, geom.thickness * 0.5, geom.slopeLen * 0.5 + 0.26]}
        friction={0}
        restitution={0}
      />

      {/* Twin Underneath Heavy Timber / Marble Support Stringer Beams */}
      {[-1, 1].map((side) => (
        <mesh
          key={`str_${side}`}
          position={[side * (geom.width * 0.34), -0.26, 0]}
          castShadow
          receiveShadow
          material={isTempleStairs ? mats.temple : mats.wood}
        >
          <boxGeometry args={[0.24, 0.24, geom.slopeLen * 0.98]} />
        </mesh>
      ))}

      {/* Individual True 3D Beveled Planks (with micro-gaps!) OR Marble Stepped Risers */}
      {geom.planks.map((p, idx) =>
        isTempleStairs ? (
          <group key={idx} position={[0, -0.09, p.zLocal]}>
            <mesh castShadow receiveShadow material={mats.temple}>
              <boxGeometry args={[geom.width, 0.22, geom.plankStep * 0.88]} />
            </mesh>
            <mesh position={[0, 0.115, geom.plankStep * 0.36]} material={mats.goldAccent}>
              <boxGeometry args={[geom.width + 0.06, 0.04, 0.09]} />
            </mesh>
          </group>
        ) : (
          <group key={idx} position={[0, -0.075 + p.yJitter, p.zLocal]} rotation={[0, 0, p.rollJitter]}>
            {/* Individual Thick 3D Wooden Plank */}
            <mesh castShadow receiveShadow material={mats.wood}>
              <boxGeometry args={[geom.width + p.widthJitter, 0.13, geom.plankStep - 0.07]} />
            </mesh>
            {/* Subtle rope lashing knots securing planks to outer stringers every 3rd plank */}
            {idx % 3 === 0 && (
              <>
                <mesh position={[geom.width * 0.35, -0.08, 0]} material={mats.hempRope}>
                  <boxGeometry args={[0.14, 0.22, 0.11]} />
                </mesh>
                <mesh position={[-geom.width * 0.35, -0.08, 0]} material={mats.hempRope}>
                  <boxGeometry args={[0.14, 0.22, 0.11]} />
                </mesh>
              </>
            )}
          </group>
        )
      )}

      {/* Side Fence Posts, Hemp Rope Collar Lashings & Sagging Catenary 3D Handrails */}
      {[-1, 1].map((side) => (
        <group key={`rail_${side}`} position={[side * (geom.width * 0.5 - 0.12), 0, 0]}>
          <mesh geometry={geom.topRopeGeom} material={ropeMat} castShadow />
          <mesh geometry={geom.midRopeGeom} material={ropeMat} castShadow />

          {geom.postZ.map((pz, idx) => (
            <group key={idx} position={[0, 0.48, pz]}>
              <mesh castShadow material={postMat}>
                <cylinderGeometry args={[0.085, 0.105, 1.12, 7]} />
              </mesh>
              {/* 3D Hemp Rope Wrapping / Gold Cap Ring around post */}
              <mesh position={[0, 0.42, 0]} rotation={[Math.PI / 2, 0, 0]} material={ropeMat}>
                <torusGeometry args={[0.105, 0.032, 6, 10]} />
              </mesh>
              <mesh position={[0, -0.02, 0]} rotation={[Math.PI / 2, 0, 0]} material={ropeMat}>
                <torusGeometry args={[0.11, 0.028, 6, 10]} />
              </mesh>
              {idx % 2 === 0 && (
                <mesh position={[0, 0.64, 0]}>
                  <octahedronGeometry args={[0.13, 0]} />
                  <meshStandardMaterial color="#fff0b8" emissive="#ffaa38" emissiveIntensity={1.6} />
                </mesh>
              )}
            </group>
          ))}
        </group>
      ))}
    </RigidBody>
  );
}

function MovingPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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

  useFrame((state) => {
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
      {/* Sculpted Beveled Floating Levitation Stone */}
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
 * Dynamic Balance Seesaw reacting to combined lever torque of ALL 1–4 party members!
 * Built from individual 3D wooden planks over heavy side beams & iron straps.
 */
function SeesawPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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

  const plankOffsets = useMemo(() => {
    const count = Math.max(10, Math.floor(cfg.length / 0.52));
    return Array.from({ length: count }, (_, i) => ((i + 0.5) / count - 0.5) * cfg.length);
  }, [cfg.length]);

  useFrame((_, delta) => {
    const body = bodyRef.current;
    if (!body) return;
    const dt = Math.min(delta, 0.04);

    let torque = 0;
    const checkLever = (pos: THREE.Vector3, grounded: boolean) => {
      if (!grounded) return;
      const dx = pos.x - x;
      const dz = pos.z - z;
      const dy = pos.y - PHYSICS.PLAYER_FOOT_OFFSET - y;
      if (Math.abs(dy) > 2.4) return;
      const along = dx * localAxisX.x + dz * localAxisX.z;
      const perp = Math.abs(-dx * localAxisX.z + dz * localAxisX.x);
      if (Math.abs(along) <= cfg.length * 0.52 && perp <= cfg.width * 0.62) {
        torque -= (along / (cfg.length * 0.5)) * 1.55;
      }
    };

    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      checkLever(m.pos, m.grounded);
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

    tiltQuatRef.current.setFromAxisAngle(new THREE.Vector3(0, 0, 1), angleRef.current);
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
        {/* Twin steel-bound wooden underside stringers */}
        {[-1, 1].map((s) => (
          <mesh key={s} position={[0, -0.09, s * (cfg.width * 0.32)]} castShadow material={mats.wood}>
            <boxGeometry args={[cfg.length * 0.98, 0.24, 0.22]} />
          </mesh>
        ))}
        {/* Individual 3D cross-planks */}
        {plankOffsets.map((px, i) => (
          <mesh key={i} position={[px, 0.12, 0]} castShadow receiveShadow material={mats.wood}>
            <boxGeometry args={[0.44, 0.14, cfg.width]} />
          </mesh>
        ))}
        {/* Center gold balance collar */}
        <mesh position={[0, 0.08, 0]} material={mats.goldAccent}>
          <boxGeometry args={[0.42, 0.32, cfg.width + 0.12]} />
        </mesh>
      </RigidBody>
    </group>
  );
}

/**
 * Walkable Giant Rotating 4-Blade Windmill Wheel carrying ALL 1–4 riders smoothly!
 */
function WindmillWalkPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const wheelRef = useRef<RapierRigidBody>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const prevAngleRef = useRef(0);
  const [x, y, z] = stage.position;
  const cfg = stage.windmillWalk ?? { bladeSpan: 10.4, bladeWidth: 2.2, speed: 0.4 };
  const h = stage.size[1];
  const isTemple = stage.zone === 'celestial';

  const slatOffsets = useMemo(() => {
    const half = cfg.bladeSpan * 0.48;
    const pts: number[] = [];
    for (let d = 1.6; d <= half; d += 0.62) {
      pts.push(d, -d);
    }
    return pts;
  }, [cfg.bladeSpan]);

  useFrame((state) => {
    const body = wheelRef.current;
    if (!body) return;
    const angle = state.clock.elapsedTime * cfg.speed;
    const dAngle = angle - prevAngleRef.current;
    prevAngleRef.current = angle;

    quatRef.current.setFromAxisAngle(Y_AXIS, angle);
    body.setNextKinematicRotation(quatRef.current);

    const carryRider = (rb: RapierRigidBody | null, pos: THREE.Vector3, grounded: boolean) => {
      if (!rb || !grounded) return;
      const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
      if (Math.abs(footY - y) > 0.65) return;
      const rx = pos.x - x;
      const rz = pos.z - z;
      const dist = Math.hypot(rx, rz);
      if (dist > 0.4 && dist <= cfg.bladeSpan * 0.52) {
        const cos = Math.cos(dAngle);
        const sin = Math.sin(dAngle);
        const nx = x + rx * cos + rz * sin;
        const nz = z - rx * sin + rz * cos;
        rb.setTranslation({ x: nx, y: pos.y, z: nz }, true);
        pos.x = nx;
        pos.z = nz;
      }
    };

    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      carryRider(m.body, m.pos, m.grounded);
    }
  });

  const slatMat = isTemple ? mats.temple : mats.wood;

  return (
    <group>
      <RigidBody ref={wheelRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.bladeSpan / 2, h / 2, cfg.bladeWidth / 2]} friction={0.95} restitution={0} />
        <CuboidCollider args={[cfg.bladeWidth / 2, h / 2, cfg.bladeSpan / 2]} friction={0.95} restitution={0} />

        {/* Central Timber / Gold Structural Spar Spoke Beams */}
        <mesh position={[0, -0.06, 0]} castShadow material={isTemple ? mats.goldAccent : mats.wood}>
          <boxGeometry args={[cfg.bladeSpan, 0.24, 0.42]} />
        </mesh>
        <mesh position={[0, -0.06, 0]} castShadow material={isTemple ? mats.goldAccent : mats.wood}>
          <boxGeometry args={[0.42, 0.24, cfg.bladeSpan]} />
        </mesh>

        {/* Individual 3D Wooden / Marble Blade Slats along all 4 Arms */}
        {slatOffsets.map((off, idx) => (
          <group key={idx}>
            <mesh position={[off, 0.14, 0]} castShadow receiveShadow material={slatMat}>
              <boxGeometry args={[0.5, 0.14, cfg.bladeWidth]} />
            </mesh>
            <mesh position={[0, 0.14, off]} castShadow receiveShadow material={slatMat}>
              <boxGeometry args={[cfg.bladeWidth, 0.14, 0.5]} />
            </mesh>
          </group>
        ))}

        {/* Ornate Center Hub Cap */}
        <mesh position={[0, 0.18, 0]} castShadow material={mats.goldAccent}>
          <cylinderGeometry args={[1.45, 1.68, 0.65, 12]} />
        </mesh>
        {[
          [cfg.bladeSpan * 0.47, 0.38, 0],
          [-cfg.bladeSpan * 0.47, 0.38, 0],
          [0, 0.38, cfg.bladeSpan * 0.47],
          [0, 0.38, -cfg.bladeSpan * 0.47],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]}>
            <octahedronGeometry args={[0.24, 0]} />
            <meshStandardMaterial color="#ffe999" emissive="#f2a22e" emissiveIntensity={1.6} />
          </mesh>
        ))}
      </RigidBody>

      <WindmillTowerProp
        position={[x + (stage.index % 2 === 0 ? 7.2 : -7.2), y - 2.6, z - 2.4]}
        rotationY={stage.index * 0.8}
        scale={0.98}
      />
    </group>
  );
}

/**
 * Giant Swinging Overhead Pendulum Sweeper over a carved stone bridgeway.
 */
function PendulumPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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

  useFrame((state) => {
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
      const swingQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle);
      quatRef.current.copy(baseQuat).multiply(swingQ);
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
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant="b" />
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

/**
 * Directional Crosswind Narrow Timber Log Bridge (3D bundled logs + hemp bindings + animated wind ribbons!)
 */
function CrosswindPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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

  const windDir = useMemo(() => {
    const v = new THREE.Vector3(cw.force[0], 0, cw.force[2]);
    return v.lengthSq() > 1e-4 ? v.normalize() : new THREE.Vector3(1, 0, 0);
  }, [cw.force]);
  const windYaw = useMemo(() => Math.atan2(windDir.x, windDir.z), [windDir]);

  useFrame((state) => {
    if (!streaksRef.current) return;
    const t = state.clock.elapsedTime;
    streaksRef.current.children.forEach((child, idx) => {
      const phase = ((t * 1.45 + idx * 0.19) % 1) - 0.5;
      child.position.z = phase * 8.5;
    });
  });

  const ropeBands = useMemo(() => [-w * 0.36, 0, w * 0.36], [w]);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.92} restitution={0} />
        {/* Triple bundled cylindrical 3D wooden logs instead of a flat box! */}
        {[-0.36, 0, 0.36].map((oz, idx) => (
          <mesh
            key={idx}
            position={[0, idx === 1 ? 0.04 : -0.02, oz * d]}
            rotation={[0, 0, Math.PI / 2]}
            castShadow
            receiveShadow
            material={mats.wood}
          >
            <cylinderGeometry args={[0.24, 0.25, w, 9]} />
          </mesh>
        ))}
        {/* 3D Hemp Rope Lashings binding the logs together */}
        {ropeBands.map((bx, idx) => (
          <mesh key={idx} position={[bx, 0, 0]} castShadow material={mats.hempRope}>
            <boxGeometry args={[0.24, 0.56, d + 0.08]} />
          </mesh>
        ))}
      </RigidBody>

      {/* Animated Crosswind Ribbons showing gust direction */}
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

function CrumblePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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

  useFrame((state, delta) => {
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

      {/* Multi-piece fractured stone block cluster with glowing fault crevices */}
      <group ref={meshGroupRef} position={[x, y - h / 2, z]}>
        <mesh castShadow receiveShadow material={slabMat}>
          <cylinderGeometry args={[w * 0.56, w * 0.42, h, 7]} />
        </mesh>
        <mesh position={[0, -h * 0.72, 0]} rotation={[Math.PI, 0.5, 0]} castShadow material={mats.cliffRock}>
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

function UpdraftPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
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
    if (!ringsRef.current) return;
    const t = state.clock.elapsedTime;
    ringsRef.current.children.forEach((child, idx) => {
      const phase = (t * 0.62 + idx / 7) % 1;
      child.position.y = phase * up.height;
      child.rotation.y = t * 1.65 + idx;
      const s = 0.72 + Math.sin(phase * Math.PI) * 0.36;
      child.scale.set(s, 1, s);
    });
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
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant={stage.zone === 'tundra' ? 'a' : 'b'} />
      </RigidBody>

      <group position={[colX, y, colZ]}>
        <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[up.radius * 0.62, 0.13, 8, 24]} />
          <meshStandardMaterial color="#b4fff5" emissive="#4ce8d2" emissiveIntensity={1.6} />
        </mesh>
        <mesh position={[0, up.height / 2, 0]}>
          <cylinderGeometry args={[up.radius * 0.86, up.radius * 0.7, up.height, 16, 1, true]} />
          <meshBasicMaterial
            color="#a6fff2"
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <group ref={ringsRef}>
          {[0, 1, 2, 3, 4, 5, 6].map((idx) => (
            <mesh key={idx} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[up.radius * 0.64, 0.072, 6, 20]} />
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
 * Lightweight visual-only distant silhouette chunk (`70m < |dy| <= 185m`):
 * ZERO Rapier colliders, ZERO useFrame ticks, ZERO fine grass — preserves majestic 663m spire depth at 60 FPS!
 */
function DistantSilhouetteChunk({ stages, mats }: { stages: LevelStage[]; mats: MaterialSet }) {
  return (
    <group name="distant-landmark-chunk">
      {stages.map((s) => {
        const [x, y, z] = s.position;
        const [w, h, d] = s.size;
        const mat = selectDeckMaterial(s, mats);
        if (s.type === 'bridge' && s.bridgeStart && s.bridgeEnd) {
          const placed = computeFlushBridgePlacement(s.bridgeStart, s.bridgeEnd, 0.14);
          return (
            <mesh key={s.id} position={placed.mid} quaternion={placed.quat} material={mats.wood}>
              <boxGeometry args={[s.bridgeWidth ?? w, 0.45, placed.slopeLen]} />
            </mesh>
          );
        }
        return (
          <mesh key={s.id} position={[x, y - h * 0.35, z]} material={mat}>
            <cylinderGeometry args={[Math.max(w, d) * 0.48, Math.max(w, d) * 0.28, Math.max(1.2, h * 0.9), 8]} />
          </mesh>
        );
      })}
    </group>
  );
}

function renderInteractiveStage(stage: LevelStage, mats: MaterialSet) {
  switch (stage.type) {
    case 'pillar':
      return <PillarPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'bounce':
      return <BouncePlatform key={stage.id} stage={stage} mats={mats} />;
    case 'bridge':
      return <BridgePlatform key={stage.id} stage={stage} mats={mats} />;
    case 'moving':
      return <MovingPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'seesaw':
      return <SeesawPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'windmill_walk':
      return <WindmillWalkPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'pendulum':
      return <PendulumPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'crosswind':
      return <CrosswindPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'crumble':
      return <CrumblePlatform key={stage.id} stage={stage} mats={mats} />;
    case 'updraft':
      return <UpdraftPlatform key={stage.id} stage={stage} mats={mats} />;
    case 'static':
    default:
      return <StaticPlatform key={stage.id} stage={stage} mats={mats} />;
  }
}

/**
 * Altitude-Chunked 160-Stage (+ Endless Ascent) Level Builder:
 * - Partitions stages into 45m vertical chunks.
 * - Full Physics + Animated Mechanics + Wind-Swaying 3D Foliage within ±72m of active climber altitude.
 * - Lightweight Visual Silhouette Landmarks between 72m and 185m.
 * - Always-visible 663m Celestial Summit Light Spire guiding the climb from 0m!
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
      {/* Single GPU wind-time ticker driving all active chunks' 3D grass, flowers & hanging vines */}
      <FoliageWindTicker />

      {chunks.map(([chunkIdx, stages]) => {
        const chunkCenterY = chunkIdx * PHYSICS.CHUNK_HEIGHT + PHYSICS.CHUNK_HEIGHT * 0.5;
        const dy = Math.abs(chunkCenterY - activeY);

        // Full Physics + Interactive Mechanics + Instanced 3D Foliage Ecosystem (±72m window)
        if (dy <= PHYSICS.ACTIVE_PHYSICS_WINDOW + 12) {
          return (
            <group key={`chunk-active-${chunkIdx}`} name={`chunk-active-${chunkIdx}`}>
              {stages.map((stage) => renderInteractiveStage(stage, mats))}
              <ChunkFoliageEcosystem stages={stages} />
            </group>
          );
        }

        // Distant Silhouette Landmarks (77m .. 185m) — zero physics/script overhead
        if (dy <= PHYSICS.VISIBLE_LANDMARK_WINDOW + 20) {
          return <DistantSilhouetteChunk key={`chunk-far-${chunkIdx}`} stages={stages} mats={mats} />;
        }

        return null;
      })}

      {/* Always-visible 663m Distant Celestial Light Spire so climbers see the summit from 0m! */}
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
