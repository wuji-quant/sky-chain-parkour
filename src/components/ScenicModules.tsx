import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { alignObjectToSurface } from '../graphics/alignmentUtils';

const DRACO_PATH = '/draco/';

// Preload ONLY actively rendered v7 + v8 A100 PBR+Draco GLB landmarks
useGLTF.preload('/assets/models/floating_island_sculpt_a.glb', DRACO_PATH);
useGLTF.preload('/assets/models/floating_island_crystal_b.glb', DRACO_PATH);
useGLTF.preload('/assets/models/carved_stepping_pillar.glb', DRACO_PATH);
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
useGLTF.preload('/assets/models/checkpoint_lantern.glb', DRACO_PATH);
useGLTF.preload('/assets/models/aqueduct_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/snow_shrine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/windmill_tower.glb', DRACO_PATH);
useGLTF.preload('/assets/models/temple_summit.glb', DRACO_PATH);

// Global shared material & extracted-mesh caches -> ZERO redundant shader compiles or material clones!
const _extractedMeshCache = new Map<
  string,
  { geom: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; size: THREE.Vector3; min: THREE.Vector3; max: THREE.Vector3 }
>();

function configurePBRMaterial(
  mat: THREE.MeshStandardMaterial,
  maxAniso: number,
  rimColor: string,
  rimStrength: number,
  roughnessOverride?: number,
  metalnessOverride?: number
) {
  if (mat.map) {
    mat.map.anisotropy = maxAniso;
    mat.map.colorSpace = THREE.SRGBColorSpace;
  }
  if (mat.normalMap) {
    mat.normalMap.anisotropy = maxAniso;
    mat.normalScale.set(1.05, 1.05);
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
    mat.emissiveIntensity = 1.35;
  }

  // Respect full baked PBR metallicRoughness textures on v7 A100 GLBs; keep gentle clamp for legacy single-map GLBs
  const hasBakedPBR = Boolean(mat.roughnessMap || mat.normalMap);
  if (hasBakedPBR) {
    mat.roughness = roughnessOverride ?? 1.0;
    mat.metalness = metalnessOverride ?? 1.0;
  } else {
    mat.roughness = roughnessOverride ?? Math.max(0.42, mat.roughness ?? 0.78);
    mat.metalness = metalnessOverride ?? Math.min(0.28, mat.metalness ?? 0.08);
  }
  applyGhibliRimShader(mat, { rimColor, rimStrength, rimPower: 2.5 });
}

/**
 * Extracts a single normalized geometry + ONE globally cached PBR/Ghibli material from a GLB
 * so multiple islands/pillars/crumble slabs/rim rocks render in 1 InstancedMesh draw call!
 */
