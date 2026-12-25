import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { LevelStage } from '../level/levelData';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';

// Shared GPU uniform updated once per frame for all wind-swaying 3D foliage instances
const sharedWindUniform = { value: 0 };

function patchWindVertexShader(mat: THREE.MeshStandardMaterial, amplitude = 0.14, freq = 2.4, hangDown = false) {
  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uWindTime = sharedWindUniform;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uWindTime;`
    );
    const weightExpr = hangDown
      ? 'clamp(-transformed.y * 0.45, 0.0, 1.0)'
      : 'clamp(transformed.y * 1.45, 0.0, 1.0)';
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec4 wpInst = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wpInst = instanceMatrix * wpInst;
        #endif
        float wWeight = ${weightExpr};
        wWeight *= wWeight;
        float phase = uWindTime * ${freq.toFixed(2)} + wpInst.x * 0.55 + wpInst.z * 0.48 + wpInst.y * 0.22;
        float swayX = sin(phase) * ${amplitude.toFixed(3)} + sin(phase * 2.13) * ${(amplitude * 0.35).toFixed(3)};
        float swayZ = cos(phase * 0.87) * ${(amplitude * 0.72).toFixed(3)};
        transformed.x += swayX * wWeight;
        transformed.z += swayZ * wWeight;
      }`
    );
  };
  mat.customProgramCacheKey = () => `ghibli-wind-${amplitude}-${freq}-${hangDown ? 'hang' : 'up'}`;
  return mat;
}

/**
 * Deterministic seeded PRNG per stage so 3D foliage is 100% consistent when chunks mount/unmount!
 */
function makeSeededRand(seed: number) {
  let s = (seed * 9301 + 49297) % 233280;
  if (s <= 0) s += 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function mergeNonIndexedGeoms(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  for (const p of parts) totalVerts += p.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const p of parts) {
    const n = p.attributes.position.count;
    pos.set(p.attributes.position.array as Float32Array, off * 3);
    norm.set(p.attributes.normal.array as Float32Array, off * 3);
    col.set(p.attributes.color.array as Float32Array, off * 3);
    off += n;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return merged;
}

/**
 * Builds a lush 5-blade 3D fanned grass tuft (real curved tapered 3D blades, NOT flat cards!).
 */
function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cRoot = new THREE.Color('#326939');
  const cMid = new THREE.Color('#66b04d');
  const cTip = new THREE.Color('#c8e86b');
  const tmp = new THREE.Color();

  const bladeConfigs = [
    { ang: 0.0, h: 0.56, lean: 0.16, w: 0.075 },
    { ang: 1.25, h: 0.48, lean: 0.21, w: 0.068 },
    { ang: 2.5, h: 0.62, lean: 0.14, w: 0.078 },
    { ang: 3.75, h: 0.45, lean: 0.23, w: 0.065 },
    { ang: 5.0, h: 0.52, lean: 0.19, w: 0.072 },
  ];

  for (const b of bladeConfigs) {
    // Tapered curved 3-segment 3D grass blade
    const g = new THREE.PlaneGeometry(b.w, b.h, 1, 3).toNonIndexed();
    const p = g.attributes.position;
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      let vx = p.getX(i);
      const vy = p.getY(i) + b.h * 0.5; // shift base strictly to y=0
      const t = THREE.MathUtils.clamp(vy / b.h, 0, 1);
      // Taper blade width to a pointed tip
      vx *= 1.0 - t * 0.88;
      // Graceful outward curve
      const vz = t * t * b.lean;
      p.setXYZ(i, vx, vy, vz);

      if (t < 0.55) {
        tmp.copy(cRoot).lerp(cMid, t / 0.55);
      } else {
        tmp.copy(cMid).lerp(cTip, (t - 0.55) / 0.45);
      }
      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.rotateY(b.ang);
    g.computeVertexNormals();
    parts.push(g);
  }
  return mergeNonIndexedGeoms(parts);
}

/**
 * Builds a 3D wildflower cluster (curved stem + 5-petal 3D blossom head + golden center).
 */
function buildWildflowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addColored = (geom: THREE.BufferGeometry, hex: string, tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0) => {
    const g = geom.toNonIndexed();
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(tx, ty, tz);
    g.computeVertexNormals();
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(g);
  };

  // Stem
  addColored(new THREE.CylinderGeometry(0.018, 0.024, 0.52, 5), '#478f42', 0, 0.26, 0, 0.08, 0, 0.05);
  // Two small leaves
  addColored(new THREE.ConeGeometry(0.06, 0.18, 4), '#59a64c', 0.05, 0.2, 0.02, 0.1, 0, -0.85);
  addColored(new THREE.ConeGeometry(0.055, 0.16, 4), '#59a64c', -0.05, 0.24, -0.02, -0.1, 0, 0.85);
  // Blossom center
  addColored(new THREE.DodecahedronGeometry(0.062, 0), '#ffd94d', 0.02, 0.53, 0.03);
  // 5 3D white/tinted petals (instance color multiplies onto white!)
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2;
    addColored(
      new THREE.SphereGeometry(0.068, 5, 4),
      '#ffffff',
      0.02 + Math.cos(ang) * 0.095,
      0.525,
      0.03 + Math.sin(ang) * 0.095,
      0,
      ang,
      0.35
    );
  }
  return mergeNonIndexedGeoms(parts);
}

/**
 * Builds an organically faceted 3D boulder/pebble geometry (real multi-face rock silhouette!).
 */
function buildBoulderGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(0.5, 1).toNonIndexed();
  const p = g.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const cBot = new THREE.Color('#6b665d');
  const cTop = new THREE.Color('#b5aea0');
  const tmp = new THREE.Color();

  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const n = 1.0 + 0.17 * Math.sin(x * 7.1 + z * 5.3) + 0.12 * Math.cos(y * 6.4 - x * 4.8);
    x *= n * 1.15;
    y *= n * 0.72; // flatter stable stone silhouette
    z *= n * 1.05;
    // Ground bottom cleanly near y=0
    p.setXYZ(i, x, y + 0.22, z);

    const t = THREE.MathUtils.clamp((y + 0.4) / 0.8, 0, 1);
    tmp.copy(cBot).lerp(cTop, t);
    cols[i * 3] = tmp.r;
    cols[i * 3 + 1] = tmp.g;
    cols[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Builds a cascading 3D hanging cliff vine/ivy strand (`y = 0` at cliff edge draping down to `y = -2.2`).
 */
function buildHangingVineGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addPart = (geom: THREE.BufferGeometry, hex: string, tx: number, ty: number, tz: number, rx = 0, ry = 0, rz = 0) => {
    const g = geom.toNonIndexed();
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(tx, ty, tz);
    g.computeVertexNormals();
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      cols[i * 3] = c.r;
      cols[i * 3 + 1] = c.g;
      cols[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    parts.push(g);
  };

  // Main hanging vine stem
  addPart(new THREE.CylinderGeometry(0.022, 0.012, 2.2, 5), '#3c6e37', 0, -1.1, 0);
  // Secondary shorter tendril
  addPart(new THREE.CylinderGeometry(0.016, 0.009, 1.35, 4), '#467a3e', 0.14, -0.72, 0.08, 0.05, 0, -0.08);

  // 14 alternating 3D ivy leaves cascading down the vine!
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const ly = -0.14 - t * 1.98;
    const ang = i * 1.95;
    const dist = 0.075 + (1 - t) * 0.05;
    const size = 0.11 + (1 - t) * 0.07;
    const hex = i % 3 === 0 ? '#6db851' : i % 3 === 1 ? '#4d9645' : '#8fd164';
    addPart(
      new THREE.ConeGeometry(size * 0.72, size * 1.55, 4),
      hex,
      Math.cos(ang) * dist,
      ly,
      Math.sin(ang) * dist,
      Math.PI * 0.72,
      ang,
      0.35
    );
  }
  return mergeNonIndexedGeoms(parts);
}

/**
 * Builds a single-trunk organic Ghibli pine geometry (trunk + scalloped multi-tier canopy).
 */
