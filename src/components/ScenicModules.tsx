import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { alignObjectToSurface } from '../graphics/alignmentUtils';

const DRACO_PATH = '/draco/';

// Preload v10 Blender 4.2.3 Draco+WebP hard-surface architectural landmarks & mechanics
useGLTF.preload('/assets/models/v10_banked_sky_slide.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_sky_boost_ring.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_pendulum_cradle.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_lotus_launch_pad.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_rhythm_flip_slab.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_drifting_sky_barge.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_celestial_ruin_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_sky_island_base.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_checkpoint_shrine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/v10_ivory_pillar.glb', DRACO_PATH);

// Legacy v7/v8 hero models still selectively used on classic landmarks
useGLTF.preload('/assets/models/spring_mushroom_hero.glb', DRACO_PATH);
useGLTF.preload('/assets/models/crumble_rune_slab.glb', DRACO_PATH);
useGLTF.preload('/assets/models/updraft_wind_totem.glb', DRACO_PATH);
useGLTF.preload('/assets/models/ancient_sky_torii.glb', DRACO_PATH);
useGLTF.preload('/assets/models/angled_rune_ramp.glb', DRACO_PATH);
useGLTF.preload('/assets/models/broken_aqueduct_bridge.glb', DRACO_PATH);
useGLTF.preload('/assets/models/hanging_timber_beam.glb', DRACO_PATH);
useGLTF.preload('/assets/models/celestial_gear_ring.glb', DRACO_PATH);
useGLTF.preload('/assets/models/cliff_cantilever_stairs.glb', DRACO_PATH);
useGLTF.preload('/assets/models/directional_wind_cannon.glb', DRACO_PATH);
useGLTF.preload('/assets/models/rim_moss_rock_a.glb', DRACO_PATH);
useGLTF.preload('/assets/models/rim_moss_rock_b.glb', DRACO_PATH);
useGLTF.preload('/assets/models/aqueduct_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/snow_shrine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/windmill_tower.glb', DRACO_PATH);
useGLTF.preload('/assets/models/temple_summit.glb', DRACO_PATH);

const _extractedMeshCache = new Map<
  string,
  { geom: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; size: THREE.Vector3; min: THREE.Vector3; max: THREE.Vector3 }
>();

export interface ExtractedMultiPart {
  geom: THREE.BufferGeometry;
  mat: THREE.MeshStandardMaterial;
}

const _extractedMultiCache = new Map<
  string,
  { parts: ExtractedMultiPart[]; size: THREE.Vector3; min: THREE.Vector3; max: THREE.Vector3 }
>();

function configurePBRMaterial(
  mat: THREE.MeshStandardMaterial,
  maxAniso: number,
  rimColor: string,
  rimStrength: number,
  roughnessOverride?: number,
  metalnessOverride?: number,
  isV10HardSurface = false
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
  }
  if (mat.metalnessMap) {
    mat.metalnessMap.anisotropy = maxAniso;
  }
  if (mat.aoMap) {
    mat.aoMap.anisotropy = maxAniso;
    mat.aoMapIntensity = 0.88;
  }
  if (mat.emissiveMap) {
    mat.emissiveMap.anisotropy = maxAniso;
    mat.emissiveMap.colorSpace = THREE.SRGBColorSpace;
    mat.emissive.set('#ffffff');
    mat.emissiveIntensity = 1.25;
  }

  const isEmissiveRunic =
    mat.name.toLowerCase().includes('glow') ||
    (mat.emissive && (mat.emissive.r > 0.15 || mat.emissive.g > 0.15 || mat.emissive.b > 0.15));

  if (isEmissiveRunic && isV10HardSurface) {
    // Keep selective-Bloom luminous runes crisp above luminanceThreshold=1.12!
    mat.emissiveIntensity = Math.max(1.85, mat.emissiveIntensity || 1.85);
    mat.roughness = 0.22;
    return;
  }

  const hasBakedPBR = Boolean(mat.roughnessMap || mat.normalMap);
  if (hasBakedPBR) {
    mat.roughness = roughnessOverride ?? (isV10HardSurface ? Math.max(0.32, mat.roughness ?? 0.85) : 1.0);
    mat.metalness = metalnessOverride ?? (isV10HardSurface ? Math.min(0.75, mat.metalness ?? 0.08) : 1.0);
  } else {
    mat.roughness = roughnessOverride ?? Math.max(0.42, mat.roughness ?? 0.78);
    mat.metalness = metalnessOverride ?? Math.min(0.28, mat.metalness ?? 0.08);
  }
  applyGhibliRimShader(mat, {
    rimColor,
    rimStrength,
    rimPower: 2.6,
    edgeHighlight: isV10HardSurface ? 0.20 : 0.14,
  });
}

