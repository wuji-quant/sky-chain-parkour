import { useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { useTexture } from '@react-three/drei';
import * as THREE from 'three';
import { applyGhibliRimShader, foliageWindTimeUniform } from '../graphics/ghibliMaterials';

export type StylizedTreeVariant = 'pine' | 'broadleaf' | 'sakura';

function seededRand(seed: number) {
  let s = (seed * 9301 + 49297) % 233280;
  if (s <= 0) s += 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function mergeBufferGeoms(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of geoms) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let off = 0;
  for (const g of geoms) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array as Float32Array, off * 3);
    norm.set(g.attributes.normal.array as Float32Array, off * 3);
    uv.set(g.attributes.uv.array as Float32Array, off * 2);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/**
 * Builds a tapered organic curved branch tube along a CatmullRom spline.
 */
function buildTaperedBranch(
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs = 12,
  radialSegs = 8
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const rad = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.82));

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const ang = u * Math.PI * 2;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;

      positions.push(p.x + nx * rad, p.y + ny * rad, p.z + nz * rad);
      normals.push(nx, ny, nz);
      uvs.push(u * 2.0, t * 3.5);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  return geom.toNonIndexed();
}

/**
 * Builds a lush cluster of Alpha-Tested 3D Leaf Cards with Studio Ghibli "Normal Transfer":
 * Every card's vertex normals are projected smoothly outward from the cluster center so light
 * wraps like an anime cel-shaded foliage cloud while edges burst with crisp individual leaves!
 */
function buildLeafCardCanopy(
  clusters: { center: THREE.Vector3; rx: number; ry: number; rz: number; cards: number; cardSize: number }[],
  seed: number
): THREE.BufferGeometry {
  const rand = seededRand(seed);
  const parts: THREE.BufferGeometry[] = [];
  const tmpNormal = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();

  for (const cl of clusters) {
    for (let k = 0; k < cl.cards; k++) {
      // Distribute leaf cards organically over the ellipsoid shell & inner core
      const phi = Math.acos(1 - 2 * ((k + 0.5) / cl.cards));
      const theta = Math.PI * (1 + Math.sqrt(5)) * k + rand() * 0.5;
      const radFill = 0.52 + rand() * 0.52;

      const ox = Math.sin(phi) * Math.cos(theta) * cl.rx * radFill;
      const oy = Math.cos(phi) * cl.ry * radFill;
      const oz = Math.sin(phi) * Math.sin(theta) * cl.rz * radFill;
      const cardCenter = new THREE.Vector3(cl.center.x + ox, cl.center.y + oy, cl.center.z + oz);

      const sz = cl.cardSize * (0.78 + rand() * 0.44);
      // Slightly domed 2x2 subdivided card so leaves never look like rigid flat sheets!
      const plane = new THREE.PlaneGeometry(sz, sz, 2, 2).toNonIndexed();
      const posAttr = plane.attributes.position;
      const normAttr = plane.attributes.normal;

      // Subtle botanical cup curvature
      for (let v = 0; v < posAttr.count; v++) {
        const vx = posAttr.getX(v);
        const vy = posAttr.getY(v);
        const r2 = (vx * vx + vy * vy) / (sz * sz);
        posAttr.setZ(v, -r2 * sz * 0.24);
      }

      // Orient outward from cluster center + playful organic tumble
      euler.set(
        (rand() - 0.5) * 1.35 + (oy < 0 ? 0.35 : -0.22),
        Math.atan2(ox, oz) + (rand() - 0.5) * 1.4,
        (rand() - 0.5) * 1.2
      );
      quat.setFromEuler(euler);

      for (let v = 0; v < posAttr.count; v++) {
        tmpPos.fromBufferAttribute(posAttr, v).applyQuaternion(quat).add(cardCenter);
        posAttr.setXYZ(v, tmpPos.x, tmpPos.y, tmpPos.z);

        // STUDIO GHIBLI NORMAL TRANSFER: outward spherical normal biased upward for warm sun wrap!
        tmpNormal.subVectors(tmpPos, cl.center);
        tmpNormal.y += cl.ry * 0.42;
        if (tmpNormal.lengthSq() < 1e-4) tmpNormal.set(0, 1, 0);
        tmpNormal.normalize();
        normAttr.setXYZ(v, tmpNormal.x, tmpNormal.y, tmpNormal.z);
      }

      parts.push(plane);
    }
  }

  return mergeBufferGeoms(parts);
}

