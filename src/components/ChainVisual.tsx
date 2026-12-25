import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';

const MAX_SEGMENTS = PHYSICS.MAX_PARTY_SIZE - 1; // 3 segments for up to 4 players
const NODES_PER_SEG = PHYSICS.CHAIN_VERLET_NODES; // 14 Verlet rope nodes per chain segment
const LINKS_PER_SEG = PHYSICS.CHAIN_LINKS_PER_SEGMENT; // 24 rendered iron links per segment
const MAX_TOTAL_LINKS = MAX_SEGMENTS * LINKS_PER_SEG;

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
const _zeroScale = new THREE.Vector3(0, 0, 0);
const _matrix = new THREE.Matrix4();
const _emissiveCalm = new THREE.Color('#000000');
const _emissiveTaut = new THREE.Color('#ff8a24');
const _emissiveWinch = new THREE.Color('#ffe066');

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
 * Multi-Segment Verlet / Position-Based Dynamics (PBD) Gravity Iron Chain Renderer.
 * - Supports 1..4 chained party members (0..3 active rope segments) in ONE InstancedMesh draw call.
 * - Simulates real downward gravity (-24 m/s^2), wind damping, 8-iteration PBD distance constraints
 *   honoring live winch `effectiveLength`, and per-node Rapier downward floor collision so heavy iron links
 *   genuinely drape and rest atop grass, planks, and stairs without EVER clipping underground.
 */
export function ChainVisual() {
  const { rapier, world } = useRapier();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const ropesRef = useRef<VerletRopeState[]>(createRopes());

  const linkGeometry = useMemo(() => {
    const geom = new THREE.TorusGeometry(0.11, 0.032, 6, 12);
    geom.scale(0.72, 1.0, 1.38);
    return geom;
  }, []);

  useFrame((state, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.033);
    const dtSq = dt * dt;
    const tClock = state.clock.elapsedTime;
    const partySize = runtimeRef.partySize;
    const activeSegs = Math.max(0, partySize - 1);
    const downDir = { x: 0, y: -1, z: 0 };

    // Collect active player RigidBody handles to exclude from floor raycasts
    const partyHandles = new Set<number>();
    for (let i = 0; i < partySize; i++) {
      const b = runtimeRef.party[i].body;
      if (b) partyHandles.add(b.handle);
    }

    const filterNonParty = (collider: { parent: () => { handle: number } | null; isSensor: () => boolean }) => {
      const p = collider.parent();
      if (p && partyHandles.has(p.handle)) return false;
      return !collider.isSensor();
    };

    let writeIdx = 0;

    for (let s = 0; s < activeSegs; s++) {
      const rope = ropesRef.current[s];
      const seg = runtimeRef.segments[s];
      const mA = runtimeRef.party[s];
      const mB = runtimeRef.party[s + 1];

      _p0.set(mA.pos.x, mA.pos.y + PHYSICS.WAIST_OFFSET_Y, mA.pos.z);
      _p1.set(mB.pos.x, mB.pos.y + PHYSICS.WAIST_OFFSET_Y, mB.pos.z);

      // Re-initialize rope cleanly on first frame or after teleport/respawn
      if (!rope.initialized || rope.pos[0].distanceTo(_p0) > 6.5 || rope.pos[NODES_PER_SEG - 1].distanceTo(_p1) > 6.5) {
        for (let i = 0; i < NODES_PER_SEG; i++) {
          const frac = i / (NODES_PER_SEG - 1);
          rope.pos[i].lerpVectors(_p0, _p1, frac);
          rope.pos[i].y -= Math.sin(frac * Math.PI) * 0.45;
          rope.prev[i].copy(rope.pos[i]);
        }
        rope.initialized = true;
      }

      // 1. Verlet integration step with real downward gravity + subtle sky breeze sway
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
        // Heavy iron chain downward gravity (-24 m/s^2)
        cur.x += vx + windX * dtSq;
        cur.y += vy - 24.0 * dtSq;
        cur.z += vz + windZ * dtSq;
      }

      // 2. Sample per-node floor height clearance ONCE per frame (cheap & crisp!)
      const floorHeights = new Float32Array(NODES_PER_SEG);
      floorHeights.fill(-9999);
      const minAnchorY = Math.min(_p0.y, _p1.y);
      const excludeBody = mA.body ?? undefined;

      for (let i = 1; i < NODES_PER_SEG - 1; i++) {
        const nd = rope.pos[i];
        const probeStartY = Math.max(nd.y, minAnchorY) + 0.65;
        const maxToi = Math.max(1.4, probeStartY - nd.y + 0.5);
        const ray = new rapier.Ray({ x: nd.x, y: probeStartY, z: nd.z }, downDir);
        const hit = world.castRay(ray, maxToi, true, undefined, undefined, undefined, excludeBody, filterNonParty);
        if (hit) {
          floorHeights[i] = probeStartY - hit.timeOfImpact + 0.11;
        }
      }

      // 3. PBD distance constraint iterations (honors live winch `effectiveLength`!)
      const directDist = _p0.distanceTo(_p1);
      // Slight visual extra slack (~1.03x) ensures natural catenary belly when loose and crisp straight line when taut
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

        // Enforce floor clearance inside the PBD solver so draped links never sink into decks/stairs!
        for (let i = 1; i < NODES_PER_SEG - 1; i++) {
          if (rope.pos[i].y < floorHeights[i]) {
            rope.pos[i].y = floorHeights[i];
            // Ground friction dampens lateral sliding when iron chain rests on grass/stone
            rope.prev[i].x = THREE.MathUtils.lerp(rope.prev[i].x, rope.pos[i].x, 0.35);
            rope.prev[i].z = THREE.MathUtils.lerp(rope.prev[i].z, rope.pos[i].z, 0.35);
          }
        }
      }

      // 4. Sample LINKS_PER_SEG evenly along the solved Verlet polyline and write to InstancedMesh
      const stretchScale = directDist > seg.effectiveLength ? Math.min(1.35, directDist / Math.max(1.2, seg.effectiveLength)) : 1.0;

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

    // Hide unused link instances cleanly (e.g. when playing solo or 2-3 players)
    for (let k = writeIdx; k < MAX_TOTAL_LINKS; k++) {
      _matrix.compose(_p0, _quat, _zeroScale);
      inst.setMatrixAt(k, _matrix);
    }

    inst.instanceMatrix.needsUpdate = true;

    // Tension / Winching forged-iron visual glow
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
