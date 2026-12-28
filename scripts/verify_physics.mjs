import assert from 'node:assert/strict';
import {groundBrakeFactor, simulateJumpArc, stepVertical} from '../src/physics/jumpEnvelope.ts';
import * as THREE from 'three';
import {
  simulateRampRunAndJump,
  simulateBunnyHopChain,
  projectVelocityOntoSlope,
  computeBallisticReachAtDy,
  simulateSingleJumpAirTurn,
} from '../src/physics/slopePhysics.ts';
import { solvePartyChainConstraints } from '../src/physics/chainConstraint.ts';
import { PHYSICS } from '../src/physics/constants.ts';

console.log('=== Sky Chain Parkour Pure Single-Jump, High-Authority Air Steering, Slope, Bunny-Hop & Chain Physics Verification ===');

let stoppingDistance = 0,
  remainingSpeed = PHYSICS.RUN_SPEED;
for (let tick = 0; tick < 60 && remainingSpeed > 0; tick++) {
  remainingSpeed *= groundBrakeFactor(remainingSpeed);
  stoppingDistance += remainingSpeed * PHYSICS.DT;
}
assert.ok(stoppingDistance <= 0.2 && remainingSpeed === 0);
const held = simulateJumpArc(PHYSICS.RUN_SPEED, 0, 0);
const tap = simulateJumpArc(PHYSICS.RUN_SPEED, 0, 0, { releaseTick: 1 });
assert.ok(tap.apexY < held.apexY * 0.55 && tap.apexY > 0.6);
assert.equal(stepVertical(-35, false), -35);
assert.equal(PHYSICS.COYOTE_TIME, 0.115);
assert.equal(PHYSICS.JUMP_BUFFER_TIME, 0.13);
for (const turn of [45, 60, 90, 120, 125]) {
  const left = simulateJumpArc(9, -turn, 2),
    right = simulateJumpArc(9, turn, 2);
  assert.equal(left.x, right.x);
  assert.equal(left.z, -right.z);
  assert.ok(left.safeEdgeGap < simulateJumpArc(9, 0, 2).safeEdgeGap);
  assert.ok(left.samples.at(-1).y <= 2 && left.samples.at(-2).y > 2);
}
assert.equal(simulateJumpArc(9, 0, held.apexY + 0.01).reachable, false);
console.log('Tap/full peak and full airtime', tap.apexY, held.apexY, held.airTime);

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
const airTurn90 = simulateSingleJumpAirTurn(90);
const airTurn135 = simulateSingleJumpAirTurn(135);
console.log(
  `Conservative Pure Single-Jump Reach (no apex hold, NO double jump): dy=0m -> ${reachFlat.maxHorizDist.toFixed(2)}m (peak ${reachFlat.peakY.toFixed(2)}m) | ` +
    `dy=2.40m -> ${reachClimb.maxHorizDist.toFixed(2)}m (reachable=${reachClimb.reachable})`
);
console.log(
  `Boost Ramp Single-Jump Reach (1.36x run +2.30 vy): dy=2.40m -> ${reachBoost.maxHorizDist.toFixed(2)}m (peak ${reachBoost.peakY.toFixed(2)}m, reachable=${reachBoost.reachable})`
);
console.log(
  `Single-Jump Air Steering Authority (AIR_ACCEL=${PHYSICS.AIR_ACCEL}, AIR_TURN_ACCEL=${PHYSICS.AIR_TURN_ACCEL}, AIR_DECEL=${PHYSICS.AIR_DECEL}, GROUND_DECEL=${PHYSICS.GROUND_DECEL}): ` +
    `90° carve -> lateral=${airTurn90.lateralDisplacement.toFixed(2)}m, alignedSpd=${airTurn90.finalAlignedSpeed.toFixed(2)} m/s | ` +
    `135° whip -> lateral=${airTurn135.lateralDisplacement.toFixed(2)}m, alignedSpd=${airTurn135.finalAlignedSpeed.toFixed(2)} m/s | ` +
    `groundStopDist=${stoppingDistance.toFixed(3)}m`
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
if ('DOUBLE_JUMP_VELOCITY' in PHYSICS) {
  failures.push('DOUBLE_JUMP_VELOCITY must be removed (pure single jump enforced)!');
}
if (airTurn90.lateralDisplacement < 5.6 || airTurn90.finalAlignedSpeed < PHYSICS.RUN_SPEED * 0.98) {
  failures.push(`Single-jump 90° lateral air steering too weak: lat=${airTurn90.lateralDisplacement.toFixed(2)}m, spd=${airTurn90.finalAlignedSpeed.toFixed(2)}`);
}
if (airTurn135.lateralDisplacement < 4.0 || airTurn135.finalAlignedSpeed < PHYSICS.RUN_SPEED * 0.95) {
  failures.push(`Single-jump 135° air whip too weak: lat=${airTurn135.lateralDisplacement.toFixed(2)}m, spd=${airTurn135.finalAlignedSpeed.toFixed(2)}`);
}
const groundStopDist = (PHYSICS.RUN_SPEED * PHYSICS.RUN_SPEED) / (2 * PHYSICS.GROUND_DECEL);
if (groundStopDist > 0.52) {
  failures.push(`Compact-pad landing brake too slippery: stopDist=${groundStopDist.toFixed(2)}m > 0.52m`);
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

// === Chain Dynamics, Anti-Penetration & Reset Grace Window Checks ===
function makeSegs() {
  return Array.from({ length: PHYSICS.MAX_PARTY_SIZE - 1 }, (_, i) => ({
    fromId: i,
    toId: i + 1,
    distance: 0,
    effectiveLength: PHYSICS.CHAIN_MAX_LENGTH,
    tension: 0,
    winchingBy: null,
  }));
}

// 1. Slack zone (dist <= CHAIN_REST_LENGTH): strictly ZERO pull/drag
{
  const segs = makeSegs();
  const res = solvePartyChainConstraints(
    [
      { pos: new THREE.Vector3(0, 1, 0), vel: new THREE.Vector3(8, 0, 0), grounded: true, wantWinch: false },
      { pos: new THREE.Vector3(PHYSICS.CHAIN_REST_LENGTH - 0.05, 1, 0), vel: new THREE.Vector3(-4, 0, 0), grounded: true, wantWinch: false },
    ],
    segs,
    1 / 60
  );
  if (res.deltaVels[0].length() > 1e-6 || res.deltaVels[1].length() > 1e-6 || res.maxTension > 1e-6) {
    failures.push(`Chain slack zone must have zero drag! dv=${res.deltaVels[0].length()}, tension=${res.maxTension}`);
  }
}

// 2. Contact-normal anti-penetration: grounded player pulled DOWN toward dangling teammate gets ZERO downward dv!
{
  const segs = makeSegs();
  const res = solvePartyChainConstraints(
    [
      {
        pos: new THREE.Vector3(0, 1.0, 0),
        vel: new THREE.Vector3(0, 0, 0),
        grounded: true,
        contactNormal: new THREE.Vector3(0, 1, 0),
        wantWinch: false,
      },
      {
        pos: new THREE.Vector3(1.0, -4.6, 0),
        vel: new THREE.Vector3(0, -12, 0),
        grounded: false,
        wantWinch: false,
      },
    ],
    segs,
    1 / 60
  );
  if (res.deltaVels[0].y < -1e-6) {
    failures.push(`Chain pulled grounded anchor INTO floor: dv.y=${res.deltaVels[0].y.toFixed(4)}`);
  }
  if (res.deltaVels[1].y <= 0.1) {
    failures.push(`Chain failed to arrest falling teammate: dv.y=${res.deltaVels[1].y.toFixed(4)}`);
  }
  if (
    res.deltaVels[0].length() > PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME + 1e-5 ||
    res.deltaVels[1].length() > PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME + 1e-5
  ) {
    failures.push(`Chain exceeded single-frame impulse cap ${PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME}`);
  }
}

// 3. Extreme stretch impulse clamp & smooth elastic ramp monotonicity
{
  const segsElastic = makeSegs();
  const rMid = solvePartyChainConstraints(
    [
      { pos: new THREE.Vector3(0, 1, 0), vel: new THREE.Vector3(0, 0, 0), grounded: false, wantWinch: false },
      { pos: new THREE.Vector3(4.3, 1, 0), vel: new THREE.Vector3(4, 0, 0), grounded: false, wantWinch: false },
    ],
    segsElastic,
    1 / 60
  );
  const segsTaut = makeSegs();
  const rTaut = solvePartyChainConstraints(
    [
      { pos: new THREE.Vector3(0, 1, 0), vel: new THREE.Vector3(0, 0, 0), grounded: false, wantWinch: false },
      { pos: new THREE.Vector3(8.5, 1, 0), vel: new THREE.Vector3(25, 0, 0), grounded: false, wantWinch: false },
    ],
    segsTaut,
    1 / 60
  );
  if (!(rMid.maxTension > 0 && rMid.maxTension < rTaut.maxTension)) {
    failures.push(`Chain elastic tension not monotonic: mid=${rMid.maxTension}, taut=${rTaut.maxTension}`);
  }
  if (rTaut.deltaVels[1].length() > PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME + 1e-5) {
    failures.push(`Extreme stretch impulse leaked past cap: ${rTaut.deltaVels[1].length()}`);
  }
  if (rTaut.posFixes[1] && Math.abs(rTaut.posFixes[1].x - 8.5) > 0.25) {
    failures.push(`Hard clamp teleported player too far in one frame: dx=${Math.abs(rTaut.posFixes[1].x - 8.5)}`);
  }
}

// 4. Reset grace window completely pauses tension & impulses even when peers are separated
{
  const segs = makeSegs();
  const rGrace = solvePartyChainConstraints(
    [
      { pos: new THREE.Vector3(0, 1, 0), vel: new THREE.Vector3(0, 0, 0), grounded: true, wantWinch: true },
      { pos: new THREE.Vector3(0, -18, 0), vel: new THREE.Vector3(0, -25, 0), grounded: false, wantWinch: false },
    ],
    segs,
    1 / 60,
    undefined,
    true
  );
  if (
    rGrace.deltaVels[0].length() > 1e-6 ||
    rGrace.deltaVels[1].length() > 1e-6 ||
    rGrace.posFixes[0] !== null ||
    rGrace.posFixes[1] !== null ||
    rGrace.activeWinching ||
    rGrace.maxTension !== 0
  ) {
    failures.push('Chain grace window failed to suppress forces/posFixes/winch!');
  }
}

console.log(
  `Chain Dynamics Audit | Slack=0 drag | Rest=${PHYSICS.CHAIN_REST_LENGTH}m Max=${PHYSICS.CHAIN_MAX_LENGTH}m Hard=${PHYSICS.CHAIN_HARD_LIMIT}m | ` +
    `MaxImpulse=${PHYSICS.CHAIN_MAX_IMPULSE_PER_FRAME} m/s | Grace=${PHYSICS.CHAIN_RESET_GRACE_SEC}s | FloorNormalGuard=PASS`
);

if (failures.length > 0) {
  console.error('PHYSICS VERIFICATION FAILED:');
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}

console.log(
  `PASS: Slope parity=${(speedParity * 100).toFixed(1)}%, 5-Hop Bunny-Hop retention=${(bhop.minMomentumRetention * 100).toFixed(1)}%, BoostRamp@2.4m=${reachBoost.maxHorizDist.toFixed(2)}m, Zero Rim/Mantle dead zone!`
);
