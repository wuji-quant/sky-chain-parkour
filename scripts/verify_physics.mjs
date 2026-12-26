import { simulateRampRunAndJump, projectVelocityOntoSlope, computeBallisticReachAtDy } from '../src/physics/slopePhysics.ts';
import { PHYSICS } from '../src/physics/constants.ts';

console.log('=== Sky Chain Parkour v7 Crisp Jump & Slope Physics Verification ===');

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
console.log(
  `Conservative Ballistic Reach (no apex hold): dy=0m -> ${reachFlat.maxHorizDist.toFixed(2)}m (peak ${reachFlat.peakY.toFixed(2)}m) | ` +
    `dy=2.40m -> ${reachClimb.maxHorizDist.toFixed(2)}m (reachable=${reachClimb.reachable})`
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

if (failures.length > 0) {
  console.error('PHYSICS VERIFICATION FAILED:');
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}

console.log(
  `PASS: 0° Flat vs 35° Uphill parity confirmed! Speed parity=${(speedParity * 100).toFixed(1)}%, ` +
    `35° PeakAboveTakeoff=${slope35.peakHeightAboveTakeoff.toFixed(2)}m vs Flat=${flat.peakHeightAboveTakeoff.toFixed(2)}m, Zero detach re-snap!`
);
