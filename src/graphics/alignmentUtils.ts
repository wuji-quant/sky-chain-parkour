import * as THREE from 'three';

export type SurfaceAlignMode = 'sit-on-top' | 'hang-below';

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

/**
 * Unified Box3 grounding alignment helper.
 * Computes the true world-space bounding box of any loaded GLB or composite Group
 * and snaps its vertical anchor cleanly with 0.000m precision:
 *  - 'sit-on-top':  min.y == targetY (flush on platform top — zero floating, zero sinking)
 *  - 'hang-below':  max.y == targetY (strictly beneath platform surface — zero floor protrusion)
 * Also centers X and Z around 0 in local space when `centerXZ` is true.
 */
export function alignObjectToSurface(
  obj: THREE.Object3D,
  targetY: number,
  mode: SurfaceAlignMode = 'sit-on-top',
  centerXZ = true
): { size: THREE.Vector3; box: THREE.Box3 } {
  obj.updateMatrixWorld(true);
  _box.setFromObject(obj);
  _box.getSize(_size);
  _box.getCenter(_center);

  if (centerXZ) {
    obj.position.x -= _center.x;
    obj.position.z -= _center.z;
  }

  if (mode === 'sit-on-top') {
    obj.position.y += targetY - _box.min.y;
  } else {
    obj.position.y += targetY - _box.max.y;
  }

  obj.updateMatrixWorld(true);
  _box.setFromObject(obj);
  return { size: _size.clone(), box: _box.clone() };
}

export interface BridgePlacement {
  mid: [number, number, number];
  quat: THREE.Quaternion;
  slopeLen: number;
  horizLen: number;
  pitchRad: number;
  yawRad: number;
}

/**
 * Computes flush ramp/bridge geometry between exact surface coordinates `start` and `end`,
 * optionally trimming `inset` meters at both ends so ramp corners never stab into adjoining island decks.
 */
export function computeFlushBridgePlacement(
  start: [number, number, number],
  end: [number, number, number],
  inset = 0.08
): BridgePlacement {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const dz = end[2] - start[2];
  const rawHoriz = Math.hypot(dx, dz) || 1e-4;
  const rawSlope = Math.hypot(rawHoriz, dy);
  const trimT = Math.min(0.15, inset / Math.max(rawSlope, 1));

  const sx = start[0] + dx * trimT;
  const sy = start[1] + dy * trimT;
  const sz = start[2] + dz * trimT;
  const ex = end[0] - dx * trimT;
  const ey = end[1] - dy * trimT;
  const ez = end[2] - dz * trimT;

  const ndx = ex - sx;
  const ndy = ey - sy;
  const ndz = ez - sz;
  const horizLen = Math.hypot(ndx, ndz);
  const slopeLen = Math.hypot(horizLen, ndy);

  const mid: [number, number, number] = [(sx + ex) * 0.5, (sy + ey) * 0.5, (sz + ez) * 0.5];
  const yawRad = Math.atan2(ndx, ndz);
  const pitchRad = -Math.atan2(ndy, horizLen);
  const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitchRad, yawRad, 0, 'YXZ'));

  return { mid, quat, slopeLen, horizLen, pitchRad, yawRad };
}
