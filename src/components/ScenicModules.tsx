import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader, configureTiledTexture } from '../graphics/ghibliMaterials';

const DRACO_PATH = '/draco/';

// Preload all 5 Draco-compressed Phase 2 hero .glb landmarks
useGLTF.preload('/assets/models/floating_island.glb', DRACO_PATH);
useGLTF.preload('/assets/models/ruin_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/pine_tree.glb', DRACO_PATH);
useGLTF.preload('/assets/models/windmill_sail.glb', DRACO_PATH);
useGLTF.preload('/assets/models/temple_altar.glb', DRACO_PATH);

/**
 * Clones a loaded GLTF scene and upgrades all meshes with vertex color support,
 * shadows, and Studio Ghibli golden sunset backlight rim lighting.
 */
function prepareStylizedModel(
  source: THREE.Object3D,
  rimColor = '#ffd080',
  rimStrength = 0.52,
  roughness = 0.82
): THREE.Object3D {
  const clone = source.clone(true);
  clone.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;
      const hasVertexColors = Boolean(node.geometry?.attributes?.color);
      const mat = new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: hasVertexColors,
        roughness,
        metalness: 0.06,
      });
      applyGhibliRimShader(mat, { rimColor, rimStrength, rimPower: 2.5 });
      node.material = mat;
    }
  });
  return clone;
}

export function useScenicMaterialSet() {
  const textures = useTexture({
    grassMap: '/assets/textures/stylized_grass.webp',
    grassNormal: '/assets/textures/stylized_grass_normal.webp',
    stoneMap: '/assets/textures/ruin_stone.webp',
    stoneNormal: '/assets/textures/ruin_stone_normal.webp',
    woodMap: '/assets/textures/bridge_wood.webp',
    woodNormal: '/assets/textures/bridge_wood_normal.webp',
    templeMap: '/assets/textures/temple_gold.webp',
    templeNormal: '/assets/textures/temple_gold_normal.webp',
  });

  return useMemo(() => {
    const makeMat = (
      colorTex: THREE.Texture,
      normalTex: THREE.Texture,
      repX: number,
      repY: number,
      roughness: number,
      metalness: number,
      rimColor: string,
      rimStrength: number,
      normalScaleVal = 0.7
    ) => {
      const map = configureTiledTexture(colorTex, repX, repY, true);
      const normalMap = configureTiledTexture(normalTex, repX, repY, false);
      const mat = new THREE.MeshStandardMaterial({
        map,
        normalMap,
        normalScale: new THREE.Vector2(normalScaleVal, normalScaleVal),
        roughness,
        metalness,
      });
      return applyGhibliRimShader(mat, { rimColor, rimStrength, rimPower: 2.6 });
    };

    const grassTop = makeMat(textures.grassMap, textures.grassNormal, 2, 2, 0.88, 0.02, '#ffe194', 0.42, 0.55);
    const stone = makeMat(textures.stoneMap, textures.stoneNormal, 2, 2, 0.86, 0.04, '#ffca78', 0.48, 0.85);
    const wood = makeMat(textures.woodMap, textures.woodNormal, 1.4, 3.6, 0.82, 0.05, '#ffbe6e', 0.38, 0.75);
    const temple = makeMat(textures.templeMap, textures.templeNormal, 2, 2, 0.45, 0.24, '#ffe999', 0.68, 0.65);

    const movingStone = makeMat(textures.stoneMap, textures.stoneNormal, 1.5, 1.5, 0.68, 0.16, '#8cefff', 0.58, 0.7);
    movingStone.color.set('#d2e8ee');

    const cliffRock = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#786c63', roughness: 0.92, metalness: 0.04 }),
      { rimColor: '#f2b872', rimStrength: 0.42 }
    );

    const goldAccent = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#f2c152',
        emissive: '#d6891a',
        emissiveIntensity: 0.35,
        roughness: 0.32,
        metalness: 0.68,
      }),
      { rimColor: '#fff2b0', rimStrength: 0.75 }
    );

    return { grassTop, stone, wood, temple, movingStone, cliffRock, goldAccent };
  }, [textures]);
}

