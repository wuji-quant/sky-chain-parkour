import * as THREE from 'three';
import type { ObstaclePostRuntime } from '../store/gameStore';

export interface CompanionAIInput {
  posA: THREE.Vector3;
  posB: THREE.Vector3;
  velA: THREE.Vector3;
  velB: THREE.Vector3;
  groundedA: boolean;
  groundedB: boolean;
  aJustJumped: boolean;
  groundNearAheadOfB: boolean;
  groundMidAheadOfB: boolean;
  obstacles: Iterable<ObstaclePostRuntime>;
  dt: number;
}

export interface CompanionAIOutput {
  moveDirX: number;
  moveDirZ: number;
  speedScale: number;
  wantJump: boolean;
  wantHoist: boolean;
}

/**
 * Obstacle-Aware Companion B AI:
 * - Follow hysteresis prevents nervous pacing when A stands still.
 * - Radial obstacle avoidance prevents Companion B from ever parking inside or pushing into checkpoint posts,
 *   arch pillars, windmill bases, or temple columns.
 * - Dual-probe chasm jump prediction + calm grounded anchor & hoist when A falls off a cliff.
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
      obstacles,
      dt,
    } = input;

    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);

    const dx = posA.x - posB.x;
    const dy = posA.y - posB.y;
    const dz = posA.z - posB.z;
    const horizDist = Math.hypot(dx, dz);
    const totalDist = Math.hypot(dx, dy, dz);

    // 1. ANCHOR & RESCUE MODE: Player A slipped off a chasm while B is solidly grounded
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

    // Queue intelligent follow-jump when Player A leaps across a chasm or upward
    const aSpeed = Math.hypot(velA.x, velA.z);
    if (aJustJumped && groundedB && (horizDist > 1.5 || aSpeed > 2.1) && this.delayedJumpTimer < 0) {
      this.delayedJumpTimer = 0.14;
    }

    let wantJump = false;
    if (this.delayedJumpTimer >= 0) {
      this.delayedJumpTimer -= dt;
      if (this.delayedJumpTimer <= 0 && groundedB && this.jumpCooldown <= 0) {
        if (dy > 0.32 || !groundMidAheadOfB || horizDist > 2.45) {
          wantJump = true;
          this.jumpCooldown = 0.42;
        }
      }
    }

    // Compute radial repulsion from nearby solid posts/pillars (lanterns, arches, columns)
    let repX = 0;
    let repZ = 0;
    let insideObstacleZone = false;
    for (const obs of obstacles) {
      if (Math.abs(posB.y - obs.y) > 3.6) continue;
      const ox = posB.x - obs.x;
      const oz = posB.z - obs.z;
      const distSq = ox * ox + oz * oz;
      const safeRad = obs.radius + 0.78;
      if (distSq < safeRad * safeRad && distSq > 1e-5) {
        const d = Math.sqrt(distSq);
        const push = (safeRad - d) / safeRad;
        repX += (ox / d) * push * 1.85;
        repZ += (oz / d) * push * 1.85;
        insideObstacleZone = true;
      }
    }

    // Hysteresis deadzone prevents jittery pacing (unless nudging clear of an obstacle post)
    if (this.isFollowing) {
      if (horizDist < 1.8 && Math.abs(dy) < 0.95 && !insideObstacleZone) {
        this.isFollowing = false;
      }
    } else if (horizDist > 2.3 || Math.abs(dy) > 1.15 || insideObstacleZone) {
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
    let rawDirX = horizDist > 1.55 ? dx * invHoriz : 0;
    let rawDirZ = horizDist > 1.55 ? dz * invHoriz : 0;

    // Blend obstacle repulsion cleanly around posts/pillars
    rawDirX += repX;
    rawDirZ += repZ;
    const rawLen = Math.hypot(rawDirX, rawDirZ);
    if (rawLen > 1e-4) {
      rawDirX /= rawLen;
      rawDirZ /= rawLen;
    }

    const dirBlend = 1 - Math.exp(-12 * dt);
    this.smoothDirX = THREE.MathUtils.lerp(this.smoothDirX, rawDirX, dirBlend);
    this.smoothDirZ = THREE.MathUtils.lerp(this.smoothDirZ, rawDirZ, dirBlend);
    const sLen = Math.hypot(this.smoothDirX, this.smoothDirZ) || 1;
    const dirX = this.smoothDirX / sLen;
    const dirZ = this.smoothDirZ / sLen;

    let speedScale = insideObstacleZone
      ? 0.65
      : THREE.MathUtils.clamp((horizDist - 1.55) / 1.9, 0.3, 1.0);
    if (totalDist > 3.75) {
      speedScale = 1.06;
    }

    // 2. LEDGE, GAP & STEP-CLIMB JUMPING
    if (groundedB && this.jumpCooldown <= 0) {
      const needClimbJump = dy > 0.72 && horizDist < 5.6;
      const needGapJump =
        (!groundNearAheadOfB || !groundMidAheadOfB) &&
        horizDist > 2.2 &&
        (dy > -1.35 || !groundedA);

      const horizSpeedB = Math.hypot(velB.x, velB.z);
      if (horizDist > 2.5 && horizSpeedB < 0.85 && !insideObstacleZone) {
        this.stuckTimer += dt;
      } else {
        this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2.5);
      }
      const needUnstuckJump = this.stuckTimer > 0.3;

      if (needClimbJump || needGapJump || needUnstuckJump) {
        wantJump = true;
        this.jumpCooldown = 0.44;
        this.stuckTimer = 0;
      }
    }

    if (!groundedB) {
      speedScale = horizDist > 0.85 ? 1.0 : 0.35;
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