/**
 * Custom Alpha-Tested Ghibli Leaf-Card Material with:
 * - Layered multi-frequency wind rustle & canopy sway
 * - Luminous sunset backlit Subsurface Scattering (SSS) translucency
 * - Crisp alphaTest cutout (zero clay/play-doh blob look!)
 */
function buildAlphaLeafCardMaterial(
  tex: THREE.Texture,
  maxAniso: number,
  options: { tint: string; rimColor: string; sssColor: string; windAmp: number }
): THREE.MeshStandardMaterial {
  const map = tex.clone();
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;
  map.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map,
    color: options.tint,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.02,
  });

  const rimCol = new THREE.Color(options.rimColor);
  const sssCol = new THREE.Color(options.sssColor);
  const sunDir = new THREE.Vector3(0.56, 0.34, -0.75).normalize();

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = foliageWindTimeUniform;
    shader.uniforms.uLeafRimCol = { value: rimCol };
    shader.uniforms.uLeafSssCol = { value: sssCol };
    shader.uniforms.uLeafSunDir = { value: sunDir };
    shader.uniforms.uLeafWindAmp = { value: options.windAmp };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWindTime;
uniform float uLeafWindAmp;
varying vec3 vLeafWorldPos;
varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 lWp0 = modelMatrix * vec4(transformed, 1.0);
float hWeight = clamp((transformed.y - 0.6) * 0.28, 0.0, 1.0);
// Macro canopy breeze + fine high-frequency individual leaf-card flutter!
float macroP = uWindTime * 1.65 + lWp0.x * 0.38 + lWp0.z * 0.34;
float microP = uWindTime * 3.8 + lWp0.x * 1.9 + lWp0.y * 1.5 + lWp0.z * 1.7;
transformed.x += (sin(macroP) * uLeafWindAmp + sin(microP) * uLeafWindAmp * 0.32) * hWeight;
transformed.y += cos(microP * 0.9) * uLeafWindAmp * 0.22 * hWeight;
transformed.z += (cos(macroP * 0.85) * uLeafWindAmp * 0.75 + cos(microP) * uLeafWindAmp * 0.25) * hWeight;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 lWp = modelMatrix * vec4(transformed, 1.0);
vLeafWorldPos = lWp.xyz;
vLeafWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uLeafRimCol;
uniform vec3 uLeafSssCol;
uniform vec3 uLeafSunDir;
varying vec3 vLeafWorldPos;
varying vec3 vLeafWorldNormal;`
      )
      .replace(
        '#include <dithering_fragment>',
        `vec3 lN = normalize(vLeafWorldNormal);
vec3 lV = normalize(cameraPosition - vLeafWorldPos);
float backLight = pow(clamp(dot(lV, -uLeafSunDir), 0.0, 1.0), 2.5);
float sunWrap = smoothstep(-0.4, 0.9, dot(lN, uLeafSunDir)) * 0.65 + 0.35;
float rim = pow(1.0 - clamp(abs(dot(lN, lV)), 0.0, 1.0), 2.1);
gl_FragColor.rgb += uLeafSssCol * (backLight * 0.48 + sunWrap * 0.08);
gl_FragColor.rgb += uLeafRimCol * (rim * sunWrap * 0.42);
#include <dithering_fragment>`
      );
  };

  mat.customProgramCacheKey = () => `ghibli-leaf-card-${options.tint}-${options.windAmp.toFixed(2)}`;
  mat.needsUpdate = true;
  return mat;
}

// Pre-build 3 distinct high-craft stylized tree geometries (gnarled trunks + normal-transferred leaf card canopies!)
let _treeGeomCache: Record<StylizedTreeVariant, { trunk: THREE.BufferGeometry; canopy: THREE.BufferGeometry }> | null =
  null;
let _bushCanopyGeom: THREE.BufferGeometry | null = null;
let _groundShadowTex: THREE.CanvasTexture | null = null;

