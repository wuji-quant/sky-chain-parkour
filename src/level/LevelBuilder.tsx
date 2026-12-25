import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, CylinderCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { networkTransport } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';
import { computeFlushBridgePlacement } from '../graphics/alignmentUtils';
import {
  BouncyMushroomProp,
  FloatingIslandUnderside,
  InstancedPineForest,
  PinePlacement,
  RuinArchProp,
  SummitTempleAltarProp,
  useScenicMaterialSet,
  WindmillTowerProp,
} from '../components/ScenicModules';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

type MaterialSet = ReturnType<typeof useScenicMaterialSet>;

/**
 * Registers a solid post/pillar obstacle both physically AND inside runtimeRef.obstaclePosts
 * so Companion AI always steers cleanly around lanterns & pillars without clipping.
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
  const lanternX = x - w * 0.35;
  const lanternZ = z + d * 0.28;
  useObstacleRegistration(`${stage.id}_cp`, lanternX, y + 1.0, lanternZ, 0.56, hasLantern);

  const hasArch = stage.propTag === 'ruin_gate' || stage.propTag === 'ruin_arch';
  const archX = x;
  const archZ = z - d * 0.28;
  const archScale = stage.propTag === 'ruin_gate' ? 1.18 : 0.94;
  // Register left & right arch pillar colliders/avoidance zones (leaving generous center walk-through!)
  const pillarHalfSpan = 2.35 * archScale;
  useObstacleRegistration(`${stage.id}_archL`, archX - pillarHalfSpan, y + 1.6, archZ, 0.72, hasArch);
  useObstacleRegistration(`${stage.id}_archR`, archX + pillarHalfSpan, y + 1.6, archZ, 0.72, hasArch);

  const deckMat =
    stage.zone === 'celestial'
      ? mats.temple
      : stage.zone === 'pillars' || stage.zone === 'windmill' || stage.zone === 'snowpeak'
        ? mats.cliffRock
        : stage.zone === 'aqueduct' || stage.propTag === 'ruin_gate'
          ? mats.stone
          : mats.grassTop;

  const rimMat = stage.zone === 'celestial' ? mats.temple : mats.cliffRock;
  const islandVariant = stage.zone === 'tundra' ? 'a' : 'b';
  const useRoundedPlateau = stage.zone !== 'celestial';
  const cylRadius = Math.max(w, d) * 0.52;
  const cylScaleX = w / (cylRadius * 2);
  const cylScaleZ = d / (cylRadius * 2);
  const plateauMats = useMemo(() => [rimMat, deckMat, rimMat], [rimMat, deckMat]);

  return (
    <group>
      {/* Clean invisible flat collider matching rounded/temple deck footprint cleanly */}
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w * 0.48, h / 2, d * 0.48]} friction={0.85} restitution={0} />

        {useRoundedPlateau ? (
          /* Organic beveled 14-sided plateau — zero overhanging boxy corners & cliff rock side bevels! */
          <mesh
            position={[0, h / 2 - 0.20, 0]}
            scale={[cylScaleX, 1, cylScaleZ]}
            castShadow
            receiveShadow
            material={plateauMats}
          >
            <cylinderGeometry args={[cylRadius * 0.98, cylRadius * 0.90, 0.40, 14]} />
          </mesh>
        ) : (
          <mesh position={[0, h / 2 - 0.18, 0]} castShadow receiveShadow material={deckMat}>
            <boxGeometry args={[w, 0.36, d]} />
          </mesh>
        )}

        {/* Organic Hunyuan3D-2 Floating Island Cliff Underside (Box3 hang-below strictly beneath deck!) */}
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant={islandVariant} />
      </RigidBody>

      {/* Hunyuan3D-2 Carved Ruin Archway + Solid Side Pillar Colliders (center opening stays clear!) */}
      {hasArch && (
        <group>
          <RuinArchProp position={[archX, y, archZ]} rotationY={0} scale={archScale} />
          <RigidBody type="fixed" position={[archX - pillarHalfSpan, y + 2.1, archZ]} colliders={false}>
            <CylinderCollider args={[2.1, 0.56]} />
          </RigidBody>
          <RigidBody type="fixed" position={[archX + pillarHalfSpan, y + 2.1, archZ]} colliders={false}>
            <CylinderCollider args={[2.1, 0.56]} />
          </RigidBody>
        </group>
      )}

      {/* Zone 4 Temple Sanctuary Fluted Columns */}
      {stage.propTag === 'temple_sanctuary' && (
        <group position={[x, y, z]}>
          {[-1, 1].map((side) => (
            <group key={side} position={[side * (w * 0.38), 0, -d * 0.32]}>
              <RigidBody type="fixed" position={[0, 2.3, 0]} colliders={false}>
                <CylinderCollider args={[2.3, 0.42]} />
                <mesh castShadow material={mats.temple}>
                  <cylinderGeometry args={[0.32, 0.38, 4.6, 10]} />
                </mesh>
              </RigidBody>
              <mesh position={[0, 4.72, 0]} material={mats.goldAccent}>
                <cylinderGeometry args={[0.48, 0.36, 0.32, 10]} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Checkpoint Stone Lantern Shrine with SOLID collider + AI obstacle avoidance */}
      {hasLantern && (
        <RigidBody type="fixed" position={[lanternX, y, lanternZ]} colliders={false}>
          <CylinderCollider position={[0, 1.25, 0]} args={[1.25, 0.46]} />
          <mesh position={[0, 0.22, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.52, 0.44, 8]} />
            <meshStandardMaterial color="#8f8474" roughness={0.86} />
          </mesh>
          <mesh position={[0, 1.25, 0]} castShadow>
            <cylinderGeometry args={[0.17, 0.24, 1.75, 8]} />
            <meshStandardMaterial color="#9e9280" roughness={0.84} />
          </mesh>
          <mesh position={[0, 2.48, 0]}>
            <octahedronGeometry args={[0.42, 0]} />
            <meshStandardMaterial
              color={cpActive ? '#a8ffe0' : '#ffd08a'}
              emissive={cpActive ? '#3df2b4' : '#e68829'}
              emissiveIntensity={cpActive ? 2.2 : 0.88}
              roughness={0.22}
            />
          </mesh>
        </RigidBody>
      )}

      {/* Grand 205m Hunyuan3D-2 Summit Temple Sanctuary */}
      {stage.isSummit && <SummitTempleAltarProp position={[x, y, z]} />}
    </group>
  );
}

function BouncePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const bounce = stage.bounce ?? { power: PHYSICS.BOUNCE_VELOCITY, radius: 1.85 };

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

  const deckMat = stage.zone === 'celestial' ? mats.temple : stage.zone === 'aqueduct' ? mats.stone : mats.grassTop;
  const plateauMats = useMemo(() => [mats.cliffRock, deckMat, mats.cliffRock], [mats.cliffRock, deckMat]);

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w * 0.48, h / 2, d * 0.48]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.20, 0]} castShadow receiveShadow material={plateauMats}>
          <cylinderGeometry args={[w * 0.50, w * 0.45, 0.40, 14]} />
        </mesh>
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant={stage.zone === 'tundra' ? 'a' : 'b'} />
      </RigidBody>

      {/* Solid low mushroom cap collider + Hunyuan3D-2 organic bouncy mushroom */}
      <RigidBody type="fixed" position={[x, y + 0.65, z]} colliders={false}>
        <CylinderCollider args={[0.65, bounce.radius * 0.82]} friction={0.4} restitution={0.2} />
      </RigidBody>
      <BouncyMushroomProp
        position={[x, y, z]}
        lastBounceTimeGetter={() => runtimeRef.bouncePads.get(stage.id)?.lastBounceTime ?? -10}
      />
    </group>
  );
}

function BridgePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const geom = useMemo(() => {
    const start = stage.bridgeStart ?? stage.position;
    const end = stage.bridgeEnd ?? [stage.position[0], stage.position[1], stage.position[2] - 10];
    const width = stage.bridgeWidth ?? stage.size[0];
    const thickness = stage.size[1];
    const placed = computeFlushBridgePlacement(start, end, 0.12);
    const postCount = Math.max(3, Math.floor(placed.slopeLen / 3.8));
    const postOffsets = Array.from({ length: postCount }, (_, i) =>
      -placed.slopeLen * 0.44 + (i / (postCount - 1)) * placed.slopeLen * 0.88
    );
    return { ...placed, width, thickness, postOffsets };
  }, [stage]);

  const isTempleStairs = stage.propTag === 'temple_stairs';
  const deckMat = isTempleStairs ? mats.temple : mats.wood;

  return (
    <RigidBody type="fixed" position={geom.mid} quaternion={geom.quat} colliders={false}>
      <CuboidCollider
        position={[0, -geom.thickness / 2, 0]}
        args={[geom.width / 2, geom.thickness / 2, geom.slopeLen / 2]}
        friction={0.86}
        restitution={0}
      />
      <mesh position={[0, -geom.thickness / 2, 0]} castShadow receiveShadow material={deckMat}>
        <boxGeometry args={[geom.width, geom.thickness, geom.slopeLen]} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * (geom.width / 2 - 0.14), 0, 0]}>
          <mesh position={[0, 0.36, 0]} castShadow material={isTempleStairs ? mats.goldAccent : mats.wood}>
            <boxGeometry args={[0.14, 0.14, geom.slopeLen]} />
          </mesh>
          <mesh position={[0, 0.72, 0]} castShadow material={isTempleStairs ? mats.goldAccent : mats.wood}>
            <boxGeometry args={[0.1, 0.08, geom.slopeLen]} />
          </mesh>
          {geom.postOffsets.map((pz, idx) => (
            <group key={idx} position={[0, 0.48, pz]}>
              <mesh castShadow material={isTempleStairs ? mats.temple : mats.wood}>
                <boxGeometry args={[0.2, 1.02, 0.2]} />
              </mesh>
              {idx % 2 === 0 && (
                <mesh position={[0, 0.6, 0]}>
                  <octahedronGeometry args={[0.16, 0]} />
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
  const speed = stage.moveSpeed ?? 0.5;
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
      <mesh castShadow receiveShadow material={mats.movingStone}>
        <boxGeometry args={[w, h, d]} />
      </mesh>
      <mesh position={[0, h / 2 - 0.08, 0]}>
        <boxGeometry args={[w + 0.08, 0.14, d + 0.08]} />
        <meshStandardMaterial color="#a8f5ff" emissive="#45d1eb" emissiveIntensity={1.25} roughness={0.25} />
      </mesh>
      <mesh position={[0, -h * 0.72, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[Math.min(w, d) * 0.24, 1.15, 6]} />
        <meshStandardMaterial color="#9ef7ff" emissive="#3ac5e0" emissiveIntensity={1.45} roughness={0.2} />
      </mesh>
    </RigidBody>
  );
}

/**
 * Dynamic Balance Seesaw Plank reacting smoothly to the combined lever torque of Player A & Player B!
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
  const cfg = stage.seesaw ?? { length: 9.6, width: 2.6, maxTiltRad: 0.34 };
  const h = stage.size[1];

  useFrame((_, delta) => {
    const body = bodyRef.current;
    if (!body) return;
    const dt = Math.min(delta, 0.04);

    // Compute signed lever arm torque from Player A & Player B standing on plank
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
        // Negative Z-roll tips +X end downward
        torque -= (along / (cfg.length * 0.5)) * 1.65;
      }
    };

    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      checkLever(m.pos, m.grounded);
    }

    const springRestore = -angleRef.current * 2.2;
    const damp = -angVelRef.current * 3.4;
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
      {/* Fixed stone fulcrum underneath seesaw */}
      <mesh position={[x, y - 0.95, z]} rotation={[0, stage.rotationY ?? 0, 0]} castShadow material={mats.stone}>
        <cylinderGeometry args={[0.55, 0.95, 1.3, 6]} />
      </mesh>
      <mesh
        position={[x, y - 0.32, z]}
        rotation={[Math.PI / 2, 0, -(stage.rotationY ?? 0)]}
        material={mats.goldAccent}
      >
        <cylinderGeometry args={[0.24, 0.24, cfg.width + 0.4, 10]} />
      </mesh>

      {/* Kinematic Tilting Balance Beam */}
      <RigidBody ref={bodyRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.length / 2, h / 2, cfg.width / 2]} friction={0.92} restitution={0} />
        <mesh castShadow receiveShadow material={mats.wood}>
          <boxGeometry args={[cfg.length, h, cfg.width]} />
        </mesh>
        {/* Center gold balance stripe */}
        <mesh position={[0, h / 2 + 0.015, 0]} material={mats.goldAccent}>
          <boxGeometry args={[0.45, 0.04, cfg.width * 0.95]} />
        </mesh>
      </RigidBody>
    </group>
  );
}

