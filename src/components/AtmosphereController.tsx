import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import { useRapier } from '@react-three/rapier';
import type RAPIER from '@dimforge/rapier3d-compat';
import { EffectComposer, Bloom, N8AO, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { EpicVistas } from './EpicVistas';

interface BiomeAtmosphere {
  alt: number;
  fog: THREE.Color;
  sun: THREE.Color;
  hemiSky: THREE.Color;
  hemiGnd: THREE.Color;
  rimBounce: THREE.Color;
  fogDensity: number;
  sunIntensity: number;
  hemiIntensity: number;
}

const BIOME_CURVE: BiomeAtmosphere[] = [
  {
    alt: 0,
    fog: new THREE.Color('#e6b292'),
    sun: new THREE.Color('#ffc470'),
    hemiSky: new THREE.Color('#ffd4ad'),
    hemiGnd: new THREE.Color('#2c3c4f'),
    rimBounce: new THREE.Color('#7f9be0'),
    fogDensity: 0.0029,
    sunIntensity: 2.85,
    hemiIntensity: 0.78,
  },
  {
    alt: 110,
    fog: new THREE.Color('#d2b5a8'),
    sun: new THREE.Color('#ffb869'),
    hemiSky: new THREE.Color('#c8e4ec'),
    hemiGnd: new THREE.Color('#293d52'),
    rimBounce: new THREE.Color('#7aa6db'),
    fogDensity: 0.0026,
    sunIntensity: 2.95,
    hemiIntensity: 0.82,
  },
  {
    alt: 220,
    fog: new THREE.Color('#dc8d6c'),
    sun: new THREE.Color('#ff9d4a'),
    hemiSky: new THREE.Color('#ffbd8a'),
    hemiGnd: new THREE.Color('#3c2b4a'),
    rimBounce: new THREE.Color('#9582d1'),
    fogDensity: 0.0024,
    sunIntensity: 3.1,
    hemiIntensity: 0.78,
  },
  {
    alt: 330,
    fog: new THREE.Color('#c28894'),
    sun: new THREE.Color('#ffaa66'),
    hemiSky: new THREE.Color('#dcbcd8'),
    hemiGnd: new THREE.Color('#2e2d4f'),
    rimBounce: new THREE.Color('#8e96db'),
    fogDensity: 0.0023,
    sunIntensity: 3.0,
    hemiIntensity: 0.82,
  },
  {
    alt: 440,
    fog: new THREE.Color('#b8cee8'),
    sun: new THREE.Color('#ffdcb8'),
    hemiSky: new THREE.Color('#cde6ff'),
    hemiGnd: new THREE.Color('#344870'),
    rimBounce: new THREE.Color('#88b8f5'),
    fogDensity: 0.002,
    sunIntensity: 3.1,
    hemiIntensity: 0.94,
  },
  {
    alt: 550,
    fog: new THREE.Color('#f0c082'),
    sun: new THREE.Color('#ffe28c'),
    hemiSky: new THREE.Color('#fff0bd'),
    hemiGnd: new THREE.Color('#4a3c5e'),
    rimBounce: new THREE.Color('#9eb4f2'),
    fogDensity: 0.0014,
    sunIntensity: 3.35,
    hemiIntensity: 1.0,
  },
];

// Module-level zero-GC scratch pool
const _fogCol = new THREE.Color();
const _sunCol = new THREE.Color();
const _hemiSky = new THREE.Color();
const _hemiGnd = new THREE.Color();
const _rimCol = new THREE.Color();
const _tmpVec = new THREE.Vector3();
const _dustTargetCol = new THREE.Color('#ffe599');
const _petalTargetCol = new THREE.Color('#ffdce8');
const _contactHandles = new Set<number>();
const _downDir = { x: 0, y: -1, z: 0 };

/** Shared live biome lighting & fog uniforms consumed by GPU-instanced Grass Sea & shaders */
export const sharedAtmosphereUniforms = {
  uFogColor: { value: new THREE.Color('#e6b292') },
  uFogDensity: { value: 0.0029 },
  uSunColor: { value: new THREE.Color('#ffc470') },
  uHemiSky: { value: new THREE.Color('#ffd4ad') },
  uHemiGnd: { value: new THREE.Color('#2c3c4f') },
};

function filterContactCollider(collider: { parent: () => { handle: number } | null; isSensor: () => boolean }) {
  const parent = collider.parent();
  if (parent && _contactHandles.has(parent.handle)) return false;
  return !collider.isSensor();
}

function sampleBiomeAtmosphere(altitude: number) {
  const alt = Math.max(0, altitude);
  let i = 0;
  while (i < BIOME_CURVE.length - 2 && alt >= BIOME_CURVE[i + 1].alt) {
    i++;
  }
  const a = BIOME_CURVE[i];
  const b = BIOME_CURVE[i + 1];
  const t = THREE.MathUtils.clamp((alt - a.alt) / Math.max(1, b.alt - a.alt), 0, 1);
  const s = t * t * (3 - 2 * t);

  _fogCol.copy(a.fog).lerp(b.fog, s);
  _sunCol.copy(a.sun).lerp(b.sun, s);
  _hemiSky.copy(a.hemiSky).lerp(b.hemiSky, s);
  _hemiGnd.copy(a.hemiGnd).lerp(b.hemiGnd, s);
  _rimCol.copy(a.rimBounce).lerp(b.rimBounce, s);

  return {
    fogDensity: THREE.MathUtils.lerp(a.fogDensity, b.fogDensity, s),
    sunIntensity: THREE.MathUtils.lerp(a.sunIntensity, b.sunIntensity, s),
    hemiIntensity: THREE.MathUtils.lerp(a.hemiIntensity, b.hemiIntensity, s),
  };
}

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
    scene.environmentIntensity = 0.68;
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
 * Hand-Painted Multi-Layer Volumetric Billboard Cloud Sea (3 Instanced Draw Calls, zero shadows).
 */
function VolumetricBillboardCloudSea() {
  const qualityTier = useGameStore((s) => s.qualityTier);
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
          uFogColor: { value: new THREE.Color('#e6b292') },
          uFogDensity: { value: 0.0024 },
        },
        vertexShader: `
          attribute vec3 aOffset;
          attribute vec3 aParams;
          attribute float aOpacity;
          attribute float aBandMode;
          uniform float uTime;
          uniform float uFocusY;
          varying vec2 vUv;
          varying float vOpacity;
          varying float vFogDepth;
          void main() {
            vUv = uv;
            vOpacity = aOpacity;
            float driftX = sin(uTime * 0.045 + aParams.z) * 12.0;
            float bobY = cos(uTime * 0.14 + aParams.z * 1.3) * 1.2;
            float worldY = aOffset.y;
            if (aBandMode > 0.5) {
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
            float nearFade = smoothstep(10.0, 32.0, vFogDepth);
            float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
            vec3 col = mix(texel.rgb * uTint, uFogColor, clamp(fogFactor * 0.68, 0.0, 0.84));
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

  const { geometries, fullCounts } = useMemo(() => {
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

    for (let i = 0; i < 84; i++) {
      const r = 18 + Math.sqrt(rand()) * 220;
      const ang = rand() * Math.PI * 2;
      const w = 28 + rand() * 40;
      pushCloud(Math.cos(ang) * r, -22 + rand() * 16, Math.sin(ang) * r, w, w * (0.48 + rand() * 0.16), 0.78, 0);
    }

    for (let i = 0; i < 102; i++) {
      const r = 46 + rand() * 135;
      const ang = rand() * Math.PI * 2;
      const w = 22 + rand() * 26;
      const y = rand() * 180;
      pushCloud(Math.cos(ang) * r, y, Math.sin(ang) * r, w, w * (0.42 + rand() * 0.14), 0.54, 1);
    }

    const geoms = buckets.map((list) => {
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

    return { geometries: geoms, fullCounts: buckets.map((b) => b.length) };
  }, []);

  // Scale billboard count cleanly by quality tier (zero geometry rebuild)
  useEffect(() => {
    const ratio = qualityTier === 'low' ? 0.55 : 1.0;
    geometries.forEach((g, idx) => {
      g.instanceCount = Math.max(12, Math.round(fullCounts[idx] * ratio));
    });
  }, [qualityTier, geometries, fullCounts]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const focusY = runtimeRef.focusAltitudeY;
    for (let i = 0; i < materials.length; i++) {
      const mat = materials[i];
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

function createFeatheredParticleTexture(kind: 'orb' | 'petal'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  if (kind === 'orb') {
    const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
    grad.addColorStop(0.0, 'rgba(255, 252, 232, 1.0)');
    grad.addColorStop(0.25, 'rgba(255, 232, 175, 0.85)');
    grad.addColorStop(0.58, 'rgba(255, 198, 118, 0.28)');
    grad.addColorStop(1.0, 'rgba(255, 180, 96, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  } else {
    ctx.save();
    ctx.translate(64, 64);
    ctx.rotate(-0.45);
    const halo = ctx.createRadialGradient(0, 0, 4, 0, 0, 52);
    halo.addColorStop(0.0, 'rgba(255, 245, 242, 0.95)');
    halo.addColorStop(0.55, 'rgba(255, 214, 224, 0.45)');
    halo.addColorStop(1.0, 'rgba(255, 200, 215, 0.0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.ellipse(0, 0, 26, 46, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 244, 248, 0.92)';
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.bezierCurveTo(22, -16, 20, 20, 0, 34);
    ctx.bezierCurveTo(-20, 20, -22, -16, 0, -34);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function FloatingAtmosphericParticles() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const dustRef = useRef<THREE.Points>(null);
  const petalRef = useRef<THREE.Points>(null);
  const dustMatRef = useRef<THREE.PointsMaterial>(null);
  const petalMatRef = useRef<THREE.PointsMaterial>(null);

  const dustMax = 180;
  const petalMax = 110;

  const { orbTex, petalTex, dustPos, dustSeeds, petalPos, petalSeeds } = useMemo(() => {
    const oTex = createFeatheredParticleTexture('orb');
    const pTex = createFeatheredParticleTexture('petal');

    let s = 4249;
    const rand = () => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };

    const makeField = (n: number, maxR: number) => {
      const pos = new Float32Array(n * 3);
      const sd = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        const r = 3.5 + rand() * maxR;
        const ang = rand() * Math.PI * 2;
        const relY = -18 + rand() * 52;
        pos[i * 3] = Math.cos(ang) * r;
        pos[i * 3 + 1] = relY;
        pos[i * 3 + 2] = Math.sin(ang) * r;

        sd[i * 4] = rand() * Math.PI * 2;
        sd[i * 4 + 1] = 0.45 + rand() * 0.9;
        sd[i * 4 + 2] = r;
        sd[i * 4 + 3] = ang;
      }
      return { pos, sd };
    };

    const d = makeField(dustMax, 30);
    const p = makeField(petalMax, 26);

    return {
      orbTex: oTex,
      petalTex: pTex,
      dustPos: d.pos,
      dustSeeds: d.sd,
      petalPos: p.pos,
      petalSeeds: p.sd,
    };
  }, []);

  useEffect(() => {
    return () => {
      orbTex.dispose();
      petalTex.dispose();
    };
  }, [orbTex, petalTex]);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const dt = Math.min(delta, 0.05);
    const lead = runtimeRef.party[Math.min(runtimeRef.activeLeadIndex, runtimeRef.partySize - 1)];
    const cx = lead.pos.x;
    const cy = lead.pos.y;
    const cz = lead.pos.z;
    const isSnow = cy >= 435 && cy < 550;
    const ratio = qualityTier === 'low' ? 0.45 : qualityTier === 'ultra' ? 1.0 : 0.78;
    const activeDust = Math.round(dustMax * ratio);
    const activePetals = Math.round(petalMax * ratio);

    if (dustRef.current) {
      dustRef.current.geometry.setDrawRange(0, activeDust);
      const attr = dustRef.current.geometry.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < activeDust; i++) {
        const ph = dustSeeds[i * 4];
        const sp = dustSeeds[i * 4 + 1];
        const rad = dustSeeds[i * 4 + 2];
        const ang = dustSeeds[i * 4 + 3] + t * 0.035;
        let ny = arr[i * 3 + 1] + dt * sp * 0.72;
        if (ny > cy + 32) ny = cy - 18;
        if (ny < cy - 22) ny = cy + 30;
        arr[i * 3] = cx + Math.cos(ang) * rad + Math.sin(t * 0.75 + ph) * 1.1;
        arr[i * 3 + 1] = ny;
        arr[i * 3 + 2] = cz + Math.sin(ang) * rad + Math.cos(t * 0.65 + ph) * 1.1;
      }
      attr.needsUpdate = true;
    }

    if (petalRef.current) {
      petalRef.current.geometry.setDrawRange(0, activePetals);
      const attr = petalRef.current.geometry.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < activePetals; i++) {
        const ph = petalSeeds[i * 4];
        const sp = petalSeeds[i * 4 + 1];
        const rad = petalSeeds[i * 4 + 2];
        const ang = petalSeeds[i * 4 + 3] + t * (isSnow ? 0.09 : 0.055);
        const vy = isSnow ? -sp * 2.4 : -sp * 0.65;
        let ny = arr[i * 3 + 1] + dt * vy;
        if (ny < cy - 18) ny = cy + 28;
        if (ny > cy + 32) ny = cy - 16;
        arr[i * 3] = cx + Math.cos(ang) * rad + Math.sin(t * 1.25 + ph) * 1.65;
        arr[i * 3 + 1] = ny;
        arr[i * 3 + 2] = cz + Math.sin(ang) * rad + Math.cos(t * 1.05 + ph) * 1.65;
      }
      attr.needsUpdate = true;
    }

    if (dustMatRef.current) {
      _dustTargetCol.set(cy >= 550 ? '#fff2aa' : isSnow ? '#d4eeff' : '#ffe08c');
      dustMatRef.current.color.lerp(_dustTargetCol, dt * 3.0);
    }
    if (petalMatRef.current) {
      _petalTargetCol.set(isSnow ? '#f2faff' : cy >= 550 ? '#fff0ba' : '#ffd8e4');
      petalMatRef.current.color.lerp(_petalTargetCol, dt * 3.0);
    }
  });

  return (
    <group name="feathered-atmospheric-particles">
      <points ref={dustRef} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[dustPos, 3]} />
        </bufferGeometry>
        <pointsMaterial
          ref={dustMatRef}
          map={orbTex}
          color="#ffe08c"
          size={0.78}
          sizeAttenuation
          transparent
          opacity={0.82}
          alphaTest={0.01}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>

      <points ref={petalRef} frustumCulled={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[petalPos, 3]} />
        </bufferGeometry>
        <pointsMaterial
          ref={petalMatRef}
          map={petalTex}
          color="#ffd8e4"
          size={0.56}
          sizeAttenuation
          transparent
          opacity={0.86}
          alphaTest={0.02}
          depthWrite={false}
        />
      </points>
    </group>
  );
}

/**
 * Zero-GC Dynamic Contact Shadows projected straight beneath ALL active 1–4 party members.
 */
export function PlayerContactShadows() {
  const { rapier, world } = useRapier();
  const partySize = useGameStore((s) => s.partySize);
  const shadowRefs = useRef<(THREE.Mesh | null)[]>([null, null, null, null]);
  const rayRef = useRef<RAPIER.Ray | null>(null);

  const shadowMats = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(12, 14, 24, 0.78)');
    grad.addColorStop(0.55, 'rgba(12, 14, 24, 0.36)');
    grad.addColorStop(1, 'rgba(12, 14, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(canvas);
    return Array.from(
      { length: PHYSICS.MAX_PARTY_SIZE },
      () => new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
  }, []);

  useFrame(() => {
    if (!rayRef.current) {
      rayRef.current = new rapier.Ray({ x: 0, y: 0, z: 0 }, _downDir);
    }
    const ray = rayRef.current;
    const n = runtimeRef.partySize;
    _contactHandles.clear();
    for (let k = 0; k < n; k++) {
      const pb = runtimeRef.party[k].body;
      if (pb) _contactHandles.add(pb.handle);
    }

    for (let i = 0; i < PHYSICS.MAX_PARTY_SIZE; i++) {
      const mesh = shadowRefs.current[i];
      const mat = shadowMats[i];
      if (!mesh) continue;
      if (i >= n) {
        mesh.visible = false;
        continue;
      }

      const pos = runtimeRef.party[i].pos;
      ray.origin.x = pos.x;
      ray.origin.y = pos.y - 0.2;
      ray.origin.z = pos.z;

      const hit = world.castRay(
        ray,
        9.5,
        true,
        undefined,
        undefined,
        undefined,
        runtimeRef.party[i].body ?? undefined,
        filterContactCollider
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
 * Production 60 FPS Atmosphere & Lighting Controller with 3 Quality Tiers:
 * - 'low'   (流畅): 1024px shadow ±24m, native renderer ToneMapping (ZERO EffectComposer FBO overhead!)
 * - 'high'  (高清 DEFAULT): 1536px shadow ±28m, lightweight half-res Bloom + ACES ToneMapping (NO heavy N8AO!)
 * - 'ultra' (极致): 2048px shadow ±30m, halfRes N8AO + Bloom + ACES ToneMapping
 */
export function AtmosphereController() {
  const { scene } = useThree();
  const qualityTier = useGameStore((s) => s.qualityTier);
  const sunRef = useRef<THREE.DirectionalLight>(null);
  const sunTargetRef = useRef<THREE.Object3D>(null);
  const rimLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);

  const shadowMapSize = qualityTier === 'low' ? 1024 : qualityTier === 'ultra' ? 2048 : 1536;
  const shadowHalfExtent = qualityTier === 'low' ? 24 : qualityTier === 'ultra' ? 30 : 28;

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
      sharedAtmosphereUniforms.uFogColor.value.copy(fogRef.current.color);
      sharedAtmosphereUniforms.uFogDensity.value = fogRef.current.density;
    }

    if (hemiRef.current) {
      hemiRef.current.color.lerp(_hemiSky, blend);
      hemiRef.current.groundColor.lerp(_hemiGnd, blend);
      hemiRef.current.intensity = THREE.MathUtils.lerp(hemiRef.current.intensity, sampled.hemiIntensity, blend);
      sharedAtmosphereUniforms.uHemiSky.value.copy(hemiRef.current.color);
      sharedAtmosphereUniforms.uHemiGnd.value.copy(hemiRef.current.groundColor);
    }

    if (rimLightRef.current) {
      rimLightRef.current.color.lerp(_rimCol, blend);
    }

    if (sunRef.current && sunTargetRef.current) {
      _tmpVec.set(leadPos.x, leadPos.y, leadPos.z);
      sunTargetRef.current.position.lerp(_tmpVec, blend * 2.5);
      const tHigh = THREE.MathUtils.clamp((alt - 480) / 140, 0, 1);
      sunRef.current.position.set(
        sunTargetRef.current.position.x + 48,
        sunTargetRef.current.position.y + 34 - tHigh * 7,
        sunTargetRef.current.position.z - 64
      );
      sunRef.current.color.lerp(_sunCol, blend);
      sunRef.current.intensity = THREE.MathUtils.lerp(sunRef.current.intensity, sampled.sunIntensity, blend);
      sharedAtmosphereUniforms.uSunColor.value.copy(sunRef.current.color);
    }
  });

  return (
    <>
      <fogExp2 ref={fogRef} attach="fog" args={['#e6b292', 0.0029]} />
      <GhibliSkybox4K />

      <object3D ref={sunTargetRef} position={[0, 0, 0]} />
      <hemisphereLight ref={hemiRef} args={['#ffd4ad', '#2c3c4f', 0.8]} />

      <directionalLight
        key={`sun-${shadowMapSize}`}
        ref={sunRef}
        position={[48, 34, -64]}
        intensity={2.95}
        color="#ffc470"
        castShadow
        shadow-mapSize-width={shadowMapSize}
        shadow-mapSize-height={shadowMapSize}
        shadow-camera-near={5}
        shadow-camera-far={155}
        shadow-camera-left={-shadowHalfExtent}
        shadow-camera-right={shadowHalfExtent}
        shadow-camera-top={shadowHalfExtent}
        shadow-camera-bottom={-shadowHalfExtent}
        shadow-bias={-0.00025}
        shadow-normalBias={0.025}
      />

      <directionalLight ref={rimLightRef} position={[-44, 16, 52]} intensity={0.62} color="#7f9be0" />

      <VolumetricBillboardCloudSea />
      <EpicVistas />
      <FloatingAtmosphericParticles />

      {qualityTier === 'high' && (
        <EffectComposer multisampling={0} resolutionScale={0.5}>
          <Bloom mipmapBlur luminanceThreshold={0.96} intensity={0.42} radius={0.64} />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      )}

      {qualityTier === 'ultra' && (
        <EffectComposer multisampling={0}>
          <N8AO halfRes aoRadius={1.45} intensity={1.85} distanceFalloff={1.08} quality="low" />
          <Bloom mipmapBlur luminanceThreshold={0.96} intensity={0.44} radius={0.66} />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      )}
    </>
  );
}
