import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import { useRapier } from '@react-three/rapier';
import { EffectComposer, Bloom, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { runtimeRef } from '../store/gameStore';

// 4-Zone Altitude Palette (0m Forest -> 68m Ruins -> 128m Gale Cliffs -> 190m Golden Temple)
const FOG_FOREST = new THREE.Color('#e3b896');
const FOG_RUINS = new THREE.Color('#db9b74');
const FOG_GALE = new THREE.Color('#c7a8ae');
const FOG_TEMPLE = new THREE.Color('#f7cc88');

const SUN_FOREST = new THREE.Color('#ffd08c');
const SUN_RUINS = new THREE.Color('#ffaa5e');
const SUN_GALE = new THREE.Color('#ffbf8a');
const SUN_TEMPLE = new THREE.Color('#ffe499');

const HEMI_SKY_FOREST = new THREE.Color('#ffdcb3');
const HEMI_SKY_RUINS = new THREE.Color('#ffc491');
const HEMI_SKY_GALE = new THREE.Color('#d9e0f5');
const HEMI_SKY_TEMPLE = new THREE.Color('#fff2c2');

const HEMI_GND_FOREST = new THREE.Color('#4c6b5d');
const HEMI_GND_RUINS = new THREE.Color('#5c4a5f');
const HEMI_GND_GALE = new THREE.Color('#4c5166');
const HEMI_GND_TEMPLE = new THREE.Color('#8a684a');

const _fogCol = new THREE.Color();
const _sunCol = new THREE.Color();
const _hemiSky = new THREE.Color();
const _hemiGnd = new THREE.Color();
const _tmpVec = new THREE.Vector3();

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
    scene.environmentIntensity = 0.56;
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
  speed: number;
  phase: number;
  opacity: number;
  tint: THREE.Color;
}

/**
 * Hand-Painted Multi-Layer Volumetric Billboard Cloud Sea Shader (ZERO plastic ellipsoids!).
 * Renders 165 camera-facing soft painterly RGBA cloud planes across 4 altitude bands
 * with gentle sunset drift, soft distance fade, and warm golden rim lighting.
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
          uTint: { value: new THREE.Color('#fff2e0') },
          uFogColor: { value: new THREE.Color('#e3b896') },
          uFogDensity: { value: 0.0038 },
        },
        vertexShader: `
          attribute vec3 aOffset;
          attribute vec3 aParams; // scaleX, scaleY, phase
          attribute float aOpacity;
          uniform float uTime;
          varying vec2 vUv;
          varying float vOpacity;
          varying float vFogDepth;
          void main() {
            vUv = uv;
            vOpacity = aOpacity;
            float driftX = sin(uTime * 0.045 + aParams.z) * 10.0;
            float bobY = cos(uTime * 0.14 + aParams.z * 1.3) * 1.1;
            vec3 worldCenter = aOffset + vec3(driftX, bobY, 0.0);
            vec4 mvCenter = modelViewMatrix * vec4(worldCenter, 1.0);
            // Soft camera-facing cylindrical billboard so clouds stay fluffy from every angle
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
            // Soft near-camera fade so walking through cloud bands feels wispy instead of sharp clipping
            float nearFade = smoothstep(8.0, 26.0, vFogDepth);
            float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
            vec3 col = mix(texel.rgb * uTint, uFogColor, clamp(fogFactor * 0.72, 0.0, 0.85));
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
    let s = 20261;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    const buckets: CloudBillboardItem[][] = [[], [], []];

    const pushCloud = (x: number, y: number, z: number, sx: number, sy: number, opacity: number) => {
      const b = Math.floor(rand() * 3) % 3;
      buckets[b].push({
        x,
        y,
        z,
        scaleX: sx,
        scaleY: sy,
        speed: 0.4 + rand() * 0.6,
        phase: rand() * Math.PI * 2,
        opacity,
        tint: new THREE.Color('#fff4e4'),
      });
    };

    // Stratum 1: Vast billowing sea of sunset clouds below 0m (-20m .. -3m)
    for (let i = 0; i < 90; i++) {
      const r = 16 + Math.sqrt(rand()) * 185;
      const ang = rand() * Math.PI * 2;
      const w = 26 + rand() * 34;
      pushCloud(Math.cos(ang) * r, -19 + rand() * 14, Math.sin(ang) * r, w, w * (0.48 + rand() * 0.18), 0.76);
    }

    // Stratum 2: Mid-sky drifting ruins mist ring (44m .. 78m)
    for (let i = 0; i < 36; i++) {
      const r = 42 + rand() * 110;
      const ang = rand() * Math.PI * 2;
      const w = 22 + rand() * 24;
      pushCloud(Math.cos(ang) * r, 44 + rand() * 34, Math.sin(ang) * r, w, w * 0.5, 0.62);
    }

    // Stratum 3: Gale canyon drifting cloud veil (108m .. 148m)
    for (let i = 0; i < 27; i++) {
      const r = 40 + rand() * 105;
      const ang = rand() * Math.PI * 2;
      const w = 20 + rand() * 22;
      pushCloud(Math.cos(ang) * r, 108 + rand() * 40, Math.sin(ang) * r, w, w * 0.45, 0.56);
    }

    // Stratum 4: High golden temple halo clouds (168m .. 198m)
    for (let i = 0; i < 21; i++) {
      const r = 38 + rand() * 98;
      const ang = rand() * Math.PI * 2;
      const w = 18 + rand() * 20;
      pushCloud(Math.cos(ang) * r, 168 + rand() * 28, Math.sin(ang) * r, w, w * 0.42, 0.52);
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

      list.forEach((c, i) => {
        offsets[i * 3] = c.x;
        offsets[i * 3 + 1] = c.y;
        offsets[i * 3 + 2] = c.z;
        params[i * 3] = c.scaleX;
        params[i * 3 + 1] = c.scaleY;
        params[i * 3 + 2] = c.phase;
        opacities[i] = c.opacity;
      });

      instGeom.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
      instGeom.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 3));
      instGeom.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(opacities, 1));
      instGeom.instanceCount = list.length;
      return instGeom;
    });
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    for (const mat of materials) {
      mat.uniforms.uTime.value = t;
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
 * Floating luminous golden light motes rising through all 4 zones, richest near the 205m Golden Temple.
 */
