import { getActiveRoomRegion, getSession, leaveRoom, REGION_LABELS, sendAction } from '../network/syncProtocol';
import { useEffect, useRef, useState } from 'react';
import { PHYSICS, ZONE_LABELS } from '../physics/constants';
import { CHECKPOINT_LIST, LEVEL_STAGES } from '../level/levelData';
import { QualityTier, runtimeRef, useGameStore } from '../store/gameStore';
import { bgmEngine } from '../audio/bgmEngine';
import { soundEngine } from '../audio/soundEngine';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const QUALITY_LABELS: Record<QualityTier, string> = {
  low: '流畅',
  high: '高清',
  ultra: '极致',
};

/**
 * Zero-Re-Render Production HUD:
 * - High-frequency numeric telemetry (altitude, timer, best record, progress bar, chain distance,
 *   chain tension gauge, and F3 perf metrics) writes straight to DOM refs at 10Hz from `runtimeRef`
 *   -> ZERO per-frame React re-renders during gameplay!
 * - Discrete state (zone, checkpoints, party size, menus, alerts, quality tier) subscribes cleanly to Zustand.
 */
export function HUD() {
  const session = getSession();
  const [showWarpMenu, setShowWarpMenu] = useState(false);

  // Discrete Zustand subscriptions ONLY (no rapid numbers!)
  const zone = useGameStore((s) => s.zone);
  const partySize = useGameStore((s) => s.partySize);
  const activeLeadIndex = useGameStore((s) => s.activeLeadIndex);
  const controlMode = useGameStore((s) => s.controlMode);
  const casualCheckpoints = useGameStore((s) => s.casualCheckpoints);
  const endlessMode = useGameStore((s) => s.endlessMode);
  const activeCheckpointId = useGameStore((s) => s.activeCheckpointId);
  const activeCheckpointLabel = useGameStore((s) => s.activeCheckpointLabel);
  const anyDangling = useGameStore((s) => s.anyDangling);
  const anyLedgeHang = useGameStore((s) => s.anyLedgeHang);
  const activeWinching = useGameStore((s) => s.activeWinching);
  const summitReached = useGameStore((s) => s.summitReached);
  const summitTimeSec = useGameStore((s) => s.summitTimeSec);
  const muted = useGameStore((s) => s.muted);
  const bgmVolume = useGameStore((s) => s.bgmVolume);
  const sfxVolume = useGameStore((s) => s.sfxVolume);
  const showHelp = useGameStore((s) => s.showHelp);
  const showPerfOverlay = useGameStore((s) => s.showPerfOverlay);
  const qualityTier = useGameStore((s) => s.qualityTier);
  const pointerLocked = useGameStore((s) => s.pointerLocked);
  const pauseMenuOpen = useGameStore((s) => s.pauseMenuOpen);
  const mouseSensitivity = useGameStore((s) => s.mouseSensitivity);
  const cameraDistance = useGameStore((s) => s.cameraDistance);
  const toastMessage = useGameStore((s) => s.toastMessage);
  const toastNonce = useGameStore((s) => s.toastNonce);
  const roomId = useGameStore((s) => s.roomId);
  const roomStatus = useGameStore((s) => s.roomStatus);
  const roomMode = useGameStore((s) => s.roomMode);
  const roomLocalSlot = useGameStore((s) => s.roomLocalSlot);
  const roomOnlineCount = useGameStore((s) => s.roomOnlineCount);
  const roomMaxPlayers = useGameStore((s) => s.roomMaxPlayers);
  const showToast = useGameStore((s) => s.showToast);

  const addPartyMember = useGameStore((s) => s.addPartyMember);
  const removePartyMember = useGameStore((s) => s.removePartyMember);
  const toggleControlMode = useGameStore((s) => s.toggleControlMode);
  const toggleCasualCheckpoints = useGameStore((s) => s.toggleCasualCheckpoints);
  const toggleEndlessMode = useGameStore((s) => s.toggleEndlessMode);
  const setQualityTier = useGameStore((s) => s.setQualityTier);
  const togglePerfOverlay = useGameStore((s) => s.togglePerfOverlay);
  const triggerReset = useGameStore((s) => s.triggerReset);
  const requestWarp = useGameStore((s) => s.requestWarp);
  const toggleMuted = useGameStore((s) => s.toggleMuted);
  const setBgmVolume = useGameStore((s) => s.setBgmVolume);
  const setSfxVolume = useGameStore((s) => s.setSfxVolume);
  const toggleHelp = useGameStore((s) => s.toggleHelp);
  const setPauseMenuOpen = useGameStore((s) => s.setPauseMenuOpen);
  const setMouseSensitivity = useGameStore((s) => s.setMouseSensitivity);
  const setCameraDistance = useGameStore((s) => s.setCameraDistance);
  const clearToast = useGameStore((s) => s.clearToast);

  // Direct DOM refs for 10Hz zero-React-render telemetry updates!
  const altNumRef = useRef<HTMLSpanElement>(null);
  const altTargetRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<HTMLSpanElement>(null);
  const bestAltRef = useRef<HTMLElement>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const chainBarRef = useRef<HTMLDivElement>(null);
  const chainDistRef = useRef<HTMLElement>(null);
  const chainMaxRef = useRef<HTMLSpanElement>(null);
  const chainFillRef = useRef<HTMLDivElement>(null);
  const winchLenRef = useRef<HTMLSpanElement>(null);
  const perfFpsRef = useRef<HTMLSpanElement>(null);
  const perfCallsRef = useRef<HTMLSpanElement>(null);
  const perfTrisRef = useRef<HTMLSpanElement>(null);
  const perfMemRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const syncDom = () => {
      const alt = runtimeRef.altitude;
      const best = runtimeRef.bestAltitude;
      const elapsed = runtimeRef.elapsedSec;
      const chainDist = runtimeRef.maxChainDistance;
      const effLen = Math.max(1.5, runtimeRef.chainEffectiveLength);
      const tension = runtimeRef.maxChainTension;
      const winching = runtimeRef.activeWinching;

      if (altNumRef.current) altNumRef.current.textContent = alt.toFixed(1);
      if (altTargetRef.current) {
        altTargetRef.current.textContent =
          endlessMode && alt >= PHYSICS.SUMMIT_ALTITUDE ? '/ ∞' : `/ ${PHYSICS.SUMMIT_ALTITUDE}m`;
      }
      if (timerRef.current) timerRef.current.textContent = formatTime(elapsed);
      if (bestAltRef.current) bestAltRef.current.textContent = `${best.toFixed(1)}m`;
      if (progressFillRef.current) {
        const pct = Math.min(100, (alt / PHYSICS.SUMMIT_ALTITUDE) * 100);
        progressFillRef.current.style.width = `${pct.toFixed(1)}%`;
      }

      if (chainDistRef.current) chainDistRef.current.textContent = `${chainDist.toFixed(1)}m`;
      if (chainMaxRef.current) chainMaxRef.current.textContent = `${effLen.toFixed(1)}m`;
      if (winchLenRef.current) winchLenRef.current.textContent = `${effLen.toFixed(1)}m`;

      const isTaut = tension > 0.45 || winching;
      if (chainBarRef.current) {
        chainBarRef.current.classList.toggle('hud-chain-taut', isTaut);
      }
      if (chainFillRef.current) {
        const cPct = Math.min(100, (chainDist / effLen) * 100);
        chainFillRef.current.style.width = `${cPct.toFixed(1)}%`;
        chainFillRef.current.style.background = winching
          ? 'linear-gradient(90deg, #ffe26a, #ff9924)'
          : isTaut
            ? 'linear-gradient(90deg, #f5a623, #ff5e36)'
            : 'linear-gradient(90deg, #8fd3c9, #f3d27a)';
      }

      if (showPerfOverlay) {
        const p = runtimeRef.perf;
        if (perfFpsRef.current) {
          perfFpsRef.current.textContent = `${p.fps} FPS (${p.frameMs.toFixed(1)}ms)`;
          perfFpsRef.current.style.color = p.fps >= 52 ? '#8ef5a8' : p.fps >= 35 ? '#ffd470' : '#ff7b6b';
        }
        if (perfCallsRef.current) {
          perfCallsRef.current.textContent = `${p.drawCalls}`;
          perfCallsRef.current.style.color = p.drawCalls <= 150 ? '#9ef2d8' : '#ffc870';
        }
        if (perfTrisRef.current) {
          perfTrisRef.current.textContent = `${(p.triangles / 1000).toFixed(1)}K`;
        }
        if (perfMemRef.current) {
          perfMemRef.current.textContent = `G:${p.geometries} · T:${p.textures}`;
        }
      }
    };

    syncDom();
    const id = window.setInterval(syncDom, 100); // 10Hz direct DOM updates -> zero React re-renders!
    return () => window.clearInterval(id);
  }, [endlessMode, showPerfOverlay]);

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

  return (
    <div className="hud-root">
      {pointerLocked && <div className="hud-reticle" />}

      {/* Top-Left: Altitude & 6-Biome Telemetry */}
      <div className="hud-card hud-altitude">
        <div className="hud-zone-row">
          <span className="hud-zone-dot" style={{ backgroundColor: zoneInfo.color }} />
          <span className="hud-zone-name">{zoneInfo.zh}</span>
          {endlessMode && <span className="hud-endless-pill">无尽</span>}
          <span ref={timerRef} className="hud-timer">
            00:00
          </span>
        </div>

        <div className="hud-alt-main">
          <span ref={altNumRef} className="hud-alt-num">
            0.0
          </span>
          <span className="hud-alt-unit">m</span>
          <span ref={altTargetRef} className="hud-alt-target">
            / {PHYSICS.SUMMIT_ALTITUDE}m
          </span>
        </div>

        <div className="hud-progress-track">
          <div
            ref={progressFillRef}
            className="hud-progress-fill"
            style={{ width: '0%', backgroundColor: zoneInfo.color }}
          />
        </div>

        <div className="hud-alt-meta">
          <span>
            最高纪录: <strong ref={bestAltRef}>{runtimeRef.bestAltitude.toFixed(1)}m</strong> · 主控{' '}
            <strong>#{activeLeadIndex + 1}</strong>
          </span>
          <span className="hud-cp-text">当前点: {activeCheckpointLabel}</span>
        </div>
      </div>

      {/* Bottom-Left: Minimal F3 Performance Monitor Overlay */}
      {showPerfOverlay && (
        <div className="hud-card hud-perf-overlay" data-testid="perf-overlay">
          <div className="hud-perf-header">
            <span>PERF MONITOR (F3)</span>
            <span className="hud-perf-tier">{QUALITY_LABELS[qualityTier]}</span>
          </div>
          <div className="hud-perf-row">
            <span>帧率</span>
            <span ref={perfFpsRef} className="hud-perf-val">
              60 FPS (16.6ms)
            </span>
          </div>
          <div className="hud-perf-row">
            <span>Draw Calls</span>
            <span ref={perfCallsRef} className="hud-perf-val">
              0
            </span>
          </div>
          <div className="hud-perf-row">
            <span>三角面</span>
            <span ref={perfTrisRef} className="hud-perf-val">
              0.0K
            </span>
          </div>
          <div className="hud-perf-row">
            <span>显存对象</span>
            <span ref={perfMemRef} className="hud-perf-val">
              G:0 · T:0
            </span>
          </div>
        </div>
      )}

      {/* Top-Right: Online Room Pill (when ?room= present), Live Party Resize (+ / -), Modes, Warp & Settings */}
      <div className="hud-actions">
        {roomId && (
          <button
            className={`hud-btn hud-room-pill hud-room-${roomStatus}`}
            onClick={() => {
              const rLabel = REGION_LABELS[getActiveRoomRegion()];
              const roster = session?.members.map((m) => '#' + (m.slot + 1) + ' ' + m.name).join(' · ') || '';
              showToast(`${rLabel} · ${roster}`);
            }}
            title={`线路：${REGION_LABELS[getActiveRoomRegion()]}（点击查看队员）`}
            data-testid="room-badge"
          >
            <span className="hud-room-dot" />
            <span>
              房间 <strong>{roomId.toUpperCase()}</strong>
            </span>
            <span className="hud-room-meta">
              {roomStatus === 'connected'
                ? `${roomOnlineCount}/${roomMaxPlayers} 在线 · #${roomLocalSlot + 1}${roomMode === 'host' ? '房主' : ''}`
                : roomStatus === 'connecting'
                  ? '连接中…'
                  : roomStatus === 'reconnecting'
                    ? '重连中…'
                    : '离线回退'}
            </span>
          </button>
        )}

        {!session && (
          <>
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
              title={`开启后 ${PHYSICS.SUMMIT_ALTITUDE}m 神殿之上持续生成无尽攀爬路线`}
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
          </>
        )}
        <button
          className="hud-btn"
          onClick={() => triggerReset(false)}
          title={session ? '投票提议全队复位 (R)' : '按 R 复位（Shift+R 回 0m）'}
        >
          <span className="hud-kbd">R</span>
          {session ? '提议复位' : '复位'}
        </button>

        <button
          className="hud-btn"
          data-testid="hud-mute-btn"
          aria-pressed={muted}
          onClick={() => {
            bgmEngine.unlock();
            soundEngine.unlock();
            toggleMuted();
          }}
          title="按 M 开关音乐与音效"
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

      {/* Dynamic Pulsing Active Pull Alert whenever a teammate dangles off a cliff */}
      {!anyLedgeHang && partySize > 1 && (anyDangling || activeWinching) && (
        <div className={`hud-pull-alert ${activeWinching ? 'hud-pull-alert-active' : ''}`}>
          {activeWinching ? (
            <>
              正在扎稳下盘收链拉起队友…（有效链长 <span ref={winchLenRef}>5.0m</span>）
            </>
          ) : (
            <>
              队友悬空！按住 <span className="hud-kbd">F</span> 或 <span className="hud-kbd">鼠标右键</span>{' '}
              拉起队友
            </>
          )}
        </div>
      )}

      {/* Bottom-Center: Chain Gauge & Active Winch Hint */}
      <div className="hud-bottom">
        <div ref={chainBarRef} className="hud-chain-bar">
          <div className="hud-chain-labels">
            <span>
              {partySize === 1 ? (
                <>
                  独行模式 · 点右上角 <strong>+</strong> 随时组队
                </>
              ) : (
                <>
                  最长链距 <strong ref={chainDistRef}>1.7m</strong> / <span ref={chainMaxRef}>5.0m</span>
                </>
              )}
            </span>
            <span>
              {activeWinching
                ? '正在收链拉人（松开恢复链长）'
                : partySize > 1
                  ? session
                    ? '站稳后按 F 或右键拉人 · R 复位投票'
                    : '按住 F / 右键 拉人 · Q 切人 · F3 帧率'
                  : pointerLocked
                    ? 'FPS 视角已锁定 · 滚轮调距 · F3 帧率'
                    : '单击画面锁定鼠标转向 · ESC 设置 · F3 帧率'}
            </span>
          </div>
          {partySize > 1 && (
            <div className="hud-chain-track">
              <div ref={chainFillRef} className="hud-chain-fill" style={{ width: '32%' }} />
            </div>
          )}
        </div>
      </div>

      {/* ESC Pause, Quality & Settings Menu */}
      {pauseMenuOpen && (
        <div className="hud-modal-backdrop" onClick={() => setPauseMenuOpen(false)}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hud-modal-eyebrow">
              {session ? '在线合作 · 游戏仍在继续' : '暂停 · ESC 设置菜单'}
            </div>
            <h2>云链浮迹 · 画质与操控设置</h2>
            {session && (
              <p>
                {session.casual ? '存档点复活' : '硬核模式'} ·{' '}
                {session.members.map((m) => m.name).join(' / ')}
              </p>
            )}

            {/* Quality Preset Selector (流畅 / 高清 / 极致) */}
            <div className="hud-quality-group">
              <div className="hud-quality-head">
                <span>画面品质预设</span>
                <span className="hud-quality-desc">
                  {qualityTier === 'low'
                    ? '无后处理 + 轻草海 · 低配极限流畅'
                    : qualityTier === 'ultra'
                      ? 'N8AO 遮蔽 + 2K 阴影 + 超密草海'
                      : '推荐默认 · 轻 Bloom + 立体草海稳 60 FPS'}
                </span>
              </div>
              <div className="hud-quality-pills">
                {(['low', 'high', 'ultra'] as QualityTier[]).map((tier) => (
                  <button
                    key={tier}
                    className={`hud-quality-pill ${qualityTier === tier ? 'hud-quality-pill-active' : ''}`}
                    onClick={() => setQualityTier(tier)}
                  >
                    {QUALITY_LABELS[tier]}
                  </button>
                ))}
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                columnGap: 16,
                rowGap: 10,
                marginBottom: 14,
              }}
            >
              <div className="hud-slider-group" style={{ marginBottom: 0 }}>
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

              <div className="hud-slider-group" style={{ marginBottom: 0 }}>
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

              <div className="hud-slider-group" style={{ marginBottom: 0 }}>
                <label>
                  <span>背景音乐音量</span>
                  <strong>{Math.round(bgmVolume * 100)}%</strong>
                </label>
                <input
                  type="range"
                  data-testid="bgm-volume-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(bgmVolume * 100)}
                  onChange={(e) => {
                    bgmEngine.unlock();
                    setBgmVolume(Number.parseFloat(e.target.value) / 100);
                  }}
                />
              </div>

              <div className="hud-slider-group" style={{ marginBottom: 0 }}>
                <label>
                  <span>音效音量</span>
                  <strong>{Math.round(sfxVolume * 100)}%</strong>
                </label>
                <input
                  type="range"
                  data-testid="sfx-volume-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(sfxVolume * 100)}
                  onChange={(e) => {
                    soundEngine.unlock();
                    setSfxVolume(Number.parseFloat(e.target.value) / 100);
                  }}
                />
              </div>
            </div>

            <div className="hud-pause-grid">
              <button className="hud-btn" onClick={togglePerfOverlay}>
                F3 性能监视器：{showPerfOverlay ? '已开启' : '关闭'}
              </button>
              {!session && (
                <>
                  <button className="hud-btn" onClick={toggleEndlessMode}>
                    无尽攀爬模式：{endlessMode ? '已开启' : '关闭'}
                  </button>
                  <button
                    className="hud-btn"
                    onClick={addPartyMember}
                    disabled={partySize >= PHYSICS.MAX_PARTY_SIZE}
                  >
                    + 增加串链队友（当前 {partySize} 人）
                  </button>
                  <button className="hud-btn" onClick={removePartyMember} disabled={partySize <= 1}>
                    − 减少队尾队友
                  </button>
                  <button className="hud-btn" onClick={toggleControlMode}>
                    控制模式：{controlMode === 'ai' ? 'AI 协同' : '本地双控'}
                  </button>
                  <button className="hud-btn" onClick={toggleCasualCheckpoints}>
                    休闲存档点：{casualCheckpoints ? '开启' : '关闭'}
                  </button>
                </>
              )}
              {session && session.slot === session.hostSlot && (
                <button
                  className="hud-btn"
                  onClick={() => {
                    if (confirm('结束本次攀登并带全队回大厅？')) sendAction({ type: 'lobby' });
                  }}
                >
                  全队返回大厅
                </button>
              )}
              <button
                className="hud-btn"
                onClick={() => {
                  if (session) {
                    if (confirm('退出后全队将返回大厅，确定退出？')) leaveRoom();
                  } else location.replace('/');
                }}
              >
                {session ? '退出房间' : '返回主菜单'}
              </button>
              <button className="hud-btn" onClick={() => triggerReset(false)}>
                {session ? '提议全队复位 (R)' : '复位至当前存档点 (R)'}
              </button>
              <button className="hud-btn" onClick={toggleHelp}>
                完整操作与 6 区段说明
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
                <strong>边缘抓握与攀爬</strong>：滞空贴近平台沿自动抓边悬挂，按 <strong>W / 空格</strong>{' '}
                翻爬上岸，<strong>A / D</strong> 沿边横移，<strong>S</strong> 松手下落。
              </li>
              <li>
                <strong>主动拉起队友</strong>：当队友悬空时，站稳平台并按住 <strong>F</strong> 或{' '}
                <strong>鼠标右键</strong>，扎稳防滑平稳绞紧锁链拽回队友（靠近台沿自动触发抓边上岸）！
              </li>
              {session ? (
                <li>
                  联机时按 R 复位投票，Esc
                  打开菜单不会暂停。队员断线后暂停等待重连，主动退出会让全队回到大厅。
                </li>
              ) : (
                <li>按 + 或 − 增减本地角色，Q 切换主控，Tab 切换本地双控。</li>
              )}
              <li>
                <strong>性能与视角</strong>：单击锁定 FPS 自由视角，滚轮调距，按 <strong>F3</strong>{' '}
                切换实时性能监视浮窗（FPS / Draw Calls / 三角面），<code>ESC</code>{' '}
                切换流畅/高清/极致三档画质。
              </li>
            </ul>
            <button className="hud-btn hud-btn-primary" onClick={toggleHelp}>
              继续攀登
            </button>
          </div>
        </div>
      )}

      {/* Summit Victory Banner */}
      {!session && summitReached && !endlessMode && (
        <div className="hud-summit-card">
          <div className="hud-summit-eyebrow">SUMMIT REACHED · {PHYSICS.SUMMIT_ALTITUDE}m</div>
          <h2>登顶苍穹金色神殿</h2>
          <p>
            {partySize} 人锁链征服 {LEVEL_STAGES.length} 级立体关卡耗时{' '}
            <strong>{formatTime(summitTimeSec ?? runtimeRef.elapsedSec)}</strong>，最高海拔{' '}
            <strong>{runtimeRef.bestAltitude.toFixed(1)}m</strong>
          </p>
          <div className="hud-summit-actions">
            <button className="hud-btn hud-btn-primary" onClick={toggleEndlessMode}>
              开启无尽攀爬 ({PHYSICS.SUMMIT_ALTITUDE}m → ∞)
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
