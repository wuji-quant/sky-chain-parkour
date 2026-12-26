import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useExtractedV10MultiMesh } from './ScenicModules';

const _dummy = new THREE.Object3D();

/**
 * v10 Zelda: Tears of the Kingdom Distant Sky-Island Archipelago Silhouettes:
 * Instances our sculpted multi-tier Blender 4.2.3 `v10_sky_island_base.glb` far across the
 * outer cloud horizon (`210m–420m` radius) bathed in aerial perspective fog — ZERO low-poly cones!
 */
export function EpicVistas() {
  const islandAsset = useExtractedV10MultiMesh('/assets/models/v10_sky_island_base.glb', '#ffebc2', 0.35);
  const partRefs = useRef<(THREE.InstancedMesh | null)[]>([]);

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

    for (let i = 0; i < 42; i++) {
      const ang = (i / 42) * Math.PI * 2 + (rand() - 0.5) * 0.2;
      const dist = 215 + rand() * 210;
      const alt = -15 + (i / 41) * 1500 + (rand() - 0.5) * 40;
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
    if (!islandAsset) return;
    for (let p = 0; p < islandAsset.parts.length; p++) {
      const mesh = partRefs.current[p];
      if (!mesh) continue;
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
    }
  }, [islandAsset, placements]);

  if (!islandAsset) return null;

  return (
    <group name="epic-distant-sky-archipelago">
      {islandAsset.parts.map((part, idx) => (
        <instancedMesh
          key={idx}
          ref={(el) => {
            partRefs.current[idx] = el;
          }}
          args={[part.geom, part.mat, placements.length]}
          frustumCulled={false}
        />
      ))}
    </group>
  );
}
