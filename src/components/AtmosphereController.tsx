import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import { useRapier } from '@react-three/rapier';
import { EffectComposer, Bloom, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';

// 6-Biome Altitude Palette (0m Tundra -> 110m Aqueduct -> 220m Windmill -> 330m Pillars -> 440m Snowpeak -> 550m+ Celestial)
interface BiomeAtmosphere {
  alt: number;
  fog: THREE.Color;
  sun: THREE.Color;
  hemiSky: THREE.Color;
  hemiGnd: THREE.Color;
  fogDensity: number;
  sunIntensity: number;
  hemiIntensity: number;
}

const BIOME_CURVE: BiomeAtmosphere[] = [
  {
    alt: 0,
    fog: new THREE.Color('#e2bc9c'),
    sun: new THREE.Color('#ffd28e'),
    hemiSky: new THREE.Color('#ffe0b8'),
    hemiGnd: new THREE.Color('#476b59'),
    fogDensity: 0.0034,
    sunIntensity: 2.35,
    hemiIntensity: 0.96,
  },
  {
    alt: 110,
    fog: new THREE.Color('#d2c0ac'),
    sun: new THREE.Color('#ffc47a'),
    hemiSky: new THREE.Color('#d6ecec'),
    hemiGnd: new THREE.Color('#476268'),
    fogDensity: 0.003,
    sunIntensity: 2.45,
    hemiIntensity: 1.0,
  },
  {
    alt: 220,
    fog: new THREE.Color('#de9d74'),
    sun: new THREE.Color('#ffaa58'),
    hemiSky: new THREE.Color('#ffc996'),
    hemiGnd: new THREE.Color('#614b59'),
    fogDensity: 0.0028,
    sunIntensity: 2.55,
    hemiIntensity: 0.98,
  },
  {
    alt: 330,
    fog: new THREE.Color('#c99a9e'),
    sun: new THREE.Color('#ffb67c'),
    hemiSky: new THREE.Color('#e3c8d8'),
    hemiGnd: new THREE.Color('#4b4863'),
    fogDensity: 0.0027,
    sunIntensity: 2.5,
    hemiIntensity: 1.02,
  },
  {
    alt: 440,
    fog: new THREE.Color('#c8d9ec'),
    sun: new THREE.Color('#ffe1c4'),
    hemiSky: new THREE.Color('#d6ecff'),
    hemiGnd: new THREE.Color('#5a6b84'),
    fogDensity: 0.0023,
    sunIntensity: 2.65,
    hemiIntensity: 1.12,
  },
  {
    alt: 550,
    fog: new THREE.Color('#f7ce8a'),
    sun: new THREE.Color('#ffe89c'),
    hemiSky: new THREE.Color('#fff4c8'),
    hemiGnd: new THREE.Color('#8c6b48'),
    fogDensity: 0.0017,
    sunIntensity: 2.95,
    hemiIntensity: 1.22,
  },
];

const _fogCol = new THREE.Color();
const _sunCol = new THREE.Color();
const _hemiSky = new THREE.Color();
const _hemiGnd = new THREE.Color();
const _tmpVec = new THREE.Vector3();

function sampleBiomeAtmosphere(altitude: number) {
  const alt = Math.max(0, altitude);
  let i = 0;
  while (i < BIOME_CURVE.length - 2 && alt >= BIOME_CURVE[i + 1].alt) {
    i++;
  }
  const a = BIOME_CURVE[i];
  const b = BIOME_CURVE[i + 1];
  const t = THREE.MathUtils.clamp((alt - a.alt) / Math.max(1, b.alt - a.alt), 0, 1);
  // Smoothstep blend for velvety biome transitions
  const s = t * t * (3 - 2 * t);

  _fogCol.copy(a.fog).lerp(b.fog, s);
  _sunCol.copy(a.sun).lerp(b.sun, s);
  _hemiSky.copy(a.hemiSky).lerp(b.hemiSky, s);
  _hemiGnd.copy(a.hemiGnd).lerp(b.hemiGnd, s);

  return {
    fogDensity: THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, s),
    sunIntensity: THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, s),
    hemiIntensity: THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, s),
  };
}

