import {
  clearWeakNotice,
  getActiveRoomRegion,
  getMenu,
  leaveRoom,
  REGION_LABELS,
  sendAction,
  watchSession,
} from '../network/syncProtocol';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PHYSICS, ZONE_LABELS } from '../physics/constants';
import { CHECKPOINT_LIST, LEVEL_STAGES } from '../level/levelData';
import { AI_DIFFICULTY_PROFILES } from '../physics/chaserAI';
import {
  normalizeQualityTier,
  QUALITY_PRESETS,
  runtimeRef,
  useGameStore,
  type FpsCap,
  type QualityPreset,
  type ShadowQuality,
  type TouchControlsMode,
} from '../store/gameStore';
import { bgmEngine } from '../audio/bgmEngine';
import { soundEngine } from '../audio/soundEngine';
import { useActiveInputDevice } from '../input/inputState';
import { detectTouchCapable } from '../input/touchState';
import { useI18n, type TranslationKey } from '../i18n';
import { tNetwork } from '../i18n/translations';
import {
  getPlatformCapabilities,
  notifyGameplayStart,
  notifyGameplayStop,
} from '../platform/platformAdapter';
import { toggleFullscreen } from '../platform/nativeBridge';
import { SettlementDoubleXpCard, SweetSpotOfferPill } from './TapTapAdOverlays';

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const QUALITY_LABEL_KEYS: Record<QualityPreset, TranslationKey> = {
  battery: 'settings.tierBattery',
  smooth: 'settings.tierSmooth',
  high: 'settings.tierHigh',
  ultra: 'settings.tierUltra',
};

const QUALITY_DESC_KEYS: Record<QualityPreset, TranslationKey> = {
  battery: 'settings.tierBatteryDesc',
  smooth: 'settings.tierSmoothDesc',
  high: 'settings.tierHighDesc',
  ultra: 'settings.tierUltraDesc',
};

const SHADOW_OPTIONS: readonly { value: ShadowQuality; key: TranslationKey }[] = [
  { value: 'off', key: 'settings.shadowOff' },
  { value: 'low', key: 'settings.shadowLow' },
  { value: 'medium', key: 'settings.shadowMedium' },
  { value: 'high', key: 'settings.shadowHigh' },
];

const FPS_CAP_OPTIONS: readonly FpsCap[] = [30, 60, 120, 0];

const TOUCH_MODE_OPTIONS: readonly { value: TouchControlsMode; key: TranslationKey }[] = [
  { value: 'auto', key: 'settings.touchAuto' },
  { value: 'on', key: 'settings.touchOn' },
  { value: 'off', key: 'settings.touchOff' },
];

const HINT_AUTO_FADE_MS = 5000;

/**
 * Zero-Re-Render Production Commercial HUD:
 * - High-frequency numeric telemetry writes directly to DOM refs at 10Hz from `runtimeRef`.
 * - Lower-center viewport is 100% CLEAR & UNOBSTRUCTED so the airborne foot landing projection ring
 *   remains razor-sharp even at full-jump apex!
 * - Auto-fading bottom-right corner control hint pill (fades 5s after start, recalled via H / Help)
 *   adapts glyphs live to KBM / Gamepad (Xbox & PlayStation) / Touch.
 * - Full 4-language i18n (`zh-CN`, `zh-TW`, `en`, `ja`) + 4-Tier granular graphics settings.
 */
