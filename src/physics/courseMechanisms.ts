import * as THREE from 'three';

export interface BoostRampRuntime {
  id: string;
  /** Center of ramp top surface */
  center: THREE.Vector3;
  /** Unit forward vector along the uphill ramp slope */
  forward: THREE.Vector3;
  /** Unit horizontal right vector perpendicular to ramp */
  right: THREE.Vector3;
  /** Unit surface normal pointing out of ramp deck */
  normal: THREE.Vector3;
  halfWidth: number;
  halfLen: number;
  speedMult: number;
  launchBonusVy: number;
}

export interface WindCannonRuntime {
  id: string;
  /** World origin of the hollow wind-cannon nozzle ring */
  origin: THREE.Vector3;
  /** Unit 3D jet direction vector */
  dir: THREE.Vector3;
  /** Total active jet corridor length */
  length: number;
  /** Active capture tube radius */
  radius: number;
  /** Target jet speed along `dir` (m/s) */
  targetSpeed: number;
  /** Acceleration toward jet vector (m/s^2) */
  accel: number;
}

/**
 * Standalone zero-allocation runtime volume registry for v8 non-circular mechanisms
 * (Boost Ramps & 3D Directional Wind Cannons).
 * Kept separate from `gameStore.ts` so server multiplayer store code stays 100% untouched!
 */
export const courseMechanismsRef = {
  boostRamps: new Map<string, BoostRampRuntime>(),
  windCannons: new Map<string, WindCannonRuntime>(),
};

export interface BoostRampSample {
  active: boolean;
  speedMult: number;
  launchBonusVy: number;
  dirX: number;
  dirZ: number;
}

/**
 * Checks whether a player at `pos` (center of capsule) is currently on/just above a Rune Boost Ramp.
 */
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

  const fx = pos.x;
  const fy = pos.y - footOffset;
  const fz = pos.z;

  for (const r of courseMechanismsRef.boostRamps.values()) {
    const dx = fx - r.center.x;
    const dy = fy - r.center.y;
    const dz = fz - r.center.z;

    const along = dx * r.forward.x + dy * r.forward.y + dz * r.forward.z;
    if (Math.abs(along) > r.halfLen + 0.45) continue;

    const across = dx * r.right.x + dy * r.right.y + dz * r.right.z;
    if (Math.abs(across) > r.halfWidth + 0.35) continue;

    const heightAbove = dx * r.normal.x + dy * r.normal.y + dz * r.normal.z;
    if (heightAbove < -0.55 || heightAbove > 1.15) continue;

    const hLen = Math.hypot(r.forward.x, r.forward.z) || 1;
    out.active = true;
    out.speedMult = r.speedMult;
    out.launchBonusVy = r.launchBonusVy;
    out.dirX = r.forward.x / hLen;
    out.dirZ = r.forward.z / hLen;
    return true;
  }

  return false;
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

/**
 * Checks whether a player is inside a 3D Directional Wind Cannon jet stream.
 * Provides both jet velocity target along `dir` and gentle centering pull toward the jet axis
 * so diagonal sky-launches feel ultra-clean, predictable, and never drift off-target!
 */
export function sampleWindCannon(pos: THREE.Vector3, out: WindCannonSample): boolean {
  out.active = false;

  for (const wc of courseMechanismsRef.windCannons.values()) {
    const dx = pos.x - wc.origin.x;
    const dy = pos.y - wc.origin.y;
    const dz = pos.z - wc.origin.z;

    const proj = dx * wc.dir.x + dy * wc.dir.y + dz * wc.dir.z;
    if (proj < -1.1 || proj > wc.length) continue;

    // Perpendicular offset from jet centerline
    const px = dx - wc.dir.x * proj;
    const py = dy - wc.dir.y * proj;
    const pz = dz - wc.dir.z * proj;
    const radialSq = px * px + py * py + pz * pz;
    if (radialSq > wc.radius * wc.radius) continue;

    out.active = true;
    out.targetVx = wc.dir.x * wc.targetSpeed;
    out.targetVy = wc.dir.y * wc.targetSpeed;
    out.targetVz = wc.dir.z * wc.targetSpeed;
    // Gentle centering correction keeps players flying smoothly down the glowing wind stream!
    out.pullX = -px * 3.8;
    out.pullY = -py * 3.8;
    out.pullZ = -pz * 3.8;
    out.accel = wc.accel;
    return true;
  }

  return false;
}
