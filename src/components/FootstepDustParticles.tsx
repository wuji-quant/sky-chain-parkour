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

interface ActiveCloudRing {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  baseScale: number;
  tint: string;
}

const MAX_PUFFS = 84;
const MAX_RINGS = 16;
const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

/**
 * Lightweight Instanced Landing Dust, Grass-Leaf Burst & Cloud-Step Air-Ring VFX System:
 * - Landing/mantle bursts spawn sunlit dust puffs + tiny spinning leaves
 * - Air Double-Jump Cloud Step, Sky Boost Rings, and Lotus Launch Pads emit expanding luminous cloud-wave rings!
 */
export function FootstepDustParticles() {
  const dustRef = useRef<THREE.InstancedMesh>(null);
  const ringRef = useRef<THREE.InstancedMesh>(null);
  const poolRef = useRef<ActivePuff[]>([]);
  const ringPoolRef = useRef<ActiveCloudRing[]>([]);

  const { puffGeom, puffMat, ringGeom, ringMat } = useMemo(() => {
    const g = new THREE.DodecahedronGeometry(0.14, 0);
    const m = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.9,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const rg = new THREE.TorusGeometry(0.75, 0.085, 8, 24);
    rg.rotateX(Math.PI / 2);
    const rm = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return { puffGeom: g, puffMat: m, ringGeom: rg, ringMat: rm };
  }, []);

  useEffect(() => {
    return () => {
      puffGeom.dispose();
      puffMat.dispose();
      ringGeom.dispose();
      ringMat.dispose();
    };
  }, [puffGeom, puffMat, ringGeom, ringMat]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const pool = poolRef.current;
    const rings = ringPoolRef.current;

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

    while (runtimeRef.cloudRingQueue.length > 0) {
      const rev = runtimeRef.cloudRingQueue.pop()!;
      if (rings.length >= MAX_RINGS) rings.shift();
      rings.push({
        x: rev.x,
        y: rev.y,
        z: rev.z,
        age: 0,
        life: 0.46,
        baseScale: rev.scale,
        tint: rev.tint,
      });
    }

    const inst = dustRef.current;
    if (inst) {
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
          _col.set('#84b464');
        } else {
          _dummy.scale.setScalar(sc);
          _col.set('#fff3d9');
        }
        _dummy.updateMatrix();
        inst.setMatrixAt(writeIdx, _dummy.matrix);
        inst.setColorAt(writeIdx, _col);
        writeIdx++;
      }

      inst.count = writeIdx;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    }

    const rInst = ringRef.current;
    if (rInst) {
      let rWrite = 0;
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i];
        r.age += dt;
        if (r.age >= r.life) {
          rings.splice(i, 1);
          continue;
        }
        const t = r.age / r.life;
        const ease = 1 - (1 - t) * (1 - t);
        const radScale = r.baseScale * (0.42 + ease * 1.48);
        const thickScale = Math.max(0.05, (1 - t) * 1.15);
        _dummy.position.set(r.x, r.y - t * 0.18, r.z);
        _dummy.rotation.set(0, t * 1.6, 0);
        _dummy.scale.set(radScale, thickScale, radScale);
        _dummy.updateMatrix();
        rInst.setMatrixAt(rWrite, _dummy.matrix);
        _col.set(r.tint).multiplyScalar(Math.max(0.05, 1 - t));
        rInst.setColorAt(rWrite, _col);
        rWrite++;
      }
      rInst.count = rWrite;
      rInst.instanceMatrix.needsUpdate = true;
      if (rInst.instanceColor) rInst.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group name="footstep-and-cloud-step-vfx">
      <instancedMesh
        ref={dustRef}
        args={[puffGeom, puffMat, MAX_PUFFS]}
        frustumCulled={false}
        name="footstep-dust-particles"
      />
      <instancedMesh
        ref={ringRef}
        args={[ringGeom, ringMat, MAX_RINGS]}
        frustumCulled={false}
        name="cloud-step-rings"
      />
    </group>
  );
}
