import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CapsuleCollider, RapierRigidBody, RigidBody, useRapier } from '@react-three/rapier';
import * as THREE from 'three';
import { getZoneForAltitude, PHYSICS } from '../physics/constants';
import { solveChainConstraint } from '../physics/chainConstraint';
import { CompanionAIController } from '../physics/companionAI';
import { CHECKPOINT_LIST } from '../level/levelData';
import { INITIAL_SPAWN, runtimeRef, useGameStore } from '../store/gameStore';
import { networkTransport, PlayerAnimState } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';

const _posA = new THREE.Vector3();
const _posB = new THREE.Vector3();
const _velA = new THREE.Vector3();
const _velB = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wishA = new THREE.Vector3();
const _wishB = new THREE.Vector3();
const _windVec = new THREE.Vector3();

const FOOT_RAY_OFFSETS: [number, number][] = [
  [0, 0],
  [0.24, 0],
  [-0.24, 0],
  [0, 0.24],
  [0, -0.24],
];

declare global {
  interface Window {
    __SKYCHAIN__?: {
      getState: () => {
        altitude: number;
        altitudeA: number;
        altitudeB: number;
        zone: string;
        controlMode: string;
        casualCheckpoints: boolean;
        chainDistance: number;
        chainTension: number;
        groundedA: boolean;
        groundedB: boolean;
        posA: [number, number, number];
        posB: [number, number, number];
        checkpoints: typeof CHECKPOINT_LIST;
      };
      warpToCheckpoint: (id: string) => boolean;
      warpToPos: (x: number, y: number, z: number) => void;
      toggleMode: () => void;
      reset: (hard?: boolean) => void;
    };
  }
}

