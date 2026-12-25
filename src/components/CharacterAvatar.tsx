import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { runtimeRef } from '../store/gameStore';
import { PlayerId } from '../network/syncProtocol';

interface CharacterAvatarProps {
  playerId: PlayerId;
}

/**
 * Stylized low-poly Ghibli-inspired traveler avatar.
 * Reads directly from runtimeRef inside useFrame for zero React re-renders at 60Hz.
 */
export function CharacterAvatar({ playerId }: CharacterAvatarProps) {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const leftLegRef = useRef<THREE.Mesh>(null);
  const rightLegRef = useRef<THREE.Mesh>(null);
  const leftArmRef = useRef<THREE.Mesh>(null);
  const rightArmRef = useRef<THREE.Mesh>(null);
  const scarfRef = useRef<THREE.Mesh>(null);

  const isA = playerId === 'A';
  const tunicColor = isA ? '#d96b43' : '#3d8cb8';
  const scarfColor = isA ? '#f8e6b8' : '#f5c451';
  const hatColor = isA ? '#8c3f2b' : '#265373';
  const bootColor = '#4a3528';

  const walkCycleRef = useRef(0);
  const smoothYawRef = useRef(Math.PI);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const pos = isA ? runtimeRef.posA : runtimeRef.posB;
    const vel = isA ? runtimeRef.velA : runtimeRef.velB;
    const targetYaw = isA ? runtimeRef.yawA : runtimeRef.yawB;
    const grounded = isA ? runtimeRef.groundedA : runtimeRef.groundedB;
    const dangling = isA ? runtimeRef.danglingA : runtimeRef.danglingB;

    if (!rootRef.current || !bodyRef.current) return;

    // Place root so feet match capsule bottom (pos.y - 0.80)
    rootRef.current.position.set(pos.x, pos.y - 0.8, pos.z);

    // Smooth shortest-angle yaw interpolation
    let diff = targetYaw - smoothYawRef.current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    smoothYawRef.current += diff * Math.min(1, dt * 14);
    rootRef.current.rotation.y = smoothYawRef.current;

    const horizSpeed = Math.hypot(vel.x, vel.z);
    const t = state.clock.elapsedTime;

    if (grounded && horizSpeed > 0.35) {
      walkCycleRef.current += dt * horizSpeed * 2.1;
    } else {
      walkCycleRef.current += dt * 1.5;
    }

    const swing = grounded && horizSpeed > 0.35 ? Math.sin(walkCycleRef.current) * 0.65 : 0;

    if (leftLegRef.current && rightLegRef.current) {
      if (dangling) {
        leftLegRef.current.rotation.x = Math.sin(t * 5.5) * 0.35;
        rightLegRef.current.rotation.x = -Math.sin(t * 5.5) * 0.35;
      } else if (!grounded) {
        leftLegRef.current.rotation.x = -0.35;
        rightLegRef.current.rotation.x = 0.25;
      } else {
        leftLegRef.current.rotation.x = swing;
        rightLegRef.current.rotation.x = -swing;
      }
    }

    if (leftArmRef.current && rightArmRef.current) {
      if (dangling) {
        leftArmRef.current.rotation.x = -2.4;
        rightArmRef.current.rotation.x = -2.4;
      } else if (!grounded) {
        leftArmRef.current.rotation.x = -0.8;
        rightArmRef.current.rotation.x = -0.8;
      } else {
        leftArmRef.current.rotation.x = -swing * 0.75;
        rightArmRef.current.rotation.x = swing * 0.75;
      }
    }

    // Subtle squash & stretch on jump/run
    const targetScaleY = !grounded ? THREE.MathUtils.clamp(1 + vel.y * 0.012, 0.9, 1.12) : 1;
    const targetScaleXZ = 1 / Math.sqrt(targetScaleY);
    bodyRef.current.scale.set(
      THREE.MathUtils.lerp(bodyRef.current.scale.x, targetScaleXZ, dt * 12),
      THREE.MathUtils.lerp(bodyRef.current.scale.y, targetScaleY, dt * 12),
      THREE.MathUtils.lerp(bodyRef.current.scale.z, targetScaleXZ, dt * 12)
    );
    bodyRef.current.position.y = grounded && horizSpeed > 0.35 ? Math.abs(Math.sin(walkCycleRef.current)) * 0.08 : 0;

    // Flowing scarf tail flutter
    if (scarfRef.current) {
      const windAmp = 0.12 + Math.min(horizSpeed * 0.05, 0.35) + (!grounded ? 0.2 : 0);
      scarfRef.current.rotation.x = 0.35 + Math.sin(t * 7.5 + (isA ? 0 : 2)) * windAmp;
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={bodyRef}>
        {/* Legs */}
        <mesh ref={leftLegRef} position={[-0.13, 0.28, 0]} castShadow>
          <boxGeometry args={[0.16, 0.52, 0.16]} />
          <meshStandardMaterial color={bootColor} roughness={0.85} />
        </mesh>
        <mesh ref={rightLegRef} position={[0.13, 0.28, 0]} castShadow>
          <boxGeometry args={[0.16, 0.52, 0.16]} />
          <meshStandardMaterial color={bootColor} roughness={0.85} />
        </mesh>

        {/* Torso / Tunic */}
        <mesh position={[0, 0.84, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.23, 0.3, 0.68, 8]} />
          <meshStandardMaterial color={tunicColor} roughness={0.75} />
        </mesh>

        {/* Iron Belt Ring (chain waist anchor visual) */}
        <mesh position={[0, 0.78, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.29, 0.038, 6, 14]} />
          <meshStandardMaterial color="#4b4f57" metalness={0.75} roughness={0.35} />
        </mesh>

        {/* Arms */}
        <mesh ref={leftArmRef} position={[-0.31, 0.92, 0]} castShadow>
          <boxGeometry args={[0.13, 0.48, 0.13]} />
          <meshStandardMaterial color={tunicColor} roughness={0.75} />
        </mesh>
        <mesh ref={rightArmRef} position={[0.31, 0.92, 0]} castShadow>
          <boxGeometry args={[0.13, 0.48, 0.13]} />
          <meshStandardMaterial color={tunicColor} roughness={0.75} />
        </mesh>

        {/* Scarf Collar & Fluttering Tail */}
        <mesh position={[0, 1.18, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.21, 0.06, 6, 12]} />
          <meshStandardMaterial color={scarfColor} roughness={0.8} />
        </mesh>
        <mesh ref={scarfRef} position={[0, 1.06, -0.22]} castShadow>
          <boxGeometry args={[0.18, 0.42, 0.05]} />
          <meshStandardMaterial color={scarfColor} roughness={0.8} />
        </mesh>

        {/* Head */}
        <mesh position={[0, 1.4, 0]} castShadow>
          <dodecahedronGeometry args={[0.22, 1]} />
          <meshStandardMaterial color="#f6d5b8" roughness={0.75} />
        </mesh>

        {/* Eyes (facing +Z in local avatar space) */}
        <mesh position={[-0.075, 1.42, 0.19]}>
          <sphereGeometry args={[0.026, 6, 6]} />
          <meshStandardMaterial color="#2b211c" />
        </mesh>
        <mesh position={[0.075, 1.42, 0.19]}>
          <sphereGeometry args={[0.026, 6, 6]} />
          <meshStandardMaterial color="#2b211c" />
        </mesh>

        {/* Stylized Traveler Cap / Beret */}
        <mesh position={[0, 1.58, -0.02]} rotation={[-0.12, 0, 0]} castShadow>
          <cylinderGeometry args={[0.14, 0.27, 0.16, 8]} />
          <meshStandardMaterial color={hatColor} roughness={0.8} />
        </mesh>

        {/* Small Backpack */}
        <mesh position={[0, 0.9, -0.24]} castShadow>
          <boxGeometry args={[0.34, 0.4, 0.18]} />
          <meshStandardMaterial color="#7d5a3b" roughness={0.85} />
        </mesh>
      </group>
    </group>
  );
}
