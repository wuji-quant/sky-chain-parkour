import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';

interface TravelerPalette {
  tunic: string;
  cape: string;
  scarf: string;
  hat: string;
  rim: string;
  hair: string;
}

const TRAVELER_PALETTES: TravelerPalette[] = [
  { tunic: '#d96941', cape: '#b84e30', scarf: '#faecc6', hat: '#8a3925', rim: '#ffe099', hair: '#4a3228' },
  { tunic: '#3a8ab8', cape: '#2c6f99', scarf: '#f7ce63', hat: '#244f6e', rim: '#b8eeff', hair: '#2f2930' },
  { tunic: '#4d9c69', cape: '#387a52', scarf: '#ffd9a8', hat: '#2c5e3f', rim: '#c4ffcf', hair: '#593b29' },
  { tunic: '#9e5c8e', cape: '#7d4470', scarf: '#fff2d9', hat: '#5c2f54', rim: '#ffd1f2', hair: '#382a35' },
];

interface CharacterAvatarProps {
  memberIndex: number;
}

/**
 * Smooth, organic, articulated Studio Ghibli sky-explorer traveler supporting 1..4 squad slots.
 * Includes dynamic Braced Anchor Pull pose (backward lean + planted stance + pulling arms)
 * when holding F / Right-Click to winch up a dangling teammate!
 */
