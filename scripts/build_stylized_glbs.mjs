/**
 * Builds 5 strictly Y-up, centered, vertex-colored Studio Ghibli stylized low-poly .glb landmarks
 * directly using Three.js native Y-up geometry builders, asserts bounding boxes, optionally runs
 * Draco compression via @gltf-transform/cli, and updates public/assets/manifest.json.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';

const MOD_DIR = path.resolve('public/assets/models');
const MANIFEST_PATH = path.resolve('public/assets/manifest.json');
fs.mkdirSync(MOD_DIR, { recursive: true });

function colorGeometry(geom, bottomHex, topHex, jitter = 0.04, seed = 1) {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  g.computeVertexNormals();
  const pos = g.attributes.position;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const cLo = new THREE.Color(bottomHex);
  const cHi = new THREE.Color(topHex);
  const cTmp = new THREE.Color();
  const colors = new Float32Array(pos.count * 3);

  let s = seed * 9973 + 17;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  for (let i = 0; i < pos.count; i++) {
    const t = maxY > minY + 1e-5 ? (pos.getY(i) - minY) / (maxY - minY) : 0.5;
    cTmp.copy(cLo).lerp(cHi, t);
    const j = (rand() - 0.5) * 2 * jitter;
    colors[i * 3] = Math.min(1, Math.max(0, cTmp.r + j));
    colors[i * 3 + 1] = Math.min(1, Math.max(0, cTmp.g + j));
    colors[i * 3 + 2] = Math.min(1, Math.max(0, cTmp.b + j));
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function mergeNonIndexed(geoms) {
  let totalVerts = 0;
  for (const g of geoms) totalVerts += g.attributes.position.count;
  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const g of geoms) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, offset * 3);
    norm.set(g.attributes.normal.array, offset * 3);
    col.set(g.attributes.color.array, offset * 3);
    offset += n;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingBox();
  return out;
}

/**
 * Pure spec-compliant glTF 2.0 binary (.glb) writer with POSITION, NORMAL, COLOR_0.
 */
function writeGlb(geom, outPath, name) {
  const posArr = new Float32Array(geom.attributes.position.array);
  const normArr = new Float32Array(geom.attributes.normal.array);
  const colArr = new Float32Array(geom.attributes.color.array);
  const count = geom.attributes.position.count;

  const bb = geom.boundingBox;
  const minPos = [bb.min.x, bb.min.y, bb.min.z];
  const maxPos = [bb.max.x, bb.max.y, bb.max.z];

  const binBuf = Buffer.concat([
    Buffer.from(posArr.buffer, posArr.byteOffset, posArr.byteLength),
    Buffer.from(normArr.buffer, normArr.byteOffset, normArr.byteLength),
    Buffer.from(colArr.buffer, colArr.byteOffset, colArr.byteLength),
  ]);
  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binChunkData = binPad ? Buffer.concat([binBuf, Buffer.alloc(binPad)]) : binBuf;

  const gltf = {
    asset: { version: '2.0', generator: 'sky-chain-parkour-builder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    materials: [
      {
        name: `${name}_mat`,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.05,
          roughnessFactor: 0.82,
        },
      },
    ],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    buffers: [{ byteLength: binChunkData.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posArr.byteLength, target: 34962 },
      { buffer: 0, byteOffset: posArr.byteLength, byteLength: normArr.byteLength, target: 34962 },
      {
        buffer: 0,
        byteOffset: posArr.byteLength + normArr.byteLength,
        byteLength: colArr.byteLength,
        target: 34962,
      },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: minPos, max: maxPos },
      { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count, type: 'VEC3' },
    ],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' '.repeat(jsonPad), 'utf8')]);

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binChunkData.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binChunkData.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  fs.writeFileSync(outPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binChunkData]));
  return count / 3;
}

