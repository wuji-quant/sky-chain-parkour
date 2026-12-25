import { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import * as THREE from 'three';
import { AtmosphereController, PlayerContactShadows } from './components/AtmosphereController';
import { LevelBuilder } from './level/LevelBuilder';
import { PlayerController } from './components/PlayerController';
import { CharacterAvatar } from './components/CharacterAvatar';
import { ChainVisual } from './components/ChainVisual';
import { FollowCamera } from './components/FollowCamera';
import { HUD } from './components/HUD';

export default function App() {
  return (
    <div className="app-shell">
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 56, near: 0.15, far: 1200, position: [0, 5.5, 9.5] }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.04,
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

          <CharacterAvatar playerId="A" />
          <CharacterAvatar playerId="B" />
        </Suspense>
      </Canvas>

      <HUD />
    </div>
  );
}
