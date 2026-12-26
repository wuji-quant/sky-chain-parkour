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
import { clearPartyForMenu, runtimeRef, useGameStore } from './store/gameStore';
import { GameMenu, MatchOverlay, type LocalPlay } from './components/GameMenu';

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
  const start = (mode: LocalPlay) => {
    const state = useGameStore.getState();
    state.setPartySize(mode === 'solo' ? 1 : 2);
    useGameStore.setState({ controlMode: mode === 'local' ? 'local' : 'ai' });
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
      <Canvas
        shadows="soft"
        dpr={dpr}
        camera={{ fov: 56, near: 0.12, far: 1800, position: [0, 5.5, 9.5] }}
        gl={{
          antialias: qualityTier !== 'low',
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.02,
        }}
      >
        <color attach="background" args={['#d8e3e6']} />
        <Suspense fallback={null}>
          <AtmosphereController />
          <Physics
            gravity={[0, 0, 0]}
            timeStep={1 / 60}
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
