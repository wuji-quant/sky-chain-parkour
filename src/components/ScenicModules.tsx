import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader, type GhibliRimOptions } from '../graphics/ghibliMaterials';

const DRACO_PATH = '/draco/';

// Preload ALL 18 Pure Handcrafted bpy + Cycles GPU Baked v11 Draco+WebP GLBs (ZERO AI Models!)
useGLTF.preload('/assets/models/v11_sky_island_base.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_stone_arch_bridge.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_carved_stone_beam.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_cantilever_stone_stairs.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_rune_boost_ramp.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_carved_pillar.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_crumble_rune_slab.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_lotus_bounce_dais.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_checkpoint_shrine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_sky_torii_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_aqueduct_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_alpine_shrine_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_celestial_ruin_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_summit_sky_temple.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_sky_tree_jade.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_sky_tree_ginkgo.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_sky_tree_alpine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v11_sky_bush.glb', DRACO_PATH);

export interface ExtractedV11Mesh {
  geom: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
  size: THREE.Vector3;
  min: THREE.Vector3;
  max: THREE.Vector3;
}

const _extractedV11Cache = new Map<string, ExtractedV11Mesh>();
const _sharedV11MatCache = new Map<string, THREE.MeshStandardMaterial>();

function configureV11BakedPBR(
  mat: THREE.MeshStandardMaterial,
  maxAniso: number,
  rimColor: string,
  rimStrength: number,
  extraOpts: GhibliRimOptions = {}
) {
  if (mat.map) {
    mat.map.anisotropy = maxAniso;
    mat.map.colorSpace = THREE.SRGBColorSpace;
  }
  if (mat.normalMap) {
    mat.normalMap.anisotropy = maxAniso;
    mat.normalScale.set(1.0, 1.0);
  }
  if (mat.roughnessMap) {
    mat.roughnessMap.anisotropy = maxAniso;
    // Packed ORM Green channel carries exact calibrated stone/bronze roughness -> keep factor 1.0!
    mat.roughness = 1.0;
  }
  if (mat.metalnessMap) {
    mat.metalnessMap.anisotropy = maxAniso;
    // Packed ORM Blue channel carries exact 0.0 stone / 0.80 gilded bronze metallic -> keep factor 1.0!
    mat.metalness = 1.0;
  }
  if (mat.aoMap) {
    mat.aoMap.anisotropy = maxAniso;
    mat.aoMapIntensity = 0.82;
  }
  if (mat.emissiveMap) {
    mat.emissiveMap.anisotropy = maxAniso;
    mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    mat.emissive.set('#ffffff');
    mat.emissiveIntensity = 1.75;
  }

  applyGhibliRimShader(mat, {
    rimColor,
    rimStrength,
    rimPower: 2.65,
    edgeHighlight: extraOpts.edgeHighlight ?? 0.14,
    windSwayAmp: extraOpts.windSwayAmp ?? 0,
    foliageSss: extraOpts.foliageSss ?? 0,
    foliageSssColor: extraOpts.foliageSssColor,
  });
}

/**
 * Extracts a single-material Cycles-baked v11 GLB mesh preserving its EXACT Blender-authored
 * Y=0 anchor (flat walkable top at Y=0.000 or seated base at Y=0.000 -> ZERO alignment drift!).
 * Every v11 asset compiles to ONE single InstancedMesh draw call!
 */
