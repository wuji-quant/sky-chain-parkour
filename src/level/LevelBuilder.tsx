import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CuboidCollider, RapierRigidBody, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { LEVEL_STAGES, LevelStage } from './levelData';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { networkTransport } from '../network/syncProtocol';

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function StaticPlatform({ stage }: { stage: LevelStage }) {
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const unlockedCheckpoints = useGameStore((s) => s.unlockedCheckpoints);
  const cpActive = stage.checkpoint ? unlockedCheckpoints.includes(stage.checkpoint.id) : false;

  return (
    <group>
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.8} restitution={0} />
        {/* Whitebox surface + lower rock taper */}
        <mesh castShadow receiveShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={stage.color} roughness={0.85} />
        </mesh>
        <mesh position={[0, -h * 0.65, 0]} castShadow>
          <cylinderGeometry args={[Math.min(w, d) * 0.44, Math.min(w, d) * 0.16, h * 0.9, 7]} />
          <meshStandardMaterial color="#6e655c" roughness={0.92} />
        </mesh>
      </RigidBody>

      {/* Checkpoint Lantern Marker (placed cleanly near platform corner, never blocking spawn) */}
      {stage.checkpoint && !stage.isSummit && (
        <group position={[x - w * 0.34, y, z + d * 0.26]}>
          <mesh position={[0, 1.1, 0]} castShadow>
            <cylinderGeometry args={[0.18, 0.28, 2.2, 6]} />
            <meshStandardMaterial color="#7b7469" roughness={0.85} />
          </mesh>
          <mesh position={[0, 2.45, 0]}>
            <octahedronGeometry args={[0.42, 0]} />
            <meshStandardMaterial
              color={cpActive ? '#80ffd4' : '#ffb86b'}
              emissive={cpActive ? '#34e8b0' : '#d97828'}
              emissiveIntensity={cpActive ? 1.8 : 0.7}
              roughness={0.3}
            />
          </mesh>
        </group>
      )}

      {/* Summit Shrine Beacon */}
      {stage.isSummit && (
        <group position={[x, y, z]}>
          {/* Grand Temple Gate Pillars */}
          <mesh position={[-3.2, 3.6, -2.5]} castShadow>
            <boxGeometry args={[1.1, 7.2, 1.1]} />
            <meshStandardMaterial color="#f0d28c" roughness={0.55} />
          </mesh>
          <mesh position={[3.2, 3.6, -2.5]} castShadow>
            <boxGeometry args={[1.1, 7.2, 1.1]} />
            <meshStandardMaterial color="#f0d28c" roughness={0.55} />
          </mesh>
          <mesh position={[0, 7.4, -2.5]} castShadow>
            <boxGeometry args={[8.4, 1.0, 1.6]} />
            <meshStandardMaterial color="#f7c85c" roughness={0.45} />
          </mesh>
          {/* Glowing Summit Altar Core */}
          <mesh position={[0, 1.8, -2.5]}>
            <octahedronGeometry args={[0.9, 0]} />
            <meshStandardMaterial
              color="#fff4b8"
              emissive="#ffbe3b"
              emissiveIntensity={2.2}
              roughness={0.2}
            />
          </mesh>
          {/* Skyward Golden Light Pillar */}
          <mesh position={[0, 18, -2.5]}>
            <cylinderGeometry args={[0.35, 1.3, 34, 12, 1, true]} />
            <meshBasicMaterial
              color="#ffd966"
              transparent
              opacity={0.24}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}

function BridgePlatform({ stage }: { stage: LevelStage }) {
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

    return { mid, quat, width, thickness, slopeLen };
  }, [stage]);

  return (
    <RigidBody
      type="fixed"
      position={geom.mid}
      quaternion={geom.quat}
      colliders={false}
    >
      <CuboidCollider
        position={[0, -geom.thickness / 2, 0]}
        args={[geom.width / 2, geom.thickness / 2, geom.slopeLen / 2]}
        friction={0.85}
        restitution={0}
      />
      {/* Bridge Deck */}
      <mesh position={[0, -geom.thickness / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[geom.width, geom.thickness, geom.slopeLen]} />
        <meshStandardMaterial color={stage.color} roughness={0.85} />
      </mesh>
      {/* Low Visual Side Curbs (visual only so players never snag) */}
      <mesh position={[-geom.width / 2 + 0.12, 0.22, 0]}>
        <boxGeometry args={[0.16, 0.44, geom.slopeLen]} />
        <meshStandardMaterial color="#6e4b2e" roughness={0.9} />
      </mesh>
      <mesh position={[geom.width / 2 - 0.12, 0.22, 0]}>
        <boxGeometry args={[0.16, 0.44, geom.slopeLen]} />
        <meshStandardMaterial color="#6e4b2e" roughness={0.9} />
      </mesh>
    </RigidBody>
  );
}

function MovingPlatform({ stage }: { stage: LevelStage }) {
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
      <mesh castShadow receiveShadow>
        <boxGeometry args={[w, h, d]} />
        <meshStandardMaterial color={stage.color} roughness={0.7} />
      </mesh>
      {/* Glowing Runic Rim signifying moving stone */}
      <mesh position={[0, h / 2 - 0.08, 0]}>
        <boxGeometry args={[w + 0.06, 0.14, d + 0.06]} />
        <meshStandardMaterial
          color="#9ef2ff"
          emissive="#45b8d9"
          emissiveIntensity={0.65}
          roughness={0.35}
        />
      </mesh>
    </RigidBody>
  );
}

