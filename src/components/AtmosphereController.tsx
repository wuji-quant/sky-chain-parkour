import {useRapier} from '@react-three/rapier';
import {isWalkableSlopeNormal} from '../physics/slopePhysics';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { EffectComposer, Bloom, N8AO } from '@react-three/postprocessing';
import * as THREE from 'three';
import { normalizeQualityTier, runtimeRef, useGameStore } from '../store/gameStore';
import { PHYSICS } from '../physics/constants';
import { v10AtmosphereShaderUniforms } from '../graphics/ghibliMaterials';
import { EpicVistas } from './EpicVistas';

// ============================================================================
// v11 Unified Zelda: Tears of the Kingdom × Ghibli Altitude Atmosphere Palette
// 0m–230m:   Crystal Sky-Island Morning (cerulean zenith + sunlit pearlescent horizon)
// 230m–455m: Golden Celestial Ridge (cobalt zenith + honey-amber clouds)
// 455m–660m: Serene Alpine Twilight (indigo-azure zenith + warm apricot-ivory horizon)
// 660m–1500m+: Starlight Celestial Sea (deep sapphire star-dome + warm gilded horizon)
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
    skyZenith: '#1a64c8',
    skyMid: '#56ade8',
    skyHorizon: '#d8ebf4',
    skyNadir: '#a8cbe6',
    fog: '#cde3f0',
    fogDensity: 0.00185,
    sun: '#fff2d4',
    sunIntensity: 2.55,
    sunElevDeg: 38,
    sunAzimDeg: 36,
    hemiSky: '#a2d6ff',
    hemiGround: '#899682',
    hemiIntensity: 1.08,
    shadowTint: '#4b72ad',
    cloudLit: '#fffdf6',
    cloudShade: '#b8d3ea',
    starOpacity: 0.0,
    godRayOpacity: 0.14,
  },
  {
    alt: 230,
    skyZenith: '#1d54aa',
    skyMid: '#5e9bd8',
    skyHorizon: '#eed4ae',
    skyNadir: '#bccad8',
    fog: '#dcd6cb',
    fogDensity: 0.00178,
    sun: '#ffe6b3',
    sunIntensity: 2.65,
    sunElevDeg: 31,
    sunAzimDeg: 42,
    hemiSky: '#acd0f5',
    hemiGround: '#918770',
    hemiIntensity: 1.06,
    shadowTint: '#4f6aa6',
    cloudLit: '#fff7e4',
    cloudShade: '#bcc4da',
    starOpacity: 0.04,
    godRayOpacity: 0.16,
  },
  {
    alt: 455,
    skyZenith: '#183a7a',
    skyMid: '#4d7cc0',
    skyHorizon: '#e0cfc2',
    skyNadir: '#9ab0cf',
    fog: '#cad0dc',
    fogDensity: 0.00162,
    sun: '#ffefd0',
    sunIntensity: 2.62,
    sunElevDeg: 27,
    sunAzimDeg: 48,
    hemiSky: '#b2d0f6',
    hemiGround: '#828b9c',
    hemiIntensity: 1.08,
    shadowTint: '#496aa8',
    cloudLit: '#faf6ee',
    cloudShade: '#9fb2cf',
    starOpacity: 0.26,
    godRayOpacity: 0.14,
  },
  {
    alt: 660,
    skyZenith: '#10265a',
    skyMid: '#345a9a',
    skyHorizon: '#e2ba84',
    skyNadir: '#6a80aa',
    fog: '#b6bed2',
    fogDensity: 0.00145,
    sun: '#ffe7ac',
    sunIntensity: 2.75,
    sunElevDeg: 23,
    sunAzimDeg: 54,
    hemiSky: '#bdd2fa',
    hemiGround: '#8b806e',
    hemiIntensity: 1.08,
    shadowTint: '#405796',
    cloudLit: '#fff3d2',
    cloudShade: '#8a98c0',
    starOpacity: 0.68,
    godRayOpacity: 0.17,
  },
  {
    alt: 1350,
    skyZenith: '#091536',
    skyMid: '#1f3d78',
    skyHorizon: '#d6a66c',
    skyNadir: '#4a608e',
    fog: '#92a0be',
    fogDensity: 0.00132,
    sun: '#ffecb8',
    sunIntensity: 2.72,
    sunElevDeg: 21,
    sunAzimDeg: 58,
    hemiSky: '#aec6f8',
    hemiGround: '#747a8c',
    hemiIntensity: 1.06,
    shadowTint: '#384d8a',
    cloudLit: '#fff0d2',
    cloudShade: '#7282ac',
    starOpacity: 0.98,
    godRayOpacity: 0.16,
  },
];

