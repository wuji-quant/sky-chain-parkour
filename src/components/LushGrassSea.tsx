import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { LevelStage } from '../level/levelData';
import { MEADOW_GROUND_BLEND_GLSL } from '../graphics/ghibliMaterials';
import { sharedAtmosphereUniforms } from './AtmosphereController';
import { useGameStore } from '../store/gameStore';

export interface GrassSharedUniforms {
  uWindTime: { value: number };
  uPlayerPos: { value: THREE.Vector3[] };
}

function makeSeededRand(seed: number) {
  let s = (seed * 9301 + 49297) % 233280;
  if (s <= 0) s += 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

/**
 * Builds a sleek 3-segment curved, tapered, pointed Studio Ghibli grass blade (7 verts, 5 tris!).
 * Stores normalized blade height `t` in UV.y (0 = root buried in earth, 1 = sunlit pointed tip).
 */
let _bladeGeomCache: THREE.BufferGeometry | null = null;
function getCurvedGrassBladeGeometry(): THREE.BufferGeometry {
  if (_bladeGeomCache) return _bladeGeomCache;

  const w0 = 0.056; // half-width at root (total 11.2cm wide painterly blade)
  const w1 = 0.046;
  const w2 = 0.026;
  const h = 0.52;

  // 3 vertical segments with graceful forward parabolic arch
  const positions = new Float32Array([
    // Row 0 (t = 0.00)
    -w0, 0.0, 0.0,
    w0, 0.0, 0.0,
    // Row 1 (t = 0.36)
    -w1, h * 0.36, 0.024,
    w1, h * 0.36, 0.024,
    // Row 2 (t = 0.72)
    -w2, h * 0.72, 0.088,
    w2, h * 0.72, 0.088,
    // Tip (t = 1.00)
    0.0, h, 0.175,
  ]);

  const uvs = new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    0.0, 0.36,
    1.0, 0.36,
    0.0, 0.72,
    1.0, 0.72,
    0.5, 1.0,
  ]);

  // Gently tilted cross-blade normals give lush round volume under sunlight
  const normals = new Float32Array([
    -0.32, 0.68, 0.66,
    0.32, 0.68, 0.66,
    -0.28, 0.66, 0.69,
    0.28, 0.66, 0.69,
    -0.22, 0.62, 0.75,
    0.22, 0.62, 0.75,
    0.0, 0.56, 0.83,
  ]);

  const indices = [
    0, 1, 2,
    1, 3, 2,
    2, 3, 4,
    3, 5, 4,
    4, 5, 6,
  ];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setIndex(indices);
  _bladeGeomCache = geom;
  return geom;
}

let _grassSeaMatCache: THREE.ShaderMaterial | null = null;

