import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { LevelStage } from '../level/levelData';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';
import { applyGhibliRimShader } from '../graphics/ghibliMaterials';
import { StylizedGhibliBush, StylizedGhibliTree, StylizedTreeVariant } from './StylizedLeafTrees';

const DRACO_PATH = '/draco/';

// Shared GPU uniforms updated once per frame for ALL wind-swaying & player-interactive 3D foliage!
const sharedWindUniform = { value: 0 };
const sharedPlayerPositions = [
  new THREE.Vector3(9999, 9999, 9999),
  new THREE.Vector3(9999, 9999, 9999),
  new THREE.Vector3(9999, 9999, 9999),
  new THREE.Vector3(9999, 9999, 9999),
];
const sharedPlayerPosUniform = { value: sharedPlayerPositions };

function patchInteractiveWindShader(
  mat: THREE.MeshStandardMaterial,
  amplitude = 0.14,
  freq = 2.4,
  hangDown = false,
  playerBend = false
) {
  const prevCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uWindTime = sharedWindUniform;
    shader.uniforms.uPlayerPos = sharedPlayerPosUniform;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uWindTime;
      uniform vec3 uPlayerPos[4];`
    );

    const weightExpr = hangDown
      ? 'clamp(-transformed.y * 0.45, 0.0, 1.0)'
      : 'clamp(transformed.y * 1.48, 0.0, 1.0)';

    const playerInteractGLSL = playerBend
      ? `
        // Interactive Grass/Flower Bending: blades organically part away from all 1-4 players' boots!
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        for (int pIdx = 0; pIdx < 4; pIdx++) {
          vec3 footPos = uPlayerPos[pIdx];
          vec3 diff = instOrigin - footPos;
          if (abs(diff.y) < 1.35) {
            float d2 = length(diff.xz);
            float bend = smoothstep(1.12, 0.14, d2);
            if (bend > 0.001) {
              vec2 pushDir = d2 > 0.02 ? diff.xz / d2 : vec2(1.0, 0.0);
              // Transform world push direction into local instanced space (approximate yaw via inst columns)
              transformed.x += pushDir.x * bend * 0.42 * wWeight;
              transformed.z += pushDir.y * bend * 0.42 * wWeight;
              transformed.y -= bend * 0.16 * wWeight;
            }
          }
        }`
      : '';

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
        ${playerInteractGLSL}
      }`
    );
  };
  mat.customProgramCacheKey = () =>
    `ghibli-iwind-${amplitude}-${freq}-${hangDown ? 'hang' : 'up'}-${playerBend ? 'bend' : 'static'}`;
  return mat;
}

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

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cRoot = new THREE.Color('#285e32');
  const cMid = new THREE.Color('#5da846');
  const cTip = new THREE.Color('#c6e868');
  const tmp = new THREE.Color();

  const bladeConfigs = [
    { ang: 0.0, h: 0.58, lean: 0.17, w: 0.075 },
    { ang: 1.05, h: 0.48, lean: 0.22, w: 0.068 },
    { ang: 2.1, h: 0.64, lean: 0.15, w: 0.078 },
    { ang: 3.15, h: 0.46, lean: 0.24, w: 0.066 },
    { ang: 4.2, h: 0.54, lean: 0.19, w: 0.072 },
    { ang: 5.25, h: 0.42, lean: 0.21, w: 0.064 },
  ];

  for (const b of bladeConfigs) {
    const g = new THREE.PlaneGeometry(b.w, b.h, 1, 3).toNonIndexed();
    const p = g.attributes.position;
    const cols = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      let vx = p.getX(i);
      const vy = p.getY(i) + b.h * 0.5;
      const t = THREE.MathUtils.clamp(vy / b.h, 0, 1);
      vx *= 1.0 - t * 0.88;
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

  addColored(new THREE.CylinderGeometry(0.016, 0.022, 0.48, 5), '#478f42', 0, 0.24, 0, 0.08, 0, 0.05);
  addColored(new THREE.ConeGeometry(0.055, 0.16, 4), '#59a64c', 0.045, 0.18, 0.02, 0.1, 0, -0.85);
  addColored(new THREE.ConeGeometry(0.05, 0.15, 4), '#59a64c', -0.045, 0.22, -0.02, -0.1, 0, 0.85);
  addColored(new THREE.DodecahedronGeometry(0.055, 0), '#ffd94d', 0.02, 0.49, 0.03);
  for (let k = 0; k < 5; k++) {
    const ang = (k / 5) * Math.PI * 2;
    addColored(
      new THREE.SphereGeometry(0.062, 5, 4),
      '#ffffff',
      0.02 + Math.cos(ang) * 0.086,
      0.485,
      0.03 + Math.sin(ang) * 0.086,
      0,
      ang,
      0.35
    );
  }
  return mergeNonIndexedGeoms(parts);
}

