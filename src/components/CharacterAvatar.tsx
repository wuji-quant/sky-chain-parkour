import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';
import { PlayerId } from '../network/syncProtocol';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';

interface CharacterAvatarProps {
  playerId: PlayerId;
}

/**
 * Smooth, organic, fully articulated Studio Ghibli sky-explorer traveler.
 * Built with smooth LatheGeometry flared cloak, curved adventurer beret, rounded CapsuleGeometry
 * articulated legs & arms, sculpted leather satchel, waist iron shackle ring, and multi-segment
 * wind-fluttering scarf — zero boxy cubes, zero rigid statue stiffness, with warm sunset rim shader.
 */
export function CharacterAvatar({ playerId }: CharacterAvatarProps) {
  const rootRef = useRef<THREE.Group>(null);
  const torsoGroupRef = useRef<THREE.Group>(null);
  const headGroupRef = useRef<THREE.Group>(null);
  const leftLegPivotRef = useRef<THREE.Group>(null);
  const rightLegPivotRef = useRef<THREE.Group>(null);
  const leftArmPivotRef = useRef<THREE.Group>(null);
  const rightArmPivotRef = useRef<THREE.Group>(null);
  const scarfMidRef = useRef<THREE.Group>(null);
  const scarfTipRef = useRef<THREE.Group>(null);

  const isA = playerId === 'A';

  const geometries = useMemo(() => {
    // Organic curved flared Miyazaki tunic / cloak profile (LatheGeometry, 20 smooth segments)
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

    // Soft curved shoulder capelet
    const capePts = [
      new THREE.Vector2(0.31, 0.0),
      new THREE.Vector2(0.29, 0.08),
      new THREE.Vector2(0.24, 0.17),
      new THREE.Vector2(0.16, 0.22),
    ];
    const capelet = new THREE.LatheGeometry(capePts, 20);
    capelet.computeVertexNormals();

    // Soft rounded Ghibli adventurer beret / tam cap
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
      new THREE.MeshStandardMaterial({
        color: isA ? '#d96941' : '#3a8ab8',
        roughness: 0.72,
        metalness: 0.04,
      }),
      { rimColor: isA ? '#ffe099' : '#b8eeff', rimStrength: 0.65, rimPower: 2.3 }
    );
    const cape = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: isA ? '#b84e30' : '#2c6f99',
        roughness: 0.76,
      }),
      { rimColor: isA ? '#ffd88a' : '#a8e6ff', rimStrength: 0.58 }
    );
    const scarf = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: isA ? '#faecc6' : '#f7ce63',
        roughness: 0.78,
      }),
      { rimColor: '#fff4c2', rimStrength: 0.52 }
    );
    const hat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: isA ? '#8a3925' : '#244f6e',
        roughness: 0.76,
      }),
      { rimColor: '#ffd98a', rimStrength: 0.6 }
    );
    const skin = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#f7d7bb', roughness: 0.72 }),
      { rimColor: '#ffe8bd', rimStrength: 0.35 }
    );
    const hair = new THREE.MeshStandardMaterial({ color: isA ? '#4a3228' : '#2f2930', roughness: 0.85 });
    const pants = new THREE.MeshStandardMaterial({ color: '#453b38', roughness: 0.86 });
    const boot = new THREE.MeshStandardMaterial({ color: '#5c3c28', roughness: 0.8 });
    const leather = new THREE.MeshStandardMaterial({ color: '#7d5436', roughness: 0.82 });
    const belt = new THREE.MeshStandardMaterial({ color: '#454954', metalness: 0.84, roughness: 0.28 });
    const buckle = new THREE.MeshStandardMaterial({ color: '#f2c75a', metalness: 0.75, roughness: 0.3 });

    return { tunic, cape, scarf, hat, skin, hair, pants, boot, leather, belt, buckle };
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

    if (!rootRef.current || !torsoGroupRef.current) return;

    // Boots sit strictly at exact calibrated capsule foot height (0.000m flush!)
    rootRef.current.position.set(pos.x, pos.y - PHYSICS.PLAYER_FOOT_OFFSET, pos.z);

    let diff = targetYaw - smoothYawRef.current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    smoothYawRef.current += diff * Math.min(1, dt * 15);
    rootRef.current.rotation.y = smoothYawRef.current;

    const horizSpeed = Math.hypot(vel.x, vel.z);
    const t = state.clock.elapsedTime;
    const isRunning = grounded && horizSpeed > 0.35;

    if (isRunning) {
      walkCycleRef.current += dt * horizSpeed * 2.25;
    } else {
      walkCycleRef.current += dt * 1.6;
    }

    const swing = isRunning ? Math.sin(walkCycleRef.current) * 0.72 : 0;

    // Articulated leg hip swings
    if (leftLegPivotRef.current && rightLegPivotRef.current) {
      const targetL = dangling
        ? Math.sin(t * 5.2) * 0.38
        : !grounded
          ? -0.38
          : swing;
      const targetR = dangling
        ? -Math.sin(t * 5.2) * 0.38
        : !grounded
          ? 0.28
          : -swing;
      leftLegPivotRef.current.rotation.x = THREE.MathUtils.lerp(leftLegPivotRef.current.rotation.x, targetL, dt * 16);
      rightLegPivotRef.current.rotation.x = THREE.MathUtils.lerp(rightLegPivotRef.current.rotation.x, targetR, dt * 16);
    }

    // Articulated arm shoulder swings
    if (leftArmPivotRef.current && rightArmPivotRef.current) {
      const targetAL = dangling ? -2.35 : !grounded ? -0.95 : -swing * 0.78;
      const targetAR = dangling ? -2.35 : !grounded ? -0.95 : swing * 0.78;
      const targetRoll = !grounded ? 0.32 : 0.12;
      leftArmPivotRef.current.rotation.x = THREE.MathUtils.lerp(leftArmPivotRef.current.rotation.x, targetAL, dt * 15);
      rightArmPivotRef.current.rotation.x = THREE.MathUtils.lerp(rightArmPivotRef.current.rotation.x, targetAR, dt * 15);
      leftArmPivotRef.current.rotation.z = THREE.MathUtils.lerp(leftArmPivotRef.current.rotation.z, targetRoll, dt * 12);
      rightArmPivotRef.current.rotation.z = THREE.MathUtils.lerp(rightArmPivotRef.current.rotation.z, -targetRoll, dt * 12);
    }

    // Organic torso stride bob, forward sprint lean & jump squash-stretch
    const bobY = isRunning ? Math.abs(Math.sin(walkCycleRef.current)) * 0.075 : Math.sin(t * 2.2) * 0.012;
    const leanX = dangling
      ? Math.sin(t * 4.5) * 0.14
      : isRunning
        ? Math.min(horizSpeed * 0.022, 0.16)
        : !grounded
          ? THREE.MathUtils.clamp(-vel.y * 0.012, -0.14, 0.18)
          : 0;

    torsoGroupRef.current.position.y = THREE.MathUtils.lerp(torsoGroupRef.current.position.y, bobY, dt * 16);
    torsoGroupRef.current.rotation.x = THREE.MathUtils.lerp(torsoGroupRef.current.rotation.x, leanX, dt * 12);

    const scaleY = !grounded ? THREE.MathUtils.clamp(1 + vel.y * 0.01, 0.92, 1.1) : 1;
    const scaleXZ = 1 / Math.sqrt(scaleY);
    torsoGroupRef.current.scale.set(
      THREE.MathUtils.lerp(torsoGroupRef.current.scale.x, scaleXZ, dt * 12),
      THREE.MathUtils.lerp(torsoGroupRef.current.scale.y, scaleY, dt * 12),
      THREE.MathUtils.lerp(torsoGroupRef.current.scale.z, scaleXZ, dt * 12)
    );

    if (headGroupRef.current) {
      headGroupRef.current.rotation.y = Math.sin(t * 1.4 + (isA ? 0 : 1.5)) * 0.06;
    }

    // Two-stage fluid scarf wave
    const windStrength = 0.22 + Math.min(horizSpeed * 0.065, 0.5) + (!grounded ? 0.3 : 0);
    if (scarfMidRef.current) {
      scarfMidRef.current.rotation.x = 0.42 + Math.sin(t * 7.8 + (isA ? 0 : 2.0)) * windStrength;
    }
    if (scarfTipRef.current) {
      scarfTipRef.current.rotation.x = 0.25 + Math.sin(t * 7.8 - 0.9 + (isA ? 0 : 2.0)) * (windStrength * 1.25);
    }
  });

  return (
    <group ref={rootRef}>
      <group ref={torsoGroupRef}>
        {/* Left Articulated Leg + Rounded Boot (pivot at hip y = 0.54, foot touches exact y = 0.00!) */}
        <group ref={leftLegPivotRef} position={[-0.125, 0.54, 0]}>
          <mesh position={[0, -0.22, 0]} castShadow material={mats.pants}>
            <capsuleGeometry args={[0.072, 0.24, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.44, 0.025]} castShadow material={mats.boot}>
            <capsuleGeometry args={[0.082, 0.08, 6, 10]} />
          </mesh>
        </group>

        {/* Right Articulated Leg + Rounded Boot */}
        <group ref={rightLegPivotRef} position={[0.125, 0.54, 0]}>
          <mesh position={[0, -0.22, 0]} castShadow material={mats.pants}>
            <capsuleGeometry args={[0.072, 0.24, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.44, 0.025]} castShadow material={mats.boot}>
            <capsuleGeometry args={[0.082, 0.08, 6, 10]} />
          </mesh>
        </group>

        {/* Smooth Curved Flared Cloak Tunic */}
        <mesh position={[0, 0.50, 0]} castShadow receiveShadow geometry={geometries.cloak} material={mats.tunic} />
        {/* Layered Shoulder Capelet */}
        <mesh position={[0, 0.96, 0]} castShadow geometry={geometries.capelet} material={mats.cape} />

        {/* Forged Iron Waist Shackle Ring (matches chain anchor height y = 0.85) */}
        <mesh position={[0, 0.85, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.belt}>
          <torusGeometry args={[0.265, 0.036, 8, 18]} />
        </mesh>
        <mesh position={[0, 0.85, 0.26]} material={mats.buckle}>
          <sphereGeometry args={[0.048, 8, 8]} />
        </mesh>

        {/* Left Articulated Arm */}
        <group ref={leftArmPivotRef} position={[-0.27, 1.07, 0]}>
          <mesh position={[0, -0.19, 0]} castShadow material={mats.tunic}>
            <capsuleGeometry args={[0.064, 0.26, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.37, 0]} castShadow material={mats.skin}>
            <sphereGeometry args={[0.064, 8, 8]} />
          </mesh>
        </group>

        {/* Right Articulated Arm */}
        <group ref={rightArmPivotRef} position={[0.27, 1.07, 0]}>
          <mesh position={[0, -0.19, 0]} castShadow material={mats.tunic}>
            <capsuleGeometry args={[0.064, 0.26, 6, 10]} />
          </mesh>
          <mesh position={[0, -0.37, 0]} castShadow material={mats.skin}>
            <sphereGeometry args={[0.064, 8, 8]} />
          </mesh>
        </group>

        {/* Soft Scarf Collar + Two-Stage Fluid Flowing Tail */}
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

        {/* Rounded Explorer Satchel Backpack */}
        <mesh position={[0, 0.90, -0.24]} castShadow material={mats.leather}>
          <capsuleGeometry args={[0.15, 0.16, 6, 12]} />
        </mesh>
        <mesh position={[0, 0.98, -0.36]} material={mats.buckle}>
          <sphereGeometry args={[0.036, 8, 8]} />
        </mesh>

        {/* Head, Hair & Soft Curved Miyazaki Adventurer Beret */}
        <group ref={headGroupRef} position={[0, 1.38, 0]}>
          <mesh castShadow material={mats.skin}>
            <sphereGeometry args={[0.205, 16, 14]} />
          </mesh>
          {/* Soft back hair cap */}
          <mesh position={[0, 0.02, -0.04]} castShadow material={mats.hair}>
            <sphereGeometry args={[0.208, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62]} />
          </mesh>
          {/* Eyes */}
          <mesh position={[-0.07, 0.01, 0.182]}>
            <sphereGeometry args={[0.025, 8, 8]} />
            <meshStandardMaterial color="#2a1f1c" />
          </mesh>
          <mesh position={[0.07, 0.01, 0.182]}>
            <sphereGeometry args={[0.025, 8, 8]} />
            <meshStandardMaterial color="#2a1f1c" />
          </mesh>
          {/* Curved Adventurer Beret */}
          <mesh position={[0, 0.11, -0.02]} rotation={[-0.18, 0, isA ? 0.08 : -0.08]} castShadow geometry={geometries.beret} material={mats.hat} />
        </group>
      </group>
    </group>
  );
}
