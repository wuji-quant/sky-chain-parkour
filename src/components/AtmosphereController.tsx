import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import { EffectComposer, Bloom, N8AO } from '@react-three/postprocessing';
import * as THREE from 'three';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { PHYSICS } from '../physics/constants';
import { v10AtmosphereShaderUniforms } from '../graphics/ghibliMaterials';
import { EpicVistas } from './EpicVistas';

// ============================================================================
// v10 Unified Zelda Sky-Island × Ghibli Altitude Palette
// 0m–220m:   Azure Sky-Island Morning (crystal cerulean sky + warm sunlit ivory clouds)
// 220m–440m: Golden Celestial Ridge (cobalt zenith + warm honey-gold horizon)
// 440m–650m: Luminous Alpine Twilight (serene indigo-azure + soft warm apricot horizon)
// 650m–1500m+: Starlight Celestial Sea (deep sapphire star-dome + warm gilded horizon)
// ============================================================================
interface AltKeyframe {
  alt: number;
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  skyNadir: string;
  fog: string;
  fogDensity: number;
  sun: string;
  sunIntensity: number;
  sunElevDeg: number;
  sunAzimDeg: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  shadowTint: string;
  cloudLit: string;
  cloudShade: string;
  starOpacity: number;
  godRayOpacity: number;
}

const ALT_KEYFRAMES: AltKeyframe[] = [
  {
    alt: 0,
    skyZenith: '#1e68c8',
    skyMid: '#55aae8',
    skyHorizon: '#cfe6f5',
    skyNadir: '#a4c8e4',
    fog: '#c6dfee',
    fogDensity: 0.0019,
    sun: '#fff2d2',
    sunIntensity: 2.55,
    sunElevDeg: 38,
    sunAzimDeg: 36,
    hemiSky: '#9ed4ff',
    hemiGround: '#82947e',
    hemiIntensity: 1.06,
    shadowTint: '#486fa8',
    cloudLit: '#fffbf2',
    cloudShade: '#bcd4e8',
    starOpacity: 0.0,
    godRayOpacity: 0.14,
  },
  {
    alt: 230,
    skyZenith: '#1f56ad',
    skyMid: '#5c9ad8',
    skyHorizon: '#ead4b0',
    skyNadir: '#b8c8dc',
    fog: '#d4d6d6',
    fogDensity: 0.00185,
    sun: '#ffe5b0',
    sunIntensity: 2.65,
    sunElevDeg: 32,
    sunAzimDeg: 42,
    hemiSky: '#a8cdf5',
    hemiGround: '#8c846e',
    hemiIntensity: 1.04,
    shadowTint: '#4d68a4',
    cloudLit: '#fff6e0',
    cloudShade: '#bcc4d8',
    starOpacity: 0.04,
    godRayOpacity: 0.16,
  },
  {
    alt: 455,
    skyZenith: '#1a3b7a',
    skyMid: '#4f7ec0',
    skyHorizon: '#d8cde0',
    skyNadir: '#9ab2d2',
    fog: '#c2d0e2',
    fogDensity: 0.0017,
    sun: '#fff0d4',
    sunIntensity: 2.6,
    sunElevDeg: 28,
    sunAzimDeg: 48,
    hemiSky: '#b0cef5',
    hemiGround: '#7a8a9e',
    hemiIntensity: 1.08,
    shadowTint: '#4869a6',
    cloudLit: '#f8f6f0',
    cloudShade: '#9eb2ce',
    starOpacity: 0.24,
    godRayOpacity: 0.14,
  },
  {
    alt: 660,
    skyZenith: '#12285c',
    skyMid: '#375c9c',
    skyHorizon: '#deb982',
    skyNadir: '#6c82ac',
    fog: '#b2bcd2',
    fogDensity: 0.0015,
    sun: '#ffe8ae',
    sunIntensity: 2.75,
    sunElevDeg: 24,
    sunAzimDeg: 54,
    hemiSky: '#bcd0fa',
    hemiGround: '#887e6c',
    hemiIntensity: 1.06,
    shadowTint: '#405694',
    cloudLit: '#fff2cf',
    cloudShade: '#8c9ac0',
    starOpacity: 0.65,
    godRayOpacity: 0.18,
  },
  {
    alt: 1350,
    skyZenith: '#0a1638',
    skyMid: '#213f7a',
    skyHorizon: '#d2a46a',
    skyNadir: '#4a608e',
    fog: '#8e9ebc',
    fogDensity: 0.00135,
    sun: '#ffebb8',
    sunIntensity: 2.7,
    sunElevDeg: 22,
    sunAzimDeg: 58,
    hemiSky: '#acc4f8',
    hemiGround: '#707688',
    hemiIntensity: 1.05,
    shadowTint: '#364b88',
    cloudLit: '#ffefd0',
    cloudShade: '#7282ac',
    starOpacity: 0.98,
    godRayOpacity: 0.17,
  },
];

