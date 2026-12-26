import * as THREE from 'three';

export interface BoostRampVolume {
  id: string;
  /** World-space center of the ramp deck top surface */
  center: THREE.Vector3;
  /** Unit vector pointing uphill along the ramp */
  forward: THREE.Vector3;
  /** Unit right vector perpendicular to forward */
  right: THREE.Vector3;
  /** Unit upward surface normal of the tilted deck */
  normal: THREE.Vector3;
  halfWidth: number;
  halfLen: number;
  speedMult: number;
  launchBonusVy: number;
}

export interface WindCannonVolume {
  id: string;
  /** Center of the hollow cannon intake ring */
  origin: THREE.Vector3;
  /** Unit 3D launch direction vector (can aim diagonally upward + horizontally!) */
  dir: THREE.Vector3;
  /** Active jet corridor length (m) */
  length: number;
  /** Capture cylinder radius (m) */
  radius: number;
  /** Target flight velocity along `dir` (m/s) */
  targetSpeed: number;
  /** Acceleration toward target jet velocity (m/s^2) */
  accel: number;
}

/**
 * v10 Mechanic #1: Banked Sky-Slide segment volume (`弧形倾斜云道 / 竞速滑道`)
 * Curves smoothly along a dragon-path arc with lateral banking & silky forward boost!
 */
export interface BankedSkySlideSegmentVolume {
  id: string;
  center: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  normal: THREE.Vector3;
  halfWidth: number;
  halfLen: number;
  speedMult: number;
  launchBonusVy: number;
  isExitLip: boolean;
}

/**
 * v10 Mechanic #2: Sky Boost Ring Chain trigger (`串联空中风环加速隧道`)
 * Passing through the luminous gilded halo ring fires a smooth dragon-arc launch vector!
 */
export interface SkyBoostRingVolume {
  id: string;
  chainIndex: number;
  center: THREE.Vector3;
  /** Unit forward direction through the ring */
  dir: THREE.Vector3;
  radius: number;
  /** Exact 3D impulse velocity applied upon entering ring aperture */
  launchVel: THREE.Vector3;
  /** Per-player trigger cooldown map (timestamp in sec) to avoid double-triggering */
  lastTriggered: number[];
}

/**
 * v10 Mechanic #4: Directional Lotus Launch Pad (`定向弹射莲台 / 风压发射台`)
 * Stepping onto the glowing lotus core propels players along a wide parabolic cloud-valley arc!
 */
export interface DirectionalLaunchPadVolume {
  id: string;
  center: THREE.Vector3;
  radius: number;
  launchVel: THREE.Vector3;
  lastLaunchTime: number;
  lastTriggeredByPlayer: number[];
}

export const courseMechanismsRef = {
  boostRamps: new Map<string, BoostRampVolume>(),
  windCannons: new Map<string, WindCannonVolume>(),
  skySlideSegments: new Map<string, BankedSkySlideSegmentVolume>(),
  boostRings: new Map<string, SkyBoostRingVolume>(),
  launchPads: new Map<string, DirectionalLaunchPadVolume>(),
};

export interface BoostRampSample {
  active: boolean;
  speedMult: number;
  launchBonusVy: number;
  dirX: number;
  dirZ: number;
  isSkySlide?: boolean;
}

export interface WindCannonSample {
  active: boolean;
  targetVx: number;
  targetVy: number;
  targetVz: number;
  pullX: number;
  pullY: number;
  pullZ: number;
  accel: number;
}

export function sampleBoostRamp(
  pos: THREE.Vector3,
  footOffset: number,
  out: BoostRampSample
): boolean {
  out.active = false;
  out.speedMult = 1.0;
  out.launchBonusVy = 0;
  out.dirX = 0;
  out.dirZ = 0;
  out.isSkySlide = false;

  const fx = pos.x;
  const fy = pos.y - footOffset;
  const fz = pos.z;

  // Check Banked Sky-Slide segments first (higher flow speed & silky curve alignment)
  for (const seg of courseMechanismsRef.skySlideSegments.values()) {
    const dx = fx - seg.center.x;
    const dy = fy - seg.center.y;
    const dz = fz - seg.center.z;

    const along = dx * seg.forward.x + dy * seg.forward.y + dz * seg.forward.z;
    if (Math.abs(along) > seg.halfLen + 0.55) continue;

    const side = dx * seg.right.x + dy * seg.right.y + dz * seg.right.z;
    if (Math.abs(side) > seg.halfWidth + 0.42) continue;

    const above = dx * seg.normal.x + dy * seg.normal.y + dz * seg.normal.z;
    if (above >= -0.65 && above <= 0.85) {
      out.active = true;
      out.speedMult = seg.speedMult;
      out.launchBonusVy = seg.isExitLip ? seg.launchBonusVy : seg.launchBonusVy * 0.55;
      out.dirX = seg.forward.x;
      out.dirZ = seg.forward.z;
      out.isSkySlide = true;
      return true;
    }
  }

  for (const ramp of courseMechanismsRef.boostRamps.values()) {
    const dx = fx - ramp.center.x;
    const dy = fy - ramp.center.y;
    const dz = fz - ramp.center.z;

    const along = dx * ramp.forward.x + dy * ramp.forward.y + dz * ramp.forward.z;
    if (Math.abs(along) > ramp.halfLen + 0.45) continue;

    const side = dx * ramp.right.x + dy * ramp.right.y + dz * ramp.right.z;
    if (Math.abs(side) > ramp.halfWidth + 0.35) continue;

    const above = dx * ramp.normal.x + dy * ramp.normal.y + dz * ramp.normal.z;
    if (above >= -0.55 && above <= 0.8) {
      out.active = true;
      out.speedMult = ramp.speedMult;
      out.launchBonusVy = ramp.launchBonusVy;
      out.dirX = ramp.forward.x;
      out.dirZ = ramp.forward.z;
      return true;
    }
  }
  return false;
}