function SpinnerPlatform({ stage }: { stage: LevelStage }) {
  const barRef = useRef<RapierRigidBody>(null);
  const quatRef = useRef(new THREE.Quaternion());
  const [x, y, z] = stage.position;
  const [w, h, d] = stage.size;
  const sp = stage.spinner ?? { length: 8, thickness: 0.42, heightOffset: 0.7, speed: 0.8 };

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
        <mesh castShadow receiveShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={stage.color} roughness={0.82} />
        </mesh>
        {/* Center Pivot Pedestal (visual) */}
        <mesh position={[0, h / 2 + sp.heightOffset * 0.5, 0]} castShadow>
          <cylinderGeometry args={[0.42, 0.55, sp.heightOffset + 0.35, 8]} />
          <meshStandardMaterial color="#6a5440" roughness={0.8} />
        </mesh>
      </RigidBody>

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
          restitution={0.45}
        />
        <mesh castShadow>
          <boxGeometry args={[sp.length, sp.thickness, sp.thickness]} />
          <meshStandardMaterial color="#8c4c27" roughness={0.75} />
        </mesh>
        {/* Tip accents so rotation is easy to read */}
        <mesh position={[sp.length / 2 - 0.3, 0, 0]}>
          <boxGeometry args={[0.55, sp.thickness * 1.25, sp.thickness * 1.25]} />
          <meshStandardMaterial color="#f5d16c" emissive="#d98b24" emissiveIntensity={0.45} />
        </mesh>
        <mesh position={[-sp.length / 2 + 0.3, 0, 0]}>
          <boxGeometry args={[0.55, sp.thickness * 1.25, sp.thickness * 1.25]} />
          <meshStandardMaterial color="#f5d16c" emissive="#d98b24" emissiveIntensity={0.45} />
        </mesh>
      </RigidBody>
    </group>
  );
}