// Shared live atmosphere uniforms consumed by LushGrassSea, ProceduralSkyDome, VolumetricClouds & Shaders
export const sharedAtmosphereUniforms = {
  uFogColor: { value: new THREE.Color('#cde3f0') },
  uFogDensity: { value: 0.00185 },
  uSunColor: { value: new THREE.Color('#fff2d4') },
  uHemiSky: { value: new THREE.Color('#a2d6ff') },
  uHemiGnd: { value: new THREE.Color('#899682') },
  uSunDir: { value: new THREE.Vector3(0.55, 0.58, -0.60).normalize() },
  uSkyZenith: { value: new THREE.Color('#1a64c8') },
  uSkyMid: { value: new THREE.Color('#56ade8') },
  uSkyHorizon: { value: new THREE.Color('#d8ebf4') },
  uSkyNadir: { value: new THREE.Color('#a8cbe6') },
  uCloudLit: { value: new THREE.Color('#fffdf6') },
  uCloudShade: { value: new THREE.Color('#b8d3ea') },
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
 * Pure Procedural Atmospheric Scattering Sky Dome (Zelda: TotK × Ghibli):
 * - Zero static skybox textures!
 * - Smooth Rayleigh/Mie sky gradient, sunlit upper cirrus wisps, aerial horizon blend,
 *   and crisp twinkling starfield + celestial shimmer at high altitudes.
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

          // Smooth multi-stop Rayleigh atmospheric gradient
          vec3 upper = mix(uHorizon, uMid, smoothstep(-0.04, 0.18, h));
          upper = mix(upper, uZenith, smoothstep(0.16, 0.72, max(0.0, h)));
          vec3 lower = mix(uHorizon, uNadir, smoothstep(0.0, 0.34, max(0.0, -h)));
          vec3 col = h >= 0.0 ? upper : lower;

          // Seamless aerial-perspective horizon veil matched 1:1 with scene fog
          float horizonBand = exp(-abs(h) * 10.5);
          col = mix(col, mix(uHorizon, uFogColor, 0.62), horizonBand * 0.52);

          // Analytical Mie forward-scattering solar glow & crisp radiant sun disc
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float mieHalo = pow(sunDot, 6.5) * 0.30 + pow(sunDot, 38.0) * 0.38;
          float sunDisc = smoothstep(0.9978, 0.9993, sunDot);
          col += uSunColor * (mieHalo + sunDisc * 1.40);

          // Painterly high-altitude Ghibli cirrus wisps (strictly above horizon)
          if (h > 0.03) {
            vec2 skyUv = dir.xz / (h + 0.24) * 1.15 + vec2(uTime * 0.0052, -uTime * 0.0026);
            float c1 = fbm(skyUv * 1.35);
            float c2 = fbm(skyUv * 2.85 - vec2(uTime * 0.0075, 0.0));
            float cloudMask = smoothstep(0.54, 0.80, c1 * 0.68 + c2 * 0.32) * smoothstep(0.03, 0.22, h) * smoothstep(0.92, 0.38, h);
            vec3 cloudCol = mix(uHorizon * 1.03, uSunColor * 1.06, pow(sunDot, 2.5) * 0.65 + 0.25);
            col = mix(col, cloudCol, cloudMask * 0.40);
          }

          // Crisp starfield & celestial radiance at high altitudes (450m -> 1500m+)
          if (uStarOpacity > 0.01 && h > 0.08) {
            vec2 starUv = dir.xz / (h + 0.45) * 94.0;
            vec2 cell = floor(starUv);
            vec2 local = fract(starUv) - 0.5;
            float rnd = hash21(cell);
            if (rnd > 0.970) {
              float dist = length(local);
              float twinkle = 0.66 + 0.34 * sin(uTime * 2.4 + rnd * 120.0);
              float star = smoothstep(0.24, 0.02, dist) * twinkle * smoothstep(0.08, 0.36, h);
              vec3 starTint = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.92, 0.72), fract(rnd * 17.3));
              col += starTint * star * uStarOpacity * 1.18;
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
      <sphereGeometry args={[1080, 32, 20]} />
    </mesh>
  );
}