export function useExtractedGLBMesh(
  url: string,
  rimColor = '#ffd285',
  rimStrength = 0.46,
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
    // Center X/Z at 0 and keep Y aligned cleanly: top=0 (hang-below), bottom=0 (sit-on-top), or center=0 (center)
    const yShift = alignMode === 'sit-on-top' ? -bb.min.y : alignMode === 'center' ? -center.y : -bb.max.y;
    geom.translate(-center.x, yShift, -center.z);
    geom.computeBoundingBox();

    const orig = mesh.material as THREE.MeshStandardMaterial | undefined;
    const mat = orig && orig.isMeshStandardMaterial ? orig.clone() : new THREE.MeshStandardMaterial({ color: '#9c9284' });
    configurePBRMaterial(mat, maxAniso, rimColor, rimStrength, roughnessOverride, metalnessOverride);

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

const _sharedPropMaterialCache = new Map<string, THREE.MeshStandardMaterial>();

function prepareHunyuanModel(
  cacheTag: string,
  source: THREE.Object3D,
  maxAniso: number,
  alignMode: 'sit-on-top' | 'hang-below',
  targetY: number,
  rimColor = '#ffd285',
  rimStrength = 0.45,
  roughnessOverride?: number,
  metalnessOverride?: number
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
          configurePBRMaterial(mat, maxAniso, rimColor, rimStrength, roughnessOverride, metalnessOverride);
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
} | null = null;

/**
 * Cinema-Grade 2K Seamless PBR Material Suite (Globally cached once across all chunks!).
 * Includes organic dirt/moss/meadow variation on `grassTop` that seamlessly blends with our GPU Grass Sea!
 */
export function useScenicMaterialSet() {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const t = useTexture({
    grassA: '/assets/textures/pure_meadow_2k_albedo.webp',
    grassN: '/assets/textures/pure_meadow_2k_normal.webp',
    grassR: '/assets/textures/pure_meadow_2k_roughness.webp',
    grassO: '/assets/textures/pure_meadow_2k_ao.webp',

    cliffA: '/assets/textures/basalt_cliff_2k_albedo.webp',
    cliffN: '/assets/textures/basalt_cliff_2k_normal.webp',
    cliffR: '/assets/textures/basalt_cliff_2k_roughness.webp',
    cliffO: '/assets/textures/basalt_cliff_2k_ao.webp',

    stoneA: '/assets/textures/carved_pillar_2k_albedo.webp',
    stoneN: '/assets/textures/carved_pillar_2k_normal.webp',
    stoneR: '/assets/textures/carved_pillar_2k_roughness.webp',
    stoneO: '/assets/textures/carved_pillar_2k_ao.webp',

    woodA: '/assets/textures/aged_timber_2k_albedo.webp',
    woodN: '/assets/textures/aged_timber_2k_normal.webp',
    woodR: '/assets/textures/aged_timber_2k_roughness.webp',
    woodO: '/assets/textures/aged_timber_2k_ao.webp',

    templeA: '/assets/textures/temple_marble_gold_albedo.webp',
    templeN: '/assets/textures/temple_marble_gold_normal.webp',
    templeR: '/assets/textures/temple_marble_gold_roughness.webp',
    templeO: '/assets/textures/temple_marble_gold_ao.webp',

    aqA: '/assets/textures/aqueduct_moss_stone_albedo.webp',
    aqN: '/assets/textures/aqueduct_moss_stone_normal.webp',
    aqR: '/assets/textures/aqueduct_moss_stone_roughness.webp',
    aqO: '/assets/textures/aqueduct_moss_stone_ao.webp',

    snowA: '/assets/textures/snow_alpine_albedo.webp',
    snowN: '/assets/textures/snow_alpine_normal.webp',
    snowR: '/assets/textures/snow_alpine_roughness.webp',
    snowO: '/assets/textures/snow_alpine_ao.webp',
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
      meadowGroundBlend = false
    ) => {
      const mat = new THREE.MeshStandardMaterial({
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
      });
    };

    const grassAlbedoTex = setupPBRTex(t.grassA, 1, 1, maxAniso, true);
    const grassTop = buildSuite(
      t.grassA,
      t.grassN,
      t.grassR,
      t.grassO,
      2.2,
      2.2,
      0.95,
      0.86,
      0.02,
      '#ffe59c',
      0.34,
      0.25,
      true // Enables organic dirt trail / mossy stone / lush grass micro-variation!
    );
    const cliffRock = buildSuite(t.cliffA, t.cliffN, t.cliffR, t.cliffO, 1.8, 1.8, 1.35, 0.86, 0.06, '#ffbe76', 0.46, 0.22);
    const stone = buildSuite(t.stoneA, t.stoneN, t.stoneR, t.stoneO, 1.8, 1.8, 1.3, 0.82, 0.06, '#ffd080', 0.48, 0.24);
    const wood = buildSuite(t.woodA, t.woodN, t.woodR, t.woodO, 1.0, 1.0, 1.2, 0.8, 0.06, '#ffc676', 0.4);
    const temple = buildSuite(t.templeA, t.templeN, t.templeR, t.templeO, 2.0, 2.0, 0.95, 0.48, 0.28, '#ffec9e', 0.62);

    const movingStone = buildSuite(t.stoneA, t.stoneN, t.stoneR, t.stoneO, 1.4, 1.4, 1.15, 0.72, 0.16, '#8cefff', 0.54, 0.26);
    movingStone.color.set('#cdebf5');

    const aqueductStone = buildSuite(t.aqA, t.aqN, t.aqR, t.aqO, 1.6, 1.6, 1.25, 0.74, 0.08, '#9be8d8', 0.48, 0.25);
    const basaltStone = buildSuite(t.cliffA, t.cliffN, t.cliffR, t.cliffO, 1.7, 1.7, 1.38, 0.86, 0.1, '#f0a67d', 0.5, 0.22);
    const snowTop = buildSuite(t.snowA, t.snowN, t.snowR, t.snowO, 1.8, 1.8, 0.8, 0.64, 0.08, '#dff4ff', 0.64, 0.22);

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
        emissiveIntensity: 0.34,
        roughness: 0.28,
        metalness: 0.74,
      }),
      { rimColor: '#fff2b0', rimStrength: 0.72 }
    );

    const ironDark = new THREE.MeshStandardMaterial({
      color: '#3c4048',
      roughness: 0.36,
      metalness: 0.84,
    });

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
  grad.addColorStop(0, 'rgba(14, 14, 24, 0.72)');
  grad.addColorStop(0.6, 'rgba(14, 14, 24, 0.32)');
  grad.addColorStop(1, 'rgba(14, 14, 24, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  _lanternShadowMat = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(c),
    transparent: true,
    depthWrite: false,
  });
  return _lanternShadowMat;
}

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
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/checkpoint_lantern.glb', DRACO_PATH);
  const crystalRef = useRef<THREE.Mesh>(null);

  const model = useMemo(() => {
    const m = prepareHunyuanModel('lantern', scene, maxAniso, 'sit-on-top', 0, '#ffe6a3', 0.72, 0.3, 0.24);
    m.scale.setScalar(scale);
    alignObjectToSurface(m, -0.02, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, scale]);

  const groundShadowMat = useMemo(() => getLanternShadowMat(), []);

  useFrame((state) => {
    if (!chunkActive || !crystalRef.current) return;
    const t = state.clock.elapsedTime;
    crystalRef.current.position.y = 2.68 * scale + Math.sin(t * 2.6) * 0.1;
    crystalRef.current.rotation.y = t * 1.4;
  });

  return (
    <group position={position}>
      <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} material={groundShadowMat}>
        <planeGeometry args={[2.9 * scale, 2.9 * scale]} />
      </mesh>
      <primitive object={model} />
      <mesh ref={crystalRef} position={[0, 2.68 * scale, 0]}>
        <octahedronGeometry args={[0.26, 0]} />
        <meshStandardMaterial
          color={active ? '#b8ffe8' : '#ffe099'}
          emissive={active ? '#3df2b4' : '#f2982e'}
          emissiveIntensity={active ? 2.4 : 1.15}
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
    const m = prepareHunyuanModel('aq_arch', scene, maxAniso, 'sit-on-top', 0, '#9be8d8', 0.5);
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
    const m = prepareHunyuanModel('snow_shrine', scene, maxAniso, 'sit-on-top', 0, '#d6f0ff', 0.58);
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
    const m = prepareHunyuanModel('ancient_sky_torii', scene, maxAniso, 'sit-on-top', 0, '#ffd485', 0.54);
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
    const m = prepareHunyuanModel('updraft_wind_totem', scene, maxAniso, 'sit-on-top', 0, '#72f5e2', 0.62);
    // Sleek carved low shrine halo (0.72m rim height, 2.5m wide open wind core!)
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
    const m = prepareHunyuanModel('windmill_tower', scene, maxAniso, 'sit-on-top', 0, '#ffdf9e', 0.52);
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
    const m = prepareHunyuanModel('spring_mushroom_hero', scene, maxAniso, 'sit-on-top', 0, '#ffbc7a', 0.62);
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
        <meshStandardMaterial color="#ffe5a3" emissive="#ff9138" emissiveIntensity={1.6} />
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
    const m = prepareHunyuanModel('temple_summit', scene, maxAniso, 'sit-on-top', 0, '#fff1a6', 0.66);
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
          emissive="#ffbe3b"
          emissiveIntensity={2.6}
          roughness={0.18}
          metalness={0.22}
        />
      </mesh>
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