function buildBoulderGeometry(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(0.5, 1).toNonIndexed();
  const p = g.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const cBot = new THREE.Color('#66625a');
  const cTop = new THREE.Color('#b5aea0');
  const tmp = new THREE.Color();

  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i);
    let y = p.getY(i);
    let z = p.getZ(i);
    const n = 1.0 + 0.17 * Math.sin(x * 7.1 + z * 5.3) + 0.12 * Math.cos(y * 6.4 - x * 4.8);
    x *= n * 1.15;
    y *= n * 0.72;
    z *= n * 1.05;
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

  addPart(new THREE.CylinderGeometry(0.022, 0.012, 2.35, 5), '#386b35', 0, -1.17, 0);
  addPart(new THREE.CylinderGeometry(0.016, 0.009, 1.45, 4), '#44783c', 0.14, -0.75, 0.08, 0.05, 0, -0.08);
  for (let i = 0; i < 16; i++) {
    const t = i / 15;
    const ly = -0.12 - t * 2.12;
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

let _sharedCache: {
  grassGeom: THREE.BufferGeometry;
  grassMat: THREE.MeshStandardMaterial;
  flowerGeom: THREE.BufferGeometry;
  flowerMat: THREE.MeshStandardMaterial;
  boulderGeom: THREE.BufferGeometry;
  boulderMat: THREE.MeshStandardMaterial;
  vineGeom: THREE.BufferGeometry;
  vineMat: THREE.MeshStandardMaterial;
} | null = null;

function getSharedFoliageAssets() {
  if (_sharedCache) return _sharedCache;

  const grassMat = patchInteractiveWindShader(
    applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.8,
        side: THREE.DoubleSide,
      }),
      { rimColor: '#ffea94', rimStrength: 0.54, rimPower: 2.3 }
    ),
    0.14,
    2.5,
    false,
    true // REAL-TIME PLAYER FOOT GRASS BENDING!
  );

  const flowerMat = patchInteractiveWindShader(
    applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.62,
      }),
      { rimColor: '#fff4c2', rimStrength: 0.52, rimPower: 2.2 }
    ),
    0.12,
    2.3,
    false,
    true // REAL-TIME PLAYER FOOT FLOWER BENDING!
  );

  const boulderMat = applyGhibliRimShader(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.05,
      flatShading: true,
    }),
    { rimColor: '#ffd18a', rimStrength: 0.38 }
  );

  const vineMat = patchInteractiveWindShader(
    applyGhibliRimShader(
      new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.82,
      }),
      { rimColor: '#d4f288', rimStrength: 0.44 }
    ),
    0.18,
    1.85,
    true,
    false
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
  };
  return _sharedCache;
}

/**
 * Single global ticker syncing wind time + ALL 1–4 player boot coordinates into grass/flower shaders!
 */