export function useExtractedV11Mesh(
  url: string,
  rimColor = '#ffedc4',
  rimStrength = 0.40,
  extraOpts: GhibliRimOptions = {}
): ExtractedV11Mesh | null {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF(url, DRACO_PATH);

  const optsKey = `${extraOpts.edgeHighlight ?? 'd'}|${extraOpts.windSwayAmp ?? 0}|${extraOpts.foliageSss ?? 0}|${extraOpts.foliageSssColor ?? ''}`;

  return useMemo(() => {
    const cacheKey = `v11|${url}|${rimColor}|${rimStrength}|${optsKey}`;
    const cached = _extractedV11Cache.get(cacheKey);
    if (cached) return cached;

    let foundMesh: THREE.Mesh | null = null;
    scene.updateMatrixWorld(true);
    scene.traverse((node) => {
      if (!foundMesh && node instanceof THREE.Mesh && node.geometry) {
        foundMesh = node;
      }
    });
    if (!foundMesh) return null;

    const mesh = foundMesh as THREE.Mesh;
    const geom = mesh.geometry.clone();
    geom.applyMatrix4(mesh.matrixWorld);
    // Ensure uv1 exists for glTF occlusionTexture if Three.js checks uv2/uv1
    if (geom.attributes.uv && !geom.attributes.uv1) {
      geom.setAttribute('uv1', geom.attributes.uv);
    }
    geom.computeBoundingBox();
    const bb = geom.boundingBox!;
    const size = new THREE.Vector3();
    bb.getSize(size);

    const orig = mesh.material as THREE.MeshStandardMaterial | undefined;
    const mat =
      orig && orig.isMeshStandardMaterial
        ? orig.clone()
        : new THREE.MeshStandardMaterial({ color: '#ddd1ba', roughness: 0.82 });
    configureV11BakedPBR(mat, maxAniso, rimColor, rimStrength, extraOpts);

    const entry: ExtractedV11Mesh = {
      geom,
      mat,
      size,
      min: bb.min.clone(),
      max: bb.max.clone(),
    };
    _extractedV11Cache.set(cacheKey, entry);
    return entry;
  }, [scene, url, maxAniso, rimColor, rimStrength, optsKey]);
}

/**
 * Prepares a Cycles-baked v11 GLB scene preserving its exact Blender-authored origin `(0, 0, 0)`
 * and sharing Zelda Toon-PBR materials globally across instances (zero duplicate shader compiles!).
 */
export function useV11PreparedScene(
  url: string,
  cacheTag: string,
  rimColor = '#ffedc4',
  rimStrength = 0.42
): THREE.Object3D {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF(url, DRACO_PATH);

  return useMemo(() => {
    const clone = scene.clone(true);
    let meshIdx = 0;
    clone.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.geometry?.attributes?.uv && !node.geometry.attributes.uv1) {
          node.geometry.setAttribute('uv1', node.geometry.attributes.uv);
        }
        const orig = node.material as THREE.MeshStandardMaterial | undefined;
        if (orig && orig.isMeshStandardMaterial) {
          const key = `v11_${cacheTag}_${orig.name || meshIdx++}`;
          let mat = _sharedV11MatCache.get(key);
          if (!mat) {
            mat = orig.clone();
            configureV11BakedPBR(mat, maxAniso, rimColor, rimStrength);
            _sharedV11MatCache.set(key, mat);
          }
          node.material = mat;
        }
      }
    });
    return clone;
  }, [scene, cacheTag, maxAniso, rimColor, rimStrength]);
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
    t.channel = 0;
  }
  t.needsUpdate = true;
  return t;
}

let _sharedScenicMats: {
  grassTop: THREE.MeshStandardMaterial;
  grassAlbedoTex: THREE.Texture;
  cliffRock: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  aqueductStone: THREE.MeshStandardMaterial;
  basaltStone: THREE.MeshStandardMaterial;
  snowTop: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  hempRope: THREE.MeshStandardMaterial;
  temple: THREE.MeshStandardMaterial;
  movingStone: THREE.MeshStandardMaterial;
  goldAccent: THREE.MeshStandardMaterial;
  ironDark: THREE.MeshStandardMaterial;
  autumnStone: THREE.MeshStandardMaterial;
} | null = null;

/**
 * v11 Unified Zelda Sky-Island × Ghibli Seamless Cycles-Baked PBR Material Suite (ZERO AI Textures!):
 * Strictly locked palette harmony across all 6 core biomes & Endless Ascent (0m -> 1500m+):
 * Warm weathered ivory sandstone + brushed antique gilded bronze + botanical jade & autumn gold.
 */
