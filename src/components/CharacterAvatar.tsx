import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { HumanoidAnimator } from '../animation/HumanoidAnimator';
import { FootstepDustParticles } from './FootstepDustParticles';

const DRACO_PATH = '/draco/';
useGLTF.preload('/assets/models/adventurer_rigged.glb', DRACO_PATH);

interface SquadPalette {
  tunic: string;
  cape: string;
  scarf: string;
  hat: string;
  rim: string;
}

const SQUAD_PALETTES: SquadPalette[] = [
  { tunic: '#d85f3b', cape: '#b54328', scarf: '#faeac4', hat: '#8a3520', rim: '#ffe099' },
  { tunic: '#3887b8', cape: '#286894', scarf: '#f7cf63', hat: '#204a6b', rim: '#b8eeff' },
  { tunic: '#4b9c68', cape: '#34784f', scarf: '#ffdaa6', hat: '#295c3d', rim: '#c4ffcf' },
  { tunic: '#9c5a8d', cape: '#78406d', scarf: '#fff0d6', hat: '#592c50', rim: '#ffd1f2' },
];

interface CharacterAvatarProps {
  memberIndex: number;
}

/**
 * True 25-Bone Rigged SkinnedMesh Ghibli Sky-Explorer (`adventurer_rigged.glb`)
 * cloned independently via `SkeletonUtils.clone` per squad member and driven at 60Hz by
 * our smooth Quaternion-SLERP CrossFade `HumanoidAnimator` (Idle, Walk/Run, Full Jump Cycle,
 * Ledge Hang/Shimmy/Mantle, Brace Pull, Dangle & Multi-Bone Flowing Cape/Scarf!).
 */
export function CharacterAvatar({ memberIndex }: CharacterAvatarProps) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/adventurer_rigged.glb', DRACO_PATH);

  const rootRef = useRef<THREE.Group>(null);
  const pal = SQUAD_PALETTES[memberIndex % SQUAD_PALETTES.length];

  const { rigRoot, animator } = useMemo(() => {
    const cloned = cloneSkinned(scene);

    // Apply per-squad vibrant Ghibli material palette + sunset rim shader + crisp anisotropy!
    cloned.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        // SkinnedMesh bounding boxes expand during jumps/mantles — disable culling so limbs never pop out!
        node.frustumCulled = false;

        const applyMat = (m: THREE.Material): THREE.Material => {
          if (!(m instanceof THREE.MeshStandardMaterial)) return m;
          const mat = m.clone();
          if (mat.map) {
            mat.map.anisotropy = maxAniso;
            mat.map.colorSpace = THREE.SRGBColorSpace;
          }
          if (mat.normalMap) {
            mat.normalMap.anisotropy = maxAniso;
          }

          if (mat.name === 'TunicMat') {
            mat.color.set(pal.tunic);
            applyGhibliRimShader(mat, { rimColor: pal.rim, rimStrength: 0.58, rimPower: 2.3 });
          } else if (mat.name === 'CapeMat') {
            mat.color.set(pal.cape);
            applyGhibliRimShader(mat, { rimColor: pal.rim, rimStrength: 0.56, rimPower: 2.3 });
          } else if (mat.name === 'ScarfMat') {
            mat.color.set(pal.scarf);
            applyGhibliRimShader(mat, { rimColor: '#fff5c8', rimStrength: 0.5, rimPower: 2.4 });
          } else if (mat.name === 'HatMat') {
            mat.color.set(pal.hat);
            applyGhibliRimShader(mat, { rimColor: pal.rim, rimStrength: 0.54, rimPower: 2.3 });
          } else if (mat.name === 'FaceMat' || mat.name === 'SkinMat') {
            applyGhibliRimShader(mat, { rimColor: '#ffe7bd', rimStrength: 0.34, rimPower: 2.6 });
          } else if (mat.name === 'HairMat') {
            mat.roughness = 0.55;
            applyGhibliRimShader(mat, { rimColor: '#ffda9e', rimStrength: 0.45, rimPower: 2.4 });
          } else if (mat.name === 'MetalMat') {
            mat.roughness = 0.25;
            mat.metalness = 0.85;
            applyGhibliRimShader(mat, { rimColor: '#fff4ba', rimStrength: 0.65, rimPower: 2.2 });
          } else {
            applyGhibliRimShader(mat, { rimColor: '#ffd796', rimStrength: 0.38, rimPower: 2.6 });
          }
          return mat;
        };

        if (Array.isArray(node.material)) {
          node.material = node.material.map(applyMat);
        } else if (node.material) {
          node.material = applyMat(node.material);
        }
      }
    });

    const anim = new HumanoidAnimator(cloned);
    return { rigRoot: cloned, animator: anim };
  }, [scene, maxAniso, pal]);

  const smoothYawRef = useRef(Math.PI);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const m = runtimeRef.party[memberIndex];
    if (!m || !rootRef.current) return;

    rootRef.current.position.set(m.pos.x, m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET, m.pos.z);

    let diff = m.yaw - smoothYawRef.current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    smoothYawRef.current += diff * Math.min(1, dt * 15);
    rootRef.current.rotation.y = smoothYawRef.current;

    // Gentle head look-at toward camera horizontal view direction when idle/walking
    let headLook = runtimeRef.cameraYaw + Math.PI - smoothYawRef.current;
    while (headLook > Math.PI) headLook -= Math.PI * 2;
    while (headLook < -Math.PI) headLook += Math.PI * 2;
    headLook = THREE.MathUtils.clamp(headLook, -0.58, 0.58);

    animator.update({
      anim: m.anim,
      horizSpeed: Math.hypot(m.vel.x, m.vel.z),
      vy: m.vel.y,
      grounded: m.grounded,
      turnRate: m.turnRate,
      slopeDeg: m.slopeDeg,
      headLookYaw: memberIndex === runtimeRef.activeLeadIndex ? headLook : 0,
      ledgeShimmyDir: m.ledgeShimmyDir,
      mantleProgress: m.mantleProgress,
      landImpactTimer: m.landImpactTimer,
      jumpLaunchTimer: m.jumpLaunchTimer,
      time: state.clock.elapsedTime,
      dt,
      seedOffset: memberIndex * 1.73,
    });
  });

  return (
    <group ref={rootRef}>
      <primitive object={rigRoot} />
    </group>
  );
}

/**
 * Dynamically renders 1..4 active rigged squad travelers + shared landing dust/grass-leaf burst system.
 */
export function PartyAvatars() {
  const partySize = useGameStore((s) => s.partySize);
  return (
    <group name="party-avatars">
      {Array.from({ length: partySize }, (_, idx) => (
        <CharacterAvatar key={idx} memberIndex={idx} />
      ))}
      <FootstepDustParticles />
    </group>
  );
}
