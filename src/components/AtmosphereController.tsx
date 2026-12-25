import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import { EffectComposer, Bloom, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { runtimeRef } from '../store/gameStore';

// 3-Zone Ghibli Palette Stops (0m Forest -> 78m Ruins -> 148m Golden Temple)
const FOG_FOREST = new THREE.Color('#e3ba98');
const FOG_RUINS = new THREE.Color('#dc9b74');
const FOG_TEMPLE = new THREE.Color('#f7ca84');

const SUN_FOREST = new THREE.Color('#ffcf8a');
const SUN_RUINS = new THREE.Color('#ffaa5e');
const SUN_TEMPLE = new THREE.Color('#ffe094');

const HEMI_SKY_FOREST = new THREE.Color('#ffdcb3');
const HEMI_SKY_RUINS = new THREE.Color('#ffc491');
const HEMI_SKY_TEMPLE = new THREE.Color('#fff0bd');

const HEMI_GND_FOREST = new THREE.Color('#4d6b5e');
const HEMI_GND_RUINS = new THREE.Color('#5c4a5f');
const HEMI_GND_TEMPLE = new THREE.Color('#8a684a');

const _fogCol = new THREE.Color();
const _sunCol = new THREE.Color();
const _hemiSky = new THREE.Color();
const _hemiGnd = new THREE.Color();
const _dummy = new THREE.Object3D();

/**
 * Loads the A100-generated 3K Ghibli Sunset equirectangular skybox as background + soft IBL environment.
 */
function GhibliSkybox() {
  const { scene } = useThree();
  const skyTex = useTexture('/assets/textures/ghibli_sunset_sky.webp');

  useEffect(() => {
    skyTex.mapping = THREE.EquirectangularReflectionMapping;
    skyTex.colorSpace = THREE.SRGBColorSpace;
    skyTex.needsUpdate = true;

    const prevBg = scene.background;
    const prevEnv = scene.environment;
    scene.background = skyTex;
    scene.environment = skyTex;
    scene.environmentIntensity = 0.52;
    scene.backgroundRotation.set(0, 0.35, 0);

    return () => {
      scene.background = prevBg;
      scene.environment = prevEnv;
    };
  }, [scene, skyTex]);

  return null;
}

/**
 * Distant 360-degree faceted mountain silhouette ring enclosing the sunset cloud sea.
 */
function DistantMountainRing() {
  const geometry = useMemo(() => {
    const radialSegs = 64;
    const innerR = 175;
    const outerR = 265;
    const baseY = -42;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const cBase = new THREE.Color('#8f697a');
    const cPeak = new THREE.Color('#5a4361');
    const cRim = new THREE.Color('#d18a6c');

    for (let i = 0; i <= radialSegs; i++) {
      const ang = (i / radialSegs) * Math.PI * 2;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);

      // Layered Miyazaki alpine ridge profile
      const ridgeH =
        28 +
        Math.sin(ang * 3 + 0.5) * 18 +
        Math.cos(ang * 7 - 1.1) * 12 +
        Math.sin(ang * 13 + 2.0) * 7 +
        Math.abs(Math.sin(ang * 5)) * 11;

      // Inner toe vertex
      positions.push(cos * innerR, baseY, sin * innerR);
      colors.push(cBase.r, cBase.g, cBase.b);

      // Peak crest vertex (slightly sunlit on sunset azimuth side)
      const sunFacing = Math.max(0, cos * 0.55 - sin * 0.76);
      const peakCol = cPeak.clone().lerp(cRim, sunFacing * 0.55);
      positions.push(cos * ((innerR + outerR) * 0.48), baseY + ridgeH, sin * ((innerR + outerR) * 0.48));
      colors.push(peakCol.r, peakCol.g, peakCol.b);

      // Outer drop vertex
      positions.push(cos * outerR, baseY - 12, sin * outerR);
      colors.push(cBase.r * 0.7, cBase.g * 0.7, cBase.b * 0.75);
    }

    for (let i = 0; i < radialSegs; i++) {
      const a = i * 3;
      const b = (i + 1) * 3;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
      indices.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }, []);

  return (
    <mesh geometry={geometry}>
      <meshBasicMaterial vertexColors fog transparent opacity={0.82} side={THREE.DoubleSide} />
    </mesh>
  );
}

interface CloudPuffSeed {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  speed: number;
  phase: number;
  rotY: number;
}

/**
 * Multi-layer drifting Ghibli volumetric-feel cloud sea (150 instanced soft puffs across 3 altitude strata).
 */
function LayeredCloudSea() {
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const puffs = useMemo<CloudPuffSeed[]>(() => {
    const list: CloudPuffSeed[] = [];
    // Deterministic pseudo-random helper
    let s = 1337;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    // Layer 1: Dense lower cloud ocean beneath 0m (-18m .. -5m)
    for (let i = 0; i < 86; i++) {
      const r = 18 + Math.sqrt(rand()) * 155;
      const ang = rand() * Math.PI * 2;
      const scale = 9 + rand() * 16;
      list.push({
        x: Math.cos(ang) * r,
        y: -17 + rand() * 11,
        z: Math.sin(ang) * r,
        sx: scale * (1.2 + rand() * 0.7),
        sy: scale * (0.36 + rand() * 0.22),
        sz: scale * (1.0 + rand() * 0.6),
        speed: 0.45 + rand() * 0.65,
        phase: rand() * Math.PI * 2,
        rotY: rand() * Math.PI * 2,
      });
    }

    // Layer 2: Mid-sky cloud ring swirling outside the Zone 1->2 ruins (36m .. 62m)
    for (let i = 0; i < 38; i++) {
      const r = 38 + rand() * 95;
      const ang = rand() * Math.PI * 2;
      const scale = 6.5 + rand() * 10;
      list.push({
        x: Math.cos(ang) * r,
        y: 36 + rand() * 26,
        z: Math.sin(ang) * r,
        sx: scale * 1.4,
        sy: scale * 0.34,
        sz: scale * 1.0,
        speed: 0.7 + rand() * 0.9,
        phase: rand() * Math.PI * 2,
        rotY: rand() * Math.PI * 2,
      });
    }

    // Layer 3: High golden temple wispy cloud banks (102m .. 138m)
    for (let i = 0; i < 28; i++) {
      const r = 34 + rand() * 88;
      const ang = rand() * Math.PI * 2;
      const scale = 5.5 + rand() * 8.5;
      list.push({
        x: Math.cos(ang) * r,
        y: 102 + rand() * 34,
        z: Math.sin(ang) * r,
        sx: scale * 1.6,
        sy: scale * 0.26,
        sz: scale * 0.95,
        speed: 0.95 + rand() * 1.1,
        phase: rand() * Math.PI * 2,
        rotY: rand() * Math.PI * 2,
      });
    }

    return list;
  }, []);

  useFrame((state) => {
    const inst = meshRef.current;
    if (!inst) return;
    const t = state.clock.elapsedTime;
    for (let i = 0; i < puffs.length; i++) {
      const p = puffs[i];
      const driftX = Math.sin(t * 0.04 * p.speed + p.phase) * 9.0;
      const bobY = Math.cos(t * 0.18 + p.phase) * 0.75;
      _dummy.position.set(p.x + driftX, p.y + bobY, p.z);
      _dummy.rotation.set(0, p.rotY + t * 0.008, 0);
      _dummy.scale.set(p.sx, p.sy, p.sz);
      _dummy.updateMatrix();
      inst.setMatrixAt(i, _dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, puffs.length]} frustumCulled={false}>
      <icosahedronGeometry args={[1, 1]} />
      <meshStandardMaterial
        color="#ffe8cc"
        emissive="#e09a68"
        emissiveIntensity={0.22}
        roughness={0.96}
        metalness={0}
        transparent
        opacity={0.78}
      />
    </instancedMesh>
  );
}

/**
 * Floating luminous sunset pollen & golden temple light motes rising softly through the tower.
 */
function FloatingGoldenMotes() {
  const pointsRef = useRef<THREE.Points>(null);
  const count = 320;

  const { positions, seeds } = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const sd = new Float32Array(count * 3);
    let s = 4242;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    for (let i = 0; i < count; i++) {
      // Concentrate 55% of motes in the 105m-168m Golden Temple sky, rest distributed below
      const highBias = i < count * 0.55;
      const y = highBias ? 105 + rand() * 62 : 2 + rand() * 105;
      const r = 4 + rand() * (highBias ? 28 : 34);
      const ang = rand() * Math.PI * 2;
      pos[i * 3] = Math.cos(ang) * r;
      pos[i * 3 + 1] = y;
      pos[i * 3 + 2] = Math.sin(ang) * r;

      sd[i * 3] = rand() * Math.PI * 2;
      sd[i * 3 + 1] = 0.35 + rand() * 0.85;
      sd[i * 3 + 2] = y;
    }
    return { positions: pos, seeds: sd };
  }, []);

  useFrame((state, delta) => {
    const pts = pointsRef.current;
    if (!pts) return;
    const attr = pts.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = state.clock.elapsedTime;
    const dt = Math.min(delta, 0.05);

    for (let i = 0; i < count; i++) {
      const phase = seeds[i * 3];
      const speed = seeds[i * 3 + 1];
      arr[i * 3] += Math.sin(t * 0.6 + phase) * dt * 0.35;
      arr[i * 3 + 1] += dt * speed * 0.75;
      arr[i * 3 + 2] += Math.cos(t * 0.55 + phase) * dt * 0.35;

      // Wrap motes gently within their altitude band
      const baseY = seeds[i * 3 + 2];
      if (arr[i * 3 + 1] > baseY + 14) {
        arr[i * 3 + 1] = baseY - 4;
      }
    }
    attr.needsUpdate = true;
  });

  return (
    <points ref={pointsRef} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        color="#ffe694"
        size={0.34}
        sizeAttenuation
        transparent
        opacity={0.85}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

/**
 * 3-Zone Altitude Atmosphere Controller:
 * - Dynamic shadow-tracking golden sunset DirectionalLight + HemisphereLight
 * - Smoothly interpolated exponential height fog
 * - 3K Ghibli Skybox, Distant Mountain Ring, Layered Drifting Cloud Sea, Golden Light Motes
 * - Soft ACES Filmic ToneMapping + Gentle Bloom Postprocessing
 */
export function AtmosphereController() {
  const { scene } = useThree();
  const sunRef = useRef<THREE.DirectionalLight>(null);
  const sunTargetRef = useRef<THREE.Object3D>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);

  useEffect(() => {
    if (sunRef.current && sunTargetRef.current) {
      sunRef.current.target = sunTargetRef.current;
      scene.add(sunTargetRef.current);
    }
  }, [scene]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const alt = Math.max(0, runtimeRef.posA.y);
    const blend = 1 - Math.exp(-3.5 * dt);

    // Compute smooth weights across Zone 1 (0-50m) -> Zone 2 (50-110m) -> Zone 3 (110m+)
    const tRuins = THREE.MathUtils.clamp((alt - 32) / 48, 0, 1);
    const tTemple = THREE.MathUtils.clamp((alt - 96) / 40, 0, 1);

    _fogCol.copy(FOG_FOREST).lerp(FOG_RUINS, tRuins).lerp(FOG_TEMPLE, tTemple);
    _sunCol.copy(SUN_FOREST).lerp(SUN_RUINS, tRuins).lerp(SUN_TEMPLE, tTemple);
    _hemiSky.copy(HEMI_SKY_FOREST).lerp(HEMI_SKY_RUINS, tRuins).lerp(HEMI_SKY_TEMPLE, tTemple);
    _hemiGnd.copy(HEMI_GND_FOREST).lerp(HEMI_GND_RUINS, tRuins).lerp(HEMI_GND_TEMPLE, tTemple);

    // Height-aware fog density: denser dreamy mist in the lower cloud valley, crystal clear at 140m+
    const targetFogDensity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(0.0044, 0.0033, tRuins),
      0.0021,
      tTemple
    );

    if (fogRef.current) {
      fogRef.current.color.lerp(_fogCol, blend);
      fogRef.current.density = THREE.MathUtils.lerp(fogRef.current.density, targetFogDensity, blend);
    }

    if (hemiRef.current) {
      hemiRef.current.color.lerp(_hemiSky, blend);
      hemiRef.current.groundColor.lerp(_hemiGnd, blend);
      hemiRef.current.intensity = THREE.MathUtils.lerp(hemiRef.current.intensity, 0.92 + tTemple * 0.28, blend);
    }

    // Track shadow frustum smoothly around player's current altitude so shadows stay razor sharp from 0m to 154m!
    if (sunRef.current && sunTargetRef.current) {
      const px = runtimeRef.posA.x;
      const py = runtimeRef.posA.y;
      const pz = runtimeRef.posA.z;

      sunTargetRef.current.position.lerp(new THREE.Vector3(px, py, pz), blend * 2.2);
      sunRef.current.position.set(
        sunTargetRef.current.position.x + 48,
        sunTargetRef.current.position.y + 34 - tTemple * 8,
        sunTargetRef.current.position.z - 62
      );
      sunRef.current.color.lerp(_sunCol, blend);
      sunRef.current.intensity = THREE.MathUtils.lerp(
        sunRef.current.intensity,
        2.35 + tRuins * 0.25 + tTemple * 0.55,
        blend
      );
    }
  });

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#e3ba98', 0.0044]} />
      <GhibliSkybox />

      <object3D ref={sunTargetRef} position={[0, 0, 0]} />
      <hemisphereLight ref={hemiRef} args={['#ffdcb3', '#4d6b5e', 0.95]} />

      {/* Warm Golden Sunset Side-Backlight with dynamic altitude shadow tracking */}
      <directionalLight
        ref={sunRef}
        position={[48, 36, -62]}
        intensity={2.4}
        color="#ffcf8a"
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={5}
        shadow-camera-far={180}
        shadow-camera-left={-38}
        shadow-camera-right={38}
        shadow-camera-top={38}
        shadow-camera-bottom={-38}
        shadow-bias={-0.00045}
      />

      {/* Subtle Cool Rim Bounce Fill from opposite twilight horizon */}
      <directionalLight position={[-42, 18, 52]} intensity={0.42} color="#a6b9e8" />

      <DistantMountainRing />
      <LayeredCloudSea />
      <FloatingGoldenMotes />

      {/* Gentle Miyazaki Bloom & ACES Filmic ToneMapping */}
      <EffectComposer multisampling={0}>
        <Bloom
          mipmapBlur
          luminanceThreshold={0.92}
          intensity={0.46}
          radius={0.68}
        />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </>
  );
}