function buildOrganicPineGeometries() {
  const tPts = [
    new THREE.Vector2(0.26, 0.0),
    new THREE.Vector2(0.19, 0.35),
    new THREE.Vector2(0.14, 1.25),
    new THREE.Vector2(0.08, 2.35),
    new THREE.Vector2(0.03, 3.05),
  ];
  const trunkGeom = new THREE.LatheGeometry(tPts, 8);
  trunkGeom.computeVertexNormals();

  const tierConfigs = [
    { y: 1.72, r: 1.18, h: 1.42, tiltX: 0.05, tiltZ: -0.04, lo: '#245937', hi: '#66ad53' },
    { y: 2.54, r: 0.94, h: 1.28, tiltX: -0.04, tiltZ: 0.06, lo: '#2b673c', hi: '#78bf5a' },
    { y: 3.28, r: 0.68, h: 1.15, tiltX: 0.04, tiltZ: -0.03, lo: '#357845', hi: '#8ad164' },
    { y: 3.94, r: 0.42, h: 0.92, tiltX: -0.02, tiltZ: 0.02, lo: '#448c4d', hi: '#a6e070' },
  ];

  const parts: THREE.BufferGeometry[] = [];
  for (let idx = 0; idx < tierConfigs.length; idx++) {
    const cfg = tierConfigs[idx];
    const cone = new THREE.ConeGeometry(cfg.r, cfg.h, 10, 2).toNonIndexed();
    const pos = cone.attributes.position;
    const cLo = new THREE.Color(cfg.lo);
    const cHi = new THREE.Color(cfg.hi);
    const tmp = new THREE.Color();
    const cols = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      const vy = pos.getY(i);
      let vz = pos.getZ(i);
      const ang = Math.atan2(vz, vx);
      const normY = (vy + cfg.h * 0.5) / cfg.h;
      const bulge = 1.0 + Math.sin(normY * Math.PI) * 0.14;
      const scallop = 1.0 + (1.0 - normY) * 0.13 * Math.sin(ang * 5.0 + idx * 1.7);
      vx *= bulge * scallop;
      vz *= bulge * scallop;
      pos.setXYZ(i, vx, vy, vz);

      tmp.copy(cLo).lerp(cHi, THREE.MathUtils.clamp(normY * 1.05, 0, 1));
      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    cone.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    cone.rotateX(cfg.tiltX);
    cone.rotateZ(cfg.tiltZ);
    cone.translate(0, cfg.y, 0);
    cone.computeVertexNormals();
    parts.push(cone);
  }
  return { trunkGeom, canopyGeom: mergeNonIndexedGeoms(parts) };
}

// Singleton geometries & materials shared across ALL active chunks (zero GPU memory bloat!)
let _sharedCache: {
  grassGeom: THREE.BufferGeometry;
  grassMat: THREE.MeshStandardMaterial;
  flowerGeom: THREE.BufferGeometry;
  flowerMat: THREE.MeshStandardMaterial;
  boulderGeom: THREE.BufferGeometry;
  boulderMat: THREE.MeshStandardMaterial;
  vineGeom: THREE.BufferGeometry;
  vineMat: THREE.MeshStandardMaterial;
  pineTrunkGeom: THREE.BufferGeometry;
  pineCanopyGeom: THREE.BufferGeometry;
  pineTrunkMat: THREE.MeshStandardMaterial;
  pineCanopyMat: THREE.MeshStandardMaterial;
} | null = null;

function getSharedFoliageAssets() {
  if (_sharedCache) return _sharedCache;

  const grassMat = patchWindVertexShader(
    applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.82,
        side: THREE.DoubleSide,
      }),
      { rimColor: '#ffea94', rimStrength: 0.52, rimPower: 2.3 }
    ),
    0.15,
    2.6,
    false
  );

  const flowerMat = patchWindVertexShader(
    applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.65,
      }),
      { rimColor: '#fff4c2', rimStrength: 0.5, rimPower: 2.2 }
    ),
    0.13,
    2.4,
    false
  );

  const boulderMat = applyGhibliRimShader(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.04,
      flatShading: true,
    }),
    { rimColor: '#ffd18a', rimStrength: 0.36 }
  );

  const vineMat = patchWindVertexShader(
    applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.84,
      }),
      { rimColor: '#d4f288', rimStrength: 0.42 }
    ),
    0.18,
    1.85,
    true
  );

  const pine = buildOrganicPineGeometries();
  const pineTrunkMat = applyGhibliRimShader(
    new THREE.MeshStandardMaterial({ color: '#6b4a33', roughness: 0.9 }),
    { rimColor: '#f5be78', rimStrength: 0.32 }
  );
  const pineCanopyMat = applyGhibliRimShader(
    new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.82 }),
    { rimColor: '#ffe48f', rimStrength: 0.56, rimPower: 2.4 }
  );

  _sharedCache = {
    grassGeom: buildGrassTuftGeometry(),
    grassMat,
    flowerGeom: buildWildflowerGeometry(),
    flowerMat,
    boulderGeom: buildBoulderGeometry(),
    boulderMat,
    vineGeom: buildHangingVineGeometry(),
    vineMat,
    pineTrunkGeom: pine.trunkGeom,
    pineCanopyGeom: pine.canopyGeom,
    pineTrunkMat,
    pineCanopyMat,
  };
  return _sharedCache;
}