export function FoliageWindTicker() {
  useFrame((state) => {
    sharedWindUniform.value = state.clock.elapsedTime;
    const n = runtimeRef.partySize;
    for (let i = 0; i < 4; i++) {
      if (i < n) {
        const p = runtimeRef.party[i].pos;
        sharedPlayerPositions[i].set(p.x, p.y - PHYSICS.PLAYER_FOOT_OFFSET, p.z);
      } else {
        sharedPlayerPositions[i].set(9999, 9999, 9999);
      }
    }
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

function populateInstanced(mesh: THREE.InstancedMesh | null, items: InstanceItem[], applyColor = true) {
  if (!mesh || items.length === 0) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    _dummy.position.set(it.x, it.y, it.z);
    _dummy.rotation.set(it.rx ?? 0, it.ry, it.rz ?? 0);
    _dummy.scale.set(it.sx, it.sy, it.sz);
    _dummy.updateMatrix();
    mesh.setMatrixAt(i, _dummy.matrix);
    if (applyColor) {
      _col.set(it.color);
      mesh.setColorAt(i, _col);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (applyColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

function extractFirstMesh(scene: THREE.Object3D, maxAniso: number, rimColor: string) {
  let foundGeom: THREE.BufferGeometry | null = null;
  let foundMat: THREE.MeshStandardMaterial | null = null;
  scene.traverse((node) => {
    if (!foundGeom && node instanceof THREE.Mesh && node.geometry) {
      foundGeom = node.geometry;
      const orig = node.material as THREE.MeshStandardMaterial | undefined;
      if (orig && orig.isMeshStandardMaterial) {
        const mat = orig.clone();
        if (mat.map) {
          mat.map.anisotropy = maxAniso;
          mat.map.colorSpace = THREE.SRGBColorSpace;
        }
        mat.roughness = 0.78;
        mat.metalness = 0.04;
        applyGhibliRimShader(mat, { rimColor, rimStrength: 0.45, rimPower: 2.4 });
        foundMat = mat;
      }
    }
  });
  return { geom: foundGeom, mat: foundMat };
}

const FLOWER_COLORS = ['#fff8dc', '#ffd257', '#ff99b4', '#94e4ff', '#e4b8ff', '#ffb878'];

/**
 * Chunk-Scoped Cinema 3D Ecosystem (active only within ±65m of player altitude!):
 * - High-density 3D grass tufts & wildflowers with real-time player-foot bending Shader
 * - Sculpted L4 Hunyuan3D-2 `rim_moss_rock_a/b` InstancedMesh densely hugging EVERY island rim
 *   to completely eliminate straight polygon plateau hard edges!
 * - Cascading 3D hanging cliff vines & mossy pebbles
 * - Airy Alpha-Tested Painterly Ghibli Trees (`StylizedGhibliTree`) & Fluffy Bushes (`StylizedGhibliBush`)
 */
export function ChunkFoliageEcosystem({ stages }: { stages: LevelStage[] }) {
  const { gl } = useThree();
  const maxAniso = Math.min(16, gl.capabilities.getMaxAnisotropy());
  const assets = useMemo(() => getSharedFoliageAssets(), []);

  const rimRockA = useGLTF('/assets/models/rim_moss_rock_a.glb', DRACO_PATH);
  const rimRockB = useGLTF('/assets/models/rim_moss_rock_b.glb', DRACO_PATH);

  const rimAssetsA = useMemo(() => extractFirstMesh(rimRockA.scene, maxAniso, '#d4f288'), [rimRockA.scene, maxAniso]);
  const rimAssetsB = useMemo(() => extractFirstMesh(rimRockB.scene, maxAniso, '#ffd694'), [rimRockB.scene, maxAniso]);

  const grassRef = useRef<THREE.InstancedMesh>(null);
  const flowerRef = useRef<THREE.InstancedMesh>(null);
  const boulderRef = useRef<THREE.InstancedMesh>(null);
  const vineRef = useRef<THREE.InstancedMesh>(null);
  const rimARef = useRef<THREE.InstancedMesh>(null);
  const rimBRef = useRef<THREE.InstancedMesh>(null);

  const buckets = useMemo(() => {
    const grass: InstanceItem[] = [];
    const flowers: InstanceItem[] = [];
    const boulders: InstanceItem[] = [];
    const vines: InstanceItem[] = [];
    const rimRocksA: InstanceItem[] = [];
    const rimRocksB: InstanceItem[] = [];
    const heroTrees: {
      key: string;
      variant: StylizedTreeVariant;
      position: [number, number, number];
      scale: number;
      rotationY: number;
      frosted: boolean;
    }[] = [];
    const heroBushes: {
      key: string;
      position: [number, number, number];
      scale: number;
      rotationY: number;
    }[] = [];

    for (const s of stages) {
      if (s.type !== 'static' && s.type !== 'pillar' && s.type !== 'bounce' && s.type !== 'updraft') {
        continue;
      }

      const [x, y, z] = s.position;
      const [w, , d] = s.size;
      const rand = makeSeededRand(s.index * 71 + Math.round(y * 3));
      const rxMax = w * 0.45;
      const rzMax = d * 0.45;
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

      // 1. Sculpted Rim-Hugging Mossy Cliff Rocks overlapping the plateau edge cleanly (ZERO sharp circular disc seam!)
      if (!isSummit && !isPillar && s.zone !== 'celestial') {
        const rimCount = isStart ? 24 : Math.min(16, Math.max(8, Math.round((w + d) * 1.3)));
        for (let i = 0; i < rimCount; i++) {
          const ang = (i / rimCount) * Math.PI * 2 + (rand() - 0.5) * 0.16;
          // Keep direct front jump takeoff lane (-Z) slightly lower so player steps cleanly onto pillar
          const isFrontJumpLane = isStart && Math.sin(ang) < -0.78 && Math.abs(Math.cos(ang)) < 0.34;
          const distScale = isFrontJumpLane ? 1.05 : 0.99 + (rand() - 0.5) * 0.05;
          const bx = x + Math.cos(ang) * rxMax * distScale;
          const bz = z + Math.sin(ang) * rzMax * distScale;
          const sc = (isStart ? 0.92 : 0.68) + rand() * 0.4;
          const item: InstanceItem = {
            x: bx,
            // Seated flush/slightly above plateau lip (+0.08..+0.20) so mossy boulder tops seamlessly wrap the geometric edge!
            y: y + (isFrontJumpLane ? -0.14 : 0.08 + rand() * 0.14),
            z: bz,
            sx: sc * (1.05 + rand() * 0.3),
            sy: sc * (0.76 + rand() * 0.28),
            sz: sc * (1.05 + rand() * 0.3),
            ry: -ang + Math.PI * 0.5 + (rand() - 0.5) * 0.6,
            rx: (rand() - 0.5) * 0.12,
            rz: (rand() - 0.5) * 0.12,
            color: '#ffffff',
          };
          if (i % 2 === 0) rimRocksA.push(item);
          else rimRocksB.push(item);
        }
      }

      // 2. Interior Scattered Pebbles & Small Stone Accents
      if (!isSummit) {
        const pebbleCount = isPillar ? 3 : isStart ? 14 : 6;
        for (let i = 0; i < pebbleCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = 0.22 + rand() * 0.68;
          const sc = 0.14 + rand() * 0.22;
          boulders.push({
            x: x + Math.cos(ang) * rxMax * rr,
            y: y - 0.04,
            z: z + Math.sin(ang) * rzMax * rr,
            sx: sc * 1.3,
            sy: sc * 0.55,
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: boulderTint,
          });
        }
      }

      // 3. Lush High-Density 3D Grass Tufts (interactive bending when players run through!)
      const grassMult =
        s.zone === 'tundra'
          ? 1.0
          : s.zone === 'aqueduct'
            ? 0.72
            : s.zone === 'windmill'
              ? 0.6
              : s.zone === 'pillars'
                ? 0.36
                : s.zone === 'snowpeak'
                  ? 0.22
                  : 0.16;

      if (!isSummit && s.type !== 'bounce') {
        const tuftCount = Math.round((isStart ? 68 : isPillar ? 5 : Math.max(12, w * d * 1.1)) * grassMult);
        for (let i = 0; i < tuftCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = isStart ? 0.15 + Math.pow(rand(), 0.68) * 0.82 : 0.2 + Math.pow(rand(), 0.72) * 0.75;
          const gx = x + Math.cos(ang) * rxMax * rr;
          const gz = z + Math.sin(ang) * rzMax * rr;
          const sc = 0.62 + rand() * 0.68;
          grass.push({
            x: gx,
            y: y - 0.02,
            z: gz,
            sx: sc,
            sy: sc * (0.82 + rand() * 0.45),
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: grassTint,
          });
        }
      }

      // 4. Rich 3D Wildflowers (100% real 3D geometry over pure flower-free 2K meadow grass!)
      if (!isSummit && !isPillar && (s.zone === 'tundra' || s.zone === 'aqueduct' || s.zone === 'windmill')) {
        const flowerCount = isStart ? 34 : Math.round(6 + rand() * 7);
        for (let i = 0; i < flowerCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = 0.22 + rand() * 0.72;
          const fx = x + Math.cos(ang) * rxMax * rr;
          const fz = z + Math.sin(ang) * rzMax * rr;
          const sc = 0.7 + rand() * 0.56;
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

      // 5. Dense Cascading 3D Hanging Cliff Vines & Ivy draping over rim rocks!
      if (!isSummit) {
        const vineCount = isPillar ? 3 : isStart ? 14 : Math.max(5, Math.round((w + d) * 0.65));
        for (let i = 0; i < vineCount; i++) {
          const ang = (i / vineCount) * Math.PI * 2 + rand() * 0.4;
          const vx = x + Math.cos(ang) * (rxMax * 1.07);
          const vz = z + Math.sin(ang) * (rzMax * 1.07);
          const scY = 0.72 + rand() * 0.9;
          vines.push({
            x: vx,
            y: y - 0.06,
            z: vz,
            sx: 0.9 + rand() * 0.38,
            sy: scY,
            sz: 0.9 + rand() * 0.38,
            ry: ang,
            color: vineTint,
          });
        }
      }

      // 6. Airy Alpha-Tested Painterly Ghibli Trees & Fluffy Bushes (ZERO clay blobs!)
      if (isStart) {
        heroTrees.push(
          { key: `${s.id}_t0`, variant: 'pine', position: [x - 3.25, y, z - 2.05], scale: 0.92, rotationY: 0.6, frosted: false },
          { key: `${s.id}_t1`, variant: 'sakura', position: [x + 3.15, y, z - 1.75], scale: 0.88, rotationY: 2.3, frosted: false }
        );
        heroBushes.push(
          { key: `${s.id}_b0`, position: [x - 2.85, y, z - 3.05], scale: 0.85, rotationY: 0.5 },
          { key: `${s.id}_b1`, position: [x + 3.15, y, z + 1.85], scale: 0.92, rotationY: 1.9 },
          { key: `${s.id}_b2`, position: [x + 2.65, y, z - 2.95], scale: 0.76, rotationY: 3.6 }
        );
      } else if (
        !isPillar &&
        !isSummit &&
        w >= 5.2 &&
        (s.zone === 'tundra' || s.zone === 'aqueduct' || s.zone === 'windmill' || s.zone === 'snowpeak')
      ) {
        const hasMonument =
          s.propTag === 'ruin_gate' ||
          s.propTag === 'ruin_arch' ||
          s.propTag === 'aqueduct_arch' ||
          s.propTag === 'snow_shrine';
        const px = hasMonument || s.checkpoint ? x + w * 0.2 : x + (s.index % 2 === 0 ? -1 : 1) * w * 0.2;
        const pz = hasMonument ? z + d * 0.16 : z - d * 0.16;
        const sc = 0.68 + rand() * 0.2;
        const variant: StylizedTreeVariant =
          s.zone === 'tundra'
            ? s.index % 3 === 0
              ? 'sakura'
              : s.index % 2 === 0
                ? 'broadleaf'
                : 'pine'
            : s.zone === 'aqueduct'
              ? 'broadleaf'
              : s.zone === 'windmill' && s.index % 3 === 0
                ? 'sakura'
                : 'pine';
        heroTrees.push({
          key: `${s.id}_t0`,
          variant,
          position: [px, y, pz],
          scale: sc,
          rotationY: rand() * Math.PI * 2,
          frosted: s.zone === 'snowpeak',
        });
        if (s.zone !== 'snowpeak') {
          heroBushes.push({
            key: `${s.id}_b0`,
            position: [px + (s.index % 2 === 0 ? -0.85 : 0.85), y, pz + 0.55],
            scale: 0.68,
            rotationY: rand() * Math.PI * 2,
          });
        }
      }
    }

    return { grass, flowers, boulders, vines, rimRocksA, rimRocksB, heroTrees, heroBushes };
  }, [stages]);

  useEffect(() => {
    populateInstanced(grassRef.current, buckets.grass, true);
    populateInstanced(flowerRef.current, buckets.flowers, true);
    populateInstanced(boulderRef.current, buckets.boulders, true);
    populateInstanced(vineRef.current, buckets.vines, true);
    populateInstanced(rimARef.current, buckets.rimRocksA, false);
    populateInstanced(rimBRef.current, buckets.rimRocksB, false);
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

      {/* Dense Sculpted Rim-Hugging Mossy Cliff Rocks hiding all polygon island hard edges! */}
      {rimAssetsA.geom && rimAssetsA.mat && buckets.rimRocksA.length > 0 && (
        <instancedMesh
          ref={rimARef}
          args={[rimAssetsA.geom, rimAssetsA.mat, buckets.rimRocksA.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      )}
      {rimAssetsB.geom && rimAssetsB.mat && buckets.rimRocksB.length > 0 && (
        <instancedMesh
          ref={rimBRef}
          args={[rimAssetsB.geom, rimAssetsB.mat, buckets.rimRocksB.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        />
      )}

      {/* Airy Alpha-Tested Painterly Ghibli Trees & Fluffy Bushes */}
      {buckets.heroTrees.map((tr) => (
        <StylizedGhibliTree
          key={tr.key}
          variant={tr.variant}
          position={tr.position}
          scale={tr.scale}
          rotationY={tr.rotationY}
          frosted={tr.frosted}
        />
      ))}
      {buckets.heroBushes.map((b) => (
        <StylizedGhibliBush
          key={b.key}
          position={b.position}
          scale={b.scale}
          rotationY={b.rotationY}
        />
      ))}
    </group>
  );
}
