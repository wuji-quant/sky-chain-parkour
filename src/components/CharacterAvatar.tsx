import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, useGLTF } from '@react-three/drei';
import { getSession } from '../network/syncProtocol';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { HumanoidAnimator } from '../animation/HumanoidAnimator';
import { SoftCapeController } from '../animation/SoftCape';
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
 * True 25-Bone Rigged SkinnedMesh Ghibli Sky-Explorer (`adventurer_rigged.glb`):
 * - Driven at 60Hz by our 4-phase biomechanical `HumanoidAnimator` (Contact->Down->Passing->Up gait,
 *   counter-rotation, braking recoil, turn banking, rhythmic mantle, & quaternion SLERP CrossFade).
 * - Rigid GLB `CapeMat` sub-mesh hidden and seamlessly replaced by a 6-segment flexible
 *   Spring-Bone cloth cape (`SoftCapeController`) attached directly to the `Chest` bone!
 */
export function CharacterAvatar({ memberIndex }: CharacterAvatarProps) {
  const session = getSession();
  const peer = session?.phase==='playing' && session.slot!==memberIndex
    ? session.members.find(m=>m.slot===memberIndex) : null;
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/adventurer_rigged.glb', DRACO_PATH);

  const rootRef = useRef<THREE.Group>(null);
  const pal = SQUAD_PALETTES[memberIndex % SQUAD_PALETTES.length];

  const { rigRoot, animator, softCape } = useMemo(() => {
    const cloned = cloneSkinned(scene);

    cloned.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        node.frustumCulled = false;

        // Hide the legacy rigid 3-bone CapeMat primitive cleanly so our 6-segment SoftCape replaces it!
        if (!Array.isArray(node.material) && node.material?.name === 'CapeMat') {
          node.visible = false;
          return;
        }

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
            mat.visible = false;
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
    const cape = new SoftCapeController(pal.cape, pal.rim);

    // Mount the 6-segment flexible cloth cape directly onto the articulated Chest bone!
    const chestBone = anim.getBone('Chest');
    if (chestBone) {
      chestBone.add(cape.mesh);
    } else {
      cape.mesh.position.set(0, 1.16, 0);
      cloned.add(cape.mesh);
    }

    return { rigRoot: cloned, animator: anim, softCape: cape };
  }, [scene, maxAniso, pal]);

  useEffect(() => {
    return () => {
      softCape.dispose();
    };
  }, [softCape]);

  const smoothYawRef = useRef(Math.PI);
  const visualInitializedRef = useRef(false);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const m = runtimeRef.party[memberIndex];
    if (!m || !rootRef.current) return;

    const targetX = m.pos.x;
    const targetY = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
    const targetZ = m.pos.z;
    const curPos = rootRef.current.position;
    const distSq =
      (targetX - curPos.x) * (targetX - curPos.x) +
      (targetY - curPos.y) * (targetY - curPos.y) +
      (targetZ - curPos.z) * (targetZ - curPos.z);

    // High-frequency exponential smoothing bridges deterministic 60Hz Rapier steps smoothly onto 120Hz/144Hz monitors!
    if (!visualInitializedRef.current || distSq > 1.44) {
      curPos.set(targetX, targetY, targetZ);
      visualInitializedRef.current = true;
    } else {
      const alpha = 1 - Math.exp(-46.0 * dt);
      curPos.x = THREE.MathUtils.lerp(curPos.x, targetX, alpha);
      curPos.y = THREE.MathUtils.lerp(curPos.y, targetY, alpha);
      curPos.z = THREE.MathUtils.lerp(curPos.z, targetZ, alpha);
    }

    let diff = m.yaw - smoothYawRef.current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    smoothYawRef.current += diff * Math.min(1, dt * 15);
    rootRef.current.rotation.y = smoothYawRef.current;

    let headLook = runtimeRef.cameraYaw + Math.PI - smoothYawRef.current;
    while (headLook > Math.PI) headLook -= Math.PI * 2;
    while (headLook < -Math.PI) headLook += Math.PI * 2;
    headLook = THREE.MathUtils.clamp(headLook, -0.58, 0.58);

    const hSpd = Math.hypot(m.vel.x, m.vel.z);

    animator.update({
      anim: m.anim,
      horizSpeed: hSpd,
      horizAccel: m.horizAccel,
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

    softCape.update({
      horizSpeed: hSpd,
      vy: m.vel.y,
      grounded: m.grounded,
      turnRate: m.turnRate,
      time: state.clock.elapsedTime,
      dt,
      seedOffset: memberIndex * 1.73,
    });
  });

  return (
    <group ref={rootRef}>
      <primitive object={rigRoot} />
      {peer && <Html center position={[0,2.04,0]} zIndexRange={[6,1]} style={{pointerEvents:'none'}}>
        <div className="peer-tag" style={{color:pal.rim}}>#{peer.slot+1}　{peer.name}</div>
      </Html>}
    </group>
  );
}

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
