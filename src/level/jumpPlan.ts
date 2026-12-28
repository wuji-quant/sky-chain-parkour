import type { LevelStage } from './levelData.ts';
import { PHYSICS as P } from '../physics/constants.ts';
import { simulateJumpArc, TAKEOFF_MARGIN } from '../physics/jumpEnvelope.ts';
import { computeSlopeJumpVelocity } from '../physics/slopePhysics.ts';

import { getCheckpointObstacles } from '../physics/spawnSafety.ts';

export function fixtures(s: LevelStage) {
  const [x, y, z] = s.position,
    [w, , d] = s.size;
  type Block = { x: number; z: number; yaw: number; u: number; v: number; r: number; lo: number; hi: number };
  const out: Block[] = [];
  if (s.ruinGauntlet) {
    const yaw = s.ruinGauntlet.archYaw,
      k = Math.min(1, w / 9.4);
    const box = (i: number, j: number, u: number, v: number, lo: number, hi: number) =>
      out.push({
        x: x + k * (i * Math.cos(yaw) + j * Math.sin(yaw)),
        z: z + k * (j * Math.cos(yaw) - i * Math.sin(yaw)),
        yaw,
        u: u * k,
        v: v * k,
        r: 0,
        lo: y + lo * k,
        hi: y + hi * k,
      });
    for (const side of [-1, 1]) {
      box(side * 2.45, 0, 0.56, 0.58, 0, 4.3);
      box(side * 3.75, -1.65, 0.85, 0.92, 0, 1.15);
      box(side * 3.45, 0, 0.82, 0.92, 2.21, 2.65);
    }
    box(0, 0, 3.9, 0.92, 4.2, 4.9);
  } else if (s.type === 'static') {
    const k = Math.round((s.propTag === 'ruin_gate' ? 0.94 : 0.8) * Math.min(1, w / 6.2) * 100) / 100;
    for (const o of getCheckpointObstacles({ ...s, hasCheckpoint: !!s.checkpoint })) {
      const arch = o.label.startsWith('arch_pillar');
      out.push({
        x: o.x,
        z: o.z,
        lo: y,
        hi: y + (arch ? 4.4 * k : o.label === 'checkpoint_lantern' ? 2.26 : 4.4),
        yaw: 0,
        u: o.kind === 'box' ? o.halfX : 0,
        v: o.kind === 'box' ? o.halfZ : 0,
        r: o.kind === 'circle' ? o.radius : 0,
      });
      if (o.label === 'arch_pillar_r')
        out.push({
          x,
          z: z - d * 0.24,
          yaw: 0,
          u: o.x - x + 0.75 * k,
          v: 0.55 * k,
          r: 0,
          lo: y + 4.03 * k,
          hi: y + 4.87 * k,
        });
    }
  }
  return out;
}
function fixtureGap(points: (Point & { y: number })[], blocks: ReturnType<typeof fixtures>) {
  let gap = Infinity;
  for (const b of blocks) {
    const c = Math.cos(b.yaw),
      t = Math.sin(b.yaw);
    for (const p of points) {
      if (p.y > b.hi) continue;
      const i = Math.max(0, Math.abs((p.x - b.x) * c - (p.z - b.z) * t) - b.u);
      const j = Math.max(0, Math.abs((p.x - b.x) * t + (p.z - b.z) * c) - b.v);
      if (Math.hypot(i, j) <= b.r + P.PLAYER_RADIUS + 0.015) gap = Math.min(gap, b.lo - p.y);
    }
  }
  return gap;
}
type Point = { x: number; z: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (x: number, r: number) => Math.min(r, Math.max(-r, x));

// Same YXZ frame, seam midpoints and top-face diagonal as BankedSkySlidePlatform.
function slidePlane(slide: NonNullable<LevelStage['skySlide']>, exit: boolean) {
  const segs = slide.segments;
  const i = exit ? segs.length - 1 : 0;
  function section(j: number) {
    const left = segs[j - 1],
      right = segs[j];
    function end(s: typeof left, k: number) {
      const r = (k * s.length) / 2;
      return [
        s.center[0] + r * Math.sin(s.yaw) * Math.cos(s.pitch),
        s.center[1] + r * Math.sin(s.pitch),
        s.center[2] + r * Math.cos(s.yaw) * Math.cos(s.pitch),
      ];
    }
    function side(s: typeof left) {
      const a = Math.cos(s.roll),
        b = -Math.sin(s.pitch) * Math.sin(s.roll);
      return [
        Math.cos(s.yaw) * a + Math.sin(s.yaw) * b,
        Math.cos(s.pitch) * Math.sin(s.roll),
        -Math.sin(s.yaw) * a + Math.cos(s.yaw) * b,
      ];
    }
    const yaw = (left ?? right).yaw;
    const axis =
      !left || !right ? [Math.cos(yaw), 0, -Math.sin(yaw)] : side(left).map((v, k) => v + side(right)[k]);
    const center = !left
      ? slide.entryPoint
      : !right
        ? slide.exitPoint
        : end(left, 1).map((v, k) => (v + end(right, -1)[k]) / 2);
    return [-1, 1].map((sign) =>
      center.map((v, k) => Math.fround(v + (axis[k] * sign * slide.width) / (2 * Math.hypot(...axis)))),
    );
  }
  const [a, b] = section(i),
    [c, d] = section(i + 1);
  function plane(o: number[]) {
    const x = b[0] - o[0],
      z = b[2] - o[2],
      u = c[0] - o[0],
      v = c[2] - o[2],
      det = x * v - z * u;
    const dx = ((b[1] - o[1]) * v - (c[1] - o[1]) * z) / det;
    const dz = ((c[1] - o[1]) * x - (b[1] - o[1]) * u) / det;
    const n = Math.hypot(dx, dz, 1);
    return {
      normal: { x: -dx / n, y: 1 / n, z: -dz / n },
      height: (p: Point) => o[1] + dx * (p.x - o[0]) + dz * (p.z - o[2]) + P.PLAYER_RADIUS * (n - 1),
    };
  }
  const first = plane(a),
    second = plane(d);
  const side = (x: number, z: number) => (x - b[0]) * (c[2] - b[2]) - (z - b[2]) * (c[0] - b[0]);
  return (p: Point) => (side(p.x, p.z) * side(a[0], a[2]) >= 0 ? first : second);
}

// A long incline has an entry and exit landing patch, each one lane-width deep.
// A flat beam uses its entire deck. Cantilevers use the corresponding leg.
export function deck(s: LevelStage, exit: boolean) {
  let [x, y, z] = s.position;
  let [w, , d] = s.size;
  let yaw = s.rotationY ?? 0,
    grade = 0,
    bank = 0,
    round = false;
  const a = s.boostRamp?.start ?? s.bridgeStart,
    b = s.boostRamp?.end ?? s.bridgeEnd;
  if (a && b) {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    yaw = Math.atan2(b[0] - a[0], b[2] - a[2]);
    grade = (b[1] - a[1]) / len;
    w = s.boostRamp?.width ?? s.bridgeWidth ?? w;
    d = Math.min(len, w);
    const end = exit ? b : a,
      offset = ((exit ? -1 : 1) * d) / 2;
    x = end[0] + Math.sin(yaw) * offset;
    z = end[2] + Math.cos(yaw) * offset;
    y = end[1] + grade * offset;
  } else if (s.skySlide) {
    const segments = s.skySlide.segments,
      seg = segments[exit ? segments.length - 1 : 0];
    [x, y, z] = seg.center;
    yaw = seg.yaw;
    w = s.skySlide.width;
    d = seg.length * Math.cos(seg.pitch);
    grade = Math.tan(seg.pitch);
    bank = Math.tan(seg.roll) / Math.cos(seg.pitch);
  } else if (s.cantilever) {
    const e = exit ? s.cantilever.exitPoint : s.cantilever.entryPoint;
    if (exit) yaw = Math.atan2(e[0] - x, e[2] - z);
    x = (x + e[0]) / 2;
    z = (z + e[2]) / 2;
    w = s.cantilever.wingWidth;
    d = s.cantilever.wingLen * 0.78 + w * 0.45;
  } else if (s.type === 'static' && s.zone === 'celestial') yaw = 0;
  else if (!['broken_bridge', 'narrow_beam', 'ruin_gauntlet'].includes(s.type)) {
    round = true;
    w = d = Math.min(w, d);
  }
  const c = Math.cos(yaw),
    t = Math.sin(yaw),
    u = w / 2,
    v = d / 2;
  const nx = -grade * t - bank * c,
    nz = -grade * c + bank * t,
    n = Math.hypot(nx, nz, 1);
  const local = (p: Point) => [(p.x - x) * c - (p.z - z) * t, (p.x - x) * t + (p.z - z) * c];
  function project(p: Point, scale = 1, inset = 0) {
    let [i, j] = local(p);
    if (round) {
      const k = Math.min(1, (u * scale - inset) / Math.max(1e-9, Math.hypot(i, j)));
      i *= k;
      j *= k;
    } else {
      i = clamp(i, u * scale - inset);
      j = clamp(j, v * scale - inset);
    }
    return { x: x + c * i + t * j, z: z - t * i + c * j };
  }
  function fraction(p: Point) {
    const [i, j] = local(p);
    return round ? Math.hypot(i, j) / u : Math.max(Math.abs(i / u), Math.abs(j / v));
  }
  const plane = s.skySlide ? slidePlane(s.skySlide, exit) : null;
  function height(p: Point) {
    if (plane) return plane(p).height(p);
    const [i, j] = local(p);
    return y + grade * j + bank * i + P.PLAYER_RADIUS * (n - 1);
  }
  return {
    x,
    z,
    project,
    height,
    fraction,
    normal: (p: Point) => (plane ? plane(p).normal : { x: nx / n, y: 1 / n, z: nz / n }),
    forward: Math.atan2(c, t),
  };
}

export function planJump(from: LevelStage, to: LevelStage, prev?: LevelStage) {
  const a = deck(from, true),
    b = deck(to, false);
  let lip = a.project(b),
    edge = b.project(lip);
  for (let i = 0; i < 10; i++) {
    lip = a.project(edge);
    edge = b.project(lip);
  }
  const gap = distance(lip, edge);
  const src = fixtures(from),
    dst = fixtures(to);
  function solve(start: Point, target: Point) {
    const length = distance(start, target);
    const dir = Math.atan2(target.z - start.z, target.x - start.x);
    const prior = prev ? deck(prev, true) : null;
    const incoming =
      from.bridgeStart || from.boostRamp || from.skySlide || from.cantilever
        ? a.forward
        : prior
          ? Math.atan2(a.z - prior.z, a.x - prior.x)
          : dir;
    const angle = (Math.atan2(Math.sin(incoming - dir), Math.cos(incoming - dir)) * 180) / Math.PI;
    const boost = from.boostRamp ?? from.skySlide;
    const speed = P.RUN_SPEED * (boost?.speedMult ?? 1);
    const normal = a.normal(start);
    const takeoff = (heading: number) =>
      computeSlopeJumpVelocity(
        speed * Math.cos(incoming),
        0,
        speed * Math.sin(incoming),
        Math.cos(heading),
        Math.sin(heading),
        speed,
        normal.x,
        normal.y,
        normal.z,
        P.JUMP_VELOCITY + (boost?.launchBonusVy ?? 0),
      );
    const impulse = (aim: number) => from.bounce?.power ?? takeoff(dir + (aim * Math.PI) / 180).y;
    const y0 = a.height(start);
    const dy = b.height(target) - y0;
    const fly = (aimDeg: number, driveTicks: number) =>
      simulateJumpArc(speed, angle, dy, { launchVy: impulse(aimDeg), aimDeg, driveTicks, glide: !!from.skySlide });
    const full = fly(0, Infinity);
    let aim = 0,
      drive = 0,
      arc = full;
    // Invert the discrete braking curve. Compensate cross-track drift by yaw,
    // never by translating the samples onto a line.
    for (let i = 0; i < 4; i++) {
      let lo = 1,
        hi = fly(aim, Infinity).samples.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (fly(aim, mid).x < length) lo = mid + 1;
        else hi = mid;
      }
      drive = lo;
      arc = fly(aim, drive);
      const earlier = fly(aim, drive - 1);
      if (Math.abs(earlier.x - length) < Math.abs(arc.x - length)) {
        drive--;
        arc = earlier;
      }
      if (i === 3 || Math.abs(arc.z) < 0.0005) break;
      aim -= (Math.atan2(arc.z, arc.x) * 180) / Math.PI;
    }
    const c = Math.cos(dir),
      t = Math.sin(dir);
    const points = arc.samples.map((p) => ({
      x: start.x + c * p.x - t * p.z,
      z: start.z + t * p.x + c * p.z,
      y: y0 + p.y,
    }));
    const land = points[points.length - 1];
    const fraction = b.fraction(land);
    return {
      headroom: Math.min(fixtureGap(points, src), fixtureGap(points, dst)),
      gap,
      dy,
      angle,
      aim,
      drive,
      launchVy: impulse(aim),
      points,
      reachable: arc.reachable,
      airTime: arc.airTime,
      apexY: arc.apexY,
      fraction,
      error: distance(land, target),
      sideError: Math.abs(arc.z),
      ratio: gap / full.safeEdgeGap,
      deficit: length - full.x,
      margin: full.safeEdgeGap * 0.85 - gap,
      topError: Math.abs(b.height(land) - b.height(target)),
    };
  }

  const start = from.bounce ? { x: a.x, z: a.z } : a.project(edge, 1, TAKEOFF_MARGIN);
  const target = b.project(start, gap < 2.55 ? 0 : to.bounce ? 0.15 : 0.48);
  const direct = solve(start, target);
  if (direct.headroom >= 2.4) return direct;
  function options(p: Point, patch: typeof a, exit: boolean) {
    const choices = [p];
    for (let i = 0; i < 32; i++) {
      const angle = (i * Math.PI) / 16;
      choices.push(
        patch.project(
          { x: patch.x + 10 * Math.cos(angle), z: patch.z + 10 * Math.sin(angle) },
          exit ? 1 : 0.56,
          exit ? TAKEOFF_MARGIN : 0,
        ),
      );
    }
    return choices.sort((u, v) => distance(u, p) - distance(v, p));
  }
  let best = direct;
  for (const startPoint of src.length ? options(start, a, true) : [start]) {
    for (const landing of dst.length ? options(target, b, false) : [target]) {
      const result = solve(startPoint, landing);
      if (result.headroom < 2.4) continue;
      if (best.headroom < 2.4 || result.error < best.error) best = result;
      if (result.error <= 0.105 && result.fraction <= 0.65 && result.ratio <= 0.85 && result.sideError < 0.04)
        return result;
    }
  }
  return best;
}