/**
 * Clean Procedural PMREM Environment Map so brushed gilded bronze & honed ivory stone reflect
 * cohesive sunlit azure sky & warm horizon bounce (ZERO clashing HDRI reflections).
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
          vec3 zenith = vec3(0.26, 0.56, 0.90);
          vec3 horizon = vec3(0.95, 0.90, 0.80);
          vec3 ground = vec3(0.48, 0.52, 0.46);
          vec3 c = y >= 0.0 ? mix(horizon, zenith, smoothstep(0.0, 0.72, y)) : mix(horizon, ground, smoothstep(0.0, 0.65, -y));
          float sun = pow(max(dot(normalize(vDir), normalize(vec3(0.55, 0.58, -0.60))), 0.0), 14.0);
          c += vec3(1.0, 0.92, 0.72) * sun * 0.82;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(geo, mat));

    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.72;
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
 * Pure Procedural Volumetric Ghibli Cumulus Cloud Sea (ONE InstancedMesh Draw Call, ZERO AI Textures!):
 * - Renders 260 billowing multi-lobe volumetric painterly clouds across 3 altitude strata.
 * - Dynamically shaded by live `uCloudLit`, `uCloudShade`, `uSunDir`, and distance aerial fog
 *   so every cloud crown glows warm cream-gold while undersides hold luminous sky-blue volume!
 */