/**
 * Walkable Giant Rotating 4-Blade Windmill Wheel + Hunyuan3D-2 Windmill Tower Landmark!
 * Players step directly onto the 4 broad rotating timber/golden blades and ride around to the next cliff.
 */
function WindmillWalkPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const wheelRef = useRef<RapierRigidBody>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const prevAngleRef = useRef(0);
  const [x, y, z] = stage.position;
  const cfg = stage.windmillWalk ?? { bladeSpan: 12.2, bladeWidth: 2.5, speed: 0.4 };
  const h = stage.size[1];
  const isTemple = stage.zone === 'celestial';

  useFrame((state) => {
    const body = wheelRef.current;
    if (!body) return;
    const angle = state.clock.elapsedTime * cfg.speed;
    const dAngle = angle - prevAngleRef.current;
    prevAngleRef.current = angle;

    quatRef.current.setFromAxisAngle(Y_AXIS, angle);
    body.setNextKinematicRotation(quatRef.current);

    // Smoothly carry grounded players riding the rotating blades around the hub!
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
        // Right-handed Y rotation: x' = x cos + z sin, z' = -x sin + z cos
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

  return (
    <group>
      {/* Solid rotating 4-blade cross wheel (2 intersecting kinematic cuboids = 4 walkable blades!) */}
      <RigidBody ref={wheelRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[cfg.bladeSpan / 2, h / 2, cfg.bladeWidth / 2]} friction={0.95} restitution={0} />
        <CuboidCollider args={[cfg.bladeWidth / 2, h / 2, cfg.bladeSpan / 2]} friction={0.95} restitution={0} />

        {/* Walkable Blade Arm X */}
        <mesh castShadow receiveShadow material={isTemple ? mats.temple : mats.wood}>
          <boxGeometry args={[cfg.bladeSpan, h, cfg.bladeWidth]} />
        </mesh>
        {/* Walkable Blade Arm Z */}
        <mesh castShadow receiveShadow material={isTemple ? mats.temple : mats.wood}>
          <boxGeometry args={[cfg.bladeWidth, h, cfg.bladeSpan]} />
        </mesh>
        {/* Ornate Center Hub Cap */}
        <mesh position={[0, 0.2, 0]} castShadow material={mats.goldAccent}>
          <cylinderGeometry args={[1.65, 1.85, 0.72, 12]} />
        </mesh>
        {/* Glowing Blade Tip Lanterns */}
        {[
          [cfg.bladeSpan * 0.46, 0.38, 0],
          [-cfg.bladeSpan * 0.46, 0.38, 0],
          [0, 0.38, cfg.bladeSpan * 0.46],
          [0, 0.38, -cfg.bladeSpan * 0.46],
        ].map(([lx, ly, lz], i) => (
          <mesh key={i} position={[lx, ly, lz]}>
            <octahedronGeometry args={[0.26, 0]} />
            <meshStandardMaterial color="#ffe999" emissive="#f2a22e" emissiveIntensity={1.6} />
          </mesh>
        ))}
      </RigidBody>

      {/* Scenic Hunyuan3D-2 Windmill Tower Landmark perched safely beside outer wheel perimeter */}
      <WindmillTowerProp
        position={[x + (stage.index % 2 === 0 ? 7.8 : -7.8), y - 2.6, z - 2.5]}
        rotationY={stage.index * 0.8}
        scale={1.08}
      />
    </group>
  );
}

/**
 * Giant Swinging Overhead Pendulum Sweeper over a stone walkway.
 */
function PendulumPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const bobRef = useRef<RapierRigidBody>(null);
  const armVisRef = useRef<THREE.Group>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const yaw = stage.rotationY ?? 0;
  const cfg = stage.pendulum ?? { pivotHeight: 6.2, armLength: 5.0, maxAngle: 0.72, speed: 1.4, phase: 0 };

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

  const deckMat = stage.zone === 'celestial' ? mats.temple : stage.zone === 'pillars' ? mats.cliffRock : mats.stone;

  return (
    <group>
      {/* Solid Walkway Platform */}
      <RigidBody type="fixed" position={[x, y - h / 2, z]} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.86} restitution={0} />
        <mesh position={[0, h / 2 - 0.18, 0]} castShadow receiveShadow material={deckMat}>
          <boxGeometry args={[w, 0.36, d]} />
        </mesh>
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant="b" />
      </RigidBody>

      {/* Overhead Stone Gallows Frame (strictly visual outside player walk lane!) */}
      <group position={[x, y, z]} rotation={[0, yaw, 0]}>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * (w * 0.56), cfg.pivotHeight / 2, 0]} castShadow material={mats.stone}>
            <boxGeometry args={[0.75, cfg.pivotHeight, 0.75]} />
          </mesh>
        ))}
        <mesh position={[0, cfg.pivotHeight, 0]} castShadow material={mats.wood}>
          <boxGeometry args={[w * 1.24, 0.6, 0.65]} />
        </mesh>

        {/* Swinging Chain Rod visual */}
        <group ref={armVisRef} position={[0, cfg.pivotHeight, 0]}>
          <mesh position={[0, -cfg.armLength / 2, 0]} material={mats.ironDark}>
            <cylinderGeometry args={[0.1, 0.1, cfg.armLength, 8]} />
          </mesh>
        </group>
      </group>

      {/* Kinematic Swinging Iron-Bound Timber Log Bob */}
      <RigidBody ref={bobRef} type="kinematicPosition" position={[x, pivotY - cfg.armLength, z]} colliders={false}>
        <CuboidCollider args={[0.68, 0.68, 2.3]} friction={0.15} restitution={0.65} />
        <mesh castShadow material={mats.wood} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.62, 0.62, 4.5, 10]} />
        </mesh>
        <mesh position={[0, 0, 1.5]} rotation={[Math.PI / 2, 0, 0]} material={mats.goldAccent}>
          <cylinderGeometry args={[0.68, 0.68, 0.35, 10]} />
        </mesh>
        <mesh position={[0, 0, -1.5]} rotation={[Math.PI / 2, 0, 0]} material={mats.goldAccent}>
          <cylinderGeometry args={[0.68, 0.68, 0.35, 10]} />
        </mesh>
      </RigidBody>
    </group>
  );
}

