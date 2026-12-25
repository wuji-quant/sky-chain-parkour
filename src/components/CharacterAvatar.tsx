import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';
import { PlayerId } from '../network/syncProtocol';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { alignObjectToSurface } from '../graphics/alignmentUtils';

const DRACO_PATH = '/draco/';
useGLTF.preload('/assets/models/traveler_avatar.glb', DRACO_PATH);

interface CharacterAvatarProps {
  playerId: PlayerId;
}

/**
 * High-detail organic sculpted Hunyuan3D-2 traveler avatar (14,000 tris, Draco+WebP textured).
 * - Strictly grounded via Box3 alignObjectToSurface so boots touch exact foot height (no sinking/floating).
 * - Differentiates Player A (warm sunset coral-gold aura) and Companion B (cool sky-cerulean tint & gold scarf).
 * - Smooth spring-damped locomotion lean, running bob, jump squash-and-stretch, fluttering scarf ribbon & waist iron shackle ring.
 */
export function CharacterAvatar({ playerId }: CharacterAvatarProps) {
  const { scene } = useGLTF('/assets/models/traveler_avatar.glb', DRACO_PATH);
  const rootRef = useRef<THREE.Group>(null);
  const motionRef = useRef<THREE.Group>(null);
  const scarfRef = useRef<THREE.Mesh>(null);

  const isA = playerId === 'A';

  const avatarModel = useMemo(() => {
    const clone = scene.clone(true);
    clone.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        const origMat = node.material as THREE.MeshStandardMaterial;
        const mat = origMat.clone();
        // Distinct color harmony so Player A (warm terracotta) & Companion B (cerulean sky) read clearly at any distance
        mat.color = new THREE.Color(isA ? '#fff2e6' : '#9ed4f7');
        mat.roughness = 0.72;
        mat.metalness = 0.06;
        if (mat.map) {
          mat.map.anisotropy = 8;
          mat.map.colorSpace = THREE.SRGBColorSpace;
        }
        applyGhibliRimShader(mat, {
          rimColor: isA ? '#ffd88a' : '#a8ecff',
          rimStrength: 0.62,
          rimPower: 2.4,
        });
        node.material = mat;
      }
    });

    // Snap boots strictly to local y = 0 with Box3 precision
    alignObjectToSurface(clone, 0, 'sit-on-top', true);
    return clone;
  }, [scene, isA]);

  const scarfMat = useMemo(
    () =>
      applyGhibliRimShader(
        new THREE.MeshStandardMaterial({
          color: isA ? '#faebc4' : '#f7cb5c',
          roughness: 0.76,
          side: THREE.DoubleSide,
        }),
        { rimColor: '#fff2b8', rimStrength: 0.55 }
      ),
    [isA]
  );

  const beltMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#464a54',
        metalness: 0.82,
        roughness: 0.3,
      }),
    []
  );

  const walkCycleRef = useRef(0);
  const smoothYawRef = useRef(Math.PI);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const pos = isA ? runtimeRef.posA : runtimeRef.posB;
    const vel = isA ? runtimeRef.velA : runtimeRef.velB;
    const targetYaw = isA ? runtimeRef.yawA : runtimeRef.yawB;
    const grounded = isA ? runtimeRef.groundedA : runtimeRef.groundedB;
    const dangling = isA ? runtimeRef.danglingA : runtimeRef.danglingB;

    if (!rootRef.current || !motionRef.current) return;

    // Exact foot alignment matching calibrated capsule bottom (pos.y - PLAYER_FOOT_OFFSET)
    rootRef.current.position.set(pos.x, pos.y - PHYSICS.PLAYER_FOOT_OFFSET, pos.z);

    let diff = targetYaw - smoothYawRef.current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    smoothYawRef.current += diff * Math.min(1, dt * 15);
    rootRef.current.rotation.y = smoothYawRef.current;

    const horizSpeed = Math.hypot(vel.x, vel.z);
    const t = state.clock.elapsedTime;

    if (grounded && horizSpeed > 0.35) {
      walkCycleRef.current += dt * horizSpeed * 2.25;
    } else {
      walkCycleRef.current += dt * 1.6;
    }

    const isRunning = grounded && horizSpeed > 0.4;
    const bobY = isRunning ? Math.abs(Math.sin(walkCycleRef.current)) * 0.095 : Math.sin(t * 2.2) * 0.014;
    const waddleZ = isRunning ? Math.sin(walkCycleRef.current) * 0.085 : 0;
    const forwardLeanX = dangling
      ? Math.sin(t * 4.8) * 0.16
      : isRunning
        ? Math.min(horizSpeed * 0.022, 0.16)
        : !grounded
          ? THREE.MathUtils.clamp(-vel.y * 0.015, -0.18, 0.22)
          : 0;

    motionRef.current.position.y = THREE.MathUtils.lerp(motionRef.current.position.y, bobY, dt * 16);
    motionRef.current.rotation.x = THREE.MathUtils.lerp(motionRef.current.rotation.x, forwardLeanX, dt * 12);
    motionRef.current.rotation.z = THREE.MathUtils.lerp(motionRef.current.rotation.z, waddleZ, dt * 14);

    // Dynamic squash & stretch on jump / landing
    const targetScaleY = !grounded ? THREE.MathUtils.clamp(1 + vel.y * 0.011, 0.9, 1.12) : 1;
    const targetScaleXZ = 1 / Math.sqrt(targetScaleY);
    motionRef.current.scale.set(
      THREE.MathUtils.lerp(motionRef.current.scale.x, targetScaleXZ, dt * 12),
      THREE.MathUtils.lerp(motionRef.current.scale.y, targetScaleY, dt * 12),
      THREE.MathUtils.lerp(motionRef.current.scale.z, targetScaleXZ, dt * 12)
    );

    if (scarfRef.current) {
      const windAmp = 0.16 + Math.min(horizSpeed * 0.06, 0.42) + (!grounded ? 0.26 : 0);
      scarfRef.current.rotation.x = 0.45 + Math.sin(t * 8.2 + (isA ? 0 : 2.1)) * windAmp;
      scarfRef.current.rotation.z = Math.cos(t * 5.8 + (isA ? 0 : 1.4)) * 0.14;
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={motionRef}>
        <primitive object={avatarModel} />

        {/* Forged Iron Waist Chain Shackle Ring */}
        <mesh position={[0, 0.84, 0]} rotation={[Math.PI / 2, 0, 0]} material={beltMat}>
          <torusGeometry args={[0.27, 0.036, 8, 16]} />
        </mesh>

        {/* Animated Wind-Fluttering Ghibli Scarf Ribbon */}
        <mesh ref={scarfRef} position={[0, 1.12, -0.24]} castShadow material={scarfMat}>
          <boxGeometry args={[0.17, 0.46, 0.035]} />
        </mesh>
      </group>
    </group>
  );
}