export function useScenicMaterialSet() {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const t = useTexture({
    grassA: '/assets/textures/v11_jade_meadow_albedo.webp',
    grassN: '/assets/textures/v11_jade_meadow_normal.webp',
    grassR: '/assets/textures/v11_jade_meadow_roughness.webp',
    grassO: '/assets/textures/v11_jade_meadow_ao.webp',

    ivoryA: '/assets/textures/v11_ivory_stone_albedo.webp',
    ivoryN: '/assets/textures/v11_ivory_stone_normal.webp',
    ivoryR: '/assets/textures/v11_ivory_stone_roughness.webp',
    ivoryO: '/assets/textures/v11_ivory_stone_ao.webp',

    autumnA: '/assets/textures/v11_autumn_gold_stone_albedo.webp',
    autumnN: '/assets/textures/v11_autumn_gold_stone_normal.webp',
    autumnR: '/assets/textures/v11_autumn_gold_stone_roughness.webp',
    autumnO: '/assets/textures/v11_autumn_gold_stone_ao.webp',

    alpineA: '/assets/textures/v11_alpine_ivory_albedo.webp',
    alpineN: '/assets/textures/v11_alpine_ivory_normal.webp',
    alpineR: '/assets/textures/v11_alpine_ivory_roughness.webp',
    alpineO: '/assets/textures/v11_alpine_ivory_ao.webp',

    bronzeA: '/assets/textures/v11_gilded_bronze_albedo.webp',
    bronzeN: '/assets/textures/v11_gilded_bronze_normal.webp',
    bronzeR: '/assets/textures/v11_gilded_bronze_roughness.webp',
    bronzeO: '/assets/textures/v11_gilded_bronze_ao.webp',

    woodA: '/assets/textures/v11_aged_cedar_albedo.webp',
    woodN: '/assets/textures/v11_aged_cedar_normal.webp',
    woodR: '/assets/textures/v11_aged_cedar_roughness.webp',
    woodO: '/assets/textures/v11_aged_cedar_ao.webp',

    templeA: '/assets/textures/v11_celestial_marble_albedo.webp',
    templeN: '/assets/textures/v11_celestial_marble_normal.webp',
    templeR: '/assets/textures/v11_celestial_marble_roughness.webp',
    templeO: '/assets/textures/v11_celestial_marble_ao.webp',
  });

  return useMemo(() => {
    if (_sharedScenicMats) return _sharedScenicMats;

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
      rimStr: number,
      triplanarScale = 0,
      meadowGroundBlend = false,
      tintHex?: string,
      edgeHighlight = 0.14
    ) => {
      const mat = new THREE.MeshStandardMaterial({
        color: tintHex ?? '#ffffff',
        map: setupPBRTex(a, repX, repY, maxAniso, true),
        normalMap: setupPBRTex(n, repX, repY, maxAniso, false),
        normalScale: new THREE.Vector2(normScale, normScale),
        roughnessMap: setupPBRTex(r, repX, repY, maxAniso, false),
        roughness: roughMult,
        aoMap: setupPBRTex(ao, repX, repY, maxAniso, false, true),
        aoMapIntensity: 0.82,
        metalness: metal,
      });
      return applyGhibliRimShader(mat, {
        rimColor,
        rimStrength: rimStr,
        rimPower: 2.55,
        triplanarScale,
        meadowGroundBlend,
        edgeHighlight,
      });
    };

    const grassAlbedoTex = setupPBRTex(t.grassA, 1, 1, maxAniso, true);
    const grassTop = buildSuite(
      t.grassA,
      t.grassN,
      t.grassR,
      t.grassO,
      2.0,
      2.0,
      0.82,
      0.90,
      0.02,
      '#fff0c6',
      0.30,
      0.25,
      true,
      '#ffffff',
      0.07
    );

    const stone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.6, 1.6, 1.05, 0.86, 0.04, '#ffedc4', 0.40, 0.24, false, '#ffffff', 0.16);
    const autumnStone = buildSuite(t.autumnA, t.autumnN, t.autumnR, t.autumnO, 1.5, 1.5, 1.05, 0.86, 0.04, '#ffe2a6', 0.38, 0.24, false, '#ffffff', 0.15);
    const cliffRock = buildSuite(t.autumnA, t.autumnN, t.autumnR, t.autumnO, 1.4, 1.4, 1.10, 0.88, 0.04, '#ffe2a8', 0.36, 0.22, false, '#e8dfd0', 0.15);
    const aqueductStone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.5, 1.5, 1.05, 0.82, 0.05, '#d8f0e4', 0.38, 0.24, false, '#e9efe8', 0.16);
    const basaltStone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.6, 1.6, 1.08, 0.84, 0.06, '#ffe4ba', 0.40, 0.24, false, '#d8d0c2', 0.17);
    const snowTop = buildSuite(t.alpineA, t.alpineN, t.alpineR, t.alpineO, 1.6, 1.6, 0.90, 0.72, 0.04, '#eef4ff', 0.42, 0.24, false, '#f6f5f0', 0.14);
    const wood = buildSuite(t.woodA, t.woodN, t.woodR, t.woodO, 1.0, 1.0, 1.08, 0.84, 0.04, '#ffdaa2', 0.34, 0, false, '#f0e2ce', 0.11);
    const temple = buildSuite(t.templeA, t.templeN, t.templeR, t.templeO, 1.8, 1.8, 0.92, 0.56, 0.18, '#fff0b8', 0.48, 0, false, '#fff9ef', 0.18);
    const movingStone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.4, 1.4, 1.05, 0.78, 0.10, '#ffe9ae', 0.44, 0.24, false, '#f2e8d6', 0.16);

    const goldAccent = buildSuite(
      t.bronzeA,
      t.bronzeN,
      t.bronzeR,
      t.bronzeO,
      1.2,
      1.2,
      1.0,
      0.40,
      0.74,
      '#fff0b6',
      0.54,
      0,
      false,
      '#f2d282',
      0.20
    );

    const hempRope = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#c4a678',
        roughness: 0.92,
        metalness: 0.02,
      }),
      { rimColor: '#ffe6b8', rimStrength: 0.28, edgeHighlight: 0.07 }
    );

    const ironDark = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#5a5c52',
        roughness: 0.46,
        metalness: 0.72,
      }),
      { rimColor: '#e8d4a0', rimStrength: 0.30, edgeHighlight: 0.16 }
    );

    _sharedScenicMats = {
      grassTop,
      grassAlbedoTex,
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
      autumnStone,
    };
    return _sharedScenicMats;
  }, [t, maxAniso]);
}

