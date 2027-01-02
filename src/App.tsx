import { PHYSICS } from './physics/constants';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getMenu, gameRunning, sendAction, watchSession } from './network/syncProtocol';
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
import { useI18n } from './i18n';
import {
  keepScreenOn,
  registerBackButtonHandler,
  setDefaultBackExitPrompt,
} from './platform/nativeBridge';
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

  useEffect(() => {
    bgmEngine.init();
    const state = useGameStore.getState();
    soundEngine.setVolume(state.sfxVolume);
    soundEngine.setMuted(state.muted);
    bgmEngine.setMuted(state.muted);
    bgmEngine.setBgmVolume(state.bgmVolume);
    bgmEngine.setSfxVolume(state.sfxVolume);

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
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    soundEngine.setMuted(muted);
    bgmEngine.setMuted(muted);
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
  const { locale, t } = useI18n();
  const [offline, setOffline] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountTab, setAccountTab] = useState<AccountModalTab | undefined>(undefined);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [leaderboardBoard, setLeaderboardBoard] = useState<LeaderboardBoard>('summit');

  const playing = offline || (!!session && session.phase !== 'lobby');
  const pauseMenu = useGameStore((s) => s.pauseMenuOpen);
  const qualityTier = useGameStore((s) => s.qualityTier);
  const summitReached = useGameStore((s) => s.summitReached);
  const summitTimeSec = useGameStore((s) => s.summitTimeSec);
  const endlessMode = useGameStore((s) => s.endlessMode);
  const aiChaseResult = useGameStore((s) => s.aiChaseResult);
  const resetNonce = useGameStore((s) => s.resetNonce);
  const renderScale = useRenderScale();
  const fpsCap = useFpsCap();
  const user = useAuthStore((s) => s.user);

  const modalT = useMemo(() => createModalTranslator(locale, t), [locale, t]);

  // Refs to ensure each completed run / achievement is recorded exactly once
  const resetsThisRunRef = useRef(0);
  const prevResetNonceRef = useRef(resetNonce);
  const recordedOfflineSummitRef = useRef(false);
  const recordedAiChaseRef = useRef<typeof aiChaseResult>(null);
  const recordedOnlineKeyRef = useRef<string | null>(null);
  const prevPlayingRef = useRef(false);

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

  // Bootstrap Cloud Auth + Steam profile + Android exit toast on mount
  useEffect(() => {
    let active = true;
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
      setDefaultBackExitPrompt(null);
    };
  }, []);

  // Sync logged-in player's cape color, avatar preset & achievements live into the 3D avatar & Steamworks
  useEffect(() => {
    useGameStore.getState().setProfileAppearance(user?.cape_color ?? null, user?.avatar_id ?? null);
    if (user?.achievements?.length) {
      void syncAchievementsFromCloud(user.achievements);
    }
  }, [user?.cape_color, user?.avatar_id, user?.achievements]);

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
  }, [accountOpen, leaderboardOpen, playing]);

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
    }
  }, [playing, resetNonce]);

  // Record Offline Summit run & unlock Steam achievements
  useEffect(() => {
    if (!playing || session || !summitReached || recordedOfflineSummitRef.current) return;
    recordedOfflineSummitRef.current = true;
    const gs = useGameStore.getState();
    const sec = summitTimeSec ?? runtimeRef.elapsedSec;
    const isFlawless = !gs.casualCheckpoints || resetsThisRunRef.current === 0;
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
      summit_sec: Number.isFinite(sec) && sec > 0 ? sec : null,
      won: true,
      role: gs.partySize === 1 ? 'solo' : 'coop',
      achievements: unlocked,
    });
    void saveCloudData('best_run', {
      bestAltitude: Math.max(runtimeRef.bestAltitude, altitude),
      bestSummitSec: sec,
      updatedAt: new Date().toISOString(),
    });
  }, [playing, session, summitReached, summitTimeSec, endlessMode]);

  // Record AI Chase completion & unlock Chase Master achievement on escape
  useEffect(() => {
    if (!aiChaseResult || aiChaseResult === recordedAiChaseRef.current) return;
    recordedAiChaseRef.current = aiChaseResult;
    const won = aiChaseResult.outcome === 'escaped';
    const achievements: SteamAchievementId[] = won ? ['chase_master'] : [];
    if (won) {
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
      if (won) void unlockAchievement('chase_master');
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

  const preset = normalizeQualityTier(qualityTier);
  const dpr: [number, number] = [Math.min(1, renderScale), renderScale];

  const start = (mode: LocalPlay, chaseOpts?: { leadMeters: ChaseLeadMeters; difficulty: AIDifficulty }) => {
    bgmEngine.unlock();
    soundEngine.unlock();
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
    setOffline(true);
  };

  useEffect(() => {
    if (playing) return;
    if (document.pointerLockElement) document.exitPointerLock();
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
            paused={!playing || (session ? !gameRunning() : pauseMenu)}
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
          <PartyAvatars />
          <PerformanceMonitor />
        </Suspense>
      </Canvas>
      {playing ? (
        <>
          <HUD />
          <TouchControls enabled={playing} />
          <OnboardingOverlay active={playing && (!session || session.phase === 'playing')} />
          {session ? <MatchOverlay /> : <PreloaderScreen />}
        </>
      ) : (
        <GameMenu
          start={start}
          onOpenAccount={handleOpenAccount}
          onOpenLeaderboard={handleOpenLeaderboard}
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
      <BrandSplash />
    </div>
  );
}