/**
 * Extracts a single normalized geometry + ONE globally cached Zelda Toon-PBR material from a GLB
 * for single-material legacy GLB instancing.
 */
export function useExtractedGLBMesh(
  url: string,
  rimColor = '#ffebc2',
  rimStrength = 0.42,
  roughnessOverride?: number,
  metalnessOverride?: number,
  alignMode: 'hang-below' | 'sit-on-top' | 'center' = 'hang-below'
) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF(url, DRACO_PATH);

  return useMemo(() => {
    const cacheKey = `${url}|${rimColor}|${rimStrength}|${roughnessOverride ?? 'd'}|${metalnessOverride ?? 'd'}|${alignMode}`;
    const cached = _extractedMeshCache.get(cacheKey);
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
    geom.computeBoundingBox();
    const bb = geom.boundingBox!;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    bb.getCenter(center);
    bb.getSize(size);
    const yShift = alignMode === 'sit-on-top' ? -bb.min.y : alignMode === 'center' ? -center.y : -bb.max.y;
    geom.translate(-center.x, yShift, -center.z);
    geom.computeBoundingBox();

    const orig = mesh.material as THREE.MeshStandardMaterial | undefined;
    const mat = orig && orig.isMeshStandardMaterial ? orig.clone() : new THREE.MeshStandardMaterial({ color: '#d6cbb6' });
    configurePBRMaterial(mat, maxAniso, rimColor, rimStrength, roughnessOverride, metalnessOverride, false);

    const entry = {
      geom,
      mat,
      size,
      min: geom.boundingBox!.min.clone(),
      max: geom.boundingBox!.max.clone(),
    };
    _extractedMeshCache.set(cacheKey, entry);
    return entry;
  }, [scene, url, maxAniso, rimColor, rimStrength, roughnessOverride, metalnessOverride, alignMode]);
}

/**
 * Extracts ALL material-split primitives from a multi-material v10 Blender GLB while preserving
 * exact Blender-authored coordinate origin (Y=0 walkable surface flush!).
 * Allows instancing multi-material v10 islands & pillars in 2–4 InstancedMesh draw calls!
 */
export function useExtractedV10MultiMesh(
  url: string,
  rimColor = '#ffebc2',
  rimStrength = 0.42
) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF(url, DRACO_PATH);

  return useMemo(() => {
    const cacheKey = `v10multi|${url}|${rimColor}|${rimStrength}`;
    const cached = _extractedMultiCache.get(cacheKey);
    if (cached) return cached;

    scene.updateMatrixWorld(true);
    const parts: ExtractedMultiPart[] = [];
    const totalBox = new THREE.Box3();

    scene.traverse((node) => {
      if (node instanceof THREE.Mesh && node.geometry) {
        const geom = node.geometry.clone();
        geom.applyMatrix4(node.matrixWorld);
        geom.computeBoundingBox();
        if (geom.boundingBox) totalBox.union(geom.boundingBox);

        const orig = node.material as THREE.MeshStandardMaterial | undefined;
        const mat = orig && orig.isMeshStandardMaterial
          ? orig.clone()
          : new THREE.MeshStandardMaterial({ color: '#d6cbb6' });
        if (geom.attributes.color) {
          mat.vertexColors = true;
        }
        configurePBRMaterial(mat, maxAniso, rimColor, rimStrength, undefined, undefined, true);
        parts.push({ geom, mat });
      }
    });

    if (parts.length === 0) return null;
    const size = new THREE.Vector3();
    totalBox.getSize(size);
    const entry = {
      parts,
      size,
      min: totalBox.min.clone(),
      max: totalBox.max.clone(),
    };
    _extractedMultiCache.set(cacheKey, entry);
    return entry;
  }, [scene, url, maxAniso, rimColor, rimStrength]);
}

const _sharedPropMaterialCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * Prepares a v10 Blender 4.2.3 multi-material GLB preserving its exact Blender-authored Y=0 origin
 * and sharing Zelda Toon-PBR materials globally across instances (zero duplicate shader compiles!).
 */