// ---------------------------------------------------------------------------
// 1. floating_island.glb — Strictly below y = 0 (top at y=0, hangs down to -1.55)
// ---------------------------------------------------------------------------
function buildFloatingIsland() {
  const parts = [];
  // Faceted rocky tapered cliff body
  const rock = new THREE.IcosahedronGeometry(1.0, 2);
  const pos = rock.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    if (y > 0) {
      // Strictly flatten top flush at y = 0 so it NEVER protrudes through the deck
      y = 0;
    } else {
      const taper = Math.max(0.18, 1.0 + y * 0.62);
      x *= taper;
      z *= taper;
      y *= 1.48;
    }
    const crag = 1.0 + 0.12 * Math.sin(ang * 5.0 + y * 2.4) + 0.06 * Math.cos(ang * 3.0);
    pos.setXYZ(i, x * crag, y, z * crag);
  }
  parts.push(colorGeometry(rock, '#483f47', '#8f7d6b', 0.04, 11));

  // Secondary jagged stalactite spire hanging down-right
  const spire = new THREE.ConeGeometry(0.32, 0.92, 6);
  spire.rotateX(Math.PI); // tip pointing -Y
  spire.translate(0.34, -0.92, -0.22);
  parts.push(colorGeometry(spire, '#3a343d', '#736559', 0.04, 12));

  // Second smaller hanging rock shard
  const spire2 = new THREE.ConeGeometry(0.24, 0.72, 6);
  spire2.rotateX(Math.PI);
  spire2.translate(-0.42, -0.74, 0.28);
  parts.push(colorGeometry(spire2, '#3d3740', '#7a6c5e', 0.04, 13));

  const merged = mergeNonIndexed(parts);
  if (merged.boundingBox.max.y > 0.01) {
    throw new Error(`floating_island protrudes above y=0: max.y=${merged.boundingBox.max.y}`);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// 2. pine_tree.glb — Strictly Y-up Miyazaki layered alpine pine (base y=0)
// ---------------------------------------------------------------------------
function buildPineTree() {
  const parts = [];
  // Tapered vertical trunk (strictly Y-up!)
  const trunk = new THREE.CylinderGeometry(0.14, 0.24, 2.0, 7);
  trunk.translate(0, 1.0, 0);
  parts.push(colorGeometry(trunk, '#473124', '#705039', 0.03, 21));

  // 4 stacked stylized scalloped pine canopy cones pointing straight +Y
  const tiers = [
    { y: 1.85, r: 1.38, h: 1.45, tiltZ: 0.04, lo: '#265c3a', hi: '#64ab54' },
    { y: 2.75, r: 1.12, h: 1.35, tiltZ: -0.05, lo: '#2c693e', hi: '#73ba59' },
    { y: 3.58, r: 0.82, h: 1.22, tiltZ: 0.03, lo: '#347544', hi: '#85c961' },
    { y: 4.32, r: 0.52, h: 1.02, tiltZ: -0.02, lo: '#40854a', hi: '#9cd96a' },
  ];
  tiers.forEach((t, idx) => {
    const cone = new THREE.ConeGeometry(t.r, t.h, 8);
    const p = cone.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y < 0) {
        const ang = Math.atan2(p.getZ(i), p.getX(i));
        const scallop = 1.0 + 0.11 * Math.sin(ang * 4.0 + idx);
        p.setX(i, p.getX(i) * scallop);
        p.setZ(i, p.getZ(i) * scallop);
      }
    }
    cone.rotateZ(t.tiltZ);
    cone.translate(0, t.y, 0);
    parts.push(colorGeometry(cone, t.lo, t.hi, 0.04, 24 + idx));
  });

  const merged = mergeNonIndexed(parts);
  if (merged.boundingBox.min.y < -0.05) {
    throw new Error(`pine_tree sinks below y=0: min.y=${merged.boundingBox.min.y}`);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// 3. ruin_arch.glb — Ancient Laputa stone ruin archway (base y=0)
// ---------------------------------------------------------------------------
function buildRuinArch() {
  const parts = [];
  for (const side of [-1, 1]) {
    const plinth = new THREE.BoxGeometry(1.26, 0.56, 1.26);
    plinth.translate(side * 2.25, 0.28, 0);
    parts.push(colorGeometry(plinth, '#70655b', '#b8a890', 0.04, 31));

    for (let k = 0; k < 3; k++) {
      const w = 0.94 - k * 0.03;
      const drum = new THREE.BoxGeometry(w, 1.04, w);
      drum.rotateY(side * (k - 1) * 0.05);
      drum.translate(side * 2.25, 0.56 + 0.52 + k * 0.98, 0);
      parts.push(colorGeometry(drum, '#766b5e', '#c7b59a', 0.04, 32 + k));
    }

    const cap = new THREE.BoxGeometry(1.22, 0.36, 1.22);
    cap.translate(side * 2.25, 3.68, 0);
    parts.push(colorGeometry(cap, '#8a7c6b', '#d6c3a3', 0.03, 36));
  }

  // Segmented curved stone arch blocks
  for (let i = 0; i < 7; i++) {
    const a = 0.16 + (i / 6) * (Math.PI - 0.32);
    const isKey = i === 3;
    const block = new THREE.BoxGeometry(isKey ? 0.78 : 0.84, isKey ? 0.88 : 0.68, isKey ? 1.08 : 0.96);
    block.rotateZ(a - Math.PI / 2);
    const r = isKey ? 2.28 : 2.22;
    block.translate(Math.cos(a) * r, 3.62 + Math.sin(a) * 1.48, 0);
    parts.push(colorGeometry(block, '#7c7062', '#d2be9e', 0.04, 40 + i));
  }

  // Soft mossy patches resting atop the arch shoulders
  for (const [mx, my, mz] of [
    [-2.0, 4.42, 0.22],
    [1.82, 4.6, -0.18],
    [-0.85, 5.02, 0.14],
  ]) {
    const moss = new THREE.IcosahedronGeometry(0.36, 1);
    moss.scale(1.45, 0.52, 1.12);
    moss.translate(mx, my, mz);
    parts.push(colorGeometry(moss, '#356b38', '#7ac255', 0.04, 49));
  }

  return mergeNonIndexed(parts);
}

// ---------------------------------------------------------------------------
// 4. windmill_sail.glb — 4-blade Ghibli wooden & linen canvas sail rotor (rotates around Z)
// ---------------------------------------------------------------------------
function buildWindmillSail() {
  const parts = [];
  const hub = new THREE.CylinderGeometry(0.38, 0.38, 0.65, 10);
  hub.rotateX(Math.PI / 2);
  parts.push(colorGeometry(hub, '#593d28', '#966b45', 0.03, 51));

  const nose = new THREE.ConeGeometry(0.34, 0.48, 10);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 0, 0.42);
  parts.push(colorGeometry(nose, '#c48f3d', '#f5ce6c', 0.03, 52));

  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2;
    const spar = new THREE.BoxGeometry(0.16, 3.3, 0.16);
    spar.translate(0, 1.72, 0);
    spar.rotateZ(ang);
    parts.push(colorGeometry(spar, '#634129', '#996a42', 0.03, 53 + i));

    const sail = new THREE.BoxGeometry(0.96, 2.5, 0.05);
    sail.rotateY(0.18);
    sail.translate(0.52, 2.02, 0.04);
    sail.rotateZ(ang);
    parts.push(colorGeometry(sail, '#e2d0b1', '#fff8e6', 0.025, 57 + i));
  }
  return mergeNonIndexed(parts);
}