export function HUD({ onReturnToMenu }: { onReturnToMenu?: () => void } = {}) {
  const { locale, setLocale, t, locales, localeNames } = useI18n();
  const { session, weakNotice, weakNoticeNonce } = useSyncExternalStore(watchSession, getMenu);
  const capabilities = useMemo(() => getPlatformCapabilities(), []);
  const inputDevice = useActiveInputDevice();
  const [showWarpMenu, setShowWarpMenu] = useState(false);
  const [hintsVisible, setHintsVisible] = useState(true);
  const [isTouchCapable, setIsTouchCapable] = useState<boolean>(() => detectTouchCapable());
  const [weakVisible, setWeakVisible] = useState(false);
  const [weakFading, setWeakFading] = useState(false);

  // Discrete Zustand subscriptions ONLY (no rapid numbers!)
  const gameMode = useGameStore((s) => s.gameMode);
  const aiChaseDifficulty = useGameStore((s) => s.aiChaseDifficulty);
  const aiChaseLeadMeters = useGameStore((s) => s.aiChaseLeadMeters);
  const aiChaseStatus = useGameStore((s) => s.aiChaseStatus);
  const aiChaseResult = useGameStore((s) => s.aiChaseResult);
  const restartAiChase = useGameStore((s) => s.restartAiChase);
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
  const renderScale = useGameStore((s) => s.renderScale);
  const shadowQuality = useGameStore((s) => s.shadowQuality);
  const bloomEnabled = useGameStore((s) => s.bloomEnabled);
  const grassDensity = useGameStore((s) => s.grassDensity);
  const fpsCap = useGameStore((s) => s.fpsCap);
  const touchControlsMode = useGameStore((s) => s.touchControlsMode);
  const hintRevealNonce = useGameStore((s) => s.hintRevealNonce);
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
  const setRenderScale = useGameStore((s) => s.setRenderScale);
  const setShadowQuality = useGameStore((s) => s.setShadowQuality);
  const setBloomEnabled = useGameStore((s) => s.setBloomEnabled);
  const setGrassDensity = useGameStore((s) => s.setGrassDensity);
  const setFpsCap = useGameStore((s) => s.setFpsCap);
  const setTouchControlsMode = useGameStore((s) => s.setTouchControlsMode);
  const replayOnboarding = useGameStore((s) => s.replayOnboarding);
  const revealControlHints = useGameStore((s) => s.revealControlHints);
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
  const chaseDistRef = useRef<HTMLElement>(null);
  const chaseAltDeltaRef = useRef<HTMLElement>(null);
  const chaseTimerRef = useRef<HTMLElement>(null);
  const chaseRunnerDotRef = useRef<HTMLDivElement>(null);
  const chaseChaserDotRef = useRef<HTMLDivElement>(null);
  const chaseCountdownNumRef = useRef<HTMLDivElement>(null);
  const chaseGateTextRef = useRef<HTMLDivElement>(null);
  const chaseVignetteRef = useRef<HTMLDivElement>(null);
  const chaseArrowWrapRef = useRef<HTMLDivElement>(null);
  const chaseArrowGlyphRef = useRef<HTMLSpanElement>(null);
  const chaseArrowTextRef = useRef<HTMLSpanElement>(null);
  const rttBadgeRef = useRef<HTMLDivElement>(null);
  const rttMsRef = useRef<HTMLSpanElement>(null);
  const rttRegionRef = useRef<HTMLSpanElement>(null);

  const normalizedTier = normalizeQualityTier(qualityTier);
  const isOnlineHud = Boolean(session) || roomStatus === 'connected';
  const isAiChase = gameMode === 'ai_chase';
  const isOnlineChase = gameMode === 'online_chase' || session?.mode === 'chase';
  const isChaseMode = isAiChase || isOnlineChase;
  const localChaseRole: 'runner' | 'chaser' = isOnlineChase
    ? session?.slot === (session?.runnerSlot ?? 0)
      ? 'runner'
      : 'chaser'
    : 'runner';

  const touchOverlayActive =
    touchControlsMode === 'on' || (touchControlsMode === 'auto' && isTouchCapable);

  useEffect(() => {
    const update = () => setIsTouchCapable(detectTouchCapable());
    window.addEventListener('resize', update);
    const mq = window.matchMedia?.('(pointer: coarse)');
    mq?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      mq?.removeEventListener?.('change', update);
    };
  }, []);

  // Auto-fade bottom-right control hint pill 5s after gameplay starts (re-show on H or device switch!)
  useEffect(() => {
    setHintsVisible(true);
    const id = window.setTimeout(() => setHintsVisible(false), HINT_AUTO_FADE_MS);
    return () => window.clearTimeout(id);
  }, [hintRevealNonce, inputDevice.activeDevice]);

  // Auto-fade subtle corner weak fallback notice after 3.5s (NEVER blocking, pointer-events: none)
  useEffect(() => {
    if (!weakNotice) {
      setWeakVisible(false);
      setWeakFading(false);
      return;
    }
    setWeakVisible(true);
    setWeakFading(false);
    const fadeTimer = window.setTimeout(() => setWeakFading(true), 3100);
    const clearTimer = window.setTimeout(() => {
      setWeakVisible(false);
      setWeakFading(false);
      clearWeakNotice();
    }, 3500);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(clearTimer);
    };
  }, [weakNotice, weakNoticeNonce]);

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

      if (isOnlineHud && rttBadgeRef.current) {
        const net = runtimeRef.network;
        const rtt = net.rttMs;
        const reg = net.region ?? getActiveRoomRegion();
        const hasRtt = rtt !== null && Number.isFinite(rtt) && rtt >= 0;
        const rounded = hasRtt ? Math.round(rtt) : null;
        const tier: 'pending' | 'green' | 'yellow' | 'red' =
          rounded === null ? 'pending' : rounded < 90 ? 'green' : rounded <= 160 ? 'yellow' : 'red';
        const badge = rttBadgeRef.current;
        badge.classList.toggle('hud-rtt-pending', tier === 'pending');
        badge.classList.toggle('hud-rtt-green', tier === 'green');
        badge.classList.toggle('hud-rtt-yellow', tier === 'yellow');
        badge.classList.toggle('hud-rtt-red', tier === 'red');
        badge.dataset.signal = tier;
        badge.dataset.region = reg;
        badge.title = tNetwork(locale, 'net.rttTooltip', {
          region: reg.toUpperCase(),
          jitter: Math.round(net.jitterMs),
        });
        if (rttMsRef.current) {
          rttMsRef.current.textContent = rounded === null ? tNetwork(locale, 'net.rttPending') : `${rounded} ms`;
        }
        if (rttRegionRef.current) {
          rttRegionRef.current.textContent =
            reg === 'cf' ? tNetwork(locale, 'net.regionCfShort') : tNetwork(locale, 'net.regionCnShort');
        }
      }

      if (isChaseMode) {
        const ch = runtimeRef.chase;
        if (chaseDistRef.current) {
          chaseDistRef.current.textContent = `${ch.dist3D.toFixed(1)}m`;
          chaseDistRef.current.style.color =
            ch.dist3D < 10 ? '#ff6470' : ch.dist3D < 15 ? '#ffb85c' : '#96f7c2';
        }
        if (chaseAltDeltaRef.current) {
          const sign = ch.altDelta >= 0 ? '+' : '';
          chaseAltDeltaRef.current.textContent = `${sign}${ch.altDelta.toFixed(1)}m`;
        }
        if (chaseTimerRef.current) {
          chaseTimerRef.current.textContent = ch.isOnline
            ? t('hud.chaseRemaining', { time: formatTime(ch.remainingSec) })
            : t('hud.chaseSurvived', { time: formatTime(elapsed) });
        }
        if (chaseRunnerDotRef.current) {
          const rPct = Math.min(100, Math.max(0, (ch.runnerAltitude / PHYSICS.SUMMIT_ALTITUDE) * 100));
          chaseRunnerDotRef.current.style.left = `${rPct.toFixed(1)}%`;
        }
        if (chaseChaserDotRef.current) {
          const cPct = Math.min(100, Math.max(0, (ch.chaserAltitude / PHYSICS.SUMMIT_ALTITUDE) * 100));
          chaseChaserDotRef.current.style.left = `${cPct.toFixed(1)}%`;
        }
        if (chaseCountdownNumRef.current) {
          const showCd = !ch.isOnline && ch.countdownSec > 0.02;
          chaseCountdownNumRef.current.style.display = showCd ? 'flex' : 'none';
          if (showCd) {
            chaseCountdownNumRef.current.textContent = String(Math.ceil(ch.countdownSec));
          }
        }
        if (chaseGateTextRef.current) {
          const showGate = ch.isOnline && ch.countdownSec > 0.05;
          chaseGateTextRef.current.style.display = showGate ? 'block' : 'none';
          if (showGate) {
            chaseGateTextRef.current.textContent =
              ch.localRole === 'chaser'
                ? t('hud.chaseGateLocked', { sec: ch.countdownSec.toFixed(1) })
                : t('hud.chaseHeadStart', { sec: ch.countdownSec.toFixed(1) });
          }
        }
        if (chaseVignetteRef.current) {
          const op =
            ch.localRole === 'runner' && ch.dangerRatio > 0.02 ? Math.min(0.88, ch.dangerRatio * 0.85) : 0;
          chaseVignetteRef.current.style.opacity = op.toFixed(2);
        }
        if (chaseArrowWrapRef.current && chaseArrowGlyphRef.current && chaseArrowTextRef.current) {
          const showArrow =
            (ch.localRole === 'runner' && ch.dist3D < 15.0) ||
            (ch.isOnline && ch.localRole === 'chaser');
          chaseArrowWrapRef.current.style.display = showArrow ? 'flex' : 'none';
          if (showArrow) {
            const deg = (ch.threatAngleRad * 180) / Math.PI;
            chaseArrowGlyphRef.current.style.transform = `rotate(${deg.toFixed(0)}deg)`;
            const vHint =
              ch.threatVertical > 0
                ? t('hud.chaseDirAbove')
                : ch.threatVertical < 0
                  ? t('hud.chaseDirBelow')
                  : t('hud.chaseDirSame');
            chaseArrowTextRef.current.textContent =
              ch.localRole === 'runner'
                ? t('hud.chaseApproaching', { dist: ch.dist3D.toFixed(1), dir: vHint })
                : t('hud.chaseTargetCompass', { dist: ch.dist3D.toFixed(1), dir: vHint });
          }
        }
      }
    };

    syncDom();
    const id = window.setInterval(syncDom, 100);
    return () => window.clearInterval(id);
  }, [endlessMode, showPerfOverlay, isChaseMode, isOnlineHud, locale, t]);

  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => clearToast(), 3200);
    return () => window.clearTimeout(id);
  }, [toastNonce, toastMessage, clearToast]);

  const resumePointerLock = () => {
    soundEngine.playUiClick();
    setPauseMenuOpen(false);
    notifyGameplayStart();
    if (!touchOverlayActive) {
      window.dispatchEvent(new Event('skychain:lock-pointer'));
    }
  };

  const handleReturnToMenu = () => {
    notifyGameplayStop();
    if (onReturnToMenu) {
      onReturnToMenu();
    } else {
      location.replace(`${window.location.pathname}${window.location.search}`);
    }
  };

  const zoneColor = ZONE_LABELS[zone].color;
  const zoneName = t(`zone.${zone}` as TranslationKey);
  const aiDiffLabel =
    aiChaseDifficulty === 'standard'
      ? t('menu.aiDiffStandard')
      : aiChaseDifficulty === 'hunter'
        ? t('menu.aiDiffHunter')
        : t('menu.aiDiffPressure');

  const isGamepad = inputDevice.activeDevice === 'gamepad';
  const isPlayStation = inputDevice.gamepadStyle === 'playstation';
  const gpJumpGlyph = isPlayStation ? '✕' : 'A';
  const gpResetGlyph = isPlayStation ? '○' : 'B';
  const gpWinchGlyph = isPlayStation ? '□ / L2' : 'X / LT';
  const resetGlyph = isGamepad ? gpResetGlyph : 'R';
  const pauseGlyph = isGamepad ? (isPlayStation ? 'OPT' : 'START') : 'ESC';
  const climbGlyph = isGamepad ? `(${gpJumpGlyph})` : 'Space / W';
  const shimmyGlyph = isGamepad ? 'LS' : 'A / D';
  const dropGlyph = isGamepad ? 'LS ↓' : 'S';
  const winchGlyph = isGamepad ? `(${gpWinchGlyph})` : 'F / RMB';

  const displayCheckpoint =
    activeCheckpointId === 'start' ? t('hud.startCheckpoint') : activeCheckpointLabel;

  return (
    <div className="hud-root">
      {pointerLocked && !touchOverlayActive && <div className="hud-reticle" />}

      {/* Chase Mode Crimson Danger Edge Vignette */}
      {isChaseMode && (
        <div
          ref={chaseVignetteRef}
          className="chase-danger-vignette"
          data-testid="chase-danger-vignette"
          style={{ opacity: 0 }}
        />
      )}

      {/* Chase Mode Top-Center Telemetry & Dual Progress Bar */}
      {isChaseMode && (
        <div className="hud-card hud-chase-banner" data-testid="chase-hud">
          <div className="hud-chase-top">
            <span
              className={`hud-chase-role ${localChaseRole === 'chaser' ? 'is-chaser' : 'is-runner'}`}
              data-testid="chase-role-badge"
            >
              {localChaseRole === 'chaser' ? t('hud.chaseRoleChaser') : t('hud.chaseRoleRunner')}
            </span>
            <span className="hud-chase-mode-tag">
              {isOnlineChase
                ? t('hud.chaseOnlineTag')
                : t('hud.chaseAiTag', { diff: aiDiffLabel, lead: aiChaseLeadMeters })}
            </span>
            <strong ref={chaseTimerRef} className="hud-chase-timer">
              {t('hud.chaseSurvived', { time: '00:00' })}
            </strong>
          </div>
          <div className="hud-chase-metrics">
            <span>
              {t('hud.chaseDist3d')} <strong ref={chaseDistRef}>30.0m</strong>
            </span>
            <span>
              {t('hud.chaseAltDiff')} <strong ref={chaseAltDeltaRef}>+30.0m</strong>
            </span>
            <span>{t('hud.chaseTarget', { alt: PHYSICS.SUMMIT_ALTITUDE })}</span>
          </div>
          <div className="hud-chase-track">
            <div ref={chaseChaserDotRef} className="hud-chase-marker is-chaser" style={{ left: '0%' }} />
            <div ref={chaseRunnerDotRef} className="hud-chase-marker is-runner" style={{ left: '5%' }} />
          </div>
        </div>
      )}

      {/* Chase Mode Direction Arrow */}
      {isChaseMode && (
        <div
          ref={chaseArrowWrapRef}
          className={`hud-chase-arrow ${localChaseRole === 'chaser' ? 'is-compass' : 'is-warning'}`}
          data-testid="chase-direction-arrow"
          style={{ display: 'none' }}
        >
          <span ref={chaseArrowGlyphRef} className="hud-chase-arrow-glyph">
            ▲
          </span>
          <span ref={chaseArrowTextRef}>{t('hud.chaseRoleChaser')}</span>
        </div>
      )}

      {/* AI Chase 3-Second Start Countdown */}
      {isAiChase && (
        <div
          ref={chaseCountdownNumRef}
          className="chase-countdown-overlay"
          data-testid="chase-countdown"
          style={{ display: 'none' }}
        >
          3
        </div>
      )}

      {/* Online Chase Start Gate Banner */}
      {isOnlineChase && (
        <div
          ref={chaseGateTextRef}
          className="chase-gate-banner"
          data-testid="chase-gate-banner"
          style={{ display: 'none' }}
        />
      )}

      {/* Top-Left Stack: Altitude Telemetry + Compact Coop Chain Gauge (keeps bottom-center 100% unobstructed!) */}
      <div className="hud-left-stack">
        <div className="hud-card hud-altitude">
          <div className="hud-zone-row">
            <span className="hud-zone-dot" style={{ backgroundColor: zoneColor }} />
            <span className="hud-zone-name">{zoneName}</span>
            {endlessMode && <span className="hud-endless-pill">{t('hud.endlessBadge')}</span>}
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
              style={{ width: '0%', backgroundColor: zoneColor }}
            />
          </div>

          <div className="hud-alt-meta">
            <span>
              {t('hud.bestRecord')}: <strong ref={bestAltRef}>{runtimeRef.bestAltitude.toFixed(1)}m</strong> ·{' '}
              {t('hud.leadLabel')} <strong>#{activeLeadIndex + 1}</strong>
            </span>
            <span className="hud-cp-text">
              {t('hud.checkpointLabel')}: {displayCheckpoint}
            </span>
          </div>
        </div>

        {/* Real-Time RTT Signal Pill (10Hz DOM ref, zero React re-renders, visible on desktop & mobile!) */}
        {isOnlineHud && (
          <div
            ref={rttBadgeRef}
            className="hud-rtt-pill hud-rtt-pending"
            data-testid="hud-rtt-badge"
            data-signal="pending"
            data-region={runtimeRef.network.region}
          >
            <span className="hud-rtt-dot" />
            <span ref={rttMsRef} className="hud-rtt-ms">
              {tNetwork(locale, 'net.rttPending')}
            </span>
            <span ref={rttRegionRef} className="hud-rtt-region">
              {runtimeRef.network.region === 'cf'
                ? tNetwork(locale, 'net.regionCfShort')
                : tNetwork(locale, 'net.regionCnShort')}
            </span>
          </div>
        )}

        {/* Compact Top-Left Chain Tension Bar (only in 2-4 player Co-op -> ZERO bottom-center overlap!) */}
        {!isChaseMode && partySize > 1 && (
          <div ref={chainBarRef} className="hud-chain-bar-compact" data-testid="hud-chain-gauge">
            <div className="hud-chain-labels">
              <span>{t('hud.chainMax')}</span>
              <span>
                <strong ref={chainDistRef}>1.7m</strong> / <span ref={chainMaxRef}>5.0m</span>
              </span>
            </div>
            <div className="hud-chain-track">
              <div ref={chainFillRef} className="hud-chain-fill" style={{ width: '32%' }} />
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Left: Minimal F3 Performance Monitor Overlay */}
      {showPerfOverlay && (
        <div className="hud-card hud-perf-overlay" data-testid="perf-overlay">
          <div className="hud-perf-header">
            <span>{t('hud.perfHeader')}</span>
            <span className="hud-perf-tier">{t(QUALITY_LABEL_KEYS[normalizedTier])}</span>
          </div>
          <div className="hud-perf-row">
            <span>{t('hud.perfFps')}</span>
            <span ref={perfFpsRef} className="hud-perf-val">
              60 FPS (16.6ms)
            </span>
          </div>
          <div className="hud-perf-row">
            <span>{t('hud.perfCap')}</span>
            <span className="hud-perf-val">
              {fpsCap > 0 ? `${fpsCap} FPS` : t('settings.fpsUncapped')} · {Math.round(renderScale * 100)}%
            </span>
          </div>
          <div className="hud-perf-row">
            <span>{t('hud.perfDrawCalls')}</span>
            <span ref={perfCallsRef} className="hud-perf-val">
              0
            </span>
          </div>
          <div className="hud-perf-row">
            <span>{t('hud.perfTriangles')}</span>
            <span ref={perfTrisRef} className="hud-perf-val">
              0.0K
            </span>
          </div>
          <div className="hud-perf-row">
            <span>{t('hud.perfMemory')}</span>
            <span ref={perfMemRef} className="hud-perf-val">
              G:0 · T:0
            </span>
          </div>
        </div>
      )}

      {/* Top-Right Action Bar (streamlined automatically when TouchControls owns mobile action cluster) */}
      {!touchOverlayActive && (
        <div className="hud-actions">
          {roomId && (
            <button
              className={`hud-btn hud-room-pill hud-room-${roomStatus}`}
              onClick={() => {
                soundEngine.playUiClick();
                const rLabel = REGION_LABELS[getActiveRoomRegion()];
                const roster = session?.members.map((m) => '#' + (m.slot + 1) + ' ' + m.name).join(' · ') || '';
                showToast(`${rLabel} · ${roster}`);
              }}
              data-testid="room-badge"
            >
              <span className="hud-room-dot" />
              <span>
                {t('hud.roomLabel')} <strong>{roomId.toUpperCase()}</strong>
              </span>
              <span className="hud-room-meta">
                {roomStatus === 'connected'
                  ? `${t('hud.roomOnline', { count: roomOnlineCount, max: roomMaxPlayers })} · #${roomLocalSlot + 1}${roomMode === 'host' ? ` ${t('hud.roomHost')}` : ''}`
                  : roomStatus === 'connecting'
                    ? t('hud.roomConnecting')
                    : roomStatus === 'reconnecting'
                      ? t('hud.roomReconnecting')
                      : t('hud.roomFallback')}
              </span>
            </button>
          )}

          {!session && !isAiChase && (
            <>
              <div className="hud-party-pill">
                <button
                  className="hud-party-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    removePartyMember();
                  }}
                  disabled={partySize <= 1}
                  title={t('hud.removeMemberTip')}
                >
                  −
                </button>
                <span className="hud-party-label">
                  {t('hud.partyChain', { count: partySize })}
                </span>
                <button
                  className="hud-party-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    addPartyMember();
                  }}
                  disabled={partySize >= PHYSICS.MAX_PARTY_SIZE}
                  title={t('hud.addMemberTip')}
                >
                  +
                </button>
              </div>

              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  toggleControlMode();
                }}
              >
                <span className="hud-kbd">Tab</span>
                {partySize === 1
                  ? t('hud.modeSolo')
                  : controlMode === 'ai'
                    ? t('hud.modeAiCoop')
                    : t('hud.modeLocalDual')}
              </button>

              <button
                className={`hud-btn ${endlessMode ? 'hud-btn-active' : ''}`}
                onClick={() => {
                  soundEngine.playUiClick();
                  toggleEndlessMode();
                }}
              >
                {t('hud.endlessLabel')}: {endlessMode ? t('common.on') : t('common.off')}
              </button>

              <button
                className={`hud-btn ${casualCheckpoints ? 'hud-btn-active' : ''}`}
                onClick={() => {
                  soundEngine.playUiClick();
                  toggleCasualCheckpoints();
                }}
              >
                {t('hud.checkpointsLabel')}: {casualCheckpoints ? t('common.on') : t('common.off')}
              </button>

              {casualCheckpoints && (
                <div className="hud-warp-wrap">
                  <button
                    className={`hud-btn ${showWarpMenu ? 'hud-btn-active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setShowWarpMenu((v) => !v);
                    }}
                  >
                    {t('hud.warpLabel')} ▾
                  </button>
                  {showWarpMenu && (
                    <div className="hud-warp-menu">
                      {CHECKPOINT_LIST.map((cp, idx) => (
                        <button
                          key={cp.id}
                          className={`hud-warp-item ${activeCheckpointId === cp.id ? 'hud-warp-current' : ''}`}
                          onClick={() => {
                            soundEngine.unlock();
                            soundEngine.playUiClick();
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
            onClick={() => {
              soundEngine.playUiClick();
              triggerReset(false);
            }}
          >
            <span className="hud-kbd">{resetGlyph}</span>
            {isAiChase ? t('hud.returnCheckpoint') : session ? t('hud.proposeReset') : t('hud.resetLabel')}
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
          >
            <span className="hud-kbd">M</span>
            {muted ? t('hud.muted') : t('hud.sound')}
          </button>

          <button
            className="hud-btn"
            data-testid="hud-settings-btn"
            onClick={() => {
              soundEngine.playUiClick();
              const nextOpen = !pauseMenuOpen;
              setPauseMenuOpen(nextOpen);
              if (nextOpen) notifyGameplayStop();
              else notifyGameplayStart();
            }}
          >
            <span className="hud-kbd">{pauseGlyph}</span>
            {t('hud.settings')}
          </button>
        </div>
      )}

      {/* TapTap Voluntary 60s Landing Sweet-Spot Offer Pill / Active Timer (upper viewport, keeps landing ring clear!) */}
      <SweetSpotOfferPill />

      {/* Center-Top Toast */}
      {toastMessage && <div className={`hud-toast ${isChaseMode ? 'hud-toast-chase' : ''}`}>{toastMessage}</div>}

      {/* Zero-Disruption Translucent Corner Notice for Silent CN->CF Fallback */}
      {weakVisible && weakNotice && (
        <div
          className={`weak-fallback-notice ${weakFading ? 'is-fading' : ''}`}
          data-testid="weak-fallback-notice"
          role="status"
          aria-live="polite"
        >
          <span className="weak-fallback-dot" />
          <span>{weakNotice.includes('CN') ? tNetwork(locale, 'net.silentFallbackNotice') : weakNotice}</span>
        </div>
      )}

      {/* Upper-Center Ledge Grab Prompt (kept strictly out of lower-center landing zone!) */}
      {anyLedgeHang && (
        <div className={`hud-ledge-alert ${isChaseMode ? 'is-chase' : ''}`}>
          {t('hud.ledgePrompt', { climb: climbGlyph, shimmy: shimmyGlyph, drop: dropGlyph })}
        </div>
      )}

      {/* Upper-Center Active Teammate Pull Alert (kept strictly out of lower-center landing zone!) */}
      {!isChaseMode && !anyLedgeHang && partySize > 1 && (anyDangling || activeWinching) && (
        <div className={`hud-pull-alert ${activeWinching ? 'hud-pull-alert-active' : ''}`}>
          {activeWinching ? (
            (() => {
              const parts = t('hud.winchActive', { len: '__LEN__' }).split('__LEN__');
              return (
                <>
                  {parts[0]}
                  <span ref={winchLenRef}>5.0m</span>
                  {parts[1] ?? ''}
                </>
              );
            })()
          ) : (
            t('hud.winchPrompt', { key: winchGlyph })
          )}
        </div>
      )}

      {/* Bottom-Right Minimal Auto-Fading Corner Control Hint Pill (fades after 5s, recalls with H!) */}
      {!touchOverlayActive && (
        <div className="hud-hint-corner" data-testid="hud-control-hints-wrap">
          <div
            className={`hud-hint-pill ${hintsVisible ? 'is-visible' : 'is-faded'}`}
            data-testid="hud-control-hints"
            data-device={inputDevice.activeDevice}
          >
            <span className="hud-hint-device">
              {isGamepad ? t('hud.deviceGamepad') : t('hud.deviceKbm')}
            </span>
            {isGamepad ? (
              <>
                <span>{t('hud.hintGamepadMove')}</span>
                <span>{t('hud.hintGamepadJump', { btn: `(${gpJumpGlyph})` })}</span>
                <span>{t('hud.hintGamepadReset', { btn: `(${gpResetGlyph})` })}</span>
                <span>{t('hud.hintGamepadCam')}</span>
                {!isChaseMode && partySize > 1 && <span>{t('hud.hintGamepadWinch')}</span>}
              </>
            ) : (
              <>
                <span>{t('hud.hintKbmMove')}</span>
                <span>{t('hud.hintKbmJump')}</span>
                {!isChaseMode && partySize > 1 && <span>{t('hud.hintKbmWinch')}</span>}
                <span>{t('hud.hintKbmReset')}</span>
                <span>{t('hud.hintKbmHelp')}</span>
              </>
            )}
          </div>

          <button
            type="button"
            className={`hud-hint-recall ${hintsVisible ? 'is-subtle' : ''}`}
            data-testid="hud-hint-recall-btn"
            title={t('hud.hintRecallTip')}
            onClick={() => {
              soundEngine.playUiClick();
              revealControlHints();
            }}
          >
            <span className="hud-kbd">{isGamepad ? 'BACK' : 'H'}</span>
            <span>?</span>
          </button>
        </div>
      )}

      {/* ESC Pause, 4-Tier Quality, Granular Graphics, Language & Controls Settings Modal */}
      {pauseMenuOpen && (
        <div
          className="hud-modal-backdrop"
          onClick={() => {
            setPauseMenuOpen(false);
            notifyGameplayStart();
          }}
        >
          <div className="hud-modal hud-settings-modal" data-testid="hud-settings-modal" onClick={(e) => e.stopPropagation()}>
            <div className="hud-modal-eyebrow">
              {session ? t('settings.eyebrowOnline') : t('settings.eyebrowOffline')}
            </div>
            <h2>{t('settings.title')}</h2>
            {session && (
              <p className="hud-modal-sub">
                {session.casual ? t('menu.ruleCheckpoints') : t('menu.ruleHardcore')} ·{' '}
                {session.members.map((m) => m.name).join(' / ')}
              </p>
            )}

            {/* 4-Tier Graphics Preset Selector (Battery / Smooth / High / Ultra) */}
            <div className="hud-quality-group">
              <div className="hud-quality-head">
                <span>{t('settings.graphicsPreset')}</span>
                <span className="hud-quality-desc">{t(QUALITY_DESC_KEYS[normalizedTier])}</span>
              </div>
              <div className="hud-quality-pills hud-quality-pills-4">
                {QUALITY_PRESETS.map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    data-testid={`quality-pill-${tier}`}
                    className={`hud-quality-pill ${normalizedTier === tier ? 'hud-quality-pill-active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setQualityTier(tier);
                    }}
                  >
                    {t(QUALITY_LABEL_KEYS[tier])}
                  </button>
                ))}
              </div>
            </div>

            {/* Granular Graphics Overrides */}
            <div className="hud-settings-grid">
              <div className="hud-slider-group">
                <label>
                  <span>{t('settings.renderScale')}</span>
                  <strong>{Math.round(renderScale * 100)}%</strong>
                </label>
                <input
                  type="range"
                  data-testid="render-scale-slider"
                  min={0.65}
                  max={1.5}
                  step={0.05}
                  value={renderScale}
                  onChange={(e) => setRenderScale(Number.parseFloat(e.target.value))}
                />
              </div>

              <div className="hud-slider-group">
                <label>
                  <span>{t('settings.grassDensity')}</span>
                  <strong>{Math.round(grassDensity * 100)}%</strong>
                </label>
                <input
                  type="range"
                  data-testid="grass-density-slider"
                  min={0.25}
                  max={1.0}
                  step={0.05}
                  value={grassDensity}
                  onChange={(e) => setGrassDensity(Number.parseFloat(e.target.value))}
                />
              </div>

              <div className="hud-seg-group">
                <span className="hud-seg-label">{t('settings.shadowQuality')}</span>
                <div className="hud-seg-pills" data-testid="shadow-quality-select">
                  {SHADOW_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`hud-seg-btn ${shadowQuality === opt.value ? 'is-active' : ''}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setShadowQuality(opt.value);
                      }}
                    >
                      {t(opt.key)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hud-seg-group">
                <span className="hud-seg-label">{t('settings.fpsCap')}</span>
                <div className="hud-seg-pills" data-testid="fps-cap-select">
                  {FPS_CAP_OPTIONS.map((cap) => (
                    <button
                      key={cap}
                      type="button"
                      className={`hud-seg-btn ${fpsCap === cap ? 'is-active' : ''}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setFpsCap(cap);
                      }}
                    >
                      {cap === 0 ? t('settings.fpsUncapped') : String(cap)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="hud-seg-group">
                <span className="hud-seg-label">{t('settings.bloom')}</span>
                <div className="hud-seg-pills" data-testid="bloom-toggle">
                  <button
                    type="button"
                    className={`hud-seg-btn ${bloomEnabled ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setBloomEnabled(true);
                    }}
                  >
                    {t('common.on')}
                  </button>
                  <button
                    type="button"
                    className={`hud-seg-btn ${!bloomEnabled ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setBloomEnabled(false);
                    }}
                  >
                    {t('common.off')}
                  </button>
                </div>
              </div>

              <div className="hud-seg-group">
                <span className="hud-seg-label">{t('settings.touchControls')}</span>
                <div className="hud-seg-pills" data-testid="touch-mode-select">
                  {TOUCH_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`hud-seg-btn ${touchControlsMode === opt.value ? 'is-active' : ''}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setTouchControlsMode(opt.value);
                      }}
                    >
                      {t(opt.key)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Sensitivity, Camera & Audio Sliders */}
            <div className="hud-settings-grid">
              <div className="hud-slider-group">
                <label>
                  <span>{t('settings.mouseSensitivity')}</span>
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
                  <span>{t('settings.cameraDistance')}</span>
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

              <div className="hud-slider-group">
                <label>
                  <span>{t('settings.bgmVolume')}</span>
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

              <div className="hud-slider-group">
                <label>
                  <span>{t('settings.sfxVolume')}</span>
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

            {/* Instant Live Multi-Language Selector */}
            <div className="hud-seg-group hud-lang-group">
              <span className="hud-seg-label">{t('settings.language')}</span>
              <div className="hud-seg-pills" data-testid="hud-lang-select">
                {locales.map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    data-testid={`lang-btn-${loc}`}
                    className={`hud-seg-btn ${locale === loc ? 'is-active' : ''}`}
                    onClick={() => {
                      soundEngine.playUiClick();
                      setLocale(loc);
                    }}
                  >
                    {localeNames[loc]}
                  </button>
                ))}
              </div>
            </div>

            <div className="hud-pause-grid">
              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  togglePerfOverlay();
                }}
              >
                {t('settings.perfToggle')}: {showPerfOverlay ? t('common.on') : t('common.off')}
              </button>
              {capabilities.allowCustomFullscreen && (
                <button
                  type="button"
                  className="hud-btn"
                  data-testid="hud-fullscreen-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    void toggleFullscreen();
                  }}
                >
                  {locale.startsWith('zh') ? '切换全屏' : locale === 'ja' ? 'フルスクリーン切替' : 'Toggle Fullscreen'}
                </button>
              )}
              {!session && !isAiChase && (
                <>
                  <button
                    className="hud-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      toggleEndlessMode();
                    }}
                  >
                    {t('settings.endlessToggle')}: {endlessMode ? t('common.on') : t('common.off')}
                  </button>
                  <button
                    className="hud-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      addPartyMember();
                    }}
                    disabled={partySize >= PHYSICS.MAX_PARTY_SIZE}
                  >
                    {t('settings.addMember', { count: partySize })}
                  </button>
                  <button
                    className="hud-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      removePartyMember();
                    }}
                    disabled={partySize <= 1}
                  >
                    {t('settings.removeMember')}
                  </button>
                  <button
                    className="hud-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      toggleControlMode();
                    }}
                  >
                    {t('settings.controlMode')}: {controlMode === 'ai' ? t('hud.modeAiCoop') : t('hud.modeLocalDual')}
                  </button>
                  <button
                    className="hud-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      toggleCasualCheckpoints();
                    }}
                  >
                    {t('settings.checkpointsToggle')}: {casualCheckpoints ? t('common.on') : t('common.off')}
                  </button>
                </>
              )}
              {session && session.slot === session.hostSlot && (
                <button
                  className="hud-btn"
                  onClick={() => {
                    if (confirm(t('settings.returnLobbyConfirm'))) sendAction({ type: 'lobby' });
                  }}
                >
                  {t('settings.returnLobby')}
                </button>
              )}
              <button
                className="hud-btn"
                data-testid="hud-return-menu-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  if (session) {
                    if (confirm(t('settings.leaveRoomConfirm'))) leaveRoom();
                  } else {
                    handleReturnToMenu();
                  }
                }}
              >
                {session ? t('settings.leaveRoom') : t('settings.returnMenu')}
              </button>
              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  triggerReset(false);
                }}
              >
                {session ? t('settings.proposeTeamReset') : t('settings.resetToCheckpoint')}
              </button>
              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  toggleHelp();
                }}
              >
                {t('settings.controlsHelp')}
              </button>
              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  replayOnboarding();
                }}
              >
                {t('settings.replayTutorial')}
              </button>
            </div>

            <div className="hud-modal-footer">
              <button className="hud-btn hud-btn-primary" onClick={resumePointerLock}>
                {t('settings.resumePlay')}
              </button>
              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  setPauseMenuOpen(false);
                  notifyGameplayStart();
                }}
              >
                {t('settings.closeMenuOnly')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Controls Guide */}
      {showHelp && (
        <div className="hud-modal-backdrop" onClick={toggleHelp}>
          <div className="hud-modal" onClick={(e) => e.stopPropagation()}>
            <h2>{t('help.title')}</h2>
            <ul>
              <li>
                <strong>{t('help.ledgeTitle')}</strong>: {t('help.ledgeDesc')}
              </li>
              <li>
                <strong>{t('help.winchTitle')}</strong>: {t('help.winchDesc')}
              </li>
              <li>
                <strong>{t('help.gamepadTitle')}</strong>: {t('help.gamepadDesc')}
              </li>
              <li>{session ? t('help.onlineDesc') : t('help.localDesc')}</li>
              <li>
                <strong>{t('help.perfTitle')}</strong>: {t('help.perfDesc')}
              </li>
            </ul>
            <div className="hud-modal-footer">
              <button
                className="hud-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  replayOnboarding();
                }}
              >
                {t('settings.replayTutorial')}
              </button>
              <button
                className="hud-btn hud-btn-primary"
                onClick={() => {
                  soundEngine.playUiClick();
                  toggleHelp();
                }}
              >
                {t('help.continueBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single-Player AI Chase Result Modal (Caught / Escaped) */}
      {isAiChase && (aiChaseStatus === 'caught' || aiChaseStatus === 'escaped') && aiChaseResult && (
        <div className="hud-modal-backdrop" data-testid="ai-chase-result">
          <div className="hud-modal hud-chase-result-modal">
            <div className="hud-modal-eyebrow">
              {aiChaseResult.outcome === 'escaped'
                ? t('result.chaseEscapedEyebrow')
                : t('result.chaseCaughtEyebrow')}
            </div>
            <h2>
              {aiChaseResult.outcome === 'escaped'
                ? t('result.chaseEscapedTitle')
                : t('result.chaseCaughtTitle')}
            </h2>
            <p className="hud-chase-result-desc">
              {aiChaseResult.outcome === 'escaped'
                ? t('result.chaseEscapedDesc')
                : t('result.chaseCaughtDesc')}
            </p>
            <div className="hud-chase-stats-grid">
              <div>
                <span>{t('result.survivedTime')}</span>
                <strong>{formatTime(aiChaseResult.survivalSec)}</strong>
              </div>
              <div>
                <span>{t('result.peakAltitude')}</span>
                <strong>{aiChaseResult.peakAltitude.toFixed(1)}m</strong>
              </div>
              <div>
                <span>{t('result.aiTier')}</span>
                <strong>
                  {aiChaseResult.difficulty === 'standard'
                    ? t('menu.aiDiffStandard')
                    : aiChaseResult.difficulty === 'hunter'
                      ? t('menu.aiDiffHunter')
                      : AI_DIFFICULTY_PROFILES[aiChaseResult.difficulty]
                        ? t('menu.aiDiffPressure')
                        : aiChaseResult.difficulty}
                </strong>
              </div>
              <div>
                <span>{t('result.leadStart')}</span>
                <strong>{aiChaseResult.leadMeters}m</strong>
              </div>
            </div>
            <SettlementDoubleXpCard inline />
            <div className="hud-modal-footer">
              <button
                className="hud-btn hud-btn-primary"
                data-testid="ai-chase-restart"
                onClick={() => {
                  soundEngine.playUiClick();
                  restartAiChase();
                }}
              >
                {t('result.restartChase')}
              </button>
              <button
                className="hud-btn"
                data-testid="ai-chase-return-menu"
                onClick={() => {
                  soundEngine.playUiClick();
                  handleReturnToMenu();
                }}
              >
                {t('result.returnMenu')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Summit Victory Banner */}
      {!session && !isAiChase && summitReached && !endlessMode && (
        <div className="hud-summit-card">
          <div className="hud-summit-eyebrow">
            {t('result.summitEyebrow', { alt: PHYSICS.SUMMIT_ALTITUDE })}
          </div>
          <h2>{t('result.summitTitle')}</h2>
          <p>
            {t('result.summitDesc', {
              party: partySize,
              stages: LEVEL_STAGES.length,
              time: formatTime(summitTimeSec ?? runtimeRef.elapsedSec),
              best: runtimeRef.bestAltitude.toFixed(1),
            })}
          </p>
          <SettlementDoubleXpCard inline />
          <div className="hud-summit-actions">
            <button
              className="hud-btn hud-btn-primary"
              onClick={() => {
                soundEngine.playUiClick();
                toggleEndlessMode();
              }}
            >
              {t('result.startEndless', { alt: PHYSICS.SUMMIT_ALTITUDE })}
            </button>
            <button
              className="hud-btn"
              onClick={() => {
                soundEngine.playUiClick();
                triggerReset(true);
              }}
            >
              {t('result.restartZero')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