// Shared live atmosphere uniforms consumed by LushGrassSea, ProceduralSkyDome, VolumetricClouds & Shaders
export const sharedAtmosphereUniforms = {
  uFogColor: { value: new THREE.Color('#d8e3e6') },
  uFogDensity: { value: 0.0021 },
  uSunColor: { value: new THREE.Color('#fff2d2') },
  uHemiSky: { value: new THREE.Color('#a8d8ff') },
  uHemiGnd: { value: new THREE.Color('#829078') },
  uSunDir: { value: new THREE.Vector3(0.55, 0.58, -0.60).normalize() },
  uSkyZenith: { value: new THREE.Color('#256bc0') },
  uSkyMid: { value: new THREE.Color('#68b2e8') },
  uSkyHorizon: { value: new THREE.Color('#efe1c4') },
  uSkyNadir: { value: new THREE.Color('#d9ccb2') },
  uCloudLit: { value: new THREE.Color('#fff9ec') },
  uCloudShade: { value: new THREE.Color('#c6d6e6') },
  uStarOpacity: { value: 0.0 },
  uTime: { value: 0.0 },
};

const _cA = new THREE.Color();
const _cB = new THREE.Color();
function lerpHexInto(target: THREE.Color, hexA: string, hexB: string, t: number) {
  _cA.set(hexA);
  _cB.set(hexB);
  target.copy(_cA).lerp(_cB, t);
}

/**
 * Real-Time Procedural Atmospheric Scattering Sky Dome (Zelda: TotK × Ghibli):
 * - Zero static clashing skybox textures!
 * - Smoothly transitions from crystal azure morning (0m) → golden celestial ridge (230m)
 *   → serene alpine twilight (455m) → sapphire starlight sea (660m–1500m+).
 * - Renders analytical Rayleigh/Mie solar glow, drifting upper cirrus bands, and crisp starfield.
 */