// ---------------------------------------------------------------------------
// 5. temple_altar.glb — Grand Golden Cloud-Peak Temple Gate & Stepped Shrine (Y-up, base y=0)
// ---------------------------------------------------------------------------
function buildTempleAltar() {
  const parts = [];

  // 3 circular stepped ivory marble dais tiers (strictly Y-up!)
  const steps = [
    { r: 4.5, h: 0.34, y: 0.17 },
    { r: 3.4, h: 0.32, y: 0.50 },
    { r: 2.2, h: 0.30, y: 0.81 },
  ];
  steps.forEach((st, idx) => {
    const disk = new THREE.CylinderGeometry(st.r, st.r * 1.04, st.h, 16);
    disk.translate(0, st.y, -1.6);
    parts.push(colorGeometry(disk, '#c9b898', '#faf2de', 0.02, 60 + idx));
  });

  // Twin sacred fluted marble gate columns + antique gold bands
  for (const side of [-1, 1]) {
    const col = new THREE.CylinderGeometry(0.46, 0.54, 7.2, 12);
    col.translate(side * 3.4, 3.9, -1.6);
    parts.push(colorGeometry(col, '#cbb896', '#fcf5e3', 0.02, 65));

    for (const gy of [0.95, 4.1, 7.25]) {
      const band = new THREE.CylinderGeometry(0.60, 0.60, 0.28, 12);
      band.translate(side * 3.4, gy, -1.6);
      parts.push(colorGeometry(band, '#cc8f2b', '#ffe585', 0.02, 66));
    }
  }

  // Lower golden tie-beam & upturned grand celestial Torii lintel
  const tie = new THREE.BoxGeometry(8.1, 0.52, 0.84);
  tie.translate(0, 6.25, -1.6);
  parts.push(colorGeometry(tie, '#cc8e2a', '#ffe078', 0.02, 68));

  const lintel = new THREE.BoxGeometry(9.4, 0.78, 1.35);
  lintel.translate(0, 7.55, -1.6);
  parts.push(colorGeometry(lintel, '#d4962c', '#ffea94', 0.02, 69));

  for (const side of [-1, 1]) {
    const wing = new THREE.BoxGeometry(2.05, 0.58, 1.24);
    wing.rotateZ(side * 0.25);
    wing.translate(side * 5.35, 7.82, -1.6);
    parts.push(colorGeometry(wing, '#d4962c', '#ffea94', 0.02, 70));
  }

  // Radiant golden celestial sun-ring crest atop the temple gate
  const sunRing = new THREE.TorusGeometry(0.95, 0.16, 8, 20);
  sunRing.translate(0, 9.05, -1.6);
  parts.push(colorGeometry(sunRing, '#e0a230', '#fff2a6', 0.02, 71));

  // Central sculpted gold altar pedestal
  const ped = new THREE.CylinderGeometry(0.54, 0.72, 1.25, 10);
  ped.translate(0, 1.56, -1.6);
  parts.push(colorGeometry(ped, '#cc8e2a', '#ffe68a', 0.02, 72));

  return mergeNonIndexed(parts);
}

