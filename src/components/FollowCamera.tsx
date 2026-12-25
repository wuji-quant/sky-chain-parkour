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

// 5-point bundled Spring Arm rays (center + 4 lateral padding probes) prevent clipping into thin pillars/arches
const SPRING_ARM_OFFSETS: [number, number][] = [
  [0, 0],
  [0.28, 0],
  [-0.28, 0],
  [0, 0.24],
  [0, -0.24],
];

/**
 * FPS-Grade Pointer Lock Third-Person Camera with Rapier Spring Arm Anti-Clipping Raycast.
 * - Single click on canvas enters Pointer Lock immediately for silky 360-deg mouse look.
 * - ESC releases Pointer Lock and opens the minimal Pause/Settings menu.
 * - Mouse wheel smoothly adjusts follow distance (4.5m .. 14.5m).
 * - Multi-ray Spring Arm pulls camera inward instantly whenever pillars, arches, or cliff walls obstruct sight.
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
            maybePromise.catch(() => {
              // Ignore rejection when user cancels rapidly
            });
          }
        } catch {
          // Headless environments may not allow pointer lock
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
      // Guard against occasional large browser spike frames on initial lock
      const mx = THREE.MathUtils.clamp(e.movementX, -140, 140);
      const my = THREE.MathUtils.clamp(e.movementY, -140, 140);

      runtimeRef.cameraYaw -= mx * sens;
      runtimeRef.cameraPitch = THREE.MathUtils.clamp(
        runtimeRef.cameraPitch + my * sens,
        -0.36,
        1.14
      );
    };

    const onWheel = (e: WheelEvent) => {
      const next = THREE.MathUtils.clamp(runtimeRef.cameraDistance + e.deltaY * 0.0055, 4.5, 14.5);
      useGameStore.getState().setCameraDistance(next);
    };

    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === dom;
      useGameStore.getState().setPointerLocked(locked);
    };

    // Custom event dispatched by HUD "继续游戏" button to re-enter Pointer Lock cleanly
    const onResumeLockEvent = () => {
      requestLock();
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    dom.addEventListener('wheel', onWheel, { passive: true });
    dom.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('skychain:lock-pointer', onResumeLockEvent);

    return () => {
      dom.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('skychain:lock-pointer', onResumeLockEvent);
    };
  }, [gl]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    // Shoulder-height weighted pivot (primary on Player A, gentle framing of Companion B)
    _pivot.set(
      runtimeRef.posA.x * 0.8 + runtimeRef.posB.x * 0.2,
      runtimeRef.posA.y * 0.84 + runtimeRef.posB.y * 0.16 + 0.92,
      runtimeRef.posA.z * 0.8 + runtimeRef.posB.z * 0.2
    );

    const yaw = runtimeRef.cameraYaw;
    const pitch = runtimeRef.cameraPitch;
    const targetDist = runtimeRef.cameraDistance;

    // Unit vector pointing from pivot toward camera
    const cosPitch = Math.cos(pitch);
    _armDir.set(Math.sin(yaw) * cosPitch, Math.sin(pitch), Math.cos(yaw) * cosPitch).normalize();

    // Compute camera basis vectors for padded multi-ray Spring Arm probe
    _camRight.crossVectors(_worldUp, _armDir).normalize();
    if (_camRight.lengthSq() < 1e-4) _camRight.set(1, 0, 0);
    _camUp.crossVectors(_armDir, _camRight).normalize();

    // Spring Arm Collision Raycast against all non-player Rapier colliders
    let minSafeDist = targetDist;
    const maxRayLen = targetDist + 0.5;
    const rayDirObj = { x: _armDir.x, y: _armDir.y, z: _armDir.z };
    const bodyA = runtimeRef.bodyA;
    const bodyB = runtimeRef.bodyB;

    for (let i = 0; i < SPRING_ARM_OFFSETS.length; i++) {
      const [ox, oy] = SPRING_ARM_OFFSETS[i];
      _rayOrigin
        .copy(_pivot)
        .addScaledVector(_camRight, ox)
        .addScaledVector(_camUp, oy);

      const ray = new rapier.Ray({ x: _rayOrigin.x, y: _rayOrigin.y, z: _rayOrigin.z }, rayDirObj);
      const hit = world.castRay(
        ray,
        maxRayLen,
        true,
        undefined,
        undefined,
        undefined,
        bodyA ?? undefined,
        (collider) => {
          const parent = collider.parent();
          if (bodyA && parent && parent.handle === bodyA.handle) return false;
          if (bodyB && parent && parent.handle === bodyB.handle) return false;
          return !collider.isSensor();
        }
      );

      if (hit && hit.timeOfImpact > 0.2) {
        const candidate = Math.max(1.65, hit.timeOfImpact - 0.45);
        if (candidate < minSafeDist) {
          minSafeDist = candidate;
        }
      }
    }

    // Fast pull-in on obstruction (zero interior clipping!), velvety ease-out when clear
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
      const posAlpha = 1 - Math.exp(-16.0 * dt);
      const lookAlpha = 1 - Math.exp(-18.0 * dt);
      camera.position.lerp(_desiredPos, posAlpha);
      _currentLook.lerp(_pivot, lookAlpha);
    }

    camera.lookAt(_currentLook);
  });

  return null;
}
