import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import * as THREE from 'three';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { soundEngine } from '../audio/soundEngine';

const _pivot = new THREE.Vector3();
const _armDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _rayOrigin = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _currentLook = new THREE.Vector3(0, 2.2, 0);

const SPRING_ARM_OFFSETS: [number, number][] = [
  [0, 0],
  [0.28, 0],
  [-0.28, 0],
  [0, 0.24],
  [0, -0.24],
];

/**
 * FPS-Grade Pointer Lock Third-Person Camera with 5-Ray Spring Arm Anti-Clipping
 * supporting dynamic 1..4 chained party framing.
 */
export function FollowCamera() {
  const { camera, gl } = useThree();
  const { rapier, world } = useRapier();
  const initializedRef = useRef(false);
  const currentArmDistRef = useRef(runtimeRef.cameraDistance);

  useEffect(() => {
    const dom = gl.domElement;

    const requestLock = () => {
      soundEngine.unlock();
      if (document.pointerLockElement !== dom) {
        try {
          const maybePromise = dom.requestPointerLock?.() as unknown as Promise<void> | undefined;
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        } catch {
          // ignore
        }
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) {
        requestLock();
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== dom) return;
      const sens = 0.0024 * runtimeRef.mouseSensitivity;
      const mx = THREE.MathUtils.clamp(e.movementX, -140, 140);
      const my = THREE.MathUtils.clamp(e.movementY, -140, 140);

      runtimeRef.cameraYaw -= mx * sens;
      runtimeRef.cameraPitch = THREE.MathUtils.clamp(runtimeRef.cameraPitch + my * sens, -0.36, 1.14);
    };

    const onWheel = (e: WheelEvent) => {
      const next = THREE.MathUtils.clamp(runtimeRef.cameraDistance + e.deltaY * 0.0055, 4.5, 14.5);
      useGameStore.getState().setCameraDistance(next);
    };

    const onPointerLockChange = () => {
      useGameStore.getState().setPointerLocked(document.pointerLockElement === dom);
    };

    const onResumeLockEvent = () => requestLock();
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('wheel', onWheel, { passive: true });
    dom.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('skychain:lock-pointer', onResumeLockEvent);

    return () => {
      dom.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('skychain:lock-pointer', onResumeLockEvent);
    };
  }, [gl]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const n = runtimeRef.partySize;
    const leadIdx = Math.min(runtimeRef.activeLeadIndex, n - 1);
    const lead = runtimeRef.party[leadIdx];

    // Weight 82% on lead character, 18% smoothly averaged across teammates
    let avgX = lead.pos.x;
    let avgY = lead.pos.y;
    let avgZ = lead.pos.z;
    if (n > 1) {
      let sx = 0, sy = 0, sz = 0;
      for (let i = 0; i < n; i++) {
        sx += runtimeRef.party[i].pos.x;
        sy += runtimeRef.party[i].pos.y;
        sz += runtimeRef.party[i].pos.z;
      }
      avgX = lead.pos.x * 0.82 + (sx / n) * 0.18;
      avgY = lead.pos.y * 0.85 + (sy / n) * 0.15;
      avgZ = lead.pos.z * 0.82 + (sz / n) * 0.18;
    }

    _pivot.set(avgX, avgY + 0.92, avgZ);

    const yaw = runtimeRef.cameraYaw;
    const pitch = runtimeRef.cameraPitch;
    const targetDist = runtimeRef.cameraDistance;

    const cosPitch = Math.cos(pitch);
    _armDir.set(Math.sin(yaw) * cosPitch, Math.sin(pitch), Math.cos(yaw) * cosPitch).normalize();

    _camRight.crossVectors(_worldUp, _armDir).normalize();
    if (_camRight.lengthSq() < 1e-4) _camRight.set(1, 0, 0);
    _camUp.crossVectors(_armDir, _camRight).normalize();

    // Exclude ALL active party rigidbodies from Spring Arm collision probe
    const partyHandles = new Set<number>();
    for (let i = 0; i < n; i++) {
      const b = runtimeRef.party[i].body;
      if (b) partyHandles.add(b.handle);
    }

    let minSafeDist = targetDist;
    const maxRayLen = targetDist + 0.5;
    const rayDirObj = { x: _armDir.x, y: _armDir.y, z: _armDir.z };

    for (let i = 0; i < SPRING_ARM_OFFSETS.length; i++) {
      const [ox, oy] = SPRING_ARM_OFFSETS[i];
      _rayOrigin.copy(_pivot).addScaledVector(_camRight, ox).addScaledVector(_camUp, oy);

      const ray = new rapier.Ray({ x: _rayOrigin.x, y: _rayOrigin.y, z: _rayOrigin.z }, rayDirObj);
      const hit = world.castRay(
        ray,
        maxRayLen,
        true,
        undefined,
        undefined,
        undefined,
        lead.body ?? undefined,
        (collider) => {
          const parent = collider.parent();
          if (parent && partyHandles.has(parent.handle)) return false;
          return !collider.isSensor();
        }
      );

      if (hit && hit.timeOfImpact > 0.2) {
        const candidate = Math.max(1.65, hit.timeOfImpact - 0.45);
        if (candidate < minSafeDist) minSafeDist = candidate;
      }
    }

    const armRate = minSafeDist < currentArmDistRef.current ? 28.0 : 7.0;
    currentArmDistRef.current = THREE.MathUtils.lerp(
      currentArmDistRef.current,
      minSafeDist,
      1 - Math.exp(-armRate * dt)
    );

    _desiredPos.copy(_pivot).addScaledVector(_armDir, currentArmDistRef.current);

    if (!initializedRef.current || camera.position.distanceTo(_desiredPos) > 28) {
      camera.position.copy(_desiredPos);
      _currentLook.copy(_pivot);
      initializedRef.current = true;
    } else {
      camera.position.lerp(_desiredPos, 1 - Math.exp(-16.0 * dt));
      _currentLook.lerp(_pivot, 1 - Math.exp(-18.0 * dt));
    }

    camera.lookAt(_currentLook);
  });

  return null;
}