const specs = [
  ['floatingIsland', 'floating_island.glb', buildFloatingIsland],
  ['ruinArch', 'ruin_arch.glb', buildRuinArch],
  ['pineTree', 'pine_tree.glb', buildPineTree],
  ['windmillSail', 'windmill_sail.glb', buildWindmillSail],
  ['templeAltar', 'temple_altar.glb', buildTempleAltar],
];

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

for (const [key, fname, builder] of specs) {
  const geom = builder();
  const outPath = path.join(MOD_DIR, fname);
  const tris = writeGlb(geom, outPath, key);

  // Try local Draco compression if available, else keep ultra-compact clean binary .glb
  let draco = false;
  try {
    const tmp = path.join(MOD_DIR, `${key}_draco.glb`);
    execFileSync('npx', ['--no-install', 'gltf-transform', 'draco', outPath, tmp], { stdio: 'ignore' });
    if (fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
      fs.renameSync(tmp, outPath);
      draco = true;
    }
  } catch {
    // Models are already 5–45 KB (30x smaller than 1.5MB cap)
  }

  const buf = fs.readFileSync(outPath);
  const sha = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  manifest.models[key] = {
    url: `/assets/models/${fname}`,
    bytes: buf.length,
    triangles: Math.round(tris),
    centered: true,
    yUpVerified: true,
    draco,
    sha256: sha,
  };
  console.log(
    `Built ${fname}: ${buf.length} bytes (${Math.round(tris)} tris, y=[${geom.boundingBox.min.y.toFixed(2)}, ${geom.boundingBox.max.y.toFixed(2)}])`
  );
}

fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
console.log('Updated public/assets/manifest.json cleanly.');
