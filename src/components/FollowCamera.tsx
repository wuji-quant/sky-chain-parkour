import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { PHYSICS } from '../physics/constants';
import { soundEngine } from '../audio/soundEngine';
import { getGamepadState } from '../input/gamepadManager';
import { setActiveInputDevice } from '../input/inputState';
import { consumeTouchCameraDelta } from '../input/touchState';

// Zero-GC module-level scratch pool
const _touchDelta = { yaw: 0, pitch: 0 };
const _pivot = new THREE.Vector3();
const _armDir = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _currentLook = new THREE.Vector3(0, 2.2, 0);
const _partyHandles = new Set<number>();
const _shapeOrigin = { x: 0, y: 0, z: 0 };
const _shapeVel = { x: 0, y: 0, z: 0 };
const _identityRot = { x: 0, y: 0, z: 0, w: 1 };

const CAMERA_SPHERE_RADIUS = 0.34;

function filterCameraObstacle(collider: { parent: () => { handle: number } | null; isSensor: () => boolean }) {
  const parent = collider.parent();
  if (parent && _partyHandles.has(parent.handle)) return false;
  return !collider.isSensor();
}

/**
 * FPS-Grade Pointer Lock Third-Person Camera with TRUE Rapier SphereCast (`world.castShape`) Anti-Clipping!
 * - Sweeps a 0.34m solid safety sphere from player pivot out along the camera boom every frame.
 * - Catches thin bridge posts, pagoda eaves, stone arch lintels, tree trunks & oblique cliff edges
 *   smoothly so the camera lens (near = 0.12) NEVER penetrates a single mesh!
 * - Zero heap allocations inside useFrame.
 */
