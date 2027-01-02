import { useEffect, useState } from 'react';
import { soundEngine } from '../audio/soundEngine';
import { isTapTapMode, showRewardedAd } from '../platform/tapTapAds';
import {
  CAPE_XP_PER_UNLOCK,
  MAX_REVIVES_PER_RUN,
  TAPTAP_CAPE_PRESETS,
  useAdStore,
} from '../store/adStore';
import { useGameStore } from '../store/gameStore';
import './taptap.css';

export const TAPTAP_HEALTH_NOTICE_TEXT =
  '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。';

export interface TapTapHealthNoticeProps {
  variant?: 'menu' | 'splash' | 'preloader';
  className?: string;
}

/**
 * China H5 Minigame 《健康游戏忠告》 notice — rendered subtly in TapTap mode only.
 */
export function TapTapHealthNotice({ variant = 'menu', className }: TapTapHealthNoticeProps) {
  if (!isTapTapMode()) return null;

  return (
    <div
      className={`tt-health-notice tt-health-notice--${variant}${className ? ` ${className}` : ''}`}
      data-testid="taptap-health-notice"
      role="note"
      aria-label="健康游戏忠告"
    >
      <span className="tt-health-tag">健康游戏忠告</span>
      <span className="tt-health-text">{TAPTAP_HEALTH_NOTICE_TEXT}</span>
    </div>
  );
}

/**
 * Point 1: Voluntary Safe Revive Modal (max 2/run, tags run as revived so pure speedrun board stays clean).
 */
