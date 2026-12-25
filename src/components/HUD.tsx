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
  const partySize = useGameStore((s) => s.partySize);
  const activeLeadIndex = useGameStore((s) => s.activeLeadIndex);
  const controlMode = useGameStore((s) => s.controlMode);
  const casualCheckpoints = useGameStore((s) => s.casualCheckpoints);
  const endlessMode = useGameStore((s) => s.endlessMode);
  const activeCheckpointId = useGameStore((s) => s.activeCheckpointId);
  const activeCheckpointLabel = useGameStore((s) => s.activeCheckpointLabel);
  const chainDistance = useGameStore((s) => s.chainDistance);
  const chainEffectiveLength = useGameStore((s) => s.chainEffectiveLength);
  const chainTension = useGameStore((s) => s.chainTension);
  const anyDangling = useGameStore((s) => s.anyDangling);
  const anyLedgeHang = useGameStore((s) => s.anyLedgeHang);
  const activeWinching = useGameStore((s) => s.activeWinching);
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

  const addPartyMember = useGameStore((s) => s.addPartyMember);
  const removePartyMember = useGameStore((s) => s.removePartyMember);
  const toggleControlMode = useGameStore((s) => s.toggleControlMode);
  const toggleCasualCheckpoints = useGameStore((s) => s.toggleCasualCheckpoints);
  const toggleEndlessMode = useGameStore((s) => s.toggleEndlessMode);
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
  const chainPct = Math.min(100, (chainDistance / Math.max(1.5, chainEffectiveLength)) * 100);
  const isTaut = chainTension > 0.45 || activeWinching;

  return (
    <div className="hud-root">
      {pointerLocked && <div className="hud-reticle" />}

      {/* Top-Left: Altitude & 6-Biome Telemetry */}
      <div className="hud-card hud-altitude">
        <div className="hud-zone-row">
          <span className="hud-zone-dot" style={{ backgroundColor: zoneInfo.color }} />
          <span className="hud-zone-name">{zoneInfo.zh}</span>
          {endlessMode && <span className="hud-endless-pill">无尽</span>}
          <span className="hud-timer">{formatTime(elapsedSec)}</span>
        </div>

        <div className="hud-alt-main">
          <span className="hud-alt-num">{altitude.toFixed(1)}</span>
          <span className="hud-alt-unit">m</span>
          <span className="hud-alt-target">
            / {endlessMode && altitude >= PHYSICS.SUMMIT_ALTITUDE ? '∞' : `${PHYSICS.SUMMIT_ALTITUDE}m`}
          </span>
        </div>

        <div className="hud-progress-track">
          <div
            className="hud-progress-fill"
            style={{ width: `${progressPct}%`, backgroundColor: zoneInfo.color }}
          />
        </div>

        <div className="hud-alt-meta">
          <span>
            最高纪录: <strong>{bestAltitude.toFixed(1)}m</strong> · 主控 <strong>#{activeLeadIndex + 1}</strong>
          </span>
          <span className="hud-cp-text">当前点: {activeCheckpointLabel}</span>
        </div>
      </div>

      {/* Top-Right: Live Party Resize (+ / -), Modes, Warp & Settings */}
      <div className="hud-actions">
        <div className="hud-party-pill" title="随时实时增减游玩人数（快捷键 [ / ]）">
          <button
            className="hud-party-btn"
            onClick={removePartyMember}
            disabled={partySize <= 1}
            title="减少队尾队友 ([)"
          >
            −
          </button>
          <span className="hud-party-label">
            <strong>{partySize}</strong> 人串链
          </span>
          <button
            className="hud-party-btn"
            onClick={addPartyMember}
            disabled={partySize >= PHYSICS.MAX_PARTY_SIZE}
            title="增加串链队友 (])"
          >
            +
          </button>
        </div>

        <button className="hud-btn" onClick={toggleControlMode} title="按 Tab 切换 AI 协同 / 本地双控">
          <span className="hud-kbd">Tab</span>
          {partySize === 1 ? '独行' : controlMode === 'ai' ? 'AI 协同' : '本地双控'}
        </button>

        <button
          className={`hud-btn ${endlessMode ? 'hud-btn-active' : ''}`}
          onClick={toggleEndlessMode}
          title="开启后 662m 神殿之上持续生成无尽攀爬路线"
        >
          无尽: {endlessMode ? '开' : '关'}
        </button>

        <button
          className={`hud-btn ${casualCheckpoints ? 'hud-btn-active' : ''}`}
          onClick={toggleCasualCheckpoints}
          title="切换休闲存档点 / 硬核模式"
        >
          存档: {casualCheckpoints ? '开' : '关'}
        </button>

        {casualCheckpoints && (
          <div className="hud-warp-wrap">
            <button
              className={`hud-btn ${showWarpMenu ? 'hud-btn-active' : ''}`}
              onClick={() => setShowWarpMenu((v) => !v)}
              title="直达 6 大生态区段打卡点（数字键 1-9）"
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
                    <span className="hud-kbd">{idx < 9 ? idx + 1 : '★'}</span>
                    <span>{cp.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <button className="hud-btn" onClick={() => triggerReset(false)} title="按 R 复位（Shift+R 回 0m）">
          <span className="hud-kbd">R</span>
          复位
        </button>

        <button
          className="hud-btn"
          onClick={() => {
            soundEngine.unlock();
            toggleMuted();
          }}
          title="按 M 开关音效"
        >
          <span className="hud-kbd">M</span>
          {muted ? '静音' : '音效'}
        </button>

        <button className="hud-btn" onClick={() => setPauseMenuOpen(!pauseMenuOpen)} title="设置与暂停 (ESC)">
          <span className="hud-kbd">ESC</span>
          设置
        </button>
      </div>

      {/* Center-Top Toast */}
      {toastMessage && <div className="hud-toast">{toastMessage}</div>}

      {/* Dynamic Ledge Grab & Mantle Prompt */}
      {anyLedgeHang && (
        <div className="hud-ledge-alert">
          抓稳台沿！按 <span className="hud-kbd">空格</span> / <span className="hud-kbd">W</span> 翻爬上去 ·{' '}
          <span className="hud-kbd">A/D</span> 沿边挪动 · <span className="hud-kbd">S</span> 松手
        </div>
      )}

      {/* Dynamic Pulsing Active Pull Alert whenever a teammate dangles off a cliff! */}
      {!anyLedgeHang && partySize > 1 && (anyDangling || activeWinching) && (
        <div className={`hud-pull-alert ${activeWinching ? 'hud-pull-alert-active' : ''}`}>
          {activeWinching ? (
            <>正在扎稳下盘收链拉起队友…（有效链长 {chainEffectiveLength.toFixed(1)}m）</>
          ) : (
            <>
              队友悬空！按住 <span className="hud-kbd">F</span> 或 <span className="hud-kbd">鼠标右键</span> 拉起队友
            </>
          )}
        </div>
      )}

      {/* Bottom-Center: Chain Gauge & Active Winch Hint */}
      <div className="hud-bottom">
        <div className={`hud-chain-bar ${isTaut ? 'hud-chain-taut' : ''}`}>
          <div className="hud-chain-labels">
            <span>
              {partySize === 1 ? (
                <>独行模式 · 点右上角 <strong>+</strong> 随时组队</>
              ) : (
                <>
                  最长链距 <strong>{chainDistance.toFixed(1)}m</strong> / {chainEffectiveLength.toFixed(1)}m
                </>
              )}
            </span>
            <span>
              {activeWinching
                ? '正在收链拉人（松开恢复链长）'
                : partySize > 1
                  ? '按住 F / 鼠标右键 拉起队友 · Q 切换队员'
                  : pointerLocked
                    ? 'FPS 自由视角已锁定 · 滚轮调距 · ESC 暂停'
                    : '单击画面锁定鼠标自由转向 · ESC 呼出设置'}
            </span>
          </div>
          {partySize > 1 && (
            <div className="hud-chain-track">
              <div
                className="hud-chain-fill"
                style={{
                  width: `${chainPct}%`,
                  background: activeWinching
                    ? 'linear-gradient(90deg, #ffe26a, #ff9924)'
                    : isTaut
                      ? 'linear-gradient(90deg, #f5a623, #ff5e36)'
                      : 'linear-gradient(90deg, #8fd3c9, #f3d27a)',
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Minimal ESC Pause & Settings Menu */}
      {pauseMenuOpen && (
        <div className="hud-modal-backdrop" onClick={() => setPauseMenuOpen(false)}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hud-modal-eyebrow">PAUSED · ESC 菜单</div>
            <h2>云链浮迹 · 队伍与操控设置</h2>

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
              <button className="hud-btn" onClick={addPartyMember} disabled={partySize >= PHYSICS.MAX_PARTY_SIZE}>
                + 增加串链队友（当前 {partySize} 人）
              </button>
              <button className="hud-btn" onClick={removePartyMember} disabled={partySize <= 1}>
                − 减少队尾队友
              </button>
              <button className="hud-btn" onClick={toggleEndlessMode}>
                无尽攀爬模式：{endlessMode ? '已开启' : '关闭'}
              </button>
              <button className="hud-btn" onClick={toggleControlMode}>
                控制模式：{controlMode === 'ai' ? 'AI 协同' : '本地双控'}
              </button>
              <button className="hud-btn" onClick={toggleCasualCheckpoints}>
                休闲存档点：{casualCheckpoints ? '开启' : '关闭'}
              </button>
              <button className="hud-btn" onClick={toggleHelp}>
                查看完整操作与 6 区段说明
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

      {/* Detailed Controls Guide */}
      {showHelp && (
        <div className="hud-modal-backdrop" onClick={toggleHelp}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <h2>操作与 6 大区段玩法说明</h2>
            <ul>
              <li>
                <strong>主动拉起队友</strong>：当队友悬空时，站稳平台并按住 <strong>F</strong> 或 <strong>鼠标右键</strong>，角色自动扎稳防滑后倾，平稳绞紧锁链将悬空队友拽回平台！
              </li>
              <li>
                <strong>1–4 人实时串链</strong>：点击右上角 <strong>+ / −</strong>（或按 <code>[</code> / <code>]</code>）随时增减人数，按 <strong>Q</strong> 切换主控队员，按 <strong>Tab</strong> 切换本地双控。
              </li>
              <li>
                <strong>FPS 自由视角</strong>：单击画布锁定鼠标 360° 转向，滚轮调距，<code>ESC</code> 暂停调灵敏度；内置 5 射线 Spring Arm 防穿模。
              </li>
              <li>
                <strong>160 级 6 区段 + 无尽攀爬（0m → 663m → ∞）</strong>：云海苔原 → 断桥古水道 → 巨型风车崖 → 浮空石林遗迹 → 高空雪峰残垣 → 苍穹金色神殿，支持通关后无限向上攀爬！
              </li>
            </ul>
            <button className="hud-btn hud-btn-primary" onClick={toggleHelp}>
              继续攀登
            </button>
          </div>
        </div>
      )}

      {/* Summit Victory Banner with one-click Endless Ascent launch! */}
      {summitReached && !endlessMode && (
        <div className="hud-summit-card">
          <div className="hud-summit-eyebrow">SUMMIT REACHED · 663m</div>
          <h2>登顶苍穹金色神殿</h2>
          <p>
            {partySize} 人锁链征服 160 级立体关卡耗时 <strong>{formatTime(summitTimeSec ?? elapsedSec)}</strong>，最高海拔{' '}
            <strong>{bestAltitude.toFixed(1)}m</strong>
          </p>
          <div className="hud-summit-actions">
            <button className="hud-btn hud-btn-primary" onClick={toggleEndlessMode}>
              开启无尽攀爬 (663m → ∞)
            </button>
            <button className="hud-btn" onClick={() => triggerReset(true)}>
              从 0m 重开
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
