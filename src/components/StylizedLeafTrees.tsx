import { useEffect, useMemo, useRef } from 'react';
import { CylinderCollider, RigidBody } from '@react-three/rapier';
import * as THREE from 'three';
import { useExtractedV11Mesh } from './ScenicModules';
import { resolveAssetUrl } from '../platform/platformAdapter';
import { runtimeRef, useGameStore } from '../store/gameStore';

export type StylizedTreeVariant = 'pine' | 'broadleaf' | 'sakura';

export interface InstancedTreePlacement {
  key: string;
  variant: StylizedTreeVariant;
  position: [number, number, number];
  scale: number;
  rotationY: number;
  frosted: boolean;
}

export interface InstancedBushPlacement {
  key: string;
  position: [number, number, number];
  scale: number;
  rotationY: number;
}

let _shadowDiscGeom: THREE.BufferGeometry | null = null;
let _groundShadowMat: THREE.MeshBasicMaterial | null = null;

function getShadowDiscResources() {
  if (!_shadowDiscGeom) {
    _shadowDiscGeom = new THREE.PlaneGeometry(1, 1);
    _shadowDiscGeom.rotateX(-Math.PI / 2);
  }
  if (!_groundShadowMat) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(18, 24, 42, 0.52)');
    grad.addColorStop(0.55, 'rgba(18, 24, 42, 0.22)');
    grad.addColorStop(1, 'rgba(18, 24, 42, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    _groundShadowMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
    });
  }
  return { geom: _shadowDiscGeom, mat: _groundShadowMat };
}

const _dummy = new THREE.Object3D();

function fillInstancedTransforms(
  mesh: THREE.InstancedMesh | null,
  items: { position: [number, number, number]; scale: number; rotationY: number }[],
  yOffset = 0
) {
  if (!mesh || items.length === 0) return;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    _dummy.position.set(it.position[0], it.position[1] + yOffset, it.position[2]);
    _dummy.rotation.set(0, it.rotationY, 0);
    _dummy.scale.setScalar(it.scale);
    _dummy.updateMatrix();
    mesh.setMatrixAt(i, _dummy.matrix);
  }
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
}

/**
 * v11 Ultra-Low-Draw-Call Instanced Zelda/Ghibli Sculpted Ancient Tree & Bush Layer:
 * - Replaces messy AI alpha-card twigs (`bark_gnarled_2k`, `leaf_cluster_*`) with pure bpy +
 *   Cycles GPU baked sculpted smooth-normal clumped canopy trees (`v11_sky_tree_jade.glb`,
 *   `v11_sky_tree_ginkgo.glb`, `v11_sky_tree_alpine.glb`, `v11_sky_bush.glb`).
 * - Each variant renders in ONE single InstancedMesh draw call with smooth GPU vertex wind sway,
 *   backlit translucent SSS, soft contact shadows, and exact smooth trunk CylinderColliders!
 */
