import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF, useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader, applyStylizedFoliageShader } from '../graphics/ghibliMaterials';
import { alignObjectToSurface } from '../graphics/alignmentUtils';

const DRACO_PATH = '/draco/';

// Preload all A100/L4 Hunyuan3D-2 & Blender Draco+WebP hero landmarks
useGLTF.preload('/assets/models/cliff_island_hero.glb', DRACO_PATH);
useGLTF.preload('/assets/models/cliff_rock_base.glb', DRACO_PATH);
useGLTF.preload('/assets/models/floating_island_b.glb', DRACO_PATH);
useGLTF.preload('/assets/models/rim_moss_rock_a.glb', DRACO_PATH);
useGLTF.preload('/assets/models/rim_moss_rock_b.glb', DRACO_PATH);
useGLTF.preload('/assets/models/checkpoint_lantern.glb', DRACO_PATH);
useGLTF.preload('/assets/models/ruin_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/aqueduct_arch.glb', DRACO_PATH);
useGLTF.preload('/assets/models/snow_shrine.glb', DRACO_PATH);
useGLTF.preload('/assets/models/stone_pillar.glb', DRACO_PATH);
useGLTF.preload('/assets/models/windmill_tower.glb', DRACO_PATH);
useGLTF.preload('/assets/models/bouncy_mushroom.glb', DRACO_PATH);
useGLTF.preload('/assets/models/temple_summit.glb', DRACO_PATH);

