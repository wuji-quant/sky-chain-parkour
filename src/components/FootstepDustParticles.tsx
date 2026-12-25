import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { runtimeRef } from '../store/gameStore';

interface ActivePuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  isLeaf: boolean;
  rot: number;
  rotSpeed: number;
}

const MAX_PUFFS = 72;
const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

/**
 * Lightweight Instanced Landing Dust & Grass-Leaf Burst System:
 * Spawns soft sunlit dust puffs + tiny spinning grass leaves whenever any character lands
 * from a jump or finishes a ledge mantle!
 */
export function FootstepDustParticles() {
  const dustRef = useRef<THREE.InstancedMesh>(null);
  const poolRef = useRef<ActivePuff[]>([]);

  const { puffGeom, puffMat } = useMemo(() => {
    const g = new THREE.DodecahedronGeometry(0.14, 0);
    const m = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.92,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    return { puffGeom: g, puffMat: m };
  }, []);

  useEffect(() => {
    return () => {
      puffGeom.dispose();
      puffMat.dispose();
    };
  }, [puffGeom, puffMat]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const pool = poolRef.current;

    // Drain any queued landing / mantle dust burst events from PlayerController
    while (runtimeRef.dustQueue.length > 0) {
      const ev = runtimeRef.dustQueue.pop()!;
      const count = Math.min(12, Math.max(6, Math.round(6 + ev.intensity * 6)));
      for (let i = 0; i < count; i++) {
        if (pool.length >= MAX_PUFFS) pool.shift();
        const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
        const spd = (1.1 + Math.random() * 1.9) * (0.75 + ev.intensity * 0.5);
        pool.push({
          x: ev.x + Math.cos(ang) * 0.16,
          y: ev.y + 0.08,
          z: ev.z + Math.sin(ang) * 0.16,
          vx: Math.cos(ang) * spd,
          vy: 0.9 + Math.random() * 1.65,
          vz: Math.sin(ang) * spd,
          age: 0,
          life: 0.42 + Math.random() * 0.34,
          size: 0.65 + Math.random() * 0.75,
          isLeaf: ev.isGrass && i % 3 === 0,
          rot: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 9.0,
        });
      }
    }

    const inst = dustRef.current;
    if (!inst) return;

    let writeIdx = 0;
    for (let i = pool.length - 1; i >= 0; i--) {
      const p = pool[i];
      p.age += dt;
      if (p.age >= p.life) {
        pool.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - Math.min(1, dt * 3.8);
      p.vz *= 1 - Math.min(1, dt * 3.8);
      p.vy -= (p.isLeaf ? 4.2 : 2.6) * dt;
      p.rot += p.rotSpeed * dt;

      const t = p.age / p.life;
      const sc = p.size * Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5) * (1 - t);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(p.rot, p.rot * 0.7, p.rot * 0.4);
      if (p.isLeaf) {
        _dummy.scale.set(sc * 1.35, sc * 0.35, sc * 0.72);
        _col.set('#80cc58');
      } else {
        _dummy.scale.setScalar(sc);
        _col.set('#fff1d4');
      }
      _dummy.updateMatrix();
      inst.setMatrixAt(writeIdx, _dummy.matrix);
      inst.setColorAt(writeIdx, _col);
      writeIdx++;
    }

    inst.count = writeIdx;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  });

  return (
    <instancedMesh
      ref={dustRef}
      args={[puffGeom, puffMat, MAX_PUFFS]}
      frustumCulled={false}
      name="footstep-dust-particles"
    />
  );
}
