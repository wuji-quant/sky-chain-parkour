import { sampleTrueColliderSurface } from '../src/level/levelData.ts';
import { computeAirGravityMultiplier } from '../src/physics/slopePhysics.ts';
import { PHYSICS as P } from '../src/physics/constants.ts';

// Conservative vertical slices keep the underside of a sloping bridge local to its span.
function shapes(o) {
  const s = o.s,
    [x, y, z] = s.position,
    [w, h, d] = s.size;
  function box(x, z, lo, hi, width, length, yaw = 0, r = 0) {
    return {
      o,
      x,
      z,
      lo,
      hi,
      u: width / 2,
      v: length / 2,
      c: Math.cos(yaw),
      t: Math.sin(yaw),
      r,
      bound: Math.hypot(width, length) / 2 + r,
    };
  }
  if (s.skySlide)
    return s.skySlide.segments.map((seg) => {
      const [a, b, c] = seg.center;
      const rise = (Math.abs(Math.sin(seg.pitch)) * seg.length) / 2 + 0.32;
      return box(a, c, b - rise - 0.85, b + rise, w + 0.45, seg.length + 1.15, seg.yaw);
    });
  if (s.boostRamp || s.bridgeStart) {
    const a = s.boostRamp?.start ?? s.bridgeStart,
      b = s.boostRamp?.end ?? s.bridgeEnd;
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      dz = b[2] - a[2],
      len = Math.hypot(dx, dz);
    const n = Math.ceil(len / 2),
      extra = (h * Math.abs(dy)) / Math.hypot(len, dy);
    return Array.from({ length: n }, (_, i) => {
      const t = (i + 0.5) / n;
      return box(
        a[0] + dx * (t + extra / 2 / len),
        a[2] + dz * (t + extra / 2 / len),
        a[1] + (dy * i) / n - h,
        a[1] + (dy * (i + 1)) / n,
        s.bridgeWidth ?? s.boostRamp.width,
        len / n + extra,
        Math.atan2(dx, dz),
      );
    });
  }
  if (s.cantilever) {
    const { entryPoint: a, exitPoint: b, wingLen: l, wingWidth: k } = s.cantilever;
    return [a, b].map(([u, , v], i) =>
      box((x + u) / 2, (z + v) / 2, y - h, y, k, l * 0.78 + k * 0.45, i ? Math.atan2(u - x, v - z) : s.rotationY),
    );
  }
  if (
    ['broken_bridge', 'narrow_beam', 'ruin_gauntlet'].includes(s.type) ||
    (s.type === 'static' && s.zone === 'celestial')
  )
    return [box(x, z, y - h, y, w, d, s.type === 'static' ? 0 : s.rotationY)];
  return [box(x, z, y - h, y, 0, 0, 0, Math.min(w, d) / 2)];
}

// Signed separation along the best separating axis of two rounded rectangles.
function separation(a, b, dx, dz) {
  let gap = -Infinity,
    nx = 0,
    nz = 0;
  function axis(x, z) {
    const d = dx * x + dz * z;
    const g =
      Math.abs(d) -
      a.r -
      b.r -
      a.u * Math.abs(x * a.c - z * a.t) -
      a.v * Math.abs(x * a.t + z * a.c) -
      b.u * Math.abs(x * b.c - z * b.t) -
      b.v * Math.abs(x * b.t + z * b.c);
    if (g > gap) {
      gap = g;
      nx = d < 0 ? -x : x;
      nz = d < 0 ? -z : z;
    }
  }
  for (const p of [a, b]) {
    if (!p.u) continue;
    axis(p.c, -p.t);
    axis(p.t, p.c);
  }
  if (!a.u || !b.u) {
    const p = a.u ? a : b;
    const x = Math.max(-p.u, Math.min(p.u, dx * p.c - dz * p.t));
    const z = Math.max(-p.v, Math.min(p.v, dx * p.t + dz * p.c));
    const u = dx - x * p.c - z * p.t,
      v = dz + x * p.t - z * p.c,
      l = Math.hypot(u, v);
    if (l > 1e-6) axis(u / l, v / l);
    else if (!p.u) axis(1, 0);
  }
  return { gap, nx, nz };
}
function closest(a, b) {
  let min = Infinity,
    x = 0,
    z = 0,
    u = 0,
    v = 0;
  for (const [ax, az] of a.exit.pts)
    for (const [bx, bz] of b.entry.pts) {
      const dx = bx + b.x - ax - a.x,
        dz = bz + b.z - az - a.z,
        d = dx * dx + dz * dz;
      if (d < min) {
        x = ax + a.x;
        z = az + a.z;
        u = dx;
        v = dz;
        min = d;
      }
    }
  return { x, z, u, v, len: Math.sqrt(min) };
}
function arc(vy, dy) {
  const heights = [0];
  let h = 0;
  for (let i = 0; i < 150; i++) {
    vy += (P.GRAVITY * computeAirGravityMultiplier(vy, true)) / 60;
    h += vy / 60;
    if (vy < 0 && h < dy) break;
    heights.push(h);
  }
  return heights;
}
export function checkSpawnCeilings(stages) {
  const bodies = stages.flatMap((s) => shapes({ s }));
  const capsule = { u: 0, v: 0, c: 1, t: 0, r: P.PLAYER_RADIUS };
  return (stage, slot) => {
    const y = stage.position[1];
    for (const p of bodies) {
      if (p.o.s === stage || p.hi <= y || p.lo >= y + 2.4) continue;
      if (separation(capsule, p, p.x - slot.x, p.z - slot.z).gap <= 0)
        throw Error(`Blocked spawn on ${stage.id} under ${p.o.s.id}`);
    }
  };
}

