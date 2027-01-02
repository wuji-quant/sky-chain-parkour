import { PHYSICS } from './physics/constants';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  getMenu,
  gameRunning,
  joinOrCreateRoom,
  parseRoomInviteFromUrl,
  sendAction,
  setRegion,
  watchSession,
} from './network/syncProtocol';
import { Canvas, useFrame } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import * as THREE from 'three';
import { AtmosphereController, PlayerContactShadows } from './components/AtmosphereController';
import { LevelBuilder } from './level/LevelBuilder';
import { PlayerController } from './components/PlayerController';
import { PartyAvatars } from './components/CharacterAvatar';
import { ChainVisual } from './components/ChainVisual';
import { FollowCamera } from './components/FollowCamera';
import { PerformanceMonitor, useFpsCap, useRenderScale } from './components/PerformanceMonitor';
import { PreloaderScreen } from './components/PreloaderScreen';
import { HUD } from './components/HUD';
import { BrandSplash } from './components/BrandSplash';
import { OnboardingOverlay } from './components/OnboardingOverlay';
import { TouchControls } from './components/TouchControls';
import { AccountModal, type AccountModalTab } from './components/AccountModal';
import { LeaderboardModal } from './components/LeaderboardModal';
import { LegalModal, type LegalSection } from './components/LegalModal';
import { SweetSpotGuide3D } from './components/SweetSpotGuide3D';
import { TapTapAdOverlays } from './components/TapTapAdOverlays';
import { useAdStore } from './store/adStore';
import {
  clearPartyForMenu,
  normalizeQualityTier,
  runtimeRef,
  useGameStore,
  type ChaseLeadMeters,
} from './store/gameStore';
import { useAuthStore, type LeaderboardBoard } from './store/authStore';
import {
  createModalTranslator,
  GameMenu,
  MatchOverlay,
  type LocalPlay,
} from './components/GameMenu';
import type { AIDifficulty } from './physics/chaserAI';
import { bgmEngine } from './audio/bgmEngine';
import { soundEngine } from './audio/soundEngine';
import { setLocale, useI18n } from './i18n';
import {
  keepScreenOn,
  registerBackButtonHandler,
  setDefaultBackExitPrompt,
} from './platform/nativeBridge';
import {
  getPlatformCapabilities,
  initPlatformLifecycle,
  notifyGameplayStart,
  notifyGameplayStop,
  notifyHappytime,
  notifyHostGameMuteChanged,
  notifyLoadingStart,
  notifyLoadingStop,
  subscribeHostMute,
} from './platform/platformAdapter';
import { installIframeHardening, safeExitPointerLock } from './platform/iframeHardening';
import { registerServiceWorker } from './platform/pwaRegister';
import { getDiscordState, initDiscordActivity, watchDiscordState } from './platform/discordBridge';
import { handleTapTapSettlement, initTapTapBridge } from './platform/tapTapAds';
import {
  getSteamProfile,
  saveCloudData,
  syncAchievementsFromCloud,
  unlockAchievement,
  type SteamAchievementId,
} from './platform/steamBridge';

const COMPLIANCE_ROUTES = new Set(['/privacy', '/terms', '/account-deletion']);

