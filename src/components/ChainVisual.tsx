import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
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
 * Visual-only instanced iron chain connecting waist A & waist B with natural catenary sag.
 * Single Draw Call via InstancedMesh, ZERO physics rigidbodies.
 */
export function ChainVisual() {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial>(null);
  const smoothMidRef = useRef(new THREE.Vector3(0, 1.0, 0));
  const initializedRef = useRef(false);

  // Elongated oval chain-link geometry built from a stretched torus
  const linkGeometry = useMemo(() => {
    const geom = new THREE.TorusGeometry(0.115, 0.032, 6, 12);
    // Stretch along Z so links chain cleanly along curve tangent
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
    const sag = THREE.MathUtils.clamp(Math.sqrt(slackSq) * 0.28, 0.02, 1.35);

    _targetMid.addVectors(_p0, _p1).multiplyScalar(0.5);
    _targetMid.y -= sag;

    if (!initializedRef.current || smoothMidRef.current.distanceTo(_targetMid) > 8) {
      smoothMidRef.current.copy(_targetMid);
      initializedRef.current = true;
    } else {
      // Exponentially damped sway inertia for organic hanging feel
      const lerpAlpha = 1 - Math.exp(-16 * dt);
      smoothMidRef.current.lerp(_targetMid, lerpAlpha);
    }

    const mid = smoothMidRef.current;

    // Slight stretch scale when chain is pulled past slack
    const stretchScale = dist > PHYSICS.CHAIN_MAX_LENGTH ? dist / PHYSICS.CHAIN_MAX_LENGTH : 1.0;

    for (let i = 0; i < LINK_COUNT; i++) {
      const t = (i + 0.5) / LINK_COUNT;
      const omt = 1 - t;

      // Quadratic Bezier position: (1-t)^2 P0 + 2(1-t)t Pmid + t^2 P1
      _pos.set(
        omt * omt * _p0.x + 2 * omt * t * mid.x + t * t * _p1.x,
        omt * omt * _p0.y + 2 * omt * t * mid.y + t * t * _p1.y,
        omt * omt * _p0.z + 2 * omt * t * mid.z + t * t * _p1.z
      );

      // Analytical Bezier derivative for smooth link alignment
      _tangent.set(
        2 * omt * (mid.x - _p0.x) + 2 * t * (_p1.x - mid.x),
        2 * omt * (mid.y - _p0.y) + 2 * t * (_p1.y - mid.y),
        2 * omt * (mid.z - _p0.z) + 2 * t * (_p1.z - mid.z)
      );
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

      // Alternate 90° roll per link so adjacent links genuinely interlock
      if (i % 2 === 1) {
        _rollQuat.setFromAxisAngle(_tangent, Math.PI * 0.5);
        _quat.premultiply(_rollQuat);
      }

      _scale.set(1, 1, stretchScale);
      _matrix.compose(_pos, _quat, _scale);
      inst.setMatrixAt(i, _matrix);
    }

    inst.instanceMatrix.needsUpdate = true;

    // Tension visual feedback: forged iron glows warm ember-gold when taut
    if (materialRef.current) {
      const tNorm = THREE.MathUtils.clamp((runtimeRef.chainTension - 0.35) / 0.65, 0, 1);
      materialRef.current.emissive.lerpColors(_emissiveCalm, _emissiveTaut, tNorm);
      materialRef.current.emissiveIntensity = tNorm * 1.45;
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
        metalness={0.82}
        roughness={0.32}
      />
    </instancedMesh>
  );
}
