import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CHECKPOINT_LIST } from '../level/levelData';
import { getMenu, watchSession } from '../network/syncProtocol';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { bgmEngine } from '../audio/bgmEngine';
import { soundEngine } from '../audio/soundEngine';
import { getNextCameraPreset, setActiveInputDevice } from '../input/inputState';
import { detectTouchCapable, resetTouchState, touchState } from '../input/touchState';
import { useI18n } from '../i18n';
import './touch.css';

const JOYSTICK_RADIUS = 54;
const JOYSTICK_DEADZONE = 0.12;
const SPRINT_LOCK_RATIO = 1.22;

export interface TouchControlsProps {
  enabled?: boolean;
}

export function TouchControls({ enabled = true }: TouchControlsProps) {
  const { t } = useI18n();
  const { session } = useSyncExternalStore(watchSession, getMenu);

  const touchControlsMode = useGameStore((s) => s.touchControlsMode);
  const pauseMenuOpen = useGameStore((s) => s.pauseMenuOpen);
  const showHelp = useGameStore((s) => s.showHelp);
  const gameMode = useGameStore((s) => s.gameMode);
  const aiChaseStatus = useGameStore((s) => s.aiChaseStatus);
  const partySize = useGameStore((s) => s.partySize);
  const anyDangling = useGameStore((s) => s.anyDangling);
  const activeWinching = useGameStore((s) => s.activeWinching);
  const casualCheckpoints = useGameStore((s) => s.casualCheckpoints);
  const activeCheckpointId = useGameStore((s) => s.activeCheckpointId);
  const muted = useGameStore((s) => s.muted);

  const triggerReset = useGameStore((s) => s.triggerReset);
  const requestWarp = useGameStore((s) => s.requestWarp);
  const setPauseMenuOpen = useGameStore((s) => s.setPauseMenuOpen);
  const toggleMuted = useGameStore((s) => s.toggleMuted);
  const setCameraDistance = useGameStore((s) => s.setCameraDistance);
  const showToast = useGameStore((s) => s.showToast);

  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchCapable());
  const [isPortrait, setIsPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth && window.innerWidth <= 680 : false
  );
  const [dismissPortrait, setDismissPortrait] = useState(false);
  const [showWarpSheet, setShowWarpSheet] = useState(false);

  // Visual joystick states (only updated on touch gestures)
  const [joyVisible, setJoyVisible] = useState(false);
  const [joyOrigin, setJoyOrigin] = useState({ x: 96, y: 260 });
  const [joyKnob, setJoyKnob] = useState({ x: 0, y: 0 });
  const [sprintLocked, setSprintLocked] = useState(false);
  const [jumpPressed, setJumpPressed] = useState(false);
  const [winchPressed, setWinchPressed] = useState(false);

  const joyPointerIdRef = useRef<number | null>(null);
  const joyOriginRef = useRef({ x: 96, y: 260 });
  const camPointerIdRef = useRef<number | null>(null);
  const camLastPosRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const updateMedia = () => {
      setIsTouchDevice(detectTouchCapable());
      setIsPortrait(window.innerHeight > window.innerWidth && window.innerWidth <= 680);
    };
    updateMedia();
    window.addEventListener('resize', updateMedia);
    window.addEventListener('orientationchange', updateMedia);
    const mq = window.matchMedia?.('(pointer: coarse)');
    mq?.addEventListener?.('change', updateMedia);
    return () => {
      window.removeEventListener('resize', updateMedia);
      window.removeEventListener('orientationchange', updateMedia);
      mq?.removeEventListener?.('change', updateMedia);
    };
  }, []);

  const isAiChase = gameMode === 'ai_chase';
  const isOnlineChase = gameMode === 'online_chase' || session?.mode === 'chase';
  const isChaseMode = isAiChase || isOnlineChase;
  const chaseFinished = isAiChase && (aiChaseStatus === 'caught' || aiChaseStatus === 'escaped');

  const shouldRender =
    enabled &&
    !pauseMenuOpen &&
    !showHelp &&
    !chaseFinished &&
    (touchControlsMode === 'on' || (touchControlsMode === 'auto' && isTouchDevice));

  useEffect(() => {
    if (!shouldRender) {
      joyPointerIdRef.current = null;
      camPointerIdRef.current = null;
      setJoyVisible(false);
      setJoyKnob({ x: 0, y: 0 });
      setSprintLocked(false);
      setJumpPressed(false);
      setWinchPressed(false);
      setShowWarpSheet(false);
      resetTouchState();
    }
  }, [shouldRender]);

  useEffect(() => {
    return () => {
      resetTouchState();
    };
  }, []);

  if (!shouldRender) return null;

  const unlockAudio = () => {
    soundEngine.unlock();
    bgmEngine.unlock();
    setActiveInputDevice('touch');
  };

  // ==================== LEFT ZONE: DYNAMIC FLOATING VIRTUAL JOYSTICK ====================
  const handleLeftPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== null) return;
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    joyPointerIdRef.current = e.pointerId;

    // Tapping left zone cancels active sprint lock cleanly before re-tracking thumb
    if (touchState.sprintLocked) {
      touchState.sprintLocked = false;
      setSprintLocked(false);
    }

    const ox = e.clientX;
    const oy = e.clientY;
    joyOriginRef.current = { x: ox, y: oy };
    setJoyOrigin({ x: ox, y: oy });
    setJoyKnob({ x: 0, y: 0 });
    setJoyVisible(true);
    touchState.active = true;
    touchState.moveX = 0;
    touchState.moveZ = 0;
  };

  const handleLeftPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    const dx = e.clientX - joyOriginRef.current.x;
    const dy = e.clientY - joyOriginRef.current.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(JOYSTICK_RADIUS, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.001 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 0.001 ? Math.sin(angle) * clampedDist : 0;
    setJoyKnob({ x: kx, y: ky });

    const norm = Math.min(1, dist / JOYSTICK_RADIUS);
    if (norm <= JOYSTICK_DEADZONE) {
      touchState.moveX = 0;
      touchState.moveZ = 0;
      if (touchState.sprintLocked) {
        touchState.sprintLocked = false;
        setSprintLocked(false);
      }
      return;
    }

    const scaled = (norm - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
    const dirX = dx / dist;
    const dirY = dy / dist;
    touchState.moveX = dirX * scaled;
    touchState.moveZ = -dirY * scaled; // Up on screen = forward (+Z)

    // Sprint Lock when dragged far upward beyond outer ring
    const inSprintArc = dist >= JOYSTICK_RADIUS * SPRINT_LOCK_RATIO && -dirY > 0.72;
    if (inSprintArc !== touchState.sprintLocked) {
      touchState.sprintLocked = inSprintArc;
      setSprintLocked(inSprintArc);
    }
  };

  const handleLeftPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    joyPointerIdRef.current = null;
    setJoyVisible(false);
    setJoyKnob({ x: 0, y: 0 });
    touchState.active = false;

    if (touchState.sprintLocked) {
      touchState.moveX = 0;
      touchState.moveZ = 1;
    } else {
      touchState.moveX = 0;
      touchState.moveZ = 0;
    }
  };

  // ==================== RIGHT ZONE: DEADZONE-FREE TOUCH CAMERA ORBIT ====================
  const handleRightPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (camPointerIdRef.current !== null) return;
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    camPointerIdRef.current = e.pointerId;
    camLastPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleRightPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (camPointerIdRef.current !== e.pointerId) return;
    const dx = e.clientX - camLastPosRef.current.x;
    const dy = e.clientY - camLastPosRef.current.y;
    camLastPosRef.current = { x: e.clientX, y: e.clientY };

    const sens = 0.0046 * runtimeRef.mouseSensitivity;
    touchState.cameraDeltaYaw -= dx * sens;
    touchState.cameraDeltaPitch += dy * sens * 0.85;
  };

  const handleRightPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (camPointerIdRef.current !== e.pointerId) return;
    camPointerIdRef.current = null;
  };

  // ==================== ERGONOMIC JUMP BUTTON (TRACKS HOLD FOR JUMP CUT!) ====================
  const handleJumpDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    touchState.jumpHeld = true;
    touchState.jumpJustPressed = true;
    setJumpPressed(true);
    try {
      navigator.vibrate?.(8);
    } catch {
      // ignore vibration unsupported
    }
  };

  const handleJumpEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    touchState.jumpHeld = false;
    setJumpPressed(false);
  };

  // ==================== CO-OP WINCH / BRACE BUTTON ====================
  const handleWinchDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    unlockAudio();
    e.currentTarget.setPointerCapture(e.pointerId);
    touchState.winchHeld = true;
    setWinchPressed(true);
  };

  const handleWinchEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    touchState.winchHeld = false;
    setWinchPressed(false);
  };

  const handleCameraCycle = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    unlockAudio();
    const next = getNextCameraPreset(runtimeRef.cameraDistance, 1);
    setCameraDistance(next.distance);
    soundEngine.playUiClick();
    const label =
      next.key === 'close'
        ? t('hud.cameraClose')
        : next.key === 'wide'
          ? t('hud.cameraWide')
          : t('hud.cameraStandard');
    showToast(t('hud.cameraPresetToast', { preset: label, dist: next.distance.toFixed(1) }));
  };

  const showCoopWinch = !isChaseMode && partySize > 1;
  const showWarpBtn = !session && !isChaseMode && casualCheckpoints;

  return (
    <div className="touch-root" data-testid="touch-controls">
      {/* Subtle Portrait Recommendation Banner (non-blocking) */}
      {isPortrait && !dismissPortrait && (
        <div className="touch-portrait-banner">
          <span>{t('touch.rotateHint')}</span>
          <button
            type="button"
            className="touch-portrait-dismiss"
            onClick={() => setDismissPortrait(true)}
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>
      )}

      {/* Left 46%: Dynamic Floating Virtual Joystick Surface */}
      <div
        className="touch-zone-left"
        data-testid="touch-joystick-zone"
        onPointerDown={handleLeftPointerDown}
        onPointerMove={handleLeftPointerMove}
        onPointerUp={handleLeftPointerEnd}
        onPointerCancel={handleLeftPointerEnd}
        onLostPointerCapture={handleLeftPointerEnd}
      >
        {/* Resting faint visual thumb anchor */}
        {!joyVisible && (
          <div className={`touch-joy-anchor ${sprintLocked ? 'is-sprint-locked' : ''}`}>
            <div className="touch-joy-anchor-dot" />
            {sprintLocked && <span className="touch-sprint-tag">{t('touch.sprintLocked')}</span>}
          </div>
        )}

        {/* Active floating joystick ring */}
        {joyVisible && (
          <div
            className={`touch-joy-base ${sprintLocked ? 'is-sprint-locked' : ''}`}
            style={{ left: `${joyOrigin.x}px`, top: `${joyOrigin.y}px` }}
          >
            {sprintLocked && <span className="touch-sprint-tag">{t('touch.sprintLocked')}</span>}
            <div
              className="touch-joy-knob"
              style={{ transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)` }}
            />
          </div>
        )}
      </div>

      {/* Right 54%: Deadzone-Free Camera Drag Surface */}
      <div
        className="touch-zone-right"
        data-testid="touch-camera-zone"
        onPointerDown={handleRightPointerDown}
        onPointerMove={handleRightPointerMove}
        onPointerUp={handleRightPointerEnd}
        onPointerCancel={handleRightPointerEnd}
        onLostPointerCapture={handleRightPointerEnd}
      />

      {/* Compact Top-Right Utility Controls (Pause, Mute, Cam View) */}
      <div className="touch-top-utility">
        <button
          type="button"
          className="touch-mini-btn"
          data-testid="touch-cam-btn"
          onPointerDown={handleCameraCycle}
          aria-label={t('touch.cam')}
        >
          {t('touch.cam')}
        </button>
        <button
          type="button"
          className={`touch-mini-btn ${muted ? 'is-active' : ''}`}
          data-testid="touch-mute-btn"
          onPointerDown={(e) => {
            e.stopPropagation();
            unlockAudio();
            toggleMuted();
            soundEngine.playUiClick();
          }}
          aria-label={t('touch.mute')}
        >
          {muted ? t('hud.muted') : t('hud.sound')}
        </button>
        <button
          type="button"
          className="touch-mini-btn"
          data-testid="touch-pause-btn"
          onPointerDown={(e) => {
            e.stopPropagation();
            unlockAudio();
            soundEngine.playUiClick();
            setPauseMenuOpen(true);
          }}
          aria-label={t('touch.pause')}
        >
          {t('touch.pause')}
        </button>
      </div>

      {/* Bottom-Right Ergonomic Action Cluster (keeps bottom-center 100% clear!) */}
      <div className="touch-action-cluster">
        <div className="touch-secondary-arc">
          {showCoopWinch && (
            <button
              type="button"
              className={`touch-sec-btn ${winchPressed || activeWinching ? 'is-pressed' : ''} ${anyDangling ? 'is-urgent' : ''}`}
              data-testid="touch-winch-btn"
              onPointerDown={handleWinchDown}
              onPointerUp={handleWinchEnd}
              onPointerCancel={handleWinchEnd}
              onLostPointerCapture={handleWinchEnd}
            >
              {t('touch.winch')}
            </button>
          )}

          {showWarpBtn && (
            <button
              type="button"
              className={`touch-sec-btn ${showWarpSheet ? 'is-pressed' : ''}`}
              data-testid="touch-warp-btn"
              onPointerDown={(e) => {
                e.stopPropagation();
                unlockAudio();
                soundEngine.playUiClick();
                setShowWarpSheet((v) => !v);
              }}
            >
              {t('touch.warp')}
            </button>
          )}

          <button
            type="button"
            className="touch-sec-btn"
            data-testid="touch-reset-btn"
            onPointerDown={(e) => {
              e.stopPropagation();
              unlockAudio();
              soundEngine.playUiClick();
              triggerReset(false);
            }}
          >
            {t('touch.reset')}
          </button>
        </div>

        <button
          type="button"
          className={`touch-jump-btn ${jumpPressed ? 'is-pressed' : ''}`}
          data-testid="touch-jump-btn"
          onPointerDown={handleJumpDown}
          onPointerUp={handleJumpEnd}
          onPointerCancel={handleJumpEnd}
          onLostPointerCapture={handleJumpEnd}
          aria-label={t('touch.jump')}
        >
          <span className="touch-jump-arrow">▲</span>
          <span className="touch-jump-label">{t('touch.jump')}</span>
        </button>
      </div>

      {/* Compact Touch Warp Drawer */}
      {showWarpSheet && showWarpBtn && (
        <div
          className="touch-warp-sheet"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="touch-warp-head">
            <span>{t('hud.warpLabel')}</span>
            <button type="button" onClick={() => setShowWarpSheet(false)}>
              ×
            </button>
          </div>
          <div className="touch-warp-list">
            {CHECKPOINT_LIST.map((cp) => (
              <button
                key={cp.id}
                type="button"
                className={`touch-warp-item ${activeCheckpointId === cp.id ? 'is-current' : ''}`}
                onClick={() => {
                  unlockAudio();
                  soundEngine.playUiClick();
                  requestWarp(cp.spawnPos, cp.label, cp.id);
                  setShowWarpSheet(false);
                }}
              >
                {cp.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
