import {
  simulateRampRunAndJump,
  simulateBunnyHopChain,
  projectVelocityOntoSlope,
  computeBallisticReachAtDy,
} from '../src/physics/slopePhysics.ts';
import { PHYSICS } from '../src/physics/constants.ts';

console.log('=== Sky Chain Parkour v9 Non-Circular Boost-Ramp, Slope, Bunny-Hop & Cylindrical Mantle Physics Verification ===');

const flat = simulateRampRunAndJump(0);
const slope25 = simulateRampRunAndJump(25);
const slope35 = simulateRampRunAndJump(35);
const slope45 = simulateRampRunAndJump(45);

for (const r of [flat, slope25, slope35, slope45]) {
  console.log(
    `Slope ${String(r.slopeDeg).padStart(2, ' ')}° | Run3D: ${r.steadyRunSpeed3D.toFixed(2)} m/s | ` +
      `HorizRun: ${r.steadyHorizSpeed.toFixed(2)} m/s | PeakAboveTakeoff: ${r.peakHeightAboveTakeoff.toFixed(2)}m | ` +
      `ClearanceAboveRamp: ${r.peakClearanceAboveSlope.toFixed(2)}m | HorizCarry: ${r.horizontalDisplacement.toFixed(2)}m | ` +
      `Airtime: ${r.airtimeSec.toFixed(2)}s | DetachReSnap: ${r.reSnappedDuringDetach}`
  );
}

const reachFlat = computeBallisticReachAtDy(0, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false);
const reachClimb = computeBallisticReachAtDy(2.4, PHYSICS.JUMP_VELOCITY, PHYSICS.RUN_SPEED, false);
const reachBoost = computeBallisticReachAtDy(2.4, PHYSICS.JUMP_VELOCITY + 2.30, PHYSICS.RUN_SPEED * 1.36, false);
console.log(
  `Conservative Ballistic Reach (no apex hold): dy=0m -> ${reachFlat.maxHorizDist.toFixed(2)}m (peak ${reachFlat.peakY.toFixed(2)}m) | ` +
    `dy=2.40m -> ${reachClimb.maxHorizDist.toFixed(2)}m (reachable=${reachClimb.reachable})`
);
console.log(
  `Boost Ramp Ballistic Reach (1.36x run +2.30 vy): dy=2.40m -> ${reachBoost.maxHorizDist.toFixed(2)}m (peak ${reachBoost.peakY.toFixed(2)}m, reachable=${reachBoost.reachable})`
);

// 5-Hop Continuous Bunny-Hop Momentum & Height Consistency Benchmark
const bhop = simulateBunnyHopChain(5);
console.log(
  `5-Hop Bunny-Hop Chain | MinMomentumRetention: ${(bhop.minMomentumRetention * 100).toFixed(1)}% | ` +
    `PeakHeight: ${bhop.minPeakHeight.toFixed(3)}m..${bhop.maxPeakHeight.toFixed(3)}m (delta=${bhop.peakHeightDelta.toFixed(4)}m) | ` +
    `TotalCarry: ${bhop.totalHorizDistance.toFixed(2)}m`
);

// Rim Forgiveness + Cylindrical Ledge Mantle Zero-Dead-Zone Envelope Check
console.log(
  `Climb Envelope | RimStep: 0.02..${PHYSICS.RIM_STEP_MAX_HEIGHT.toFixed(2)}m | ` +
    `LedgeMantle: ${PHYSICS.LEDGE_MIN_HEIGHT.toFixed(2)}..${PHYSICS.LEDGE_MAX_HEIGHT.toFixed(2)}m | ` +
    `DeadZone: ${Math.max(0, PHYSICS.LEDGE_MIN_HEIGHT - PHYSICS.RIM_STEP_MAX_HEIGHT).toFixed(3)}m | ` +
    `Arc: ${PHYSICS.MANTLE_FAST_DURATION.toFixed(2)}s–${PHYSICS.MANTLE_HIGH_DURATION.toFixed(2)}s | ` +
    `JumpCancel@>=${Math.round(PHYSICS.MANTLE_CANCEL_PROGRESS * 100)}% | ExitCarry=${Math.round(PHYSICS.MANTLE_EXIT_CARRY_SPEED * 100)}%`
);