/**
 * Loads the A100-generated 4K (4096x2048) Ghibli Sunset equirectangular skybox as background + IBL.
 */
function GhibliSkybox4K() {
  const { scene } = useThree();
  const skyTex = useTexture('/assets/textures/ghibli_sunset_sky_4k.webp');

  useEffect(() => {
    skyTex.mapping = THREE.EquirectangularReflectionMapping;
    skyTex.colorSpace = THREE.SRGBColorSpace;
    skyTex.needsUpdate = true;

    const prevBg = scene.background;
    const prevEnv = scene.environment;
    scene.background = skyTex;
    scene.environment = skyTex;
    scene.environmentIntensity = 0.58;
    scene.backgroundRotation.set(0, 0.25, 0);

    return () => {
      scene.background = prevBg;
      scene.environment = prevEnv;
    };
  }, [scene, skyTex]);

  return null;
}

interface CloudBillboardItem {
  x: number;
  y: number;
  z: number;
  scaleX: number;
  scaleY: number;
  phase: number;
  opacity: number;
}

/**
 * Hand-Painted Multi-Layer Volumetric Billboard Cloud Sea Shader spanning 0m -> 700m+
 * plus an altitude-tracking wispy high-cloud halo for Endless Ascent!
 */
function VolumetricBillboardCloudSea() {
  const [tex1, tex2, tex3] = useTexture([
    '/assets/textures/cloud_puff_1.webp',
    '/assets/textures/cloud_puff_2.webp',
    '/assets/textures/cloud_puff_3.webp',
  ]);

  const materials = useMemo(() => {
    const makeCloudShader = (tex: THREE.Texture) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      return new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex },
          uTime: { value: 0 },
          uFocusY: { value: 0 },
          uTint: { value: new THREE.Color('#fff2e0') },
          uFogColor: { value: new THREE.Color('#e2bc9c') },
          uFogDensity: { value: 0.0028 },
        },
        vertexShader: `
          attribute vec3 aOffset;
          attribute vec3 aParams; // scaleX, scaleY, phase
          attribute float aOpacity;
          attribute float aBandMode; // 0 = world fixed sea, 1 = infinite altitude-wrapped veil
          uniform float uTime;
          uniform float uFocusY;
          varying vec2 vUv;
          varying float vOpacity;
          varying float vFogDepth;
          void main() {
            vUv = uv;
            vOpacity = aOpacity;
            float driftX = sin(uTime * 0.045 + aParams.z) * 11.0;
            float bobY = cos(uTime * 0.14 + aParams.z * 1.3) * 1.2;
            float worldY = aOffset.y;
            if (aBandMode > 0.5) {
              // Wrap cloud band continuously every 180m around current climbing altitude
              float span = 180.0;
              worldY = uFocusY - 75.0 + mod(aOffset.y - (uFocusY - 75.0), span);
            }
            vec3 worldCenter = vec3(aOffset.x + driftX, worldY + bobY, aOffset.z);
            vec4 mvCenter = modelViewMatrix * vec4(worldCenter, 1.0);
            mvCenter.xy += position.xy * aParams.xy;
            vFogDepth = -mvCenter.z;
            gl_Position = projectionMatrix * mvCenter;
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform vec3 uTint;
          uniform vec3 uFogColor;
          uniform float uFogDensity;
          varying vec2 vUv;
          varying float vOpacity;
          varying float vFogDepth;
          void main() {
            vec4 texel = texture2D(uMap, vUv);
            float alpha = texel.a * vOpacity;
            if (alpha < 0.015) discard;
            float nearFade = smoothstep(10.0, 30.0, vFogDepth);
            float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
            vec3 col = mix(texel.rgb * uTint, uFogColor, clamp(fogFactor * 0.72, 0.0, 0.86));
            gl_FragColor = vec4(col, alpha * nearFade);
          }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    };
    return [makeCloudShader(tex1), makeCloudShader(tex2), makeCloudShader(tex3)];
  }, [tex1, tex2, tex3]);

  const geometries = useMemo(() => {
    let s = 20263;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    const buckets: (CloudBillboardItem & { bandMode: number })[][] = [[], [], []];

    const pushCloud = (
      x: number,
      y: number,
      z: number,
      sx: number,
      sy: number,
      opacity: number,
      bandMode: number
    ) => {
      const b = Math.floor(rand() * 3) % 3;
      buckets[b].push({
        x,
        y,
        z,
        scaleX: sx,
        scaleY: sy,
        phase: rand() * Math.PI * 2,
        opacity,
        bandMode,
      });
    };

    // Base vast billowing sunset cloud sea beneath 0m (-24m .. -4m)
    for (let i = 0; i < 92; i++) {
      const r = 18 + Math.sqrt(rand()) * 210;
      const ang = rand() * Math.PI * 2;
      const w = 28 + rand() * 38;
      pushCloud(Math.cos(ang) * r, -22 + rand() * 16, Math.sin(ang) * r, w, w * (0.48 + rand() * 0.16), 0.76, 0);
    }

    // Infinite altitude-wrapped cloud strata surrounding the entire 0m..662m..∞ tower!
    for (let i = 0; i < 126; i++) {
      const r = 46 + rand() * 130;
      const ang = rand() * Math.PI * 2;
      const w = 22 + rand() * 26;
      const y = rand() * 180;
      pushCloud(Math.cos(ang) * r, y, Math.sin(ang) * r, w, w * (0.42 + rand() * 0.14), 0.56, 1);
    }

    return buckets.map((list) => {
      const basePlane = new THREE.PlaneGeometry(1, 1);
      const instGeom = new THREE.InstancedBufferGeometry();
      instGeom.index = basePlane.index;
      instGeom.attributes.position = basePlane.attributes.position;
      instGeom.attributes.uv = basePlane.attributes.uv;

      const offsets = new Float32Array(list.length * 3);
      const params = new Float32Array(list.length * 3);
      const opacities = new Float32Array(list.length);
      const modes = new Float32Array(list.length);

      list.forEach((c, i) => {
        offsets[i * 3] = c.x;
        offsets[i * 3 + 1] = c.y;
        offsets[i * 3 + 2] = c.z;
        params[i * 3] = c.scaleX;
        params[i * 3 + 1] = c.scaleY;
        params[i * 3 + 2] = c.phase;
        opacities[i] = c.opacity;
        modes[i] = c.bandMode;
      });

      instGeom.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
      instGeom.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 3));
      instGeom.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(opacities, 1));
      instGeom.setAttribute('aBandMode', new THREE.InstancedBufferAttribute(modes, 1));
      instGeom.instanceCount = list.length;
      return instGeom;
    });
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const focusY = runtimeRef.focusAltitudeY;
    for (const mat of materials) {
      mat.uniforms.uTime.value = t;
      mat.uniforms.uFocusY.value = focusY;
      mat.uniforms.uFogColor.value.copy(_fogCol);
    }
  });

  return (
    <group name="volumetric-cloud-sea">
      {geometries.map((g, idx) => (
        <mesh key={idx} geometry={g} material={materials[idx]} frustumCulled={false} renderOrder={1} />
      ))}
    </group>
  );
}

/**
 * Altitude-following atmospheric motes (warm golden pollen in low zones, crisp snow flurries in Snowpeak,
 * radiant gold motes in Celestial Temple & Endless Ascent!).
 */
function FloatingAtmosphericMotes() {
  const pointsRef = useRef<THREE.Points>(null);
  const matRef = useRef<THREE.PointsMaterial>(null);
  const count = 320;

  const { positions, seeds } = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const sd = new Float32Array(count * 4); // phase, speed, radius, angle
    let s = 4249;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    for (let i = 0; i < count; i++) {
      const r = 4 + rand() * 34;
      const ang = rand() * Math.PI * 2;
      const relY = -22 + rand() * 58;
      pos[i * 3] = Math.cos(ang) * r;
      pos[i * 3 + 1] = relY;
      pos[i * 3 + 2] = Math.sin(ang) * r;

      sd[i * 4] = rand() * Math.PI * 2;
      sd[i * 4 + 1] = 0.4 + rand() * 0.9;
      sd[i * 4 + 2] = r;
      sd[i * 4 + 3] = ang;
    }
    return { positions: pos, seeds: sd };
  }, []);

  const _moteTargetCol = useMemo(() => new THREE.Color('#ffe89c'), []);

  useFrame((state, delta) => {
    const pts = pointsRef.current;
    if (!pts) return;
    const attr = pts.geometry.attributes.position as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = state.clock.elapsedTime;
    const dt = Math.min(delta, 0.05);

    const lead = runtimeRef.party[Math.min(runtimeRef.activeLeadIndex, runtimeRef.partySize - 1)];
    const centerX = lead.pos.x;
    const centerY = lead.pos.y;
    const centerZ = lead.pos.z;
    const isSnow = centerY >= 435 && centerY < 550;

    for (let i = 0; i < count; i++) {
      const phase = seeds[i * 4];
      const speed = seeds[i * 4 + 1];
      const radius = seeds[i * 4 + 2];
      const ang = seeds[i * 4 + 3] + t * 0.04;

      // Snowpeak drifts gently downward; all other zones float softly upward!
      const vy = isSnow ? -speed * 1.9 : speed * 0.85;
      let ny = arr[i * 3 + 1] + dt * vy;
      if (ny > centerY + 34) ny = centerY - 22;
      if (ny < centerY - 24) ny = centerY + 32;

      arr[i * 3] = centerX + Math.cos(ang) * radius + Math.sin(t * 0.8 + phase) * 1.1;
      arr[i * 3 + 1] = ny;
      arr[i * 3 + 2] = centerZ + Math.sin(ang) * radius + Math.cos(t * 0.7 + phase) * 1.1;
    }
    attr.needsUpdate = true;

    if (matRef.current) {
      _moteTargetCol.set(isSnow ? '#eef8ff' : centerY >= 550 ? '#fff0a8' : '#ffe399');
      matRef.current.color.lerp(_moteTargetCol, dt * 3.0);
    }
  });

  return (
    <points ref={pointsRef} frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        ref={matRef}
        color="#ffe89c"
        size={0.34}
        sizeAttenuation
        transparent
        opacity={0.86}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
}

/**
 * Dynamic Contact Shadows projected straight beneath ALL active 1–4 party members via Rapier raycast.
 * Acts both as crisp visual grounding and as a jump landing-spot indicator!
 */
export function PlayerContactShadows() {
  const { rapier, world } = useRapier();
  const partySize = useGameStore((s) => s.partySize);
  const shadowRefs = useRef<(THREE.Mesh | null)[]>([null, null, null, null]);

  const shadowMats = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(20, 14, 18, 0.62)');
    grad.addColorStop(0.55, 'rgba(20, 14, 18, 0.28)');
    grad.addColorStop(1, 'rgba(20, 14, 18, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    return Array.from(
      { length: PHYSICS.MAX_PARTY_SIZE },
      () => new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
  }, []);

  useFrame(() => {
    const n = runtimeRef.partySize;
    for (let i = 0; i < PHYSICS.MAX_PARTY_SIZE; i++) {
      const mesh = shadowRefs.current[i];
      const mat = shadowMats[i];
      if (!mesh) continue;
      if (i >= n) {
        mesh.visible = false;
        continue;
      }

      const pos = runtimeRef.party[i].pos;
      const ray = new rapier.Ray({ x: pos.x, y: pos.y - 0.2, z: pos.z }, { x: 0, y: -1, z: 0 });
      const hit = world.castRay(
        ray,
        9.5,
        true,
        undefined,
        undefined,
        undefined,
        runtimeRef.party[i].body ?? undefined,
        (collider) => {
          const parent = collider.parent();
          if (parent) {
            for (let k = 0; k < n; k++) {
              const pb = runtimeRef.party[k].body;
              if (pb && parent.handle === pb.handle) return false;
            }
          }
          return !collider.isSensor();
        }
      );

      if (!hit) {
        mesh.visible = false;
        continue;
      }

      const groundY = pos.y - 0.2 - hit.timeOfImpact;
      const heightAbove = Math.max(0, pos.y - PHYSICS.PLAYER_FOOT_OFFSET - groundY);
      mesh.visible = true;
      mesh.position.set(pos.x, groundY + 0.03, pos.z);
      const s = THREE.MathUtils.clamp(1.0 + heightAbove * 0.14, 0.9, 1.85);
      mesh.scale.set(s, s, 1);
      mat.opacity = THREE.MathUtils.clamp(0.95 - heightAbove * 0.11, 0.18, 0.95);
    }
  });

  return (
    <group name="party-contact-shadows">
      {Array.from({ length: partySize }, (_, i) => (
        <mesh
          key={i}
          ref={(el) => {
            shadowRefs.current[i] = el;
          }}
          rotation={[-Math.PI / 2, 0, 0]}
          material={shadowMats[i]}
        >
          <planeGeometry args={[1.05, 1.05]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * 6-Biome Altitude Atmosphere Controller (0m -> 662m -> Endless Ascent):
 * - 4K Ghibli Sunset Skybox
 * - Altitude-tracking 2048px DirectionalLight shadows centered on active lead character
 * - Smooth 6-biome volumetric fog, altitude-wrapped cloud sea & snow/golden motes
 * - Subtle ACES Filmic ToneMapping + refined Bloom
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
    const leadIdx = Math.min(runtimeRef.activeLeadIndex, runtimeRef.partySize - 1);
    const leadPos = runtimeRef.party[leadIdx].pos;
    const alt = Math.max(0, leadPos.y);
    const blend = 1 - Math.exp(-3.2 * dt);

    const sampled = sampleBiomeAtmosphere(alt);

    if (fogRef.current) {
      fogRef.current.color.lerp(_fogCol, blend);
      fogRef.current.density = THREE.MathUtils.lerp(fogRef.current.density, sampled.fogDensity, blend);
    }

    if (hemiRef.current) {
      hemiRef.current.color.lerp(_hemiSky, blend);
      hemiRef.current.groundColor.lerp(_hemiGnd, blend);
      hemiRef.current.intensity = THREE.MathUtils.lerp(hemiRef.current.intensity, sampled.hemiIntensity, blend);
    }

    if (sunRef.current && sunTargetRef.current) {
      _tmpVec.set(leadPos.x, leadPos.y, leadPos.z);
      sunTargetRef.current.position.lerp(_tmpVec, blend * 2.4);
      const tHigh = THREE.MathUtils.clamp((alt - 480) / 140, 0, 1);
      sunRef.current.position.set(
        sunTargetRef.current.position.x + 48,
        sunTargetRef.current.position.y + 36 - tHigh * 8,
        sunTargetRef.current.position.z - 64
      );
      sunRef.current.color.lerp(_sunCol, blend);
      sunRef.current.intensity = THREE.MathUtils.lerp(sunRef.current.intensity, sampled.sunIntensity, blend);
    }
  });

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#e2bc9c', 0.0034]} />
      <GhibliSkybox4K />

      <object3D ref={sunTargetRef} position={[0, 0, 0]} />
      <hemisphereLight ref={hemiRef} args={['#ffe0b8', '#476b59', 0.96]} />

      <directionalLight
        ref={sunRef}
        position={[48, 36, -64]}
        intensity={2.4}
        color="#ffd28e"
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={5}
        shadow-camera-far={185}
        shadow-camera-left={-40}
        shadow-camera-right={40}
        shadow-camera-top={40}
        shadow-camera-bottom={-40}
        shadow-bias={-0.0004}
      />

      {/* Subtle Cool Twilight Rim Bounce */}
      <directionalLight position={[-44, 18, 52]} intensity={0.44} color="#a9bce8" />

      <VolumetricBillboardCloudSea />
      <FloatingAtmosphericMotes />

      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={0.94} intensity={0.42} radius={0.64} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </>
  );
}