function VolumetricCloudSea() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const tier = normalizeQualityTier(qualityTier);
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const { geom, mat, clouds } = useMemo(() => {
    let s = 8821;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    const total = 260;
    const list: {
      baseX: number;
      baseY: number;
      baseZ: number;
      scaleX: number;
      scaleY: number;
      speed: number;
      phase: number;
      seed: number;
      layerBias: number;
    }[] = [];

    const seedsArr = new Float32Array(total * 2);

    for (let i = 0; i < total; i++) {
      const ang = rand() * Math.PI * 2;
      const isFloor = i < 120;
      const isMid = i >= 120 && i < 195;
      const rad = isFloor ? 45 + rand() * 360 : isMid ? 98 + rand() * 340 : 108 + rand() * 350;
      const baseY = isFloor
        ? -40 + rand() * 44
        : isMid
          ? 70 + rand() * 490
          : 550 + rand() * 980;
      const sc = (isFloor ? 68 : 54) + rand() * 98;
      const seed = rand() * 100.0;
      const layerBias = isFloor ? 0.22 : isMid ? 0.12 : 0.04;
      seedsArr[i * 2] = seed;
      seedsArr[i * 2 + 1] = layerBias;
      list.push({
        baseX: Math.cos(ang) * rad,
        baseY,
        baseZ: Math.sin(ang) * rad,
        scaleX: sc * (1.35 + rand() * 0.55),
        scaleY: sc * (0.56 + rand() * 0.26),
        speed: 0.25 + rand() * 0.52,
        phase: rand() * Math.PI * 2,
        seed,
        layerBias,
      });
    }

    const basePlane = new THREE.PlaneGeometry(1, 1);
    const instGeom = new THREE.InstancedBufferGeometry();
    instGeom.index = basePlane.index;
    instGeom.attributes.position = basePlane.attributes.position;
    instGeom.attributes.uv = basePlane.attributes.uv;
    instGeom.setAttribute('aCloudMeta', new THREE.InstancedBufferAttribute(seedsArr, 2));
    basePlane.dispose();

    const cloudMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uCloudLit: sharedAtmosphereUniforms.uCloudLit,
        uCloudShade: sharedAtmosphereUniforms.uCloudShade,
        uSunColor: sharedAtmosphereUniforms.uSunColor,
        uSunDir: sharedAtmosphereUniforms.uSunDir,
        uFogColor: sharedAtmosphereUniforms.uFogColor,
        uFogDensity: sharedAtmosphereUniforms.uFogDensity,
      },
      vertexShader: `
        attribute vec2 aCloudMeta;
        varying vec2 vUv;
        varying vec2 vMeta;
        varying float vFogDepth;
        varying vec3 vWorldDir;
        void main() {
          vUv = uv;
          vMeta = aCloudMeta;
          vec4 wp = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          wp = modelMatrix * wp;
          vWorldDir = normalize(wp.xyz - cameraPosition);
          vec4 mv = viewMatrix * wp;
          vFogDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uCloudLit;
        uniform vec3 uCloudShade;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;

        varying vec2 vUv;
        varying vec2 vMeta;
        varying float vFogDepth;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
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
          float a = 0.55;
          for (int i = 0; i < 4; i++) {
            s += a * vnoise(p);
            p = p * 2.05 + vec2(13.7, 29.1);
            a *= 0.48;
          }
          return s;
        }

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          // Multi-lobe Ghibli cumulus silhouette (flat soft cloud base + 3 billowing domed tops)
          float baseEll = length(vec2(p.x * 0.96, (p.y + 0.16) * 1.48));
          float domeC   = length(vec2((p.x - 0.02) * 1.25, (p.y - 0.18) * 1.42));
          float domeL   = length(vec2((p.x + 0.42) * 1.55, (p.y - 0.04) * 1.58));
          float domeR   = length(vec2((p.x - 0.44) * 1.62, (p.y - 0.08) * 1.60));
          float sdf = min(min(baseEll, domeC), min(domeL, domeR));

          float wisp = fbm(vUv * 4.2 + vec2(vMeta.x, vMeta.x * 0.73));
          float density = smoothstep(0.98, 0.36, sdf + (wisp - 0.48) * 0.36);
          // Flat calm underside fade
          density *= smoothstep(-0.88, -0.35, p.y);
          if (density < 0.015) discard;

          // Painterly top-lit cumulus volume shading + sun silver-lining rim!
          float topLit = smoothstep(-0.42, 0.58, p.y + (wisp - 0.5) * 0.28);
          float sunForward = pow(max(dot(normalize(vWorldDir), normalize(uSunDir)), 0.0), 4.0);
          vec3 col = mix(uCloudShade, uCloudLit, clamp(topLit - vMeta.y * 0.45, 0.0, 1.0));
          float rimGlow = smoothstep(0.12, 0.55, density) * smoothstep(0.95, 0.35, density) * topLit;
          col += uSunColor * (rimGlow * 0.18 + sunForward * 0.22);

          // Gentle distance fade into horizon aerial perspective
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth * 0.52);
          col = mix(col, uFogColor, clamp(fogFactor * 0.72, 0.0, 0.82));
          float alpha = density * 0.78 * (1.0 - fogFactor * 0.35);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    return { geom: instGeom, mat: cloudMat, clouds: list };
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
    const camPos = state.camera.position;
    const camQuat = state.camera.quaternion;
    const ratio = tier === 'battery' ? 0.35 : tier === 'smooth' ? 0.6 : tier === 'ultra' ? 1.0 : 0.85;
    const count = Math.floor(clouds.length * ratio);
    inst.count = count;

    for (let i = 0; i < count; i++) {
      const c = clouds[i];
      const driftX = c.baseX + Math.sin(t * 0.042 * c.speed + c.phase) * 18;
      const driftZ = c.baseZ + Math.cos(t * 0.036 * c.speed + c.phase) * 18;
      const bobY = c.baseY + Math.sin(t * 0.15 + c.phase) * 1.8;
      const floorFollow = c.baseY < 10 ? Math.max(0, camPos.y - 160) * 0.85 : 0;
      dummy.position.set(driftX, bobY + floorFollow, driftZ);
      dummy.quaternion.copy(camQuat);
      dummy.scale.set(c.scaleX, c.scaleY, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[geom, mat, clouds.length]}
      frustumCulled={false}
      name="volumetric-cloud-sea"
    />
  );
}

/**
 * Sun-Aligned Volumetric God-Ray Light Shafts piercing diagonally through the sky islands!
 */
function CelestialGodRays({ opacityRef }: { opacityRef: React.MutableRefObject<number> }) {
  const groupRef = useRef<THREE.Group>(null);
  const upVec = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const targetQuat = useMemo(() => new THREE.Quaternion(), []);

  const shafts = useMemo(
    () => [
      { pos: [-48, 32, -52] as [number, number, number], rTop: 6, rBot: 26, h: 175 },
      { pos: [56, 48, -38] as [number, number, number], rTop: 8, rBot: 30, h: 190 },
      { pos: [-24, 60, 48] as [number, number, number], rTop: 5, rBot: 22, h: 165 },
      { pos: [30, 25, 58] as [number, number, number], rTop: 7, rBot: 26, h: 170 },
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
            float edgeFade = pow(abs(dot(vNormalV, vViewDir)), 1.75);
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
      targetQuat.setFromUnitVectors(upVec, sharedAtmosphereUniforms.uSunDir.value);
      groupRef.current.quaternion.copy(targetQuat);
    }
    shaderMat.uniforms.uOpacity.value = opacityRef.current;
  });

  return (
    <group ref={groupRef} name="celestial-god-rays">
      {shafts.map((s, idx) => (
        <mesh key={idx} position={s.pos} material={shaderMat}>
          <cylinderGeometry args={[s.rTop, s.rBot, s.h, 12, 1, true]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Floating Celestial Gold Dust Motes drifting gently around the traveler!
 */
function FloatingGoldDust() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const tier = normalizeQualityTier(qualityTier);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const count = 90;

  const { geom, mat, seeds } = useMemo(() => {
    const g = new THREE.OctahedronGeometry(0.06, 0);
    const m = new THREE.MeshBasicMaterial({
      color: '#ffefba',
      transparent: true,
      opacity: 0.68,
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
    const activeCount = tier === 'battery' ? 20 : tier === 'smooth' ? 44 : tier === 'ultra' ? count : 68;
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
 * Project onto the nearest fixed walkable surface, even while airborne.
 */
export function PlayerContactShadows() {
  const { world, rapier } = useRapier();
  const ray = useMemo(() => new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 }), [rapier]);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const normal = useMemo(() => new THREE.Vector3(), []);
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
    grad.addColorStop(0, 'rgba(20, 30, 54, 0.58)');
    grad.addColorStop(0.55, 'rgba(20, 30, 54, 0.22)');
    grad.addColorStop(0.71, 'rgba(20,30,54,0.12)');
    grad.addColorStop(0.78, 'rgba(255,215,133,0.62)');
    grad.addColorStop(0.85, 'rgba(20,30,54,0.07)');
    grad.addColorStop(1, 'rgba(20, 30, 54, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const g = new THREE.PlaneGeometry(1.18, 1.18);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
    });
    return { geom: g, mat: [m, m.clone(), m.clone(), m.clone()] };
  }, []);

  useEffect(() => {
    return () => {
      geom.dispose();
      mat[0].map?.dispose();
      mat.forEach((m) => m.dispose());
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
      const foot = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
      ray.origin.x = m.pos.x;
      ray.origin.y = foot + 0.12;
      ray.origin.z = m.pos.z;
      const hit = world.castRayAndGetNormal(
        ray,
        12,
        true,
        rapier.QueryFilterFlags.ONLY_FIXED | rapier.QueryFilterFlags.EXCLUDE_SENSORS
      );
      mesh.visible = !!hit && isWalkableSlopeNormal(hit.normal.y);
      if (!hit || !mesh.visible) continue;
      normal.copy(hit.normal);
      mesh.quaternion.setFromUnitVectors(up, normal);
      mesh.position.set(m.pos.x, ray.origin.y - hit.timeOfImpact + 0.018, m.pos.z);
      const f = Math.min(1, hit.timeOfImpact / 12);
      mesh.scale.setScalar(1 + 0.26 * f);
      mat[i].opacity = 1 - 0.7 * f;
      // Keep the landing cue legible through decorative meadow blades.
      mat[i].polygonOffset = true;
      mat[i].polygonOffsetUnits = -Math.min(16000, Math.max(0, hit.timeOfImpact - 0.2) * 16000);
    }
  });

  return (
    <group name="player-contact-shadows">
      {refs.map((r, i) => (
        <mesh key={i} ref={r} geometry={geom} material={mat[i]} visible={false} />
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
  const shadowQuality = useGameStore((s) => s.shadowQuality);
  const bloomEnabled = useGameStore((s) => s.bloomEnabled);
  const tier = normalizeQualityTier(qualityTier);

  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const bounceLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);
  const godRayOpacityRef = useRef(0.14);

  const sunDirTmp = useMemo(() => new THREE.Vector3(), []);

  useFrame((state) => {
    const alt = Math.max(0, runtimeRef.focusAltitudeY);
    sharedAtmosphereUniforms.uTime.value = state.clock.elapsedTime;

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

    v10AtmosphereShaderUniforms.uV10SunDir.value.copy(sunDirTmp);
    v10AtmosphereShaderUniforms.uV10SunColor.value.copy(sharedAtmosphereUniforms.uSunColor.value);
    lerpHexInto(v10AtmosphereShaderUniforms.uV10ShadowTint.value, k0.shadowTint, k1.shadowTint, u);
    v10AtmosphereShaderUniforms.uV10SkyHorizon.value.copy(sharedAtmosphereUniforms.uSkyHorizon.value);
    v10AtmosphereShaderUniforms.uV10RimTint.value.copy(sharedAtmosphereUniforms.uSunColor.value);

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

  const castSunShadows = shadowQuality !== 'off';
  const shadowMapSize = shadowQuality === 'low' ? 1024 : 2048;
  const useN8ao = tier === 'ultra';

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#cde3f0', 0.00185]} />
      <ProceduralSkyDome />
      <ProceduralSkyIBL />
      <ShaderWarmupTrigger />

      {/* Main Warm Zelda Sunlight */}
      <directionalLight
        ref={dirLightRef}
        castShadow={castSunShadows}
        position={[45, 58, -50]}
        intensity={2.55}
        color="#fff2d4"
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

      {/* Cool Sky-Sea Bounce Rim Fill (opposite sun -> luminous translucent shadows!) */}
      <directionalLight
        ref={bounceLightRef}
        position={[-40, -18, 46]}
        intensity={0.65}
        color="#a2d6ff"
      />

      {/* Unified Sky-to-Cloud Bounce Hemisphere */}
      <hemisphereLight ref={hemiLightRef} args={['#a2d6ff', '#899682', 1.08]} />

      <VolumetricCloudSea />
      {tier !== 'battery' && <CelestialGodRays opacityRef={godRayOpacityRef} />}
      <FloatingGoldDust />
      <EpicVistas />

      {/* Restrained High-Threshold Selective Bloom & Ultra N8AO controlled by granular graphics settings */}
      {useN8ao && bloomEnabled ? (
        <EffectComposer multisampling={0}>
          <N8AO aoRadius={1.3} intensity={1.25} distanceFalloff={0.8} halfRes />
          <Bloom mipmapBlur luminanceThreshold={1.18} intensity={0.32} radius={0.56} />
        </EffectComposer>
      ) : useN8ao ? (
        <EffectComposer multisampling={0}>
          <N8AO aoRadius={1.3} intensity={1.25} distanceFalloff={0.8} halfRes />
        </EffectComposer>
      ) : bloomEnabled ? (
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={1.20} intensity={0.28} radius={0.54} />
        </EffectComposer>
      ) : null}
    </>
  );
}
