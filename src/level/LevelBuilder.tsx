import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { networkTransport } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';
import {
  FloatingIslandUnderside,
  RuinArchProp,
  StylizedPineProp,
  SummitTempleAltarProp,
  useScenicMaterialSet,
  WindmillTowerProp,
} from '../components/ScenicModules';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

type MaterialSet = ReturnType<typeof useScenicMaterialSet>;

function StaticPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const unlockedCheckpoints = useGameStore((s) => s.unlockedCheckpoints);
  const cpActive = stage.checkpoint ? unlockedCheckpoints.includes(stage.checkpoint.id) : false;

  const deckMat =
    stage.zone === 'temple'
      ? mats.temple
      : stage.zone === 'ruins' || stage.propTag === 'ruin_gate'
        ? mats.stone
        : mats.grassTop;

  const sideMat = stage.zone === 'temple' ? mats.temple : mats.cliffRock;

  return (
    <group>
      {/* Clean invisible flat Box Collider — prevents any foot snagging on sculpted scenery */}
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.82} restitution={0} />

        {/* Visual Top Deck Slab (PBR A100 Hand-Painted Textures + Rim Shader) */}
        <mesh position={[0, h / 2 - 0.18, 0]} castShadow receiveShadow material={deckMat}>
          <boxGeometry args={[w, 0.36, d]} />
        </mesh>

        {/* Sculpted Stone Lip Collar just below top turf/marble */}
        <mesh position={[0, h / 2 - 0.46, 0]} castShadow receiveShadow material={sideMat}>
          <boxGeometry args={[w * 0.94, 0.24, d * 0.94]} />
        </mesh>

        {/* Sculpted Y-Up Low-Poly Floating Cliff Underside hanging strictly below deck */}
        <FloatingIslandUnderside width={w} thickness={h} depth={d} />
      </RigidBody>

      {/* Zone 1 Forest Scenic Props: Stylized Pines tucked cleanly near platform edges */}
      {stage.propTag === 'start_meadow' && (
        <group position={[x, y, z]}>
          <StylizedPineProp position={[-5.1, 0, -4.8]} scale={1.15} rotationY={0.4} />
          <StylizedPineProp position={[5.2, 0, -4.5]} scale={0.95} rotationY={1.8} />
          <StylizedPineProp position={[5.0, 0, 4.9]} scale={1.25} rotationY={2.7} />
          <StylizedPineProp position={[-5.3, 0, 4.6]} scale={0.85} rotationY={4.2} />
        </group>
      )}
      {stage.propTag === 'forest_island' && w >= 6.4 && (
        <group position={[x, y, z]}>
          <StylizedPineProp
            position={[stage.index % 2 === 0 ? -w * 0.36 : w * 0.36, 0, -d * 0.34]}
            scale={0.82 + (stage.index % 3) * 0.12}
            rotationY={stage.index * 1.1}
          />
          {w >= 7.6 && (
            <StylizedPineProp
              position={[stage.index % 2 === 0 ? w * 0.37 : -w * 0.37, 0, d * 0.34]}
              scale={0.72}
              rotationY={stage.index * 2.3}
            />
          )}
        </group>
      )}

      {/* Zone 2 Scenic Props: Iconic Laputa Ruin Stone Archways (placed cleanly as dramatic frames) */}
      {(stage.propTag === 'ruin_gate' || stage.propTag === 'ruin_arch') && (
        <RuinArchProp
          position={[x, y, z - d * 0.22]}
          rotationY={stage.index * 0.65}
          scale={stage.propTag === 'ruin_gate' ? 1.15 : 0.88}
        />
      )}

      {/* Zone 3 Scenic Props: Golden Temple Sanctuary Columns */}
      {stage.propTag === 'temple_sanctuary' && (
        <group position={[x, y, z]}>
          {[-1, 1].map((side) => (
            <group key={side} position={[side * (w * 0.38), 0, -d * 0.32]}>
              <mesh position={[0, 2.3, 0]} castShadow material={mats.temple}>
                <cylinderGeometry args={[0.32, 0.38, 4.6, 8]} />
              </mesh>
              <mesh position={[0, 4.7, 0]} material={mats.goldAccent}>
                <cylinderGeometry args={[0.46, 0.36, 0.32, 8]} />
              </mesh>
            </group>
          ))}
        </group>
      )}

      {/* Checkpoint Stone Lantern Shrine (placed neatly at corner, never blocking spawn) */}
      {stage.checkpoint && !stage.isSummit && (
        <group position={[x - w * 0.34, y, z + d * 0.26]}>
          <mesh position={[0, 0.22, 0]} castShadow material={mats.stone}>
            <cylinderGeometry args={[0.42, 0.52, 0.44, 6]} />
          </mesh>
          <mesh position={[0, 1.25, 0]} castShadow material={mats.stone}>
            <cylinderGeometry args={[0.17, 0.24, 1.75, 6]} />
          </mesh>
          <mesh position={[0, 2.48, 0]}>
            <octahedronGeometry args={[0.42, 0]} />
            <meshStandardMaterial
              color={cpActive ? '#a8ffe0' : '#ffd08a'}
              emissive={cpActive ? '#3df2b4' : '#e68829'}
              emissiveIntensity={cpActive ? 2.1 : 0.85}
              roughness={0.22}
            />
          </mesh>
        </group>
      )}

      {/* Grand 154m Summit Temple Altar Landmark (.glb) */}
      {stage.isSummit && <SummitTempleAltarProp position={[x, y, z]} />}
    </group>
  );
}

function BridgePlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const geom = useMemo(() => {
    const start = stage.bridgeStart ?? stage.position;
    const end = stage.bridgeEnd ?? [stage.position[0], stage.position[1], stage.position[2] - 10];
    const width = stage.bridgeWidth ?? stage.size[0];
    const thickness = stage.size[1];

    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const dz = end[2] - start[2];
    const horizLen = Math.hypot(dx, dz);
    const slopeLen = Math.hypot(horizLen, dy);

    const mid: [number, number, number] = [
      (start[0] + end[0]) * 0.5,
      (start[1] + end[1]) * 0.5,
      (start[2] + end[2]) * 0.5,
    ];

    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, horizLen);
    const euler = new THREE.Euler(pitch, yaw, 0, 'YXZ');
    const quat = new THREE.Quaternion().setFromEuler(euler);

    const postCount = Math.max(3, Math.floor(slopeLen / 3.6));
    const postOffsets = Array.from({ length: postCount }, (_, i) =>
      -slopeLen * 0.44 + (i / (postCount - 1)) * slopeLen * 0.88
    );

    return { mid, quat, width, thickness, slopeLen, postOffsets };
  }, [stage]);

  const isTempleStairs = stage.propTag === 'temple_stairs';
  const deckMat = isTempleStairs ? mats.temple : mats.wood;

  return (
    <RigidBody type="fixed" position={geom.mid} quaternion={geom.quat} colliders={false}>
      {/* Smooth invisible sloped ramp collider — players glide effortlessly up stairs/bridges */}
      <CuboidCollider
        position={[0, -geom.thickness / 2, 0]}
        args={[geom.width / 2, geom.thickness / 2, geom.slopeLen / 2]}
        friction={0.85}
        restitution={0}
      />

      {/* Hand-Painted Wood Plank / Golden Temple Causeway Deck */}
      <mesh position={[0, -geom.thickness / 2, 0]} castShadow receiveShadow material={deckMat}>
        <boxGeometry args={[geom.width, geom.thickness, geom.slopeLen]} />
      </mesh>

      {/* Scenic Guardrails & Lantern Posts (visual only) */}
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
                <boxGeometry args={[0.2, 1.05, 0.2]} />
              </mesh>
              {idx % 2 === 0 && (
                <mesh position={[0, 0.62, 0]}>
                  <octahedronGeometry args={[0.16, 0]} />
                  <meshStandardMaterial
                    color="#fff0b8"
                    emissive="#ffaa38"
                    emissiveIntensity={1.6}
                    roughness={0.25}
                  />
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
    <RigidBody
      ref={bodyRef}
      type="kinematicPosition"
      position={[bx, by - h / 2, bz]}
      colliders={false}
    >
      <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.9} restitution={0} />
      <mesh castShadow receiveShadow material={mats.movingStone}>
        <boxGeometry args={[w, h, d]} />
      </mesh>
      {/* Laputa Levitation Crystal & Halo under moving stone slab */}
      <mesh position={[0, h / 2 - 0.08, 0]}>
        <boxGeometry args={[w + 0.08, 0.14, d + 0.08]} />
        <meshStandardMaterial
          color="#a8f5ff"
          emissive="#45d1eb"
          emissiveIntensity={1.25}
          roughness={0.25}
        />
      </mesh>
      <mesh position={[0, -h * 0.72, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[Math.min(w, d) * 0.24, 1.15, 6]} />
        <meshStandardMaterial
          color="#9ef7ff"
          emissive="#3ac5e0"
          emissiveIntensity={1.4}
          roughness={0.2}
        />
      </mesh>
    </RigidBody>
  );
}

function SpinnerPlatform({ stage, mats }: { stage: LevelStage; mats: MaterialSet }) {
  const barRef = useRef<RapierRigidBody>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const sp = stage.spinner ?? { length: 8, thickness: 0.42, heightOffset: 0.7, speed: 0.8 };
  const isTemple = stage.zone === 'temple';

  useFrame((state) => {
    if (!barRef.current) return;
    const angle = state.clock.elapsedTime * sp.speed;
    quatRef.current.setFromAxisAngle(Y_AXIS, angle);
    barRef.current.setNextKinematicRotation(quatRef.current);
  });

  return (
    <group>
      {/* Static Base Deck */}
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.85} restitution={0} />
        <mesh castShadow receiveShadow material={isTemple ? mats.temple : mats.stone}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
        <FloatingIslandUnderside width={w} thickness={h} depth={d} />
        {/* Carved Center Pivot Pedestal */}
        <mesh position={[0, h / 2 + sp.heightOffset * 0.5, 0]} castShadow material={mats.goldAccent}>
          <cylinderGeometry args={[0.42, 0.58, sp.heightOffset + 0.35, 8]} />
        </mesh>
      </RigidBody>

      {/* Scenic Ghibli Windmill Tower perched off-edge (purely visual!) */}
      <WindmillTowerProp
        position={[x + (stage.index % 2 === 0 ? -w * 0.62 : w * 0.62), y - 0.6, z - d * 0.35]}
        rotationY={stage.index * 0.9}
        spinSpeed={sp.speed}
      />

      {/* Kinematic Rotating Sweeper Bar */}
      <RigidBody
        ref={barRef}
        type="kinematicPosition"
        position={[x, y + sp.heightOffset, z]}
        colliders={false}
      >
        <CuboidCollider
          args={[sp.length / 2, sp.thickness / 2, sp.thickness / 2]}
          friction={0.2}
          restitution={0.4}
        />
        <mesh castShadow material={isTemple ? mats.goldAccent : mats.wood}>
          <boxGeometry args={[sp.length, sp.thickness, sp.thickness]} />
        </mesh>
        {/* Glowing Tip Accents */}
        <mesh position={[sp.length / 2 - 0.32, 0, 0]}>
          <boxGeometry args={[0.58, sp.thickness * 1.28, sp.thickness * 1.28]} />
          <meshStandardMaterial color="#ffe484" emissive="#f29b24" emissiveIntensity={1.3} />
        </mesh>
        <mesh position={[-sp.length / 2 + 0.32, 0, 0]}>
          <boxGeometry args={[0.58, sp.thickness * 1.28, sp.thickness * 1.28]} />
          <meshStandardMaterial color="#ffe484" emissive="#f29b24" emissiveIntensity={1.3} />
        </mesh>
      </RigidBody>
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
      <RigidBody
        ref={bodyRef}
        type="kinematicPosition"
        position={[x, y - h / 2, z]}
        colliders={false}
      >
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.85} restitution={0} />
      </RigidBody>

      <group ref={meshGroupRef} position={[x, y - h / 2, z]}>
        <mesh castShadow receiveShadow material={mats.stone}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
        {/* Glowing fissure cracks signaling 1.5s crumbling stone */}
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
  const up = stage.updraft ?? { offset: [0, 0, 0], radius: 3.5, height: 18 };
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

  const baseMat = stage.zone === 'temple' ? mats.temple : stage.zone === 'ruins' ? mats.stone : mats.grassTop;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.85} restitution={0} />
        <mesh castShadow receiveShadow material={baseMat}>
          <boxGeometry args={[w, h, d]} />
        </mesh>
        <FloatingIslandUnderside width={w} thickness={h} depth={d} />
      </RigidBody>

      {/* Luminous Ghibli Rising Wind Column */}
      <group position={[colX, y, colZ]}>
        {/* Runic wind vent ring at base */}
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

  return (
    <group name="level-root">
      {LEVEL_STAGES.map((stage) => {
        switch (stage.type) {
          case 'bridge':
            return <BridgePlatform key={stage.id} stage={stage} mats={mats} />;
          case 'moving':
            return <MovingPlatform key={stage.id} stage={stage} mats={mats} />;
          case 'spinner':
            return <SpinnerPlatform key={stage.id} stage={stage} mats={mats} />;
          case 'crumble':
            return <CrumblePlatform key={stage.id} stage={stage} mats={mats} />;
          case 'updraft':
            return <UpdraftPlatform key={stage.id} stage={stage} mats={mats} />;
          case 'static':
          default:
            return <StaticPlatform key={stage.id} stage={stage} mats={mats} />;
        }
      })}
    </group>
  );
}
