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

const _tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _targetQuat = new THREE.Quaternion();

/**
 * Real 25-Bone Humanoid Skeletal CrossFade Animator & Gait-Phase Synchronizer.
 *
 * Bone Coordinate Convention (guaranteed by headless Blender export with roll=0, +Z up -> glTF +Y up):
 *  - Every bone has pure identity rest rotation (0,0,0,1) in local space!
 *  - +X = Character Left | +Y = Up | +Z = Forward
 *  - Legs/Arms hanging (-Y): rotX < 0 swings FORWARD (+Z); rotX > 0 swings BACKWARD (-Z)
 *  - Knees (LowerLeg): rotX > 0 bends backward naturally
 *  - Elbows (LowerArm): rotX < 0 bends forward naturally
 *  - Abduction: LeftUpperArm rotZ > 0 lifts arm out; RightUpperArm rotZ < 0 lifts arm out
 *  - Torso/Spine/Head: rotX > 0 leans forward (+Z); rotX < 0 leans backward (-Z)
 *  - Cape/Scarf: rotX > 0 billows backward behind character (-Z)
 */
export class HumanoidAnimator {
  private bones = new Map<HumanoidBoneName, THREE.Bone>();
  private restHipsPos = new THREE.Vector3();
  private targetPose: Record<HumanoidBoneName, EulerPose>;
  private stridePhase = 0;
  private shimmyPhase = 0;
  private currentHipsOffset = new THREE.Vector3();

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