export function useV10PreparedScene(
  url: string,
  cacheTag: string,
  rimColor = '#ffebc2',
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
        const orig = node.material as THREE.MeshStandardMaterial | undefined;
        if (orig && orig.isMeshStandardMaterial) {
          const key = `v10_${cacheTag}_${orig.name || meshIdx++}`;
          let mat = _sharedPropMaterialCache.get(key);
          if (!mat) {
            mat = orig.clone();
            if (node.geometry?.attributes?.color) {
              mat.vertexColors = true;
            }
            configurePBRMaterial(mat, maxAniso, rimColor, rimStrength, undefined, undefined, true);
            _sharedPropMaterialCache.set(key, mat);
          }
          node.material = mat;
        }
      }
    });
    return clone;
  }, [scene, cacheTag, maxAniso, rimColor, rimStrength]);
}

function prepareHunyuanModel(
  cacheTag: string,
  source: THREE.Object3D,
  maxAniso: number,
  alignMode: 'sit-on-top' | 'hang-below',
  targetY: number,
  rimColor = '#ffebc2',
  rimStrength = 0.42,
  roughnessOverride?: number,
  metalnessOverride?: number,
  tintHex?: string
): THREE.Object3D {
  const clone = source.clone(true);
  let meshIdx = 0;
  clone.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      node.castShadow = true;
      node.receiveShadow = true;
      const orig = node.material as THREE.MeshStandardMaterial | undefined;
      if (orig && orig.isMeshStandardMaterial) {
        const key = `${cacheTag}_${meshIdx++}`;
        let mat = _sharedPropMaterialCache.get(key);
        if (!mat) {
          mat = orig.clone();
          if (tintHex) mat.color.multiply(new THREE.Color(tintHex));
          configurePBRMaterial(mat, maxAniso, rimColor, rimStrength, roughnessOverride, metalnessOverride, false);
          _sharedPropMaterialCache.set(key, mat);
        }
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
 * v10 Unified Zelda Sky-Island × Ghibli Seamless PBR Material Suite:
 * Strict palette harmony across all 6 biomes & endless heights (0m -> 1500m+):
 * Warm ivory limestone + oxidized gilded bronze + botanical emerald/autumn-gold foliage + alabaster alpine stone.
 */
export function useScenicMaterialSet() {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const t = useTexture({
    grassA: '/assets/textures/v10_jade_meadow_albedo.webp',
    grassN: '/assets/textures/v10_jade_meadow_normal.webp',
    grassR: '/assets/textures/v10_jade_meadow_roughness.webp',
    grassO: '/assets/textures/v10_jade_meadow_ao.webp',

    ivoryA: '/assets/textures/v10_ivory_masonry_albedo.webp',
    ivoryN: '/assets/textures/v10_ivory_masonry_normal.webp',
    ivoryR: '/assets/textures/v10_ivory_masonry_roughness.webp',
    ivoryO: '/assets/textures/v10_ivory_masonry_ao.webp',

    autumnA: '/assets/textures/v10_autumn_moss_albedo.webp',
    autumnN: '/assets/textures/v10_autumn_moss_normal.webp',
    autumnR: '/assets/textures/v10_autumn_moss_roughness.webp',
    autumnO: '/assets/textures/v10_autumn_moss_ao.webp',

    alpineA: '/assets/textures/v10_alpine_limestone_albedo.webp',
    alpineN: '/assets/textures/v10_alpine_limestone_normal.webp',
    alpineR: '/assets/textures/v10_alpine_limestone_roughness.webp',
    alpineO: '/assets/textures/v10_alpine_limestone_ao.webp',

    bronzeA: '/assets/textures/v10_gilded_bronze_albedo.webp',
    bronzeN: '/assets/textures/v10_gilded_bronze_normal.webp',
    bronzeR: '/assets/textures/v10_gilded_bronze_roughness.webp',
    bronzeO: '/assets/textures/v10_gilded_bronze_ao.webp',

    woodA: '/assets/textures/aged_timber_2k_albedo.webp',
    woodN: '/assets/textures/aged_timber_2k_normal.webp',
    woodR: '/assets/textures/aged_timber_2k_roughness.webp',
    woodO: '/assets/textures/aged_timber_2k_ao.webp',

    templeA: '/assets/textures/temple_marble_gold_albedo.webp',
    templeN: '/assets/textures/temple_marble_gold_normal.webp',
    templeR: '/assets/textures/temple_marble_gold_roughness.webp',
    templeO: '/assets/textures/temple_marble_gold_ao.webp',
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
      edgeHighlight = 0.16
    ) => {
      const mat = new THREE.MeshStandardMaterial({
        color: tintHex ?? '#ffffff',
        map: setupPBRTex(a, repX, repY, maxAniso, true),
        normalMap: setupPBRTex(n, repX, repY, maxAniso, false),
        normalScale: new THREE.Vector2(normScale, normScale),
        roughnessMap: setupPBRTex(r, repX, repY, maxAniso, false),
        roughness: roughMult,
        aoMap: setupPBRTex(ao, repX, repY, maxAniso, false, true),
        aoMapIntensity: 0.85,
        metalness: metal,
      });
      return applyGhibliRimShader(mat, {
        rimColor,
        rimStrength: rimStr,
        rimPower: 2.5,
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
      0.85,
      0.88,
      0.02,
      '#fff0c2',
      0.32,
      0.25,
      true,
      '#ffffff',
      0.08
    );

    // Unified warm weathered ivory-stone & autumn-moss palette across mid/upper biomes!
    const stone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.6, 1.6, 1.15, 0.82, 0.05, '#ffebc2', 0.42, 0.24, false, '#ffffff', 0.20);
    const autumnStone = buildSuite(t.autumnA, t.autumnN, t.autumnR, t.autumnO, 1.5, 1.5, 1.15, 0.84, 0.04, '#ffdfa0', 0.40, 0.24, false, '#ffffff', 0.18);
    const cliffRock = buildSuite(t.autumnA, t.autumnN, t.autumnR, t.autumnO, 1.4, 1.4, 1.2, 0.86, 0.05, '#ffe0a6', 0.40, 0.22, false, '#ede4d2', 0.18);
    const aqueductStone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.5, 1.5, 1.15, 0.78, 0.06, '#d6f0e4', 0.40, 0.24, false, '#e4ece6', 0.19);
    const basaltStone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.6, 1.6, 1.2, 0.82, 0.08, '#ffe0b4', 0.42, 0.24, false, '#cfc7b8', 0.21);
    const snowTop = buildSuite(t.alpineA, t.alpineN, t.alpineR, t.alpineO, 1.6, 1.6, 0.92, 0.68, 0.05, '#eef5ff', 0.46, 0.24, false, '#ffffff', 0.16);
    const wood = buildSuite(t.woodA, t.woodN, t.woodR, t.woodO, 1.0, 1.0, 1.15, 0.82, 0.05, '#ffd89e', 0.36, 0, false, '#e5d4be', 0.12);
    const temple = buildSuite(t.templeA, t.templeN, t.templeR, t.templeO, 1.8, 1.8, 0.95, 0.52, 0.22, '#fff0b2', 0.52, 0, false, '#fff8ec', 0.20);

    const movingStone = buildSuite(t.ivoryA, t.ivoryN, t.ivoryR, t.ivoryO, 1.4, 1.4, 1.1, 0.72, 0.14, '#ffe9a8', 0.48, 0.24, false, '#f2e8d4', 0.20);

    const goldAccent = buildSuite(
      t.bronzeA,
      t.bronzeN,
      t.bronzeR,
      t.bronzeO,
      1.2,
      1.2,
      1.05,
      0.42,
      0.66,
      '#fff0b2',
      0.58,
      0,
      false,
      '#f5d482',
      0.22
    );

    const hempRope = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#c2a373',
        roughness: 0.92,
        metalness: 0.02,
      }),
      { rimColor: '#ffe5b2', rimStrength: 0.30, edgeHighlight: 0.08 }
    );

    const ironDark = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#4e524a',
        roughness: 0.44,
        metalness: 0.72,
      }),
      { rimColor: '#e8d4a0', rimStrength: 0.32, edgeHighlight: 0.18 }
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
  grad.addColorStop(0, 'rgba(18, 24, 42, 0.68)');
  grad.addColorStop(0.6, 'rgba(18, 24, 42, 0.28)');
  grad.addColorStop(1, 'rgba(18, 24, 42, 0.0)');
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
 * v10 Ivory-Stone & Gilded-Bronze Checkpoint Shrine (`v10_checkpoint_shrine.glb`):
 * Replaces the old clashing cyan-roofed pagoda across ALL biomes for crisp architectural harmony!
 */
