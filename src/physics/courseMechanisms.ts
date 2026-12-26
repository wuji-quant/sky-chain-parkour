import * as THREE from 'three';

export interface BoostRampVolume {
  id: string;
  center: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  normal: THREE.Vector3;
  halfWidth: number;
  halfLen: number;
  speedMult: number;
  launchBonusVy: number;
}

/**
 * Banked Sky-Slide segment volume (`弧形倾斜云道 / 竞速滑道`)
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

export const courseMechanismsRef = {
  boostRamps: new Map<string, BoostRampVolume>(),
  skySlideSegments: new Map<string, BankedSkySlideSegmentVolume>(),
};

export interface BoostRampSample {
  active: boolean;
  speedMult: number;
  launchBonusVy: number;
  dirX: number;
  dirZ: number;
  isSkySlide?: boolean;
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