function FloatingGoldenMotes() {
  const pointsRef = useRef<THREE.Points>(null);
  const count = 380;

  const { positions, seeds } = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const sd = new Float32Array(count * 3);
    let s = 4242;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    for (let i = 0; i < count; i++) {
      const highBias = i < count * 0.45;
      const y = highBias ? 152 + rand() * 68 : 2 + rand() * 150;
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
      arr[i * 3 + 1] += dt * speed * 0.78;
      arr[i * 3 + 2] += Math.cos(t * 0.55 + phase) * dt * 0.35;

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
 * Crisp Grounded Contact Shadows projected straight beneath Player A & Player B via Rapier raycast.
 * Grounds both characters visually onto platforms AND acts as a clear platforming landing-spot indicator!
 */
export function PlayerContactShadows() {
  const { rapier, world } = useRapier();
  const shadowARef = useRef<THREE.Mesh>(null);
  const shadowBRef = useRef<THREE.Mesh>(null);

  const shadowMatA = useMemo(() => {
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
    return new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  }, []);

  const shadowMatB = useMemo(() => shadowMatA.clone(), [shadowMatA]);

  useFrame(() => {
    const updateBlob = (
      mesh: THREE.Mesh | null,
      mat: THREE.MeshBasicMaterial,
      pos: THREE.Vector3
    ) => {
      if (!mesh) return;
      const bodyA = runtimeRef.bodyA;
      const bodyB = runtimeRef.bodyB;
      const ray = new rapier.Ray({ x: pos.x, y: pos.y - 0.2, z: pos.z }, { x: 0, y: -1, z: 0 });
      const hit = world.castRay(
        ray,
        9.0,
        true,
        undefined,
        undefined,
        undefined,
        bodyA ?? undefined,
        (collider) => {
          const parent = collider.parent();
          if (bodyA && parent && parent.handle === bodyA.handle) return false;
          if (bodyB && parent && parent.handle === bodyB.handle) return false;
          return !collider.isSensor();
        }
      );

      if (!hit) {
        mesh.visible = false;
        return;
      }
      const groundY = pos.y - 0.2 - hit.timeOfImpact;
      const heightAbove = Math.max(0, pos.y - 0.81 - groundY);
      mesh.visible = true;
      mesh.position.set(pos.x, groundY + 0.03, pos.z);
      const s = THREE.MathUtils.clamp(1.0 + heightAbove * 0.14, 0.9, 1.85);
      mesh.scale.set(s, s, 1);
      mat.opacity = THREE.MathUtils.clamp(0.95 - heightAbove * 0.11, 0.18, 0.95);
    };

    updateBlob(shadowARef.current, shadowMatA, runtimeRef.posA);
    updateBlob(shadowBRef.current, shadowMatB, runtimeRef.posB);
  });

  return (
    <group>
      <mesh ref={shadowARef} rotation={[-Math.PI / 2, 0, 0]} material={shadowMatA}>
        <planeGeometry args={[1.05, 1.05]} />
      </mesh>
      <mesh ref={shadowBRef} rotation={[-Math.PI / 2, 0, 0]} material={shadowMatB}>
        <planeGeometry args={[1.05, 1.05]} />
      </mesh>
    </group>
  );
}

/**
 * 4-Zone Altitude Atmosphere Controller (0-52m / 52-106m / 106-158m / 158-205m):
 * - 4K Ghibli Sunset Skybox
 * - Dynamic altitude-tracking 2048px DirectionalLight shadows
 * - 4-zone volumetric height fog + 174 hand-painted soft billboard clouds + golden light motes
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
    const alt = Math.max(0, runtimeRef.posA.y);
    const blend = 1 - Math.exp(-3.5 * dt);

    const tRuins = THREE.MathUtils.clamp((alt - 34) / 42, 0, 1);
    const tGale = THREE.MathUtils.clamp((alt - 94) / 38, 0, 1);
    const tTemple = THREE.MathUtils.clamp((alt - 148) / 42, 0, 1);

    _fogCol.copy(FOG_FOREST).lerp(FOG_RUINS, tRuins).lerp(FOG_GALE, tGale).lerp(FOG_TEMPLE, tTemple);
    _sunCol.copy(SUN_FOREST).lerp(SUN_RUINS, tRuins).lerp(SUN_GALE, tGale).lerp(SUN_TEMPLE, tTemple);
    _hemiSky.copy(HEMI_SKY_FOREST).lerp(HEMI_SKY_RUINS, tRuins).lerp(HEMI_SKY_GALE, tGale).lerp(HEMI_SKY_TEMPLE, tTemple);
    _hemiGnd.copy(HEMI_GND_FOREST).lerp(HEMI_GND_RUINS, tRuins).lerp(HEMI_GND_GALE, tGale).lerp(HEMI_GND_TEMPLE, tTemple);

    const targetFogDensity = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.0038, 0.0030, tRuins), 0.0032, tGale),
      0.0019,
      tTemple
    );

    if (fogRef.current) {
      fogRef.current.color.lerp(_fogCol, blend);
      fogRef.current.density = THREE.MathUtils.lerp(fogRef.current.density, targetFogDensity, blend);
    }

    if (hemiRef.current) {
      hemiRef.current.color.lerp(_hemiSky, blend);
      hemiRef.current.groundColor.lerp(_hemiGnd, blend);
      hemiRef.current.intensity = THREE.MathUtils.lerp(hemiRef.current.intensity, 0.94 + tTemple * 0.28, blend);
    }

    if (sunRef.current && sunTargetRef.current) {
      _tmpVec.set(runtimeRef.posA.x, runtimeRef.posA.y, runtimeRef.posA.z);
      sunTargetRef.current.position.lerp(_tmpVec, blend * 2.2);
      sunRef.current.position.set(
        sunTargetRef.current.position.x + 48,
        sunTargetRef.current.position.y + 34 - tTemple * 7,
        sunTargetRef.current.position.z - 64
      );
      sunRef.current.color.lerp(_sunCol, blend);
      sunRef.current.intensity = THREE.MathUtils.lerp(
        sunRef.current.intensity,
        2.38 + tRuins * 0.22 + tTemple * 0.55,
        blend
      );
    }
  });

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#e3b896', 0.0038]} />
      <GhibliSkybox4K />

      <object3D ref={sunTargetRef} position={[0, 0, 0]} />
      <hemisphereLight ref={hemiRef} args={['#ffdcb3', '#4c6b5d', 0.96]} />

      <directionalLight
        ref={sunRef}
        position={[48, 36, -64]}
        intensity={2.4}
        color="#ffd08c"
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-camera-near={5}
        shadow-camera-far={180}
        shadow-camera-left={-38}
        shadow-camera-right={38}
        shadow-camera-top={38}
        shadow-camera-bottom={-38}
        shadow-bias={-0.0004}
      />

      {/* Subtle Cool Twilight Rim Bounce */}
      <directionalLight position={[-44, 18, 52]} intensity={0.44} color="#a9bce8" />

      <VolumetricBillboardCloudSea />
      <FloatingGoldenMotes />

      <EffectComposer multisampling={0}>
        <Bloom mipmapBlur luminanceThreshold={0.94} intensity={0.42} radius={0.64} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      </EffectComposer>
    </>
  );
}
