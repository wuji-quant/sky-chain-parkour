import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html, useGLTF } from '@react-three/drei';
import { getMenu, watchSession } from '../network/syncProtocol';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { HumanoidAnimator } from '../animation/HumanoidAnimator';
import { SoftCapeController } from '../animation/SoftCape';
import { FootstepDustParticles } from './FootstepDustParticles';
import { resolveAssetUrl } from '../platform/platformAdapter';

const DRACO_PATH = resolveAssetUrl('draco/');
const AVATAR_MODEL_URL = resolveAssetUrl('assets/models/adventurer_rigged.glb');
useGLTF.preload(AVATAR_MODEL_URL, DRACO_PATH);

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

// High-visibility Crimson / Obsidian-Gold Hunter palette for AI & Online Chasers (reuses adventurer_rigged.glb!)
const CHASER_PALETTE: SquadPalette = {
  tunic: '#1c1824',
  cape: '#c81c30',
  scarf: '#ffb84d',
  hat: '#26141e',
  rim: '#ff4254',
};

const RUNNER_PALETTE: SquadPalette = {
  tunic: '#228b6b',
  cape: '#196f58',
  scarf: '#ffe89c',
  hat: '#165242',
  rim: '#7effcf',
};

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
  const { session } = useSyncExternalStore(watchSession, getMenu);
  const gameMode = useGameStore((s) => s.gameMode);
  const activeLeadIndex = useGameStore((s) => s.activeLeadIndex);
  const profileCapeColor = useGameStore((s) => s.profileCapeColor);
  const peer =
    session?.phase === 'playing' && session.slot !== memberIndex
      ? session.members.find((m) => m.slot === memberIndex)
      : null;
  const isLocalPlayer = session ? memberIndex === session.slot : memberIndex === activeLeadIndex;
  const isAiChaser = gameMode === 'ai_chase' && memberIndex === 1;
  const isOnlineChase = session?.mode === 'chase';
  const onlineRole = isOnlineChase
    ? memberIndex === (session?.runnerSlot ?? 0)
      ? 'runner'
      : 'chaser'
    : null;
  const isChaser = isAiChaser || onlineRole === 'chaser';
  const isRunner = (gameMode === 'ai_chase' && memberIndex === 0) || onlineRole === 'runner';

  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF(AVATAR_MODEL_URL, DRACO_PATH);

  const rootRef = useRef<THREE.Group>(null);
  const pal = isChaser
    ? CHASER_PALETTE
    : isRunner
      ? RUNNER_PALETTE
      : SQUAD_PALETTES[memberIndex % SQUAD_PALETTES.length];
  const rimBoost = isChaser ? 0.92 : isRunner ? 0.72 : 0.58;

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
            applyGhibliRimShader(mat, { rimColor: pal.rim, rimStrength: rimBoost, rimPower: isChaser ? 1.85 : 2.3 });
          } else if (mat.name === 'CapeMat') {
            mat.visible = false;
          } else if (mat.name === 'ScarfMat') {
            mat.color.set(pal.scarf);
            applyGhibliRimShader(mat, { rimColor: isChaser ? '#ff9944' : '#fff5c8', rimStrength: isChaser ? 0.85 : 0.5, rimPower: 2.2 });
          } else if (mat.name === 'HatMat') {
            mat.color.set(pal.hat);
            applyGhibliRimShader(mat, { rimColor: pal.rim, rimStrength: rimBoost, rimPower: isChaser ? 1.9 : 2.3 });
          } else if (mat.name === 'FaceMat' || mat.name === 'SkinMat') {
            applyGhibliRimShader(mat, { rimColor: isChaser ? '#ff8a8a' : '#ffe7bd', rimStrength: isChaser ? 0.55 : 0.34, rimPower: 2.5 });
          } else if (mat.name === 'HairMat') {
            mat.roughness = 0.55;
            applyGhibliRimShader(mat, { rimColor: isChaser ? '#ff7070' : '#ffda9e', rimStrength: 0.45, rimPower: 2.4 });
          } else if (mat.name === 'MetalMat') {
            mat.roughness = 0.25;
            mat.metalness = 0.85;
            applyGhibliRimShader(mat, { rimColor: '#fff4ba', rimStrength: 0.72, rimPower: 2.1 });
          } else {
            applyGhibliRimShader(mat, { rimColor: isChaser ? '#ff6464' : '#ffd796', rimStrength: isChaser ? 0.58 : 0.38, rimPower: 2.5 });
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
  }, [scene, maxAniso, pal, rimBoost, isChaser]);

  useEffect(() => {
    return () => {
      softCape.dispose();
    };
  }, [softCape]);

  // Reflect logged-in profile cape color live on the local explorer (keep Chaser role crimson for clarity!)
  useEffect(() => {
    const mat = softCape.mesh.material;
    if (!(mat instanceof THREE.MeshStandardMaterial)) return;
    const customColor = isLocalPlayer && !isChaser ? profileCapeColor : null;
    if (customColor && /^#[0-9a-fA-F]{3,8}$/.test(customColor)) {
      mat.color.set(customColor);
    } else {
      mat.color.set(pal.cape);
    }
  }, [softCape, isLocalPlayer, isChaser, profileCapeColor, pal.cape]);

  const smoothYawRef = useRef(Math.PI);
  const visualInitializedRef = useRef(false);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const m = runtimeRef.party[memberIndex];
    if (!m || !rootRef.current) return;

    const targetX = m.pos.x;
    // Undo the spherical support offset for the visual foot pivot only.
    const lift = m.grounded ? PHYSICS.PLAYER_RADIUS * (1 / Math.cos(m.slopeDeg * Math.PI / 180) - 1) : 0;
    const targetY = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET - lift;
    const targetZ = m.pos.z;
    const curPos = rootRef.current.position;
    const distSq =
      (targetX - curPos.x) * (targetX - curPos.x) +
      (targetY - curPos.y) * (targetY - curPos.y) +
      (targetZ - curPos.z) * (targetZ - curPos.z);

    // High-frequency exponential smoothing bridges deterministic 60Hz Rapier steps smoothly onto 120Hz/144Hz monitors!
    if (!visualInitializedRef.current || distSq > 1.44 || m.grounded) {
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
      {isChaser && (
        <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.46, 0.64, 24]} />
          <meshBasicMaterial color="#ff3b4f" transparent opacity={0.62} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
      {isAiChaser && (
        <Html center position={[0, 2.08, 0]} zIndexRange={[6, 1]} style={{ pointerEvents: 'none' }}>
          <div className="peer-tag peer-tag-chaser">追捕者 AI</div>
        </Html>
      )}
      {peer && (
        <Html center position={[0, 2.04, 0]} zIndexRange={[6, 1]} style={{ pointerEvents: 'none' }}>
          <div
            className={`peer-tag ${onlineRole === 'chaser' ? 'peer-tag-chaser' : onlineRole === 'runner' ? 'peer-tag-runner' : ''}`}
            style={{ color: pal.rim }}
          >
            {onlineRole === 'chaser' ? '追捕者 ' : onlineRole === 'runner' ? '逃跑者 ' : `#${peer.slot + 1} `}
            {peer.name}
          </div>
        </Html>
      )}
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
