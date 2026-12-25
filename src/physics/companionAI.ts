import * as THREE from 'three';

export interface CompanionAIInput {
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  velA: THREE.Vector3;
  velB: THREE.Vector3;
  groundedA: boolean;
  groundedB: boolean;
  aJustJumped: boolean;
  groundAheadOfB: boolean; // downward ray probe slightly ahead of B's move direction
  dt: number;
}

export interface CompanionAIOutput {
  moveDirX: number;
  moveDirZ: number;
  speedScale: number; // 0..1
  wantJump: boolean;
  wantHoist: boolean;
}

export class CompanionAIController {
  private jumpCooldown = 0;
  private delayedJumpTimer = -1;
  private stuckTimer = 0;

  reset(): void {
    this.jumpCooldown = 0;
    this.delayedJumpTimer = -1;
    this.stuckTimer = 0;
  }

  update(input: CompanionAIInput): CompanionAIOutput {
    const { posA, posB, velA, velB, groundedA, groundedB, aJustJumped, groundAheadOfB, dt } = input;

    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);

    const dx = posA.x - posB.x;
    const dy = posA.y - posB.y;
    const dz = posA.z - posB.z;
    const horizDist = Math.hypot(dx, dz);
    const totalDist = Math.hypot(dx, dy, dz);

    // 1. RESCUE / ANCHOR MODE: Player A fell below B while B is safely grounded!
    if (groundedB && !groundedA && dy < -1.1) {
      // Hold position as a solid anchor and actively hoist A upward!
      this.delayedJumpTimer = -1;
      return {
        moveDirX: 0,
        moveDirZ: 0,
        speedScale: 0,
        wantJump: false,
        wantHoist: totalDist > 2.8,
      };
    }

    // Queue a sympathetic follow-jump when Player A leaps across a gap or climbs higher
    if (aJustJumped && groundedB && horizDist > 1.4 && this.delayedJumpTimer < 0) {
      this.delayedJumpTimer = 0.16;
    }

    let wantJump = false;
    if (this.delayedJumpTimer >= 0) {
      this.delayedJumpTimer -= dt;
      if (this.delayedJumpTimer <= 0 && groundedB && this.jumpCooldown <= 0) {
        wantJump = true;
        this.jumpCooldown = 0.45;
      }
    }

    // Comfortable personal space when A is stationary on same plane
    if (horizDist < 1.85 && Math.abs(dy) < 1.1) {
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
    const dirX = dx * invHoriz;
    const dirZ = dz * invHoriz;

    // Smoothly ramp speed based on distance so B never jitter-oscillates around A
    let speedScale = THREE.MathUtils.clamp((horizDist - 1.55) / 1.8, 0.25, 1.0);
    if (totalDist > 3.9) {
      speedScale = 1.05; // brisk catch-up before chain locks tight
    }

    // 2. LEDGE / GAP / HEIGHT JUMP LOGIC
    if (groundedB && this.jumpCooldown <= 0) {
      // Jump if A is noticeably higher and reasonably close horizontally
      const needClimbJump = dy > 0.75 && horizDist < 5.5;
      // Jump if walking toward an edge / gap while chasing A across a chasm
      const needGapJump = !groundAheadOfB && horizDist > 2.4 && (dy > -1.2 || velA.y > 0.5);

      // Detect stuck against a low step while trying to follow
      const horizSpeedB = Math.hypot(velB.x, velB.z);
      if (horizDist > 2.5 && horizSpeedB < 0.7) {
        this.stuckTimer += dt;
      } else {
        this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2);
      }
      const needUnstuckJump = this.stuckTimer > 0.32;

      if (needClimbJump || needGapJump || needUnstuckJump) {
        wantJump = true;
        this.jumpCooldown = 0.48;
        this.stuckTimer = 0;
      }
    }

    // Mid-air steering: steer confidently toward A's landing spot
    if (!groundedB) {
      speedScale = horizDist > 0.9 ? 1.0 : 0.35;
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
