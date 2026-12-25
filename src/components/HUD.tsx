import { useEffect, useState } from 'react';
import { PHYSICS, ZONE_LABELS } from '../physics/constants';
import { CHECKPOINT_LIST } from '../level/levelData';
import { useGameStore } from '../store/gameStore';
import { soundEngine } from '../audio/soundEngine';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function HUD() {
  const [showWarpMenu, setShowWarpMenu] = useState(false);

  const altitude = useGameStore((s) => s.altitude);
  const bestAltitude = useGameStore((s) => s.bestAltitude);
  const zone = useGameStore((s) => s.zone);
  const controlMode = useGameStore((s) => s.controlMode);
  const casualCheckpoints = useGameStore((s) => s.casualCheckpoints);
  const activeCheckpointId = useGameStore((s) => s.activeCheckpointId);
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
  const pauseMenuOpen = useGameStore((s) => s.pauseMenuOpen);
  const mouseSensitivity = useGameStore((s) => s.mouseSensitivity);
  const cameraDistance = useGameStore((s) => s.cameraDistance);
  const toastMessage = useGameStore((s) => s.toastMessage);
  const toastNonce = useGameStore((s) => s.toastNonce);

  const toggleControlMode = useGameStore((s) => s.toggleControlMode);
  const toggleCasualCheckpoints = useGameStore((s) => s.toggleCasualCheckpoints);
  const triggerReset = useGameStore((s) => s.triggerReset);
  const requestWarp = useGameStore((s) => s.requestWarp);
  const toggleMuted = useGameStore((s) => s.toggleMuted);
  const toggleHelp = useGameStore((s) => s.toggleHelp);
  const setPauseMenuOpen = useGameStore((s) => s.setPauseMenuOpen);
  const setMouseSensitivity = useGameStore((s) => s.setMouseSensitivity);
  const setCameraDistance = useGameStore((s) => s.setCameraDistance);
  const clearToast = useGameStore((s) => s.clearToast);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => clearToast(), 3200);
    return () => window.clearTimeout(id);
  }, [toastNonce, toastMessage, clearToast]);

  const resumePointerLock = () => {
    setPauseMenuOpen(false);
    window.dispatchEvent(new Event('skychain:lock-pointer'));
  };

  const zoneInfo = ZONE_LABELS[zone];
  const progressPct = Math.min(100, (altitude / PHYSICS.SUMMIT_ALTITUDE) * 100);
  const chainPct = Math.min(100, (chainDistance / PHYSICS.CHAIN_MAX_LENGTH) * 100);
  const isTaut = chainTension > 0.45;

  return (
    <div className="hud-root">
      {/* Subtle Center Aim Dot when FPS Pointer Lock is active */}
      {pointerLocked && <div className="hud-reticle" />}

      {/* Top-Left: Altitude & 4-Zone Telemetry */}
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
          <span>
            最高纪录: <strong>{bestAltitude.toFixed(1)}m</strong>
          </span>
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

        {casualCheckpoints && (
          <div className="hud-warp-wrap">
            <button
              className={`hud-btn ${showWarpMenu ? 'hud-btn-active' : ''}`}
              onClick={() => setShowWarpMenu((v) => !v)}
              title="休闲模式快速传送至各海拔打卡点（按数字键 1-8）"
            >
              云途传送 ▾
            </button>
            {showWarpMenu && (
              <div className="hud-warp-menu">
                {CHECKPOINT_LIST.map((cp, idx) => (
                  <button
                    key={cp.id}
                    className={`hud-warp-item ${activeCheckpointId === cp.id ? 'hud-warp-current' : ''}`}
                    onClick={() => {
                      soundEngine.unlock();
                      requestWarp(cp.spawnPos, cp.label, cp.id);
                      setShowWarpMenu(false);
                    }}
                  >
                    <span className="hud-kbd">{idx + 1}</span>
                    <span>{cp.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <button
          className="hud-btn"
          onClick={() => triggerReset(false)}
          title="按 R 复位（Shift+R 回到 0m）"
        >
          <span className="hud-kbd">R</span>
          复位
        </button>

        <button
          className="hud-btn"
          onClick={() => {
            soundEngine.unlock();
            toggleMuted();
          }}
          title="按 M 静音/开启音效"
        >
          <span className="hud-kbd">M</span>
          {muted ? '静音' : '音效'}
        </button>

        <button className="hud-btn" onClick={() => setPauseMenuOpen(!pauseMenuOpen)} title="设置 / 暂停菜单 (ESC)">
          <span className="hud-kbd">ESC</span>
          设置
        </button>
      </div>

      {/* Center-Top Toast */}
      {toastMessage && <div className="hud-toast">{toastMessage}</div>}

      {/* Bottom-Center: Chain Gauge & FPS Pointer Lock Hint */}
      <div className="hud-bottom">
        <div className={`hud-chain-bar ${isTaut ? 'hud-chain-taut' : ''}`}>
          <div className="hud-chain-labels">
            <span>
              锁链间距 <strong>{chainDistance.toFixed(1)}m</strong> / {PHYSICS.CHAIN_MAX_LENGTH.toFixed(0)}m
            </span>
            <span>
              {hoistingBy
                ? '正在收链拉起队友...'
                : isTaut
                  ? '锁链绷紧 · 按住 Shift 拉拽队友'
                  : pointerLocked
                    ? 'FPS 自由视角已锁定 · 滚轮调距 · ESC 暂停设置'
                    : '单击画面锁定鼠标自由转向 · ESC 呼出设置'}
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
      </div>

      {/* Minimal ESC Pause & Sensitivity Settings Menu */}
      {pauseMenuOpen && (
        <div className="hud-modal-backdrop" onClick={() => setPauseMenuOpen(false)}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hud-modal-eyebrow">PAUSED · ESC 菜单</div>
            <h2>云链浮迹 · 视角与操作设置</h2>

            <div className="hud-slider-group">
              <label>
                <span>鼠标转向灵敏度</span>
                <strong>{mouseSensitivity.toFixed(2)}x</strong>
              </label>
              <input
                type="range"
                min={0.25}
                max={2.5}
                step={0.05}
                value={mouseSensitivity}
                onChange={(e) => setMouseSensitivity(Number.parseFloat(e.target.value))}
              />
            </div>

            <div className="hud-slider-group">
              <label>
                <span>第三人称镜头视距</span>
                <strong>{cameraDistance.toFixed(1)}m</strong>
              </label>
              <input
                type="range"
                min={4.5}
                max={14.5}
                step={0.2}
                value={cameraDistance}
                onChange={(e) => setCameraDistance(Number.parseFloat(e.target.value))}
              />
            </div>

            <div className="hud-pause-grid">
              <button className="hud-btn" onClick={toggleControlMode}>
                控制模式：{controlMode === 'ai' ? 'AI 队友' : '双人同键盘'}
              </button>
              <button className="hud-btn" onClick={toggleCasualCheckpoints}>
                休闲存档点：{casualCheckpoints ? '开启' : '关闭'}
              </button>
              <button className="hud-btn" onClick={toggleMuted}>
                环境音效：{muted ? '已静音' : '开启中'}
              </button>
              <button className="hud-btn" onClick={toggleHelp}>
                查看完整键位与机关说明
              </button>
              <button className="hud-btn" onClick={() => triggerReset(false)}>
                复位至当前存档点 (R)
              </button>
              <button className="hud-btn" onClick={() => triggerReset(true)}>
                硬重置回 0m 起点
              </button>
            </div>

            <div className="hud-modal-footer">
              <button className="hud-btn hud-btn-primary" onClick={resumePointerLock}>
                继续游玩（锁定视角）
              </button>
              <button className="hud-btn" onClick={() => setPauseMenuOpen(false)}>
                仅关闭菜单
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Controls & Mechanics Guide */}
      {showHelp && (
        <div className="hud-modal-backdrop" onClick={toggleHelp}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <h2>操作与 8 类机关说明</h2>
            <ul>
              <li>
                <strong>FPS 自由视角</strong>：单击画布锁定鼠标 360° 转向，滚轮调视距，`ESC` 解锁并呼出灵敏度设置；镜头内置 Spring Arm 防穿模自动拉近。
              </li>
              <li>
                <strong>角色 A（橙衣）</strong>：`W A S D` 移动，`Space` 跳跃（短按小跳/长按高跳，0.12s 土狼时间与跳跃缓冲），`Shift / E` 着地拉起悬空队友。
              </li>
              <li>
                <strong>角色 B（蓝衣）</strong>：默认智能 AI 跟随/避障/跨沟起跳/锚定救人；按 `Tab` 切换本地双人（`方向键` + `Enter / 右Shift`）。
              </li>
              <li>
                <strong>42 级四段爬升机关（0m → 205m）</strong>：弹性蘑菇跳垫、重心联动跷跷板、可踩踏巨型风车叶片、摆动巨型钟摆悬木、1.5s 脆裂石台、窄独木桥与断崖拉扯位、定向横风 + 上升气流、多段联动移动石阶。
              </li>
            </ul>
            <button className="hud-btn hud-btn-primary" onClick={toggleHelp}>
              知道了
            </button>
          </div>
        </div>
      )}

      {/* Summit Victory Banner (parked cleanly at bottom-right) */}
      {summitReached && (
        <div className="hud-summit-card">
          <div className="hud-summit-eyebrow">SUMMIT REACHED · 205m</div>
          <h2>抵达金色云巅神庙</h2>
          <p>
            双人锁链征服 42 级云巅耗时 <strong>{formatTime(summitTimeSec ?? elapsedSec)}</strong>，最高海拔{' '}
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
