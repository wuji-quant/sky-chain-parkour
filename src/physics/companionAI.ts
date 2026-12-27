import * as THREE from 'three';
import type { ObstaclePostRuntime } from '../store/gameStore';

export interface CompanionAIInput {
  selfIndex: number;
  leaderPos: THREE.Vector3;
  leaderVel: THREE.Vector3;
  leaderGrounded: boolean;
  leaderJustJumped: boolean;
  selfPos: THREE.Vector3;
  selfVel: THREE.Vector3;
  selfGrounded: boolean;
  groundNearAhead: boolean;
  groundMidAhead: boolean;
  anyNeighborDangling: boolean;
  siblings: { id: number; pos: THREE.Vector3 }[];
  obstacles: Iterable<ObstaclePostRuntime>;
  dt: number;
}

export interface CompanionAIOutput {
  moveDirX: number;
  moveDirZ: number;
  speedScale: number;
  wantJump: boolean;
  wantWinch: boolean;
}

/**
 * Multi-Member Queued AI Companion:
 * - Follows upstream teammate cleanly in queue formation (0 <- 1 <- 2 <- 3).
 * - Radial avoidance against BOTH solid posts/pillars AND sibling party members (prevents stacking).
 * - Dual-probe chasm jumping + calm grounded anchor & active winch assist when a neighbor dangles.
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
      selfIndex,
      leaderPos,
      leaderVel,
      leaderGrounded,
      leaderJustJumped,
      selfPos,
      selfVel,
      selfGrounded,
      groundNearAhead,
      groundMidAhead,
      anyNeighborDangling,
      siblings,
      obstacles,
      dt,
    } = input;

    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);

    const dx = leaderPos.x - selfPos.x;
    const dy = leaderPos.y - selfPos.y;
    const dz = leaderPos.z - selfPos.z;
    const horizDist = Math.hypot(dx, dz);
    const totalDist = Math.hypot(dx, dy, dz);

    // 1. RESCUE & BRACED ANCHOR: Stay rock-steady & help winch if adjacent leader or neighbor fell!
    if (selfGrounded && ((!leaderGrounded && dy < -1.1) || anyNeighborDangling)) {
      this.delayedJumpTimer = -1;
      this.isFollowing = false;
      return {
        moveDirX: 0,
        moveDirZ: 0,
        speedScale: 0,
        wantJump: false,
        wantWinch: totalDist > 2.4 || anyNeighborDangling,
      };
    }

    // Queue staggered jump when leader leaps forward across a gap or climbs up
    const leaderSpeed = Math.hypot(leaderVel.x, leaderVel.z);
    if (leaderJustJumped && selfGrounded && (horizDist > 1.45 || leaderSpeed > 2.0) && this.delayedJumpTimer < 0) {
      this.delayedJumpTimer = 0.13 + (selfIndex % 2) * 0.04;
    }

    let wantJump = false;
    if (this.delayedJumpTimer >= 0) {
      this.delayedJumpTimer -= dt;
      if (this.delayedJumpTimer <= 0 && selfGrounded && this.jumpCooldown <= 0) {
        if (dy > 0.3 || !groundMidAhead || horizDist > 2.35) {
          wantJump = true;
          this.jumpCooldown = 0.42;
        }
      }
    }

    // Radial repulsion from solid obstacle posts (lanterns, arch pillars)
    let repX = 0;
    let repZ = 0;
    let needsNudge = false;
    for (const obs of obstacles) {
      if (Math.abs(selfPos.y - obs.y) > 3.6) continue;
      const ox = selfPos.x - obs.x;
      const oz = selfPos.z - obs.z;
      const distSq = ox * ox + oz * oz;
      const safeRad = obs.radius + 0.78;
      if (distSq < safeRad * safeRad && distSq > 1e-5) {
        const d = Math.sqrt(distSq);
        const push = (safeRad - d) / safeRad;
        repX += (ox / d) * push * 1.9;
        repZ += (oz / d) * push * 1.9;
        needsNudge = true;
      }
    }

    // Gentle anti-crowding repulsion from other squad members so 3-4 players never clump into one spot
    for (const sib of siblings) {
      if (sib.id === selfIndex) continue;
      if (Math.abs(selfPos.y - sib.pos.y) > 1.6) continue;
      const sx = selfPos.x - sib.pos.x;
      const sz = selfPos.z - sib.pos.z;
      const distSq = sx * sx + sz * sz;
      const minComfort = 1.25;
      if (distSq < minComfort * minComfort && distSq > 1e-5) {
        const d = Math.sqrt(distSq);
        const push = (minComfort - d) / minComfort;
        repX += (sx / d) * push * 1.25;
        repZ += (sz / d) * push * 1.25;
        needsNudge = true;
      }
    }

    // Hysteresis deadzone prevents nervous jittering when standing on compact v12 pillars
    if (this.isFollowing) {
      if (horizDist < 1.35 && Math.abs(dy) < 0.9 && !needsNudge) {
        this.isFollowing = false;
      }
    } else if (horizDist > 1.95 || Math.abs(dy) > 1.1 || needsNudge) {
      this.isFollowing = true;
    }

    if (!this.isFollowing && selfGrounded) {
      this.stuckTimer = 0;
      return {
        moveDirX: 0,
        moveDirZ: 0,
        speedScale: 0,
        wantJump: false,
        wantWinch: false,
      };
    }

    const invHoriz = horizDist > 1e-4 ? 1 / horizDist : 0;
    let rawDirX = horizDist > 1.45 ? dx * invHoriz : 0;
    let rawDirZ = horizDist > 1.45 ? dz * invHoriz : 0;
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

    let speedScale = needsNudge
      ? 0.62
      : THREE.MathUtils.clamp((horizDist - 1.45) / 1.85, 0.3, 1.0);
    if (totalDist > 3.65) {
      speedScale = 1.08;
    }

    // 2. LEDGE, GAP & CLIMB JUMPING
    if (selfGrounded && this.jumpCooldown <= 0) {
      const needClimbJump = dy > 0.72 && horizDist < 6.4;
      const needGapJump =
        (!groundNearAhead || !groundMidAhead) &&
        horizDist > 2.0 &&
        (dy > -1.35 || !leaderGrounded);

      const horizSpeedSelf = Math.hypot(selfVel.x, selfVel.z);
      if (horizDist > 2.3 && horizSpeedSelf < 0.85 && !needsNudge) {
        this.stuckTimer += dt;
      } else {
        this.stuckTimer = Math.max(0, this.stuckTimer - dt * 2.5);
      }
      const needUnstuckJump = this.stuckTimer > 0.28;

      if (needClimbJump || needGapJump || needUnstuckJump) {
        wantJump = true;
        this.jumpCooldown = 0.42;
        this.stuckTimer = 0;
      }
    }

    if (!selfGrounded) {
      speedScale = horizDist > 0.8 ? 1.0 : 0.35;
    }

    return {
      moveDirX: dirX,
      moveDirZ: dirZ,
      speedScale,
      wantJump,
      wantWinch: false,
    };
  }
}
