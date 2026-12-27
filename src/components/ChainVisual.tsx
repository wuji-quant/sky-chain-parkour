import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';

const MAX_SEGMENTS = PHYSICS.MAX_PARTY_SIZE - 1; // 3 segments for up to 4 players
const NODES_PER_SEG = PHYSICS.CHAIN_VERLET_NODES; // 16 Verlet rope nodes per chain segment
const LINKS_PER_SEG = PHYSICS.CHAIN_LINKS_PER_SEGMENT; // 26 rendered iron links per segment
const MAX_TOTAL_LINKS = MAX_SEGMENTS * LINKS_PER_SEG;
const NODE_RADIUS = PHYSICS.CHAIN_ROPE_NODE_RADIUS; // 0.095m physical collision clearance

// Module-level zero-GC scratch pool (ZERO heap allocations inside useFrame!)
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
const _emissiveGrace = new THREE.Color('#7cd8c8');
const _partyHandles = new Set<number>();
const _segDir = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _chordPt = new THREE.Vector3();
const _ptObj = { x: 0, y: 0, z: 0 };

function filterNonPartyCollider(collider: RAPIER.Collider): boolean {
  if (collider.isSensor()) return false;
  const p = collider.parent();
  if (p && _partyHandles.has(p.handle)) return false;
  return true;
}

interface VerletRopeState {
  initialized: boolean;
  visA: THREE.Vector3;
  visB: THREE.Vector3;
  pos: THREE.Vector3[];
  prev: THREE.Vector3[];
  snagTimer: Float32Array;
  wasClamped: Uint8Array;
  lastNormalX: Float32Array;
  lastNormalY: Float32Array;
  lastNormalZ: Float32Array;
  smoothLen: number;
}

function createRopes(): VerletRopeState[] {
  return Array.from({ length: MAX_SEGMENTS }, () => ({
    initialized: false,
    visA: new THREE.Vector3(),
    visB: new THREE.Vector3(),
    pos: Array.from({ length: NODES_PER_SEG }, () => new THREE.Vector3()),
    prev: Array.from({ length: NODES_PER_SEG }, () => new THREE.Vector3()),
    snagTimer: new Float32Array(NODES_PER_SEG),
    wasClamped: new Uint8Array(NODES_PER_SEG),
    lastNormalX: new Float32Array(NODES_PER_SEG),
    lastNormalY: new Float32Array(NODES_PER_SEG),
    lastNormalZ: new Float32Array(NODES_PER_SEG),
    smoothLen: PHYSICS.CHAIN_MAX_LENGTH,
  }));
}

function resetRopeArc(rope: VerletRopeState, a: THREE.Vector3, b: THREE.Vector3, arcHeight = 0.38): void {
  rope.visA.copy(a);
  rope.visB.copy(b);
  rope.smoothLen = PHYSICS.CHAIN_MAX_LENGTH;
  rope.snagTimer.fill(0);
  rope.wasClamped.fill(0);
  rope.lastNormalX.fill(0);
  rope.lastNormalY.fill(1);
  rope.lastNormalZ.fill(0);
  for (let i = 0; i < NODES_PER_SEG; i++) {
    const frac = i / (NODES_PER_SEG - 1);
    rope.pos[i].lerpVectors(a, b, frac);
    // Arch strictly UPWARD on reset so links never spawn underneath/inside platforms!
    rope.pos[i].y += Math.sin(frac * Math.PI) * arcHeight;
    rope.prev[i].copy(rope.pos[i]);
  }
  rope.initialized = true;
}

/**
 * Full 3D Verlet / PBD Iron Chain Renderer with Static-Terrain Depenetration & Anti-Snag:
 * - Supports 1..4 chained party members (0..3 active rope segments) in ONE InstancedMesh draw call.
 * - Uses Rapier `world.projectPoint(pt, false)` for true 3D push-out against floors, pillars,
 *   arches, statues, and steep slopes (NOT just a vertical ray!).
 * - Uses swept segment raycasts to catch thin rims & pillar edges without tunneling.
 * - Anti-snag escape gently lifts/slides nodes trapped inside crevices or extreme bend angles.
 * - Instant parabolic reset arc whenever `runtimeRef.chainResetNonce` advances.
 * - Smooth anchor filtering prevents remote network snapshots from fighting local collision push-out.
 */
