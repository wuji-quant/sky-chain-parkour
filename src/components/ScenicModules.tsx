import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { alignObjectToSurface } from '../graphics/alignmentUtils';

const DRACO_PATH = '/draco/';

// Preload all A100 Hunyuan3D-2 Draco+WebP hero landmarks (v2 + v3 modular assets)
useGLTF.preload('/assets/models/floating_island_a.glb', DRACO_PATH);
useGLTF.preload('/assets/models/floating_island_b.glb', DRACO_PATH);
useGLTF.preload('/assets/models/cliff_rock_base.glb', DRACO_PATH);
useGLTF.preload('/assets/models/ruin_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/aqueduct_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/snow_shrine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/stone_pillar.glb', DRACO_PATH);
useGLTF.preload('/assets/models/foliage_bush.glb', DRACO_PATH);
useGLTF.preload('/assets/models/windmill_tower.glb', DRACO_PATH);
useGLTF.preload('/assets/models/bouncy_mushroom.glb', DRACO_PATH);
useGLTF.preload('/assets/models/temple_summit.glb', DRACO_PATH);

/**
 * Enhances any Hunyuan3D-2 textured GLTF scene with max anisotropy, shadows,
 * subtle Ghibli sunset backlight rim-lighting, and strict Box3 grounding alignment.
 */
function prepareHunyuanModel(
  source: THREE.Object3D,
  maxAniso: number,
  alignMode: 'sit-on-top' | 'hang-below',
  targetY: number,
  rimColor = '#ffd285',
  rimStrength = 0.45
): THREE.Object3D {
  const clone = source.clone(true);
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
        mat.roughness = Math.max(0.45, mat.roughness ?? 0.78);
        mat.metalness = Math.min(0.25, mat.metalness ?? 0.08);
        applyGhibliRimShader(mat, { rimColor, rimStrength, rimPower: 2.6 });
        node.material = mat;
      }
    }
  });
  alignObjectToSurface(clone, targetY, alignMode, true);
  return clone;
}

function setupPBRTex(
  tex: THREE.Texture,
  repX: number,
  repY: number,
  aniso: number,
  isColor: boolean,
  useChannel0 = false
): THREE.Texture {
  const t = tex.clone();
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repX, repY);
  t.anisotropy = aniso;
  t.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (useChannel0) {
    t.channel = 0; // Sample standard UV0 so AO works natively on every mesh without duplicate uv2!
  }
  t.needsUpdate = true;
  return t;
}

/**
 * Full 4-Map Seamless 1K PBR Material Suite (Albedo + Normal + Roughness + AO)
 * with hardware maxAnisotropy & warm Studio Ghibli sunset rim-lighting.
 */
