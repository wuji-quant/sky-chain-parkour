import { useEffect, useState } from 'react';
import { useProgress } from '@react-three/drei';
import { useGameStore } from '../store/gameStore';
import { TapTapHealthNotice } from './TapTapAdOverlays';

/**
 * Smooth Startup Preloader & Shader Warmup Screen:
 * Tracks live GLB/PBR download progress via drei's `useProgress`, waits for WebGL `gl.compile`
 * shader precompilation (`shadersWarmed`), then gracefully fades out into a hitch-free first frame!
 */
export function PreloaderScreen() {
  const { active, progress, loaded, total } = useProgress();
  const shadersWarmed = useGameStore((s) => s.shadersWarmed);
  const [forceRelease, setForceRelease] = useState(false);
  const [unmounted, setUnmounted] = useState(false);

  // Safety timeout guarantees preloader can never stall even on cached instant loads
  useEffect(() => {
    const id = window.setTimeout(() => setForceRelease(true), 6500);
    return () => window.clearTimeout(id);
  }, []);

  const isReady = forceRelease || (!active && shadersWarmed);

  // Unmount overlay DOM completely after fade-out transition finishes
  useEffect(() => {
    if (!isReady) return;
    const id = window.setTimeout(() => setUnmounted(true), 600);
    return () => window.clearTimeout(id);
  }, [isReady]);

  if (unmounted) return null;

  const assetPct = total > 0 ? Math.min(100, progress) : active ? 35 : 100;
  const displayPct = isReady ? 100 : Math.min(99, Math.round(assetPct * 0.9 + (shadersWarmed ? 10 : 0)));

  const statusText = isReady
    ? '云海世界就绪，欢迎启程'
    : active || assetPct < 100
      ? `正在加载 3D 浮岛与 2K PBR 材质 (${loaded}/${Math.max(loaded, total)})…`
      : '正在预编译 GPU 着色器与草海实例…';

  return (
    <div className={`preloader-screen ${isReady ? 'preloader-screen-hidden' : ''}`}>
      <div className="preloader-card">
        <div className="preloader-eyebrow">SKY CHAIN PARKOUR · V11 ARCHITECTURAL EDITION</div>
        <div className="preloader-title">云链浮迹</div>
        <div className="preloader-sub">天工石构浮岛 · 游龙踏云跑酷 · 多人锁链协同攀登</div>

        <div className="preloader-track">
          <div className="preloader-fill" style={{ width: `${displayPct}%` }} />
        </div>

        <div className="preloader-status">
          <span>{statusText}</span>
          <strong>{displayPct}%</strong>
        </div>
      </div>
      <TapTapHealthNotice variant="preloader" />
    </div>
  );
}