export function ChainVisual() {
  const { rapier, world } = useRapier();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const ropesRef = useRef<VerletRopeState[]>(createRopes());
  const rayRef = useRef<RAPIER.Ray | null>(null);
  const lastResetNonceRef = useRef(-1);

  const linkGeometry = useMemo(() => {
    const geom = new THREE.TorusGeometry(0.11, 0.032, 6, 12);
    geom.scale(0.72, 1.0, 1.38);
    return geom;
  }, []);

  useFrame((state, delta) => {
    const inst = meshRef.current;
    if (!inst) return;

    const partySize = runtimeRef.partySize;
    const activeSegs = runtimeRef.chainDisabled ? 0 : Math.max(0, partySize - 1);
    if (activeSegs === 0) {
      inst.count = 0;
      runtimeRef.chainDebug.embeddedNodesAfterSolve = 0;
      runtimeRef.chainDebug.minClearance = 1.0;
      runtimeRef.chainDebug.maxPathRatio = 1.0;
      return;
    }

    if (!rayRef.current) {
      rayRef.current = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    }
    const ray = rayRef.current;

    const dt = Math.min(Math.max(delta, 0.001), 0.033);
    const dtSq = dt * dt;
    const tClock = state.clock.elapsedTime;
    const forceReset = lastResetNonceRef.current !== runtimeRef.chainResetNonce;
    if (forceReset) {
      lastResetNonceRef.current = runtimeRef.chainResetNonce;
    }
    const graceActive = performance.now() < runtimeRef.chainGraceUntilMs;
    // CRITICAL: Never invoke Rapier `projectPoint` before `world.step()` initializes the BVH
    // (main menu / lobby / loading keep <Physics paused={true}> — querying early panics WASM!).
    const queriesReady = runtimeRef.tick >= 2 && runtimeRef.party[0]?.body !== null;

    _partyHandles.clear();
    for (let i = 0; i < partySize; i++) {
      const b = runtimeRef.party[i].body;
      if (b) _partyHandles.add(b.handle);
    }

    // Helper: 3D static-world point projection push-out (pillars, slopes, arches, floors, walls!)
    const resolveNode3DCollision = (
      rope: VerletRopeState,
      idx: number,
      recordClamp: boolean
    ): number => {
      if (!queriesReady) return 10.0;
      const nd = rope.pos[idx];
      _ptObj.x = nd.x;
      _ptObj.y = nd.y;
      _ptObj.z = nd.z;

      const proj = world.projectPoint(
        _ptObj,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        filterNonPartyCollider
      );
      if (!proj) return 10.0;

      const px = proj.point.x;
      const py = proj.point.y;
      const pz = proj.point.z;
      const dx = nd.x - px;
      const dy = nd.y - py;
      const dz = nd.z - pz;
      const dist = Math.hypot(dx, dy, dz);

      if (proj.isInside) {
        // Point is strictly inside a solid collider: project outward toward nearest boundary face + clearance
        let nx = px - nd.x;
        let ny = py - nd.y;
        let nz = pz - nd.z;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-4) {
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }
        const pushMargin = NODE_RADIUS + 0.04;
        nd.x = px + nx * pushMargin;
        nd.y = py + ny * pushMargin;
        nd.z = pz + nz * pushMargin;
        // Damp tangential velocity against the obstacle so links glide naturally without bouncing
        rope.prev[idx].x = THREE.MathUtils.lerp(rope.prev[idx].x, nd.x, 0.42);
        rope.prev[idx].y = THREE.MathUtils.lerp(rope.prev[idx].y, nd.y, 0.42);
        rope.prev[idx].z = THREE.MathUtils.lerp(rope.prev[idx].z, nd.z, 0.42);
        if (recordClamp) {
          rope.wasClamped[idx] = 1;
          rope.lastNormalX[idx] = nx;
          rope.lastNormalY[idx] = ny;
          rope.lastNormalZ[idx] = nz;
        }
        return -dist;
      }

      if (dist < NODE_RADIUS + 0.015) {
        let nx = dx;
        let ny = dy;
        let nz = dz;
        if (dist > 1e-4) {
          nx /= dist;
          ny /= dist;
          nz /= dist;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }
        const targetDist = NODE_RADIUS + 0.015;
        nd.x = px + nx * targetDist;
        nd.y = py + ny * targetDist;
        nd.z = pz + nz * targetDist;
        rope.prev[idx].x = THREE.MathUtils.lerp(rope.prev[idx].x, nd.x, 0.28);
        rope.prev[idx].y = THREE.MathUtils.lerp(rope.prev[idx].y, nd.y, 0.28);
        rope.prev[idx].z = THREE.MathUtils.lerp(rope.prev[idx].z, nd.z, 0.28);
        if (recordClamp) {
          rope.wasClamped[idx] = 1;
          rope.lastNormalX[idx] = nx;
          rope.lastNormalY[idx] = ny;
          rope.lastNormalZ[idx] = nz;
        }
        return targetDist;
      }

      return dist;
    };

    // Helper: Swept raycast between two points so thin pillar rims / walls never tunnel through a link!
    const resolveSweptSegment = (
      fromX: number,
      fromY: number,
      fromZ: number,
      toVec: THREE.Vector3,
      rope: VerletRopeState,
      idx: number
    ): void => {
      if (!queriesReady) return;
      _segDir.set(toVec.x - fromX, toVec.y - fromY, toVec.z - fromZ);
      const len = _segDir.length();
      if (len < 0.08 || len > 8.0) return;
      _segDir.multiplyScalar(1 / len);

      ray.origin.x = fromX;
      ray.origin.y = fromY;
      ray.origin.z = fromZ;
      ray.dir.x = _segDir.x;
      ray.dir.y = _segDir.y;
      ray.dir.z = _segDir.z;

      const hit = world.castRayAndGetNormal(
        ray,
        len,
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        filterNonPartyCollider
      );
      if (hit && hit.normal && hit.timeOfImpact > 0.01 && hit.timeOfImpact < len - 0.01) {
        const hx = fromX + _segDir.x * hit.timeOfImpact;
        const hy = fromY + _segDir.y * hit.timeOfImpact;
        const hz = fromZ + _segDir.z * hit.timeOfImpact;
        const pushOut = NODE_RADIUS + 0.05;
        toVec.x = hx + hit.normal.x * pushOut;
        toVec.y = hy + hit.normal.y * pushOut;
        toVec.z = hz + hit.normal.z * pushOut;
        rope.wasClamped[idx] = 1;
        rope.lastNormalX[idx] = hit.normal.x;
        rope.lastNormalY[idx] = hit.normal.y;
        rope.lastNormalZ[idx] = hit.normal.z;
      }
    };

    let writeIdx = 0;
    let totalEmbedded = 0;
    let globalMinClearance = 10.0;
    let globalMaxPathRatio = 1.0;

    for (let s = 0; s < activeSegs; s++) {
      const rope = ropesRef.current[s];
      const seg = runtimeRef.segments[s];
      const mA = runtimeRef.party[s];
      const mB = runtimeRef.party[s + 1];

      _p0.set(mA.pos.x, mA.pos.y + PHYSICS.WAIST_OFFSET_Y, mA.pos.z);
      _p1.set(mB.pos.x, mB.pos.y + PHYSICS.WAIST_OFFSET_Y, mB.pos.z);

      const needReset =
        forceReset ||
        !rope.initialized ||
        rope.visA.distanceTo(_p0) > 4.5 ||
        rope.visB.distanceTo(_p1) > 4.5;

      if (needReset) {
        resetRopeArc(rope, _p0, _p1, graceActive ? 0.42 : 0.30);
      } else {
        // Gentle anchor smoothing keeps remote network updates from fighting local obstacle collision!
        const aBlend = runtimeRef.remoteSlots.has(s) ? 1 - Math.exp(-26 * dt) : 1.0;
        const bBlend = runtimeRef.remoteSlots.has(s + 1) ? 1 - Math.exp(-26 * dt) : 1.0;
        rope.visA.lerp(_p0, aBlend);
        rope.visB.lerp(_p1, bBlend);
        rope.smoothLen = THREE.MathUtils.lerp(rope.smoothLen, seg.effectiveLength, 1 - Math.exp(-16 * dt));
      }

      const aAnchor = rope.visA;
      const bAnchor = rope.visB;

      // Verlet integration (gentle gravity sag when slack, light sway)
      const directDist = aAnchor.distanceTo(bAnchor);
      const slackRatio = THREE.MathUtils.clamp((PHYSICS.CHAIN_REST_LENGTH - directDist) / 2.2, 0, 1);
      const damping = 0.935;
      const windX = Math.sin(tClock * 1.9 + s * 1.7) * (0.45 + slackRatio * 0.7);
      const windZ = Math.cos(tClock * 1.5 + s * 2.1) * (0.35 + slackRatio * 0.55);
      const gravY = graceActive ? -8.5 : -19.5; // Light calm arc during reset grace window

      rope.pos[0].copy(aAnchor);
      rope.prev[0].copy(aAnchor);
      rope.pos[NODES_PER_SEG - 1].copy(bAnchor);
      rope.prev[NODES_PER_SEG - 1].copy(bAnchor);

      for (let i = 1; i < NODES_PER_SEG - 1; i++) {
        rope.wasClamped[i] = 0;
        const cur = rope.pos[i];
        const prv = rope.prev[i];
        const oldX = cur.x;
        const oldY = cur.y;
        const oldZ = cur.z;

        const vx = THREE.MathUtils.clamp((cur.x - prv.x) * damping, -0.35, 0.35);
        const vy = THREE.MathUtils.clamp((cur.y - prv.y) * damping, -0.35, 0.35);
        const vz = THREE.MathUtils.clamp((cur.z - prv.z) * damping, -0.35, 0.35);
        prv.copy(cur);
        cur.x += vx + windX * dtSq;
        cur.y += vy + gravY * dtSq;
        cur.z += vz + windZ * dtSq;

        // Prevent single-frame tunneling through thin ledges/pillars
        resolveSweptSegment(oldX, oldY, oldZ, cur, rope, i);
      }

      // Compute natural rope total length: catenary sag when slack, taut straight line when pulled tight
      const slackAllowance = THREE.MathUtils.clamp((rope.smoothLen - directDist) * 0.42, 0, 1.05);
      const ropeTotalLen = Math.max(
        directDist,
        Math.min(rope.smoothLen * 1.02, directDist + (graceActive ? 0.55 : slackAllowance))
      );
      const restSegLen = ropeTotalLen / (NODES_PER_SEG - 1);

      // Iterative PBD length solving interleaved with true 3D solid collision push-out!
      const ITERATIONS = 8;
      for (let iter = 0; iter < ITERATIONS; iter++) {
        rope.pos[0].copy(aAnchor);
        rope.pos[NODES_PER_SEG - 1].copy(bAnchor);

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

        // Push nodes cleanly out of 3D static geometry inside the solver loop (every 2 iters + final pass!)
        if (iter % 2 === 1 || iter === ITERATIONS - 1) {
          for (let i = 1; i < NODES_PER_SEG - 1; i++) {
            resolveNode3DCollision(rope, i, iter === ITERATIONS - 1);
          }
        }
      }

      if (!queriesReady) {
        // Gentle analytical floor clamp during paused Main Menu / Lobby preview
        const menuFloorY = Math.min(aAnchor.y, bAnchor.y) - 0.58;
        for (let i = 1; i < NODES_PER_SEG - 1; i++) {
          if (rope.pos[i].y < menuFloorY) rope.pos[i].y = menuFloorY;
        }
      }

      // Compute polyline path length for Anti-Snag detection & chord sweep pass
      let pathLen = 0;
      for (let i = 0; i < NODES_PER_SEG - 1; i++) {
        pathLen += rope.pos[i].distanceTo(rope.pos[i + 1]);
      }
      const pathRatio = pathLen / Math.max(0.5, directDist);
      if (pathRatio > globalMaxPathRatio) globalMaxPathRatio = pathRatio;
      const excessivelyWrapped = pathLen > Math.max(directDist * 1.48 + 0.75, PHYSICS.CHAIN_HARD_LIMIT + 0.6);

      // Swept neighbor pass + Anti-Snag escape so rope wraps cleanly over rims and NEVER locks in crevices!
      for (let i = 1; i < NODES_PER_SEG - 1; i++) {
        const nd = rope.pos[i];
        const prevNd = rope.pos[i - 1];
        resolveSweptSegment(prevNd.x, prevNd.y, prevNd.z, nd, rope, i);

        // Compute bend sharpness at node `i`
        _vA.subVectors(prevNd, nd).normalize();
        _vB.subVectors(rope.pos[i + 1], nd).normalize();
        const bendDot = _vA.dot(_vB); // -1 = straight (180°), +1 = hairpin fold (0°)
        const sharpFold = bendDot > 0.35; // Interior angle < ~70° (pinched!)

        if (rope.wasClamped[i]) {
          rope.snagTimer[i] += dt;
        } else {
          rope.snagTimer[i] = Math.max(0, rope.snagTimer[i] - dt * 2.5);
        }

        if (excessivelyWrapped || (rope.snagTimer[i] > 0.35 && sharpFold)) {
          const frac = i / (NODES_PER_SEG - 1);
          _chordPt.lerpVectors(aAnchor, bAnchor, frac);
          const lift = Math.min(0.28, dt * 3.8);
          nd.x = THREE.MathUtils.lerp(nd.x, _chordPt.x + rope.lastNormalX[i] * 0.14, lift);
          nd.y = THREE.MathUtils.lerp(nd.y, Math.max(_chordPt.y + 0.25, nd.y + 0.22), lift);
          nd.z = THREE.MathUtils.lerp(nd.z, _chordPt.z + rope.lastNormalZ[i] * 0.14, lift);
          rope.prev[i].lerp(nd, 0.55);
          rope.snagTimer[i] = Math.max(0, rope.snagTimer[i] - dt * 1.5);
          runtimeRef.chainDebug.snagEscapes += 1;
        }

        // Final collision validation check after anti-snag lift (records true residual clearance!)
        const clr = resolveNode3DCollision(rope, i, false);
        if (clr < globalMinClearance) globalMinClearance = clr;
        if (clr < -0.02) totalEmbedded += 1;
      }

      const stretchScale =
        directDist > seg.effectiveLength
          ? Math.min(1.22, directDist / Math.max(1.2, seg.effectiveLength))
          : 1.0;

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

    runtimeRef.chainDebug.embeddedNodesAfterSolve = totalEmbedded;
    runtimeRef.chainDebug.minClearance = globalMinClearance === 10.0 ? 1.0 : globalMinClearance;
    runtimeRef.chainDebug.maxPathRatio = globalMaxPathRatio;
    runtimeRef.chainDebug.graceActive = graceActive;

    inst.count = writeIdx;
    inst.instanceMatrix.needsUpdate = true;

    if (materialRef.current) {
      if (graceActive) {
        materialRef.current.emissive.copy(_emissiveGrace);
        materialRef.current.emissiveIntensity = 0.35;
      } else if (runtimeRef.activeWinching) {
        materialRef.current.emissive.copy(_emissiveWinch);
        materialRef.current.emissiveIntensity = 1.35 + Math.sin(tClock * 16) * 0.25;
      } else {
        const tNorm = THREE.MathUtils.clamp((runtimeRef.maxChainTension - 0.25) / 0.75, 0, 1);
        materialRef.current.emissive.lerpColors(_emissiveCalm, _emissiveTaut, tNorm);
        materialRef.current.emissiveIntensity = tNorm * 1.45;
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