/**
 * Directional Crosswind Platform (Narrow Single-Log Bridge or Cliff Pad with Animated Wind Streaks!)
 */
function CrosswindPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const streaksRef = useRef<THREE.Group>(null);
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const yaw = stage.rotationY ?? 0;
  const cw = stage.crosswind ?? { force: [4.5, 0, 0], zoneSize: [9, 5, 5] };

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
      child.position.z = phase * 9.0;
    });
  });

  const isNarrowLog = stage.propTag === 'narrow_log';
  const deckMat = isNarrowLog ? mats.wood : mats.cliffRock;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} rotation={[0, yaw, 0]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.9} restitution={0} />
        <mesh castShadow receiveShadow material={deckMat}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
        {!isNarrowLog && <FloatingIslandUnderside width={w} thickness={h} depth={d} variant="b" />}
      </RigidBody>

      {/* Visible Animated Horizontal Crosswind Ribbons showing gust direction */}
      <group position={[x, y + 1.4, z]} rotation={[0, windYaw, 0]} ref={streaksRef}>
        {[-3.2, -1.6, 0, 1.6, 3.2].map((ox, idx) => (
          <mesh key={idx} position={[ox, (idx % 3) * 0.75 - 0.3, 0]}>
            <boxGeometry args={[0.08, 0.08, 2.8]} />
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
        crackMatRef.current.emissiveIntensity = 0.25;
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

  return (
    <group>
      <RigidBody ref={bodyRef} type="kinematicPosition" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.85} restitution={0} />
      </RigidBody>

      <group ref={meshGroupRef} position={[x, y - h / 2, z]}>
        <mesh castShadow receiveShadow material={mats.stone}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
        <mesh position={[0, h / 2 + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0.58]}>
          <planeGeometry args={[w * 0.78, 0.16]} />
          <meshStandardMaterial ref={crackMatRef} color="#3d2318" emissive="#6e250e" emissiveIntensity={0.25} />
        </mesh>
        <mesh position={[0, h / 2 + 0.021, 0]} rotation={[-Math.PI / 2, 0, -0.68]}>
          <planeGeometry args={[w * 0.65, 0.14]} />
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
  const up = stage.updraft ?? { offset: [0, 0, 0], radius: 3.6, height: 18 };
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

  const baseMat =
    stage.zone === 'celestial'
      ? mats.temple
      : stage.zone === 'pillars' || stage.zone === 'snowpeak'
        ? mats.cliffRock
        : stage.zone === 'aqueduct' || stage.zone === 'windmill'
          ? mats.stone
          : mats.grassTop;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.85} restitution={0} />
        <mesh position={[0, h / 2 - 0.18, 0]} castShadow receiveShadow material={baseMat}>
          <boxGeometry args={[w, 0.36, d]} />
        </mesh>
        <FloatingIslandUnderside width={w} thickness={h} depth={d} variant={stage.zone === 'tundra' ? 'a' : 'b'} />
      </RigidBody>

      <group position={[colX, y, colZ]}>
        <mesh position={[0, 0.14, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[up.radius * 0.62, 0.14, 8, 24]} />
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
              <torusGeometry args={[up.radius * 0.64, 0.075, 6, 22]} />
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

export function LevelBuilder() {
  const mats = useScenicMaterialSet();

  // Single-trunk pine tree placements strictly INSIDE each rounded island rim (zero edge floating!)
  const pinePlacements = useMemo<PinePlacement[]>(() => {
    const list: PinePlacement[] = [];
    for (const s of LEVEL_STAGES) {
      const [x, y, z] = s.position;
      const [w, , d] = s.size;
      if (s.propTag === 'start_meadow') {
        // Placed securely inside the 7.25m starting meadow radius, keeping front jump path (-Z) open!
        list.push(
          { position: [x - 4.6, y, z - 2.6], scale: 1.05, rotationY: 0.4 },
          { position: [x + 4.7, y, z - 2.4], scale: 0.95, rotationY: 1.9 },
          { position: [x + 4.4, y, z + 3.6], scale: 1.12, rotationY: 2.8 },
          { position: [x - 4.2, y, z + 3.8], scale: 0.9, rotationY: 4.3 }
        );
      } else if (s.propTag === 'forest_island' && w >= 7.0) {
        const side = s.index % 2 === 0 ? -1 : 1;
        list.push({
          position: [x + side * w * 0.28, y, z - d * 0.24],
          scale: 0.8 + (s.index % 3) * 0.08,
          rotationY: s.index * 1.15,
        });
      }
    }
    return list;
  }, []);

  return (
    <group name="level-root">
      {LEVEL_STAGES.map((stage) => {
        switch (stage.type) {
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
      })}

      {/* All Hunyuan3D-2 Pine Trees rendered in a single GPU InstancedMesh Draw Call! */}
      <InstancedPineForest placements={pinePlacements} />
    </group>
  );
}
