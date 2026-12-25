import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useRapier } from '@react-three/rapier';
import * as THREE from 'three';
import { PHYSICS } from '../physics/constants';
import { runtimeRef } from '../store/gameStore';

const LINK_COUNT = PHYSICS.CHAIN_LINK_COUNT;

const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _targetMid = new THREE.Vector3();
const _pos = new THREE.Vector3();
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

/**
 * Visual-only instanced iron chain connecting waist A & waist B with natural catenary sag
 * AND per-link surface clearance raycasts so links NEVER slice through platform floors or stairs.
 * Single Draw Call via InstancedMesh, ZERO physics rigidbodies.
 */
export function ChainVisual() {
  const { rapier, world } = useRapier();
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const smoothMidRef = useRef(new THREE.Vector3(0, 1.0, 0));
  const linkPosCacheRef = useRef<THREE.Vector3[]>(
    Array.from({ length: LINK_COUNT }, () => new THREE.Vector3())
  );
  const initializedRef = useRef(false);

  const linkGeometry = useMemo(() => {
    const geom = new THREE.TorusGeometry(0.112, 0.032, 6, 12);
    geom.scale(0.72, 1.0, 1.38);
    return geom;
  }, []);

  useFrame((_, delta) => {
    const inst = meshRef.current;
    if (!inst) return;
    const dt = Math.min(delta, 0.05);

    _p0.set(runtimeRef.posA.x, runtimeRef.posA.y + PHYSICS.WAIST_OFFSET_Y, runtimeRef.posA.z);
    _p1.set(runtimeRef.posB.x, runtimeRef.posB.y + PHYSICS.WAIST_OFFSET_Y, runtimeRef.posB.z);

    const dist = _p0.distanceTo(_p1);
    const slackSq = Math.max(0, PHYSICS.CHAIN_MAX_LENGTH * PHYSICS.CHAIN_MAX_LENGTH - dist * dist);
    const sag = THREE.MathUtils.clamp(Math.sqrt(slackSq) * 0.25, 0.02, 1.15);

    _targetMid.addVectors(_p0, _p1).multiplyScalar(0.5);
    _targetMid.y -= sag;

    if (!initializedRef.current || smoothMidRef.current.distanceTo(_targetMid) > 8) {
      smoothMidRef.current.copy(_targetMid);
      initializedRef.current = true;
    } else {
      const lerpAlpha = 1 - Math.exp(-16 * dt);
      smoothMidRef.current.lerp(_targetMid, lerpAlpha);
    }

    const mid = smoothMidRef.current;
    const stretchScale = dist > PHYSICS.CHAIN_MAX_LENGTH ? dist / PHYSICS.CHAIN_MAX_LENGTH : 1.0;
    const linkPositions = linkPosCacheRef.current;
    const bodyA = runtimeRef.bodyA;
    const bodyB = runtimeRef.bodyB;
    const downDir = { x: 0, y: -1, z: 0 };

    // 1. Sample curve points & enforce ground surface clearance per link (every 2nd link probed + interpolated)
    for (let i = 0; i < LINK_COUNT; i++) {
      const t = (i + 0.5) / LINK_COUNT;
      const omt = 1 - t;
      const lp = linkPositions[i];
      lp.set(
        omt * omt * _p0.x + 2 * omt * t * mid.x + t * t * _p1.x,
        omt * omt * _p0.y + 2 * omt * t * mid.y + t * t * _p1.y,
        omt * omt * _p0.z + 2 * omt * t * mid.z + t * t * _p1.z
      );

      // Probe floor surface from 0.95m above link downward to keep links strictly above solid decks
      const probeStartY = Math.max(lp.y, Math.min(_p0.y, _p1.y)) + 0.55;
      const maxToi = Math.max(1.25, probeStartY - lp.y + 0.45);
      const ray = new rapier.Ray({ x: lp.x, y: probeStartY, z: lp.z }, downDir);
      const hit = world.castRay(
        ray,
        maxToi,
        true,
        undefined,
        undefined,
        undefined,
        bodyA ?? undefined,
        (collider) => {
          const parent = collider.parent();
          if (bodyA && parent && parent.handle === bodyA.handle) return false;
          if (bodyB && parent && parent.handle === bodyB.handle) return false;
          return !collider.isSensor();
        }
      );

      if (hit) {
        const floorY = probeStartY - hit.timeOfImpact;
        if (lp.y < floorY + 0.13) {
          lp.y = floorY + 0.13;
        }
      }
    }

    // Light 1-pass Laplacian smoothing on Y so grounded links rest smoothly across ledges without kinks
    for (let i = 1; i < LINK_COUNT - 1; i++) {
      const avgY = (linkPositions[i - 1].y + linkPositions[i + 1].y) * 0.5;
      if (avgY > linkPositions[i].y) {
        linkPositions[i].y = THREE.MathUtils.lerp(linkPositions[i].y, avgY, 0.35);
      }
    }

    // 2. Orient & write instance matrices
    for (let i = 0; i < LINK_COUNT; i++) {
      _pos.copy(linkPositions[i]);
      const prev = i > 0 ? linkPositions[i - 1] : _p0;
      const next = i < LINK_COUNT - 1 ? linkPositions[i + 1] : _p1;
      _tangent.subVectors(next, prev);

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

      if (i % 2 === 1) {
        _rollQuat.setFromAxisAngle(_tangent, Math.PI * 0.5);
        _quat.premultiply(_rollQuat);
      }

      _scale.set(1, 1, stretchScale);
      _matrix.compose(_pos, _quat, _scale);
      inst.setMatrixAt(i, _matrix);
    }

    inst.instanceMatrix.needsUpdate = true;

    if (materialRef.current) {
      const tNorm = THREE.MathUtils.clamp((runtimeRef.chainTension - 0.35) / 0.65, 0, 1);
      materialRef.current.emissive.lerpColors(_emissiveCalm, _emissiveTaut, tNorm);
      materialRef.current.emissiveIntensity = tNorm * 1.55;
    }
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[linkGeometry, undefined, LINK_COUNT]}
      frustumCulled={false}
      castShadow
    >
      <meshStandardMaterial
        ref={materialRef}
        color="#434750"
        metalness={0.85}
        roughness={0.3}
      />
    </instancedMesh>
  );
}
