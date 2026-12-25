import * as THREE from 'three';

export interface CompanionAIInput {
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  velA: THREE.Vector3;
  velB: THREE.Vector3;
  groundedA: boolean;
  groundedB: boolean;
  aJustJumped: boolean;
  groundNearAheadOfB: boolean; // ~0.75m ahead probe
  groundMidAheadOfB: boolean;  // ~1.45m ahead probe
  dt: number;
}

export interface CompanionAIOutput {
  moveDirX: number;
  moveDirZ: number;
  speedScale: number; // 0..1
  wantJump: boolean;
  wantHoist: boolean;
}

/**
 * Refined Companion B AI with follow hysteresis (zero nervous pacing),
 * dual-probe gap prediction, synchronized jump arc timing, and calm ledge-anchor rescue.
 */
export class CompanionAIController {
  private jumpCooldown = 0;
  private delayedJumpTimer = -1;
  private stuckTimer = 0;
  private isFollowing = false;
  private smoothDirX = 0;
  private smoothDirZ = -1;

  reset(): void {
    this.jumpCooldown = 0;
    this.delayedJumpTimer = -1;
    this.stuckTimer = 0;
    this.isFollowing = false;
  }

  update(input: CompanionAIInput): CompanionAIOutput {
    const {
      posA,
      posB,
      velA,
      velB,
      groundedA,
      groundedB,
      aJustJumped,
      groundNearAheadOfB,
      groundMidAheadOfB,
      dt,
    } = input;

    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);

    const dx = posA.x - posB.x;
    const dy = posA.y - posB.y;
    const dz = posA.z - posB.z;
    const horizDist = Math.hypot(dx, dz);
    const totalDist = Math.hypot(dx, dy, dz);

    // 1. ANCHOR & RESCUE: Player A slipped off while B is solidly grounded
    if (groundedB && !groundedA && dy < -1.15) {
      this.delayedJumpTimer = -1;
      this.isFollowing = false;
      return {
        moveDirX: 0,
        moveDirZ: 0,
        speedScale: 0,
        wantJump: false,
        wantHoist: totalDist > 2.6,
      };
    }

    // Queue intelligent follow-jump when A leaps forward across a gap or climbs up
    const aSpeed = Math.hypot(velA.x, velA.z);
    if (aJustJumped && groundedB && (horizDist > 1.5 || aSpeed > 2.2) && this.delayedJumpTimer < 0) {
      this.delayedJumpTimer = 0.14;
    }

    let wantJump = false;
    if (this.delayedJumpTimer >= 0) {
      this.delayedJumpTimer -= dt;
      if (this.delayedJumpTimer <= 0 && groundedB && this.jumpCooldown <= 0) {
        // Jump if A climbed higher OR there's a gap ahead OR A moved noticeably ahead
        if (dy > 0.35 || !groundMidAheadOfB || horizDist > 2.5) {
          wantJump = true;
          this.jumpCooldown = 0.44;
        }
      }
    }

    // Hysteresis deadzone prevents jittery micro-stepping when Player A stands still
    if (this.isFollowing) {
      if (horizDist < 1.75 && Math.abs(dy) < 0.95) {
        this.isFollowing = false;
      }
    } else if (horizDist > 2.25 || Math.abs(dy) > 1.15) {
      this.isFollowing = true;
    }

    if (!this.isFollowing && groundedB) {
      this.stuckTimer = 0;
      return {
        moveDirX: 0,
        moveDirZ: 0,
        speedScale: 0,
        wantJump: false,
        wantHoist: false,
      };
    }

    const invHoriz = horizDist > 1e-4 ? 1 / horizDist : 0;
    const rawDirX = dx * invHoriz;
    const rawDirZ = dz * invHoriz;

    // Gently smooth steering direction to avoid jerky turns
    const dirBlend = 1 - Math.exp(-12 * dt);
    this.smoothDirX = THREE.MathUtils.lerp(this.smoothDirX, rawDirX, dirBlend);
    this.smoothDirZ = THREE.MathUtils.lerp(this.smoothDirZ, rawDirZ, dirBlend);
    const sLen = Math.hypot(this.smoothDirX, this.smoothDirZ) || 1;
    const dirX = this.smoothDirX / sLen;
    const dirZ = this.smoothDirZ / sLen;

    let speedScale = THREE.MathUtils.clamp((horizDist - 1.5) / 1.9, 0.3, 1.0);
    if (totalDist > 3.7) {
      speedScale = 1.06; // brisk catch-up before chain goes taut
    }

    // 2. LEDGE, GAP & STEP-CLIMB JUMPING
    if (groundedB && this.jumpCooldown <= 0) {
      const needClimbJump = dy > 0.72 && horizDist < 5.6;
      const needGapJump =
        (!groundNearAheadOfB || !groundMidAheadOfB) &&
        horizDist > 2.2 &&
        (dy > -1.35 || !groundedA);

      const horizSpeedB = Math.hypot(velB.x, velB.z);
      if (horizDist > 2.4 && horizSpeedB < 0.85) {
        this.stuckTimer += dt;
      } else {
        this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2.5);
      }
      const needUnstuckJump = this.stuckTimer > 0.28;

      if (needClimbJump || needGapJump || needUnstuckJump) {
        wantJump = true;
        this.jumpCooldown = 0.45;
        this.stuckTimer = 0;
      }
    }

    // Full air steering toward Player A's landing zone
    if (!groundedB) {
      speedScale = horizDist > 0.8 ? 1.0 : 0.35;
    }

    return {
      moveDirX: dirX,
      moveDirZ: dirZ,
      speedScale,
      wantJump,
      wantHoist: false,
    };
  }
}
