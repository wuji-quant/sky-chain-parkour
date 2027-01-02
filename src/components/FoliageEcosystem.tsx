import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { LevelStage } from '../level/levelData';
import { PHYSICS } from '../physics/constants';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { applyGhibliRimShader, foliageWindTimeUniform } from '../graphics/ghibliMaterials';
import {
  InstancedBushPlacement,
  InstancedForestLayer,
  InstancedTreePlacement,
  StylizedTreeVariant,
} from './StylizedLeafTrees';
import { ChunkLushGrassSea } from './LushGrassSea';

// Shared GPU uniforms updated once per frame for ALL wind-swaying & player-interactive 3D foliage!
const sharedWindUniform = { value: 0 };
const sharedPlayerPositions = [
  new THREE.Vector3(9999, 9999, 9999),
  new THREE.Vector3(9999, 9999, 9999),
  new THREE.Vector3(9999, 9999, 9999),
  new THREE.Vector3(9999, 9999, 9999),
];
const sharedPlayerPosUniform = { value: sharedPlayerPositions };
const sharedGrassUniforms = {
  uWindTime: sharedWindUniform,
  uPlayerPos: sharedPlayerPosUniform,
};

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

function buildWildflowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addColored = (geom: THREE.BufferGeometry, hex: string, tx = 0, ty = 0, tz = 0, rx = 0, ry = 0, rz = 0) => {
    const g = geom.index ? geom.toNonIndexed() : geom;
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
  const g = new THREE.DodecahedronGeometry(0.5, 1);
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
    const g = geom.index ? geom.toNonIndexed() : geom;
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
  for (let i = 0; i < 14; i++) {
    const t = i / 13;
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
  flowerGeom: THREE.BufferGeometry;
  flowerMat: THREE.MeshStandardMaterial;
  boulderGeom: THREE.BufferGeometry;
  boulderMat: THREE.MeshStandardMaterial;
  vineGeom: THREE.BufferGeometry;
  vineMat: THREE.MeshStandardMaterial;
} | null = null;

function getSharedFoliageAssets() {
  if (_sharedCache) return _sharedCache;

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
    true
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
 * Single global ticker syncing wind time + ALL 1–4 player boot coordinates into grass sea & flower shaders!
 */
export function FoliageWindTicker() {
  useFrame((state) => {
    sharedWindUniform.value = state.clock.elapsedTime;
    foliageWindTimeUniform.value = state.clock.elapsedTime;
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
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (applyColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

const FLOWER_COLORS = ['#fff7e0', '#f2cb5e', '#e8b976', '#a8d5f0', '#f5e4b8'];

/**
 * v11 Production Zero-Stutter Instanced 3D Ecosystem (ZERO legacy AI rim rocks or alpha-card trees!):
 * - Single-Draw-Call Zelda/Ghibli GPU-Instanced Lush Grass Sea (`ChunkLushGrassSea`)
 * - 100% Instanced v11 Cycles-Baked Sculpted Clumped Trees & Bushes + Smooth Trunk Colliders
 * - Instanced Wildflowers, Hanging Cliff Vines & Flat Pebbles
 */
export function ChunkFoliageEcosystem({
  stages,
  groundMap,
  active,
}: {
  stages: LevelStage[];
  groundMap: THREE.Texture;
  active: boolean;
}) {
  const assets = useMemo(() => getSharedFoliageAssets(), []);
  const grassDensity = useGameStore((s) => s.grassDensity);

  const flowerRef = useRef<THREE.InstancedMesh>(null);
  const boulderRef = useRef<THREE.InstancedMesh>(null);
  const vineRef = useRef<THREE.InstancedMesh>(null);

  const buckets = useMemo(() => {
    const flowers: InstanceItem[] = [];
    const boulders: InstanceItem[] = [];
    const vines: InstanceItem[] = [];
    const heroTrees: InstancedTreePlacement[] = [];
    const heroBushes: InstancedBushPlacement[] = [];

    for (const s of stages) {
      if (s.type !== 'static') {
        continue;
      }

      const [x, y, z] = s.position;
      const [w, , d] = s.size;
      const rand = makeSeededRand(s.index * 71 + Math.round(y * 3));
      // Match exact circular CylinderCollider radius (min(w, d) * 0.5) so rim rocks hug tightly without foot clipping!
      const exactR = Math.min(w, d) * 0.5;
      const rxMax = exactR * 0.94;
      const rzMax = exactR * 0.94;
      const isStart = s.propTag === 'start_meadow';
      const isSummit = Boolean(s.isSummit);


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
          ? '#c4d2dc'
          : s.zone === 'windmill'
            ? '#c9a64c'
            : s.zone === 'celestial'
              ? '#ddc46c'
              : '#6ea05a';

      // 1. Clean architectural island rims: v11_sky_island_base.glb frames every island crisply
      //    with beveled ivory-stone & bronze trim -> ZERO legacy dark olive play-doh rim boulders!

      // 2. Subtle Flat Ground Pebbles (max 8cm tall -> zero trip/clip look)
      if (!isSummit) {
        const pebbleCount = isStart ? 12 : 5;
        for (let i = 0; i < pebbleCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = 0.78 + rand() * 0.14;
          const sc = 0.12 + rand() * 0.16;
          boulders.push({
            x: x + Math.cos(ang) * rxMax * rr,
            y: y - 0.03,
            z: z + Math.sin(ang) * rzMax * rr,
            sx: sc * 1.25,
            sy: sc * 0.42,
            sz: sc,
            ry: rand() * Math.PI * 2,
            color: boulderTint,
          });
        }
      }

      // 3. Vibrant 3D Wildflowers rising organically out of the lush GPU grass sea (kept clean on cross pads!)
      if (!isSummit &&  s.branch !== 'cross' && (s.zone === 'tundra' || s.zone === 'aqueduct' || s.zone === 'windmill')) {
        const flowerCount = isStart ? 38 : s.branch === 'left' || s.branch === 'right' ? 4 : Math.round(7 + rand() * 7);
        for (let i = 0; i < flowerCount; i++) {
          const ang = rand() * Math.PI * 2;
          const rr = 0.67 + rand() * 0.25;
          const fx = x + Math.cos(ang) * rxMax * rr;
          const fz = z + Math.sin(ang) * rzMax * rr;
          const sc = 0.68 + rand() * 0.54;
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

      // 4. Cascading 3D Hanging Cliff Vines draping over rim rocks
      if (!isSummit) {
        const vineCount = isStart ? 14 : Math.max(5, Math.round((w + d) * 0.62));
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

      // 5. Instanced Airy Ghibli Alpha-Card Trees (with automatic smooth trunk colliders!) & Fluffy Bushes
      if (isStart) {
        const sRatio = w / 8.8;
        heroTrees.push(
          { key: `${s.id}_t0`, variant: 'pine', position: [x - 2.85 * sRatio, y, z - 1.95 * sRatio], scale: 0.88, rotationY: 0.6, frosted: false },
          { key: `${s.id}_t1`, variant: 'sakura', position: [x + 2.8 * sRatio, y, z - 1.7 * sRatio], scale: 0.84, rotationY: 2.3, frosted: false }
        );
        heroBushes.push(
          { key: `${s.id}_b0`, position: [x - 2.4 * sRatio, y, z - 2.65 * sRatio], scale: 0.78 * sRatio, rotationY: 0.5 },
          { key: `${s.id}_b1`, position: [x + 2.65 * sRatio, y, z + 1.55 * sRatio], scale: 0.84 * sRatio, rotationY: 1.9 },
          { key: `${s.id}_b2`, position: [x + 2.3 * sRatio, y, z - 2.55 * sRatio], scale: 0.72 * sRatio, rotationY: 3.6 }
        );
      } else if (
        !isSummit &&
        w >= 4.8 &&
        (s.zone === 'tundra' || s.zone === 'aqueduct' || s.zone === 'windmill' || s.zone === 'snowpeak')
      ) {
        const hasMonument =
          s.propTag === 'ruin_gate' ||
          s.propTag === 'ruin_arch' ||
          s.propTag === 'aqueduct_arch' ||
          s.propTag === 'snow_shrine';
        // Keep checkpoint spawn plazas completely clear of solid tree trunk colliders!
        const px = s.checkpoint
          ? x + w * 0.36
          : hasMonument
            ? x + w * 0.2
            : x + (s.index % 2 === 0 ? -1 : 1) * w * 0.2;
        const pz = s.checkpoint
          ? z + d * 0.26
          : hasMonument
            ? z + d * 0.16
            : z - d * 0.16;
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

    return { flowers, boulders, vines, heroTrees, heroBushes };
  }, [stages]);

  useEffect(() => {
    populateInstanced(flowerRef.current, buckets.flowers, true);
    populateInstanced(boulderRef.current, buckets.boulders, true);
    populateInstanced(vineRef.current, buckets.vines, true);
  }, [buckets]);

  useEffect(() => {
    const ratio = Math.min(1, Math.max(0.25, grassDensity));
    if (flowerRef.current) {
      flowerRef.current.count = Math.floor(buckets.flowers.length * ratio);
    }
    if (vineRef.current) {
      vineRef.current.count = Math.floor(buckets.vines.length * Math.min(1, ratio + 0.15));
    }
  }, [buckets, grassDensity]);

  return (
    <group name="chunk-foliage-ecosystem">
      {/* 1. Single-Draw-Call Zelda/Ghibli GPU-Instanced Lush Grass Sea */}
      <ChunkLushGrassSea stages={stages} groundMap={groundMap} sharedUniforms={sharedGrassUniforms} />

      {/* 2. Small Ground Decor (NO castShadow -> massive GPU savings!) */}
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

      {/* 3. Instanced v11 Sculpted Forest & Bushes + Automatic Tree Trunk Colliders */}
      <InstancedForestLayer trees={buckets.heroTrees} bushes={buckets.heroBushes} active={active} />
    </group>
  );
}