export function ReviveOfferModal() {
  const reviveOffer = useAdStore((s) => s.reviveOffer);
  const adPlaying = useAdStore((s) => s.adPlaying);
  const dismissReviveOffer = useAdStore((s) => s.dismissReviveOffer);
  const grantReviveReward = useAdStore((s) => s.grantReviveReward);
  const [busy, setBusy] = useState(false);

  if (!isTapTapMode() || !reviveOffer) return null;

  const isChase = reviveOffer.reason === 'chase_caught';
  const disabled = busy || adPlaying;

  const handleWatchRevive = async () => {
    if (disabled) return;
    soundEngine.playUiClick();
    setBusy(true);
    try {
      const res = await showRewardedAd('revive');
      if (res.rewarded) {
        const warp = grantReviveReward();
        if (warp) {
          useGameStore.getState().showToast(`安全复活成功！已传回 ${warp.label}`);
        }
      } else {
        useGameStore.getState().showToast('未完整观看激励视频，未触发安全复活');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSkip = () => {
    if (disabled) return;
    soundEngine.playUiClick();
    dismissReviveOffer();
  };

  return (
    <div className="tt-modal-backdrop" data-testid="taptap-revive-modal" role="dialog" aria-modal="true">
      <div className="tt-modal-card tt-revive-card">
        <div className="tt-modal-eyebrow">
          TAPTAP 免费激励复活 · 本局剩余 {reviveOffer.remainingRevives}/{MAX_REVIVES_PER_RUN} 次
        </div>
        <h2 className="tt-modal-title">
          {isChase ? '被追捕者拦截！是否原地重整？' : `意外坠落 ${Math.round(reviveOffer.dropMeters)}m`}
        </h2>
        <p className="tt-modal-desc">
          自愿观看 1 次激励视频，立即安全传回 <strong>{reviveOffer.safeLabel}</strong> 继续攀登。
          <span className="tt-modal-footnote">（使用复活的本局成绩将标记为复活局，不计入纯净速通榜）</span>
        </p>

        <div className="tt-modal-actions">
          <button
            type="button"
            className="tt-btn tt-btn-primary"
            data-testid="taptap-revive-watch-btn"
            disabled={disabled}
            onClick={() => void handleWatchRevive()}
          >
            {busy ? '正在打开激励视频…' : '观看视频 · 免费安全复活'}
          </button>
          <button
            type="button"
            className="tt-btn tt-btn-ghost"
            data-testid="taptap-revive-skip-btn"
            disabled={disabled}
            onClick={handleSkip}
          >
            {isChase ? '暂不复活，查看结算' : '放弃复活，继续游玩'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Point 2: Non-intrusive 60s Landing Sweet-Spot Guidance offer pill & active countdown badge.
 * Positioned in the upper viewport so the lower-center airborne landing projection ring stays 100% clear.
 */
export function SweetSpotOfferPill() {
  const sweetSpotOfferVisible = useAdStore((s) => s.sweetSpotOfferVisible);
  const sweetSpotGuideUntilMs = useAdStore((s) => s.sweetSpotGuideUntilMs);
  const adPlaying = useAdStore((s) => s.adPlaying);
  const dismissSweetSpotOffer = useAdStore((s) => s.dismissSweetSpotOffer);
  const activateSweetSpotGuide = useAdStore((s) => s.activateSweetSpotGuide);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (sweetSpotGuideUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      const cur = Date.now();
      setNowMs(cur);
      if (cur >= sweetSpotGuideUntilMs) {
        window.clearInterval(id);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [sweetSpotGuideUntilMs]);

  if (!isTapTapMode()) return null;

  const remainingMs = Math.max(0, sweetSpotGuideUntilMs - nowMs);
  if (remainingMs > 0) {
    const remainingSec = Math.ceil(remainingMs / 1000);
    return (
      <div
        className="tt-sweetspot-timer"
        data-testid="taptap-sweetspot-active-timer"
        role="status"
        aria-live="polite"
      >
        <span className="tt-sweetspot-dot" />
        <span>3D 起跳落点指引生效中</span>
        <strong>{remainingSec}s</strong>
      </div>
    );
  }

  if (!sweetSpotOfferVisible) return null;

  const handleWatchGuide = async () => {
    if (busy || adPlaying) return;
    soundEngine.playUiClick();
    setBusy(true);
    try {
      const res = await showRewardedAd('sweet_spot');
      if (res.rewarded) {
        activateSweetSpotGuide();
        useGameStore.getState().showToast('已开启 60 秒 3D 起跳方向与落点光环指引！');
      } else {
        useGameStore.getState().showToast('未完整观看激励视频，指引未开启');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tt-sweetspot-pill" data-testid="taptap-sweetspot-offer" role="region" aria-label="落点指引">
      <div className="tt-sweetspot-copy">
        <strong>卡关协助（自选）</strong>
        <span>看激励视频开启 60 秒 3D 起跳落点指引</span>
      </div>
      <div className="tt-sweetspot-actions">
        <button
          type="button"
          className="tt-btn tt-btn-cyan tt-btn-sm"
          data-testid="taptap-sweetspot-watch-btn"
          disabled={busy || adPlaying}
          onClick={() => void handleWatchGuide()}
        >
          {busy ? '加载中…' : '开启 60s 指引'}
        </button>
        <button
          type="button"
          className="tt-pill-close"
          data-testid="taptap-sweetspot-dismiss-btn"
          aria-label="关闭提示"
          disabled={busy || adPlaying}
          onClick={() => {
            soundEngine.playUiClick();
            dismissSweetSpotOffer();
          }}
        >
          ×
        </button>
      </div>
    </div>
  );
}

export interface SettlementDoubleXpCardProps {
  /** Render compactly inside a parent settlement modal/card (default true). */
  inline?: boolean;
}

/**
 * Point 3: Voluntary Settlement 2x XP card & 6-preset cosmetic cape progression bar.
 */
export function SettlementDoubleXpCard({ inline = true }: SettlementDoubleXpCardProps) {
  const offer = useAdStore((s) => s.settlementXpOffer);
  const capeXp = useAdStore((s) => s.capeXp);
  const unlockedCapes = useAdStore((s) => s.unlockedCapes);
  const selectedCapeColor = useAdStore((s) => s.selectedCapeColor);
  const adPlaying = useAdStore((s) => s.adPlaying);
  const claimSettlementDoubleXp = useAdStore((s) => s.claimSettlementDoubleXp);
  const selectUnlockedCape = useAdStore((s) => s.selectUnlockedCape);
  const [busy, setBusy] = useState(false);

  if (!isTapTapMode() || !offer) return null;

  const totalPresets = TAPTAP_CAPE_PRESETS.length;
  const unlockedCount = unlockedCapes.length;
  const nextLockedPreset = TAPTAP_CAPE_PRESETS.find((p) => !unlockedCapes.includes(p.color));
  const maxUnlockXp = TAPTAP_CAPE_PRESETS[totalPresets - 1]?.unlockXp ?? 400;
  const stepProgressXp = nextLockedPreset ? capeXp % CAPE_XP_PER_UNLOCK : CAPE_XP_PER_UNLOCK;
  const progressPct = nextLockedPreset
    ? Math.min(100, Math.round((stepProgressXp / CAPE_XP_PER_UNLOCK) * 100))
    : 100;
  const earnedDisplay = offer.doubled ? offer.baseXp * 2 : offer.baseXp;

  const handleDoubleXp = async () => {
    if (busy || adPlaying || offer.doubled) return;
    soundEngine.playUiClick();
    setBusy(true);
    try {
      const res = await showRewardedAd('double_xp');
      if (res.rewarded) {
        const claimed = claimSettlementDoubleXp();
        if (claimed) {
          const unlockMsg =
            claimed.newlyUnlockedCapes.length > 0
              ? `，解锁新披风配色！`
              : `！`;
          useGameStore
            .getState()
            .showToast(`双倍披风经验已到账 (+${claimed.addedXp} XP)${unlockMsg}`);
        }
      } else {
        useGameStore.getState().showToast('未完整观看激励视频，经验保持原样');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`tt-xp-card${inline ? ' tt-xp-card--inline' : ' tt-xp-card--floating'}`}
      data-testid="taptap-double-xp-card"
    >
      <div className="tt-xp-head">
        <div>
          <span className="tt-xp-eyebrow">免费披风成长进度</span>
          <strong className="tt-xp-earned">
            本局 +{earnedDisplay} XP{offer.doubled ? '（已双倍）' : ''}
          </strong>
        </div>
        <span className="tt-xp-count">
          已解锁 {unlockedCount}/{totalPresets} 款
        </span>
      </div>

      <div className="tt-xp-track" aria-label="披风解锁进度">
        <div className="tt-xp-fill" style={{ width: `${progressPct}%` }} />
      </div>

      <div className="tt-xp-meta">
        {nextLockedPreset ? (
          <span>
            距离解锁 <strong>{nextLockedPreset.nameZh}</strong> 还需{' '}
            {Math.max(0, nextLockedPreset.unlockXp - capeXp)} XP（总计 {capeXp}/{maxUnlockXp} XP）
          </span>
        ) : (
          <span>已免费集齐全部 {totalPresets} 款云端披风配色！点击下方色块即可切换</span>
        )}
      </div>

      <div className="tt-cape-swatches" role="list" aria-label="披风配色列表">
        {TAPTAP_CAPE_PRESETS.map((preset) => {
          const isUnlocked = unlockedCapes.includes(preset.color);
          const isSelected = selectedCapeColor === preset.color;
          return (
            <button
              key={preset.color}
              type="button"
              role="listitem"
              className={`tt-cape-swatch${isUnlocked ? ' is-unlocked' : ' is-locked'}${isSelected ? ' is-selected' : ''}`}
              disabled={!isUnlocked}
              title={
                isUnlocked
                  ? `${preset.nameZh}（点击装备）`
                  : `${preset.nameZh}（累计 ${preset.unlockXp} XP 解锁）`
              }
              onClick={() => {
                soundEngine.playUiClick();
                if (selectUnlockedCape(preset.color)) {
                  useGameStore.getState().showToast(`已切换披风：${preset.nameZh}`);
                }
              }}
            >
              <span className="tt-cape-dot" style={{ background: preset.color }} />
              <span className="tt-cape-name">{isUnlocked ? preset.nameZh : `${preset.unlockXp}XP`}</span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        className={`tt-btn ${offer.doubled ? 'tt-btn-claimed' : 'tt-btn-primary'} tt-xp-action`}
        data-testid="taptap-double-xp-btn"
        disabled={offer.doubled || busy || adPlaying}
        onClick={() => void handleDoubleXp()}
      >
        {offer.doubled
          ? '✓ 已领取本局双倍披风经验'
          : busy
            ? '正在打开激励视频…'
            : `看视频 · 本局经验 ×2 (+${offer.baseXp} XP)`}
      </button>
    </div>
  );
}

/**
 * Clean 1.5s visual simulation overlay when testing TapTap ad flows locally without real container globals.
 */
export function AdSimulationOverlay() {
  const sim = useAdStore((s) => s.simulationState);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!sim) {
      setElapsedMs(0);
      return;
    }
    const tick = () => setElapsedMs(Math.max(0, Date.now() - sim.startedAtMs));
    tick();
    const id = window.setInterval(tick, 50);
    return () => window.clearInterval(id);
  }, [sim]);

  if (!sim) return null;

  const pct = Math.min(100, Math.round((elapsedMs / Math.max(1, sim.durationMs)) * 100));
  const remainSec = Math.max(0, (sim.durationMs - elapsedMs) / 1000).toFixed(1);

  return (
    <div
      className="tt-sim-backdrop"
      data-testid="taptap-ad-sim-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="TapTap 广告模拟播放"
    >
      <div className="tt-sim-card">
        <div className="tt-sim-badge">
          {sim.kind === 'rewarded' ? 'TAPTAP 激励视频预览' : 'TAPTAP 插屏广告预览'}
        </div>
        <h3 className="tt-sim-title">{sim.title}</h3>
        <p className="tt-sim-sub">{sim.subtitle}</p>

        <div className="tt-sim-track">
          <div className="tt-sim-fill" style={{ width: `${pct}%` }} />
        </div>

        <div className="tt-sim-footer">
          <span className="tt-sim-status">音频与 60Hz 物理已暂停 · 剩余 {remainSec}s</span>
          {sim.onCancel && (
            <button
              type="button"
              className="tt-btn tt-btn-ghost tt-btn-sm"
              data-testid="taptap-ad-sim-cancel-btn"
              onClick={() => sim.onCancel?.()}
            >
              {sim.kind === 'rewarded' ? '提前关闭（无奖励）' : '跳过'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface TapTapAdOverlaysProps {
  /** Render global ReviveOfferModal (default: true). */
  showRevive?: boolean;
  /** Render global AdSimulationOverlay (default: true). */
  showSimulation?: boolean;
  /** Render SweetSpotOfferPill here (default: false when HUD mounts it separately). */
  showSweetSpotPill?: boolean;
  /** Render floating SettlementDoubleXpCard here (default: false when HUD mounts it inline). */
  showSettlementCard?: boolean;
}

/**
 * Top-level TapTap H5 IAA overlay mount for `App.tsx`.
 * Defaults to Revive + Simulation overlays so `HUD.tsx` can mount `SweetSpotOfferPill`
 * and `SettlementDoubleXpCard` directly in-context without duplicate test IDs.
 */
export function TapTapAdOverlays({
  showRevive = true,
  showSimulation = true,
  showSweetSpotPill = false,
  showSettlementCard = false,
}: TapTapAdOverlaysProps) {
  if (!isTapTapMode()) return null;

  return (
    <>
      {showSweetSpotPill && <SweetSpotOfferPill />}
      {showSettlementCard && <SettlementDoubleXpCard inline={false} />}
      {showRevive && <ReviveOfferModal />}
      {showSimulation && <AdSimulationOverlay />}
    </>
  );
}
