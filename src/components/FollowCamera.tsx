import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { runtimeRef, useGameStore } from '../store/gameStore';

const _focusTarget = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _currentLook = new THREE.Vector3(0, 2.2, 0);

/**
 * Smooth third-person follow camera supporting BOTH mouse-drag orbit AND optional Pointer Lock.
 * Keeps Player A primary (78%) while gently framing Companion B (22%) and the chain arc.
 */
export function FollowCamera() {
  const { camera, gl } = useThree();
  const isDraggingRef = useRef(false);
  const lastMouseRef = useRef({ x: 0, y: 0 });
  const initializedRef = useRef(false);

  useEffect(() => {
    const dom = gl.domElement;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 || e.button === 2) {
        isDraggingRef.current = true;
        lastMouseRef.current = { x: e.clientX, y: e.clientY };
      }
    };

    const onMouseUp = () => {
      isDraggingRef.current = false;
    };

    const onMouseMove = (e: MouseEvent) => {
      const locked = document.pointerLockElement === dom;
      if (!locked && !isDraggingRef.current) return;

      const dx = locked ? e.movementX : e.clientX - lastMouseRef.current.x;
      const dy = locked ? e.movementY : e.clientY - lastMouseRef.current.y;
      lastMouseRef.current = { x: e.clientX, y: e.clientY };

      const sensitivity = locked ? 0.0026 : 0.0052;
      runtimeRef.cameraYaw -= dx * sensitivity;
      runtimeRef.cameraPitch = THREE.MathUtils.clamp(
        runtimeRef.cameraPitch + dy * sensitivity,
        -0.22,
        1.18
      );
    };

    const onWheel = (e: WheelEvent) => {
      runtimeRef.cameraDistance = THREE.MathUtils.clamp(
        runtimeRef.cameraDistance + e.deltaY * 0.006,
        5.6,
        15.5
      );
    };

    const onDoubleClick = () => {
      if (document.pointerLockElement === dom) {
        document.exitPointerLock?.();
      } else {
        dom.requestPointerLock?.();
      }
    };

    const onPointerLockChange = () => {
      useGameStore.getState().setPointerLocked(document.pointerLockElement === dom);
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    dom.addEventListener('wheel', onWheel, { passive: true });
    dom.addEventListener('dblclick', onDoubleClick);
    dom.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('pointerlockchange', onPointerLockChange);

    return () => {
      dom.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('dblclick', onDoubleClick);
      dom.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
    };
  }, [gl]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);

    // Weighted focus point (mostly Player A, gently tracking B)
    _focusTarget.set(
      runtimeRef.posA.x * 0.78 + runtimeRef.posB.x * 0.22,
      runtimeRef.posA.y * 0.8 + runtimeRef.posB.y * 0.2 + 0.9,
      runtimeRef.posA.z * 0.78 + runtimeRef.posB.z * 0.22
    );

    const yaw = runtimeRef.cameraYaw;
    const pitch = runtimeRef.cameraPitch;
    const dist = runtimeRef.cameraDistance;

    const horizDist = Math.cos(pitch) * dist;
    const offsetX = Math.sin(yaw) * horizDist;
    const offsetY = Math.sin(pitch) * dist + 0.8;
    const offsetZ = Math.cos(yaw) * horizDist;

    _desiredPos.set(
      _focusTarget.x + offsetX,
      _focusTarget.y + offsetY,
      _focusTarget.z + offsetZ
    );

    if (!initializedRef.current || camera.position.distanceTo(_desiredPos) > 25) {
      camera.position.copy(_desiredPos);
      _currentLook.copy(_focusTarget);
      initializedRef.current = true;
    } else {
      const posAlpha = 1 - Math.exp(-9.5 * dt);
      const lookAlpha = 1 - Math.exp(-13.0 * dt);
      camera.position.lerp(_desiredPos, posAlpha);
      _currentLook.lerp(_focusTarget, lookAlpha);
    }

    camera.lookAt(_currentLook);
  });

  return null;
}