function getGroundShadowTexture(): THREE.CanvasTexture {
  if (_groundShadowTex) return _groundShadowTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(16, 18, 28, 0.56)');
  grad.addColorStop(0.55, 'rgba(16, 18, 28, 0.24)');
  grad.addColorStop(1, 'rgba(16, 18, 28, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  _groundShadowTex = new THREE.CanvasTexture(c);
  return _groundShadowTex;
}

function getTreeGeometries() {
  if (_treeGeomCache) return _treeGeomCache;

  // 1. Gnarled Ghibli Ancient Mountain Pine (sculptural S-curved trunk + sweeping cloud-pine boughs!)
  const pineTrunk = mergeBufferGeoms([
    buildTaperedBranch(
      [
        new THREE.Vector3(0, -0.08, 0),
        new THREE.Vector3(-0.14, 0.9, 0.08),
        new THREE.Vector3(0.24, 2.05, -0.1),
        new THREE.Vector3(0.06, 3.25, 0.08),
        new THREE.Vector3(-0.18, 4.35, -0.05),
      ],
      0.34,
      0.08,
      14,
      9
    ),
    // Flared roots gripping earth
    buildTaperedBranch([new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(0.45, 0.06, 0.22), new THREE.Vector3(0.68, -0.08, 0.34)], 0.14, 0.05, 6, 6),
    buildTaperedBranch([new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(-0.42, 0.08, 0.26), new THREE.Vector3(-0.62, -0.08, 0.38)], 0.13, 0.05, 6, 6),
    buildTaperedBranch([new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(0.08, 0.08, -0.44), new THREE.Vector3(0.14, -0.08, -0.66)], 0.13, 0.05, 6, 6),
    // Sweeping horizontal bonsai-like pine boughs
    buildTaperedBranch([new THREE.Vector3(0.12, 1.85, -0.06), new THREE.Vector3(0.88, 2.05, 0.32), new THREE.Vector3(1.52, 2.18, 0.45)], 0.14, 0.04, 8, 7),
    buildTaperedBranch([new THREE.Vector3(0.18, 2.55, -0.04), new THREE.Vector3(-0.78, 2.82, -0.35), new THREE.Vector3(-1.42, 2.98, -0.48)], 0.13, 0.04, 8, 7),
    buildTaperedBranch([new THREE.Vector3(0.04, 3.35, 0.06), new THREE.Vector3(0.68, 3.68, -0.42), new THREE.Vector3(1.18, 3.85, -0.62)], 0.11, 0.035, 8, 6),
  ]);

  const pineCanopy = buildLeafCardCanopy(
    [
      { center: new THREE.Vector3(1.48, 2.38, 0.45), rx: 1.15, ry: 0.56, rz: 1.05, cards: 22, cardSize: 1.15 },
      { center: new THREE.Vector3(-1.38, 3.16, -0.45), rx: 1.18, ry: 0.58, rz: 1.08, cards: 22, cardSize: 1.18 },
      { center: new THREE.Vector3(1.12, 4.02, -0.58), rx: 1.02, ry: 0.55, rz: 0.98, cards: 20, cardSize: 1.1 },
      { center: new THREE.Vector3(-0.14, 4.65, 0.05), rx: 1.38, ry: 0.72, rz: 1.28, cards: 28, cardSize: 1.24 },
      { center: new THREE.Vector3(0.32, 3.45, 0.62), rx: 0.95, ry: 0.52, rz: 0.92, cards: 18, cardSize: 1.06 },
    ],
    7701
  );

  // 2. Lush Ghibli Broadleaf Oak / Meadow Tree (billowing multi-dome emerald crown!)
  const broadTrunk = mergeBufferGeoms([
    buildTaperedBranch(
      [
        new THREE.Vector3(0, -0.08, 0),
        new THREE.Vector3(0.08, 1.0, -0.06),
        new THREE.Vector3(-0.1, 2.2, 0.08),
        new THREE.Vector3(0.04, 3.45, 0.0),
      ],
      0.38,
      0.11,
      12,
      9
    ),
    buildTaperedBranch([new THREE.Vector3(-0.04, 2.1, 0.04), new THREE.Vector3(0.82, 2.65, 0.48), new THREE.Vector3(1.35, 3.15, 0.72)], 0.16, 0.05, 8, 7),
    buildTaperedBranch([new THREE.Vector3(-0.08, 2.35, 0.05), new THREE.Vector3(-0.88, 2.9, -0.32), new THREE.Vector3(-1.38, 3.42, -0.45)], 0.15, 0.05, 8, 7),
    buildTaperedBranch([new THREE.Vector3(0.0, 2.7, 0.02), new THREE.Vector3(0.22, 3.35, -0.82), new THREE.Vector3(0.35, 3.85, -1.2)], 0.14, 0.045, 8, 6),
  ]);

  const broadCanopy = buildLeafCardCanopy(
    [
      { center: new THREE.Vector3(1.28, 3.35, 0.68), rx: 1.22, ry: 0.88, rz: 1.15, cards: 24, cardSize: 1.25 },
      { center: new THREE.Vector3(-1.28, 3.62, -0.42), rx: 1.26, ry: 0.92, rz: 1.18, cards: 24, cardSize: 1.26 },
      { center: new THREE.Vector3(0.32, 4.02, -1.05), rx: 1.15, ry: 0.86, rz: 1.1, cards: 22, cardSize: 1.2 },
      { center: new THREE.Vector3(-0.05, 4.45, 0.18), rx: 1.48, ry: 1.02, rz: 1.38, cards: 30, cardSize: 1.32 },
    ],
    7702
  );

  // 3. Airy Cliffside Sakura Cherry Blossom Tree (graceful leaning dark branches + airy pink blossom clouds!)
  const sakuraTrunk = mergeBufferGeoms([
    buildTaperedBranch(
      [
        new THREE.Vector3(0, -0.08, 0),
        new THREE.Vector3(0.18, 0.85, 0.1),
        new THREE.Vector3(-0.16, 1.95, 0.24),
        new THREE.Vector3(-0.42, 3.15, 0.18),
      ],
      0.34,
      0.09,
      14,
      9
    ),
    buildTaperedBranch([new THREE.Vector3(0.02, 1.75, 0.18), new THREE.Vector3(0.95, 2.35, -0.18), new THREE.Vector3(1.62, 2.72, -0.35)], 0.15, 0.045, 8, 7),
    buildTaperedBranch([new THREE.Vector3(-0.18, 2.25, 0.22), new THREE.Vector3(-1.05, 2.82, -0.22), new THREE.Vector3(-1.58, 3.25, -0.45)], 0.14, 0.04, 8, 7),
    buildTaperedBranch([new THREE.Vector3(-0.28, 2.75, 0.2), new THREE.Vector3(0.18, 3.52, 0.68), new THREE.Vector3(0.45, 3.98, 0.92)], 0.12, 0.04, 8, 6),
  ]);

  const sakuraCanopy = buildLeafCardCanopy(
    [
      { center: new THREE.Vector3(1.52, 2.88, -0.32), rx: 1.25, ry: 0.78, rz: 1.18, cards: 24, cardSize: 1.22 },
      { center: new THREE.Vector3(-1.46, 3.42, -0.42), rx: 1.22, ry: 0.82, rz: 1.12, cards: 24, cardSize: 1.22 },
      { center: new THREE.Vector3(0.42, 4.15, 0.82), rx: 1.18, ry: 0.78, rz: 1.12, cards: 22, cardSize: 1.18 },
      { center: new THREE.Vector3(-0.32, 3.85, 0.05), rx: 1.44, ry: 0.92, rz: 1.32, cards: 28, cardSize: 1.28 },
    ],
    7703
  );

  _treeGeomCache = {
    pine: { trunk: pineTrunk, canopy: pineCanopy },
    broadleaf: { trunk: broadTrunk, canopy: broadCanopy },
    sakura: { trunk: sakuraTrunk, canopy: sakuraCanopy },
  };
  return _treeGeomCache;
}

function getBushGeometry(): THREE.BufferGeometry {
  if (_bushCanopyGeom) return _bushCanopyGeom;
  _bushCanopyGeom = buildLeafCardCanopy(
    [
      { center: new THREE.Vector3(0, 0.44, 0), rx: 0.78, ry: 0.46, rz: 0.76, cards: 18, cardSize: 0.82 },
      { center: new THREE.Vector3(0.42, 0.34, 0.25), rx: 0.52, ry: 0.34, rz: 0.5, cards: 11, cardSize: 0.68 },
      { center: new THREE.Vector3(-0.38, 0.32, -0.22), rx: 0.48, ry: 0.32, rz: 0.48, cards: 11, cardSize: 0.66 },
    ],
    7801
  );
  return _bushCanopyGeom;
}

/**
 * Shared hook loading the 2K Gnarled Bark PBR + 3 Alpha-Tested Hand-Painted Ghibli Leaf Cluster Cards once.
 */
export function useStylizedFoliageMaterials() {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());

  const tex = useTexture({
    barkA: '/assets/textures/bark_gnarled_2k_albedo.webp',
    barkN: '/assets/textures/bark_gnarled_2k_normal.webp',
    barkR: '/assets/textures/bark_gnarled_2k_roughness.webp',
    barkO: '/assets/textures/bark_gnarled_2k_ao.webp',
    leafPine: '/assets/textures/leaf_cluster_pine.webp',
    leafBroad: '/assets/textures/leaf_cluster_broadleaf.webp',
    leafSakura: '/assets/textures/leaf_cluster_sakura.webp',
  });

  return useMemo(() => {
    const prep = (src: THREE.Texture, color: boolean, ch0 = false) => {
      const t = src.clone();
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = maxAniso;
      t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (ch0) t.channel = 0;
      t.needsUpdate = true;
      return t;
    };

    const barkMat = applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        map: prep(tex.barkA, true),
        normalMap: prep(tex.barkN, false),
        normalScale: new THREE.Vector2(1.4, 1.4),
        roughnessMap: prep(tex.barkR, false),
        roughness: 0.9,
        aoMap: prep(tex.barkO, false, true),
        aoMapIntensity: 0.78,
        metalness: 0.02,
      }),
      { rimColor: '#f2ba74', rimStrength: 0.36, rimPower: 2.6 }
    );

    const pineMat = buildAlphaLeafCardMaterial(tex.leafPine, maxAniso, {
      tint: '#e8fad8',
      rimColor: '#ffe794',
      sssColor: '#8cd959',
      windAmp: 0.11,
    });

    const snowPineMat = buildAlphaLeafCardMaterial(tex.leafPine, maxAniso, {
      tint: '#dcf0ff',
      rimColor: '#ffffff',
      sssColor: '#b8e0ff',
      windAmp: 0.1,
    });

    const broadleafMat = buildAlphaLeafCardMaterial(tex.leafBroad, maxAniso, {
      tint: '#f2ffe6',
      rimColor: '#ffed99',
      sssColor: '#9ee65e',
      windAmp: 0.12,
    });

    const sakuraMat = buildAlphaLeafCardMaterial(tex.leafSakura, maxAniso, {
      tint: '#fff5f8',
      rimColor: '#ffe3ec',
      sssColor: '#ffadc4',
      windAmp: 0.14,
    });

    const shadowMat = new THREE.MeshBasicMaterial({
      map: getGroundShadowTexture(),
      transparent: true,
      depthWrite: false,
    });

    return { barkMat, pineMat, snowPineMat, broadleafMat, sakuraMat, shadowMat };
  }, [tex, maxAniso]);
}