export function CheckpointLanternProp({
  position = [0, 0, 0],
  active = false,
  scale = 0.74,
  chunkActive = true,
}: {
  position?: [number, number, number];
  active?: boolean;
  scale?: number;
  chunkActive?: boolean;
}) {
  const shrineModel = useV10PreparedScene('/assets/models/v10_checkpoint_shrine.glb', 'checkpoint_shrine', '#ffebc2', 0.48);
  const crystalRef = useRef<THREE.Mesh>(null);
  const groundShadowMat = useMemo(() => getLanternShadowMat(), []);

  useFrame((state) => {
    if (!chunkActive || !crystalRef.current) return;
    const t = state.clock.elapsedTime;
    crystalRef.current.position.y = 1.92 * scale + Math.sin(t * 2.4) * 0.08;
    crystalRef.current.rotation.y = t * 1.3;
  });

  return (
    <group position={position}>
      <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} material={groundShadowMat}>
        <planeGeometry args={[2.6 * scale, 2.6 * scale]} />
      </mesh>
      <primitive object={shrineModel} scale={scale} />
      <mesh ref={crystalRef} position={[0, 1.92 * scale, 0]}>
        <octahedronGeometry args={[0.22 * scale, 0]} />
        <meshStandardMaterial
          color={active ? '#c8ffe8' : '#ffe4a3'}
          emissive={active ? '#3be6a8' : '#eba438'}
          emissiveIntensity={active ? 2.2 : 1.35}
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
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/aqueduct_arch.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel('aq_arch_v10', scene, maxAniso, 'sit-on-top', 0, '#ffebc2', 0.42, undefined, undefined, '#eee6d6');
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
    const m = prepareHunyuanModel('snow_shrine_v10', scene, maxAniso, 'sit-on-top', 0, '#eef5ff', 0.46, undefined, undefined, '#f2eee6');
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
  const { scene } = useGLTF('/assets/models/ancient_sky_torii.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel('ancient_sky_torii_v10', scene, maxAniso, 'sit-on-top', 0, '#ffebc2', 0.44, undefined, undefined, '#eee3ce');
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

export function UpdraftWindTotemProp({
  position,
  scale = 1.0,
}: {
  position: [number, number, number];
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/updraft_wind_totem.glb', DRACO_PATH);

  const model = useMemo(() => {
    const m = prepareHunyuanModel('updraft_wind_totem_v10', scene, maxAniso, 'sit-on-top', 0, '#9ef5dd', 0.48, undefined, undefined, '#eae2ce');
    m.scale.set(scale, scale * 0.42, scale);
    alignObjectToSurface(m, -0.02, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  return (
    <group position={position}>
      <primitive object={model} />
    </group>
  );
}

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
    const m = prepareHunyuanModel('windmill_tower_v10', scene, maxAniso, 'sit-on-top', 0, '#ffebc2', 0.44, undefined, undefined, '#f0e6d2');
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

export function BouncyMushroomProp({
  position,
  lastBounceTimeGetter,
  chunkActive = true,
}: {
  position: [number, number, number];
  lastBounceTimeGetter: () => number;
  chunkActive?: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/spring_mushroom_hero.glb', DRACO_PATH);
  const animRef = useRef<THREE.Group>(null);

  const model = useMemo(() => {
    const m = prepareHunyuanModel('spring_mushroom_hero_v10', scene, maxAniso, 'sit-on-top', 0, '#ffda9e', 0.52);
    m.scale.setScalar(1.06);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso]);

  useFrame((state) => {
    if (!chunkActive || !animRef.current) return;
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
      <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.65, 0.07, 8, 24]} />
        <meshStandardMaterial color="#ffeba8" emissive="#e89a32" emissiveIntensity={1.65} />
      </mesh>
    </group>
  );
}

export function SummitTempleAltarProp({
  position,
  chunkActive = true,
}: {
  position: [number, number, number];
  chunkActive?: boolean;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/temple_summit.glb', DRACO_PATH);
  const crystalRef = useRef<THREE.Mesh>(null);

  const model = useMemo(() => {
    const m = prepareHunyuanModel('temple_summit_v10', scene, maxAniso, 'sit-on-top', 0, '#fff2b8', 0.54);
    m.scale.setScalar(0.92);
    alignObjectToSurface(m, 0, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso]);

  useFrame((state) => {
    if (!chunkActive || !crystalRef.current) return;
    const t = state.clock.elapsedTime;
    crystalRef.current.position.y = 3.0 + Math.sin(t * 2.1) * 0.25;
    crystalRef.current.rotation.y = t * 0.85;
  });

  return (
    <group position={position}>
      <group position={[0, 0, -3.4]}>
        <primitive object={model} />
      </group>
      <mesh ref={crystalRef} position={[0, 3.0, -0.4]}>
        <octahedronGeometry args={[0.74, 0]} />
        <meshStandardMaterial
          color="#fff7c9"
          emissive="#f5ba38"
          emissiveIntensity={2.3}
          roughness={0.18}
          metalness={0.22}
        />
      </mesh>
      <mesh position={[0, 24, -3.4]}>
        <cylinderGeometry args={[0.45, 1.65, 46, 16, 1, true]} />
        <meshBasicMaterial
          color="#ffe28a"
          transparent
          opacity={0.18}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
