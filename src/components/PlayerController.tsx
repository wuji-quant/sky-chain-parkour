import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { CapsuleCollider, RapierRigidBody, RigidBody, useRapier } from '@react-three/rapier';
import * as THREE from 'three';
import { getZoneForAltitude, PHYSICS } from '../physics/constants';
import { PartyMemberChainInput, solvePartyChainConstraints } from '../physics/chainConstraint';
import { CompanionAIController } from '../physics/companionAI';
import { CHECKPOINT_LIST, extractCheckpoints, getAllStagesForSession } from '../level/levelData';
import { INITIAL_SPAWN, runtimeRef, useGameStore } from '../store/gameStore';
import { networkTransport, PlayerAnimState } from '../network/syncProtocol';
import { soundEngine } from '../audio/soundEngine';

const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _windVec = new THREE.Vector3();

const FOOT_RAY_OFFSETS: [number, number][] = [
  [0, 0],
  [0.24, 0],
  [-0.24, 0],
  [0, 0.24],
  [0, -0.24],
];

const MAX_P = PHYSICS.MAX_PARTY_SIZE;

declare global {
  interface Window {
    __SKYCHAIN__?: {
      getState: () => {
        altitude: number;
        zone: string;
        partySize: number;
        activeLeadIndex: number;
        controlMode: string;
        casualCheckpoints: boolean;
        endlessMode: boolean;
        chainDistance: number;
        chainTension: number;
        anyDangling: boolean;
        activeWinching: boolean;
        checkpoints: typeof CHECKPOINT_LIST;
      };
      warpToCheckpoint: (id: string) => boolean;
      warpToPos: (x: number, y: number, z: number) => void;
      setPartySize: (size: number) => void;
      toggleMode: () => void;
      reset: (hard?: boolean) => void;
    };
  }
}