export function clearance(stages, links, solve = false) {
  const nodes = stages.map((s) => ({
    s,
    x: 0,
    z: 0,
    weight: s.checkpoint ? 0 : s.branch === 'main' ? 0.45 : 1,
    entry: sampleTrueColliderSurface(s, 'entry'),
    exit: sampleTrueColliderSurface(s, 'exit'),
  }));
  const map = new Map(nodes.map((o) => [o.s, o]));
  const bodies = nodes.flatMap(shapes),
    pairs = [];
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      if (a.o === b.o || a.lo > b.hi + 2.4 || b.lo > a.hi + 2.4) continue;
      if (Math.hypot(a.x - b.x, a.z - b.z) < a.bound + b.bound + 14) pairs.push([a, b]);
    }
  }
  const edges = links.map(([from, to, max]) => {
    const a = map.get(from),
      b = map.get(to),
      dy = b.entry.topY - a.exit.topY;
    const vy =
      from.bounce?.power ?? P.JUMP_VELOCITY + (from.skySlide?.launchBonusVy ?? from.boostRamp?.launchBonusVy ?? 0);
    const heights = arc(vy, dy),
      peak = Math.max(...heights);
    const near = bodies.filter(
      (p) =>
        p.o !== a &&
        p.o !== b &&
        p.hi >= Math.min(a.exit.topY, b.entry.topY) - 0.05 &&
        p.lo <= a.exit.topY + peak + 2.4 &&
        Math.hypot(p.x - from.position[0], p.z - from.position[2]) < p.bound + 29,
    );
    return { a, b, max, heights, near };
  });
  const point = { u: 0, v: 0, r: P.PLAYER_RADIUS, c: 1, t: 0 };
  let errors = [];
  function push(a, b, dx, dz) {
    const k = 0.82 / (a.weight + b.weight || 1);
    a.x -= dx * k * a.weight;
    a.z -= dz * k * a.weight;
    b.x += dx * k * b.weight;
    b.z += dz * k * b.weight;
  }
  function pass(adjust) {
    errors = [];
    for (const [a, b] of pairs) {
      const dx = b.x + b.o.x - a.x - a.o.x,
        dz = b.z + b.o.z - a.z - a.o.z;
      if (dx * dx + dz * dz > (a.bound + b.bound + 0.65) ** 2) continue;
      const { gap, nx, nz } = separation(a, b, dx, dz);
      const need = adjust ? 0.54 : 0.02;
      if (gap < need) {
        if (adjust) push(a.o, b.o, nx * (need - gap), nz * (need - gap));
        else errors.push(['clearance', a.o.s.id, b.o.s.id, gap]);
      }
    }
    for (const { a, b, max, heights, near } of edges) {
      const { x, z, u, v, len } = closest(a, b);
      const delta = Math.min(max - 0.065, Math.max(1.22, len)) - len;
      if (adjust && delta) push(a, b, (u * delta) / len, (v * delta) / len);
      if (!adjust && len < 0.55) errors.push(['short', a.s.id, b.s.id, len]);
      for (const p of near) {
        const dx = p.x + p.o.x - x,
          dz = p.z + p.o.z - z;
        if (dx * dx + dz * dz > (len + p.bound + 0.6) ** 2) continue;
        let worst = adjust ? 0.23 : 0.06,
          hit;
        for (let i = 0; i < heights.length; i++) {
          const y = a.exit.topY + heights[i],
            t = i / (heights.length - 1);
          if (y > p.hi + 0.02 || y + 2.4 < p.lo) continue;
          const sep = separation(point, p, dx - u * t, dz - v * t);
          if (sep.gap < worst) {
            worst = sep.gap;
            hit = { ...sep, t };
          }
        }
        if (!hit) continue;
        if (adjust) {
          const d = 0.23 - worst;
          push(a, p.o, hit.nx * d * (1 - hit.t), hit.nz * d * (1 - hit.t));
          push(b, p.o, hit.nx * d * hit.t, hit.nz * d * hit.t);
        } else errors.push(['arc', a.s.id, b.s.id, p.o.s.id, worst]);
      }
    }
  }
  if (solve) {
    // Seed the side of the span for crossings trapped in a local minimum.
    const seed = { W08R_1: [5, 0], W09L_2: [0, 7], E6_01: [5, 0], E5_L_11: [-4, 0] };
    for (const o of nodes) if (seed[o.s.id]) [o.x, o.z] = seed[o.s.id];
    for (let i = 0; i < 125; i++) pass(true);
    for (let i = 0; i < 5; i++)
      for (const { a, b, max } of edges) {
        const { u, v, len } = closest(a, b);
        if (len > max - 0.018) push(a, b, (u * (max - 0.018 - len)) / len, (v * (max - 0.018 - len)) / len);
      }
    for (const o of nodes) {
      o.x = Math.round(o.x * 100) / 100;
      o.z = Math.round(o.z * 100) / 100;
    }
  }
  pass(false);
  return { errors, offsets: Object.fromEntries(nodes.filter((o) => o.x || o.z).map((o) => [o.s.id, [o.x, o.z]])) };
}