function prepareHunyuanModel(
  source: THREE.Object3D,
  maxAniso: number,
  alignMode: 'sit-on-top' | 'hang-below',
  targetY: number,
  rimColor = '#ffd285',
  rimStrength = 0.45,
  isFoliage = false,
  sssColor = '#9ee060'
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
        mat.roughness = Math.max(0.42, mat.roughness ?? 0.78);
        mat.metalness = Math.min(0.28, mat.metalness ?? 0.08);
        if (isFoliage) {
          applyStylizedFoliageShader(mat, {
            rimColor,
            sssColor,
            sssStrength: 0.46,
            windAmplitude: 0.085,
            windFreq: 1.75,
          });
        } else {
          applyGhibliRimShader(mat, { rimColor, rimStrength, rimPower: 2.5 });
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

/**
 * Cinema-Grade 2K Seamless PBR Material Suite (Albedo sRGB + Depth-Anything-V2 Normal/Roughness/AO Linear)
 * with hardware anisotropy=16, World-Space Triplanar UV mapping (ZERO vertical stretch!),
 * and warm Studio Ghibli sunset rim lighting.
 */
export function useScenicMaterialSet() {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const t = useTexture({
    // Brand-new L4 2K Pure Ghibli Meadow Grass PBR (ZERO flat printed flowers!)
    grassA: '/assets/textures/pure_meadow_2k_albedo.webp',
    grassN: '/assets/textures/pure_meadow_2k_normal.webp',
    grassR: '/assets/textures/pure_meadow_2k_roughness.webp',
    grassO: '/assets/textures/pure_meadow_2k_ao.webp',

    // Brand-new A100-80GB 2K Native-Circular-Seamless + Depth-Anything-V2 PBR Suites!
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

    mossA: '/assets/textures/moss_stone_2k_albedo.webp',
    mossN: '/assets/textures/moss_stone_2k_normal.webp',
    mossR: '/assets/textures/moss_stone_2k_roughness.webp',
    mossO: '/assets/textures/moss_stone_2k_ao.webp',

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
      triplanarScale = 0
    ) => {
      const mat = new THREE.MeshStandardMaterial({
        map: setupPBRTex(a, repX, repY, maxAniso, true),
        normalMap: setupPBRTex(n, repX, repY, maxAniso, false),
        normalScale: new THREE.Vector2(normScale, normScale),
        roughnessMap: setupPBRTex(r, repX, repY, maxAniso, false),
        roughness: roughMult,
        aoMap: setupPBRTex(ao, repX, repY, maxAniso, false, true),
        aoMapIntensity: 0.8,
        metalness: metal,
      });
      return applyGhibliRimShader(mat, { rimColor, rimStrength: rimStr, rimPower: 2.5, triplanarScale });
    };

    const grassTop = buildSuite(t.grassA, t.grassN, t.grassR, t.grassO, 2.2, 2.2, 0.95, 0.84, 0.03, '#ffe59c', 0.36, 0.25);
    const cliffRock = buildSuite(t.cliffA, t.cliffN, t.cliffR, t.cliffO, 1.8, 1.8, 1.35, 0.86, 0.06, '#ffbe76', 0.46, 0.22);
    const stone = buildSuite(t.stoneA, t.stoneN, t.stoneR, t.stoneO, 1.8, 1.8, 1.3, 0.82, 0.06, '#ffd080', 0.48, 0.24);
    const wood = buildSuite(t.woodA, t.woodN, t.woodR, t.woodO, 1.0, 1.0, 1.2, 0.8, 0.06, '#ffc676', 0.4);
    const temple = buildSuite(t.templeA, t.templeN, t.templeR, t.templeO, 2.0, 2.0, 0.95, 0.48, 0.28, '#ffec9e', 0.62);

    const movingStone = buildSuite(t.stoneA, t.stoneN, t.stoneR, t.stoneO, 1.4, 1.4, 1.15, 0.72, 0.16, '#8cefff', 0.54, 0.26);
    movingStone.color.set('#cdebf5');

    const aqueductStone = buildSuite(t.aqA, t.aqN, t.aqR, t.aqO, 1.6, 1.6, 1.25, 0.74, 0.08, '#9be8d8', 0.48, 0.25);
    const basaltStone = buildSuite(t.cliffA, t.cliffN, t.cliffR, t.cliffO, 1.7, 1.7, 1.38, 0.86, 0.1, '#f0a67d', 0.5, 0.22);
    const mossStone = buildSuite(t.mossA, t.mossN, t.mossR, t.mossO, 1.8, 1.8, 1.25, 0.72, 0.06, '#b8f09c', 0.44, 0.24);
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

    return {
      grassTop,
      cliffRock,
      stone,
      mossStone,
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
 * Hunyuan3D-2 Hero Floating Cliff Island Underside (`cliff_island_hero.glb` / `cliff_rock_base.glb` / `floating_island_b.glb`).
 * Crisp layered volcanic rock strata + sculpted moss & hanging ivy — ZERO plastic green mud!
 */
export function FloatingIslandUnderside({
  width,
  thickness,
  depth,
  variant = 'hero',
}: {
  width: number;
  thickness: number;
  depth: number;
  variant?: 'hero' | 'b' | 'basalt';
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const url =
    variant === 'basalt'
      ? '/assets/models/cliff_rock_base.glb'
      : variant === 'b'
        ? '/assets/models/floating_island_b.glb'
        : '/assets/models/cliff_island_hero.glb';
  const { scene } = useGLTF(url, DRACO_PATH);

  const model = useMemo(() => {
    const rimCol = variant === 'basalt' ? '#d4b4f0' : '#ffbf78';
    const m = prepareHunyuanModel(scene, maxAniso, 'hang-below', 0, rimCol, 0.46);
    const box = new THREE.Box3().setFromObject(m);
    const sz = new THREE.Vector3();
    box.getSize(sz);
    const sx = (width * 1.16) / Math.max(sz.x, 0.1);
    const szScale = (depth * 1.16) / Math.max(sz.z, 0.1);
    const targetH = Math.max(thickness * 1.2, Math.min(width, depth) * 0.78);
    const sy = targetH / Math.max(sz.y, 0.1);
    m.scale.set(sx, sy, szScale);
    // Tuck top cleanly beneath walkable 0.36m plateau so ZERO rock pokes above the surface!
    alignObjectToSurface(m, thickness * 0.5 - 0.34, 'hang-below', true);
    return m;
  }, [scene, maxAniso, width, thickness, depth, variant]);

  return <primitive object={model} />;
}

/**
 * Hunyuan3D-2 Organic Twisted Ghibli Ancient Pine or Cliffside Blossom Tree
 * with Stylized Foliage Subsurface Backlight & GPU Wind Sway Shader — ZERO cone trees!
 */
export function GhibliOrganicTreeProp({
  variant = 'pine',
  position,
  rotationY = 0,
  scale = 1,
}: {
  variant?: 'pine' | 'blossom';
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const url = variant === 'blossom' ? '/assets/models/ghibli_blossom_tree.glb' : '/assets/models/ghibli_pine_tree.glb';
  const { scene } = useGLTF(url, DRACO_PATH);

  const model = useMemo(() => {
    const isBlossom = variant === 'blossom';
    const m = prepareHunyuanModel(
      scene,
      maxAniso,
      'sit-on-top',
      0,
      isBlossom ? '#ffe6ee' : '#ffe896',
      0.54,
      true,
      isBlossom ? '#ffb8d0' : '#9ee058'
    );
    m.scale.setScalar(scale);
    // Sink ceramic/plinth base cleanly underground so gnarled roots emerge organically on BOTH grass & stone/snow!
    const sinkY = isBlossom ? -0.32 * scale : -1.04 * scale;
    alignObjectToSurface(m, sinkY, 'sit-on-top', true);
    return m;
  }, [scene, maxAniso, variant, scale]);

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <primitive object={model} />
    </group>
  );
}

/**
 * Hunyuan3D-2 Ornate Ancient Carved Crystal Shrine Checkpoint Lantern (`checkpoint_lantern.glb`).
 * Tuned with differentiated glazed ceramic specular sheen (low roughness + metallic rim highlight)
 * AND a grounded dark ambient contact shadow disc so the shrine feels firmly anchored to the island!
 */
export function CheckpointLanternProp({
  position = [0, 0, 0],
  active = false,
  scale = 0.74,
}: {
  position?: [number, number, number];
  active?: boolean;
  scale?: number;
}) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const { scene } = useGLTF('/assets/models/checkpoint_lantern.glb', DRACO_PATH);
  const crystalRef = useRef<THREE.Mesh>(null);

  const { model, groundShadowMat } = useMemo(() => {
    const m = scene.clone(true);
    m.traverse((node) => {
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
          // Glazed turquoise ceramic tiles & gilded bronze pillars catch crisp golden sunset specular highlights!
          mat.roughness = 0.30;
          mat.metalness = 0.24;
          applyGhibliRimShader(mat, { rimColor: '#ffe6a3', rimStrength: 0.72, rimPower: 2.2 });
          node.material = mat;
        }
      }
    });
    m.scale.setScalar(scale);
    alignObjectToSurface(m, -0.02, 'sit-on-top', true);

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
    const gsm = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
    });
    return { model: m, groundShadowMat: gsm };
  }, [scene, maxAniso, scale]);

  useFrame((state) => {
    if (crystalRef.current) {
      const t = state.clock.elapsedTime;
      crystalRef.current.position.y = 2.68 * scale + Math.sin(t * 2.6) * 0.1;
      crystalRef.current.rotation.y = t * 1.4;
    }
  });

  return (
    <group position={position}>
      {/* Grounded contact shadow disc firmly planting pavilion base onto meadow/stone/snow */}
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
    const m = prepareHunyuanModel(scene, maxAniso, 'sit-on-top', 0, '#ffe896', 0.54, true, '#a6e060');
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
      <mesh position={[0, 0.08, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[1.65, 0.07, 8, 24]} />
        <meshStandardMaterial color="#ffe5a3" emissive="#ff9138" emissiveIntensity={1.6} />
      </mesh>
    </group>
  );
}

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