/**
 * Single lightweight global wind-clock ticker driving all active chunk foliage shaders in sync.
 */
export function FoliageWindTicker() {
  useFrame((state) => {
    sharedWindUniform.value = state.clock.elapsedTime;
  });
  return null;
}

interface InstanceItem {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  ry: number;
  rx?: number;
  rz?: number;
  color: string;
}

const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

function populateInstanced(mesh: THREE.InstancedMesh | null, items: InstanceItem[]) {
  if (!mesh || items.length === 0) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    _dummy.position.set(it.x, it.y, it.z);
    _dummy.rotation.set(it.rx ?? 0, it.ry, it.rz ?? 0);
    _dummy.scale.set(it.sx, it.sy, it.sz);
    _dummy.updateMatrix();
    mesh.setMatrixAt(i, _dummy.matrix);
    _col.set(it.color);
    mesh.setColorAt(i, _col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

const FLOWER_COLORS = ['#fff7d6', '#ffd257', '#ff9db2', '#9ee6ff', '#e4b8ff'];

/**
 * Renders ALL fine 3D foliage, wind-swaying grass tufts, wildflowers, edge curb boulders,
 * scattered pebbles, hanging cliff vines & organic pines for ONE altitude chunk in just ~6 draw calls!
 * Automatically unmounted when the player climbs >65m away so 160+ stages stay locked at 60 FPS.
 */
export function ChunkFoliageEcosystem({ stages }: { stages: LevelStage[] }) {
  const assets = useMemo(() => getSharedFoliageAssets(), []);

  const grassRef = useRef<THREE.InstancedMesh>(null);
  const flowerRef = useRef<THREE.InstancedMesh>(null);
  const boulderRef = useRef<THREE.InstancedMesh>(null);
  const vineRef = useRef<THREE.InstancedMesh>(null);
  const pineTrunkRef = useRef<THREE.InstancedMesh>(null);
  const pineCanopyRef = useRef<THREE.InstancedMesh>(null);

  const buckets = useMemo(() => {
    const grass: InstanceItem[] = [];
    const flowers: InstanceItem[] = [];
    const boulders: InstanceItem[] = [];
    const vines: InstanceItem[] = [];
    const pines: InstanceItem[] = [];

    for (const s of stages) {
      if (
        s.type !== 'static' &&
        s.type !== 'pillar' &&
        s.type !== 'bounce' &&
        s.type !== 'updraft'
      ) {
        continue;
      }

      const [x, y, z] = s.position;
      const [w, , d] = s.size;
      const rand = makeSeededRand(s.index * 71 + Math.round(y * 3));
      const rxMax = w * 0.44;
      const rzMax = d * 0.44;
      const isStart = s.propTag === 'start_meadow';
      const isSummit = Boolean(s.isSummit);
      const isPillar = s.type === 'pillar';

      const grassTint =
        s.zone === 'tundra'
          ? '#a8f288'
          : s.zone === 'aqueduct'
            ? '#7fd9a2'
            : s.zone === 'windmill'
              ? '#e6cc75'
              : s.zone === 'pillars'
                ? '#b3bd82'
                : s.zone === 'snowpeak'
                  ? '#cce6f5'
                  : '#f2e09b';

      const boulderTint =
        s.zone === 'snowpeak'
          ? '#dbeaf7'
          : s.zone === 'celestial'
            ? '#f0dec0'
            : s.zone === 'pillars'
              ? '#7c7e8c'
              : s.zone === 'aqueduct'
                ? '#8da397'
                : '#9c9284';

      const vineTint =
        s.zone === 'snowpeak'
          ? '#a3c8de'
          : s.zone === 'windmill'
            ? '#c9b45b'
            : s.zone === 'celestial'
              ? '#e3d07a'
              : '#78cc66';

      // 1. 3D Edge Curb Boulders & Surface Pebbles (breaks up flat silhouettes on EVERY island!)
      if (!isSummit) {
        const edgeRockCount = isPillar ? 3 : isStart ? 12 : Math.min(9, Math.max(4, Math.round((w + d) * 0.72)));
        for (let i = 0; i < edgeRockCount; i++) {
          const ang = (i / edgeRockCount) * Math.PI * 2 + (rand() - 0.5) * 0.38;
          // Keep direct front jump lane clear on start meadow
          if (isStart && Math.sin(ang) < -0.68 && Math.abs(Math.cos(ang)) < 0.42) continue;
          const rFrac = isPillar ? 0.88 : 0.86 + rand() * 0.12;
          const bx = x + Math.cos(ang) * rxMax * rFrac;
          const bz = z + Math.sin(ang) * rzMax * rFrac;
          const sc = isPillar ? 0.24 + rand() * 0.16 : 0.34 + rand() * 0.38;
          boulders.push({
            x: bx,
            y: y - 0.08,
            z: bz,
            sx: sc * (0.85 + rand() * 0.45),
            sy: sc * (0.65 + rand() * 0.45),
            sz: sc * (0.85 + rand() * 0.45),
            ry: rand() * Math.PI * 2,
            rx: (rand() - 0.5) * 0.3,
            rz: (rand() - 0.5) * 0.3,
            color: boulderTint,
          });
        }

        // Small scattered interior pebbles (real 3D micro-relief underfoot!)
        const pebbleCount = isPillar ? 2 : isStart ? 10 : 4;
        for (let i = 0; i < pebbleCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = 0.2 + rand() * 0.62;
          const sc = 0.11 + rand() * 0.13;
          boulders.push({
            x: x + Math.cos(ang) * rxMax * rr,
            y: y - 0.03,
            z: z + Math.sin(ang) * rzMax * rr,
            sx: sc * 1.25,
            sy: sc * 0.52,
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: boulderTint,
          });
        }
      }

      // 2. Wind-Swaying 3D Grass Tufts (lush in tundra/aqueduct/windmill, sparser in pillars/snowpeak)
      const grassMultiplier =
        s.zone === 'tundra'
          ? 1.0
          : s.zone === 'aqueduct'
            ? 0.72
            : s.zone === 'windmill'
              ? 0.62
              : s.zone === 'pillars'
                ? 0.38
                : s.zone === 'snowpeak'
                  ? 0.25
                  : 0.18;

      if (!isSummit && s.type !== 'bounce') {
        const tuftCount = Math.round((isStart ? 36 : isPillar ? 4 : Math.max(8, (w * d) * 0.7)) * grassMultiplier);
        for (let i = 0; i < tuftCount; i++) {
          const ang = rand() * Math.PI * 2;
          // Concentrate more lushly near perimeter so players have clean footing + rich rim silhouette!
          const rr = isStart ? 0.38 + rand() * 0.54 : 0.25 + Math.pow(rand(), 0.75) * 0.68;
          const gx = x + Math.cos(ang) * rxMax * rr;
          const gz = z + Math.sin(ang) * rzMax * rr;
          // Keep checkpoint lantern corner & center clear
          if (s.checkpoint && Math.hypot(gx - x, gz - z) < 1.35) continue;
          const sc = 0.68 + rand() * 0.65;
          grass.push({
            x: gx,
            y: y - 0.02,
            z: gz,
            sx: sc,
            sy: sc * (0.85 + rand() * 0.45),
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: grassTint,
          });
        }
      }

      // 3. 3D Wildflowers (blooming on tundra, aqueduct, windmill & celestial edges)
      if (!isSummit && !isPillar && (s.zone === 'tundra' || s.zone === 'aqueduct' || s.zone === 'windmill')) {
        const flowerCount = isStart ? 18 : Math.round(4 + rand() * 5);
        for (let i = 0; i < flowerCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = 0.42 + rand() * 0.48;
          const fx = x + Math.cos(ang) * rxMax * rr;
          const fz = z + Math.sin(ang) * rzMax * rr;
          const sc = 0.75 + rand() * 0.55;
          flowers.push({
            x: fx,
            y: y - 0.02,
            z: fz,
            sx: sc,
            sy: sc,
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: FLOWER_COLORS[Math.floor(rand() * FLOWER_COLORS.length)],
          });
        }
      }

      // 4. 3D Hanging Cliff Vines & Ivy draping naturally downward from island & pillar rims!
      if (!isSummit) {
        const vineCount = isPillar ? 2 : isStart ? 8 : Math.max(3, Math.round((w + d) * 0.42));
        for (let i = 0; i < vineCount; i++) {
          const ang = (i / vineCount) * Math.PI * 2 + rand() * 0.5;
          const vx = x + Math.cos(ang) * (rxMax * 1.03);
          const vz = z + Math.sin(ang) * (rzMax * 1.03);
          const scY = 0.65 + rand() * 0.85;
          vines.push({
            x: vx,
            y: y - 0.06,
            z: vz,
            sx: 0.85 + rand() * 0.35,
            sy: scY,
            sz: 0.85 + rand() * 0.35,
            ry: ang,
            color: vineTint,
          });
        }
      }

      // 5. Single-Trunk Organic Ghibli Pines (strictly clear of checkpoint lanterns & monument archways!)
      if (isStart) {
        const startTrees: [number, number, number][] = [
          [-3.15, -2.05, 0.92],
          [3.25, -1.85, 0.86],
          [3.15, 2.55, 1.0],
        ];
        for (const [ox, oz, sc] of startTrees) {
          pines.push({
            x: x + ox,
            y,
            z: z + oz,
            sx: sc,
            sy: sc,
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: '#ffffff',
          });
        }
      } else if (
        !isPillar &&
        !isSummit &&
        w >= 5.2 &&
        (s.zone === 'tundra' || s.zone === 'aqueduct' || s.zone === 'windmill' || s.zone === 'snowpeak')
      ) {
        // Place cleanly on the opposite (+X, +Z) flank from archways (-Z) and checkpoint lanterns (-X, +Z)!
        const hasMonument =
          s.propTag === 'ruin_gate' ||
          s.propTag === 'ruin_arch' ||
          s.propTag === 'aqueduct_arch' ||
          s.propTag === 'snow_shrine';
        const px = hasMonument || s.checkpoint ? x + w * 0.3 : x + (s.index % 2 === 0 ? -1 : 1) * w * 0.28;
        const pz = hasMonument ? z + d * 0.24 : z - d * 0.22;
        const sc = 0.72 + rand() * 0.24;
        pines.push({
          x: px,
          y,
          z: pz,
          sx: sc,
          sy: sc,
          sz: sc,
          ry: rand() * Math.PI * 2,
          color: s.zone === 'snowpeak' ? '#d9f0ff' : s.zone === 'windmill' ? '#f5dca4' : '#ffffff',
        });
      }
    }

    return { grass, flowers, boulders, vines, pines };
  }, [stages]);

  useEffect(() => {
    populateInstanced(grassRef.current, buckets.grass);
    populateInstanced(flowerRef.current, buckets.flowers);
    populateInstanced(boulderRef.current, buckets.boulders);
    populateInstanced(vineRef.current, buckets.vines);
    populateInstanced(pineTrunkRef.current, buckets.pines);
    populateInstanced(pineCanopyRef.current, buckets.pines);
  }, [buckets]);

  return (
    <group name="chunk-foliage-ecosystem">
      {buckets.grass.length > 0 && (
        <instancedMesh
          ref={grassRef}
          args={[assets.grassGeom, assets.grassMat, buckets.grass.length]}
          receiveShadow
          frustumCulled={false}
        />
      )}
      {buckets.flowers.length > 0 && (
        <instancedMesh
          ref={flowerRef}
          args={[assets.flowerGeom, assets.flowerMat, buckets.flowers.length]}
          frustumCulled={false}
        />
      )}
      {buckets.boulders.length > 0 && (
        <instancedMesh
          ref={boulderRef}
          args={[assets.boulderGeom, assets.boulderMat, buckets.boulders.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      )}
      {buckets.vines.length > 0 && (
        <instancedMesh
          ref={vineRef}
          args={[assets.vineGeom, assets.vineMat, buckets.vines.length]}
          frustumCulled={false}
        />
      )}
      {buckets.pines.length > 0 && (
        <>
          <instancedMesh
            ref={pineTrunkRef}
            args={[assets.pineTrunkGeom, assets.pineTrunkMat, buckets.pines.length]}
            castShadow
            receiveShadow
            frustumCulled={false}
          />
          <instancedMesh
            ref={pineCanopyRef}
            args={[assets.pineCanopyGeom, assets.pineCanopyMat, buckets.pines.length]}
            castShadow
            receiveShadow
            frustumCulled={false}
          />
        </>
      )}
    </group>
  );
}