export function InstancedForestLayer({
  trees,
  bushes,
  active,
}: {
  trees: InstancedTreePlacement[];
  bushes: InstancedBushPlacement[];
  active: boolean;
}) {
  const shadowQuality = useGameStore((s) => s.shadowQuality);
  const grassDensity = useGameStore((s) => s.grassDensity);
  const shadowRes = useMemo(() => getShadowDiscResources(), []);

  // Pure bpy + Cycles baked sculpted clumped canopy trees (1 draw call per variant!)
  const jadeTree = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_sky_tree_jade.glb'), '#ffe9a8', 0.42, {
    edgeHighlight: 0.06,
    windSwayAmp: 0.14,
    foliageSss: 0.42,
    foliageSssColor: '#a8d474',
  });
  const ginkgoTree = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_sky_tree_ginkgo.glb'), '#fff2b6', 0.46, {
    edgeHighlight: 0.06,
    windSwayAmp: 0.15,
    foliageSss: 0.48,
    foliageSssColor: '#f5cc64',
  });
  const alpineTree = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_sky_tree_alpine.glb'), '#eef5ff', 0.42, {
    edgeHighlight: 0.07,
    windSwayAmp: 0.10,
    foliageSss: 0.32,
    foliageSssColor: '#b4cfc4',
  });
  const skyBush = useExtractedV11Mesh(resolveAssetUrl('assets/models/v11_sky_bush.glb'), '#ffe9a8', 0.40, {
    edgeHighlight: 0.05,
    windSwayAmp: 0.08,
    foliageSss: 0.38,
    foliageSssColor: '#a2ce6e',
  });

  const grouped = useMemo(() => {
    const jade: InstancedTreePlacement[] = [];
    const ginkgo: InstancedTreePlacement[] = [];
    const alpine: InstancedTreePlacement[] = [];
    for (const tr of trees) {
      if (tr.frosted || tr.variant === 'pine') {
        if (tr.frosted) alpine.push(tr);
        else jade.push(tr);
      } else if (tr.variant === 'sakura') {
        ginkgo.push(tr);
      } else {
        jade.push(tr);
      }
    }
    const allShadows = [
      ...trees.map((t) => ({ position: t.position, scale: t.scale * 2.8, rotationY: 0 })),
      ...bushes.map((b) => ({ position: b.position, scale: b.scale * 1.55, rotationY: 0 })),
    ];
    return { jade, ginkgo, alpine, allShadows };
  }, [trees, bushes]);

  const jadeRef = useRef<THREE.InstancedMesh>(null);
  const ginkgoRef = useRef<THREE.InstancedMesh>(null);
  const alpineRef = useRef<THREE.InstancedMesh>(null);
  const bushRef = useRef<THREE.InstancedMesh>(null);
  const shadowRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    fillInstancedTransforms(jadeRef.current, grouped.jade);
    fillInstancedTransforms(ginkgoRef.current, grouped.ginkgo);
    fillInstancedTransforms(alpineRef.current, grouped.alpine);
    fillInstancedTransforms(bushRef.current, bushes);
    fillInstancedTransforms(shadowRef.current, grouped.allShadows, 0.024);
  }, [grouped, bushes, jadeTree, ginkgoTree, alpineTree, skyBush]);

  useEffect(() => {
    if (bushRef.current) {
      const ratio = Math.min(1, Math.max(0.25, grassDensity));
      bushRef.current.count = Math.max(0, Math.round(bushes.length * ratio));
    }
  }, [bushes, grassDensity, skyBush]);

  // Register active tree trunks inside obstaclePosts for Companion AI steering
  useEffect(() => {
    if (!active || trees.length === 0) return;
    for (const tr of trees) {
      runtimeRef.obstaclePosts.set(`tree_${tr.key}`, {
        id: `tree_${tr.key}`,
        x: tr.position[0],
        y: tr.position[1] + 1.2,
        z: tr.position[2],
        radius: 0.42 * tr.scale,
      });
    }
    return () => {
      for (const tr of trees) {
        runtimeRef.obstaclePosts.delete(`tree_${tr.key}`);
      }
    };
  }, [active, trees]);

  const castTreeShadows = shadowQuality === 'medium' || shadowQuality === 'high';

  return (
    <group name="instanced-forest-layer">
      {grouped.allShadows.length > 0 && (
        <instancedMesh
          ref={shadowRef}
          args={[shadowRes.geom, shadowRes.mat, grouped.allShadows.length]}
          frustumCulled={false}
        />
      )}

      {jadeTree && grouped.jade.length > 0 && (
        <instancedMesh
          ref={jadeRef}
          args={[jadeTree.geom, jadeTree.mat, grouped.jade.length]}
          castShadow={castTreeShadows}
          receiveShadow
          frustumCulled={false}
        />
      )}

      {ginkgoTree && grouped.ginkgo.length > 0 && (
        <instancedMesh
          ref={ginkgoRef}
          args={[ginkgoTree.geom, ginkgoTree.mat, grouped.ginkgo.length]}
          castShadow={castTreeShadows}
          receiveShadow
          frustumCulled={false}
        />
      )}

      {alpineTree && grouped.alpine.length > 0 && (
        <instancedMesh
          ref={alpineRef}
          args={[alpineTree.geom, alpineTree.mat, grouped.alpine.length]}
          castShadow={castTreeShadows}
          receiveShadow
          frustumCulled={false}
        />
      )}

      {skyBush && bushes.length > 0 && (
        <instancedMesh
          ref={bushRef}
          args={[skyBush.geom, skyBush.mat, bushes.length]}
          receiveShadow
          frustumCulled={false}
        />
      )}

      {/* Smooth solid tree trunk colliders matching spawnSafety.ts (r=0.34*s) -> ZERO walk-through clipping! */}
      {trees.length > 0 && (
        <RigidBody type="fixed" colliders={false}>
          {trees.map((tr) => (
            <CylinderCollider
              key={tr.key}
              position={[tr.position[0], tr.position[1] + 1.45 * tr.scale, tr.position[2]]}
              args={[1.45 * tr.scale, 0.34 * tr.scale]}
              friction={0}
              restitution={0}
            />
          ))}
        </RigidBody>
      )}
    </group>
  );
}