export function sampleWindCannon(pos: THREE.Vector3, out: WindCannonSample): boolean {
  out.active = false;
  for (const wc of courseMechanismsRef.windCannons.values()) {
    const dx = pos.x - wc.origin.x;
    const dy = pos.y - wc.origin.y;
    const dz = pos.z - wc.origin.z;

    const along = dx * wc.dir.x + dy * wc.dir.y + dz * wc.dir.z;
    if (along < -0.9 || along > wc.length + 1.0) continue;

    const px = dx - wc.dir.x * along;
    const py = dy - wc.dir.y * along;
    const pz = dz - wc.dir.z * along;
    const radSq = px * px + py * py + pz * pz;
    if (radSq <= wc.radius * wc.radius) {
      out.active = true;
      out.targetVx = wc.dir.x * wc.targetSpeed;
      out.targetVy = wc.dir.y * wc.targetSpeed;
      out.targetVz = wc.dir.z * wc.targetSpeed;
      out.pullX = -px * 3.8;
      out.pullY = -py * 3.8;
      out.pullZ = -pz * 3.8;
      out.accel = wc.accel;
      return true;
    }
  }
  return false;
}

/**
 * Checks if player `playerIdx` entered a suspended Sky Boost Ring halo.
 * Applies smooth deterministic dragon-arc velocity directly to `vel` & returns triggered chain index (or -1).
 */
export function checkSkyBoostRing(
  playerIdx: number,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  nowSec: number
): { hit: boolean; chainIndex: number; ringPos?: THREE.Vector3 } {
  for (const ring of courseMechanismsRef.boostRings.values()) {
    const lastT = ring.lastTriggered[playerIdx] ?? -10;
    if (nowSec - lastT < 0.42) continue;

    const dx = pos.x - ring.center.x;
    const dy = pos.y - ring.center.y;
    const dz = pos.z - ring.center.z;
    const along = dx * ring.dir.x + dy * ring.dir.y + dz * ring.dir.z;
    if (Math.abs(along) > 1.55) continue;

    const rx = dx - ring.dir.x * along;
    const ry = dy - ring.dir.y * along;
    const rz = dz - ring.dir.z * along;
    const radSq = rx * rx + ry * ry + rz * rz;
    const captureR = ring.radius + 0.35;
    if (radSq <= captureR * captureR) {
      ring.lastTriggered[playerIdx] = nowSec;
      vel.copy(ring.launchVel);
      return { hit: true, chainIndex: ring.chainIndex, ringPos: ring.center };
    }
  }
  return { hit: false, chainIndex: -1 };
}

/**
 * Checks if player `playerIdx` stepped onto a Directional Lotus Launch Pad.
 * Fires an exact parabolic flight vector aimed across the cloud valley!
 */
export function checkDirectionalLaunchPad(
  playerIdx: number,
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  footOffset: number,
  nowSec: number
): { hit: boolean; padPos?: THREE.Vector3 } {
  const footY = pos.y - footOffset;
  for (const pad of courseMechanismsRef.launchPads.values()) {
    const lastT = pad.lastTriggeredByPlayer[playerIdx] ?? -10;
    if (nowSec - lastT < 0.45) continue;

    const dx = pos.x - pad.center.x;
    const dz = pos.z - pad.center.z;
    const dy = footY - pad.center.y;
    const captureR = pad.radius + 0.25;
    if (dx * dx + dz * dz <= captureR * captureR && dy >= -0.6 && dy <= 1.05 && vel.y <= 5.0) {
      pad.lastTriggeredByPlayer[playerIdx] = nowSec;
      pad.lastLaunchTime = nowSec;
      vel.copy(pad.launchVel);
      return { hit: true, padPos: pad.center };
    }
  }
  return { hit: false };
}
