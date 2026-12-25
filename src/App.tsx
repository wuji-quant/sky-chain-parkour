import { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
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
import { useGameStore } from './store/gameStore';

export default function App() {
  const qualityTier = useGameStore((s) => s.qualityTier);
  // Lock canvas DPR strictly within [1, 1.5] so HiDPI/4K screens never bottleneck the GPU!
  const dpr: [number, number] = qualityTier === 'low' ? [1, 1] : qualityTier === 'ultra' ? [1, 1.5] : [1, 1.35];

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
          toneMappingExposure: 1.08,
        }}
      >
        <color attach="background" args={['#d9a578']} />

        <Suspense fallback={null}>
          <AtmosphereController />

          <Physics gravity={[0, 0, 0]} timeStep={1 / 60}>
            <LevelBuilder />
            <PlayerController />
            <FollowCamera />
            <ChainVisual />
            <PlayerContactShadows />
          </Physics>

          <PartyAvatars />
          <PerformanceMonitor />
        </Suspense>
      </Canvas>

      <HUD />
      <PreloaderScreen />
    </div>
  );
}
