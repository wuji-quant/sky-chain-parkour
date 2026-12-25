import * as THREE from 'three';
import type { PlayerAnimState } from '../network/syncProtocol';

export type HumanoidBoneName =
  | 'Hips'
  | 'Spine'
  | 'Chest'
  | 'Neck'
  | 'Head'
  | 'Cape_01'
  | 'Cape_02'
  | 'Cape_03'
  | 'Scarf_01'
  | 'Scarf_02'
  | 'Scarf_03'
  | 'LeftShoulder'
  | 'LeftUpperArm'
  | 'LeftLowerArm'
  | 'LeftHand'
  | 'RightShoulder'
  | 'RightUpperArm'
  | 'RightLowerArm'
  | 'RightHand'
  | 'LeftUpperLeg'
  | 'LeftLowerLeg'
  | 'LeftFoot'
  | 'RightUpperLeg'
  | 'RightLowerLeg'
  | 'RightFoot';

export interface AnimatorInput {
  anim: PlayerAnimState;
  horizSpeed: number;
  horizAccel: number;
  vy: number;
  grounded: boolean;
  turnRate: number;
  slopeDeg: number;
  headLookYaw: number;
  ledgeShimmyDir: number;
  mantleProgress: number;
  landImpactTimer: number;
  jumpLaunchTimer: number;
  time: number;
  dt: number;
  seedOffset: number;
}

interface EulerPose {
  x: number;
  y: number;
  z: number;
}

const ALL_BONES: HumanoidBoneName[] = [
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
  'Cape_01',
  'Cape_02',
  'Cape_03',
  'Scarf_01',
  'Scarf_02',
  'Scarf_03',
  'LeftShoulder',
  'LeftUpperArm',
  'LeftLowerArm',
  'LeftHand',
  'RightShoulder',
  'RightUpperArm',
  'RightLowerArm',
  'RightHand',
  'LeftUpperLeg',
  'LeftLowerLeg',
  'LeftFoot',
  'RightUpperLeg',
  'RightLowerLeg',
  'RightFoot',
];

// Zero-GC scratch objects
const _tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _targetQuat = new THREE.Quaternion();
const _tmpVec = new THREE.Vector3();

/**
 * Smooth cyclic keyframe curve evaluator across u in [0, 1) using cubic Hermite smoothstep interpolation.
 * Replaces robotic sine waves with authentic 4-phase human biomechanics:
 *   0.00 Contact (Heel Strike) -> 0.14 Down (Weight Load) -> 0.32 Passing (Mid-Stance)
 *   -> 0.46 Up (Toe-Off Push) -> 0.62 Fold (Knee Lag) -> 0.78 Drive (High Knee) -> 0.92 Whip (Reach)
 */
function sampleCyclicCurve(uRaw: number, keys: readonly [number, number][]): number {
  let u = uRaw % 1;
  if (u < 0) u += 1;
  const n = keys.length;
  for (let i = 0; i < n; i++) {
    const k0 = keys[i];
    const k1 = keys[(i + 1) % n];
    const t0 = k0[0];
    const t1 = i + 1 < n ? k1[0] : k1[0] + 1;
    const uCheck = u < keys[0][0] ? u + 1 : u;
    if (uCheck >= t0 && uCheck <= t1) {
      const span = Math.max(1e-4, t1 - t0);
      const frac = (uCheck - t0) / span;
      const s = frac * frac * (3 - 2 * frac);
      return k0[1] + (k1[1] - k0[1]) * s;
    }
  }
  return keys[0][1];
}

// Biomechanical 4-phase stride curves (walk vs brisk run blends!)
// Thigh: < 0 forward (+Z), > 0 backward (-Z)
const RUN_THIGH_CURVE: readonly [number, number][] = [
  [0.0, -0.74],  // Contact: heel strike forward
  [0.14, -0.34], // Down: body loads over planted foot
  [0.30, 0.12],  // Passing: support leg sweeps under hips
  [0.45, 0.68],  // Up: full powerful push-off extension behind
  [0.60, 0.22],  // Swing start: hip flexors whip thigh forward
  [0.78, -0.94], // High knee drive!
  [0.92, -0.84], // Terminal reach before contact
];

