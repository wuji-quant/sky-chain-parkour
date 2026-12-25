import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { runtimeRef } from '../store/gameStore';
import { PlayerId } from '../network/syncProtocol';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';

interface CharacterAvatarProps {
  playerId: PlayerId;
}

/**
 * Stylized low-poly Ghibli-inspired traveler avatar enhanced with warm sunset rim shader.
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
  const mats = useMemo(() => {
    const tunic = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: isA ? '#d96b43' : '#3b8db8',
        roughness: 0.72,
      }),
      { rimColor: '#ffd98c', rimStrength: 0.62 }
    );
    const scarf = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: isA ? '#faebc4' : '#f7cb5c',
        roughness: 0.78,
      }),
      { rimColor: '#fff0b8', rimStrength: 0.52 }
    );
    const hat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: isA ? '#8c3f2b' : '#265373',
        roughness: 0.78,
      }),
      { rimColor: '#ffd88a', rimStrength: 0.58 }
    );
    const boot = new THREE.MeshStandardMaterial({ color: '#4a3528', roughness: 0.86 });
    const skin = new THREE.MeshStandardMaterial({ color: '#f6d5b8', roughness: 0.75 });
    const belt = new THREE.MeshStandardMaterial({ color: '#4b4f57', metalness: 0.78, roughness: 0.32 });
    const pack = new THREE.MeshStandardMaterial({ color: '#7d5a3b', roughness: 0.85 });
    return { tunic, scarf, hat, boot, skin, belt, pack };
  }, [isA]);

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

    rootRef.current.position.set(pos.x, pos.y - 0.8, pos.z);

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

    const targetScaleY = !grounded ? THREE.MathUtils.clamp(1 + vel.y * 0.012, 0.9, 1.12) : 1;
    const targetScaleXZ = 1 / Math.sqrt(targetScaleY);
    bodyRef.current.scale.set(
      THREE.MathUtils.lerp(bodyRef.current.scale.x, targetScaleXZ, dt * 12),
      THREE.MathUtils.lerp(bodyRef.current.scale.y, targetScaleY, dt * 12),
      THREE.MathUtils.lerp(bodyRef.current.scale.z, targetScaleXZ, dt * 12)
    );
    bodyRef.current.position.y =
      grounded && horizSpeed > 0.35 ? Math.abs(Math.sin(walkCycleRef.current)) * 0.08 : 0;

    if (scarfRef.current) {
      const windAmp = 0.14 + Math.min(horizSpeed * 0.05, 0.38) + (!grounded ? 0.22 : 0);
      scarfRef.current.rotation.x = 0.35 + Math.sin(t * 7.5 + (isA ? 0 : 2)) * windAmp;
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={bodyRef}>
        <mesh ref={leftLegRef} position={[-0.13, 0.28, 0]} castShadow material={mats.boot}>
          <boxGeometry args={[0.16, 0.52, 0.16]} />
        </mesh>
        <mesh ref={rightLegRef} position={[0.13, 0.28, 0]} castShadow material={mats.boot}>
          <boxGeometry args={[0.16, 0.52, 0.16]} />
        </mesh>

        <mesh position={[0, 0.84, 0]} castShadow receiveShadow material={mats.tunic}>
          <cylinderGeometry args={[0.23, 0.3, 0.68, 8]} />
        </mesh>

        <mesh position={[0, 0.78, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.belt}>
          <torusGeometry args={[0.29, 0.038, 6, 14]} />
        </mesh>

        <mesh ref={leftArmRef} position={[-0.31, 0.92, 0]} castShadow material={mats.tunic}>
          <boxGeometry args={[0.13, 0.48, 0.13]} />
        </mesh>
        <mesh ref={rightArmRef} position={[0.31, 0.92, 0]} castShadow material={mats.tunic}>
          <boxGeometry args={[0.13, 0.48, 0.13]} />
        </mesh>

        <mesh position={[0, 1.18, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.scarf}>
          <torusGeometry args={[0.21, 0.06, 6, 12]} />
        </mesh>
        <mesh ref={scarfRef} position={[0, 1.06, -0.22]} castShadow material={mats.scarf}>
          <boxGeometry args={[0.18, 0.42, 0.05]} />
        </mesh>

        <mesh position={[0, 1.4, 0]} castShadow material={mats.skin}>
          <dodecahedronGeometry args={[0.22, 1]} />
        </mesh>

        <mesh position={[-0.075, 1.42, 0.19]}>
          <sphereGeometry args={[0.026, 6, 6]} />
          <meshStandardMaterial color="#2b211c" />
        </mesh>
        <mesh position={[0.075, 1.42, 0.19]}>
          <sphereGeometry args={[0.026, 6, 6]} />
          <meshStandardMaterial color="#2b211c" />
        </mesh>

        <mesh position={[0, 1.58, -0.02]} rotation={[-0.12, 0, 0]} castShadow material={mats.hat}>
          <cylinderGeometry args={[0.14, 0.27, 0.16, 8]} />
        </mesh>

        <mesh position={[0, 0.9, -0.24]} castShadow material={mats.pack}>
          <boxGeometry args={[0.34, 0.4, 0.18]} />
        </mesh>
      </group>
    </group>
  );
}
