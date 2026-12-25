import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';

const MAX_SEGMENTS = PHYSICS.MAX_PARTY_SIZE - 1; // 3 segments for up to 4 players
const NODES_PER_SEG = PHYSICS.CHAIN_VERLET_NODES; // 14 Verlet rope nodes per chain segment
const LINKS_PER_SEG = PHYSICS.CHAIN_LINKS_PER_SEGMENT; // 24 rendered iron links per segment
const MAX_TOTAL_LINKS = MAX_SEGMENTS * LINKS_PER_SEG;

// Module-level zero-GC scratch pool (ZERO allocations inside useFrame!)
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _delta = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _nextPos = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _fallbackUp = new THREE.Vector3(1, 0, 0);
const _side = new THREE.Vector3();
const _binormal = new THREE.Vector3();
const _rotMat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _rollQuat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _matrix = new THREE.Matrix4();
const _emissiveCalm = new THREE.Color('#000000');
const _emissiveTaut = new THREE.Color('#ff8a24');
const _emissiveWinch = new THREE.Color('#ffe066');
const _partyHandles = new Set<number>();
const _floorHeights = new Float32Array(NODES_PER_SEG);
const _downDir = { x: 0, y: -1, z: 0 };

function filterNonPartyCollider(collider: { parent: () => { handle: number } | null; isSensor: () => boolean }) {
  const p = collider.parent();
  if (p && _partyHandles.has(p.handle)) return false;
  return !collider.isSensor();
}

interface VerletRopeState {
  initialized: boolean;
  pos: THREE.Vector3[];
  prev: THREE.Vector3[];
}

function createRopes(): VerletRopeState[] {
  return Array.from({ length: MAX_SEGMENTS }, () => ({
    initialized: false,
    pos: Array.from({ length: NODES_PER_SEG }, () => new THREE.Vector3()),
    prev: Array.from({ length: NODES_PER_SEG }, () => new THREE.Vector3()),
  }));
}

/**
 * Zero-GC Multi-Segment Verlet / Position-Based Dynamics (PBD) Gravity Iron Chain Renderer:
 * - Supports 1..4 chained party members (0..3 active rope segments) in ONE InstancedMesh draw call.
 * - Zero heap allocations inside useFrame (reused Ray, Float32Array, Set & Vector pool).
 */