export function CharacterAvatar({ memberIndex }: CharacterAvatarProps) {
  const rootRef = useRef<THREE.Group>(null);
  const torsoGroupRef = useRef<THREE.Group>(null);
  const headGroupRef = useRef<THREE.Group>(null);
  const leftLegPivotRef = useRef<THREE.Group>(null);
  const rightLegPivotRef = useRef<THREE.Group>(null);
  const leftArmPivotRef = useRef<THREE.Group>(null);
  const rightArmPivotRef = useRef<THREE.Group>(null);
  const scarfMidRef = useRef<THREE.Group>(null);
  const scarfTipRef = useRef<THREE.Group>(null);

  const pal = TRAVELER_PALETTES[memberIndex % TRAVELER_PALETTES.length];

  const geometries = useMemo(() => {
    const cloakPts = [
      new THREE.Vector2(0.01, 0.0),
      new THREE.Vector2(0.32, 0.02),
      new THREE.Vector2(0.30, 0.14),
      new THREE.Vector2(0.25, 0.36),
      new THREE.Vector2(0.22, 0.56),
      new THREE.Vector2(0.18, 0.66),
      new THREE.Vector2(0.01, 0.68),
    ];
    const cloak = new THREE.LatheGeometry(cloakPts, 20);
    cloak.computeVertexNormals();

    const capePts = [
      new THREE.Vector2(0.31, 0.0),
      new THREE.Vector2(0.29, 0.08),
      new THREE.Vector2(0.24, 0.17),
      new THREE.Vector2(0.16, 0.22),
    ];
    const capelet = new THREE.LatheGeometry(capePts, 20);
    capelet.computeVertexNormals();

    const hatPts = [
      new THREE.Vector2(0.19, 0.0),
      new THREE.Vector2(0.25, 0.04),
      new THREE.Vector2(0.27, 0.11),
      new THREE.Vector2(0.21, 0.18),
      new THREE.Vector2(0.08, 0.21),
      new THREE.Vector2(0.0, 0.22),
    ];
    const beret = new THREE.LatheGeometry(hatPts, 20);
    beret.computeVertexNormals();

    return { cloak, capelet, beret };
  }, []);

  const mats = useMemo(() => {
    const tunic = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: pal.tunic, roughness: 0.72, metalness: 0.04 }),
      { rimColor: pal.rim, rimStrength: 0.64, rimPower: 2.3 }
    );
    const cape = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: pal.cape, roughness: 0.76 }),
      { rimColor: pal.rim, rimStrength: 0.56 }
    );
    const scarf = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: pal.scarf, roughness: 0.78 }),
      { rimColor: '#fff4c2', rimStrength: 0.52 }
    );
    const hat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: pal.hat, roughness: 0.76 }),
      { rimColor: pal.rim, rimStrength: 0.58 }
    );
    const skin = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#f7d7bb', roughness: 0.72 }),
      { rimColor: '#ffe8bd', rimStrength: 0.35 }
    );
    const hair = new THREE.MeshStandardMaterial({ color: pal.hair, roughness: 0.85 });
    const pants = new THREE.MeshStandardMaterial({ color: '#453b38', roughness: 0.86 });
    const boot = new THREE.MeshStandardMaterial({ color: '#5c3c28', roughness: 0.8 });
    const leather = new THREE.MeshStandardMaterial({ color: '#7d5436', roughness: 0.82 });
    const belt = new THREE.MeshStandardMaterial({ color: '#454954', metalness: 0.84, roughness: 0.28 });
    const buckle = new THREE.MeshStandardMaterial({ color: '#f2c75a', metalness: 0.75, roughness: 0.3 });

    return { tunic, cape, scarf, hat, skin, hair, pants, boot, leather, belt, buckle };
  }, [pal]);

  const walkCycleRef = useRef(0);
  const smoothYawRef = useRef(Math.PI);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const m = runtimeRef.party[memberIndex];
    if (!m || !rootRef.current || !torsoGroupRef.current) return;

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
      walkCycleRef.current += dt * horizSpeed * 2.25;
    } else {
      walkCycleRef.current += dt * 1.6;
    }

    const swing = isRunning ? Math.sin(walkCycleRef.current) * 0.72 : 0;

    // Articulated legs (planted wide stance when bracing!)
    if (leftLegPivotRef.current && rightLegPivotRef.current) {
      const targetL = m.bracing ? -0.34 : m.dangling ? Math.sin(t * 5.2 + memberIndex) * 0.38 : !m.grounded ? -0.38 : swing;
      const targetR = m.bracing ? 0.36 : m.dangling ? -Math.sin(t * 5.2 + memberIndex) * 0.38 : !m.grounded ? 0.28 : -swing;
      leftLegPivotRef.current.rotation.x = THREE.MathUtils.lerp(leftLegPivotRef.current.rotation.x, targetL, dt * 16);
      rightLegPivotRef.current.rotation.x = THREE.MathUtils.lerp(rightLegPivotRef.current.rotation.x, targetR, dt * 16);
    }

    // Articulated arms (hauling inward motion when holding F/RMB!)
    if (leftArmPivotRef.current && rightArmPivotRef.current) {
      const winchHaul = m.bracing ? -1.15 + Math.sin(t * 9.5) * 0.25 : 0;
      const targetAL = m.bracing ? winchHaul : m.dangling ? -2.35 : !m.grounded ? -0.95 : -swing * 0.78;
      const targetAR = m.bracing ? winchHaul - 0.15 : m.dangling ? -2.35 : !m.grounded ? -0.95 : swing * 0.78;
      const targetRoll = m.bracing ? -0.22 : !m.grounded ? 0.32 : 0.12;
      leftArmPivotRef.current.rotation.x = THREE.MathUtils.lerp(leftArmPivotRef.current.rotation.x, targetAL, dt * 15);
      rightArmPivotRef.current.rotation.x = THREE.MathUtils.lerp(rightArmPivotRef.current.rotation.x, targetAR, dt * 15);
      leftArmPivotRef.current.rotation.z = THREE.MathUtils.lerp(leftArmPivotRef.current.rotation.z, targetRoll, dt * 12);
      rightArmPivotRef.current.rotation.z = THREE.MathUtils.lerp(rightArmPivotRef.current.rotation.z, -targetRoll, dt * 12);
    }

    // Braced backward anchor lean (-0.28 rad) + crouched lower center of gravity when hauling!
    const bobY = m.bracing ? -0.10 : isRunning ? Math.abs(Math.sin(walkCycleRef.current)) * 0.075 : Math.sin(t * 2.2 + memberIndex) * 0.012;
    const leanX = m.bracing
      ? -0.28
      : m.dangling
        ? Math.sin(t * 4.5 + memberIndex) * 0.14
        : isRunning
          ? Math.min(horizSpeed * 0.022, 0.16)
          : !m.grounded
            ? THREE.MathUtils.clamp(-m.vel.y * 0.012, -0.14, 0.18)
            : 0;

    torsoGroupRef.current.position.y = THREE.MathUtils.lerp(torsoGroupRef.current.position.y, bobY, dt * 16);
    torsoGroupRef.current.rotation.x = THREE.MathUtils.lerp(torsoGroupRef.current.rotation.x, leanX, dt * 12);

    const scaleY = !m.grounded ? THREE.MathUtils.clamp(1 + m.vel.y * 0.01, 0.92, 1.1) : 1;
    const scaleXZ = 1 / Math.sqrt(scaleY);
    torsoGroupRef.current.scale.set(
      THREE.MathUtils.lerp(torsoGroupRef.current.scale.x, scaleXZ, dt * 12),
      THREE.MathUtils.lerp(torsoGroupRef.current.scale.y, scaleY, dt * 12),
      THREE.MathUtils.lerp(torsoGroupRef.current.scale.z, scaleXZ, dt * 12)
    );

    if (headGroupRef.current) {
      headGroupRef.current.rotation.y = Math.sin(t * 1.4 + memberIndex * 1.5) * 0.06;
    }

    const windStrength = 0.22 + Math.min(horizSpeed * 0.065, 0.5) + (!m.grounded ? 0.3 : 0);
    if (scarfMidRef.current) {
      scarfMidRef.current.rotation.x = 0.42 + Math.sin(t * 7.8 + memberIndex * 1.9) * windStrength;
    }
    if (scarfTipRef.current) {
      scarfTipRef.current.rotation.x = 0.25 + Math.sin(t * 7.8 - 0.9 + memberIndex * 1.9) * (windStrength * 1.25);
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={torsoGroupRef}>
        <group ref={leftLegPivotRef} position={[-0.125, 0.54, 0]}>
          <mesh position={[0, -0.22, 0]} castShadow material={mats.pants}>
            <capsuleGeometry args={[0.072, 0.24, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.44, 0.025]} castShadow material={mats.boot}>
            <capsuleGeometry args={[0.082, 0.08, 6, 10]} />
          </mesh>
        </group>

        <group ref={rightLegPivotRef} position={[0.125, 0.54, 0]}>
          <mesh position={[0, -0.22, 0]} castShadow material={mats.pants}>
            <capsuleGeometry args={[0.072, 0.24, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.44, 0.025]} castShadow material={mats.boot}>
            <capsuleGeometry args={[0.082, 0.08, 6, 10]} />
          </mesh>
        </group>

        <mesh position={[0, 0.50, 0]} castShadow receiveShadow geometry={geometries.cloak} material={mats.tunic} />
        <mesh position={[0, 0.96, 0]} castShadow geometry={geometries.capelet} material={mats.cape} />

        <mesh position={[0, 0.85, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.belt}>
          <torusGeometry args={[0.265, 0.036, 8, 18]} />
        </mesh>
        <mesh position={[0, 0.85, 0.26]} material={mats.buckle}>
          <sphereGeometry args={[0.048, 8, 8]} />
        </mesh>

        <group ref={leftArmPivotRef} position={[-0.27, 1.07, 0]}>
          <mesh position={[0, -0.19, 0]} castShadow material={mats.tunic}>
            <capsuleGeometry args={[0.064, 0.26, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.37, 0]} castShadow material={mats.skin}>
            <sphereGeometry args={[0.064, 8, 8]} />
          </mesh>
        </group>

        <group ref={rightArmPivotRef} position={[0.27, 1.07, 0]}>
          <mesh position={[0, -0.19, 0]} castShadow material={mats.tunic}>
            <capsuleGeometry args={[0.064, 0.26, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.37, 0]} castShadow material={mats.skin}>
            <sphereGeometry args={[0.064, 8, 8]} />
          </mesh>
        </group>

        <mesh position={[0, 1.18, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow material={mats.scarf}>
          <torusGeometry args={[0.185, 0.056, 8, 16]} />
        </mesh>
        <group ref={scarfMidRef} position={[0, 1.15, -0.19]}>
          <mesh position={[0, -0.14, -0.02]} castShadow material={mats.scarf}>
            <capsuleGeometry args={[0.052, 0.2, 6, 10]} />
          </mesh>
          <group ref={scarfTipRef} position={[0, -0.26, -0.02]}>
            <mesh position={[0, -0.12, -0.01]} castShadow material={mats.scarf}>
              <capsuleGeometry args={[0.042, 0.16, 6, 10]} />
            </mesh>
          </group>
        </group>

        <mesh position={[0, 0.90, -0.24]} castShadow material={mats.leather}>
          <capsuleGeometry args={[0.15, 0.16, 6, 12]} />
        </mesh>
        <mesh position={[0, 0.98, -0.36]} material={mats.buckle}>
          <sphereGeometry args={[0.036, 8, 8]} />
        </mesh>

        <group ref={headGroupRef} position={[0, 1.38, 0]}>
          <mesh castShadow material={mats.skin}>
            <sphereGeometry args={[0.205, 16, 14]} />
          </mesh>
          <mesh position={[0, 0.02, -0.04]} castShadow material={mats.hair}>
            <sphereGeometry args={[0.208, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62]} />
          </mesh>
          <mesh position={[-0.07, 0.01, 0.182]}>
            <sphereGeometry args={[0.025, 8, 8]} />
            <meshStandardMaterial color="#2a1f1c" />
          </mesh>
          <mesh position={[0.07, 0.01, 0.182]}>
            <sphereGeometry args={[0.025, 8, 8]} />
            <meshStandardMaterial color="#2a1f1c" />
          </mesh>
          <mesh
            position={[0, 0.11, -0.02]}
            rotation={[-0.18, 0, memberIndex % 2 === 0 ? 0.08 : -0.08]}
            castShadow
            geometry={geometries.beret}
            material={mats.hat}
          />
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