export function FloatingIslandUnderside({
  width,
  thickness,
  depth,
}: {
  width: number;
  thickness: number;
  depth: number;
}) {
  const { scene } = useGLTF('/assets/models/floating_island.glb', DRACO_PATH);
  const model = useMemo(() => prepareStylizedModel(scene, '#f7be76', 0.48, 0.9), [scene]);
  const sx = width * 0.52;
  const sz = depth * 0.52;
  const sy = Math.max(thickness * 1.15, Math.min(width, depth) * 0.38);

  // RigidBody is centered at y - thickness/2, so top deck slab sits from +thickness/2 down to +thickness/2 - 0.32.
  // Placing floating_island.glb (which strictly hangs from y=0 downward) at +thickness/2 - 0.34 keeps the top 100% clear!
  return <primitive object={model} position={[0, thickness * 0.5 - 0.34, 0]} scale={[sx, sy, sz]} />;
}

export function StylizedPineProp({
  position,
  scale = 1,
  rotationY = 0,
}: {
  position: [number, number, number];
  scale?: number;
  rotationY?: number;
}) {
  const { scene } = useGLTF('/assets/models/pine_tree.glb', DRACO_PATH);
  const model = useMemo(() => prepareStylizedModel(scene, '#ffe28c', 0.56, 0.86), [scene]);

  return (
    <primitive
      object={model}
      position={position}
      rotation={[0, rotationY, 0]}
      scale={[scale, scale, scale]}
    />
  );
}

export function RuinArchProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { scene } = useGLTF('/assets/models/ruin_arch.glb', DRACO_PATH);
  const model = useMemo(() => prepareStylizedModel(scene, '#ffd282', 0.55, 0.88), [scene]);

  return (
    <primitive
      object={model}
      position={position}
      rotation={[0, rotationY, 0]}
      scale={[scale, scale, scale]}
    />
  );
}

export function WindmillTowerProp({
  position,
  rotationY = 0,
  spinSpeed = 0.75,
}: {
  position: [number, number, number];
  rotationY?: number;
  spinSpeed?: number;
}) {
  const { scene } = useGLTF('/assets/models/windmill_sail.glb', DRACO_PATH);
  const sailModel = useMemo(() => prepareStylizedModel(scene, '#ffdf9e', 0.58, 0.78), [scene]);
  const rotorRef = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    if (rotorRef.current) {
      rotorRef.current.rotation.z -= delta * spinSpeed * 1.15;
    }
  });

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Tapered stone-and-timber Ghibli windmill tower (purely scenic outside walk area) */}
      <mesh position={[0, 2.7, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.92, 1.38, 5.4, 8]} />
        <meshStandardMaterial color="#b9aa94" roughness={0.88} />
      </mesh>
      {/* Conical wooden cap roof */}
      <mesh position={[0, 5.95, 0]} castShadow>
        <coneGeometry args={[1.18, 1.35, 8]} />
        <meshStandardMaterial color="#7d472c" roughness={0.82} />
      </mesh>
      {/* Rotating 4-sail canvas rotor */}
      <group ref={rotorRef} position={[0, 4.75, 1.18]}>
        <primitive object={sailModel} scale={[1.12, 1.12, 1.12]} />
      </group>
    </group>
  );
}

export function SummitTempleAltarProp({ position }: { position: [number, number, number] }) {
  const { scene } = useGLTF('/assets/models/temple_altar.glb', DRACO_PATH);
  const model = useMemo(() => prepareStylizedModel(scene, '#fff1a6', 0.72, 0.42), [scene]);
  const crystalRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    if (crystalRef.current) {
      const t = state.clock.elapsedTime;
      crystalRef.current.position.y = 3.15 + Math.sin(t * 2.1) * 0.25;
      crystalRef.current.rotation.y = t * 0.8;
    }
  });

  return (
    <group position={position}>
      <primitive object={model} scale={[1.08, 1.08, 1.08]} />

      {/* Levitating Radiant Sun Crystal inside Altar Gate */}
      <mesh ref={crystalRef} position={[0, 3.15, -1.7]}>
        <octahedronGeometry args={[0.82, 0]} />
        <meshStandardMaterial
          color="#fff7c9"
          emissive="#ffbe3b"
          emissiveIntensity={2.5}
          roughness={0.18}
          metalness={0.2}
        />
      </mesh>

      {/* Skyward Golden Beacon Shaft */}
      <mesh position={[0, 22, -1.7]}>
        <cylinderGeometry args={[0.42, 1.55, 42, 14, 1, true]} />
        <meshBasicMaterial
          color="#ffe07a"
          transparent
          opacity={0.22}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