function ProceduralSkyDome() {
  const meshRef = useRef<THREE.Mesh>(null);

  const skyMat = useMemo(() => {
    return new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uZenith: sharedAtmosphereUniforms.uSkyZenith,
        uMid: sharedAtmosphereUniforms.uSkyMid,
        uHorizon: sharedAtmosphereUniforms.uSkyHorizon,
        uNadir: sharedAtmosphereUniforms.uSkyNadir,
        uSunDir: sharedAtmosphereUniforms.uSunDir,
        uSunColor: sharedAtmosphereUniforms.uSunColor,
        uFogColor: sharedAtmosphereUniforms.uFogColor,
        uStarOpacity: sharedAtmosphereUniforms.uStarOpacity,
        uTime: sharedAtmosphereUniforms.uTime,
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uNadir;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uFogColor;
        uniform float uStarOpacity;
        uniform float uTime;

        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(234.34, 435.345));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p) {
          float s = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.07 + vec2(17.1, 31.7);
            a *= 0.5;
          }
          return s;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = dir.y;

          // Smooth multi-stop Rayleigh atmospheric gradient (brings vibrant azure sky cleanly into view!)
          vec3 upper = mix(uHorizon, uMid, smoothstep(-0.04, 0.18, h));
          upper = mix(upper, uZenith, smoothstep(0.16, 0.72, max(0.0, h)));
          vec3 lower = mix(uHorizon, uNadir, smoothstep(0.0, 0.32, max(0.0, -h)));
          vec3 col = h >= 0.0 ? upper : lower;

          // Seamless horizon mist band matching scene fog
          float horizonBand = exp(-abs(h) * 11.0);
          col = mix(col, mix(uHorizon, uFogColor, 0.55), horizonBand * 0.45);

          // Analytical Mie forward-scattering solar glow & crisp radiant sun disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float mieHalo = pow(sunDot, 7.0) * 0.34 + pow(sunDot, 42.0) * 0.42;
          float sunDisc = smoothstep(0.9978, 0.9993, sunDot);
          col += uSunColor * (mieHalo + sunDisc * 1.45);

          // Painterly high-altitude Ghibli cirrus wisps (strictly above horizon)
          if (h > 0.03) {
            vec2 skyUv = dir.xz / (h + 0.24) * 1.15 + vec2(uTime * 0.0055, -uTime * 0.0028);
            float c1 = fbm(skyUv * 1.4);
            float c2 = fbm(skyUv * 2.9 - vec2(uTime * 0.008, 0.0));
            float cloudMask = smoothstep(0.54, 0.80, c1 * 0.68 + c2 * 0.32) * smoothstep(0.03, 0.22, h) * smoothstep(0.92, 0.38, h);
            vec3 cloudCol = mix(uHorizon * 1.04, uSunColor * 1.08, pow(sunDot, 2.5) * 0.65 + 0.25);
            col = mix(col, cloudCol, cloudMask * 0.42);
          }

          // Luminous starfield & celestial shimmer at high altitudes (450m -> 1500m+)
          if (uStarOpacity > 0.01 && h > 0.08) {
            vec2 starUv = dir.xz / (h + 0.45) * 92.0;
            vec2 cell = floor(starUv);
            vec2 local = fract(starUv) - 0.5;
            float rnd = hash21(cell);
            if (rnd > 0.972) {
              float dist = length(local);
              float twinkle = 0.68 + 0.32 * sin(uTime * 2.4 + rnd * 120.0);
              float star = smoothstep(0.24, 0.02, dist) * twinkle * smoothstep(0.08, 0.36, h);
              vec3 starTint = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.92, 0.72), fract(rnd * 17.3));
              col += starTint * star * uStarOpacity * 1.15;
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }, []);

  useEffect(() => () => skyMat.dispose(), [skyMat]);

  useFrame(({ camera }) => {
    if (meshRef.current) {
      meshRef.current.position.copy(camera.position);
    }
  });

  return (
    <mesh ref={meshRef} material={skyMat} renderOrder={-100} frustumCulled={false} name="procedural-sky-dome">
      <sphereGeometry args={[1050, 32, 20]} />
    </mesh>
  );
}

/**
 * Generates a clean, artifact-free procedural PMREM Environment Map (warm ivory sky + sunlit top + azure bounce)
 * so metallic gilded bronze reflects harmonious sky light instead of the old clashing pink-purple HDRI!
 */
function ProceduralSkyIBL() {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const envScene = new THREE.Scene();

    const geo = new THREE.SphereGeometry(50, 24, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        void main() {
          float y = vDir.y;
          vec3 zenith = vec3(0.28, 0.56, 0.90);
          vec3 horizon = vec3(0.95, 0.89, 0.77);
          vec3 ground = vec3(0.46, 0.50, 0.44);
          vec3 c = y >= 0.0 ? mix(horizon, zenith, smoothstep(0.0, 0.72, y)) : mix(horizon, ground, smoothstep(0.0, 0.65, -y));
          float sun = pow(max(dot(normalize(vDir), normalize(vec3(0.55, 0.58, -0.60))), 0.0), 14.0);
          c += vec3(1.0, 0.92, 0.72) * sun * 0.85;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(geo, mat));

    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.68;
    }

    return () => {
      scene.environment = null;
      envRT.dispose();
      geo.dispose();
      mat.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);

  return null;
}