export function useScenicMaterialSet() {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const t = useTexture({
    grassA: '/assets/textures/grass_meadow_albedo.webp',
    grassN: '/assets/textures/grass_meadow_normal.webp',
    grassR: '/assets/textures/grass_meadow_roughness.webp',
    grassO: '/assets/textures/grass_meadow_ao.webp',

    cliffA: '/assets/textures/cliff_rock_albedo.webp',
    cliffN: '/assets/textures/cliff_rock_normal.webp',
    cliffR: '/assets/textures/cliff_rock_roughness.webp',
    cliffO: '/assets/textures/cliff_rock_ao.webp',

    stoneA: '/assets/textures/ruin_stone_albedo.webp',
    stoneN: '/assets/textures/ruin_stone_normal.webp',
    stoneR: '/assets/textures/ruin_stone_roughness.webp',
    stoneO: '/assets/textures/ruin_stone_ao.webp',

    woodA: '/assets/textures/timber_wood_albedo.webp',
    woodN: '/assets/textures/timber_wood_normal.webp',
    woodR: '/assets/textures/timber_wood_roughness.webp',
    woodO: '/assets/textures/timber_wood_ao.webp',

    templeA: '/assets/textures/temple_marble_gold_albedo.webp',
    templeN: '/assets/textures/temple_marble_gold_normal.webp',
    templeR: '/assets/textures/temple_marble_gold_roughness.webp',
    templeO: '/assets/textures/temple_marble_gold_ao.webp',

    aqA: '/assets/textures/aqueduct_moss_stone_albedo.webp',
    aqN: '/assets/textures/aqueduct_moss_stone_normal.webp',
    aqR: '/assets/textures/aqueduct_moss_stone_roughness.webp',
    aqO: '/assets/textures/aqueduct_moss_stone_ao.webp',

    basaltA: '/assets/textures/basalt_pillar_albedo.webp',
    basaltN: '/assets/textures/basalt_pillar_normal.webp',
    basaltR: '/assets/textures/basalt_pillar_roughness.webp',
    basaltO: '/assets/textures/basalt_pillar_ao.webp',

    snowA: '/assets/textures/snow_alpine_albedo.webp',
    snowN: '/assets/textures/snow_alpine_normal.webp',
    snowR: '/assets/textures/snow_alpine_roughness.webp',
    snowO: '/assets/textures/snow_alpine_ao.webp',
  });

  return useMemo(() => {
    const buildSuite = (
      a: THREE.Texture,
      n: THREE.Texture,
      r: THREE.Texture,
      ao: THREE.Texture,
      repX: number,
      repY: number,
      normScale: number,
      roughMult: number,
      metal: number,
      rimColor: string,
      rimStr: number
    ) => {
      const mat = new THREE.MeshStandardMaterial({
        map: setupPBRTex(a, repX, repY, maxAniso, true),
        normalMap: setupPBRTex(n, repX, repY, maxAniso, false),
        normalScale: new THREE.Vector2(normScale, normScale),
        roughnessMap: setupPBRTex(r, repX, repY, maxAniso, false),
        roughness: roughMult,
        aoMap: setupPBRTex(ao, repX, repY, maxAniso, false, true),
        aoMapIntensity: 0.72,
        metalness: metal,
      });
      return applyGhibliRimShader(mat, { rimColor, rimStrength: rimStr, rimPower: 2.6 });
    };

    const grassTop = buildSuite(t.grassA, t.grassN, t.grassR, t.grassO, 2.2, 2.2, 0.85, 0.92, 0.02, '#ffe59c', 0.36);
    const cliffRock = buildSuite(t.cliffA, t.cliffN, t.cliffR, t.cliffO, 1.8, 1.8, 1.15, 0.94, 0.04, '#f5ba74', 0.42);
    const stone = buildSuite(t.stoneA, t.stoneN, t.stoneR, t.stoneO, 2.0, 2.0, 1.1, 0.9, 0.05, '#ffd080', 0.44);
    const wood = buildSuite(t.woodA, t.woodN, t.woodR, t.woodO, 1.2, 3.2, 1.0, 0.86, 0.06, '#ffc676', 0.36);
    const temple = buildSuite(t.templeA, t.templeN, t.templeR, t.templeO, 2.0, 2.0, 0.95, 0.62, 0.22, '#ffec9e', 0.58);

    const movingStone = buildSuite(t.stoneA, t.stoneN, t.stoneR, t.stoneO, 1.5, 1.5, 1.0, 0.78, 0.14, '#8cefff', 0.54);
    movingStone.color.set('#d2edf5');

    // Dedicated A100 Seamless 4-Map Biome PBR Material Suites!
    const aqueductStone = buildSuite(t.aqA, t.aqN, t.aqR, t.aqO, 1.8, 1.8, 1.15, 0.9, 0.04, '#9be8d8', 0.44);
    const basaltStone = buildSuite(t.basaltA, t.basaltN, t.basaltR, t.basaltO, 1.7, 1.7, 1.25, 0.92, 0.08, '#f0a67d', 0.48);
    const snowTop = buildSuite(t.snowA, t.snowN, t.snowR, t.snowO, 1.8, 1.8, 0.72, 0.76, 0.05, '#dff4ff', 0.64);

    const hempRope = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#b89463',
        roughness: 0.94,
        metalness: 0.02,
      }),
      { rimColor: '#ffe0a8', rimStrength: 0.34 }
    );

    const goldAccent = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#f2c356',
        emissive: '#cc821a',
        emissiveIntensity: 0.32,
        roughness: 0.3,
        metalness: 0.72,
      }),
      { rimColor: '#fff2b0', rimStrength: 0.7 }
    );

    const ironDark = new THREE.MeshStandardMaterial({
      color: '#3c4048',
      roughness: 0.38,
      metalness: 0.82,
    });

    return {
      grassTop,
      cliffRock,
      stone,
      aqueductStone,
      basaltStone,
      snowTop,
      wood,
      hempRope,
      temple,
      movingStone,
      goldAccent,
      ironDark,
    };
  }, [t, maxAniso]);
}

/**
 * Organic Hunyuan3D-2 sculpted floating cliff underside (`floating_island_a` / `floating_island_b` / `cliff_rock_base`).
 * Strictly Box3-aligned `hang-below` so max.y sits cleanly below the walkable PBR deck (zero protrusion!).
 */