let _lanternShadowMat: THREE.MeshBasicMaterial | null = null;
function getLanternShadowMat() {
  if (_lanternShadowMat) return _lanternShadowMat;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 8, 32, 32, 30);
  grad.addColorStop(0, 'rgba(18, 26, 46, 0.62)');
  grad.addColorStop(0.6, 'rgba(18, 26, 46, 0.24)');
  grad.addColorStop(1, 'rgba(18, 26, 46, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  _lanternShadowMat = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(c),
    transparent: true,
    depthWrite: false,
  });
  return _lanternShadowMat;
}

/**
 * v11 Handcrafted Ivory-Stone & Gilded-Bronze Checkpoint Shrine (`v11_checkpoint_shrine.glb`).
 */
export function CheckpointLanternProp({
  position = [0, 0, 0],
  active = false,
  scale = 0.72,
  chunkActive = true,
}: {
  position?: [number, number, number];
  active?: boolean;
  scale?: number;
  chunkActive?: boolean;
}) {
  const shrineModel = useV11PreparedScene('/assets/models/v11_checkpoint_shrine.glb', 'checkpoint_shrine', '#ffedc4', 0.44);
  const crystalRef = useRef<THREE.Mesh>(null);
  const groundShadowMat = useMemo(() => getLanternShadowMat(), []);

  useFrame((state) => {
    if (!chunkActive || !crystalRef.current) return;
    const t = state.clock.elapsedTime;
    crystalRef.current.position.y = 1.88 * scale + Math.sin(t * 2.4) * 0.07;
    crystalRef.current.rotation.y = t * 1.3;
  });

  return (
    <group position={position}>
      <mesh position={[0, 0.022, 0]} rotation={[-Math.PI / 2, 0, 0]} material={groundShadowMat}>
        <planeGeometry args={[2.5 * scale, 2.5 * scale]} />
      </mesh>
      <primitive object={shrineModel} scale={scale} />
      <mesh ref={crystalRef} position={[0, 1.88 * scale, 0]}>
        <octahedronGeometry args={[0.21 * scale, 0]} />
        <meshStandardMaterial
          color={active ? '#c8ffe8' : '#ffe4a3'}
          emissive={active ? '#3be6a8' : '#eba438'}
          emissiveIntensity={active ? 2.1 : 1.35}
          roughness={0.18}
        />
      </mesh>
    </group>
  );
}

export function AqueductArchProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const model = useV11PreparedScene('/assets/models/v11_aqueduct_arch.glb', 'aqueduct_arch', '#d8f0e4', 0.40);
  return (
    <group position={position} rotation={[0, rotationY, 0]} scale={scale}>
      <primitive object={model} />
    </group>
  );
}

