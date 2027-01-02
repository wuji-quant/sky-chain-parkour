import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { runtimeRef, useGameStore, type FpsCap } from '../store/gameStore';

/**
 * Exposes live Render Scale for Canvas DPR & external consumers.
 */
export function useRenderScale(): number {
  return useGameStore((s) => s.renderScale);
}

/**
 * Exposes active FPS cap (`30 | 60 | 120 | 0`, where 0 = uncapped).
 */
export function useFpsCap(): FpsCap {
  return useGameStore((s) => s.fpsCap);
}

/**
 * Zero-GC WebGL Performance Sampler, Live DPR Sync, Optional Demand Frame Pacer & Shader Precompiler:
 * 1. Pre-compiles active scene shaders (`gl.compile(scene, camera)`) right after initial mount
 *    so the Loading Screen fades out into a silky hitch-free first frame!
 * 2. Syncs `renderScale` live onto R3F's renderer DPR via `setDpr()` so slider changes apply immediately.
 * 3. When Canvas runs with `frameloop="demand"` (for `fpsCap > 0`), drives `invalidate()` smoothly
 *    at the exact target cadence (`30 / 60 / 120 FPS`).
 * 4. Disables `gl.info.autoReset` and resets once per frame so `runtimeRef.perf.drawCalls` and
 *    `triangles` report TRUE cumulative totals across Shadow + Main + EffectComposer passes!
 */
export function PerformanceMonitor() {
  const { gl, scene, camera, setDpr, invalidate, frameloop } = useThree();
  const renderScale = useGameStore((s) => s.renderScale);
  const fpsCap = useGameStore((s) => s.fpsCap);
  const warmedRef = useRef(false);
  const frameCountRef = useRef(0);
  const accumTimeRef = useRef(0);
  const smoothFpsRef = useRef(60);
  const lastCallsRef = useRef(0);
  const lastTrisRef = useRef(0);

  // Sync live render scale to R3F DPR
  useEffect(() => {
    setDpr(renderScale);
  }, [renderScale, setDpr]);

  // Smooth frame pacer whenever Canvas opts into frameloop="demand" with fpsCap > 0
  useEffect(() => {
    if (frameloop !== 'demand') return;
    let rafId = 0;
    let lastRenderAt = performance.now();
    const minIntervalMs = fpsCap > 0 ? 1000 / fpsCap : 0;

    const tick = (now: number) => {
      if (minIntervalMs <= 0 || now - lastRenderAt >= minIntervalMs - 0.75) {
        lastRenderAt = now;
        invalidate();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    invalidate();
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [frameloop, fpsCap, invalidate]);

  // Manage gl.info.autoReset cleanly so EffectComposer passes don't wipe draw-call telemetry
  useEffect(() => {
    const prevAutoReset = gl.info.autoReset;
    gl.info.autoReset = false;
    return () => {
      gl.info.autoReset = prevAutoReset;
    };
  }, [gl]);

  useEffect(() => {
    if (warmedRef.current) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      try {
        gl.compile(scene, camera);
      } catch {
        // Fallback cleanly if driver rejects background compile
      }
      raf2 = window.requestAnimationFrame(() => {
        warmedRef.current = true;
        useGameStore.getState().markShadersWarmed();
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [gl, scene, camera]);

  useFrame((_, delta) => {
    // Capture the completed previous frame's cumulative WebGL render stats, then reset for this frame!
    if (gl.info.render.calls > 0) {
      lastCallsRef.current = gl.info.render.calls;
      lastTrisRef.current = gl.info.render.triangles;
    }
    gl.info.reset();

    const dt = Math.min(Math.max(delta, 0.001), 0.25);
    frameCountRef.current += 1;
    accumTimeRef.current += dt;

    if (accumTimeRef.current >= 0.25) {
      const instFps = frameCountRef.current / accumTimeRef.current;
      smoothFpsRef.current = smoothFpsRef.current * 0.45 + instFps * 0.55;
      runtimeRef.perf.fps = Math.round(smoothFpsRef.current);
      runtimeRef.perf.frameMs = Number((1000 / Math.max(1, smoothFpsRef.current)).toFixed(1));
      runtimeRef.perf.drawCalls = lastCallsRef.current;
      runtimeRef.perf.triangles = lastTrisRef.current;
      runtimeRef.perf.geometries = gl.info.memory.geometries;
      runtimeRef.perf.textures = gl.info.memory.textures;

      frameCountRef.current = 0;
      accumTimeRef.current = 0;
    }
  });

  return null;
}
