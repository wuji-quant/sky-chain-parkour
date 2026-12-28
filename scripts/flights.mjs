import { RHYTHM } from '../src/physics/jumpEnvelope.ts';
import { courseOffsets } from '../src/level/courseOffsets.ts';
import { shiftStageXZ } from '../src/level/levelData.ts';
import { clearance } from './clearance.mjs';
import { writeFileSync } from 'node:fs';
export function calibrate(stages, jumps) {
  const offsets = { ...courseOffsets };
  const initial = clearance(stages, jumps);
  if (!initial.errors.length && !auditFlights(jumps, initial.plans).length) return offsets;
  for (let pass = 0; pass < 10; pass++) {
    const moves = clearance(stages, jumps, true).offsets;
    for (const s of stages) {
      const move = moves[s.id];
      if (!move) continue;
      shiftStageXZ(s, ...move);
      offsets[s.id] = move.map((v, i) => Math.round((v + (offsets[s.id]?.[i] ?? 0)) * 100) / 100);
    }
  }
  return offsets;
}
export function auditFlights(jumps, plans) {
  const rows = jumps.map(([a, b, , , bucket], i) => {
    const { points, ...stats } = plans[i];
    return { from: a.id, to: b.id, bucket, ...stats };
  });
  const bad = rows.filter(
    (r) =>
      !Number.isFinite(r.error + r.ratio + r.topError + r.fraction) ||
      r.headroom < 2.4 ||
      !r.reachable ||
      r.fraction > 0.65 ||
      r.ratio > RHYTHM.technical[1] ||
      r.topError > 0.04 ||
      r.sideError > 0.04 ||
      r.error > 0.16,
  );
  const max = (k) => Math.max(...rows.map((r) => r[k]));
  const avg = (rs) => rs.reduce((n, r) => n + r.ratio, 0) / rs.length;
  console.log(
    'Flight audit',
    JSON.stringify({
      count: rows.length,
      sweetHitRate: rows.filter((r) => r.fraction <= 0.65).length / rows.length,
      miss: rows.filter((r) => r.fraction > 0.65).length,
      inner40: rows.filter((r) => r.fraction <= 0.4).length,
      over: rows.filter((r) => r.ratio > 0.85).length,
      avg: avg(rows),
      max: max('ratio'),
      side: max('sideError'),
      error: max('error'),
      top: max('topError'),
      bad: bad.length,
    }),
  );
  const means = ['main', 'left', 'right'].map((bucket) => avg(rows.filter((r) => r.bucket === bucket)));
  if (Math.max(...means) - Math.min(...means) > 0.06) throw Error('Uneven branch difficulty');
  console.log('Safe span ratio main/left/right', means);
  console.log(
    'Below quick, quick, flow, technical',
    [0, 0.55, 0.68, 0.78].map(
      (v, i) => rows.filter((r) => r.ratio >= v && r.ratio < [0.55, 0.68, 0.78, 1][i]).length,
    ),
  );
  const report = process.argv.find((v) => v.startsWith('--report='));
  if (report)
    writeFileSync(
      report.slice(9),
      JSON.stringify(rows, (_, v) => (v === Infinity ? null : v)),
    );
  return bad.map((r) => [r.from, r.to, r.headroom, r.fraction, r.ratio, r.error, r.sideError]);
}