function AudioSync({ inGame }: { inGame: boolean }) {
  const endlessMode = useGameStore((s) => s.endlessMode);
  const muted = useGameStore((s) => s.muted);
  const bgmVolume = useGameStore((s) => s.bgmVolume);
  const sfxVolume = useGameStore((s) => s.sfxVolume);
  const syncingFromHostRef = useRef(false);

  useEffect(() => {
    bgmEngine.init();
    const state = useGameStore.getState();
    soundEngine.setVolume(state.sfxVolume);
    soundEngine.setMuted(state.muted);
    bgmEngine.setMuted(state.muted);
    bgmEngine.setBgmVolume(state.bgmVolume);
    bgmEngine.setSfxVolume(state.sfxVolume);

    const unsubHostMute = subscribeHostMute((hostMuted) => {
      if (useGameStore.getState().muted === hostMuted) return;
      syncingFromHostRef.current = true;
      useGameStore.setState({ muted: hostMuted });
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['range', 'checkbox', 'radio', 'button', 'submit'].includes(
              (target as HTMLInputElement).type.toLowerCase()
            )))
      ) {
        return;
      }
      bgmEngine.unlock();
      useGameStore.getState().toggleMuted();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      unsubHostMute();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!useAdStore.getState().adPlaying) {
      soundEngine.setMuted(muted);
      bgmEngine.setMuted(muted);
    }
    if (syncingFromHostRef.current) {
      syncingFromHostRef.current = false;
    } else {
      notifyHostGameMuteChanged(muted);
    }
  }, [muted]);

  useEffect(() => {
    bgmEngine.setBgmVolume(bgmVolume);
  }, [bgmVolume]);

  useEffect(() => {
    soundEngine.setVolume(sfxVolume);
    bgmEngine.setSfxVolume(sfxVolume);
  }, [sfxVolume]);

  useEffect(() => {
    if (!inGame) {
      soundEngine.silenceAmbience();
    }
    const pushScene = () => {
      bgmEngine.syncScene(inGame, inGame ? runtimeRef.altitude : 0, endlessMode);
    };
    pushScene();
    const id = window.setInterval(pushScene, 250);
    return () => window.clearInterval(id);
  }, [inGame, endlessMode]);

  return null;
}

function IntroCamera() {
  useFrame(({ camera, clock }) => {
    const x = Math.sin(clock.elapsedTime * 0.11) * 0.34;
    camera.position.set(2.3 + x, 1.5, 5.3);
    camera.lookAt(-2.5, 1.33, -0.9);
    for (let i = 0; i < runtimeRef.partySize; i++) {
      const m = runtimeRef.party[i];
      m.pos.set((i - (runtimeRef.partySize - 1) / 2) * 1.38, 0.81, 0.85);
      m.vel.set(0, 0, 0);
      m.yaw = Math.PI;
      m.anim = 'idle';
      m.grounded = true;
    }
  }, -1);
  return null;
}

// This component mounts inside the same suspense boundary as the level and player bodies.
function Ready() {
  const { session, status } = useSyncExternalStore(watchSession, getMenu);
  const warm = useGameStore((s) => s.shadersWarmed);
  const me = session?.members.find((m) => m.slot === session.slot);
  useEffect(() => {
    if (
      !warm ||
      status !== 'connected' ||
      !session ||
      !me ||
      me.loaded ||
      (session.phase !== 'loading' && session.phase !== 'playing')
    )
      return;
    const id = requestAnimationFrame(() => sendAction({ type: 'loaded' }));
    return () => cancelAnimationFrame(id);
  }, [warm, session, me, status]);
  return null;
}