function CrumblePlatform({ stage }: { stage: LevelStage }) {
  const bodyRef = useRef<RapierRigidBody>(null);
  const meshGroupRef = useRef<THREE.Group>(null);
  const matRef = useRef<THREE.MeshStandardMaterial>(null);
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
        // Move kinematic collider safely out of the way while fallen
        body.setNextKinematicTranslation({ x, y: y - 400, z });
      }
    } else if (entry.state === 'fallen') {
      entry.timer += dt;
      dropOffsetRef.current += dt * (4.5 + entry.timer * 14.0);
      if (entry.timer >= PHYSICS.CRUMBLE_RESPAWN) {
        entry.state = 'solid';
        entry.timer = 0;
        dropOffsetRef.current = 0;
        body.setNextKinematicTranslation({ x, y: y - h / 2, z });
      }
    }

    prevStateRef.current = entry.state;

    // Visual mesh animation (independent from collider teleport for crisp drop + fade respawn)
    if (meshGroupRef.current && matRef.current) {
      if (entry.state === 'solid') {
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(x, y - h / 2, z);
        meshGroupRef.current.scale.setScalar(1);
        matRef.current.color.set(stage.color);
        matRef.current.emissive.set('#000000');
        matRef.current.emissiveIntensity = 0;
      } else if (entry.state === 'shaking') {
        const progress = THREE.MathUtils.clamp(entry.timer / PHYSICS.CRUMBLE_DELAY, 0, 1);
        const jitter = (0.04 + progress * 0.14);
        const t = state.clock.elapsedTime * 52;
        meshGroupRef.current.visible = true;
        meshGroupRef.current.position.set(
          x + Math.sin(t) * jitter,
          y - h / 2 + Math.cos(t * 1.3) * jitter * 0.45,
          z + Math.cos(t * 0.9) * jitter
        );
        meshGroupRef.current.scale.setScalar(1);
        matRef.current.emissive.set('#ff4e1c');
        matRef.current.emissiveIntensity = 0.4 + progress * 1.6;
      } else {
        // Falling visually then hiding until respawn
        const visible = entry.timer < 1.1;
        meshGroupRef.current.visible = visible;
        if (visible) {
          meshGroupRef.current.position.set(x, y - h / 2 - dropOffsetRef.current, z);
          const s = Math.max(0.05, 1 - entry.timer / 1.1);
          meshGroupRef.current.scale.setScalar(s);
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
        <mesh castShadow receiveShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial ref={matRef} color={stage.color} roughness={0.88} />
        </mesh>
        {/* Subtle crack warning lines */}
        <mesh position={[0, h / 2 + 0.015, 0]} rotation={[-Math.PI / 2, 0, 0.55]}>
          <planeGeometry args={[w * 0.72, 0.12]} />
          <meshBasicMaterial color="#402418" />
        </mesh>
        <mesh position={[0, h / 2 + 0.016, 0]} rotation={[-Math.PI / 2, 0, -0.65]}>
          <planeGeometry args={[w * 0.6, 0.1]} />
          <meshBasicMaterial color="#402418" />
        </mesh>
      </group>
    </group>
  );
}

function UpdraftPlatform({ stage }: { stage: LevelStage }) {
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
      const phase = ((t * 0.55 + idx / 6) % 1);
      child.position.y = phase * up.height;
      child.rotation.y = t * 1.4 + idx;
      const s = 0.75 + Math.sin(phase * Math.PI) * 0.35;
      child.scale.set(s, 1, s);
    });
  });

  return (
    <group>
      {/* Solid Launch Island */}
      <RigidBody type="fixed" position={[x, y - h / 2, z]} colliders={false}>
        <CuboidCollider args={[w / 2, h / 2, d / 2]} friction={0.85} restitution={0} />
        <mesh castShadow receiveShadow>
          <boxGeometry args={[w, h, d]} />
          <meshStandardMaterial color={stage.color} roughness={0.8} />
        </mesh>
      </RigidBody>

      {/* Visual Rising Wind Column */}
      <group position={[colX, y, colZ]}>
        <mesh position={[0, up.height / 2, 0]}>
          <cylinderGeometry args={[up.radius * 0.86, up.radius * 0.72, up.height, 14, 1, true]} />
          <meshBasicMaterial
            color="#8df5eb"
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>

        <group ref={ringsRef}>
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <mesh key={idx} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[up.radius * 0.65, 0.08, 6, 20]} />
              <meshBasicMaterial color="#d2fff7" transparent opacity={0.58} depthWrite={false} />
            </mesh>
          ))}
        </group>
      </group>
    </group>
  );
}

export function LevelBuilder() {
  return (
    <group name="level-root">
      {LEVEL_STAGES.map((stage) => {
        switch (stage.type) {
          case 'bridge':
            return <BridgePlatform key={stage.id} stage={stage} />;
          case 'moving':
            return <MovingPlatform key={stage.id} stage={stage} />;
          case 'spinner':
            return <SpinnerPlatform key={stage.id} stage={stage} />;
          case 'crumble':
            return <CrumblePlatform key={stage.id} stage={stage} />;
          case 'updraft':
            return <UpdraftPlatform key={stage.id} stage={stage} />;
          case 'static':
          default:
            return <StaticPlatform key={stage.id} stage={stage} />;
        }
      })}
    </group>
  );
}