export function PlayerController() {
  const { rapier, world } = useRapier();
  const partySize = useGameStore((s) => s.partySize);
  const muted = useGameStore((s) => s.muted);

  const bodyRefs = useRef<(RapierRigidBody | null)[]>([null, null, null, null]);
  const aiControllersRef = useRef<CompanionAIController[]>(
    Array.from({ length: MAX_P }, () => new CompanionAIController())
  );

  const keysRef = useRef<Set<string>>(new Set());
  const rmbHeldRef = useRef(false);
  const coyoteRef = useRef<number[]>([0, 0, 0, 0]);
  const jumpBufRef = useRef<number[]>([0, 0, 0, 0]);
  const jumpCutRef = useRef<boolean[]>([false, false, false, false]);
  const prevGroundedRef = useRef<boolean[]>([true, true, true, true]);
  const prevVyRef = useRef<number[]>([0, 0, 0, 0]);
  const hudAccumRef = useRef(0);
  const handledResetNonceRef = useRef(0);
  const prevPartySizeRef = useRef(partySize);
  const settleFramesRef = useRef(0);

  useEffect(() => {
    soundEngine.setMuted(muted);
  }, [muted]);

  // Spawn newly added party members cleanly near the tail member when `+` is clicked live!
  useEffect(() => {
    runtimeRef.partySize = partySize;
    const prev = prevPartySizeRef.current;
    prevPartySizeRef.current = partySize;

    if (partySize > prev) {
      // Allow freshly mounted RigidBody one microtask to bind, then snap safely behind tail
      const timer = window.setTimeout(() => {
        for (let idx = prev; idx < partySize; idx++) {
          const b = bodyRefs.current[idx];
          const anchorIdx = Math.max(0, idx - 1);
          const anchorPos = runtimeRef.party[anchorIdx].pos;
          // Offset gently in a spiral beside anchor so spawned teammate stands safely on solid platform
          const ang = idx * 1.45;
          const sx = anchorPos.x + Math.cos(ang) * 1.35;
          const sy = anchorPos.y + 0.35;
          const sz = anchorPos.z + Math.sin(ang) * 1.35;
          if (b) {
            b.setTranslation({ x: sx, y: sy, z: sz }, true);
            b.setLinvel({ x: 0, y: 0, z: 0 }, true);
          }
          runtimeRef.party[idx].pos.set(sx, sy, sz);
          runtimeRef.party[idx].vel.set(0, 0, 0);
          runtimeRef.party[idx].body = b;
          aiControllersRef.current[idx].reset();
          if (idx > 0) {
            runtimeRef.segments[idx - 1].effectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
          }
        }
        networkTransport.sendLevelEvent({
          tick: runtimeRef.tick,
          type: 'party_resize',
          partySize,
        });
      }, 40);
      return () => window.clearTimeout(timer);
    } else if (partySize < prev) {
      for (let idx = partySize; idx < MAX_P; idx++) {
        runtimeRef.party[idx].body = null;
        runtimeRef.party[idx].dangling = false;
        runtimeRef.party[idx].bracing = false;
      }
    }
  }, [partySize]);

  const teleportParty = (target: [number, number, number]) => {
    const n = runtimeRef.partySize;
    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i];
      // Compact semi-circle / row formation so all 1-4 players spawn safely on any checkpoint
      const offsetX = n === 1 ? 0 : (i - (n - 1) * 0.5) * 1.25;
      const offsetZ = (i % 2) * 0.45;
      const px = target[0] + offsetX;
      const py = target[1];
      const pz = target[2] + offsetZ;

      if (b) {
        b.setTranslation({ x: px, y: py, z: pz }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
      runtimeRef.party[i].pos.set(px, py, pz);
      runtimeRef.party[i].vel.set(0, 0, 0);
      runtimeRef.party[i].grounded = true;
      runtimeRef.party[i].dangling = false;
      runtimeRef.party[i].bracing = false;
      coyoteRef.current[i] = PHYSICS.COYOTE_TIME;
      jumpBufRef.current[i] = 0;
      prevGroundedRef.current[i] = true;
      aiControllersRef.current[i].reset();
    }
    for (let s = 0; s < MAX_P - 1; s++) {
      runtimeRef.segments[s].effectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
      runtimeRef.segments[s].tension = 0;
      runtimeRef.segments[s].winchingBy = null;
    }
    runtimeRef.focusAltitudeY = Math.max(0, target[1]);
    // Hold velocity at zero for 5 frames so newly chunk-mounted Rapier colliders settle cleanly!
    settleFramesRef.current = 5;
  };

  // Keyboard & Right Mouse Button (RMB) Active Winch bindings
  useEffect(() => {
    const unlockAudio = () => soundEngine.unlock();

    const onMouseDown = (e: MouseEvent) => {
      soundEngine.unlock();
      if (e.button === 2) {
        rmbHeldRef.current = true;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 2) {
        rmbHeldRef.current = false;
      }
    };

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
        const s = useGameStore.getState();
        const leadIdx = Math.min(s.activeLeadIndex, s.partySize - 1);
        if (code === 'Space') {
          jumpBufRef.current[leadIdx] = PHYSICS.JUMP_BUFFER_TIME;
        }
        if (code === 'Enter' || code === 'ShiftRight' || code === 'Numpad0') {
          const p2Idx = leadIdx === 0 ? 1 : 0;
          if (p2Idx < s.partySize) {
            jumpBufRef.current[p2Idx] = PHYSICS.JUMP_BUFFER_TIME;
          }
        }
        if (code === 'KeyQ') {
          s.cycleLeadMember();
        }
        if (code === 'BracketRight' || code === 'Equal') {
          s.addPartyMember();
        }
        if (code === 'BracketLeft' || code === 'Minus') {
          s.removePartyMember();
        }
        if (code === 'KeyR') {
          s.triggerReset(e.shiftKey);
        }
        if (code === 'KeyH') {
          s.toggleHelp();
        }
        if (code === 'KeyM') {
          s.toggleMuted();
        }
        // Digit 1..9 quick jump to biome checkpoints when Casual Checkpoints is ON
        if (code.startsWith('Digit') && s.casualCheckpoints) {
          const digit = Number.parseInt(code.slice(5), 10);
          // Map 1..7 directly to the 6 Biome entrances + 663m Summit for instant biome inspection & playtesting!
          const biomeIds = [
            'start',
            'cp_aqueduct_start',
            'cp_windmill_start',
            'cp_pillars_start',
            'cp_snowpeak_start',
            'cp_celestial_start',
            'summit',
            'cp_tundra_mid',
            'cp_snowpeak_mid',
          ];
          const targetId = biomeIds[digit - 1];
          const cp = CHECKPOINT_LIST.find((c) => c.id === targetId) ?? CHECKPOINT_LIST[digit - 1];
          if (cp) {
            s.requestWarp(cp.spawnPos, cp.label, cp.id);
          }
        }
      }

      keysRef.current.add(code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      const s = useGameStore.getState();
      const leadIdx = Math.min(s.activeLeadIndex, s.partySize - 1);
      if (e.code === 'Space') {
        jumpCutRef.current[leadIdx] = true;
      }
      if (e.code === 'Enter' || e.code === 'ShiftRight' || e.code === 'Numpad0') {
        const p2Idx = leadIdx === 0 ? 1 : 0;
        if (p2Idx < s.partySize) {
          jumpCutRef.current[p2Idx] = true;
        }
      }
    };

    const onBlur = () => {
      keysRef.current.clear();
      rmbHeldRef.current = false;
    };

    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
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
          zone: s.zone,
          partySize: s.partySize,
          activeLeadIndex: s.activeLeadIndex,
          controlMode: s.controlMode,
          casualCheckpoints: s.casualCheckpoints,
          endlessMode: s.endlessMode,
          chainDistance: runtimeRef.maxChainDistance,
          chainTension: runtimeRef.maxChainTension,
          anyDangling: runtimeRef.anyDangling,
          activeWinching: runtimeRef.activeWinching,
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
      setPartySize: (size: number) => useGameStore.getState().setPartySize(size),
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
      if (hit && hit.timeOfImpact <= maxToi) return true;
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
    return world.castRay(ray, 2.4, true, undefined, undefined, undefined, selfBody) !== null;
  };

  const isInUpdraft = (pos: THREE.Vector3): boolean => {
    for (const up of runtimeRef.updraftVolumes.values()) {
      if (pos.y >= up.baseY - 0.6 && pos.y <= up.baseY + up.height + 1.6) {
        const dx = pos.x - up.center.x;
        const dz = pos.z - up.center.z;
        if (dx * dx + dz * dz <= up.radius * up.radius) return true;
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

  const applyMovingPlatformCarry = (body: RapierRigidBody, pos: THREE.Vector3, grounded: boolean) => {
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
    const store = useGameStore.getState();
    const n = store.partySize;
    runtimeRef.partySize = n;

    // Ensure all active rigidbody references exist
    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i];
      if (!b) return;
      runtimeRef.party[i].body = b;
    }

    // Handle explicit Reset
    if (store.resetNonce !== handledResetNonceRef.current) {
      handledResetNonceRef.current = store.resetNonce;
      const spawn =
        store.hardResetRequested || !store.casualCheckpoints ? INITIAL_SPAWN : store.activeCheckpointPos;
      teleportParty(spawn);
      networkTransport.sendLevelEvent({
        tick: runtimeRef.tick,
        type: 'respawn',
        checkpointId: store.activeCheckpointId,
      });
      return;
    }

    // Handle Warp
    if (store.warpTarget) {
      const target = store.warpTarget;
      store.consumeWarp();
      teleportParty(target);
      return;
    }

    if (store.pauseMenuOpen || settleFramesRef.current > 0) {
      if (settleFramesRef.current > 0) settleFramesRef.current -= 1;
      for (let i = 0; i < n; i++) {
        bodyRefs.current[i]?.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
      return;
    }

    runtimeRef.tick += 1;

    const leadIdx = Math.min(store.activeLeadIndex, n - 1);
    const localP2Idx = store.controlMode === 'local' && n >= 2 ? (leadIdx === 0 ? 1 : 0) : -1;
    const camYaw = runtimeRef.cameraYaw;
    _forward.set(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    _right.set(Math.cos(camYaw), 0, -Math.sin(camYaw));
    const keys = keysRef.current;
    const nowSec = state.clock.elapsedTime;

    // 1. Read poses, ground checks, moving platform carry, and crumble triggers for all 1..N members
    const justJumped = new Array<boolean>(n).fill(false);
    const wantWinchArr = new Array<boolean>(n).fill(false);

    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i]!;
      const m = runtimeRef.party[i];
      const t = b.translation();
      const v = b.linvel();
      m.pos.set(t.x, t.y, t.z);
      m.vel.set(v.x, v.y, v.z);

      const grounded = m.vel.y <= 1.2 && probeGround(m.pos, b);
      if (i === leadIdx && grounded && !prevGroundedRef.current[i] && prevVyRef.current[i] < -3.5) {
        soundEngine.playLand(prevVyRef.current[i]);
      }
      prevGroundedRef.current[i] = grounded;
      prevVyRef.current[i] = m.vel.y;
      m.grounded = grounded;

      applyMovingPlatformCarry(b, m.pos, grounded);
      checkCrumbleStep(m.pos, grounded);

      coyoteRef.current[i] = grounded ? PHYSICS.COYOTE_TIME : Math.max(0, coyoteRef.current[i] - dt);
      jumpBufRef.current[i] = Math.max(0, jumpBufRef.current[i] - dt);
    }

    // Sibling snapshot for AI spacing
    const siblings = Array.from({ length: n }, (_, i) => ({ id: i, pos: runtimeRef.party[i].pos }));

    // 2. Drive inputs (Lead Player, optional Local P2, and Smart Queued AI for remaining members)
    const userWinchInput = keys.has('KeyF') || rmbHeldRef.current || keys.has('ShiftLeft') || keys.has('KeyE');

    for (let i = 0; i < n; i++) {
      const m = runtimeRef.party[i];
      const b = bodyRefs.current[i]!;
      let speedScale = 1.0;
      _wish.set(0, 0, 0);

      if (i === leadIdx) {
        const inX = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
        const inZ = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
        _wish.addScaledVector(_right, inX).addScaledVector(_forward, inZ);
        if (_wish.lengthSq() > 1e-4) {
          _wish.normalize();
          m.yaw = Math.atan2(_wish.x, _wish.z);
        }
        wantWinchArr[i] = userWinchInput;
      } else if (i === localP2Idx) {
        const inX = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
        const inZ = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
        _wish.addScaledVector(_right, inX).addScaledVector(_forward, inZ);
        if (_wish.lengthSq() > 1e-4) {
          _wish.normalize();
          m.yaw = Math.atan2(_wish.x, _wish.z);
        }
        wantWinchArr[i] = keys.has('ControlRight');
      } else {
        // Follow nearest upstream teammate toward leadIdx in queue order
        const targetLeaderIdx = i > leadIdx ? i - 1 : i + 1;
        const leader = runtimeRef.party[targetLeaderIdx];
        const toLX = leader.pos.x - m.pos.x;
        const toLZ = leader.pos.z - m.pos.z;
        const len = Math.hypot(toLX, toLZ) || 1;
        const gNear = probeAheadAtDist(m.pos, toLX / len, toLZ / len, 0.72, b);
        const gMid = probeAheadAtDist(m.pos, toLX / len, toLZ / len, 1.4, b);

        // Check if either direct chain neighbor is currently dangling below
        const neighborDangling =
          (i > 0 && runtimeRef.party[i - 1].dangling) ||
          (i < n - 1 && runtimeRef.party[i + 1].dangling);

        const aiOut = aiControllersRef.current[i].update({
          selfIndex: i,
          leaderPos: leader.pos,
          leaderVel: leader.vel,
          leaderGrounded: leader.grounded,
          leaderJustJumped: justJumped[targetLeaderIdx],
          selfPos: m.pos,
          selfVel: m.vel,
          selfGrounded: m.grounded,
          groundNearAhead: gNear,
          groundMidAhead: gMid,
          anyNeighborDangling: neighborDangling,
          siblings,
          obstacles: runtimeRef.obstaclePosts.values(),
          dt,
        });

        _wish.set(aiOut.moveDirX, 0, aiOut.moveDirZ);
        speedScale = aiOut.speedScale;
        wantWinchArr[i] = aiOut.wantWinch;

        if (_wish.lengthSq() > 1e-4 && speedScale > 0.05) {
          m.yaw = Math.atan2(_wish.x, _wish.z);
        }
        if (aiOut.wantJump) {
          jumpBufRef.current[i] = PHYSICS.JUMP_BUFFER_TIME;
        }
      }

      // Jump & Variable Jump Height
      const inUp = isInUpdraft(m.pos);
      m.inUpdraft = inUp;
      if (jumpBufRef.current[i] > 0 && coyoteRef.current[i] > 0) {
        m.vel.y = PHYSICS.JUMP_VELOCITY;
        coyoteRef.current[i] = 0;
        jumpBufRef.current[i] = 0;
        jumpCutRef.current[i] = false;
        justJumped[i] = true;
        if (i === leadIdx) soundEngine.playJump();
      } else if (jumpCutRef.current[i]) {
        jumpCutRef.current[i] = false;
        if ((i === leadIdx || i === localP2Idx) && m.vel.y > 4.5 && !inUp) {
          m.vel.y *= PHYSICS.JUMP_CUT_MULTIPLIER;
        }
      }

      // Horizontal acceleration (with strong anti-slip braking when bracing with F / RMB!)
      const isBracingGround = m.grounded && wantWinchArr[i] && n > 1;
      const effectiveSpeed = PHYSICS.RUN_SPEED * speedScale * (isBracingGround ? PHYSICS.BRACED_SPEED_MULT : 1.0);
      const hasInput = _wish.lengthSq() > 1e-4 && effectiveSpeed > 0.01;
      const targetVx = hasInput ? _wish.x * effectiveSpeed : 0;
      const targetVz = hasInput ? _wish.z * effectiveSpeed : 0;
      const rate = m.grounded
        ? isBracingGround
          ? PHYSICS.BRACED_GROUND_DECEL
          : hasInput
            ? PHYSICS.GROUND_ACCEL
            : PHYSICS.GROUND_DECEL
        : hasInput
          ? PHYSICS.AIR_ACCEL
          : PHYSICS.AIR_DECEL;

      const maxStep = rate * dt;
      const dvx = targetVx - m.vel.x;
      const dvz = targetVz - m.vel.z;
      const dvLen = Math.hypot(dvx, dvz);
      if (dvLen <= maxStep) {
        m.vel.x = targetVx;
        m.vel.z = targetVz;
      } else if (dvLen > 1e-5) {
        m.vel.x += (dvx / dvLen) * maxStep;
        m.vel.z += (dvz / dvLen) * maxStep;
      }

      // Directional Crosswind push
      const inCW = sampleCrosswind(m.pos, _windVec);
      m.inCrosswind = inCW;
      if (inCW) {
        const cwScale = isBracingGround ? 0.35 : 1.0;
        m.vel.x += _windVec.x * dt * cwScale;
        m.vel.z += _windVec.z * dt * cwScale;
      }

      // Snappy Gravity & Updraft Wind Lift
      if (inUp) {
        const diff = PHYSICS.UPDRAFT_TARGET_VY - m.vel.y;
        m.vel.y += Math.sign(diff) * Math.min(Math.abs(diff), PHYSICS.UPDRAFT_ACCEL * dt);
      } else if (!m.grounded) {
        const gMult = m.vel.y < 0 ? PHYSICS.FALL_GRAVITY_MULTIPLIER : 1.0;
        m.vel.y = Math.max(PHYSICS.MAX_FALL_SPEED, m.vel.y + PHYSICS.GRAVITY * gMult * dt);
      } else if (m.vel.y < -0.5) {
        m.vel.y = -0.5;
      }

      // Elastic Bouncy Mushroom Launch
      if (checkBouncePad(m.pos, m.vel, nowSec)) {
        coyoteRef.current[i] = 0;
        if (i === leadIdx) soundEngine.playBounce();
      }
    }

    // 3. Pairwise soft body anti-overlap separation across all party members
    const minBodyDist = PHYSICS.PLAYER_RADIUS * 2.25;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = runtimeRef.party[i];
        const b = runtimeRef.party[j];
        if (Math.abs(a.pos.y - b.pos.y) > 1.35) continue;
        const sx = b.pos.x - a.pos.x;
        const sz = b.pos.z - a.pos.z;
        const d = Math.hypot(sx, sz);
        if (d < minBodyDist && d > 1e-4) {
          const push = (minBodyDist - d) * 8.0 * dt;
          const nx = sx / d;
          const nz = sz / d;
          a.vel.x -= nx * push;
          a.vel.z -= nz * push;
          b.vel.x += nx * push;
          b.vel.z += nz * push;
        }
      }
    }

    // 4. Multi-Link Iterative PartyChain Constraint & Active F/RMB Winch Solver!
    const chainInputs: PartyMemberChainInput[] = [];
    for (let i = 0; i < n; i++) {
      const m = runtimeRef.party[i];
      chainInputs.push({ pos: m.pos, vel: m.vel, grounded: m.grounded, wantWinch: wantWinchArr[i] });
    }
    const chainRes = solvePartyChainConstraints(chainInputs, runtimeRef.segments, dt);

    // Apply solved velocities, hard position clamps, & sync animation flags
    let allBelowVoid = true;
    let anyDeepFall = false;
    let maxPartyY = -999;

    for (let i = 0; i < n; i++) {
      const m = runtimeRef.party[i];
      const b = bodyRefs.current[i]!;
      m.vel.add(chainRes.deltaVels[i]);
      b.setLinvel({ x: m.vel.x, y: m.vel.y, z: m.vel.z }, true);

      const fix = chainRes.posFixes[i];
      if (fix) {
        b.setTranslation({ x: fix.x, y: fix.y, z: fix.z }, true);
        m.pos.copy(fix);
      }

      m.dangling = chainRes.danglingFlags[i];
      m.bracing = chainRes.bracingFlags[i];
      m.anim = ((): PlayerAnimState => {
        if (m.bracing) return 'brace';
        if (m.dangling) return 'dangle';
        if (!m.grounded) return m.vel.y > 0.5 ? 'jump' : 'fall';
        return Math.hypot(m.vel.x, m.vel.z) > 0.4 ? 'run' : 'idle';
      })();

      if (m.pos.y >= PHYSICS.VOID_RESET_Y) allBelowVoid = false;
      if (m.pos.y < -32) anyDeepFall = true;
      if (m.pos.y > maxPartyY) maxPartyY = m.pos.y;

      networkTransport.sendPlayerSnapshot({
        id: i,
        tick: runtimeRef.tick,
        position: { x: m.pos.x, y: m.pos.y, z: m.pos.z },
        velocity: { x: m.vel.x, y: m.vel.y, z: m.vel.z },
        yaw: m.yaw,
        grounded: m.grounded,
        bracing: m.bracing,
        animState: m.anim,
      });
    }

    runtimeRef.maxChainDistance = chainRes.maxDistance;
    runtimeRef.maxChainTension = chainRes.maxTension;
    runtimeRef.anyDangling = chainRes.anyDangling;
    runtimeRef.activeWinching = chainRes.activeWinching;
    runtimeRef.hoistingBy = chainRes.hoistingBy;
    runtimeRef.focusAltitudeY = Math.max(0, runtimeRef.party[leadIdx].pos.y);

    // Broadcast multi-link chain snapshot
    networkTransport.sendChainSnapshot({
      tick: runtimeRef.tick,
      partySize: n,
      maxTension: chainRes.maxTension,
      segments: runtimeRef.segments.slice(0, Math.max(0, n - 1)).map((s) => ({
        fromId: s.fromId,
        toId: s.toId,
        distance: s.distance,
        effectiveLength: s.effectiveLength,
        tension: s.tension,
        winchingBy: s.winchingBy,
      })),
    });

    // Audio cues for footsteps, chain winch strain & altitude wind
    const lead = runtimeRef.party[leadIdx];
    const leadSpeed = Math.hypot(lead.vel.x, lead.vel.z);
    if (lead.grounded && leadSpeed > 2.4 && !lead.bracing) {
      soundEngine.playFootstep(getZoneForAltitude(Math.max(0, lead.pos.y)));
    }
    if (chainRes.maxTension > 0.56 || chainRes.activeWinching) {
      soundEngine.playChainTension(chainRes.maxTension, chainRes.activeWinching);
    }
    const anyUpdraft = runtimeRef.party.slice(0, n).some((m) => m.inUpdraft);
    soundEngine.updateAmbience(Math.max(0, lead.pos.y), leadSpeed + (lead.inCrosswind ? 4.5 : 0), anyUpdraft);

    // 5. Void fall auto-recovery
    if (allBelowVoid || anyDeepFall) {
      const spawn = store.casualCheckpoints ? store.activeCheckpointPos : INITIAL_SPAWN;
      teleportParty(spawn);
      store.showToast(
        store.casualCheckpoints
          ? `坠入云海，已返回 ${store.activeCheckpointLabel}`
          : '坠入云海，硬核模式返回 0m 起点'
      );
      return;
    }

    // 6. 15Hz HUD telemetry & Checkpoint/Summit detection
    hudAccumRef.current += dt;
    if (hudAccumRef.current >= 0.066) {
      const stepDt = hudAccumRef.current;
      hudAccumRef.current = 0;

      const highestFootAlt = Math.max(0, maxPartyY - PHYSICS.PLAYER_FOOT_OFFSET);
      store.updateTelemetry({
        altitude: highestFootAlt,
        chainDistance: chainRes.maxDistance,
        chainEffectiveLength: chainRes.minEffectiveLength,
        chainTension: chainRes.maxTension,
        anyDangling: chainRes.anyDangling,
        activeWinching: chainRes.activeWinching,
        hoistingBy: chainRes.hoistingBy,
        dt: stepDt,
      });

      const activeCheckpoints = store.endlessMode
        ? extractCheckpoints(getAllStagesForSession(true, store.endlessChunksGenerated))
        : CHECKPOINT_LIST;

      for (const cp of activeCheckpoints) {
        if (cp.id === 'start') continue;
        let touched = false;
        for (let i = 0; i < n; i++) {
          const mp = runtimeRef.party[i].pos;
          const footY = mp.y - PHYSICS.PLAYER_FOOT_OFFSET;
          if (Math.hypot(mp.x - cp.spawnPos[0], mp.z - cp.spawnPos[2]) < 5.2 && Math.abs(footY - cp.altitude) < 2.8) {
            touched = true;
            break;
          }
        }
        if (touched) {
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
    <group name="party-rigidbodies">
      {Array.from({ length: partySize }, (_, idx) => (
        <RigidBody
          key={idx}
          ref={(el) => {
            bodyRefs.current[idx] = el;
          }}
          type="dynamic"
          ccd
          position={[INITIAL_SPAWN[0] + (idx - 0.5) * 1.4, INITIAL_SPAWN[1], INITIAL_SPAWN[2] + (idx % 2) * 0.4]}
          lockRotations
          gravityScale={0}
          linearDamping={0.12}
          colliders={false}
          userData={{ playerId: idx }}
        >
          <CapsuleCollider
            args={[PHYSICS.PLAYER_HALF_HEIGHT, PHYSICS.PLAYER_RADIUS]}
            friction={0}
            restitution={0}
          />
        </RigidBody>
      ))}
    </group>
  );
}
