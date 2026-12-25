import { useEffect } from 'react';
import { PHYSICS, ZONE_LABELS } from '../physics/constants';
import { useGameStore } from '../store/gameStore';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function HUD() {
  const altitude = useGameStore((s) => s.altitude);
  const bestAltitude = useGameStore((s) => s.bestAltitude);
  const zone = useGameStore((s) => s.zone);
  const controlMode = useGameStore((s) => s.controlMode);
  const casualCheckpoints = useGameStore((s) => s.casualCheckpoints);
  const activeCheckpointLabel = useGameStore((s) => s.activeCheckpointLabel);
  const chainDistance = useGameStore((s) => s.chainDistance);
  const chainTension = useGameStore((s) => s.chainTension);
  const hoistingBy = useGameStore((s) => s.hoistingBy);
  const summitReached = useGameStore((s) => s.summitReached);
  const summitTimeSec = useGameStore((s) => s.summitTimeSec);
  const elapsedSec = useGameStore((s) => s.elapsedSec);
  const muted = useGameStore((s) => s.muted);
  const showHelp = useGameStore((s) => s.showHelp);
  const pointerLocked = useGameStore((s) => s.pointerLocked);
  const toastMessage = useGameStore((s) => s.toastMessage);
  const toastNonce = useGameStore((s) => s.toastNonce);

  const toggleControlMode = useGameStore((s) => s.toggleControlMode);
  const toggleCasualCheckpoints = useGameStore((s) => s.toggleCasualCheckpoints);
  const triggerReset = useGameStore((s) => s.triggerReset);
  const toggleMuted = useGameStore((s) => s.toggleMuted);
  const toggleHelp = useGameStore((s) => s.toggleHelp);
  const clearToast = useGameStore((s) => s.clearToast);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => clearToast(), 3200);
    return () => window.clearTimeout(id);
  }, [toastNonce, toastMessage, clearToast]);

  const zoneInfo = ZONE_LABELS[zone];
  const progressPct = Math.min(100, (altitude / PHYSICS.SUMMIT_ALTITUDE) * 100);
  const chainPct = Math.min(100, (chainDistance / PHYSICS.CHAIN_MAX_LENGTH) * 100);
  const isTaut = chainTension > 0.45;

  return (
    <div className="hud-root">
      {/* Top-Left: Altitude & Zone Telemetry */}
      <div className="hud-card hud-altitude">
        <div className="hud-zone-row">
          <span className="hud-zone-dot" style={{ backgroundColor: zoneInfo.color }} />
          <span className="hud-zone-name">{zoneInfo.zh}</span>
          <span className="hud-timer">{formatTime(elapsedSec)}</span>
        </div>

        <div className="hud-alt-main">
          <span className="hud-alt-num">{altitude.toFixed(1)}</span>
          <span className="hud-alt-unit">m</span>
          <span className="hud-alt-target">/ {PHYSICS.SUMMIT_ALTITUDE}m</span>
        </div>

        <div className="hud-progress-track">
          <div
            className="hud-progress-fill"
            style={{ width: `${progressPct}%`, backgroundColor: zoneInfo.color }}
          />
        </div>

        <div className="hud-alt-meta">
          <span>最高纪录: <strong>{bestAltitude.toFixed(1)}m</strong></span>
          <span className="hud-cp-text">当前点: {activeCheckpointLabel}</span>
        </div>
      </div>

      {/* Top-Right: Quick Controls & Mode Toggles */}
      <div className="hud-actions">
        <button className="hud-btn" onClick={toggleControlMode} title="按 Tab 切换">
          <span className="hud-kbd">Tab</span>
          {controlMode === 'ai' ? 'AI 队友' : '本地双人'}
        </button>

        <button
          className={`hud-btn ${casualCheckpoints ? 'hud-btn-active' : ''}`}
          onClick={toggleCasualCheckpoints}
          title="切换休闲存档点 / 硬核模式"
        >
          存档点: {casualCheckpoints ? '开' : '关'}
        </button>

        <button className="hud-btn" onClick={() => triggerReset(false)} title="按 R 复位（Shift+R 回到 0m）">
          <span className="hud-kbd">R</span>
          复位
        </button>

        <button className="hud-btn" onClick={toggleMuted} title="按 M 静音/开启音效">
          <span className="hud-kbd">M</span>
          {muted ? '静音' : '音效'}
        </button>

        <button className="hud-btn" onClick={toggleHelp} title="按 H 查看按键说明">
          <span className="hud-kbd">H</span>
          说明
        </button>
      </div>

      {/* Center-Top Toast */}
      {toastMessage && <div className="hud-toast">{toastMessage}</div>}

      {/* Bottom-Center: Chain Gauge & Subtle Camera Hint */}
      <div className="hud-bottom">
        <div className={`hud-chain-bar ${isTaut ? 'hud-chain-taut' : ''}`}>
          <div className="hud-chain-labels">
            <span>
              锁链间距 <strong>{chainDistance.toFixed(1)}m</strong> / {PHYSICS.CHAIN_MAX_LENGTH.toFixed(0)}m
            </span>
            <span>
              {hoistingBy
                ? `正在收链拉起队友...`
                : isTaut
                  ? '锁链绷紧 · 按住 Shift 拉拽队友'
                  : '拖拽鼠标旋转视角 · 双击锁定视角'}
            </span>
          </div>
          <div className="hud-chain-track">
            <div
              className="hud-chain-fill"
              style={{
                width: `${chainPct}%`,
                background: isTaut
                  ? 'linear-gradient(90deg, #f5a623, #ff5e36)'
                  : 'linear-gradient(90deg, #8fd3c9, #f3d27a)',
              }}
            />
          </div>
        </div>
        {pointerLocked && <div className="hud-lock-hint">视角已锁定 · 按 ESC 释放鼠标</div>}
      </div>

      {/* Controls Help Overlay */}
      {showHelp && (
        <div className="hud-modal-backdrop" onClick={toggleHelp}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <h2>云链浮迹 · 操作说明</h2>
            <ul>
              <li><strong>角色 A（橙衣）</strong>：`W A S D` 移动，`Space` 跳跃（含 0.12s 土狼时间与空中微调），`Shift / E` 着地拉起悬空队友</li>
              <li><strong>角色 B（蓝衣）</strong>：默认 AI 自动跟随与同步起跳；按 `Tab` 切换为本地双人（`方向键` 移动，`Enter / 右Shift` 跳跃）</li>
              <li><strong>镜头控制</strong>：按住鼠标左/右键拖拽旋转，滚轮缩放，双击画面切换鼠标锁定</li>
              <li><strong>复位与存档</strong>：按 `R` 返回当前存档点，`Shift + R` 硬重置回 `0m` 起点</li>
              <li><strong>关卡目标</strong>：穿越林间浮岛（0–50m）→ 空中遗迹（50–110m）→ 登顶金色云巅神庙（154m）</li>
            </ul>
            <button className="hud-btn hud-btn-primary" onClick={toggleHelp}>
              继续攀登
            </button>
          </div>
        </div>
      )}

      {/* Summit Victory Banner */}
      {summitReached && (
        <div className="hud-summit-card">
          <div className="hud-summit-eyebrow">SUMMIT REACHED · 154m</div>
          <h2>抵达金色云巅神庙</h2>
          <p>
            双人锁链登顶耗时 <strong>{formatTime(summitTimeSec ?? elapsedSec)}</strong>，最高海拔{' '}
            <strong>{bestAltitude.toFixed(1)}m</strong>
          </p>
          <div className="hud-summit-actions">
            <button className="hud-btn hud-btn-primary" onClick={() => triggerReset(true)}>
              从 0m 重新挑战
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