export function FollowCamera() {
  const { camera, gl } = useThree();
  const { rapier, world } = useRapier();
  const initializedRef = useRef(false);
  const currentArmDistRef = useRef(runtimeRef.cameraDistance);
  const sphereShapeRef = useRef<RAPIER.Ball | null>(null);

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

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (e.button === 0) {
        setActiveInputDevice('kbm');
        requestLock();
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement !== dom) return;
      setActiveInputDevice('kbm');
      const sens = 0.0024 * runtimeRef.mouseSensitivity;
      const mx = THREE.MathUtils.clamp(e.movementX, -140, 140);
      const my = THREE.MathUtils.clamp(e.movementY, -140, 140);

      runtimeRef.cameraYaw -= mx * sens;
      runtimeRef.cameraPitch = THREE.MathUtils.clamp(runtimeRef.cameraPitch + my * sens, -0.36, 1.14);
    };

    const onWheel = (e: WheelEvent) => {
      setActiveInputDevice('kbm');
      const next = THREE.MathUtils.clamp(runtimeRef.cameraDistance + e.deltaY * 0.0055, 4.5, 14.5);
      useGameStore.getState().setCameraDistance(next);
    };

    const onPointerLockChange = () => {
      useGameStore.getState().setPointerLocked(document.pointerLockElement === dom);
    };

    const onResumeLockEvent = () => requestLock();
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('wheel', onWheel, { passive: true });
    dom.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('skychain:lock-pointer', onResumeLockEvent);

    return () => {
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('skychain:lock-pointer', onResumeLockEvent);
    };
  }, [gl]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    // Apply Gamepad right-stick orbit & Touch right-zone drag (zero deadzone on touch!)
    const paused = useGameStore.getState().pauseMenuOpen;
    if (!paused) {
      const gp = getGamepadState();
      if (gp.lookYawRate !== 0 || gp.lookPitchRate !== 0) {
        runtimeRef.cameraYaw += gp.lookYawRate * dt;
        runtimeRef.cameraPitch = THREE.MathUtils.clamp(
          runtimeRef.cameraPitch + gp.lookPitchRate * dt,
          -0.36,
          1.14
        );
      }
      consumeTouchCameraDelta(_touchDelta);
      if (_touchDelta.yaw !== 0 || _touchDelta.pitch !== 0) {
        runtimeRef.cameraYaw += _touchDelta.yaw;
        runtimeRef.cameraPitch = THREE.MathUtils.clamp(
          runtimeRef.cameraPitch + _touchDelta.pitch,
          -0.36,
          1.14
        );
      }
    } else {
      consumeTouchCameraDelta(_touchDelta);
    }

    const n = runtimeRef.partySize;
    const leadIdx = Math.min(runtimeRef.activeLeadIndex, n - 1);
    const lead = runtimeRef.party[leadIdx];

    if (!sphereShapeRef.current) {
      sphereShapeRef.current = new rapier.Ball(CAMERA_SPHERE_RADIUS);
    }

    let avgX = lead.pos.x;
    let avgY = lead.pos.y;
    let avgZ = lead.pos.z;
    if (n > 1 && !runtimeRef.chainDisabled) {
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

    _pivot.set(avgX, avgY + 0.94, avgZ);

    const yaw = runtimeRef.cameraYaw;
    const pitch = runtimeRef.cameraPitch;
    const targetDist = runtimeRef.cameraDistance;

    const cosPitch = Math.cos(pitch);
    _armDir.set(Math.sin(yaw) * cosPitch, Math.sin(pitch), Math.cos(yaw) * cosPitch).normalize();

    _partyHandles.clear();
    for (let i = 0; i < n; i++) {
      const b = runtimeRef.party[i].body;
      if (b) _partyHandles.add(b.handle);
    }

    // Start SphereCast slightly outside pivot so we never false-hit inside player space
    _shapeOrigin.x = _pivot.x + _armDir.x * 0.25;
    _shapeOrigin.y = _pivot.y + _armDir.y * 0.25;
    _shapeOrigin.z = _pivot.z + _armDir.z * 0.25;
    _shapeVel.x = _armDir.x;
    _shapeVel.y = _armDir.y;
    _shapeVel.z = _armDir.z;

    let minSafeDist = targetDist;
    const hit = world.castShape(
      _shapeOrigin,
      _identityRot,
      _shapeVel,
      sphereShapeRef.current,
      0.0,
      targetDist + 0.2,
      true,
      undefined,
      undefined,
      undefined,
      lead.body ?? undefined,
      filterCameraObstacle
    );

    if (hit && hit.time_of_impact > 0.01) {
      // Pull in safely before sphere touches geometry (paired with camera.near = 0.12 -> ZERO clipping!)
      const candidate = Math.max(1.45, 0.25 + hit.time_of_impact - 0.16);
      if (candidate < minSafeDist) {
        minSafeDist = candidate;
      }
    }

    // Fast pull-in when obstructed, gentle glide back out when clear!
    const armRate = minSafeDist < currentArmDistRef.current ? 32.0 : 7.5;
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
      // Decoupled crisp horizontal + silky vertical tracking eliminates 60Hz-in-120Hz jump judder!
      const hAlpha = 1 - Math.exp(-22.0 * dt);
      const vAlpha = 1 - Math.exp(-19.0 * dt);
      camera.position.x = THREE.MathUtils.lerp(camera.position.x, _desiredPos.x, hAlpha);
      camera.position.y = THREE.MathUtils.lerp(camera.position.y, _desiredPos.y, vAlpha);
      camera.position.z = THREE.MathUtils.lerp(camera.position.z, _desiredPos.z, hAlpha);
      _currentLook.x = THREE.MathUtils.lerp(_currentLook.x, _pivot.x, hAlpha);
      _currentLook.y = THREE.MathUtils.lerp(_currentLook.y, _pivot.y, vAlpha);
      _currentLook.z = THREE.MathUtils.lerp(_currentLook.z, _pivot.z, hAlpha);
    }

    camera.lookAt(_currentLook);

    // v10 Subtle Dynamic FOV Breathing (responds organically to sprint, double-jump cloud-step, sky-slide & boost rings!)
    if (camera instanceof THREE.PerspectiveCamera) {
      const hSpeed = Math.hypot(lead.vel.x, lead.vel.z);
      const speedFovAdd = THREE.MathUtils.clamp((hSpeed - PHYSICS.RUN_SPEED * 0.65) * 0.52, 0, 5.5);
      runtimeRef.fovKick = THREE.MathUtils.lerp(runtimeRef.fovKick, 0, 1 - Math.exp(-4.5 * dt));
      const targetFov = THREE.MathUtils.clamp(
        PHYSICS.FOV_BASE + speedFovAdd + runtimeRef.fovKick,
        PHYSICS.FOV_BASE,
        PHYSICS.FOV_MAX_BOOST
      );
      const nextFov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-6.5 * dt));
      if (Math.abs(nextFov - camera.fov) > 0.02) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }
    }
  });

  return null;
}