export function FloatingIslandUnderside({
  width,
  thickness,
  depth,
  variant = 'a',
}: {
  width: number;
  thickness: number;
  depth: number;
  variant?: 'a' | 'b' | 'basalt';
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const url =
    variant === 'basalt'
      ? '/assets/models/cliff_rock_base.glb'
      : variant === 'b'
        ? '/assets/models/floating_island_b.glb'
        : '/assets/models/floating_island_a.glb';
  const { scene } = useGLTF(url, DRACO_PATH);

  const model = useMemo(() => {
    const rimCol = variant === 'basalt' ? '#d4b4f0' : '#f7be76';
    const m = prepareHunyuanModel(scene, maxAniso, 'hang-below', 0, rimCol, 0.46);
    if (variant === 'basalt') {
      // Measure native Box3 so cliff_rock_base fits every compact island width cleanly and
      // its top rim stays strictly beneath the walkable 0.38m deck (zero protrusion!).
      const box = new THREE.Box3().setFromObject(m);
      const sz = new THREE.Vector3();
      box.getSize(sz);
      const sx = (width * 1.12) / Math.max(sz.x, 0.1);
      const szScale = (depth * 1.12) / Math.max(sz.z, 0.1);
      const targetH = Math.max(thickness * 1.15, Math.min(width, depth) * 0.72);
      const sy = targetH / Math.max(sz.y, 0.1);
      m.scale.set(sx, sy, szScale);
      alignObjectToSurface(m, thickness * 0.5 - 0.36, 'hang-below', true);
    } else {
      const sx = width * 0.58;
      const sz = depth * 0.58;
      const sy = Math.max(thickness * 0.88, Math.min(width, depth) * 0.46);
      m.scale.set(sx, sy, sz);
      alignObjectToSurface(m, thickness * 0.5 - 0.34, 'hang-below', true);
    }
    return m;
  }, [scene, maxAniso, width, thickness, depth, variant]);

  return <primitive object={model} />;
}

/**
 * Hunyuan3D-2 carved single ancient rune stone pillar (`stone_pillar.glb`, 14,000 tris),
 * Box3 aligned strictly `hang-below` flush beneath the walkable top stepping cap!
 */
export function StonePillarColumnProp({
  diameter,
  height,
  rotationY = 0,
}: {
  diameter: number;
  height: number;
  rotationY?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/stone_pillar.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'hang-below', 0, '#ffd494', 0.48);
    // Fit exact target pillar diameter & height cleanly beneath y = -0.12
    const box = new THREE.Box3().setFromObject(m);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    const sx = (diameter * 0.92) / Math.max(sz.x, 0.1);
    const szScale = (diameter * 0.92) / Math.max(sz.z, 0.1);
    const sy = height / Math.max(sz.y, 0.1);
    m.scale.set(sx, sy, szScale);
    alignObjectToSurface(m, -0.1, 'hang-below', true);
    return m;
  }, [scene, maxAniso, diameter, height]);

  return (
    <group rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 ancient mossy aqueduct archway landmark (`aqueduct_arch.glb`, 16,000 tris).
 */
export function AqueductArchProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/aqueduct_arch.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#9be8d8', 0.5);
    m.scale.setScalar(scale);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 frosted alpine snow-covered stone shrine landmark (`snow_shrine.glb`, 14,000 tris).
 */
export function SnowShrineProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/snow_shrine.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#d6f0ff', 0.58);
    m.scale.setScalar(scale);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 stylized mossy Ghibli flowering bush cluster (`foliage_bush.glb`, 14,000 tris).
 */
export function FoliageBushProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/foliage_bush.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#ffe896', 0.54);
    m.scale.setScalar(scale);
    alignObjectToSurface(m, -0.04, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 carved weathered stone archway (`ruin_arch.glb`, 16,000 tris), strictly Box3 grounded at y=0.
 */
export function RuinArchProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/ruin_arch.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#ffd485', 0.5);
    m.scale.setScalar(scale);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 rustic sky windmill tower (`windmill_tower.glb`, 16,000 tris), strictly Box3 grounded at y=0.
 */
export function WindmillTowerProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/windmill_tower.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#ffdf9e', 0.52);
    m.scale.setScalar(scale);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 giant glowing bouncy forest mushroom (`bouncy_mushroom.glb`, 10,000 tris)
 * with springy squash-and-stretch feedback whenever a player launches off it.
 */
export function BouncyMushroomProp({
  position,
  lastBounceTimeGetter,
}: {
  position: [number, number, number];
  lastBounceTimeGetter: () => number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/bouncy_mushroom.glb', DRACO_PATH);
  const animRef = useRef<THREE.Group>(null);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#ffbc7a', 0.6);
    m.scale.setScalar(1.35);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso]);

  useFrame((state) => {
    if (!animRef.current) return;
    const elapsedSince = state.clock.elapsedTime - lastBounceTimeGetter();
    if (elapsedSince >= 0 && elapsedSince < 0.65) {
      const spring = Math.sin(elapsedSince * 22) * Math.exp(-elapsedSince * 5.2) * 0.34;
      animRef.current.scale.set(1 - spring * 0.65, 1 + spring, 1 - spring * 0.65);
    } else {
      const idleBreath = Math.sin(state.clock.elapsedTime * 2.4) * 0.03;
      animRef.current.scale.set(1 - idleBreath * 0.4, 1 + idleBreath, 1 - idleBreath * 0.4);
    }
  });

  return (
    <group position={position}>
      <group ref={animRef}>
        <primitive object={model} />
      </group>
      {/* Subtle glowing spore ring around base signaling jump pad */}
      <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.65, 0.07, 8, 24]} />
        <meshStandardMaterial color="#ffe5a3" emissive="#ff9138" emissiveIntensity={1.6} />
      </mesh>
    </group>
  );
}

