import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

const SPLASH_SESSION_KEY = 'skychain_splash_played_v1';

export interface BrandSplashProps {
  durationMs?: number;
  onDone?: () => void;
}

function hasPlayedThisSession(): boolean {
  try {
    return window.sessionStorage.getItem(SPLASH_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markPlayedThisSession(): void {
  try {
    window.sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

/**
 * Sleek 1.2s skippable brand opening transition fading smoothly into the live 3D intro scene.
 */
export function BrandSplash({ durationMs = 1200, onDone }: BrandSplashProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>(() =>
    hasPlayedThisSession() ? 'done' : 'visible'
  );
  const doneRef = useRef(false);

  useEffect(() => {
    if (phase === 'done') {
      if (!doneRef.current) {
        doneRef.current = true;
        onDone?.();
      }
      return;
    }

    const startFade = () => {
      markPlayedThisSession();
      setPhase((prev) => (prev === 'visible' ? 'fading' : prev));
    };

    const fadeTimer = window.setTimeout(startFade, Math.max(400, durationMs));

    const onKey = () => startFade();
    const onPointer = () => startFade();
    window.addEventListener('keydown', onKey, { once: true });
    window.addEventListener('pointerdown', onPointer, { once: true });

    return () => {
      window.clearTimeout(fadeTimer);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [phase, durationMs, onDone]);

  useEffect(() => {
    if (phase !== 'fading') return;
    const id = window.setTimeout(() => {
      setPhase('done');
    }, 300);
    return () => window.clearTimeout(id);
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      className={`brand-splash ${phase === 'fading' ? 'is-fading' : ''}`}
      data-testid="brand-splash"
      role="presentation"
    >
      <div className="brand-splash-glow" />
      <div className="brand-splash-inner">
        <svg className="brand-splash-emblem" viewBox="0 0 96 96" aria-hidden="true">
          <defs>
            <linearGradient id="skyGoldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#fff4cf" />
              <stop offset="55%" stopColor="#ffcf70" />
              <stop offset="100%" stopColor="#e88a3c" />
            </linearGradient>
          </defs>
          <circle cx="48" cy="48" r="42" fill="none" stroke="url(#skyGoldGrad)" strokeWidth="2.4" opacity="0.88" />
          <circle cx="48" cy="48" r="34" fill="none" stroke="#ffda93" strokeWidth="1" strokeDasharray="4 5" opacity="0.55" />
          <path d="M26 60 L48 24 L70 60 Z" fill="none" stroke="url(#skyGoldGrad)" strokeWidth="2.8" strokeLinejoin="round" />
          <path d="M35 60 L48 39 L61 60" fill="none" stroke="#fff4cf" strokeWidth="1.8" opacity="0.85" />
          <circle cx="48" cy="24" r="3.4" fill="#fff6d6" />
        </svg>
        <div className="brand-splash-eyebrow">{t('menu.subtitle')}</div>
        <div className="brand-splash-title">{t('menu.title')}</div>
        <div className="brand-splash-tagline">{t('splash.tagline')}</div>
      </div>
      <div className="brand-splash-skip">{t('splash.skipHint')}</div>
    </div>
  );
}