export default function App() {
  const { session } = useSyncExternalStore(watchSession, getMenu);
  const discordState = useSyncExternalStore(watchDiscordState, getDiscordState, getDiscordState);
  const capabilities = useMemo(() => getPlatformCapabilities(), []);
  const { locale, t } = useI18n();
  const [offline, setOffline] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountTab, setAccountTab] = useState<AccountModalTab | undefined>(undefined);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [leaderboardBoard, setLeaderboardBoard] = useState<LeaderboardBoard>('summit');
  const [legalSection, setLegalSection] = useState<LegalSection | null>(null);
  const [platformReady, setPlatformReady] = useState(false);

  const playing = offline || (!!session && session.phase !== 'lobby');
  const pauseMenu = useGameStore((s) => s.pauseMenuOpen);
  const shadersWarmed = useGameStore((s) => s.shadersWarmed);
  const qualityTier = useGameStore((s) => s.qualityTier);
  const summitReached = useGameStore((s) => s.summitReached);
  const summitTimeSec = useGameStore((s) => s.summitTimeSec);
  const endlessMode = useGameStore((s) => s.endlessMode);
  const aiChaseStatus = useGameStore((s) => s.aiChaseStatus);
  const aiChaseResult = useGameStore((s) => s.aiChaseResult);
  const aiChaseRestartNonce = useGameStore((s) => s.aiChaseRestartNonce);
  const resetNonce = useGameStore((s) => s.resetNonce);
  const renderScale = useRenderScale();
  const fpsCap = useFpsCap();
  const user = useAuthStore((s) => s.user);
  const adPlaying = useAdStore((s) => s.adPlaying);
  const reviveOfferOpen = useAdStore((s) => Boolean(s.reviveOffer));
  const selectedTapTapCape = useAdStore((s) => s.selectedCapeColor);

  const modalT = useMemo(() => createModalTranslator(locale, t), [locale, t]);

  // Refs to ensure each completed run / achievement is recorded exactly once
  const resetsThisRunRef = useRef(0);
  const prevResetNonceRef = useRef(resetNonce);
  const handledAiRestartRef = useRef(aiChaseRestartNonce);
  const runSessionIdRef = useRef(1);
  const recordedOfflineSummitRef = useRef(false);
  const recordedAiChaseRef = useRef<typeof aiChaseResult>(null);
  const settledAiChaseRef = useRef<typeof aiChaseResult>(null);
  const recordedOnlineKeyRef = useRef<string | null>(null);
  const prevPlayingRef = useRef(false);
  const loadingStoppedRef = useRef(false);
  const discordAutoJoinedRef = useRef(false);

  // Clean fallback if a dev server or SPA route lands directly on /privacy, /terms, or /account-deletion
  useEffect(() => {
    const cleanPath = window.location.pathname.replace(/\/+$/, '');
    if (!COMPLIANCE_ROUTES.has(cleanPath)) return;
    const guardKey = `skychain_compliance_redir:${cleanPath}`;
    try {
      if (window.sessionStorage.getItem(guardKey) === '1') return;
      window.sessionStorage.setItem(guardKey, '1');
    } catch {
      // ignore storage failure
    }
    window.location.replace(`${cleanPath}/index.html`);
  }, []);

  // Bootstrap Platform Lifecycle, PWA SW, iframe Hardening, Discord, TapTap, Cloud Auth & Steam on mount
  useEffect(() => {
    let active = true;

    // Platform defaults (locale, region, mobile graphics preset) before UI interaction
    try {
      const hasSavedLocale = Boolean(window.localStorage.getItem('skychain_locale_v1'));
      if (!hasSavedLocale && capabilities.defaultLocaleHint) {
        setLocale(capabilities.defaultLocaleHint);
      }
      const hasSavedRegion = Boolean(window.localStorage.getItem('skychain-region-v2'));
      if (capabilities.platform === 'discord') {
        setRegion('cf');
      } else if (!hasSavedRegion && !parseRoomInviteFromUrl().region) {
        setRegion(capabilities.preferredRegion);
      }
      if (capabilities.platform === 'taptap' && !window.localStorage.getItem('skychain_quality_v7')) {
        const gs = useGameStore.getState();
        gs.setQualityTier('smooth');
        gs.clearToast();
      }
    } catch {
      // ignore storage errors in strict sandboxed frames
    }

    initTapTapBridge();
    const uninstallHardening = installIframeHardening();
    void registerServiceWorker();
    notifyLoadingStart();
    void initPlatformLifecycle().finally(() => {
      if (active) setPlatformReady(true);
    });
    void initDiscordActivity();

    void useAuthStore.getState().initAuth();

    void getSteamProfile().then((steam) => {
      if (!active || !steam.available || !steam.nickname) return;
      if (!useAuthStore.getState().user) {
        try {
          if (!window.localStorage.getItem('skychain-name')) {
            window.localStorage.setItem('skychain-name', steam.nickname.slice(0, 16));
          }
        } catch {
          // ignore storage failure
        }
      }
    });

    setDefaultBackExitPrompt((message) => {
      useGameStore.getState().showToast(message);
    });

    return () => {
      active = false;
      uninstallHardening();
      setDefaultBackExitPrompt(null);
    };
  }, [capabilities]);

  // Signal platform loading complete once SDK is ready & initial shaders are warmed (with 6s safeguard)
  useEffect(() => {
    if (!platformReady || loadingStoppedRef.current) return;
    if (shadersWarmed) {
      loadingStoppedRef.current = true;
      notifyLoadingStop();
      return;
    }
    const timer = window.setTimeout(() => {
      if (!loadingStoppedRef.current) {
        loadingStoppedRef.current = true;
        notifyLoadingStop();
      }
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [platformReady, shadersWarmed]);

  // Synchronize CrazyGames/host gameplayStart & gameplayStop cleanly with live play state
  const gameplayActive =
    playing &&
    !pauseMenu &&
    !adPlaying &&
    !reviveOfferOpen &&
    !summitReached &&
    aiChaseStatus !== 'caught' &&
    aiChaseStatus !== 'escaped' &&
    (!session || session.phase === 'playing');

  useEffect(() => {
    if (!platformReady) return;
    if (gameplayActive) {
      notifyGameplayStart();
    } else {
      notifyGameplayStop();
    }
  }, [platformReady, gameplayActive]);

  // Discord Activities: auto-apply Discord nickname & seamlessly join/create voice-channel room
  useEffect(() => {
    if (!discordState.active || !discordState.ready) return;
    const nick = discordState.nickname?.trim();
    if (nick && !useAuthStore.getState().user) {
      try {
        window.localStorage.setItem('skychain-name', nick.slice(0, 16));
      } catch {
        // ignore storage errors
      }
    }
    if (!discordAutoJoinedRef.current && discordState.roomId && !session && !offline) {
      discordAutoJoinedRef.current = true;
      const joinNick = useAuthStore.getState().user?.nickname || nick || 'Discord旅人';
      joinOrCreateRoom(joinNick, discordState.roomId, {
        region: 'cf',
        mode: 'coop',
        casual: true,
        isPublic: false,
        roomName: 'Discord Voice Room',
      });
    }
  }, [discordState.active, discordState.ready, discordState.nickname, discordState.roomId, session, offline]);

  // Sync logged-in player's cape color (or TapTap locally unlocked cape), avatar preset & achievements
  useEffect(() => {
    const fallbackCape = capabilities.enableAds ? selectedTapTapCape : null;
    useGameStore.getState().setProfileAppearance(user?.cape_color ?? fallbackCape, user?.avatar_id ?? null);
    if (user?.achievements?.length) {
      void syncAchievementsFromCloud(user.achievements);
    }
  }, [user?.cape_color, user?.avatar_id, user?.achievements, capabilities.enableAds, selectedTapTapCape]);

  // Keep mobile/native screen awake during active gameplay
  useEffect(() => {
    void keepScreenOn(playing);
    return () => {
      void keepScreenOn(false);
    };
  }, [playing]);

  // Register native Android hardware back button handler for modals & gameplay pause
  useEffect(() => {
    return registerBackButtonHandler(() => {
      if (legalSection) {
        setLegalSection(null);
        return true;
      }
      if (accountOpen) {
        setAccountOpen(false);
        return true;
      }
      if (leaderboardOpen) {
        setLeaderboardOpen(false);
        return true;
      }
      if (playing) {
        const gs = useGameStore.getState();
        if (gs.showHelp) {
          gs.toggleHelp();
          return true;
        }
        gs.setPauseMenuOpen(!gs.pauseMenuOpen);
        return true;
      }
      return false;
    });
  }, [legalSection, accountOpen, leaderboardOpen, playing]);

  // Reset TapTap per-run ad state on AI chase restart
  useEffect(() => {
    if (aiChaseRestartNonce === handledAiRestartRef.current) return;
    handledAiRestartRef.current = aiChaseRestartNonce;
    runSessionIdRef.current += 1;
    settledAiChaseRef.current = null;
    useAdStore.getState().resetRunAdState();
  }, [aiChaseRestartNonce]);

  // Track resets during the active run for flawless-climb detection
  useEffect(() => {
    if (!playing) {
      resetsThisRunRef.current = 0;
      prevResetNonceRef.current = resetNonce;
      recordedOfflineSummitRef.current = false;
      return;
    }
    if (resetNonce !== prevResetNonceRef.current) {
      prevResetNonceRef.current = resetNonce;
      resetsThisRunRef.current += 1;
      if (useGameStore.getState().hardResetRequested) {
        runSessionIdRef.current += 1;
        recordedOfflineSummitRef.current = false;
        useAdStore.getState().resetRunAdState();
      }
    }
  }, [playing, resetNonce]);

  // Record Offline Summit run, CrazyGames happytime, TapTap IAA settlement & Steam achievements
  useEffect(() => {
    if (!playing || session || !summitReached || recordedOfflineSummitRef.current) return;
    recordedOfflineSummitRef.current = true;
    notifyHappytime();
    const gs = useGameStore.getState();
    const sec = summitTimeSec ?? runtimeRef.elapsedSec;
    const reviveTag = useAdStore.getState().getLeaderboardReviveTag();
    const cleanSummitEligible = !capabilities.enableAds || reviveTag.eligibleForCleanSpeedrun;
    const isFlawless = cleanSummitEligible && (!gs.casualCheckpoints || resetsThisRunRef.current === 0);
    const unlocked: SteamAchievementId[] = ['first_summit'];
    if (isFlawless) unlocked.push('flawless_climb');

    for (const ach of unlocked) {
      void unlockAchievement(ach);
    }

    const mode = endlessMode ? 'endless' : gs.partySize === 1 ? 'solo' : 'coop';
    const altitude = Math.max(PHYSICS.SUMMIT_ALTITUDE, runtimeRef.altitude);
    void useAuthStore.getState().recordRun({
      mode,
      altitude,
      summit_sec: cleanSummitEligible && Number.isFinite(sec) && sec > 0 ? sec : null,
      won: true,
      role: gs.partySize === 1 ? 'solo' : 'coop',
      achievements: unlocked,
    });
    void saveCloudData('best_run', {
      bestAltitude: Math.max(runtimeRef.bestAltitude, altitude),
      bestSummitSec: cleanSummitEligible ? sec : null,
      revived: !cleanSummitEligible,
      updatedAt: new Date().toISOString(),
    });
    if (capabilities.enableAds) {
      void handleTapTapSettlement({
        runKey: `offline-summit:${runSessionIdRef.current}`,
        source: 'summit',
        altitude,
      });
    }
  }, [playing, session, summitReached, summitTimeSec, endlessMode, capabilities.enableAds]);

  // Record AI Chase completion & unlock Chase Master achievement on escape
  useEffect(() => {
    if (!aiChaseResult || aiChaseResult === recordedAiChaseRef.current) return;
    recordedAiChaseRef.current = aiChaseResult;
    const won = aiChaseResult.outcome === 'escaped';
    const achievements: SteamAchievementId[] = won ? ['chase_master'] : [];
    if (won) {
      notifyHappytime();
      void unlockAchievement('chase_master');
    }
    void useAuthStore.getState().recordRun({
      mode: 'ai_chase',
      altitude: Math.max(aiChaseResult.peakAltitude, aiChaseResult.finalAltitude),
      won,
      role: 'runner',
      achievements,
    });
  }, [aiChaseResult]);

  // Trigger TapTap IAA settlement XP & restrained interstitial once AI chase settles (after any revive prompt closes)
  useEffect(() => {
    if (!capabilities.enableAds || !aiChaseResult) return;
    if (aiChaseResult.outcome === 'caught' && reviveOfferOpen) return;
    if (settledAiChaseRef.current === aiChaseResult) return;
    settledAiChaseRef.current = aiChaseResult;
    const altitude = Math.max(aiChaseResult.peakAltitude, aiChaseResult.finalAltitude);
    void handleTapTapSettlement({
      runKey: `ai-chase:${runSessionIdRef.current}:${aiChaseResult.outcome}`,
      source: aiChaseResult.outcome === 'escaped' ? 'ai_chase_escaped' : 'ai_chase_caught',
      altitude,
    });
  }, [capabilities.enableAds, aiChaseResult, reviveOfferOpen]);

  // Record Online Multiplayer Summit / Chase completion
  useEffect(() => {
    if (!session || session.phase !== 'finished') return;
    const matchKey = `${session.roomId}:${session.round}:${session.mode ?? 'coop'}`;
    if (recordedOnlineKeyRef.current === matchKey) return;
    recordedOnlineKeyRef.current = matchKey;

    if (session.mode === 'chase' && session.chaseResult) {
      const cr = session.chaseResult;
      const myRole = session.slot === cr.runnerSlot ? 'runner' : 'chaser';
      const won =
        (myRole === 'runner' && cr.winner === 'runner') ||
        (myRole === 'chaser' && cr.winner === 'chasers');
      const achievements: SteamAchievementId[] = won ? ['chase_master'] : [];
      if (won) {
        notifyHappytime();
        void unlockAchievement('chase_master');
      }
      void useAuthStore.getState().recordRun({
        mode: 'online_chase',
        altitude: Math.max(cr.runnerAltitude, runtimeRef.altitude),
        won,
        role: myRole,
        room_id: session.roomId,
        achievements,
      });
      return;
    }

    notifyHappytime();
    const sec = session.elapsedMs > 0 ? session.elapsedMs / 1000 : runtimeRef.elapsedSec;
    const achievements: string[] = ['first_summit', 'team_climber'];
    void unlockAchievement('first_summit');
    if (!session.casual) {
      achievements.push('flawless_climb');
      void unlockAchievement('flawless_climb');
    }
    void useAuthStore.getState().recordRun({
      mode: 'coop',
      altitude: Math.max(PHYSICS.SUMMIT_ALTITUDE, runtimeRef.altitude),
      summit_sec: Number.isFinite(sec) && sec > 0 ? sec : null,
      won: true,
      role: 'coop',
      room_id: session.roomId,
      achievements,
    });
  }, [session]);

  // Record Endless high-altitude climbs cleanly when returning from gameplay to menu
  useEffect(() => {
    const wasPlaying = prevPlayingRef.current;
    prevPlayingRef.current = playing;
    if (wasPlaying && !playing) {
      const gs = useGameStore.getState();
      if (gs.endlessMode && runtimeRef.altitude > PHYSICS.SUMMIT_ALTITUDE + 1) {
        void useAuthStore.getState().recordRun({
          mode: 'endless',
          altitude: runtimeRef.altitude,
          role: gs.partySize === 1 ? 'solo' : 'coop',
        });
      }
    }
  }, [playing]);

  const handleOpenAccount = useCallback((tab?: AccountModalTab) => {
    setAccountTab(tab);
    setAccountOpen(true);
  }, []);

  const handleOpenLeaderboard = useCallback((board: LeaderboardBoard = 'summit') => {
    setLeaderboardBoard(board);
    setLeaderboardOpen(true);
  }, []);

  const handleOpenLegal = useCallback((section: LegalSection) => {
    setLegalSection(section);
  }, []);

  const handleReturnToMenu = useCallback(() => {
    safeExitPointerLock();
    useAdStore.getState().resetRunAdState();
    setOffline(false);
  }, []);

  const preset = normalizeQualityTier(qualityTier);
  const dpr: [number, number] = [Math.min(1, renderScale), renderScale];

  const start = (mode: LocalPlay, chaseOpts?: { leadMeters: ChaseLeadMeters; difficulty: AIDifficulty }) => {
    bgmEngine.unlock();
    soundEngine.unlock();
    runSessionIdRef.current += 1;
    settledAiChaseRef.current = null;
    recordedOfflineSummitRef.current = false;
    useAdStore.getState().resetRunAdState();
    const state = useGameStore.getState();
    if (mode === 'ai_chase') {
      state.configureAiChase(chaseOpts?.leadMeters ?? 30, chaseOpts?.difficulty ?? 'pressure');
    } else {
      runtimeRef.chainDisabled = mode === 'solo';
      runtimeRef.chase.active = false;
      runtimeRef.chase.isOnline = false;
      state.setPartySize(mode === 'solo' ? 1 : 2);
      useGameStore.setState({
        gameMode: 'coop',
        aiChaseStatus: 'idle',
        aiChaseResult: null,
        controlMode: mode === 'local' ? 'local' : 'ai',
      });
    }
    useGameStore.getState().clearToast();
    setAccountOpen(false);
    setLeaderboardOpen(false);
    setLegalSection(null);
    setOffline(true);
  };

  useEffect(() => {
    if (playing) return;
    safeExitPointerLock();
    useAdStore.getState().resetRunAdState();
    const n = session?.members.length ?? 2;
    runtimeRef.partySize = n;
    runtimeRef.activeLeadIndex = 0;
    runtimeRef.activeChunkIdx = 0;
    runtimeRef.elapsedSec = runtimeRef.tick = runtimeRef.altitude = 0;
    runtimeRef.cameraYaw = 0;
    runtimeRef.focusAltitudeY = 0;
    runtimeRef.crumbleStarts.clear();
    runtimeRef.remoteSlots.clear();
    clearPartyForMenu();
    const initial = useGameStore.getInitialState();
    useGameStore.setState({
      gameMode: 'coop',
      aiChaseStatus: 'idle',
      aiChaseResult: null,
      partySize: n,
      activeLeadIndex: 0,
      pauseMenuOpen: false,
      pointerLocked: false,
      activeChunkIdx: 0,
      zone: 'tundra',
      activeCheckpointId: 'start',
      activeCheckpointLabel: initial.activeCheckpointLabel,
      activeCheckpointPos: initial.activeCheckpointPos,
      unlockedCheckpoints: ['start'],
      anyDangling: false,
      anyLedgeHang: false,
      activeWinching: false,
      hoistingBy: null,
      summitReached: false,
      toastMessage: null,
      showHelp: false,
      casualCheckpoints: session?.casual ?? true,
      roomId: null,
      controlMode: 'ai',
      roomLocalSlot: 0,
      roomHostSlot: 0,
      roomOnlineCount: 0,
      roomOnlineSlots: [],
      roomMode: 'offline',
      roomStatus: 'offline',
    });
  }, [playing, session]);

  return (
    <div className="app-shell">
      <AudioSync inGame={playing} />
      <Canvas
        shadows="percentage"
        dpr={dpr}
        frameloop={fpsCap > 0 ? 'demand' : 'always'}
        camera={{ fov: 56, near: 0.12, far: 1800, position: [0, 5.5, 9.5] }}
        gl={{
          antialias: preset !== 'battery',
          powerPreference: 'high-performance',
          toneMapping: THREE.AgXToneMapping,
          toneMappingExposure: 1.04,
        }}
      >
        <color attach="background" args={['#d8e3e6']} />
        <Suspense fallback={null}>
          <AtmosphereController />
          <Physics
            gravity={[0, 0, 0]}
            timeStep={PHYSICS.DT}
            paused={!playing || (session ? !gameRunning() : pauseMenu) || adPlaying || reviveOfferOpen}
          >
            <LevelBuilder />
            {playing ? (
              <>
                <PlayerController />
                <FollowCamera />
                <PlayerContactShadows />
                {session && <Ready />}
              </>
            ) : (
              <IntroCamera />
            )}
            <ChainVisual />
          </Physics>
          {playing && capabilities.enableAds && <SweetSpotGuide3D />}
          <PartyAvatars />
          <PerformanceMonitor />
        </Suspense>
      </Canvas>
      {playing ? (
        <>
          <HUD onReturnToMenu={handleReturnToMenu} />
          <TouchControls
            enabled={playing && !adPlaying && !reviveOfferOpen && !(summitReached && !endlessMode)}
          />
          <OnboardingOverlay active={playing && (!session || session.phase === 'playing')} />
          {session ? <MatchOverlay /> : <PreloaderScreen />}
        </>
      ) : (
        <GameMenu
          start={start}
          onOpenAccount={handleOpenAccount}
          onOpenLeaderboard={handleOpenLeaderboard}
          onOpenLegal={handleOpenLegal}
        />
      )}
      <AccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        initialTab={accountTab}
        t={modalT}
      />
      <LeaderboardModal
        open={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        initialBoard={leaderboardBoard}
        t={modalT}
      />
      <LegalModal
        section={legalSection}
        onClose={() => setLegalSection(null)}
        locale={locale}
      />
      <TapTapAdOverlays />
      <BrandSplash />
    </div>
  );
}