  private clearPose(): void {
    for (const name of ALL_BONES) {
      const p = this.targetPose[name];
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
    let blendRate = 14.0; // Smooth CrossFade SLERP speed

    const { anim, horizSpeed, vy } = inp;

    // 1. Advance Gait Phase strictly synced to ground speed -> ZERO foot sliding!
    // One full gait cycle (Left + Right step) covers ~2.45m at brisk run speed
    if (anim === 'walk' || anim === 'run') {
      const strideCycleDist = anim === 'run' ? 2.55 : 2.05;
      this.stridePhase += (Math.max(0.6, horizSpeed) / strideCycleDist) * Math.PI * 2 * dt;
    } else if (anim === 'ledge_shimmy') {
      this.shimmyPhase += dt * 7.5 * (inp.ledgeShimmyDir || 1);
    }

    // ==================== STATE POSE SYNTHESIS ====================
    if (anim === 'idle') {
      blendRate = 10.5;
      const breath = Math.sin(t * 2.1);
      const sway = Math.sin(t * 0.95);
      hipsOffX = sway * 0.018;
      hipsOffY = breath * 0.012;

      this.setBone('Hips', 0, sway * 0.04, sway * -0.02);
      this.setBone('Spine', 0.03 + breath * 0.025, 0, sway * 0.018);
      this.setBone('Chest', 0.02 + breath * 0.03, -sway * 0.03, 0);
      this.setBone('Neck', -0.02, inp.headLookYaw * 0.35, 0);
      this.setBone('Head', breath * -0.02, inp.headLookYaw * 0.55 + Math.sin(t * 0.6) * 0.09, sway * 0.025);

      // Natural relaxed arms hanging gently away from torso with softly bent elbows
      this.setBone('LeftUpperArm', 0.04 + breath * 0.03, 0, 0.14 + breath * 0.02);
      this.setBone('LeftLowerArm', -0.24, 0, 0);
      this.setBone('RightUpperArm', 0.04 + breath * 0.03, 0, -0.14 - breath * 0.02);
      this.setBone('RightLowerArm', -0.24, 0, 0);

      // Slight organic contrapposto stance
      this.setBone('LeftUpperLeg', -0.04, 0.06, 0.03);
      this.setBone('LeftLowerLeg', 0.07, 0, 0);
      this.setBone('RightUpperLeg', 0.04, -0.06, -0.03);
      this.setBone('RightLowerLeg', 0.05, 0, 0);
    } else if (anim === 'walk' || anim === 'run') {
      blendRate = 16.5;
      const runFactor = THREE.MathUtils.clamp((horizSpeed - 1.5) / 5.5, 0, 1);
      const ph = this.stridePhase;
      const s = Math.sin(ph);
      const c = Math.cos(ph);

      // Realistic pelvis bounce (peaks mid-stride twice per full cycle!)
      const bounceAmp = THREE.MathUtils.lerp(0.032, 0.078, runFactor);
      hipsOffY = Math.abs(s) * bounceAmp - bounceAmp * 0.35;
      hipsOffX = c * 0.024;

      // Inward turn banking + forward sprint lean
      const bankZ = THREE.MathUtils.clamp(inp.turnRate * 0.14, -0.22, 0.22);
      const forwardLean = THREE.MathUtils.lerp(0.08, 0.24, runFactor) + Math.min(inp.slopeDeg * 0.004, 0.12);
      const hipTwist = s * THREE.MathUtils.lerp(0.10, 0.20, runFactor);

      this.setBone('Hips', forwardLean * 0.35, hipTwist, bankZ);
      this.setBone('Spine', forwardLean * 0.45, -hipTwist * 0.55, bankZ * 0.35);
      this.setBone('Chest', forwardLean * 0.3, -hipTwist * 0.85, -bankZ * 0.2);
      this.setBone('Neck', -forwardLean * 0.45, inp.headLookYaw * 0.3, 0);
      this.setBone('Head', -forwardLean * 0.35, inp.headLookYaw * 0.45, -bankZ * 0.5);

      // Legs: Thigh swing + phase-lagged recovery knee flexion + ankle toe-off!
      const thighAmp = THREE.MathUtils.lerp(0.48, 0.92, runFactor);
      const kneeAmp = THREE.MathUtils.lerp(0.68, 1.38, runFactor);

      const lThigh = -s * thighAmp - runFactor * 0.1;
      const rThigh = s * thighAmp - runFactor * 0.1;
      // Knee bends smoothly during swing-through recovery phase, straightens cleanly on push-off!
      const lKnee = Math.max(0.06, Math.sin(ph - 0.85) * 0.5 + 0.5) * kneeAmp;
      const rKnee = Math.max(0.06, Math.sin(ph + Math.PI - 0.85) * 0.5 + 0.5) * kneeAmp;

      this.setBone('LeftUpperLeg', lThigh, 0, 0.02);
      this.setBone('LeftLowerLeg', lKnee, 0, 0);
      this.setBone('LeftFoot', -lThigh * 0.35 - lKnee * 0.25, 0, 0);

      this.setBone('RightUpperLeg', rThigh, 0, -0.02);
      this.setBone('RightLowerLeg', rKnee, 0, 0);
      this.setBone('RightFoot', -rThigh * 0.35 - rKnee * 0.25, 0, 0);

      // Contralateral athletic arm pumping with natural elbow fold!
      const armAmp = THREE.MathUtils.lerp(0.45, 1.05, runFactor);
      const elbowBase = THREE.MathUtils.lerp(-0.35, -1.18, runFactor);
      const armOut = THREE.MathUtils.lerp(0.14, 0.24, runFactor);

      this.setBone('LeftShoulder', 0, -s * 0.12, 0);
      this.setBone('LeftUpperArm', s * armAmp, 0, armOut);
      this.setBone('LeftLowerArm', elbowBase - Math.max(0, -s) * 0.35, 0, 0);

      this.setBone('RightShoulder', 0, s * 0.12, 0);
      this.setBone('RightUpperArm', -s * armAmp, 0, -armOut);
      this.setBone('RightLowerArm', elbowBase - Math.max(0, s) * 0.35, 0, 0);
    } else if (anim === 'jump_start') {
      // Crisp brief crouch-spring takeoff extension
      blendRate = 24.0;
      hipsOffY = -0.10;
      this.setBone('Hips', 0.12, 0, 0);
      this.setBone('Spine', 0.14, 0, 0);
      this.setBone('Chest', 0.10, 0, 0);
      this.setBone('Head', -0.18, 0, 0);

      this.setBone('LeftUpperLeg', -0.45, 0, 0.06);
      this.setBone('LeftLowerLeg', 0.82, 0, 0);
      this.setBone('RightUpperLeg', -0.38, 0, -0.06);
      this.setBone('RightLowerLeg', 0.72, 0, 0);

      this.setBone('LeftUpperArm', -0.85, 0, 0.36);
      this.setBone('LeftLowerArm', -0.55, 0, 0);
      this.setBone('RightUpperArm', -0.85, 0, -0.36);
      this.setBone('RightLowerArm', -0.55, 0, 0);
    } else if (anim === 'jump_ascend') {
      // Heroic agile parkour ascent: one knee tucked up, trailing leg extended, arms soaring!
      blendRate = 15.0;
      hipsOffY = 0.06;
      this.setBone('Hips', -0.08, 0.12, 0);
      this.setBone('Spine', 0.08, -0.06, 0);
      this.setBone('Chest', 0.06, -0.08, 0);
      this.setBone('Head', -0.12, 0, 0);

      // Lead knee tucked high, rear leg stretched gracefully
      this.setBone('LeftUpperLeg', -0.92, 0, 0.06);
      this.setBone('LeftLowerLeg', 1.22, 0, 0);
      this.setBone('LeftFoot', 0.32, 0, 0);
      this.setBone('RightUpperLeg', 0.36, 0, -0.05);
      this.setBone('RightLowerLeg', 0.32, 0, 0);
      this.setBone('RightFoot', 0.42, 0, 0);

      this.setBone('LeftUpperArm', -1.45, 0, 0.42);
      this.setBone('LeftLowerArm', -0.58, 0, 0);
      this.setBone('RightUpperArm', -1.85, 0, -0.48);
      this.setBone('RightLowerArm', -0.42, 0, 0);
    } else if (anim === 'jump_apex') {
      // Weightless mid-air crest with open arms
      blendRate = 11.0;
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
      // Controlled air balance -> frantic arm-flail & leg-kick when plummeting fast!
      blendRate = 12.0;
      const panic = THREE.MathUtils.clamp((-vy - 11.5) / 14.0, 0, 1);
      const flail = Math.sin(t * 14.5) * panic;
      const legKick = Math.sin(t * 12.0) * (0.12 + panic * 0.42);

      this.setBone('Hips', -0.08 + panic * 0.14, 0, flail * 0.08);
      this.setBone('Spine', 0.12, 0, 0);
      this.setBone('Chest', 0.08, 0, 0);
      this.setBone('Head', 0.22, 0, 0); // Looking down toward landing zone

      // Legs reaching down preparing to absorb landing
      this.setBone('LeftUpperLeg', -0.22 + legKick, 0, 0.12);
      this.setBone('LeftLowerLeg', 0.42 + panic * 0.28, 0, 0);
      this.setBone('RightUpperLeg', -0.32 - legKick, 0, -0.12);
      this.setBone('RightLowerLeg', 0.56 + panic * 0.28, 0, 0);

      // Arms spread wide & high, windmilling if plummeting
      this.setBone('LeftUpperArm', -1.65 + flail * 0.55, 0, 0.78 + flail * 0.22);
      this.setBone('LeftLowerArm', -0.42, 0, 0);
      this.setBone('RightUpperArm', -1.65 - flail * 0.55, 0, -0.78 + flail * 0.22);
      this.setBone('RightLowerArm', -0.42, 0, 0);
    } else if (anim === 'land') {
      // Deep, crisp absorptive landing knee-bend!
      blendRate = 22.0;
      const k = THREE.MathUtils.clamp(inp.landImpactTimer / 0.24, 0, 1);
      hipsOffY = -0.19 * k;
      this.setBone('Hips', 0.14 * k, 0, 0);
      this.setBone('Spine', 0.22 * k, 0, 0);
      this.setBone('Chest', 0.16 * k, 0, 0);
      this.setBone('Head', -0.26 * k, 0, 0);

      this.setBone('LeftUpperLeg', -0.68 * k, 0.08, 0.09);
      this.setBone('LeftLowerLeg', 1.24 * k, 0, 0);
      this.setBone('LeftFoot', -0.35 * k, 0, 0);

      this.setBone('RightUpperLeg', -0.62 * k, -0.08, -0.09);
      this.setBone('RightLowerLeg', 1.18 * k, 0, 0);
      this.setBone('RightFoot', -0.35 * k, 0, 0);

      this.setBone('LeftUpperArm', 0.25 * k, 0, 0.55 * k + 0.12);
      this.setBone('LeftLowerArm', -0.68 * k, 0, 0);
      this.setBone('RightUpperArm', 0.25 * k, 0, -0.55 * k - 0.12);
      this.setBone('RightLowerArm', -0.68 * k, 0, 0);
    } else if (anim === 'ledge_hang' || anim === 'ledge_shimmy') {
      // Hands gripping edge high overhead, legs hanging & gently swaying below!
      blendRate = 18.0;
      const isShimmy = anim === 'ledge_shimmy';
      const alt = isShimmy ? Math.sin(this.shimmyPhase) : 0;
      const legSway = Math.sin(t * 2.8) * 0.12;
      hipsOffY = -0.06;
      hipsOffZ = -0.06;

      this.setBone('Hips', 0.08, 0, alt * 0.08);
      this.setBone('Spine', 0.05, 0, -alt * 0.05);
      this.setBone('Chest', -0.08, 0, 0);
      this.setBone('Head', -0.32, 0, 0); // Looking up at the ledge top!

      // Both hands gripping overhead edge lip (alternating pull during shimmy!)
      this.setBone('LeftShoulder', 0, 0, 0.18);
      this.setBone('LeftUpperArm', -2.72 + Math.max(0, alt) * 0.38, 0, 0.16);
      this.setBone('LeftLowerArm', -0.26 - Math.max(0, alt) * 0.45, 0, 0);
      this.setBone('LeftHand', -0.55, 0, 0);

      this.setBone('RightShoulder', 0, 0, -0.18);
      this.setBone('RightUpperArm', -2.72 + Math.max(0, -alt) * 0.38, 0, -0.16);
      this.setBone('RightLowerArm', -0.26 - Math.max(0, -alt) * 0.45, 0, 0);
      this.setBone('RightHand', -0.55, 0, 0);

      // Dangling relaxed legs with gentle sway
      this.setBone('LeftUpperLeg', 0.12 + legSway, 0, 0.05);
      this.setBone('LeftLowerLeg', 0.38 + Math.abs(legSway) * 0.5, 0, 0);
      this.setBone('RightUpperLeg', 0.18 - legSway, 0, -0.05);
      this.setBone('RightLowerLeg', 0.44 + Math.abs(legSway) * 0.5, 0, 0);
    } else if (anim === 'ledge_mantle') {
      // Authentic 3-stage Parkour Mantle: Pull-Up -> Elbow Prop -> Single-Knee Up -> Stand!
      blendRate = 22.0;
      const p = THREE.MathUtils.clamp(inp.mantleProgress, 0, 1);

      if (p < 0.42) {
        // Stage 1: Explosive pull-up & elbow prop over lip
        const u = p / 0.42;
        this.setBone('Spine', THREE.MathUtils.lerp(0.08, 0.42, u), 0, 0);
        this.setBone('Chest', THREE.MathUtils.lerp(-0.08, 0.32, u), 0, 0);
        this.setBone('Head', -0.25, 0, 0);

        this.setBone('LeftUpperArm', THREE.MathUtils.lerp(-2.65, -1.15, u), 0, 0.35);
        this.setBone('LeftLowerArm', THREE.MathUtils.lerp(-0.3, -1.35, u), 0, 0);
        this.setBone('RightUpperArm', THREE.MathUtils.lerp(-2.65, -1.15, u), 0, -0.35);
        this.setBone('RightLowerArm', THREE.MathUtils.lerp(-0.3, -1.35, u), 0, 0);

        this.setBone('LeftUpperLeg', THREE.MathUtils.lerp(0.15, -0.4, u), 0, 0.08);
        this.setBone('LeftLowerLeg', THREE.MathUtils.lerp(0.4, 0.95, u), 0, 0);
        this.setBone('RightUpperLeg', THREE.MathUtils.lerp(0.15, -0.85, u), 0, -0.08);
        this.setBone('RightLowerLeg', THREE.MathUtils.lerp(0.4, 1.35, u), 0, 0);
      } else if (p < 0.78) {
        // Stage 2: Drive Right Knee up onto deck while pressing palms down!
        const u = (p - 0.42) / 0.36;
        hipsOffY = -0.14 * (1 - u * 0.4);
        this.setBone('Hips', 0.22, -0.15 * (1 - u), 0);
        this.setBone('Spine', THREE.MathUtils.lerp(0.42, 0.32, u), 0, 0);
        this.setBone('Chest', THREE.MathUtils.lerp(0.32, 0.18, u), 0, 0);
        this.setBone('Head', -0.22, 0, 0);

        this.setBone('LeftUpperArm', THREE.MathUtils.lerp(-1.15, -0.32, u), 0, 0.28);
        this.setBone('LeftLowerArm', THREE.MathUtils.lerp(-1.35, -0.42, u), 0, 0);
        this.setBone('RightUpperArm', THREE.MathUtils.lerp(-1.15, -0.32, u), 0, -0.28);
        this.setBone('RightLowerArm', THREE.MathUtils.lerp(-1.35, -0.42, u), 0, 0);

        // Right knee planted high on platform, left leg sweeping up behind
        this.setBone('RightUpperLeg', THREE.MathUtils.lerp(-1.32, -0.68, u), 0, -0.12);
        this.setBone('RightLowerLeg', THREE.MathUtils.lerp(1.52, 1.05, u), 0, 0);
        this.setBone('LeftUpperLeg', THREE.MathUtils.lerp(-0.4, -0.82, u), 0, 0.08);
        this.setBone('LeftLowerLeg', THREE.MathUtils.lerp(0.95, 1.25, u), 0, 0);
      } else {
        // Stage 3: Smoothly stand upright onto feet!
        const u = (p - 0.78) / 0.22;
        const inv = 1 - u;
        hipsOffY = -0.09 * inv;
        this.setBone('Spine', 0.25 * inv, 0, 0);
        this.setBone('RightUpperLeg', -0.58 * inv, 0, 0);
        this.setBone('RightLowerLeg', 0.92 * inv, 0, 0);
        this.setBone('LeftUpperLeg', -0.42 * inv, 0, 0);
        this.setBone('LeftLowerLeg', 0.72 * inv, 0, 0);
        this.setBone('LeftUpperArm', -0.25 * inv, 0, 0.18);
        this.setBone('RightUpperArm', -0.25 * inv, 0, -0.18);
      }
    } else if (anim === 'brace') {
      // Anchored tug-of-war stance: planted wide legs, backward lean, hauling chain rhythmically!
      blendRate = 17.0;
      const haul = Math.sin(t * 9.5);
      hipsOffY = -0.13;
      this.setBone('Hips', -0.14, 0, 0);
      this.setBone('Spine', -0.22, 0, 0);
      this.setBone('Chest', -0.16, haul * 0.08, 0);
      this.setBone('Head', 0.26, 0, 0);

      // Wide staggered braced legs digging heels in!
      this.setBone('LeftUpperLeg', -0.52, 0.14, 0.12);
      this.setBone('LeftLowerLeg', 0.62, 0, 0);
      this.setBone('RightUpperLeg', 0.34, -0.14, -0.12);
      this.setBone('RightLowerLeg', 0.45, 0, 0);

      // Both arms hauling rhythmically back & forth pulling the chain!
      this.setBone('LeftUpperArm', -1.15 + haul * 0.26, 0, 0.16);
      this.setBone('LeftLowerArm', -1.18 - haul * 0.22, 0, 0);
      this.setBone('RightUpperArm', -1.15 - haul * 0.26, 0, -0.16);
      this.setBone('RightLowerArm', -1.18 + haul * 0.22, 0, 0);
    } else if (anim === 'dangle') {
      // Suspended on chain off a cliff edge!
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

    // ==================== SECONDARY MULTI-BONE CAPE & SCARF WIND PHYSICS ====================
    const speedFlow = Math.min(horizSpeed * 0.085, 0.68) + (!inp.grounded ? Math.min(Math.abs(vy) * 0.032, 0.48) : 0);
    const wave1 = Math.sin(t * 7.2) * (0.14 + speedFlow * 0.32);
    const wave2 = Math.sin(t * 7.2 - 0.85) * (0.18 + speedFlow * 0.42);
    const wave3 = Math.sin(t * 7.2 - 1.7) * (0.22 + speedFlow * 0.52);

    this.setBone('Cape_01', 0.18 + speedFlow * 0.62 + wave1 * 0.5, 0, Math.cos(t * 3.8) * 0.05);
    this.setBone('Cape_02', 0.12 + speedFlow * 0.45 + wave2 * 0.6, 0, Math.cos(t * 3.8 - 0.6) * 0.07);
    this.setBone('Cape_03', 0.08 + speedFlow * 0.35 + wave3 * 0.7, 0, Math.cos(t * 3.8 - 1.2) * 0.09);

    this.setBone('Scarf_01', 0.28 + speedFlow * 0.72 + wave1 * 0.7, 0, Math.sin(t * 4.4) * 0.1);
    this.setBone('Scarf_02', 0.18 + speedFlow * 0.55 + wave2 * 0.85, 0, Math.sin(t * 4.4 - 0.7) * 0.14);
    this.setBone('Scarf_03', 0.12 + speedFlow * 0.45 + wave3 * 0.95, 0, Math.sin(t * 4.4 - 1.4) * 0.18);

    // ==================== SMOOTH QUATERNION SLERP CROSSFADE ====================
    const alpha = 1 - Math.exp(-blendRate * dt);
    for (const name of ALL_BONES) {
      const bone = this.bones.get(name);
      if (!bone) continue;
      const p = this.targetPose[name];
      _tmpEuler.set(p.x, p.y, p.z, 'XYZ');
      _targetQuat.setFromEuler(_tmpEuler);
      bone.quaternion.slerp(_targetQuat, alpha);
    }

    const hips = this.bones.get('Hips');
    if (hips) {
      this.currentHipsOffset.lerp(
        _tmpVec.set(hipsOffX, hipsOffY, hipsOffZ),
        1 - Math.exp(-18 * dt)
      );
      hips.position.copy(this.restHipsPos).add(this.currentHipsOffset);
    }
  }
}

const _tmpVec = new THREE.Vector3();