/**
 * Multi-Layer Volumetric Billowing Cloud Sea (280 GPU-Instanced soft clouds across 3 altitude strata):
 * - Dynamically tinted every frame by `sharedAtmosphereUniforms.uCloudLit` & `uCloudShade` so clouds
 *   always belong 100% to the current altitude's sky palette!
 */
function VolumetricCloudSea() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const c1 = useTexture('/assets/textures/cloud_puff_1.webp');
  const c2 = useTexture('/assets/textures/cloud_puff_2.webp');
  const c3 = useTexture('/assets/textures/cloud_puff_3.webp');

  const mats = useMemo(() => {
    return [c1, c2, c3].map((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        color: '#fff9ec',
        side: THREE.DoubleSide,
      });
    });
  }, [c1, c2, c3]);

  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats]);

  const clouds = useMemo(() => {
    const groups: {
      baseX: number;
      baseY: number;
      baseZ: number;
      scaleX: number;
      scaleY: number;
      speed: number;
      phase: number;
      layer: number;
    }[][] = [[], [], []];

    let s = 8821;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    const total = 240;
    for (let i = 0; i < total; i++) {
      const layer = i % 3;
      const ang = rand() * Math.PI * 2;
      // 3 sweeping strata: deep cloud sea floor (-35..10m), mid horizon ring (120..520m), and high mythic wisps (550..1520m)
      const isFloor = i < 110;
      const isMid = i >= 110 && i < 185;
      const rad = isFloor ? 48 + rand() * 340 : isMid ? 95 + rand() * 320 : 105 + rand() * 340;
      const baseY = isFloor
        ? -38 + rand() * 44
        : isMid
          ? 70 + rand() * 480
          : 540 + rand() * 980;
      const sc = (isFloor ? 64 : 52) + rand() * 92;
      groups[layer].push({
        baseX: Math.cos(ang) * rad,
        baseY,
        baseZ: Math.sin(ang) * rad,
        scaleX: sc * (1.28 + rand() * 0.52),
        scaleY: sc * (0.58 + rand() * 0.28),
        speed: 0.28 + rand() * 0.55,
        phase: rand() * Math.PI * 2,
        layer,
      });
    }
    return groups;
  }, []);

  const refs = [
    useRef<THREE.InstancedMesh>(null),
    useRef<THREE.InstancedMesh>(null),
    useRef<THREE.InstancedMesh>(null),
  ];
  const planeGeom = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  useEffect(() => () => planeGeom.dispose(), [planeGeom]);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmpTint = useMemo(() => new THREE.Color(), []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const camPos = state.camera.position;
    const camQuat = state.camera.quaternion;
    const ratio = qualityTier === 'low' ? 0.5 : 1.0;

    for (let gIdx = 0; gIdx < 3; gIdx++) {
      const mat = mats[gIdx];
      tmpTint.copy(sharedAtmosphereUniforms.uCloudLit.value).lerp(
        sharedAtmosphereUniforms.uCloudShade.value,
        gIdx * 0.18
      );
      mat.color.copy(tmpTint);

      const inst = refs[gIdx].current;
      if (!inst) continue;
      const items = clouds[gIdx];
      const count = Math.floor(items.length * ratio);
      inst.count = count;

      for (let i = 0; i < count; i++) {
        const c = items[i];
        // Gentle drifting motion + soft vertical parallax follow for extreme endless heights
        const driftX = c.baseX + Math.sin(t * 0.045 * c.speed + c.phase) * 18;
        const driftZ = c.baseZ + Math.cos(t * 0.038 * c.speed + c.phase) * 18;
        const bobY = c.baseY + Math.sin(t * 0.16 + c.phase) * 2.0;

        // Keep cloud sea below feet even at 1500m endless altitude
        const floorFollow = c.baseY < 10 ? Math.max(0, camPos.y - 160) * 0.85 : 0;
        dummy.position.set(driftX, bobY + floorFollow, driftZ);
        dummy.quaternion.copy(camQuat);
        dummy.scale.set(c.scaleX, c.scaleY, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group name="volumetric-cloud-sea">
      {mats.map((mat, idx) => (
        <instancedMesh
          key={idx}
          ref={refs[idx]}
          args={[planeGeom, mat, clouds[idx].length]}
          frustumCulled={false}
        />
      ))}
    </group>
  );
}

/**
 * Subtle Volumetric Sun God-Ray Light Shafts piercing diagonally through the sky islands!
 */
function CelestialGodRays({ opacityRef }: { opacityRef: React.MutableRefObject<number> }) {
  const groupRef = useRef<THREE.Group>(null);
  const matRef = useRef<THREE.ShaderMaterial>(null);

  const shafts = useMemo(
    () => [
      { pos: [-46, 32, -52] as [number, number, number], rTop: 6, rBot: 26, h: 175 },
      { pos: [54, 48, -38] as [number, number, number], rTop: 8, rBot: 30, h: 190 },
      { pos: [-22, 60, 48] as [number, number, number], rTop: 5, rBot: 22, h: 165 },
      { pos: [28, 25, 58] as [number, number, number], rTop: 7, rBot: 26, h: 170 },
    ],
    []
  );

  const shaderMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uColor: sharedAtmosphereUniforms.uSunColor,
          uOpacity: { value: 0.14 },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormalV = normalize(normalMatrix * normal);
            vViewDir = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec2 vUv;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            float edgeFade = pow(abs(dot(vNormalV, vViewDir)), 1.65);
            float verticalFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
            float alpha = edgeFade * verticalFade * uOpacity;
            gl_FragColor = vec4(uColor, alpha);
          }
        `,
      }),
    []
  );

  useEffect(() => () => shaderMat.dispose(), [shaderMat]);

  useFrame(() => {
    if (groupRef.current) {
      groupRef.current.position.y = runtimeRef.focusAltitudeY;
    }
    shaderMat.uniforms.uOpacity.value = opacityRef.current;
  });

  return (
    <group ref={groupRef} rotation={[0.32, 0.2, -0.36]} name="celestial-god-rays">
      {shafts.map((s, idx) => (
        <mesh key={idx} position={s.pos} material={shaderMat} ref={idx === 0 ? (matRef as never) : undefined}>
          <cylinderGeometry args={[s.rTop, s.rBot, s.h, 12, 1, true]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Floating Celestial Gold Dust & Cloud Wisps drifting gently around the traveler!
 */
function FloatingGoldDust() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const count = 90;

  const { geom, mat, seeds } = useMemo(() => {
    const g = new THREE.OctahedronGeometry(0.065, 0);
    const m = new THREE.MeshBasicMaterial({
      color: '#ffefba',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const list = Array.from({ length: count }, (_, i) => ({
      rx: Math.sin(i * 12.7) * 26,
      ry: ((i * 19.3) % 28) - 10,
      rz: Math.cos(i * 7.3) * 26,
      speed: 0.35 + (i % 7) * 0.14,
      phase: i * 1.13,
      scale: 0.55 + (i % 5) * 0.22,
    }));
    return { geom: g, mat: m, seeds: list };
  }, []);

  useEffect(() => {
    return () => {
      geom.dispose();
      mat.dispose();
    };
  }, [geom, mat]);

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useFrame((state) => {
    const inst = meshRef.current;
    if (!inst) return;
    const t = state.clock.elapsedTime;
    const activeCount = qualityTier === 'low' ? 36 : qualityTier === 'ultra' ? count : 68;
    inst.count = activeCount;
    const lead = runtimeRef.party[runtimeRef.activeLeadIndex]?.pos;
    const cx = lead ? lead.x : 0;
    const cy = lead ? lead.y : runtimeRef.focusAltitudeY;
    const cz = lead ? lead.z : 0;

    for (let i = 0; i < activeCount; i++) {
      const s = seeds[i];
      const yOff = ((s.ry + t * s.speed * 1.15 + 14) % 28) - 12;
      const xOff = s.rx + Math.sin(t * 0.45 + s.phase) * 2.4;
      const zOff = s.rz + Math.cos(t * 0.38 + s.phase) * 2.4;
      const pulse = s.scale * (0.65 + 0.35 * Math.sin(t * 2.4 + s.phase));
      dummy.position.set(cx + xOff, cy + yOff, cz + zOff);
      dummy.rotation.set(t * 0.6 + s.phase, t * 0.9, 0);
      dummy.scale.setScalar(pulse);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh ref={meshRef} args={[geom, mat, count]} frustumCulled={false} name="floating-gold-dust" />;
}

/**
 * Grounded Soft Contact Shadow Blob directly beneath every traveler's boots
 * so jump landing depth on sky-island platforms reads with 100% precision!
 */
export function PlayerContactShadows() {
  const refs = [
    useRef<THREE.Mesh>(null),
    useRef<THREE.Mesh>(null),
    useRef<THREE.Mesh>(null),
    useRef<THREE.Mesh>(null),
  ];

  const { geom, mat } = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 5, 32, 32, 30);
    grad.addColorStop(0, 'rgba(18, 26, 46, 0.62)');
    grad.addColorStop(0.55, 'rgba(18, 26, 46, 0.24)');
    grad.addColorStop(1, 'rgba(18, 26, 46, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const g = new THREE.PlaneGeometry(1.15, 1.15);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
    });
    return { geom: g, mat: m };
  }, []);

  useEffect(() => {
    return () => {
      geom.dispose();
      mat.map?.dispose();
      mat.dispose();
    };
  }, [geom, mat]);

  useFrame(() => {
    const n = runtimeRef.partySize;
    for (let i = 0; i < 4; i++) {
      const mesh = refs[i].current;
      if (!mesh) continue;
      if (i >= n) {
        mesh.visible = false;
        continue;
      }
      const m = runtimeRef.party[i];
      mesh.visible = m.grounded || m.ledgeState === 'mantle';
      if (mesh.visible) {
        mesh.position.set(m.pos.x, m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET + 0.03, m.pos.z);
      }
    }
  });

  return (
    <group name="player-contact-shadows">
      {refs.map((r, i) => (
        <mesh key={i} ref={r} geometry={geom} material={mat} visible={false} />
      ))}
    </group>
  );
}

/**
 * One-time GPU Shader Precompilation Warmup on mount so first climb frames never hitch.
 */
function ShaderWarmupTrigger() {
  const { gl, scene, camera } = useThree();
  const markShadersWarmed = useGameStore((s) => s.markShadersWarmed);
  const doneRef = useRef(false);

  useEffect(() => {
    if (doneRef.current) return;
    const id = window.setTimeout(() => {
      try {
        gl.compile(scene, camera);
      } catch {
        // Ignore non-fatal compile warnings in headless WebGL
      }
      doneRef.current = true;
      markShadersWarmed();
    }, 120);
    return () => window.clearTimeout(id);
  }, [gl, scene, camera, markShadersWarmed]);

  return null;
}

export function AtmosphereController() {
  const { scene } = useThree();
  const qualityTier = useGameStore((s) => s.qualityTier);

  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const bounceLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const godRayOpacityRef = useRef(0.14);

  const sunDirTmp = useMemo(() => new THREE.Vector3(), []);

  useFrame((state) => {
    const alt = Math.max(0, runtimeRef.focusAltitudeY);
    sharedAtmosphereUniforms.uTime.value = state.clock.elapsedTime;

    // Locate surrounding altitude keyframes
    let k0 = ALT_KEYFRAMES[0];
    let k1 = ALT_KEYFRAMES[ALT_KEYFRAMES.length - 1];
    let t = 0;
    for (let i = 0; i < ALT_KEYFRAMES.length - 1; i++) {
      if (alt >= ALT_KEYFRAMES[i].alt && alt <= ALT_KEYFRAMES[i + 1].alt) {
        k0 = ALT_KEYFRAMES[i];
        k1 = ALT_KEYFRAMES[i + 1];
        t = (alt - k0.alt) / Math.max(1, k1.alt - k0.alt);
        break;
      }
    }
    if (alt > ALT_KEYFRAMES[ALT_KEYFRAMES.length - 1].alt) {
      k0 = k1 = ALT_KEYFRAMES[ALT_KEYFRAMES.length - 1];
      t = 0;
    }

    // Smoothstep interpolation across altitude eras
    const u = t * t * (3 - 2 * t);

    lerpHexInto(sharedAtmosphereUniforms.uSkyZenith.value, k0.skyZenith, k1.skyZenith, u);
    lerpHexInto(sharedAtmosphereUniforms.uSkyMid.value, k0.skyMid, k1.skyMid, u);
    lerpHexInto(sharedAtmosphereUniforms.uSkyHorizon.value, k0.skyHorizon, k1.skyHorizon, u);
    lerpHexInto(sharedAtmosphereUniforms.uSkyNadir.value, k0.skyNadir, k1.skyNadir, u);
    lerpHexInto(sharedAtmosphereUniforms.uFogColor.value, k0.fog, k1.fog, u);
    lerpHexInto(sharedAtmosphereUniforms.uSunColor.value, k0.sun, k1.sun, u);
    lerpHexInto(sharedAtmosphereUniforms.uHemiSky.value, k0.hemiSky, k1.hemiSky, u);
    lerpHexInto(sharedAtmosphereUniforms.uHemiGnd.value, k0.hemiGround, k1.hemiGround, u);
    lerpHexInto(sharedAtmosphereUniforms.uCloudLit.value, k0.cloudLit, k1.cloudLit, u);
    lerpHexInto(sharedAtmosphereUniforms.uCloudShade.value, k0.cloudShade, k1.cloudShade, u);

    const fogDens = THREE.MathUtils.lerp(k0.fogDensity, k1.fogDensity, u);
    sharedAtmosphereUniforms.uFogDensity.value = fogDens;
    sharedAtmosphereUniforms.uStarOpacity.value = THREE.MathUtils.lerp(k0.starOpacity, k1.starOpacity, u);
    godRayOpacityRef.current = THREE.MathUtils.lerp(k0.godRayOpacity, k1.godRayOpacity, u);

    const elevRad = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(k0.sunElevDeg, k1.sunElevDeg, u));
    const azimRad = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(k0.sunAzimDeg, k1.sunAzimDeg, u));
    sunDirTmp.set(
      Math.cos(elevRad) * Math.sin(azimRad),
      Math.sin(elevRad),
      -Math.cos(elevRad) * Math.cos(azimRad)
    ).normalize();
    sharedAtmosphereUniforms.uSunDir.value.copy(sunDirTmp);

    // Sync unified Toon-PBR shader uniforms
    v10AtmosphereShaderUniforms.uV10SunDir.value.copy(sunDirTmp);
    v10AtmosphereShaderUniforms.uV10SunColor.value.copy(sharedAtmosphereUniforms.uSunColor.value);
    lerpHexInto(v10AtmosphereShaderUniforms.uV10ShadowTint.value, k0.shadowTint, k1.shadowTint, u);
    v10AtmosphereShaderUniforms.uV10SkyHorizon.value.copy(sharedAtmosphereUniforms.uSkyHorizon.value);
    v10AtmosphereShaderUniforms.uV10RimTint.value.copy(sharedAtmosphereUniforms.uSunColor.value);

    // Keep Three.js background color matched to fog color for seamless fallback
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(sharedAtmosphereUniforms.uFogColor.value);
    }

    if (fogRef.current) {
      fogRef.current.color.copy(sharedAtmosphereUniforms.uFogColor.value);
      fogRef.current.density = fogDens;
    }

    if (dirLightRef.current) {
      const lead = runtimeRef.party[runtimeRef.activeLeadIndex]?.pos;
      const fx = lead ? lead.x : 0;
      const fy = lead ? lead.y : alt;
      const fz = lead ? lead.z : 0;
      dirLightRef.current.position.set(
        fx + sunDirTmp.x * 78,
        fy + sunDirTmp.y * 78,
        fz + sunDirTmp.z * 78
      );
      dirLightRef.current.target.position.set(fx, fy, fz);
      dirLightRef.current.target.updateMatrixWorld();
      dirLightRef.current.color.copy(sharedAtmosphereUniforms.uSunColor.value);
      dirLightRef.current.intensity = THREE.MathUtils.lerp(k0.sunIntensity, k1.sunIntensity, u);
    }

    if (bounceLightRef.current) {
      bounceLightRef.current.color.copy(sharedAtmosphereUniforms.uHemiSky.value);
    }

    if (hemiLightRef.current) {
      hemiLightRef.current.color.copy(sharedAtmosphereUniforms.uHemiSky.value);
      hemiLightRef.current.groundColor.copy(sharedAtmosphereUniforms.uHemiGnd.value);
      hemiLightRef.current.intensity = THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, u);
    }
  });

  const shadowMapSize = qualityTier === 'low' ? 1024 : 2048;

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#d8e3e6', 0.0021]} />
      <ProceduralSkyDome />
      <ProceduralSkyIBL />
      <ShaderWarmupTrigger />

      {/* Main Warm Zelda Sunlight */}
      <directionalLight
        ref={dirLightRef}
        castShadow
        position={[45, 58, -50]}
        intensity={2.55}
        color="#fff2d2"
        shadow-mapSize={[shadowMapSize, shadowMapSize]}
        shadow-camera-near={5}
        shadow-camera-far={190}
        shadow-camera-left={-38}
        shadow-camera-right={38}
        shadow-camera-top={38}
        shadow-camera-bottom={-38}
        shadow-bias={-0.0005}
        shadow-normalBias={0.04}
      />

      {/* Cool Sky-Sea Bounce Rim Fill (opposite sun -> eliminates flat shadow faces!) */}
      <directionalLight
        ref={bounceLightRef}
        position={[-40, -18, 46]}
        intensity={0.62}
        color="#a8d8ff"
      />

      {/* Unified Sky-to-Cloud Bounce Hemisphere */}
      <hemisphereLight ref={hemiLightRef} args={['#a8d8ff', '#829078', 1.05]} />

      <VolumetricCloudSea />
      <CelestialGodRays opacityRef={godRayOpacityRef} />
      <FloatingGoldDust />
      <EpicVistas />

      {/* Selective High-Threshold Bloom (only luminous runes, sun halo & boost rings glow — zero screen haze!) */}
      {qualityTier === 'ultra' ? (
        <EffectComposer multisampling={0}>
          <N8AO aoRadius={1.35} intensity={1.35} distanceFalloff={0.8} halfRes />
          <Bloom mipmapBlur luminanceThreshold={1.12} intensity={0.38} radius={0.62} />
        </EffectComposer>
      ) : qualityTier === 'high' ? (
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={1.15} intensity={0.34} radius={0.58} />
        </EffectComposer>
      ) : null}
    </>
  );
}