/**
 * Airy, Fluffy Studio Ghibli Alpha-Card Tree (Ancient Pine / Broadleaf Oak / Sakura Blossom)
 * with 2K furrowed bark, normal-transferred hand-painted leaf clusters, layered wind flutter,
 * sunlit subsurface translucency, and grounded ambient contact shadow disc!
 */
export function StylizedGhibliTree({
  variant = 'pine',
  position,
  rotationY = 0,
  scale = 1,
  frosted = false,
}: {
  variant?: StylizedTreeVariant;
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
  frosted?: boolean;
}) {
  const mats = useStylizedFoliageMaterials();
  const geoms = useMemo(() => getTreeGeometries()[variant], [variant]);
  const canopyMat =
    frosted
      ? mats.snowPineMat
      : variant === 'sakura'
        ? mats.sakuraMat
        : variant === 'broadleaf'
          ? mats.broadleafMat
          : mats.pineMat;

  return (
    <group position={position} rotation={[0, rotationY, 0]} scale={scale}>
      {/* Grounded contact shadow disc beneath trunk roots */}
      <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.shadowMat}>
        <planeGeometry args={[2.8, 2.8]} />
      </mesh>
      <mesh geometry={geoms.trunk} material={mats.barkMat} castShadow receiveShadow />
      <mesh geometry={geoms.canopy} material={canopyMat} castShadow receiveShadow />
    </group>
  );
}

/**
 * Fluffy Alpha-Tested Painterly Ghibli Shrub Bush (replaces solid clay bush blobs!).
 */
export function StylizedGhibliBush({
  position,
  rotationY = 0,
  scale = 1,
}: {
  position: [number, number, number];
  rotationY?: number;
  scale?: number;
}) {
  const mats = useStylizedFoliageMaterials();
  const geom = useMemo(() => getBushGeometry(), []);
  return (
    <group position={position} rotation={[0, rotationY, 0]} scale={scale}>
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} material={mats.shadowMat}>
        <planeGeometry args={[1.65, 1.65]} />
      </mesh>
      <mesh geometry={geom} material={mats.broadleafMat} castShadow receiveShadow />
    </group>
  );
}