const rad35 = (35 * Math.PI) / 180;
const p35 = projectVelocityOntoSlope(1, 0, PHYSICS.RUN_SPEED, -Math.sin(rad35), Math.cos(rad35), 0);
const dotNormal = p35.vx * -Math.sin(rad35) + p35.vy * Math.cos(rad35);
const mag35 = Math.hypot(p35.vx, p35.vy, p35.vz);
console.log(`35° Slope Tangent Check: v·n = ${dotNormal.toExponential(2)} (must be ~0) | |v| = ${mag35.toFixed(3)} m/s (target ${PHYSICS.RUN_SPEED.toFixed(3)})`);

const speedParity = slope35.steadyRunSpeed3D / flat.steadyRunSpeed3D;
const failures = [];

if (Math.abs(dotNormal) > 1e-6) failures.push(`Tangent dot normal not zero: ${dotNormal}`);
if (speedParity < 0.995) failures.push(`35° uphill speed ratio too low: ${(speedParity * 100).toFixed(1)}%`);
if (slope35.reSnappedDuringDetach || slope45.reSnappedDuringDetach) failures.push('Re-snapped to ramp during 0.15s Detach Window!');
if (slope35.peakHeightAboveTakeoff < flat.peakHeightAboveTakeoff) {
  failures.push(`35° uphill peak (${slope35.peakHeightAboveTakeoff.toFixed(2)}m) lower than flat (${flat.peakHeightAboveTakeoff.toFixed(2)}m)`);
}
if (slope35.peakClearanceAboveSlope < 1.8) {
  failures.push(`35° ramp jump clearance too low: ${slope35.peakClearanceAboveSlope.toFixed(2)}m`);
}
if (!reachClimb.reachable || reachClimb.maxHorizDist < 5.0) {
  failures.push(`Ballistic reach at dy=2.40m insufficient: ${reachClimb.maxHorizDist.toFixed(2)}m`);
}
if (!reachBoost.reachable || reachBoost.maxHorizDist < 7.5 || reachBoost.peakY < 4.2) {
  failures.push(`Boost Ramp launch reach insufficient: dist=${reachBoost.maxHorizDist.toFixed(2)}m, peak=${reachBoost.peakY.toFixed(2)}m`);
}
if (bhop.minMomentumRetention < 0.96) {
  failures.push(`Bunny-hop horizontal retention too low: ${(bhop.minMomentumRetention * 100).toFixed(1)}% < 96%`);
}
if (bhop.peakHeightDelta > 0.02) {
  failures.push(`Bunny-hop height degraded across consecutive hops: delta=${bhop.peakHeightDelta.toFixed(4)}m`);
}
if (PHYSICS.RIM_STEP_MAX_HEIGHT < PHYSICS.LEDGE_MIN_HEIGHT) {
  failures.push(
    `Dead zone between Rim Forgiveness (${PHYSICS.RIM_STEP_MAX_HEIGHT}m) and Ledge Mantle (${PHYSICS.LEDGE_MIN_HEIGHT}m)!`
  );
}
if (PHYSICS.MANTLE_FAST_DURATION < 0.17 || PHYSICS.MANTLE_HIGH_DURATION > 0.27) {
  failures.push(`Mantle duration out of snappy 0.18–0.26s flow range!`);
}

if (failures.length > 0) {
  console.error('PHYSICS VERIFICATION FAILED:');
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}

console.log(
  `PASS: Slope parity=${(speedParity * 100).toFixed(1)}%, 5-Hop Bunny-Hop retention=${(bhop.minMomentumRetention * 100).toFixed(1)}%, BoostRamp@2.4m=${reachBoost.maxHorizDist.toFixed(2)}m, Zero Rim/Mantle dead zone!`
);