// Knee: > 0 bends backward naturally (explicit phase delay after thigh acceleration!)
const RUN_KNEE_CURVE: readonly [number, number][] = [
  [0.0, 0.18],   // Contact: nearly straight shock-ready
  [0.14, 0.44],  // Down: knee bends to absorb body weight!
  [0.30, 0.20],  // Passing: straightening to lift body
  [0.45, 0.10],  // Up: full push-off drive
  [0.60, 1.44],  // Fold: sharp heel kick-up behind glute (classic runner knee lag!)
  [0.78, 1.16],  // Passing swing: tucked compactly while thigh drives forward
  [0.92, 0.34],  // Whip: lower shin snaps open right before heel strike!
];

// Ankle/Foot: < 0 dorsiflex (toe up), > 0 plantarflex (toe push-off)
const RUN_ANKLE_CURVE: readonly [number, number][] = [
  [0.0, -0.24],  // Contact: heel first, toes up
  [0.14, 0.02],  // Down: sole flat on ground
  [0.32, 0.14],  // Passing: heel lifting
  [0.46, 0.54],  // Up: strong plantarflexed toe-off!
  [0.64, 0.26],  // Fold: relaxed trailing foot
  [0.84, -0.14], // Reach: priming dorsiflexion for strike
];

// Pelvis vertical bounce (2 full Contact->Down->Passing->Up oscillations per L+R stride!)
const PELVIS_BOUNCE_CURVE: readonly [number, number][] = [
  [0.0, -0.02],  // L Contact
  [0.14, -0.075], // L Down (lowest absorption dip!)
  [0.30, 0.015],  // L Passing
  [0.44, 0.072],  // L Up (flight apex!)
  [0.50, -0.02],  // R Contact
  [0.64, -0.075], // R Down
  [0.80, 0.015],  // R Passing
  [0.94, 0.072],  // R Up
];

/**
 * Real 25-Bone Humanoid Biomechanical Animator (4-Phase Gait + Inertial Counter-Rotation + Skid Brake).
 *
 * Bone Coordinate Convention (headless Blender export with roll=0, identity rest quaternions):
 *  - +X = Character Left | +Y = Up | +Z = Forward
 *  - Thighs/Arms: rotX < 0 swings FORWARD (+Z); rotX > 0 swings BACKWARD (-Z)
 *  - Knees: rotX > 0 bends backward | Elbows: rotX < 0 bends forward
 *  - Torso/Spine/Head: rotX > 0 leans forward (+Z); rotX < 0 leans backward (-Z)
 */
export class HumanoidAnimator {
  private bones = new Map<HumanoidBoneName, THREE.Bone>();
  private restHipsPos = new THREE.Vector3();
  private targetPose: Record<HumanoidBoneName, EulerPose>;
  private stridePhase = 0; // normalized [0, 1) full L+R gait cycle
  private shimmyPhase = 0;
  private currentHipsOffset = new THREE.Vector3();
  private smoothAccel = 0;
  private smoothTurnRate = 0;
  private skidRecoil = 0;

  constructor(root: THREE.Object3D) {
    this.targetPose = {} as Record<HumanoidBoneName, EulerPose>;
    for (const name of ALL_BONES) {
      this.targetPose[name] = { x: 0, y: 0, z: 0 };
    }

    root.traverse((obj) => {
      if ((obj as THREE.Bone).isBone && ALL_BONES.includes(obj.name as HumanoidBoneName)) {
        const bone = obj as THREE.Bone;
        this.bones.set(obj.name as HumanoidBoneName, bone);
        if (obj.name === 'Hips') {
          this.restHipsPos.copy(bone.position);
        }
      }
    });
  }

  get boneCount(): number {
    return this.bones.size;
  }

  getBone(name: HumanoidBoneName): THREE.Bone | undefined {
    return this.bones.get(name);
  }

  private clearPose(): void {
    for (let i = 0; i < ALL_BONES.length; i++) {
      const p = this.targetPose[ALL_BONES[i]];
      p.x = 0;
      p.y = 0;
      p.z = 0;
    }
  }

  private setBone(name: HumanoidBoneName, x: number, y = 0, z = 0): void {
    const p = this.targetPose[name];
    p.x = x;
    p.y = y;
    p.z = z;
  }

