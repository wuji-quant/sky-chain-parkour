import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { alignObjectToSurface } from '../graphics/alignmentUtils';

const DRACO_PATH = '/draco/';

interface SquadAccent {
  tint: string;
  scarf: string;
  rim: string;
  badge: string;
}

const SQUAD_ACCENTS: SquadAccent[] = [
  { tint: '#ffffff', scarf: '#e85b3a', rim: '#ffe099', badge: '#ff9c54' },
  { tint: '#d9ecff', scarf: '#3a9be0', rim: '#b8eeff', badge: '#5cc8ff' },
  { tint: '#dff7e4', scarf: '#48b874', rim: '#c4ffcf', badge: '#6be898' },
  { tint: '#f4dff7', scarf: '#b862a8', rim: '#ffd1f2', badge: '#e88cd6' },
];

interface CharacterAvatarProps {
  memberIndex: number;
}

/**
 * Hunyuan3D-2 Stylized Anime Sky-Explorer (`adventurer_hero.glb`, 16,000 tris)
 * enhanced with dynamic wind-billowing 2-segment Ghibli scarf/cape ribbons,
 * per-member visual squad accent, crisp stride/jump squash-stretch, and
 * braced anchor pull lean when hauling teammates with F / Right-Click!
 */
export function CharacterAvatar({ memberIndex }: CharacterAvatarProps) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/adventurer_hero.glb', DRACO_PATH);

  const rootRef = useRef<THREE.Group>(null);
  const animGroupRef = useRef<THREE.Group>(null);
  const scarfMidRef = useRef<THREE.Group>(null);
  const scarfTipRef = useRef<THREE.Group>(null);

  const accent = SQUAD_ACCENTS[memberIndex % SQUAD_ACCENTS.length];

  const heroModel = useMemo(() => {
    const clone = scene.clone(true);
    const tintColor = new THREE.Color(accent.tint);
    clone.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        const orig = node.material as THREE.MeshStandardMaterial | undefined;
        if (orig && orig.isMeshStandardMaterial) {
          const mat = orig.clone();
          if (mat.map) {
            mat.map.anisotropy = maxAniso;
            mat.map.colorSpace = THREE.SRGBColorSpace;
          }
          mat.color.multiply(tintColor);
          mat.roughness = Math.max(0.48, mat.roughness ?? 0.72);
          mat.metalness = Math.min(0.18, mat.metalness ?? 0.05);
          applyGhibliRimShader(mat, { rimColor: accent.rim, rimStrength: 0.62, rimPower: 2.3 });
          node.material = mat;
        }
      }
    });
    // Align feet strictly to y = 0 & scale cleanly to 1.66m hero height
    const box = new THREE.Box3().setFromObject(clone);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    const s = 1.66 / Math.max(sz.y, 0.1);
    clone.scale.setScalar(s);
    alignObjectToSurface(clone, 0, 'sit-on-top', true);
    return clone;
  }, [scene, maxAniso, accent]);

  const mats = useMemo(() => {
    const scarf = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: accent.scarf, roughness: 0.74, side: THREE.DoubleSide }),
      { rimColor: accent.rim, rimStrength: 0.56 }
    );
    const beltRing = new THREE.MeshStandardMaterial({
      color: accent.badge,
      emissive: accent.badge,
      emissiveIntensity: 0.45,
      metalness: 0.72,
      roughness: 0.28,
    });
    return { scarf, beltRing };
  }, [accent]);

  const walkCycleRef = useRef(0);
  const smoothYawRef = useRef(Math.PI);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const m = runtimeRef.party[memberIndex];
    if (!m || !rootRef.current || !animGroupRef.current) return;

    rootRef.current.position.set(m.pos.x, m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET, m.pos.z);

    let diff = m.yaw - smoothYawRef.current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    smoothYawRef.current += diff * Math.min(1, dt * 15);
    rootRef.current.rotation.y = smoothYawRef.current;

    const horizSpeed = Math.hypot(m.vel.x, m.vel.z);
    const t = state.clock.elapsedTime;
    const isRunning = m.grounded && horizSpeed > 0.35 && !m.bracing;

    if (isRunning) {
      walkCycleRef.current += dt * horizSpeed * 2.35;
    } else {
      walkCycleRef.current += dt * 1.8;
    }

    // Lively procedural hero stride bounce, run roll, jump stretch & braced anchor pull stance!
    const bobY = m.bracing
      ? -0.09
      : isRunning
        ? Math.abs(Math.sin(walkCycleRef.current)) * 0.095
        : Math.sin(t * 2.3 + memberIndex) * 0.014;

    const leanX = m.bracing
      ? -0.3
      : m.dangling
        ? Math.sin(t * 4.8 + memberIndex) * 0.16
        : isRunning
          ? Math.min(horizSpeed * 0.025, 0.19)
          : !m.grounded
            ? THREE.MathUtils.clamp(-m.vel.y * 0.013, -0.15, 0.18)
            : 0;

    const strideRollZ = isRunning ? Math.sin(walkCycleRef.current) * 0.075 : 0;

    animGroupRef.current.position.y = THREE.MathUtils.lerp(animGroupRef.current.position.y, bobY, dt * 16);
    animGroupRef.current.rotation.x = THREE.MathUtils.lerp(animGroupRef.current.rotation.x, leanX, dt * 13);
    animGroupRef.current.rotation.z = THREE.MathUtils.lerp(animGroupRef.current.rotation.z, strideRollZ, dt * 14);

    const scaleY = m.bracing ? 0.93 : !m.grounded ? THREE.MathUtils.clamp(1 + m.vel.y * 0.01, 0.92, 1.11) : 1;
    const scaleXZ = 1 / Math.sqrt(scaleY);
    animGroupRef.current.scale.set(
      THREE.MathUtils.lerp(animGroupRef.current.scale.x, scaleXZ, dt * 13),
      THREE.MathUtils.lerp(animGroupRef.current.scale.y, scaleY, dt * 13),
      THREE.MathUtils.lerp(animGroupRef.current.scale.z, scaleXZ, dt * 13)
    );

    // Dynamic wind-billowing delicate scarf tail behind collar (zero clipping with sculpted cloak!)
    const windStrength = 0.24 + Math.min(horizSpeed * 0.075, 0.52) + (!m.grounded ? 0.3 : 0);
    if (scarfMidRef.current) {
      scarfMidRef.current.rotation.x = 0.56 + Math.sin(t * 7.8 + memberIndex * 1.9) * windStrength;
      scarfMidRef.current.rotation.z = Math.cos(t * 4.4 + memberIndex) * 0.14;
    }
    if (scarfTipRef.current) {
      scarfTipRef.current.rotation.x = 0.32 + Math.sin(t * 7.8 - 0.85 + memberIndex * 1.9) * (windStrength * 1.25);
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={animGroupRef}>
        {/* Hunyuan3D-2 Sculpted Anime Sky-Explorer Hero Model (16k tris, cape + backpack + tunic) */}
        <primitive object={heroModel} />

        {/* Subtle Glowing Chain-Anchor Waist Ring identifying squad slot */}
        <mesh position={[0, 0.82, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.beltRing}>
          <torusGeometry args={[0.24, 0.022, 8, 18]} />
        </mesh>

        {/* Sleek Tapered Wind-Billowing Explorer Scarf Tail emerging cleanly behind neck collar */}
        <group ref={scarfMidRef} position={[0, 1.22, -0.25]}>
          <mesh position={[0, -0.11, -0.02]} castShadow material={mats.scarf}>
            <capsuleGeometry args={[0.036, 0.16, 6, 8]} />
          </mesh>
          <group ref={scarfTipRef} position={[0, -0.22, -0.02]}>
            <mesh position={[0, -0.09, -0.01]} castShadow material={mats.scarf}>
              <capsuleGeometry args={[0.024, 0.14, 6, 8]} />
            </mesh>
          </group>
        </group>
      </group>
    </group>
  );
}

/**
 * Dynamically renders 1..4 active squad travelers.
 */
export function PartyAvatars() {
  const partySize = useGameStore((s) => s.partySize);
  return (
    <group name="party-avatars">
      {Array.from({ length: partySize }, (_, idx) => (
        <CharacterAvatar key={idx} memberIndex={idx} />
      ))}
    </group>
  );
}
