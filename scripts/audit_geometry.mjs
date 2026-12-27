import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const read = (path) => readFileSync(new URL('../public/' + path, import.meta.url));
const D = await new Function(
  'require',
  'module',
  'exports',
  '__dirname',
  read('draco/draco_decoder.js') + '\nreturn DracoDecoderModule()',
)(createRequire(import.meta.url), {}, {}, '.');
export function inspect(file) {
  const buf = read('assets/models/' + file),
    n = buf.readUInt32LE(12),
    g = JSON.parse(buf.subarray(20, 20 + n));
  const p = g.meshes[0].primitives[0],
    d = p.extensions?.KHR_draco_mesh_compression;
  if (!d) return g.accessors[p.attributes.POSITION];
  const v = g.bufferViews[d.bufferView],
    off = 28 + n + (v.byteOffset || 0);
  const decoder = new D.Decoder(),
    mesh = new D.Mesh(),
    input = new D.DecoderBuffer();
  input.Init(new Int8Array(buf.buffer, buf.byteOffset + off, v.byteLength), v.byteLength);
  if (!decoder.DecodeBufferToMesh(input, mesh).ok()) throw Error(file);
  const a = new D.DracoFloat32Array();
  decoder.GetAttributeFloatForAllPoints(mesh, decoder.GetAttributeByUniqueId(mesh, d.attributes.POSITION), a);
  const pts = Array.from({ length: mesh.num_points() }, (_, i) => [0, 1, 2].map((k) => a.GetValue(3 * i + k)));
  const bounds = (list, fn) => [0, 1, 2].map((k) => fn(...list.map((p) => p[k])));
  const min = bounds(pts, Math.min),
    max = bounds(pts, Math.max),
    top = pts.filter((p) => p[1] >= max[1] - 0.004);
  const face = new D.DracoInt32Array();
  let area = 0;
  const faces = [];
  for (let i = 0; i < mesh.num_faces(); i++) {
    decoder.GetFaceFromMesh(mesh, i, face);
    const [a, b, c] = [0, 1, 2].map((k) => pts[face.GetValue(k)]);
    const ux = b[0] - a[0],
      uz = b[2] - a[2],
      vx = c[0] - a[0],
      vz = c[2] - a[2],
      det = ux * vz - vx * uz;
    if (det < -1e-8 && Math.max(a[1], b[1], c[1]) > -0.012) {
      const uy = b[1] - a[1],
        vy = c[1] - a[1];
      const ny = -det / Math.hypot(uy * vz - vy * uz, det, ux * vy - vx * uy);
      faces.push({ a, ux, uz, vx, vz, uy, vy, det, ny });
    }
    if (Math.min(a[1], b[1], c[1]) >= max[1] - 0.004)
      area += Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / 2;
  }
  for (const o of [face, a, input, mesh, decoder]) D.destroy(o);
  return {
    min,
    max,
    area,
    faces,
    topMin: bounds(top, Math.min),
    topMax: bounds(top, Math.max),
    origin: g.nodes[0].translation ?? [0, 0, 0],
  };
}

function sampleHeight(faces, x, z) {
  let y = -Infinity,
    normal = 0;
  for (const { a, ux, uz, vx, vz, uy, vy, det, ny } of faces) {
    const u = ((x - a[0]) * vz - (z - a[2]) * vx) / det;
    const v = ((z - a[2]) * ux - (x - a[0]) * uz) / det;
    if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue;
    const h = a[1] + uy * u + vy * v;
    if (h > y) {
      y = h;
      normal = ny;
    }
  }
  return { y, normal };
}
export function checkMeshes(stages) {
  const manifest = JSON.parse(read('assets/manifest_v11.json'));
  const assets = new Map();
  for (const item of [...Object.values(manifest.models), ...manifest.textures]) {
    const bytes = read(item.file.slice(1));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256, item.file);
  }
  const decks = {
    pillar: 'carved_pillar',
    crumble: 'crumble_rune_slab',
    bounce: 'lotus_bounce_dais',
    broken_bridge: 'stone_arch_bridge',
    bridge: 'stone_arch_bridge',
    narrow_beam: 'carved_stone_beam',
    cantilever_ledge: 'cantilever_stone_stairs',
    boost_ramp: 'rune_boost_ramp',
    sky_slide: 'rune_boost_ramp',
  };
  let worst = 0,
    count = 0;
  for (const s of stages) {
    const name = decks[s.type];
    if (!name) continue;
    if (!assets.has(name)) {
      const mesh = inspect('v11_' + name + '.glb');
      const { min, max, origin, faces } = mesh;
      assert.deepEqual(origin, [0, 0, 0]);
      assert.ok(Math.abs(max[1]) <= 0.005, name);
      const round = ['pillar', 'crumble', 'bounce'].includes(s.type);
      let error = 0;
      for (let i = -16; i <= 16; i++)
        for (let j = -16; j <= 16; j++) {
          const u = i / 16,
            v = j / 16;
          if (round && u * u + v * v > 1) continue;
          const { y, normal } = sampleHeight(faces, u * max[0] * 0.995, v * max[2] * 0.995);
          assert.ok(Math.abs(y) <= 0.005 && normal > 0.99, `${name} top (${u},${v}) y=${y}, ny=${normal}`);
          error = Math.max(error, Math.abs(y));
        }
      for (const k of [0, 2]) assert.ok(Math.abs(min[k] + max[k]) < 0.002, name);
      assets.set(name, { depth: max[1] - min[1], diameter: max[0] - min[0], error });
    }
    const { depth, diameter, error } = assets.get(name);
    const scale =
      s.type === 'bounce'
        ? s.size[0] / diameter
        : s.type === 'pillar'
          ? (s.size[1] * 0.94) / depth
          : s.boostRamp
            ? 0.78 / depth
            : s.skySlide
              ? 1
              : s.size[1] / depth;
    assert.ok(error * scale <= 0.01, s.id);
    worst = Math.max(worst, error * scale);
    count++;
  }
  console.log(
    `Draco deck grid: ${assets.size} models, ${count} placements, max vertical error ${(worst * 1000).toFixed(2)} mm`,
  );
}
if (import.meta.main) {
  for (const f of readdirSync('public/assets/models').filter((f) => f.endsWith('.glb'))) {
    const { min, max, area, origin } = inspect(f);
    console.log(f, ...[...min, ...max, area ?? 0].map((x) => x.toFixed(3)), origin);
  }
}