  update(inp: AnimatorInput): void {
    const dt = Math.min(inp.dt, 0.05);
    const t = inp.time + inp.seedOffset;
    this.clearPose();

    let hipsOffX = 0;
    let hipsOffY = 0;
    let hipsOffZ = 0;
    let blendRate = 13.5;

    const { anim, horizSpeed, vy } = inp;

    // Smooth acceleration & turn-rate signals for natural inertia, sprint lean & braking recoil!
    const accBlend = 1 - Math.exp(-12 * dt);
    this.smoothAccel = THREE.MathUtils.lerp(this.smoothAccel, THREE.MathUtils.clamp(inp.horizAccel, -28, 28), accBlend);
    this.smoothTurnRate = THREE.MathUtils.lerp(this.smoothTurnRate, THREE.MathUtils.clamp(inp.turnRate, -8, 8), accBlend);

    // Trigger subtle braking skid recoil when decelerating sharply on ground!
    if (inp.grounded && inp.horizAccel < -10 && horizSpeed > 1.2) {
      this.skidRecoil = Math.min(1, this.skidRecoil + dt * 7.5);
    } else {
      this.skidRecoil = Math.max(0, this.skidRecoil - dt * 5.2);
    }

    // Advance normalized gait phase [0, 1) locked strictly to ground displacement -> ZERO foot sliding!
    if (anim === 'walk' || anim === 'run') {
      const strideCycleDist = anim === 'run' ? 2.58 : 1.98;
      this.stridePhase = (this.stridePhase + (Math.max(0.6, horizSpeed) / strideCycleDist) * dt) % 1;
    } else if (anim === 'ledge_shimmy') {
      this.shimmyPhase += dt * 7.5 * (inp.ledgeShimmyDir || 1);
    }

    // ==================== STATE POSE SYNTHESIS ====================
    if (anim === 'idle') {
      blendRate = 9.5;
      const breath = Math.sin(t * 2.05);
      const sway = Math.sin(t * 0.88);
      const brake = this.skidRecoil;

      hipsOffX = sway * 0.022;
      hipsOffY = breath * 0.012 - brake * 0.055;

      this.setBone('Hips', -brake * 0.1, sway * 0.045, sway * -0.025);
      this.setBone('Spine', 0.03 + breath * 0.024 - brake * 0.12, 0, sway * 0.02);
      this.setBone('Chest', 0.02 + breath * 0.03 - brake * 0.08, -sway * 0.035, 0);
      this.setBone('Neck', -0.02 + brake * 0.1, inp.headLookYaw * 0.35, 0);
      this.setBone('Head', breath * -0.02 + brake * 0.08, inp.headLookYaw * 0.58 + Math.sin(t * 0.55) * 0.09, sway * 0.024);

      this.setBone('LeftShoulder', 0, 0, 0.04 + breath * 0.015);
      this.setBone('LeftUpperArm', 0.05 + breath * 0.025 + brake * 0.2, 0, 0.14 + breath * 0.02 + brake * 0.25);
      this.setBone('LeftLowerArm', -0.26 - brake * 0.25, 0, 0);

      this.setBone('RightShoulder', 0, 0, -0.04 - breath * 0.015);
      this.setBone('RightUpperArm', 0.05 + breath * 0.025 + brake * 0.2, 0, -0.14 - breath * 0.02 - brake * 0.25);
      this.setBone('RightLowerArm', -0.26 - brake * 0.25, 0, 0);

      // Contrapposto weight shift + residual braking knee-bend recovery
      this.setBone('LeftUpperLeg', -0.05 - brake * 0.24, 0.06, 0.03 + brake * 0.05);
      this.setBone('LeftLowerLeg', 0.08 + brake * 0.42, 0, 0);
      this.setBone('LeftFoot', -0.03 - brake * 0.12, 0, 0);
      this.setBone('RightUpperLeg', 0.04 + brake * 0.12, -0.06, -0.03 - brake * 0.05);
      this.setBone('RightLowerLeg', 0.06 + brake * 0.28, 0, 0);
    } else if (anim === 'walk' || anim === 'run') {
      blendRate = 16.0;
      const runFactor = THREE.MathUtils.clamp((horizSpeed - 1.4) / 5.4, 0, 1);
      const uL = this.stridePhase;
      const uR = (this.stridePhase + 0.5) % 1;
      const cycleRad = uL * Math.PI * 2;

      // 1. Authentic 4-phase pelvis vertical bounce, lateral weight shift & Trendelenburg hip tilt!
      const bounceScale = THREE.MathUtils.lerp(0.46, 1.08, runFactor);
      hipsOffY = sampleCyclicCurve(uL, PELVIS_BOUNCE_CURVE) * bounceScale - this.skidRecoil * 0.06;
      hipsOffX = Math.cos(cycleRad) * THREE.MathUtils.lerp(0.032, 0.024, runFactor);

      const bankZ = THREE.MathUtils.clamp(this.smoothTurnRate * 0.15, -0.24, 0.24);
      // Dynamic acceleration lean + braking recoil!
      const accelLean = THREE.MathUtils.clamp(this.smoothAccel * 0.012, -0.22, 0.16);
      const forwardLean =
        THREE.MathUtils.lerp(0.06, 0.24, runFactor) +
        Math.min(inp.slopeDeg * 0.0045, 0.13) +
        accelLean -
        this.skidRecoil * 0.18;

      // Pelvis twists toward striding hip; Spine + Chest execute authentic opposite Counter-Rotation!
      const hipTwistY = Math.sin(cycleRad) * THREE.MathUtils.lerp(0.11, 0.24, runFactor);
      const hipRollZ = Math.cos(cycleRad) * THREE.MathUtils.lerp(0.055, 0.085, runFactor);
      const spinePitchBob = Math.cos(cycleRad * 2) * THREE.MathUtils.lerp(0.02, 0.05, runFactor);

      this.setBone('Hips', forwardLean * 0.34, hipTwistY, bankZ + hipRollZ);
      this.setBone('Spine', forwardLean * 0.44 + spinePitchBob, -hipTwistY * 0.65, bankZ * 0.35 - hipRollZ * 0.55);
      this.setBone('Chest', forwardLean * 0.32 + spinePitchBob * 0.6, -hipTwistY * 0.98, -bankZ * 0.2 - hipRollZ * 0.4);
      this.setBone('Neck', -forwardLean * 0.45, inp.headLookYaw * 0.3 + hipTwistY * 0.35, 0);
      this.setBone('Head', -forwardLean * 0.36 - spinePitchBob * 0.5, inp.headLookYaw * 0.45 + hipTwistY * 0.3, -bankZ * 0.52);

      // 2. 4-Phase Biomechanical Legs (Contact -> Down -> Passing -> Up with crisp knee flexion lag!)
      const legAmp = THREE.MathUtils.lerp(0.54, 1.04, runFactor);
      const kneeAmp = THREE.MathUtils.lerp(0.56, 1.02, runFactor);
      const ankleAmp = THREE.MathUtils.lerp(0.55, 1.0, runFactor);

      const lThigh = sampleCyclicCurve(uL, RUN_THIGH_CURVE) * legAmp;
      const lKnee = sampleCyclicCurve(uL, RUN_KNEE_CURVE) * kneeAmp;
      const lAnkle = sampleCyclicCurve(uL, RUN_ANKLE_CURVE) * ankleAmp;

      const rThigh = sampleCyclicCurve(uR, RUN_THIGH_CURVE) * legAmp;
      const rKnee = sampleCyclicCurve(uR, RUN_KNEE_CURVE) * kneeAmp;
      const rAnkle = sampleCyclicCurve(uR, RUN_ANKLE_CURVE) * ankleAmp;

      this.setBone('LeftUpperLeg', lThigh, 0, 0.025);
      this.setBone('LeftLowerLeg', lKnee, 0, 0);
      this.setBone('LeftFoot', lAnkle, 0, 0);

      this.setBone('RightUpperLeg', rThigh, 0, -0.025);
      this.setBone('RightLowerLeg', rKnee, 0, 0);
      this.setBone('RightFoot', rAnkle, 0, 0);

      // 3. Inertial Phase-Lagged Contralateral Arms + Natural Elbow Pumping!
      const armLagRad = (uL - 0.065) * Math.PI * 2; // 0.065-cycle inertial lag behind hips!
      const armSwing = Math.sin(armLagRad);
      const armAmp = THREE.MathUtils.lerp(0.42, 1.08, runFactor);
      const elbowMid = THREE.MathUtils.lerp(-0.34, -1.16, runFactor);
      const armOut = THREE.MathUtils.lerp(0.13, 0.25, runFactor) + this.skidRecoil * 0.26;

      // Left arm drives forward when Right leg drives forward (armSwing < 0 = forward!)
      const lArmX = armSwing * armAmp;
      const rArmX = -armSwing * armAmp;
      // Elbow tightens sharply on forward punch, opens slightly on backswing (inertial forearm follow-through!)
      const lElbow = elbowMid - Math.max(0, -armSwing) * THREE.MathUtils.lerp(0.18, 0.44, runFactor) + Math.max(0, armSwing) * 0.22;
      const rElbow = elbowMid - Math.max(0, armSwing) * THREE.MathUtils.lerp(0.18, 0.44, runFactor) + Math.max(0, -armSwing) * 0.22;

      this.setBone('LeftShoulder', 0, -armSwing * 0.14, 0.04 + Math.max(0, -armSwing) * 0.06);
      this.setBone('LeftUpperArm', lArmX, -armSwing * 0.08, armOut);
      this.setBone('LeftLowerArm', lElbow, 0, 0);
      this.setBone('LeftHand', -0.14, 0, 0);

      this.setBone('RightShoulder', 0, armSwing * 0.14, -0.04 - Math.max(0, armSwing) * 0.06);
      this.setBone('RightUpperArm', rArmX, armSwing * 0.08, -armOut);
      this.setBone('RightLowerArm', rElbow, 0, 0);
      this.setBone('RightHand', -0.14, 0, 0);
    } else if (anim === 'jump_start') {
      // Crisp elastic knee-crouch spring anticipation -> upward launch!
      blendRate = 25.0;
      const p = THREE.MathUtils.clamp(1 - inp.jumpLaunchTimer / 0.12, 0, 1);
      const crouch = Math.sin(p * Math.PI); // Quick dip then explosive snap
      hipsOffY = -0.12 * crouch + 0.04 * p;
      this.setBone('Hips', 0.16 * crouch, 0, 0);
      this.setBone('Spine', 0.18 * crouch, 0, 0);
      this.setBone('Chest', 0.12 * crouch, 0, 0);
      this.setBone('Head', -0.2 * crouch, 0, 0);

      this.setBone('LeftUpperLeg', -0.52 * crouch - 0.18 * p, 0, 0.06);
      this.setBone('LeftLowerLeg', 0.94 * crouch + 0.18 * p, 0, 0);
      this.setBone('LeftFoot', 0.35 * p, 0, 0);
      this.setBone('RightUpperLeg', -0.42 * crouch + 0.14 * p, 0, -0.06);
      this.setBone('RightLowerLeg', 0.82 * crouch + 0.1 * p, 0, 0);
      this.setBone('RightFoot', 0.38 * p, 0, 0);

      this.setBone('LeftUpperArm', -0.95 - 0.35 * p, 0, 0.36);
      this.setBone('LeftLowerArm', -0.62, 0, 0);
      this.setBone('RightUpperArm', -0.95 - 0.35 * p, 0, -0.36);
      this.setBone('RightLowerArm', -0.62, 0, 0);
    } else if (anim === 'jump_ascend') {
      blendRate = 14.5;
      hipsOffY = 0.06;
      const bankZ = THREE.MathUtils.clamp(this.smoothTurnRate * 0.1, -0.18, 0.18);
      this.setBone('Hips', -0.08, 0.12, bankZ);
      this.setBone('Spine', 0.08, -0.06, 0);
      this.setBone('Chest', 0.06, -0.08, 0);
      this.setBone('Head', -0.12, 0, -bankZ * 0.4);

      this.setBone('LeftUpperLeg', -0.94, 0, 0.06);
      this.setBone('LeftLowerLeg', 1.26, 0, 0);
      this.setBone('LeftFoot', 0.32, 0, 0);
      this.setBone('RightUpperLeg', 0.38, 0, -0.05);
      this.setBone('RightLowerLeg', 0.34, 0, 0);
      this.setBone('RightFoot', 0.46, 0, 0);

      this.setBone('LeftUpperArm', -1.45, 0, 0.42);
      this.setBone('LeftLowerArm', -0.58, 0, 0);
      this.setBone('RightUpperArm', -1.85, 0, -0.48);
      this.setBone('RightLowerArm', -0.42, 0, 0);
    } else if (anim === 'jump_apex') {
      blendRate = 10.5;
      this.setBone('Spine', 0.06, 0, 0);
      this.setBone('Chest', 0.04, 0, 0);
      this.setBone('LeftUpperLeg', -0.52, 0, 0.08);
      this.setBone('LeftLowerLeg', 0.78, 0, 0);
      this.setBone('RightUpperLeg', -0.15, 0, -0.08);
      this.setBone('RightLowerLeg', 0.45, 0, 0);

      this.setBone('LeftUpperArm', -0.95, 0, 0.72);
      this.setBone('LeftLowerArm', -0.45, 0, 0);
      this.setBone('RightUpperArm', -0.95, 0, -0.72);
      this.setBone('RightLowerArm', -0.45, 0, 0);
    } else if (anim === 'fall') {
      blendRate = 11.5;
      const panic = THREE.MathUtils.clamp((-vy - 11.5) / 14.0, 0, 1);
      const flail = Math.sin(t * 14.5) * panic;
      const legKick = Math.sin(t * 12.0) * (0.12 + panic * 0.42);

      this.setBone('Hips', -0.08 + panic * 0.14, 0, flail * 0.08);
      this.setBone('Spine', 0.12, 0, 0);
      this.setBone('Chest', 0.08, 0, 0);
      this.setBone('Head', 0.22, 0, 0);

      this.setBone('LeftUpperLeg', -0.22 + legKick, 0, 0.12);
      this.setBone('LeftLowerLeg', 0.42 + panic * 0.28, 0, 0);
      this.setBone('RightUpperLeg', -0.32 - legKick, 0, -0.12);
      this.setBone('RightLowerLeg', 0.56 + panic * 0.28, 0, 0);

      this.setBone('LeftUpperArm', -1.65 + flail * 0.55, 0, 0.78 + flail * 0.22);
      this.setBone('LeftLowerArm', -0.42, 0, 0);
      this.setBone('RightUpperArm', -1.65 - flail * 0.55, 0, -0.78 + flail * 0.22);
      this.setBone('RightLowerArm', -0.42, 0, 0);
    } else if (anim === 'land') {
      // Deep absorptive knee-bend with elastic spring rebound!
      blendRate = 22.0;
      const rawK = THREE.MathUtils.clamp(inp.landImpactTimer / 0.24, 0, 1);
      // Fast drop into squash, silky elastic rise out of landing
      const k = Math.sin(rawK * Math.PI * 0.85);
      hipsOffY = -0.21 * k;
      this.setBone('Hips', 0.16 * k, 0, 0);
      this.setBone('Spine', 0.24 * k, 0, 0);
      this.setBone('Chest', 0.16 * k, 0, 0);
      this.setBone('Head', -0.28 * k, 0, 0);

      this.setBone('LeftUpperLeg', -0.72 * k, 0.08, 0.09);
      this.setBone('LeftLowerLeg', 1.32 * k, 0, 0);
      this.setBone('LeftFoot', -0.38 * k, 0, 0);

      this.setBone('RightUpperLeg', -0.64 * k, -0.08, -0.09);
      this.setBone('RightLowerLeg', 1.24 * k, 0, 0);
      this.setBone('RightFoot', -0.38 * k, 0, 0);

      this.setBone('LeftUpperArm', 0.26 * k, 0, 0.58 * k + 0.12);
      this.setBone('LeftLowerArm', -0.72 * k, 0, 0);
      this.setBone('RightUpperArm', 0.26 * k, 0, -0.58 * k - 0.12);
      this.setBone('RightLowerArm', -0.72 * k, 0, 0);
    } else if (anim === 'ledge_hang' || anim === 'ledge_shimmy') {
      blendRate = 17.5;
      const isShimmy = anim === 'ledge_shimmy';
      const alt = isShimmy ? Math.sin(this.shimmyPhase) : 0;
      const legSway = Math.sin(t * 2.8) * 0.12;
      hipsOffY = -0.06;
      hipsOffZ = -0.06;

      this.setBone('Hips', 0.08, 0, alt * 0.08);
      this.setBone('Spine', 0.05, 0, -alt * 0.05);
      this.setBone('Chest', -0.08, 0, 0);
      this.setBone('Head', -0.32, 0, 0);

      this.setBone('LeftShoulder', 0, 0, 0.18);
      this.setBone('LeftUpperArm', -2.72 + Math.max(0, alt) * 0.38, 0, 0.16);
      this.setBone('LeftLowerArm', -0.26 - Math.max(0, alt) * 0.45, 0, 0);
      this.setBone('LeftHand', -0.55, 0, 0);

      this.setBone('RightShoulder', 0, 0, -0.18);
      this.setBone('RightUpperArm', -2.72 + Math.max(0, -alt) * 0.38, 0, -0.16);
      this.setBone('RightLowerArm', -0.26 - Math.max(0, -alt) * 0.45, 0, 0);
      this.setBone('RightHand', -0.55, 0, 0);

      this.setBone('LeftUpperLeg', 0.12 + legSway, 0, 0.05);
      this.setBone('LeftLowerLeg', 0.38 + Math.abs(legSway) * 0.5, 0, 0);
      this.setBone('RightUpperLeg', 0.18 - legSway, 0, -0.05);
      this.setBone('RightLowerLeg', 0.44 + Math.abs(legSway) * 0.5, 0, 0);
    } else if (anim === 'ledge_mantle') {
      // Rhythmic 4-beat Parkour Mantle with authentic effort cadence:
      // Catch tension (0..0.14) -> Heave pull-up (0.14..0.46) -> Elbow plant beat & knee drive (0.46..0.78) -> Stand!
      blendRate = 21.0;
      const p = THREE.MathUtils.clamp(inp.mantleProgress, 0, 1);

      if (p < 0.14) {
        const u = p / 0.14;
        hipsOffY = -0.06 - u * 0.05;
        this.setBone('Spine', 0.12, 0, 0);
        this.setBone('Chest', -0.06, 0, 0);
        this.setBone('Head', -0.34, 0, 0);
        this.setBone('LeftUpperArm', -2.72, 0, 0.18);
        this.setBone('LeftLowerArm', -0.32 - u * 0.35, 0, 0);
        this.setBone('RightUpperArm', -2.72, 0, -0.18);
        this.setBone('RightLowerArm', -0.32 - u * 0.35, 0, 0);
        this.setBone('LeftUpperLeg', 0.22, 0, 0.06);
        this.setBone('LeftLowerLeg', 0.55, 0, 0);
        this.setBone('RightUpperLeg', 0.18, 0, -0.06);
        this.setBone('RightLowerLeg', 0.52, 0, 0);
      } else if (p < 0.48) {
        const u = (p - 0.14) / 0.34;
        const e = u * u * (3 - 2 * u);
        this.setBone('Spine', THREE.MathUtils.lerp(0.12, 0.44, e), 0, 0);
        this.setBone('Chest', THREE.MathUtils.lerp(-0.06, 0.34, e), 0, 0);
        this.setBone('Head', -0.25, 0, 0);

        this.setBone('LeftUpperArm', THREE.MathUtils.lerp(-2.65, -1.12, e), 0, 0.36);
        this.setBone('LeftLowerArm', THREE.MathUtils.lerp(-0.62, -1.42, e), 0, 0);
        this.setBone('RightUpperArm', THREE.MathUtils.lerp(-2.65, -1.12, e), 0, -0.36);
        this.setBone('RightLowerArm', THREE.MathUtils.lerp(-0.62, -1.42, e), 0, 0);

        this.setBone('LeftUpperLeg', THREE.MathUtils.lerp(0.22, -0.36, e), 0, 0.08);
        this.setBone('LeftLowerLeg', THREE.MathUtils.lerp(0.55, 0.96, e), 0, 0);
        this.setBone('RightUpperLeg', THREE.MathUtils.lerp(0.18, -0.92, e), 0, -0.08);
        this.setBone('RightLowerLeg', THREE.MathUtils.lerp(0.52, 1.42, e), 0, 0);
      } else if (p < 0.78) {
        const u = (p - 0.48) / 0.30;
        const e = u * u * (3 - 2 * u);
        hipsOffY = -0.15 * (1 - e * 0.35);
        this.setBone('Hips', 0.24, -0.16 * (1 - e), 0);
        this.setBone('Spine', THREE.MathUtils.lerp(0.44, 0.32, e), 0, 0);
        this.setBone('Chest', THREE.MathUtils.lerp(0.34, 0.18, e), 0, 0);
        this.setBone('Head', -0.22, 0, 0);

        this.setBone('LeftUpperArm', THREE.MathUtils.lerp(-1.12, -0.32, e), 0, 0.28);
        this.setBone('LeftLowerArm', THREE.MathUtils.lerp(-1.42, -0.42, e), 0, 0);
        this.setBone('RightUpperArm', THREE.MathUtils.lerp(-1.12, -0.32, e), 0, -0.28);
        this.setBone('RightLowerArm', THREE.MathUtils.lerp(-1.42, -0.42, e), 0, 0);

        this.setBone('RightUpperLeg', THREE.MathUtils.lerp(-1.34, -0.68, e), 0, -0.12);
        this.setBone('RightLowerLeg', THREE.MathUtils.lerp(1.54, 1.05, e), 0, 0);
        this.setBone('LeftUpperLeg', THREE.MathUtils.lerp(-0.36, -0.82, e), 0, 0.08);
        this.setBone('LeftLowerLeg', THREE.MathUtils.lerp(0.96, 1.25, e), 0, 0);
      } else {
        const u = (p - 0.78) / 0.22;
        const inv = 1 - u * u * (3 - 2 * u);
        hipsOffY = -0.1 * inv;
        this.setBone('Spine', 0.26 * inv, 0, 0);
        this.setBone('RightUpperLeg', -0.58 * inv, 0, 0);
        this.setBone('RightLowerLeg', 0.92 * inv, 0, 0);
        this.setBone('LeftUpperLeg', -0.42 * inv, 0, 0);
        this.setBone('LeftLowerLeg', 0.72 * inv, 0, 0);
        this.setBone('LeftUpperArm', -0.25 * inv, 0, 0.18);
        this.setBone('RightUpperArm', -0.25 * inv, 0, -0.18);
      }
    } else if (anim === 'brace') {
      blendRate = 17.0;
      const haul = Math.sin(t * 9.5);
      hipsOffY = -0.13;
      this.setBone('Hips', -0.14, 0, 0);
      this.setBone('Spine', -0.22, 0, 0);
      this.setBone('Chest', -0.16, haul * 0.08, 0);
      this.setBone('Head', 0.26, 0, 0);

      this.setBone('LeftUpperLeg', -0.52, 0.14, 0.12);
      this.setBone('LeftLowerLeg', 0.62, 0, 0);
      this.setBone('RightUpperLeg', 0.34, -0.14, -0.12);
      this.setBone('RightLowerLeg', 0.45, 0, 0);

      this.setBone('LeftUpperArm', -1.15 + haul * 0.26, 0, 0.16);
      this.setBone('LeftLowerArm', -1.18 - haul * 0.22, 0, 0);
      this.setBone('RightUpperArm', -1.15 - haul * 0.26, 0, -0.16);
      this.setBone('RightLowerArm', -1.18 + haul * 0.22, 0, 0);
    } else if (anim === 'dangle') {
      blendRate = 13.0;
      const kick = Math.sin(t * 6.8);
      this.setBone('Hips', -0.15, 0, kick * 0.09);
      this.setBone('Spine', 0.12, 0, 0);
      this.setBone('Head', -0.28, 0, 0);

      this.setBone('LeftUpperArm', -2.35 + kick * 0.18, 0, 0.45);
      this.setBone('LeftLowerArm', -0.45, 0, 0);
      this.setBone('RightUpperArm', -2.35 - kick * 0.18, 0, -0.45);
      this.setBone('RightLowerArm', -0.45, 0, 0);

      this.setBone('LeftUpperLeg', -0.25 + kick * 0.42, 0, 0.1);
      this.setBone('LeftLowerLeg', 0.62 + Math.abs(kick) * 0.35, 0, 0);
      this.setBone('RightUpperLeg', -0.25 - kick * 0.42, 0, -0.1);
      this.setBone('RightLowerLeg', 0.62 + Math.abs(kick) * 0.35, 0, 0);
    }

    // Secondary Scarf Flow with turn centrifugal swing & fall lift
    const speedFlow = Math.min(horizSpeed * 0.095, 0.72) + (!inp.grounded ? Math.min(Math.abs(vy) * 0.036, 0.54) : 0);
    const turnSway = THREE.MathUtils.clamp(-this.smoothTurnRate * 0.12, -0.35, 0.35);
    const wave1 = Math.sin(t * 7.6) * (0.14 + speedFlow * 0.34);
    const wave2 = Math.sin(t * 7.6 - 0.85) * (0.18 + speedFlow * 0.44);
    const wave3 = Math.sin(t * 7.6 - 1.7) * (0.22 + speedFlow * 0.54);

    this.setBone('Scarf_01', 0.28 + speedFlow * 0.72 + wave1 * 0.7, 0, turnSway * 0.4 + Math.sin(t * 4.4) * 0.08);
    this.setBone('Scarf_02', 0.18 + speedFlow * 0.55 + wave2 * 0.85, 0, turnSway * 0.7 + Math.sin(t * 4.4 - 0.7) * 0.12);
    this.setBone('Scarf_03', 0.12 + speedFlow * 0.45 + wave3 * 0.95, 0, turnSway * 1.0 + Math.sin(t * 4.4 - 1.4) * 0.16);

    // Smooth Exponential Quaternion SLERP CrossFade
    const alpha = 1 - Math.exp(-blendRate * dt);
    for (let i = 0; i < ALL_BONES.length; i++) {
      const name = ALL_BONES[i];
      const bone = this.bones.get(name);
      if (!bone) continue;
      const p = this.targetPose[name];
      _tmpEuler.set(p.x, p.y, p.z, 'XYZ');
      _targetQuat.setFromEuler(_tmpEuler);
      bone.quaternion.slerp(_targetQuat, alpha);
    }

    const hips = this.bones.get('Hips');
    if (hips) {
      this.currentHipsOffset.lerp(_tmpVec.set(hipsOffX, hipsOffY, hipsOffZ), 1 - Math.exp(-18 * dt));
      hips.position.copy(this.restHipsPos).add(this.currentHipsOffset);
    }
  }
}