/**
 * Hunyuan3D-2 Grand Golden Cloud-Peak Temple Summit Sanctuary (`temple_summit.glb`, 22,000 tris)
 * crowned with a radiant levitating sun crystal & skyward golden light beacon.
 */
export function SummitTempleAltarProp({ position }: { position: [number, number, number] }) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/temple_summit.glb', DRACO_PATH);
  const crystalRef = useRef<THREE.Mesh>(null);

  const model = useMemo(() => {
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#fff1a6', 0.66);
    m.scale.setScalar(0.92);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso]);

  useFrame((state) => {
    if (crystalRef.current) {
      const t = state.clock.elapsedTime;
      crystalRef.current.position.y = 3.0 + Math.sin(t * 2.1) * 0.25;
      crystalRef.current.rotation.y = t * 0.85;
    }
  });

  return (
    <group position={position}>
      {/* Positioned cleanly back so the full upturned temple roof & sun-ring crest frame inside default camera */}
      <group position={[0, 0, -3.4]}>
        <primitive object={model} />
      </group>

      {/* Levitating Radiant Sun Crystal */}
      <mesh ref={crystalRef} position={[0, 3.0, -0.4]}>
        <octahedronGeometry args={[0.74, 0]} />
        <meshStandardMaterial
          color="#fff7c9"
          emissive="#ffbe3b"
          emissiveIntensity={2.6}
          roughness={0.18}
          metalness={0.22}
        />
      </mesh>

      {/* Skyward Golden Beacon Shaft */}
      <mesh position={[0, 24, -3.4]}>
        <cylinderGeometry args={[0.45, 1.65, 46, 16, 1, true]} />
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

export interface PinePlacement {
  position: [number, number, number];
  scale: number;
  rotationY: number;
}

const _dummy = new THREE.Object3D();

/**
 * InstancedMesh renderer for stylized organic single-trunk Ghibli alpine pines (1 draw call!).
 * Uses smooth curved bark trunk + organically displaced multi-tier needle puffs colored with
 * warm sunlit-top / deep-pine-underside shading & Ghibli rim shader so every tree sits cleanly
 * inside island rims with ZERO multi-tree overhang or floating trunks.
 */
export function InstancedPineForest({ placements }: { placements: PinePlacement[] }) {
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const canopyRef = useRef<THREE.InstancedMesh>(null);

  const { trunkGeom, canopyGeom, trunkMat, canopyMat } = useMemo(() => {
    // Smooth tapered organic trunk grounded strictly at y = 0
    const tPts = [
      new THREE.Vector2(0.28, 0.0),
      new THREE.Vector2(0.20, 0.35),
      new THREE.Vector2(0.15, 1.25),
      new THREE.Vector2(0.09, 2.35),
      new THREE.Vector2(0.03, 3.1),
    ];
    const tGeom = new THREE.LatheGeometry(tPts, 9);
    tGeom.computeVertexNormals();

    // Sculpted multi-tier asymmetric Ghibli pine boughs merged cleanly into one crisp BufferGeometry
    const tierConfigs = [
      { y: 1.75, r: 1.22, h: 1.45, tiltX: 0.05, tiltZ: -0.04, lo: '#245937', hi: '#66ad53' },
      { y: 2.58, r: 0.98, h: 1.32, tiltX: -0.04, tiltZ: 0.06, lo: '#2b673c', hi: '#78bf5a' },
      { y: 3.34, r: 0.72, h: 1.18, tiltX: 0.04, tiltZ: -0.03, lo: '#357845', hi: '#8ad164' },
      { y: 4.02, r: 0.44, h: 0.96, tiltX: -0.02, tiltZ: 0.02, lo: '#448c4d', hi: '#a6e070' },
    ];

    const parts: THREE.BufferGeometry[] = [];
    for (let idx = 0; idx < tierConfigs.length; idx++) {
      const cfg = tierConfigs[idx];
      const cone = new THREE.ConeGeometry(cfg.r, cfg.h, 11, 2).toNonIndexed();
      const pos = cone.attributes.position;
      const cLo = new THREE.Color(cfg.lo);
      const cHi = new THREE.Color(cfg.hi);
      const tmp = new THREE.Color();
      const cols = new Float32Array(pos.count * 3);

      for (let i = 0; i < pos.count; i++) {
        let vx = pos.getX(i);
        const vy = pos.getY(i);
        let vz = pos.getZ(i);
        const ang = Math.atan2(vz, vx);
        // Organic scalloped pine bough skirt + soft rounded silhouette
        const normY = (vy + cfg.h * 0.5) / cfg.h;
        const bulge = 1.0 + Math.sin(normY * Math.PI) * 0.14;
        const scallop = 1.0 + (1.0 - normY) * 0.13 * Math.sin(ang * 5.0 + idx * 1.7);
        vx *= bulge * scallop;
        vz *= bulge * scallop;
        pos.setXYZ(i, vx, vy, vz);

        tmp.copy(cLo).lerp(cHi, THREE.MathUtils.clamp(normY * 1.05, 0, 1));
        cols[i * 3] = tmp.r;
        cols[i * 3 + 1] = tmp.g;
        cols[i * 3 + 2] = tmp.b;
      }
      cone.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      cone.rotateX(cfg.tiltX);
      cone.rotateZ(cfg.tiltZ);
      cone.translate(0, cfg.y, 0);
      cone.computeVertexNormals();
      parts.push(cone);
    }

    let totalVerts = 0;
    for (const p of parts) totalVerts += p.attributes.position.count;
    const mPos = new Float32Array(totalVerts * 3);
    const mNorm = new Float32Array(totalVerts * 3);
    const mCol = new Float32Array(totalVerts * 3);
    let off = 0;
    for (const p of parts) {
      const n = p.attributes.position.count;
      mPos.set(p.attributes.position.array as Float32Array, off * 3);
      mNorm.set(p.attributes.normal.array as Float32Array, off * 3);
      mCol.set(p.attributes.color.array as Float32Array, off * 3);
      off += n;
    }
    const mergedCanopy = new THREE.BufferGeometry();
    mergedCanopy.setAttribute('position', new THREE.BufferAttribute(mPos, 3));
    mergedCanopy.setAttribute('normal', new THREE.BufferAttribute(mNorm, 3));
    mergedCanopy.setAttribute('color', new THREE.BufferAttribute(mCol, 3));

    const tMat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#6b4a33', roughness: 0.9 }),
      { rimColor: '#f5be78', rimStrength: 0.32 }
    );
    const cMat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.82 }),
      { rimColor: '#ffe48f', rimStrength: 0.56, rimPower: 2.4 }
    );

    return { trunkGeom: tGeom, canopyGeom: mergedCanopy, trunkMat: tMat, canopyMat: cMat };
  }, []);

  useEffect(() => {
    const tInst = trunkRef.current;
    const cInst = canopyRef.current;
    if (!tInst || !cInst) return;
    placements.forEach((p, idx) => {
      _dummy.position.set(p.position[0], p.position[1], p.position[2]);
      _dummy.rotation.set(0, p.rotationY, 0);
      _dummy.scale.setScalar(p.scale);
      _dummy.updateMatrix();
      tInst.setMatrixAt(idx, _dummy.matrix);
      cInst.setMatrixAt(idx, _dummy.matrix);
    });
    tInst.instanceMatrix.needsUpdate = true;
    cInst.instanceMatrix.needsUpdate = true;
  }, [placements]);

  if (placements.length === 0) return null;

  return (
    <group name="instanced-pine-forest">
      <instancedMesh ref={trunkRef} args={[trunkGeom, trunkMat, placements.length]} castShadow receiveShadow frustumCulled={false} />
      <instancedMesh ref={canopyRef} args={[canopyGeom, canopyMat, placements.length]} castShadow receiveShadow frustumCulled={false} />
    </group>
  );
}