export function SnowShrineProp({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const model = useV11PreparedScene('/assets/models/v11_alpine_shrine_arch.glb', 'alpine_shrine_arch', '#eef4ff', 0.42);
  return (
    <group position={position} rotation={[0, rotationY, 0]} scale={scale}>
      <primitive object={model} />
    </group>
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
  const model = useV11PreparedScene('/assets/models/v11_sky_torii_arch.glb', 'sky_torii_arch', '#ffedc4', 0.42);
  return (
    <group position={position} rotation={[0, rotationY, 0]} scale={scale}>
      <primitive object={model} />
    </group>
  );
}

/**
 * v11 Sculpted Ancient Gilded-Ivory Celestial Lotus Bounce Dais (`v11_lotus_bounce_dais.glb`):
 * Replaces the legacy plastic mushroom with a refined architectural lotus resonance pad!
 */
export function BouncyMushroomProp({
  position,
  lastBounceTimeGetter,
  chunkActive = true,
  scale = 1,
}: {
  position: [number, number, number];
  lastBounceTimeGetter: () => number;
  chunkActive?: boolean;
  scale?: number;
}) {
  const model = useV11PreparedScene('/assets/models/v11_lotus_bounce_dais.glb', 'lotus_bounce_dais', '#ffe6aa', 0.48);
  const animRef = useRef<THREE.Group>(null);

  useFrame((state) => {
    if (!chunkActive || !animRef.current) return;
    const elapsedSince = state.clock.elapsedTime - lastBounceTimeGetter();
    if (elapsedSince >= 0 && elapsedSince < 0.65) {
      const spring = Math.sin(elapsedSince * 22) * Math.exp(-elapsedSince * 5.2) * 0.28;
      animRef.current.scale.set(
        scale * (1 - spring * 0.55),
        scale * (1 + spring),
        scale * (1 - spring * 0.55)
      );
    } else {
      const idleBreath = Math.sin(state.clock.elapsedTime * 2.2) * 0.022;
      animRef.current.scale.set(
        scale * (1 - idleBreath * 0.35),
        scale * (1 + idleBreath),
        scale * (1 - idleBreath * 0.35)
      );
    }
  });

  return (
    <group position={position}>
      <group ref={animRef} scale={scale}>
        <primitive object={model} />
      </group>
      <mesh position={[0, 0.07 * scale, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.62 * scale, Math.max(0.038, 0.055 * scale), 8, 28]} />
        <meshStandardMaterial color="#e8ffec" emissive="#52e2ac" emissiveIntensity={1.55} />
      </mesh>
    </group>
  );
}

/**
 * v11 Grand Summit Heaven-Gate Sky Temple (`v11_summit_sky_temple.glb`):
 * Scales proportionally with the summit terrace while keeping exact 0.000m seated alignment!
 */
export function SummitTempleAltarProp({
  position,
  chunkActive = true,
  scale = 1,
}: {
  position: [number, number, number];
  chunkActive?: boolean;
  scale?: number;
}) {
  const model = useV11PreparedScene('/assets/models/v11_summit_sky_temple.glb', 'summit_sky_temple', '#fff0b8', 0.50);
  const crystalRef = useRef<THREE.Mesh>(null);
  const offsetZ = -3.4 * scale;

  useFrame((state) => {
    if (!chunkActive || !crystalRef.current) return;
    const t = state.clock.elapsedTime;
    crystalRef.current.position.y = 2.85 * scale + Math.sin(t * 2.0) * 0.22;
    crystalRef.current.rotation.y = t * 0.85;
  });

  return (
    <group position={position}>
      <group position={[0, 0, offsetZ]} scale={scale}>
        <primitive object={model} />
      </group>
      <mesh ref={crystalRef} position={[0, 2.85 * scale, -1.6 * scale]}>
        <octahedronGeometry args={[0.64 * scale, 0]} />
        <meshStandardMaterial
          color="#fff7c9"
          emissive="#f5ba38"
          emissiveIntensity={2.2}
          roughness={0.18}
          metalness={0.22}
        />
      </mesh>
      <mesh position={[0, 34.5, offsetZ]}>
        <cylinderGeometry args={[0.38, 1.15, 52, 16, 1, true]} />
        <meshBasicMaterial
          color="#ffe28a"
          transparent
          opacity={0.11}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
