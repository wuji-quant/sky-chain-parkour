import { PHYSICS } from './physics/constants';
import { Suspense, useEffect, useState, useSyncExternalStore } from 'react';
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
import { PerformanceMonitor } from './components/PerformanceMonitor';
import { PreloaderScreen } from './components/PreloaderScreen';
import { HUD } from './components/HUD';
import { clearPartyForMenu, runtimeRef, useGameStore, type ChaseLeadMeters } from './store/gameStore';
import { GameMenu, MatchOverlay, type LocalPlay } from './components/GameMenu';
import type { AIDifficulty } from './physics/chaserAI';
import { bgmEngine } from './audio/bgmEngine';
import { soundEngine } from './audio/soundEngine';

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
  const [offline, setOffline] = useState(false);
  const playing = offline || (!!session && session.phase !== 'lobby');
  const pauseMenu = useGameStore((s) => s.pauseMenuOpen);
  const qualityTier = useGameStore((s) => s.qualityTier);
  const dpr: [number, number] = [1, qualityTier === 'low' ? 1 : qualityTier === 'ultra' ? 1.5 : 1.35];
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
        camera={{ fov: 56, near: 0.12, far: 1800, position: [0, 5.5, 9.5] }}
        gl={{
          antialias: qualityTier !== 'low',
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
          {session ? <MatchOverlay /> : <PreloaderScreen />}
        </>
      ) : (
        <GameMenu start={start} />
      )}
    </div>
  );
}
