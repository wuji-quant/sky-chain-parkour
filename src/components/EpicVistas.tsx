import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useExtractedV11Mesh } from './ScenicModules';
import { resolveAssetUrl } from '../platform/platformAdapter';

const _dummy = new THREE.Object3D();

/**
 * v11 Zelda: Tears of the Kingdom Distant Sky-Island Archipelago Silhouettes:
 * Instances our single-draw-call Cycles-baked `v11_sky_island_base.glb` across the
 * outer cloud horizon (`215m–430m` radius) bathed cleanly in sky aerial perspective!
 */
export function EpicVistas() {
  const islandAsset = useExtractedV11Mesh(
    resolveAssetUrl('assets/models/v11_sky_island_base.glb'),
    '#ffedc4',
    0.32,
    {
      edgeHighlight: 0.08,
    }
  );
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const placements = useMemo(() => {
    let s = 4219;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    const islands: {
      x: number;
      y: number;
      z: number;
      rx: number;
      ry: number;
      rz: number;
      yaw: number;
    }[] = [];

    for (let i = 0; i < 44; i++) {
      const ang = (i / 44) * Math.PI * 2 + (rand() - 0.5) * 0.2;
      const dist = 215 + rand() * 215;
      const alt = -15 + (i / 43) * 1500 + (rand() - 0.5) * 40;
      const rx = 11 + rand() * 18;
      const ry = rx * (0.85 + rand() * 0.55);
      const rz = rx * (0.86 + rand() * 0.28);
      islands.push({
        x: Math.cos(ang) * dist,
        y: alt,
        z: Math.sin(ang) * dist,
        rx,
        ry,
        rz,
        yaw: rand() * Math.PI * 2,
      });
    }
    return islands;
  }, []);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!islandAsset || !mesh) return;
    for (let i = 0; i < placements.length; i++) {
      const it = placements[i];
      _dummy.position.set(it.x, it.y, it.z);
      _dummy.rotation.set(0, it.yaw, 0);
      _dummy.scale.set(it.rx, it.ry, it.rz);
      _dummy.updateMatrix();
      mesh.setMatrixAt(i, _dummy.matrix);
    }
    mesh.count = placements.length;
    mesh.instanceMatrix.needsUpdate = true;
  }, [islandAsset, placements]);

  if (!islandAsset) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[islandAsset.geom, islandAsset.mat, placements.length]}
      frustumCulled={false}
      name="epic-distant-sky-archipelago"
    />
  );
}
