import { useEffect, useRef, useState } from 'react';
import { runtimeRef, useGameStore } from '../store/gameStore';
import { useActiveInputDevice } from '../input/inputState';
import { soundEngine } from '../audio/soundEngine';
import { useI18n } from '../i18n';

const ONBOARDING_SEEN_KEY = 'skychain_onboarding_seen_v1';
const ONBOARDING_LEGACY_KEY = 'skychain_onboarding_done';
const AUTO_DISMISS_MS = 30_000;

function hasSeenOnboarding(): boolean {
  try {
    return (
      window.localStorage.getItem(ONBOARDING_SEEN_KEY) === '1' ||
      window.localStorage.getItem(ONBOARDING_LEGACY_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function markOnboardingSeen(): void {
  try {
    window.localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
    window.localStorage.setItem(ONBOARDING_LEGACY_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export interface OnboardingOverlayProps {
  active?: boolean;
  onComplete?: () => void;
}

interface StepState {
  jump: boolean;
  shortHop: boolean;
  airSteer: boolean;
  landingRing: boolean;
}

const INITIAL_STEPS: StepState = {
  jump: false,
  shortHop: false,
  airSteer: false,
  landingRing: false,
};

/**
 * Lightweight, non-intrusive 30-second first-run interactive hints overlay.
 * Positioned along the middle-left edge so the character & lower-center landing ring stay 100% unobstructed.
 */
export function OnboardingOverlay({ active = true, onComplete }: OnboardingOverlayProps) {
  const { t } = useI18n();
  const device = useActiveInputDevice();
  const replayNonce = useGameStore((s) => s.onboardingReplayNonce);
  const pauseMenuOpen = useGameStore((s) => s.pauseMenuOpen);

  const [visible, setVisible] = useState<boolean>(() => active && !hasSeenOnboarding());
  const [fading, setFading] = useState(false);
  const [steps, setSteps] = useState<StepState>(INITIAL_STEPS);

  const lastReplayRef = useRef(replayNonce);
  const dismissTimerRef = useRef<number | null>(null);

  const dismiss = () => {
    markOnboardingSeen();
    setFading(true);
    window.setTimeout(() => {
      setVisible(false);
      setFading(false);
      onComplete?.();
    }, 280);
  };

  // Support manual replay from Help / Settings
  useEffect(() => {
    if (replayNonce !== lastReplayRef.current) {
      lastReplayRef.current = replayNonce;
      setSteps(INITIAL_STEPS);
      setFading(false);
      setVisible(true);
    }
  }, [replayNonce]);

  useEffect(() => {
    if (!active || !visible) return;

    // Auto-dismiss after 30s so it never lingers on screen
    const timeoutId = window.setTimeout(() => {
      dismiss();
    }, AUTO_DISMISS_MS);

    let prevGrounded = true;
    let airborneSec = 0;
    let jumpCount = 0;
    let peakAirVy = 0;
    let airStartHeading = 0;
    let airHeadingSet = false;
    const done: StepState = { ...INITIAL_STEPS };

    const pollId = window.setInterval(() => {
      if (useGameStore.getState().pauseMenuOpen) return;
      const leadIdx = Math.min(runtimeRef.activeLeadIndex, runtimeRef.partySize - 1);
      const m = runtimeRef.party[leadIdx];
      if (!m) return;

      const grounded = m.grounded;
      const vy = m.vel.y;
      const hSpd = Math.hypot(m.vel.x, m.vel.z);
      let changed = false;

      if (!grounded) {
        if (prevGrounded && vy > 3.5) {
          jumpCount += 1;
          airborneSec = 0;
          peakAirVy = vy;
          airHeadingSet = false;
          if (!done.jump) {
            done.jump = true;
            changed = true;
          }
        }
        airborneSec += 0.1;
        if (vy > peakAirVy) peakAirVy = vy;

        // Detect mid-air directional steering (heading turn > 18 deg while moving airborne)
        if (!done.airSteer && hSpd > 2.2) {
          const heading = Math.atan2(m.vel.x, m.vel.z);
          if (!airHeadingSet) {
            airStartHeading = heading;
            airHeadingSet = true;
          } else {
            let delta = heading - airStartHeading;
            while (delta > Math.PI) delta -= Math.PI * 2;
            while (delta < -Math.PI) delta += Math.PI * 2;
            if (Math.abs(delta) > 0.32) {
              done.airSteer = true;
              changed = true;
            }
          }
        }
      } else if (!prevGrounded) {
        // Just landed from an airborne arc
        if (!done.shortHop && jumpCount >= 1 && airborneSec > 0.18 && airborneSec < 0.72) {
          done.shortHop = true;
          changed = true;
        } else if (!done.shortHop && jumpCount >= 2 && airborneSec < 0.95) {
          done.shortHop = true;
          changed = true;
        }
        if (!done.landingRing && airborneSec >= 0.28) {
          done.landingRing = true;
          changed = true;
        }
        airborneSec = 0;
        airHeadingSet = false;
      }

      prevGrounded = grounded;

      if (changed) {
        setSteps({ ...done });
        if (done.jump && done.shortHop && done.airSteer && done.landingRing) {
          if (dismissTimerRef.current) window.clearTimeout(dismissTimerRef.current);
          dismissTimerRef.current = window.setTimeout(() => {
            dismiss();
          }, 1400);
        }
      }
    }, 100);

    return () => {
      window.clearTimeout(timeoutId);
      window.clearInterval(pollId);
      if (dismissTimerRef.current) window.clearTimeout(dismissTimerRef.current);
    };
  }, [active, visible]);

  if (!active || !visible || pauseMenuOpen) return null;

  const jumpGlyph =
    device.activeDevice === 'touch'
      ? t('touch.jump')
      : device.activeDevice === 'gamepad'
        ? device.gamepadStyle === 'playstation'
          ? '(✕)'
          : '(A)'
        : '[Space]';

  const allDone = steps.jump && steps.shortHop && steps.airSteer && steps.landingRing;
  const items: { key: keyof StepState; text: string }[] = [
    { key: 'jump', text: t('onboarding.stepJump', { jump: jumpGlyph }) },
    { key: 'shortHop', text: t('onboarding.stepShortHop', { jump: jumpGlyph }) },
    { key: 'airSteer', text: t('onboarding.stepAirSteer') },
    { key: 'landingRing', text: t('onboarding.stepLandingRing') },
  ];

  return (
    <aside
      className={`onboarding-card ${fading ? 'is-fading' : ''} ${allDone ? 'is-complete' : ''}`}
      data-testid="onboarding-overlay"
      aria-label={t('onboarding.title')}
    >
      <div className="onboarding-head">
        <div>
          <div className="onboarding-title">{t('onboarding.title')}</div>
          <div className="onboarding-sub">
            {allDone ? t('onboarding.allDone') : t('onboarding.subtitle')}
          </div>
        </div>
        <button
          type="button"
          className="onboarding-skip"
          data-testid="onboarding-skip-btn"
          onClick={() => {
            soundEngine.playUiClick();
            dismiss();
          }}
        >
          {t('onboarding.skip')}
        </button>
      </div>

      <ul className="onboarding-steps">
        {items.map((item) => {
          const checked = steps[item.key];
          return (
            <li key={item.key} className={`onboarding-step ${checked ? 'is-done' : ''}`}>
              <span className="onboarding-check">{checked ? '✓' : '○'}</span>
              <span>{item.text}</span>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