export function ChainVisual() {
  const { rapier, world } = useRapier();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const ropesRef = useRef<VerletRopeState[]>(createRopes());
  const rayRef = useRef<RAPIER.Ray | null>(null);

  const linkGeometry = useMemo(() => {
    const geom = new THREE.TorusGeometry(0.11, 0.032, 6, 12);
    geom.scale(0.72, 1.0, 1.38);
    return geom;
  }, []);

  useFrame((state, delta) => {
    const inst = meshRef.current;
    if (!inst) return;

    const partySize = runtimeRef.partySize;
    const activeSegs = Math.max(0, partySize - 1);
    if (activeSegs === 0) {
      inst.count = 0;
      return;
    }

    if (!rayRef.current) {
      rayRef.current = new rapier.Ray({ x: 0, y: 0, z: 0 }, _downDir);
    }
    const ray = rayRef.current;

    const dt = Math.min(delta, 0.033);
    const dtSq = dt * dt;
    const tClock = state.clock.elapsedTime;

    _partyHandles.clear();
    for (let i = 0; i < partySize; i++) {
      const b = runtimeRef.party[i].body;
      if (b) _partyHandles.add(b.handle);
    }

    let writeIdx = 0;

    for (let s = 0; s < activeSegs; s++) {
      const rope = ropesRef.current[s];
      const seg = runtimeRef.segments[s];
      const mA = runtimeRef.party[s];
      const mB = runtimeRef.party[s + 1];

      _p0.set(mA.pos.x, mA.pos.y + PHYSICS.WAIST_OFFSET_Y, mA.pos.z);
      _p1.set(mB.pos.x, mB.pos.y + PHYSICS.WAIST_OFFSET_Y, mB.pos.z);

      if (!rope.initialized || rope.pos[0].distanceTo(_p0) > 6.5 || rope.pos[NODES_PER_SEG - 1].distanceTo(_p1) > 6.5) {
        for (let i = 0; i < NODES_PER_SEG; i++) {
          const frac = i / (NODES_PER_SEG - 1);
          rope.pos[i].lerpVectors(_p0, _p1, frac);
          rope.pos[i].y -= Math.sin(frac * Math.PI) * 0.45;
          rope.prev[i].copy(rope.pos[i]);
        }
        rope.initialized = true;
      }

      const damping = 0.945;
      const windX = Math.sin(tClock * 1.9 + s * 1.7) * 1.25;
      const windZ = Math.cos(tClock * 1.5 + s * 2.1) * 0.95;

      rope.pos[0].copy(_p0);
      rope.prev[0].copy(_p0);
      rope.pos[NODES_PER_SEG - 1].copy(_p1);
      rope.prev[NODES_PER_SEG - 1].copy(_p1);

      for (let i = 1; i < NODES_PER_SEG - 1; i++) {
        const cur = rope.pos[i];
        const prv = rope.prev[i];
        const vx = (cur.x - prv.x) * damping;
        const vy = (cur.y - prv.y) * damping;
        const vz = (cur.z - prv.z) * damping;
        prv.copy(cur);
        cur.x += vx + windX * dtSq;
        cur.y += vy - 24.0 * dtSq;
        cur.z += vz + windZ * dtSq;
      }

      _floorHeights.fill(-9999);
      const minAnchorY = Math.min(_p0.y, _p1.y);
      const excludeBody = mA.body ?? undefined;

      for (let i = 1; i < NODES_PER_SEG - 1; i++) {
        const nd = rope.pos[i];
        const probeStartY = Math.max(nd.y, minAnchorY) + 0.65;
        const maxToi = Math.max(1.4, probeStartY - nd.y + 0.5);
        ray.origin.x = nd.x;
        ray.origin.y = probeStartY;
        ray.origin.z = nd.z;
        const hit = world.castRay(ray, maxToi, true, undefined, undefined, undefined, excludeBody, filterNonPartyCollider);
        if (hit) {
          _floorHeights[i] = probeStartY - hit.timeOfImpact + 0.11;
        }
      }

      const directDist = _p0.distanceTo(_p1);
      const ropeTotalLen = Math.max(directDist, Math.min(seg.effectiveLength * 1.02, directDist + 1.45));
      const restSegLen = ropeTotalLen / (NODES_PER_SEG - 1);

      for (let iter = 0; iter < 8; iter++) {
        rope.pos[0].copy(_p0);
        rope.pos[NODES_PER_SEG - 1].copy(_p1);

        for (let i = 0; i < NODES_PER_SEG - 1; i++) {
          const n0 = rope.pos[i];
          const n1 = rope.pos[i + 1];
          _delta.subVectors(n1, n0);
          const d = _delta.length();
          if (d < 1e-5) continue;
          const diff = (d - restSegLen) / d;

          const pin0 = i === 0;
          const pin1 = i + 1 === NODES_PER_SEG - 1;
          if (pin0 && !pin1) {
            n1.addScaledVector(_delta, -diff);
          } else if (!pin0 && pin1) {
            n0.addScaledVector(_delta, diff);
          } else if (!pin0 && !pin1) {
            n0.addScaledVector(_delta, diff * 0.5);
            n1.addScaledVector(_delta, -diff * 0.5);
          }
        }

        for (let i = 1; i < NODES_PER_SEG - 1; i++) {
          if (rope.pos[i].y < _floorHeights[i]) {
            rope.pos[i].y = _floorHeights[i];
            rope.prev[i].x = THREE.MathUtils.lerp(rope.prev[i].x, rope.pos[i].x, 0.35);
            rope.prev[i].z = THREE.MathUtils.lerp(rope.prev[i].z, rope.pos[i].z, 0.35);
          }
        }
      }

      const stretchScale =
        directDist > seg.effectiveLength ? Math.min(1.35, directDist / Math.max(1.2, seg.effectiveLength)) : 1.0;

      for (let li = 0; li < LINKS_PER_SEG; li++) {
        const u = ((li + 0.5) / LINKS_PER_SEG) * (NODES_PER_SEG - 1);
        const idx0 = Math.min(NODES_PER_SEG - 2, Math.floor(u));
        const frac = u - idx0;

        _pos.lerpVectors(rope.pos[idx0], rope.pos[idx0 + 1], frac);
        const uNext = Math.min(NODES_PER_SEG - 1, u + 0.35);
        const idxN = Math.min(NODES_PER_SEG - 2, Math.floor(uNext));
        _nextPos.lerpVectors(rope.pos[idxN], rope.pos[idxN + 1], uNext - idxN);

        _tangent.subVectors(_nextPos, _pos);
        if (_tangent.lengthSq() < 1e-6) {
          _tangent.subVectors(rope.pos[idx0 + 1], rope.pos[idx0]);
        }
        if (_tangent.lengthSq() < 1e-6) {
          _tangent.set(1, 0, 0);
        } else {
          _tangent.normalize();
        }

        const refUp = Math.abs(_tangent.y) > 0.94 ? _fallbackUp : _up;
        _side.crossVectors(refUp, _tangent).normalize();
        _binormal.crossVectors(_tangent, _side).normalize();

        _rotMat.makeBasis(_side, _binormal, _tangent);
        _quat.setFromRotationMatrix(_rotMat);

        if (li % 2 === 1) {
          _rollQuat.setFromAxisAngle(_tangent, Math.PI * 0.5);
          _quat.premultiply(_rollQuat);
        }

        _scale.set(1, 1, stretchScale);
        _matrix.compose(_pos, _quat, _scale);
        inst.setMatrixAt(writeIdx++, _matrix);
      }
    }

    inst.count = writeIdx;
    inst.instanceMatrix.needsUpdate = true;

    if (materialRef.current) {
      if (runtimeRef.activeWinching) {
        materialRef.current.emissive.copy(_emissiveWinch);
        materialRef.current.emissiveIntensity = 1.35 + Math.sin(tClock * 16) * 0.25;
      } else {
        const tNorm = THREE.MathUtils.clamp((runtimeRef.maxChainTension - 0.35) / 0.65, 0, 1);
        materialRef.current.emissive.lerpColors(_emissiveCalm, _emissiveTaut, tNorm);
        materialRef.current.emissiveIntensity = tNorm * 1.5;
      }
    }
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[linkGeometry, undefined, MAX_TOTAL_LINKS]}
      frustumCulled={false}
      castShadow
    >
      <meshStandardMaterial ref={materialRef} color="#434750" metalness={0.86} roughness={0.28} />
    </instancedMesh>
  );
}
