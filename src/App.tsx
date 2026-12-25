import { Suspense } from 'react';
import { Canvas } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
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
        camera={{ fov: 56, near: 0.15, far: 900, position: [0, 5.5, 9.5] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
      >
        {/* Phase 1 Whitebox Dusk Lighting & Fog (Upgraded to 3-zone Ghibli Atmosphere in Phase 3) */}
        <color attach="background" args={['#d9a578']} />
        <fogExp2 attach="fog" args={['#e6b98a', 0.0052]} />

        <hemisphereLight args={['#ffe3b8', '#5c6b7a', 0.85]} />
        <directionalLight
          position={[45, 72, -55]}
          intensity={2.1}
          color="#ffca80"
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-near={5}
          shadow-camera-far={260}
          shadow-camera-left={-50}
          shadow-camera-right={50}
          shadow-camera-top={180}
          shadow-camera-bottom={-30}
          shadow-bias={-0.0005}
        />

        <Suspense fallback={null}>
          <Physics gravity={[0, 0, 0]} timeStep={1 / 60}>
            <LevelBuilder />
            <PlayerController />
          </Physics>

          <CharacterAvatar playerId="A" />
          <CharacterAvatar playerId="B" />
          <ChainVisual />
          <FollowCamera />
        </Suspense>
      </Canvas>

      <HUD />
    </div>
  );
}