export function PlayerController() {
  const { rapier, world } = useRapier();
  const bodyARef = useRef<RapierRigidBody>(null);
  const bodyBRef = useRef<RapierRigidBody>(null);
  const aiRef = useRef(new CompanionAIController());

  const keysRef = useRef<Set<string>>(new Set());
  const coyoteARef = useRef(0);
  const coyoteBRef = useRef(0);
  const jumpBufARef = useRef(0);
  const jumpBufBRef = useRef(0);
  const jumpCutPendingARef = useRef(false);
  const jumpCutPendingBRef = useRef(false);
  const prevGroundedARef = useRef(true);
  const prevVyARef = useRef(0);
  const hudAccumRef = useRef(0);
  const handledResetNonceRef = useRef(0);

  const muted = useGameStore((s) => s.muted);
  useEffect(() => {
    soundEngine.setMuted(muted);
  }, [muted]);

  // Register live RapierRigidBody references for FollowCamera Spring Arm & ChainVisual floor clearance
  useEffect(() => {
    const syncBodies = () => {
      runtimeRef.bodyA = bodyARef.current;
      runtimeRef.bodyB = bodyBRef.current;
    };
    syncBodies();
    const id = window.setTimeout(syncBodies, 120);
    return () => {
      window.clearTimeout(id);
      runtimeRef.bodyA = null;
      runtimeRef.bodyB = null;
    };
  }, []);

  const teleportPair = (target: [number, number, number]) => {
    const bA = bodyARef.current;
    const bB = bodyBRef.current;
    if (!bA || !bB) return;

    const ax = target[0] - 0.95;
    const ay = target[1];
    const az = target[2];
    const bx = target[0] + 0.95;
    const by = target[1];
    const bz = target[2];

    bA.setTranslation({ x: ax, y: ay, z: az }, true);
    bB.setTranslation({ x: bx, y: by, z: bz }, true);
    bA.setLinvel({ x: 0, y: 0, z: 0 }, true);
    bB.setLinvel({ x: 0, y: 0, z: 0 }, true);

    runtimeRef.posA.set(ax, ay, az);
    runtimeRef.posB.set(bx, by, bz);
    runtimeRef.velA.set(0, 0, 0);
    runtimeRef.velB.set(0, 0, 0);
    coyoteARef.current = PHYSICS.COYOTE_TIME;
    coyoteBRef.current = PHYSICS.COYOTE_TIME;
    jumpBufARef.current = 0;
    jumpBufBRef.current = 0;
    prevGroundedARef.current = true;
    aiRef.current.reset();
  };

  useEffect(() => {
    const unlockAudio = () => soundEngine.unlock();

    const onKeyDown = (e: KeyboardEvent) => {
      soundEngine.unlock();
      const code = e.code;

      if (code === 'Tab') {
        e.preventDefault();
        useGameStore.getState().toggleControlMode();
        return;
      }

      if (code === 'Escape' && !document.pointerLockElement) {
        const s = useGameStore.getState();
        s.setPauseMenuOpen(!s.pauseMenuOpen);
        return;
      }

      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      if (!e.repeat) {
        if (code === 'Space') {
          jumpBufARef.current = PHYSICS.JUMP_BUFFER_TIME;
        }
        if (code === 'Enter' || code === 'ShiftRight' || code === 'Numpad0') {
          jumpBufBRef.current = PHYSICS.JUMP_BUFFER_TIME;
        }
        if (code === 'KeyR') {
          useGameStore.getState().triggerReset(e.shiftKey);
        }
        if (code === 'KeyH') {
          useGameStore.getState().toggleHelp();
        }
        if (code === 'KeyM') {
          useGameStore.getState().toggleMuted();
        }
        // Digit 1..8 quick checkpoint jump when Casual Checkpoints mode is active
        if (code.startsWith('Digit') && useGameStore.getState().casualCheckpoints) {
          const idx = Number.parseInt(code.slice(5), 10) - 1;
          const cp = CHECKPOINT_LIST[idx];
          if (cp) {
            useGameStore.getState().requestWarp(cp.spawnPos, cp.label, cp.id);
          }
        }
      }

      keysRef.current.add(code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      if (e.code === 'Space') {
        jumpCutPendingARef.current = true;
      }
      if (e.code === 'Enter' || e.code === 'ShiftRight' || e.code === 'Numpad0') {
        jumpCutPendingBRef.current = true;
      }
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  useEffect(() => {
    window.__SKYCHAIN__ = {
      getState: () => {
        const s = useGameStore.getState();
        return {
          altitude: s.altitude,
          altitudeA: s.altitudeA,
          altitudeB: s.altitudeB,
          zone: s.zone,
          controlMode: s.controlMode,
          casualCheckpoints: s.casualCheckpoints,
          chainDistance: runtimeRef.chainDistance,
          chainTension: runtimeRef.chainTension,
          groundedA: runtimeRef.groundedA,
          groundedB: runtimeRef.groundedB,
          posA: [runtimeRef.posA.x, runtimeRef.posA.y, runtimeRef.posA.z],
          posB: [runtimeRef.posB.x, runtimeRef.posB.y, runtimeRef.posB.z],
          checkpoints: CHECKPOINT_LIST,
        };
      },
      warpToCheckpoint: (id: string) => {
        const cp = CHECKPOINT_LIST.find((c) => c.id === id);
        if (!cp) return false;
        useGameStore.getState().requestWarp(cp.spawnPos, cp.label, cp.id);
        return true;
      },
      warpToPos: (x: number, y: number, z: number) => {
        useGameStore.getState().requestWarp([x, y, z]);
      },
      toggleMode: () => useGameStore.getState().toggleControlMode(),
      reset: (hard = false) => useGameStore.getState().triggerReset(hard),
    };
    return () => {
      delete window.__SKYCHAIN__;
    };
  }, []);

  const probeGround = (pos: THREE.Vector3, selfBody: RapierRigidBody): boolean => {
    const startY = pos.y - 0.34;
    const maxToi = 0.63;
    const dir = { x: 0, y: -1, z: 0 };

    for (let i = 0; i < FOOT_RAY_OFFSETS.length; i++) {
      const [ox, oz] = FOOT_RAY_OFFSETS[i];
      const ray = new rapier.Ray({ x: pos.x + ox, y: startY, z: pos.z + oz }, dir);
      const hit = world.castRay(ray, maxToi, true, undefined, undefined, undefined, selfBody);
      if (hit && hit.timeOfImpact <= maxToi) {
        return true;
      }
    }
    return false;
  };

  const probeAheadAtDist = (
    pos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    dist: number,
    selfBody: RapierRigidBody
  ): boolean => {
    const ray = new rapier.Ray(
      { x: pos.x + dirX * dist, y: pos.y - 0.08, z: pos.z + dirZ * dist },
      { x: 0, y: -1, z: 0 }
    );
    const hit = world.castRay(ray, 2.4, true, undefined, undefined, undefined, selfBody);
    return hit !== null;
  };

  const isInUpdraft = (pos: THREE.Vector3): boolean => {
    for (const up of runtimeRef.updraftVolumes.values()) {
      if (pos.y >= up.baseY - 0.6 && pos.y <= up.baseY + up.height + 1.6) {
        const dx = pos.x - up.center.x;
        const dz = pos.z - up.center.z;
        if (dx * dx + dz * dz <= up.radius * up.radius) {
          return true;
        }
      }
    }
    return false;
  };

  const sampleCrosswind = (pos: THREE.Vector3, out: THREE.Vector3): boolean => {
    out.set(0, 0, 0);
    let active = false;
    for (const cw of runtimeRef.crosswindVolumes.values()) {
      if (
        Math.abs(pos.x - cw.center.x) <= cw.halfSize.x &&
        Math.abs(pos.y - cw.center.y) <= cw.halfSize.y &&
        Math.abs(pos.z - cw.center.z) <= cw.halfSize.z
      ) {
        out.add(cw.force);
        active = true;
      }
    }
    return active;
  };

  const checkBouncePad = (pos: THREE.Vector3, vel: THREE.Vector3, nowSec: number): boolean => {
    const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
    for (const pad of runtimeRef.bouncePads.values()) {
      const dx = pos.x - pad.center.x;
      const dz = pos.z - pad.center.z;
      const dy = footY - pad.center.y;
      if (dx * dx + dz * dz <= pad.radius * pad.radius && dy >= -0.45 && dy <= 0.85 && vel.y <= 3.5) {
        vel.y = pad.power;
        pad.lastBounceTime = nowSec;
        return true;
      }
    }
    return false;
  };

  const applyMovingPlatformCarry = (
    body: RapierRigidBody,
    pos: THREE.Vector3,
    grounded: boolean
  ) => {
    if (!grounded) return;
    const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
    for (const mp of runtimeRef.movingPlatforms.values()) {
      const withinX = Math.abs(pos.x - mp.position.x) <= mp.halfSize.x + 0.45;
      const withinZ = Math.abs(pos.z - mp.position.z) <= mp.halfSize.z + 0.45;
      const withinY = Math.abs(footY - mp.position.y) <= 0.6;
      if (withinX && withinZ && withinY) {
        if (mp.delta.lengthSq() > 1e-8) {
          pos.add(mp.delta);
          body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
        }
        return;
      }
    }
  };

  const checkCrumbleStep = (pos: THREE.Vector3, grounded: boolean) => {
    if (!grounded) return;
    const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
    for (const cr of runtimeRef.crumblePlatforms.values()) {
      if (cr.state !== 'solid') continue;
      const withinX = Math.abs(pos.x - cr.center.x) <= cr.halfSize.x + 0.32;
      const withinZ = Math.abs(pos.z - cr.center.z) <= cr.halfSize.z + 0.32;
      const withinY = Math.abs(footY - cr.center.y) <= 0.5;
      if (withinX && withinZ && withinY) {
        cr.state = 'shaking';
        cr.timer = 0;
      }
    }
  };

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.04);
    const bodyA = bodyARef.current;
    const bodyB = bodyBRef.current;
    if (!bodyA || !bodyB) return;

    runtimeRef.bodyA = bodyA;
    runtimeRef.bodyB = bodyB;

    const store = useGameStore.getState();

    // Handle explicit Reset (`R` / `Shift+R`)
    if (store.resetNonce !== handledResetNonceRef.current) {
      handledResetNonceRef.current = store.resetNonce;
      const spawn =
        store.hardResetRequested || !store.casualCheckpoints
          ? INITIAL_SPAWN
          : store.activeCheckpointPos;
      teleportPair(spawn);
      networkTransport.sendLevelEvent({
        tick: runtimeRef.tick,
        type: 'respawn',
        checkpointId: store.activeCheckpointId,
      });
      return;
    }

    // Handle Warp request
    if (store.warpTarget) {
      const target = store.warpTarget;
      store.consumeWarp();
      teleportPair(target);
      return;
    }

    // Freeze simulation input while ESC pause menu is open
    if (store.pauseMenuOpen) {
      bodyA.setLinvel({ x: 0, y: 0, z: 0 }, true);
      bodyB.setLinvel({ x: 0, y: 0, z: 0 }, true);
      return;
    }

    runtimeRef.tick += 1;

    // 1. Read latest rigidbody poses & velocities
    const tA = bodyA.translation();
    const tB = bodyB.translation();
    const vA = bodyA.linvel();
    const vB = bodyB.linvel();
    _posA.set(tA.x, tA.y, tA.z);
    _posB.set(tB.x, tB.y, tB.z);
    _velA.set(vA.x, vA.y, vA.z);
    _velB.set(vB.x, vB.y, vB.z);

    // 2. Ground checks (5-ray downward probe)
    const groundedA = _velA.y <= 1.2 && probeGround(_posA, bodyA);
    const groundedB = _velB.y <= 1.2 && probeGround(_posB, bodyB);

    if (groundedA && !prevGroundedARef.current && prevVyARef.current < -3.5) {
      soundEngine.playLand(prevVyARef.current);
    }
    prevGroundedARef.current = groundedA;
    prevVyARef.current = _velA.y;

    applyMovingPlatformCarry(bodyA, _posA, groundedA);
    applyMovingPlatformCarry(bodyB, _posB, groundedB);
    checkCrumbleStep(_posA, groundedA);
    checkCrumbleStep(_posB, groundedB);

    coyoteARef.current = groundedA ? PHYSICS.COYOTE_TIME : Math.max(0, coyoteARef.current - dt);
    coyoteBRef.current = groundedB ? PHYSICS.COYOTE_TIME : Math.max(0, coyoteBRef.current - dt);
    jumpBufARef.current = Math.max(0, jumpBufARef.current - dt);
    jumpBufBRef.current = Math.max(0, jumpBufBRef.current - dt);

    // 3. Camera-relative movement axes on XZ plane
    const camYaw = runtimeRef.cameraYaw;
    _forward.set(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    _right.set(Math.cos(camYaw), 0, -Math.sin(camYaw));

    const keys = keysRef.current;

    const inAX = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const inAZ = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    _wishA.set(0, 0, 0).addScaledVector(_right, inAX).addScaledVector(_forward, inAZ);
    if (_wishA.lengthSq() > 1e-4) {
      _wishA.normalize();
      runtimeRef.yawA = Math.atan2(_wishA.x, _wishA.z);
    }

    let aJustJumped = false;
    if (jumpBufARef.current > 0 && coyoteARef.current > 0) {
      _velA.y = PHYSICS.JUMP_VELOCITY;
      coyoteARef.current = 0;
      jumpBufARef.current = 0;
      jumpCutPendingARef.current = false;
      aJustJumped = true;
      soundEngine.playJump();
    } else if (jumpCutPendingARef.current) {
      jumpCutPendingARef.current = false;
      if (_velA.y > 4.5 && !isInUpdraft(_posA)) {
        _velA.y *= PHYSICS.JUMP_CUT_MULTIPLIER;
      }
    }

    let hoistB = false;
    let speedScaleB = 1.0;

    if (store.controlMode === 'local') {
      const inBX = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
      const inBZ = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
      _wishB.set(0, 0, 0).addScaledVector(_right, inBX).addScaledVector(_forward, inBZ);
      if (_wishB.lengthSq() > 1e-4) {
        _wishB.normalize();
        runtimeRef.yawB = Math.atan2(_wishB.x, _wishB.z);
      }
      hoistB = keys.has('ControlRight');
    } else {
      const toAX = _posA.x - _posB.x;
      const toAZ = _posA.z - _posB.z;
      const len = Math.hypot(toAX, toAZ) || 1;
      const groundNearAhead = probeAheadAtDist(_posB, toAX / len, toAZ / len, 0.75, bodyB);
      const groundMidAhead = probeAheadAtDist(_posB, toAX / len, toAZ / len, 1.45, bodyB);

      const aiOut = aiRef.current.update({
        posA: _posA,
        posB: _posB,
        velA: _velA,
        velB: _velB,
        groundedA,
        groundedB,
        aJustJumped,
        groundNearAheadOfB: groundNearAhead,
        groundMidAheadOfB: groundMidAhead,
        obstacles: runtimeRef.obstaclePosts.values(),
        dt,
      });

      _wishB.set(aiOut.moveDirX, 0, aiOut.moveDirZ);
      speedScaleB = aiOut.speedScale;
      hoistB = aiOut.wantHoist;

      if (_wishB.lengthSq() > 1e-4 && speedScaleB > 0.05) {
        runtimeRef.yawB = Math.atan2(_wishB.x, _wishB.z);
      }
      if (aiOut.wantJump) {
        jumpBufBRef.current = PHYSICS.JUMP_BUFFER_TIME;
      }
    }

    if (jumpBufBRef.current > 0 && coyoteBRef.current > 0) {
      _velB.y = PHYSICS.JUMP_VELOCITY;
      coyoteBRef.current = 0;
      jumpBufBRef.current = 0;
      jumpCutPendingBRef.current = false;
    } else if (jumpCutPendingBRef.current) {
      jumpCutPendingBRef.current = false;
      if (store.controlMode === 'local' && _velB.y > 4.5 && !isInUpdraft(_posB)) {
        _velB.y *= PHYSICS.JUMP_CUT_MULTIPLIER;
      }
    }

    // 4. Horizontal motion with crisp Air Control
    const applyHorizontalMotion = (
      vel: THREE.Vector3,
      wish: THREE.Vector3,
      grounded: boolean,
      maxSpeed: number
    ) => {
      const hasInput = wish.lengthSq() > 1e-4 && maxSpeed > 0.01;
      const targetVx = hasInput ? wish.x * maxSpeed : 0;
      const targetVz = hasInput ? wish.z * maxSpeed : 0;
      const rate = grounded
        ? hasInput
          ? PHYSICS.GROUND_ACCEL
          : PHYSICS.GROUND_DECEL
        : hasInput
          ? PHYSICS.AIR_ACCEL
          : PHYSICS.AIR_DECEL;
      const maxStep = rate * dt;
      const dvx = targetVx - vel.x;
      const dvz = targetVz - vel.z;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen <= maxStep) {
        vel.x = targetVx;
        vel.z = targetVz;
      } else if (dvLen > 1e-5) {
        vel.x += (dvx / dvLen) * maxStep;
        vel.z += (dvz / dvLen) * maxStep;
      }
    };

    applyHorizontalMotion(_velA, _wishA, groundedA, PHYSICS.RUN_SPEED);
    applyHorizontalMotion(_velB, _wishB, groundedB, PHYSICS.RUN_SPEED * speedScaleB);

    // Directional Crosswind Zones (pushes players smoothly sideways!)
    const inCrosswindA = sampleCrosswind(_posA, _windVec);
    if (inCrosswindA) {
      _velA.x += _windVec.x * dt;
      _velA.z += _windVec.z * dt;
    }
    const inCrosswindB = sampleCrosswind(_posB, _windVec);
    if (inCrosswindB) {
      _velB.x += _windVec.x * dt;
      _velB.z += _windVec.z * dt;
    }

    const speedA = Math.hypot(_velA.x, _velA.z);
    if (groundedA && speedA > 2.4) {
      soundEngine.playFootstep(getZoneForAltitude(Math.max(0, _posA.y)));
    }

    // 5. Snappy Gravity, Updrafts & Elastic Bouncy Mushroom Pads
    const updraftA = isInUpdraft(_posA);
    const updraftB = isInUpdraft(_posB);

    const applyVerticalForces = (vel: THREE.Vector3, grounded: boolean, inUpdraft: boolean) => {
      if (inUpdraft) {
        const diff = PHYSICS.UPDRAFT_TARGET_VY - vel.y;
        vel.y += Math.sign(diff) * Math.min(Math.abs(diff), PHYSICS.UPDRAFT_ACCEL * dt);
        return;
      }
      if (!grounded) {
        const gMult = vel.y < 0 ? PHYSICS.FALL_GRAVITY_MULTIPLIER : 1.0;
        vel.y = Math.max(PHYSICS.MAX_FALL_SPEED, vel.y + PHYSICS.GRAVITY * gMult * dt);
      } else if (vel.y < -0.5) {
        vel.y = -0.5;
      }
    };

    applyVerticalForces(_velA, groundedA, updraftA);
    applyVerticalForces(_velB, groundedB, updraftB);

    const nowSec = state.clock.elapsedTime;
    if (checkBouncePad(_posA, _velA, nowSec)) {
      coyoteARef.current = 0;
      soundEngine.playBounce();
    }
    if (checkBouncePad(_posB, _velB, nowSec)) {
      coyoteBRef.current = 0;
      soundEngine.playBounce();
    }

    // 6. Soft Player-to-Player Separation (prevents Character A & B body overlap)
    const sepX = _posB.x - _posA.x;
    const sepZ = _posB.z - _posA.z;
    const sepDist = Math.hypot(sepX, sepZ);
    const minBodyDist = PHYSICS.PLAYER_RADIUS * 2.25;
    if (sepDist < minBodyDist && sepDist > 1e-4 && Math.abs(_posA.y - _posB.y) < 1.35) {
      const push = (minBodyDist - sepDist) * 8.5 * dt;
      const nx = sepX / sepDist;
      const nz = sepZ / sepDist;
      _velA.x -= nx * push;
      _velA.z -= nz * push;
      _velB.x += nx * push;
      _velB.z += nz * push;
    }

    // 7. Smooth Physics-Layer Chain Constraint
    const hoistA = keys.has('ShiftLeft') || keys.has('KeyE');
    const chainRes = solveChainConstraint({
      posA: _posA,
      posB: _posB,
      velA: _velA,
      velB: _velB,
      groundedA,
      groundedB,
      hoistA,
      hoistB,
      dt,
    });

    _velA.add(chainRes.deltaVelA);
    _velB.add(chainRes.deltaVelB);

    bodyA.setLinvel({ x: _velA.x, y: _velA.y, z: _velA.z }, true);
    bodyB.setLinvel({ x: _velB.x, y: _velB.y, z: _velB.z }, true);

    if (chainRes.positionFixA) {
      bodyA.setTranslation(
        { x: chainRes.positionFixA.x, y: chainRes.positionFixA.y, z: chainRes.positionFixA.z },
        true
      );
      _posA.copy(chainRes.positionFixA);
    }
    if (chainRes.positionFixB) {
      bodyB.setTranslation(
        { x: chainRes.positionFixB.x, y: chainRes.positionFixB.y, z: chainRes.positionFixB.z },
        true
      );
      _posB.copy(chainRes.positionFixB);
    }

    if (chainRes.tension > 0.56 || chainRes.hoistingBy) {
      soundEngine.playChainTension(chainRes.tension, Boolean(chainRes.hoistingBy));
    }

    soundEngine.updateAmbience(
      Math.max(0, _posA.y),
      speedA + (inCrosswindA ? 4.5 : 0),
      updraftA || updraftB
    );

    // 8. Void auto-recovery
    if (
      (_posA.y < PHYSICS.VOID_RESET_Y && _posB.y < PHYSICS.VOID_RESET_Y) ||
      _posA.y < -28 ||
      _posB.y < -28
    ) {
      const spawn = store.casualCheckpoints ? store.activeCheckpointPos : INITIAL_SPAWN;
      teleportPair(spawn);
      store.showToast(
        store.casualCheckpoints
          ? `坠入云海，已返回 ${store.activeCheckpointLabel}`
          : '坠入云海，硬核模式返回 0m 起点'
      );
      return;
    }

    // 9. Sync high-frequency runtimeRef
    const deriveAnim = (grounded: boolean, vel: THREE.Vector3, dangling: boolean): PlayerAnimState => {
      if (dangling) return 'dangle';
      if (!grounded) return vel.y > 0.5 ? 'jump' : 'fall';
      return Math.hypot(vel.x, vel.z) > 0.4 ? 'run' : 'idle';
    };

    runtimeRef.posA.copy(_posA);
    runtimeRef.posB.copy(_posB);
    runtimeRef.velA.copy(_velA);
    runtimeRef.velB.copy(_velB);
    runtimeRef.groundedA = groundedA;
    runtimeRef.groundedB = groundedB;
    runtimeRef.inUpdraftA = updraftA;
    runtimeRef.inUpdraftB = updraftB;
    runtimeRef.inCrosswindA = inCrosswindA;
    runtimeRef.inCrosswindB = inCrosswindB;
    runtimeRef.danglingA = chainRes.danglingA;
    runtimeRef.danglingB = chainRes.danglingB;
    runtimeRef.animA = deriveAnim(groundedA, _velA, chainRes.danglingA);
    runtimeRef.animB = deriveAnim(groundedB, _velB, chainRes.danglingB);
    runtimeRef.chainDistance = chainRes.distance;
    runtimeRef.chainTension = chainRes.tension;
    runtimeRef.hoistingBy = chainRes.hoistingBy;

    // 10. Broadcast network snapshots
    networkTransport.sendPlayerSnapshot({
      id: 'A',
      tick: runtimeRef.tick,
      position: { x: _posA.x, y: _posA.y, z: _posA.z },
      velocity: { x: _velA.x, y: _velA.y, z: _velA.z },
      yaw: runtimeRef.yawA,
      grounded: groundedA,
      animState: runtimeRef.animA,
    });
    networkTransport.sendPlayerSnapshot({
      id: 'B',
      tick: runtimeRef.tick,
      position: { x: _posB.x, y: _posB.y, z: _posB.z },
      velocity: { x: _velB.x, y: _velB.y, z: _velB.z },
      yaw: runtimeRef.yawB,
      grounded: groundedB,
      animState: runtimeRef.animB,
    });
    networkTransport.sendChainSnapshot({
      tick: runtimeRef.tick,
      distance: chainRes.distance,
      tension: chainRes.tension,
      hoistingBy: chainRes.hoistingBy,
    });

    // 11. Checkpoint & Summit detection + 15Hz HUD telemetry
    hudAccumRef.current += dt;
    if (hudAccumRef.current >= 0.066) {
      const stepDt = hudAccumRef.current;
      hudAccumRef.current = 0;

      const footAltA = _posA.y - PHYSICS.PLAYER_FOOT_OFFSET;
      const footAltB = _posB.y - PHYSICS.PLAYER_FOOT_OFFSET;

      store.updateTelemetry({
        altitudeA: footAltA,
        altitudeB: footAltB,
        chainDistance: chainRes.distance,
        chainTension: chainRes.tension,
        hoistingBy: chainRes.hoistingBy,
        dt: stepDt,
      });

      for (const cp of CHECKPOINT_LIST) {
        if (cp.id === 'start') continue;
        const nearA =
          Math.hypot(_posA.x - cp.spawnPos[0], _posA.z - cp.spawnPos[2]) < 5.2 &&
          Math.abs(footAltA - cp.altitude) < 2.8;
        const nearB =
          Math.hypot(_posB.x - cp.spawnPos[0], _posB.z - cp.spawnPos[2]) < 5.2 &&
          Math.abs(footAltB - cp.altitude) < 2.8;
        if (nearA || nearB) {
          if (cp.id === 'summit') {
            if (!store.summitReached) {
              store.activateCheckpoint(cp.id, cp.spawnPos, cp.label);
              store.markSummit();
              soundEngine.playSummitFanfare();
              networkTransport.sendLevelEvent({
                tick: runtimeRef.tick,
                type: 'summit_reached',
                checkpointId: cp.id,
                altitude: cp.altitude,
              });
            }
          } else if (store.casualCheckpoints && store.activeCheckpointId !== cp.id) {
            store.activateCheckpoint(cp.id, cp.spawnPos, cp.label);
            soundEngine.playCheckpointChime();
            networkTransport.sendLevelEvent({
              tick: runtimeRef.tick,
              type: 'checkpoint_activate',
              checkpointId: cp.id,
              altitude: cp.altitude,
            });
          }
        }
      }
    }
  });

  return (
    <group name="players-root">
      {/* Player A Capsule RigidBody with CCD enabled */}
      <RigidBody
        ref={bodyARef}
        type="dynamic"
        ccd
        position={[INITIAL_SPAWN[0] - 0.95, INITIAL_SPAWN[1], INITIAL_SPAWN[2]]}
        lockRotations
        gravityScale={0}
        linearDamping={0.12}
        colliders={false}
        userData={{ playerId: 'A' }}
      >
        <CapsuleCollider
          args={[PHYSICS.PLAYER_HALF_HEIGHT, PHYSICS.PLAYER_RADIUS]}
          friction={0}
          restitution={0}
        />
      </RigidBody>

      {/* Player B Capsule RigidBody with CCD enabled */}
      <RigidBody
        ref={bodyBRef}
        type="dynamic"
        ccd
        position={[INITIAL_SPAWN[0] + 0.95, INITIAL_SPAWN[1], INITIAL_SPAWN[2]]}
        lockRotations
        gravityScale={0}
        linearDamping={0.12}
        colliders={false}
        userData={{ playerId: 'B' }}
      >
        <CapsuleCollider
          args={[PHYSICS.PLAYER_HALF_HEIGHT, PHYSICS.PLAYER_RADIUS]}
          friction={0}
          restitution={0}
        />
      </RigidBody>
    </group>
  );
}