function getGrassSeaMaterial(
  groundMap: THREE.Texture,
  sharedUniforms: GrassSharedUniforms
): THREE.ShaderMaterial {
  if (_grassSeaMatCache) {
    _grassSeaMatCache.uniforms.uGroundMap.value = groundMap;
    return _grassSeaMatCache;
  }

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uWindTime: sharedUniforms.uWindTime,
      uPlayerPos: sharedUniforms.uPlayerPos,
      uGroundMap: { value: groundMap },
      uFogColor: sharedAtmosphereUniforms.uFogColor,
      uFogDensity: sharedAtmosphereUniforms.uFogDensity,
      uSunColor: sharedAtmosphereUniforms.uSunColor,
      uHemiSky: sharedAtmosphereUniforms.uHemiSky,
      uHemiGnd: sharedAtmosphereUniforms.uHemiGnd,
      uSunDir: sharedAtmosphereUniforms.uSunDir,
    },
    vertexShader: `
      attribute vec3 aRootPos;
      attribute vec4 aBladeMeta; // x = yaw, y = scaleH, z = scaleW, w = phase
      attribute vec3 aTipTint;

      uniform float uWindTime;
      uniform vec3 uPlayerPos[4];

      varying float vT;
      varying float vGust;
      varying float vFogDepth;
      varying vec3 vRootWorld;
      varying vec3 vTipTint;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      ${MEADOW_GROUND_BLEND_GLSL}

      void main() {
        float t = uv.y;
        vT = t;
        vRootWorld = aRootPos;
        vTipTint = aTipTint;

        // Smooth distance fade (38m -> 58m) shrinks faraway blades cleanly into earth -> zero popping & zero overdraw!
        float camDist = distance(cameraPosition, aRootPos);
        float distFade = smoothstep(58.0, 36.0, camDist);

        float yaw = aBladeMeta.x;
        float scH = aBladeMeta.y * distFade;
        float scW = aBladeMeta.z * (0.45 + 0.55 * distFade);
        float ph = aBladeMeta.w;

        // Rotate blade locally by yaw
        float cy = cos(yaw);
        float sy = sin(yaw);
        vec3 localP = vec3(position.x * scW, position.y * scH, position.z * scH);
        vec3 rotP = vec3(localP.x * cy + localP.z * sy, localP.y, -localP.x * sy + localP.z * cy);

        vec3 rotN = vec3(normal.x * cy + normal.z * sy, normal.y, -normal.x * sy + normal.z * cy);

        // Travelling Breath-of-the-Wild / Ghibli Wind Wave Ripples (Simplex-like FBM gust bands!)
        float bendW = t * t;
        vec2 windDir = normalize(vec2(0.84, 0.54));
        float waveCoord = dot(aRootPos.xz, windDir) * 0.34 - uWindTime * 1.95;
        float gustFbm = ghibliValueNoise(aRootPos.xz * 0.16 - windDir * (uWindTime * 0.58));
        float macroWave = sin(waveCoord + gustFbm * 2.6) * 0.5 + 0.5;
        float flutter = sin(uWindTime * 4.2 + ph + aRootPos.x * 1.3 + aRootPos.z * 1.1) * 0.055;
        float swayAmt = (0.08 + macroWave * 0.25 + flutter) * bendW * distFade;
        vGust = macroWave * gustFbm;

        rotP.x += windDir.x * swayAmt;
        rotP.z += windDir.y * swayAmt;
        rotP.y -= swayAmt * swayAmt * 0.28;

        // Real-Time 4-Player Boot Parting: blades bend organically radially away & down from feet!
        for (int pIdx = 0; pIdx < 4; pIdx++) {
          vec3 foot = uPlayerPos[pIdx];
          vec3 d = aRootPos - foot;
          if (abs(d.y) < 1.35) {
            float distXZ = length(d.xz);
            float push = smoothstep(1.12, 0.12, distXZ) * distFade;
            if (push > 0.001) {
              vec2 pushDir = distXZ > 0.02 ? d.xz / distXZ : vec2(cy, -sy);
              rotP.x += pushDir.x * push * 0.46 * bendW;
              rotP.z += pushDir.y * push * 0.46 * bendW;
              rotP.y -= push * 0.22 * bendW;
            }
          }
        }

        vec3 worldP = aRootPos + rotP;
        vWorldPos = worldP;
        vWorldNormal = normalize(mix(vec3(0.0, 1.0, 0.0), rotN, 0.35 + 0.45 * t));

        vec4 mvPos = viewMatrix * vec4(worldP, 1.0);
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uGroundMap;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uSunColor;
      uniform vec3 uHemiSky;
      uniform vec3 uHemiGnd;
      uniform vec3 uSunDir;

      varying float vT;
      varying float vGust;
      varying float vFogDepth;
      varying vec3 vRootWorld;
      varying vec3 vTipTint;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      ${MEADOW_GROUND_BLEND_GLSL}

      void main() {
        // 1. Sample exact world-space ground color directly beneath blade root (matches grassTop Triplanar 0.25!)
        vec3 baseGround = texture2D(uGroundMap, vRootWorld.xz * 0.25).rgb;
        vec3 groundCol = evaluateMeadowGroundVariation(baseGround, vRootWorld);

        // 2. Seamless root-to-tip Studio Ghibli color gradient (root blends 100% into ground -> ZERO sticker seam!)
        vec3 midCol = mix(groundCol * 1.14, vTipTint * 0.72, 0.52);
        vec3 tipCol = vTipTint * (1.04 + vGust * 0.22); // Shimmering golden-lime crest when wind gusts sweep through!
        vec3 albedo = mix(groundCol * 0.86, midCol, smoothstep(0.04, 0.48, vT));
        albedo = mix(albedo, tipCol, smoothstep(0.45, 0.98, vT));

        // 3. Soft analytical Zelda/Ghibli lighting (warm sunlight wrap + cool sky bounce + golden backlit SSS!)
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float sunWrap = smoothstep(-0.30, 0.90, dot(N, uSunDir));
        float backLight = pow(clamp(dot(V, -uSunDir), 0.0, 1.0), 2.4) * (0.25 + 0.75 * vT);
        vec3 hemi = mix(uHemiGnd, uHemiSky, 0.38 + 0.62 * vT) * 0.56;
        vec3 direct = uSunColor * (0.56 + 0.62 * sunWrap) * (0.64 + 0.42 * vT);
        vec3 sss = vec3(0.62, 0.68, 0.28) * uSunColor * backLight * 0.34;

        // Soft micro-AO near the soil root so grass looks lush and grounded without harsh seams
        float rootAo = mix(0.66, 1.04, smoothstep(0.0, 0.48, vT));
        vec3 col = albedo * (hemi + direct) * rootAo + sss;

        // 4. Exponential height-matched atmospheric sunset fog
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });

  _grassSeaMatCache = mat;
  return mat;
}

/**
 * Zelda / Studio Ghibli Single-Draw-Call GPU-Instanced Lush Grass Sea!
 * - Renders 3,000–8,000 curved, tapered 3-segment blades per chunk in ONE draw call (zero CPU per-frame loop!).
 * - Automatically matches each blade's root color to the underlying meadow terrain, eliminating "sticker floor".
 * - Scales density live with Quality Tier (`low: 42%`, `high: 85%`, `ultra: 100%`) with zero geometry rebuild!
 */
export function ChunkLushGrassSea({
  stages,
  groundMap,
  sharedUniforms,
}: {
  stages: LevelStage[];
  groundMap: THREE.Texture;
  sharedUniforms: GrassSharedUniforms;
}) {
  const qualityTier = useGameStore((s) => s.qualityTier);
  const meshRef = useRef<THREE.Mesh>(null);

  const { instGeom, totalBlades } = useMemo(() => {
    const base = getCurvedGrassBladeGeometry();
    const roots: number[] = [];
    const metas: number[] = [];
    const tints: number[] = [];
    const tmpCol = new THREE.Color();

    for (const s of stages) {
      if (s.type !== 'static' && s.type !== 'pillar') continue;
      if (s.isSummit || s.propTag === 'ruin_gate') continue;

      const zoneDensity =
        s.zone === 'tundra'
          ? 1.0
          : s.zone === 'aqueduct'
            ? 0.56
            : s.zone === 'windmill'
              ? 0.46
              : s.zone === 'pillars'
                ? 0.22
                : 0; // Snowpeak & Celestial don't use lush meadow grass sea!
      if (zoneDensity <= 0) continue;

      const [x, y, z] = s.position;
      const [w, , d] = s.size;
      const isStart = s.propTag === 'start_meadow';
      const isPillar = s.type === 'pillar';
      const rxMax = w * 0.445;
      const rzMax = d * 0.445;
      const rand = makeSeededRand(s.index * 131 + Math.round(y * 7) + 911);

      // High lush density (~3,200 blades on start meadow, scaled smartly across v13 multi-path wings to lock >=60 FPS!)
      const area = Math.PI * rxMax * rzMax;
      const branchScale =
        s.branch === 'cross' ? 0.28 : s.branch === 'left' || s.branch === 'right' ? 0.48 : 1.0;
      const rawCount = isStart
        ? 3200
        : isPillar
          ? Math.round(52 * branchScale)
          : Math.min(1150, Math.max(70, Math.round(area * 22 * zoneDensity * branchScale)));
      if (roots.length / 3 + rawCount > 12500 && !isStart) continue;

      const tipPalette =
        s.zone === 'tundra'
          ? ['#7ba85e', '#92ba6e', '#6e9a54', '#b3bf6e']
          : s.zone === 'aqueduct'
            ? ['#72a87c', '#89ba8a', '#669972', '#a6be7e']
            : s.zone === 'windmill'
              ? ['#d8ae48', '#e4c25e', '#c2973a', '#b8ad54']
              : ['#c9a652', '#d8ba68', '#a69c56', '#b8a85e'];

      for (let i = 0; i < rawCount; i++) {
        // Uniform disk sampling extending lush blades cleanly out to the mossy island perimeter
        const ang = rand() * Math.PI * 2;
        const rr = Math.sqrt(rand()) * (isStart ? 1.03 : 0.98);
        const gx = x + Math.cos(ang) * rxMax * rr;
        const gz = z + Math.sin(ang) * rzMax * rr;

        // Leave a subtle natural dirt breathing patch right under the checkpoint pavilion base on start island
        if (s.checkpoint && !s.isSummit) {
          const lx = x - w * 0.28;
          const lz = z + d * 0.21;
          if (Math.hypot(gx - lx, gz - lz) < 1.05) continue;
        }

        // Slightly taller lush grass toward island rim & around trees, shorter near center stepping trail
        const rimBoost = 0.78 + rr * 0.42;
        const scaleH = (0.58 + rand() * 0.76) * rimBoost * (isStart ? 1.06 : 0.96);
        const scaleW = 0.72 + rand() * 0.58;
        const yaw = rand() * Math.PI * 2;
        const phase = rand() * Math.PI * 2;

        roots.push(gx, y - 0.025, gz);
        metas.push(yaw, scaleH, scaleW, phase);

        tmpCol.set(tipPalette[Math.floor(rand() * tipPalette.length)]);
        tints.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }

    const bladeCount = roots.length / 3;
    if (bladeCount === 0) {
      return { instGeom: null, totalBlades: 0 };
    }

    // Fisher-Yates shuffle instances so changing `instanceCount` by Quality Tier thins grass evenly everywhere!
    const order = new Uint32Array(bladeCount);
    for (let i = 0; i < bladeCount; i++) order[i] = i;
    const shufRand = makeSeededRand(stages[0]?.index ?? 77);
    for (let i = bladeCount - 1; i > 0; i--) {
      const j = Math.floor(shufRand() * (i + 1));
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }

    const sRoots = new Float32Array(bladeCount * 3);
    const sMetas = new Float32Array(bladeCount * 4);
    const sTints = new Float32Array(bladeCount * 3);
    for (let i = 0; i < bladeCount; i++) {
      const src = order[i];
      sRoots[i * 3] = roots[src * 3];
      sRoots[i * 3 + 1] = roots[src * 3 + 1];
      sRoots[i * 3 + 2] = roots[src * 3 + 2];

      sMetas[i * 4] = metas[src * 4];
      sMetas[i * 4 + 1] = metas[src * 4 + 1];
      sMetas[i * 4 + 2] = metas[src * 4 + 2];
      sMetas[i * 4 + 3] = metas[src * 4 + 3];

      sTints[i * 3] = tints[src * 3];
      sTints[i * 3 + 1] = tints[src * 3 + 1];
      sTints[i * 3 + 2] = tints[src * 3 + 2];
    }

    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes.position = base.attributes.position;
    g.attributes.uv = base.attributes.uv;
    g.attributes.normal = base.attributes.normal;
    g.setAttribute('aRootPos', new THREE.InstancedBufferAttribute(sRoots, 3));
    g.setAttribute('aBladeMeta', new THREE.InstancedBufferAttribute(sMetas, 4));
    g.setAttribute('aTipTint', new THREE.InstancedBufferAttribute(sTints, 3));
    g.instanceCount = bladeCount;

    return { instGeom: g, totalBlades: bladeCount };
  }, [stages]);

  const material = useMemo(() => getGrassSeaMaterial(groundMap, sharedUniforms), [groundMap, sharedUniforms]);

  useEffect(() => {
    if (!instGeom) return;
    const ratio = qualityTier === 'low' ? 0.42 : qualityTier === 'ultra' ? 1.0 : 0.84;
    instGeom.instanceCount = Math.max(1, Math.floor(totalBlades * ratio));
  }, [instGeom, totalBlades, qualityTier]);

  useEffect(() => {
    return () => {
      instGeom?.dispose();
    };
  }, [instGeom]);

  if (!instGeom || totalBlades === 0) return null;

  return (
    <mesh
      ref={meshRef}
      geometry={instGeom}
      material={material}
      frustumCulled={false}
      name="chunk-lush-grass-sea"
    />
  );
}
