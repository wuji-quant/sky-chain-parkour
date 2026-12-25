import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  CapsuleCollider,
  CoefficientCombineRule,
  RapierRigidBody,
  RigidBody,
  useRapier,
} from '@react-three/rapier';
import * as THREE from 'three';
import { getZoneForAltitude, PHYSICS } from '../physics/constants';
import {
  computeSlopeJumpVelocity,
  isWalkableSlopeNormal,
  normalToSlopeDeg,
  projectVelocityOntoSlope,
  simulateRampRunAndJump,
} from '../physics/slopePhysics';
import { detectGrabbleLedge, LedgeGrabInfo, probeLedgeShimmy } from '../physics/ledgeDetector';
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
      runPhysicsSelfTest: () => {
        flat: ReturnType<typeof simulateRampRunAndJump>;
        slope35: ReturnType<typeof simulateRampRunAndJump>;
        pass: boolean;
      };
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
  const detachRef = useRef<number[]>([0, 0, 0, 0]);
  const jumpCutRef = useRef<boolean[]>([false, false, false, false]);
  const ledgeInfoRef = useRef<(LedgeGrabInfo | null)[]>([null, null, null, null]);
  const ledgeCooldownRef = useRef<number[]>([0, 0, 0, 0]);
  const mantleStartRef = useRef<THREE.Vector3[]>(
    Array.from({ length: MAX_P }, () => new THREE.Vector3())
  );
  const prevYawRef = useRef<number[]>([Math.PI, Math.PI, Math.PI, Math.PI]);
  const groundNormalsRef = useRef<THREE.Vector3[]>(
    Array.from({ length: MAX_P }, () => new THREE.Vector3(0, 1, 0))
  );
  const groundSlopeDegRef = useRef<number[]>([0, 0, 0, 0]);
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
      runtimeRef.party[i].ledgeState = 'none';
      runtimeRef.party[i].ledgeShimmyDir = 0;
      runtimeRef.party[i].mantleProgress = 0;
      runtimeRef.party[i].landImpactTimer = 0;
      runtimeRef.party[i].jumpLaunchTimer = 0;
      ledgeInfoRef.current[i] = null;
      ledgeCooldownRef.current[i] = 0;
      coyoteRef.current[i] = PHYSICS.COYOTE_TIME;
      jumpBufRef.current[i] = 0;
      detachRef.current[i] = 0;
      groundNormalsRef.current[i].set(0, 1, 0);
      groundSlopeDegRef.current[i] = 0;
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
      runPhysicsSelfTest: () => {
        const flat = simulateRampRunAndJump(0);
        const slope35 = simulateRampRunAndJump(35);
        const speedRatio = slope35.steadyRunSpeed3D / Math.max(0.01, flat.steadyRunSpeed3D);
        const pass =
          speedRatio >= 0.99 &&
          !slope35.reSnappedDuringDetach &&
          slope35.peakHeightAboveTakeoff >= flat.peakHeightAboveTakeoff * 0.98 &&
          slope35.peakClearanceAboveSlope >= 1.55;
        return { flat, slope35, pass };
      },
    };
    return () => {
      delete window.__SKYCHAIN__;
    };
  }, []);

  /**
   * Multi-point ground normal probe (5 foot rays returning closest solid hit normal & slope angle).
   * Strictly ignores party capsules & sensors so teammates never count as walkable floor.
   */
  const probeGroundSurface = (
    pos: THREE.Vector3,
    selfBody: RapierRigidBody,
    outNormal: THREE.Vector3
  ): { grounded: boolean; slopeDeg: number; groundY: number } => {
    const startY = pos.y - 0.28;
    const maxToi = 0.72;
    const dir = { x: 0, y: -1, z: 0 };
    const nParty = runtimeRef.partySize;

    let bestToi = Infinity;
    let bestNx = 0;
    let bestNy = 1;
    let bestNz = 0;

    for (let i = 0; i < FOOT_RAY_OFFSETS.length; i++) {
      const [ox, oz] = FOOT_RAY_OFFSETS[i];
      const ray = new rapier.Ray({ x: pos.x + ox, y: startY, z: pos.z + oz }, dir);
      const hit = world.castRayAndGetNormal(
        ray,
        maxToi,
        true,
        undefined,
        undefined,
        undefined,
        selfBody,
        (collider) => {
          if (collider.isSensor()) return false;
          const parent = collider.parent();
          if (parent) {
            for (let k = 0; k < nParty; k++) {
              const pb = runtimeRef.party[k].body;
              if (pb && parent.handle === pb.handle) return false;
            }
          }
          return true;
        }
      );
      if (hit && hit.timeOfImpact <= maxToi && hit.timeOfImpact < bestToi) {
        const nrm = hit.normal;
        if (nrm && nrm.y > 0.15) {
          bestToi = hit.timeOfImpact;
          bestNx = nrm.x;
          bestNy = nrm.y;
          bestNz = nrm.z;
        }
      }
    }

    if (bestToi <= maxToi) {
      outNormal.set(bestNx, bestNy, bestNz).normalize();
      return {
        grounded: isWalkableSlopeNormal(outNormal.y),
        slopeDeg: normalToSlopeDeg(outNormal.y),
        groundY: startY - bestToi,
      };
    }

    outNormal.set(0, 1, 0);
    return { grounded: false, slopeDeg: 0, groundY: -9999 };
  };

  /**
   * Smooth 0.35m Autostep: detects low bridge lips, stone rims, or steps ahead and glides the
   * capsule cleanly upward without stalling horizontal running momentum.
   */
  const trySmoothAutostep = (
    body: RapierRigidBody,
    pos: THREE.Vector3,
    wishX: number,
    wishZ: number,
    dt: number
  ): void => {
    const hLen = Math.hypot(wishX, wishZ);
    if (hLen < 1e-4) return;
    const dx = wishX / hLen;
    const dz = wishZ / hLen;
    const footY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
    const probeDist = PHYSICS.PLAYER_RADIUS + 0.16;

    // 1. Check shin-height obstacle directly ahead
    const lowRay = new rapier.Ray({ x: pos.x, y: footY + 0.08, z: pos.z }, { x: dx, y: 0, z: dz });
    const lowHit = world.castRayAndGetNormal(lowRay, probeDist, true, undefined, undefined, undefined, body);
    if (!lowHit || (lowHit.normal && lowHit.normal.y > 0.68)) return; // Already a smooth walkable slope!

    // 2. Ensure clear headroom above AUTOSTEP_MAX_HEIGHT (0.35m)
    const highRay = new rapier.Ray(
      { x: pos.x, y: footY + PHYSICS.AUTOSTEP_MAX_HEIGHT + 0.06, z: pos.z },
      { x: dx, y: 0, z: dz }
    );
    const highHit = world.castRay(highRay, probeDist + 0.14, true, undefined, undefined, undefined, body);
    if (highHit) return; // Full wall, not a step!

    // 3. Cast downward onto top of the step ahead to measure exact rise
    const downOriginY = footY + PHYSICS.AUTOSTEP_MAX_HEIGHT + 0.1;
    const downRay = new rapier.Ray(
      { x: pos.x + dx * (probeDist + 0.08), y: downOriginY, z: pos.z + dz * (probeDist + 0.08) },
      { x: 0, y: -1, z: 0 }
    );
    const downHit = world.castRayAndGetNormal(
      downRay,
      PHYSICS.AUTOSTEP_MAX_HEIGHT + 0.12,
      true,
      undefined,
      undefined,
      undefined,
      body
    );
    if (!downHit || !downHit.normal || !isWalkableSlopeNormal(downHit.normal.y)) return;

    const topY = downOriginY - downHit.timeOfImpact;
    const stepRise = topY - footY;
    if (stepRise > 0.025 && stepRise <= PHYSICS.AUTOSTEP_MAX_HEIGHT) {
      const lift = Math.min(stepRise + 0.02, dt * 8.5);
      pos.y += lift;
      body.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    }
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

    // 1. Read poses, multi-point ground normal probes, detach windows, moving carry & crumble triggers
    const justJumped = new Array<boolean>(n).fill(false);
    const wantWinchArr = new Array<boolean>(n).fill(false);

    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i]!;
      const m = runtimeRef.party[i];
      const t = b.translation();
      const v = b.linvel();
      m.pos.set(t.x, t.y, t.z);
      m.vel.set(v.x, v.y, v.z);

      detachRef.current[i] = Math.max(0, detachRef.current[i] - dt);
      ledgeCooldownRef.current[i] = Math.max(0, ledgeCooldownRef.current[i] - dt);
      m.landImpactTimer = Math.max(0, m.landImpactTimer - dt);
      m.jumpLaunchTimer = Math.max(0, m.jumpLaunchTimer - dt);

      // Compute smooth angular turn rate for realistic inward banking animation!
      let dYaw = m.yaw - prevYawRef.current[i];
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const instTurnRate = dYaw / Math.max(dt, 0.008);
      m.turnRate = THREE.MathUtils.lerp(m.turnRate, instTurnRate, 1 - Math.exp(-10 * dt));
      prevYawRef.current[i] = m.yaw;

      // During Ledge Hang / Mantle, skip normal ground probes
      let grounded = false;
      if (m.ledgeState === 'none' && detachRef.current[i] <= 0) {
        const surf = probeGroundSurface(m.pos, b, groundNormalsRef.current[i]);
        const maxGroundedVy = surf.slopeDeg > 4 ? PHYSICS.RUN_SPEED * Math.sin((surf.slopeDeg * Math.PI) / 180) + 1.4 : 1.25;
        grounded = surf.grounded && m.vel.y <= maxGroundedVy;
        groundSlopeDegRef.current[i] = grounded ? surf.slopeDeg : 0;
      } else {
        groundNormalsRef.current[i].set(0, 1, 0);
        groundSlopeDegRef.current[i] = 0;
      }
      m.slopeDeg = groundSlopeDegRef.current[i];

      // Touchdown detection -> trigger absorptive knee-bend animation + boot dust/grass-leaf puff!
      if (grounded && !prevGroundedRef.current[i] && prevVyRef.current[i] < -2.9) {
        const impact = THREE.MathUtils.clamp((-prevVyRef.current[i] - 2.5) / 14.0, 0.25, 1.0);
        m.landImpactTimer = 0.24;
        const zoneNow = getZoneForAltitude(Math.max(0, m.pos.y));
        runtimeRef.dustQueue.push({
          x: m.pos.x,
          y: m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET,
          z: m.pos.z,
          intensity: impact,
          isGrass: zoneNow === 'tundra' || zoneNow === 'aqueduct',
        });
        if (i === leadIdx) {
          soundEngine.playLand(prevVyRef.current[i]);
        }
      }
      prevGroundedRef.current[i] = grounded;
      prevVyRef.current[i] = m.vel.y;
      m.grounded = grounded;

      if (m.ledgeState === 'none') {
        applyMovingPlatformCarry(b, m.pos, grounded);
        checkCrumbleStep(m.pos, grounded);
      }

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

      // ==================== LEDGE HANG & 2-PHASE MANTLE STATE MACHINE ====================
      if (m.ledgeState === 'hang') {
        const info = ledgeInfoRef.current[i];
        if (!info) {
          m.ledgeState = 'none';
        } else {
          m.vel.set(0, 0, 0);
          m.grounded = false;
          m.yaw = info.facingYaw;
          m.ledgeShimmyDir = 0;

          const isLead = i === leadIdx;
          const isP2 = i === localP2Idx;
          const wantClimb = isLead
            ? keys.has('KeyW') || keys.has('Space') || jumpBufRef.current[i] > 0
            : isP2
              ? keys.has('ArrowUp') || keys.has('Enter') || jumpBufRef.current[i] > 0
              : true; // AI teammates immediately climb up once they grab a ledge!
          const wantDrop = isLead
            ? keys.has('KeyS') || keys.has('ControlLeft') || keys.has('ControlRight')
            : isP2
              ? keys.has('ArrowDown')
              : false;
          const shimmyInput = isLead
            ? (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
            : isP2
              ? (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0)
              : 0;

          if (wantDrop) {
            m.ledgeState = 'none';
            ledgeInfoRef.current[i] = null;
            ledgeCooldownRef.current[i] = 0.36;
            m.vel.set(info.wallNormal.x * 1.4, -2.2, info.wallNormal.z * 1.4);
          } else if (wantClimb) {
            m.ledgeState = 'mantle';
            m.mantleProgress = 0;
            mantleStartRef.current[i].copy(m.pos);
            jumpBufRef.current[i] = 0;
            if (isLead) soundEngine.playJump();
          } else {
            if (shimmyInput !== 0) {
              const moved = probeLedgeShimmy(rapier, world, b, info, shimmyInput, dt * 2.45);
              if (moved) {
                ledgeInfoRef.current[i] = moved;
                m.ledgeShimmyDir = shimmyInput;
              }
            }
            const activeInfo = ledgeInfoRef.current[i]!;
            m.pos.lerp(activeInfo.hangPos, 1 - Math.exp(-22 * dt));
            b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
          }
          continue;
        }
      } else if (m.ledgeState === 'mantle') {
        const info = ledgeInfoRef.current[i];
        if (!info) {
          m.ledgeState = 'none';
        } else {
          // 0.44s smooth 2-phase anti-clipping climb: Phase 1 vertical pull-up -> Phase 2 forward step onto deck!
          m.mantleProgress = Math.min(1, m.mantleProgress + dt / 0.44);
          const p = m.mantleProgress;
          const startP = mantleStartRef.current[i];
          const destP = info.mantleTargetPos;
          const lipTopX = THREE.MathUtils.lerp(startP.x, destP.x, 0.22);
          const lipTopZ = THREE.MathUtils.lerp(startP.z, destP.z, 0.22);
          const lipTopY = destP.y + 0.08;

          if (p < 0.56) {
            const u = p / 0.56;
            const e = u * u * (3 - 2 * u);
            m.pos.set(
              THREE.MathUtils.lerp(startP.x, lipTopX, e),
              THREE.MathUtils.lerp(startP.y, lipTopY, e),
              THREE.MathUtils.lerp(startP.z, lipTopZ, e)
            );
          } else {
            const u = (p - 0.56) / 0.44;
            const e = u * u * (3 - 2 * u);
            m.pos.set(
              THREE.MathUtils.lerp(lipTopX, destP.x, e),
              THREE.MathUtils.lerp(lipTopY, destP.y, e),
              THREE.MathUtils.lerp(lipTopZ, destP.z, e)
            );
          }

          m.yaw = info.facingYaw;
          m.vel.set(0, 0, 0);
          b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);

          if (p >= 1) {
            m.ledgeState = 'none';
            m.grounded = true;
            m.mantleProgress = 0;
            ledgeInfoRef.current[i] = null;
            ledgeCooldownRef.current[i] = 0.22;
            // Subtle celebratory footstep dust as hero steps onto the ledge!
            const zoneNow = getZoneForAltitude(Math.max(0, m.pos.y));
            runtimeRef.dustQueue.push({
              x: m.pos.x,
              y: m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET,
              z: m.pos.z,
              intensity: 0.4,
              isGrass: zoneNow === 'tundra' || zoneNow === 'aqueduct',
            });
          }
          continue;
        }
      }

      // Jump Takeoff: Direct velocity overwrite (NEVER addImpulse!) + 0.15s Detach Window!
      const inUp = isInUpdraft(m.pos);
      m.inUpdraft = inUp;
      const gNorm = groundNormalsRef.current[i];

      if (jumpBufRef.current[i] > 0 && coyoteRef.current[i] > 0) {
        const jv = computeSlopeJumpVelocity(
          m.vel.x,
          m.vel.y,
          m.vel.z,
          _wish.x,
          _wish.z,
          PHYSICS.RUN_SPEED * speedScale,
          gNorm.x,
          gNorm.y,
          gNorm.z,
          PHYSICS.JUMP_VELOCITY
        );
        m.vel.set(jv.x, jv.y, jv.z);
        m.grounded = false;
        m.jumpLaunchTimer = 0.12;
        coyoteRef.current[i] = 0;
        jumpBufRef.current[i] = 0;
        detachRef.current[i] = PHYSICS.DETACH_WINDOW;
        jumpCutRef.current[i] = false;
        justJumped[i] = true;
        if (i === leadIdx) soundEngine.playJump();
      } else if (jumpCutRef.current[i]) {
        jumpCutRef.current[i] = false;
        if ((i === leadIdx || i === localP2Idx) && m.vel.y > 4.5 && !inUp) {
          m.vel.y *= PHYSICS.JUMP_CUT_MULTIPLIER;
        }
      }

      // Slope-Projected Zero-Resistance Ground Movement + Snappy Air Control!
      const isBracingGround = m.grounded && wantWinchArr[i] && n > 1;
      const effectiveSpeed = PHYSICS.RUN_SPEED * speedScale * (isBracingGround ? PHYSICS.BRACED_SPEED_MULT : 1.0);
      const hasInput = _wish.lengthSq() > 1e-4 && effectiveSpeed > 0.01;
      const onSlope = m.grounded && detachRef.current[i] <= 0 && groundSlopeDegRef.current[i] <= PHYSICS.MAX_CLIMB_SLOPE_DEG;

      if (onSlope) {
        if (hasInput) {
          // Project velocity strictly onto the slope tangent -> 100% flat-ground speed uphill, zero drag!
          const proj = projectVelocityOntoSlope(_wish.x, _wish.z, effectiveSpeed, gNorm.x, gNorm.y, gNorm.z);
          const rate = isBracingGround ? PHYSICS.BRACED_GROUND_DECEL : PHYSICS.GROUND_ACCEL;
          const maxStep = rate * dt;
          const dvx = proj.vx - m.vel.x;
          const dvy = proj.vy - m.vel.y;
          const dvz = proj.vz - m.vel.z;
          const dvLen = Math.hypot(dvx, dvy, dvz);
          if (dvLen <= maxStep) {
            m.vel.set(proj.vx, proj.vy, proj.vz);
          } else if (dvLen > 1e-5) {
            m.vel.x += (dvx / dvLen) * maxStep;
            m.vel.y += (dvy / dvLen) * maxStep;
            m.vel.z += (dvz / dvLen) * maxStep;
          }
          // Subtle surface-hugging when walking DOWNHILL only (NEVER apply downward pull when uphill or detaching!)
          if (proj.slopeVy < -0.15) {
            m.vel.y -= 0.65;
          }
          // Smooth 0.35m autostep over low bridge lips & stone curbs
          trySmoothAutostep(b, m.pos, _wish.x, _wish.z, dt);
        } else {
          // Anti-slide rest lock on slopes (<= 48°): brake smoothly to dead-zero velocity, ZERO downhill slipping!
          const brakeRate = isBracingGround ? PHYSICS.BRACED_GROUND_DECEL : PHYSICS.GROUND_DECEL;
          const maxStep = brakeRate * dt;
          const curSpeed = m.vel.length();
          if (curSpeed <= maxStep) {
            m.vel.set(0, 0, 0);
          } else if (curSpeed > 1e-5) {
            const k = (curSpeed - maxStep) / curSpeed;
            m.vel.multiplyScalar(k);
          }
        }
      } else {
        // Airborne horizontal steering (snappy Air Control!)
        const targetVx = hasInput ? _wish.x * effectiveSpeed : 0;
        const targetVz = hasInput ? _wish.z * effectiveSpeed : 0;
        const rate = hasInput ? PHYSICS.AIR_ACCEL : PHYSICS.AIR_DECEL;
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
      }

      // Directional Crosswind push
      const inCW = sampleCrosswind(m.pos, _windVec);
      m.inCrosswind = inCW;
      if (inCW) {
        const cwScale = isBracingGround ? 0.35 : 1.0;
        m.vel.x += _windVec.x * dt * cwScale;
        m.vel.z += _windVec.z * dt * cwScale;
      }

      // Snappy Gravity & Updraft Wind Lift (strictly off during grounded slope rest/climb; active during detach & air!)
      if (inUp) {
        const diff = PHYSICS.UPDRAFT_TARGET_VY - m.vel.y;
        m.vel.y += Math.sign(diff) * Math.min(Math.abs(diff), PHYSICS.UPDRAFT_ACCEL * dt);
      } else if (!m.grounded || detachRef.current[i] > 0) {
        const gMult = m.vel.y < 0 ? PHYSICS.FALL_GRAVITY_MULTIPLIER : 1.0;
        m.vel.y = Math.max(PHYSICS.MAX_FALL_SPEED, m.vel.y + PHYSICS.GRAVITY * gMult * dt);
      }

      // Elastic Bouncy Mushroom Launch (also triggers Detach Window!)
      if (checkBouncePad(m.pos, m.vel, nowSec)) {
        coyoteRef.current[i] = 0;
        detachRef.current[i] = PHYSICS.DETACH_WINDOW;
        m.jumpLaunchTimer = 0.12;
        m.grounded = false;
        if (i === leadIdx) soundEngine.playBounce();
      }

      // Triple-Layer Ledge Grab Detection (while airborne OR being winched up to a platform lip!)
      if (!m.grounded && ledgeCooldownRef.current[i] <= 0 && detachRef.current[i] <= 0.05 && !inUp) {
        const beingHoistedNearEdge = m.dangling || runtimeRef.activeWinching;
        if (m.vel.y < 4.2 || beingHoistedNearEdge) {
          // Prefer desired movement direction; fall back to character facing or toward anchor when hoisted!
          let px = _wish.lengthSq() > 0.04 ? _wish.x : Math.sin(m.yaw);
          let pz = _wish.lengthSq() > 0.04 ? _wish.z : Math.cos(m.yaw);
          if (beingHoistedNearEdge && i !== leadIdx) {
            const leadPos = runtimeRef.party[leadIdx].pos;
            const dxL = leadPos.x - m.pos.x;
            const dzL = leadPos.z - m.pos.z;
            if (Math.hypot(dxL, dzL) > 0.25) {
              px = dxL;
              pz = dzL;
            }
          }
          const found = detectGrabbleLedge(rapier, world, b, m.pos, px, pz);
          if (found) {
            ledgeInfoRef.current[i] = found;
            m.yaw = found.facingYaw;
            m.vel.set(0, 0, 0);
            const relH = found.ledgeY - (m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET);
            const fastVault =
              (i !== leadIdx && i !== localP2Idx) ||
              beingHoistedNearEdge ||
              (relH < 1.38 && _wish.lengthSq() > 0.25 && Math.hypot(m.vel.x, m.vel.z) > 2.2);
            if (fastVault) {
              m.ledgeState = 'mantle';
              m.mantleProgress = 0;
              mantleStartRef.current[i].copy(m.pos);
            } else {
              m.ledgeState = 'hang';
              m.pos.copy(found.hangPos);
              b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
            }
          }
        }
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

    // 4. Multi-Link Iterative PartyChain Constraint (100% SKIPPED in Solo 1-player mode!)
    let maxDist = 0;
    let maxTens = 0;
    let minEffLen: number = PHYSICS.CHAIN_MAX_LENGTH;
    let anyDang = false;
    let actWinch = false;
    let hoistBy: number | null = null;

    if (n > 1) {
      const chainInputs: PartyMemberChainInput[] = [];
      for (let i = 0; i < n; i++) {
        const m = runtimeRef.party[i];
        chainInputs.push({ pos: m.pos, vel: m.vel, grounded: m.grounded, wantWinch: wantWinchArr[i] });
      }
      const chainRes = solvePartyChainConstraints(chainInputs, runtimeRef.segments, dt);
      maxDist = chainRes.maxDistance;
      maxTens = chainRes.maxTension;
      minEffLen = chainRes.minEffectiveLength;
      anyDang = chainRes.anyDangling;
      actWinch = chainRes.activeWinching;
      hoistBy = chainRes.hoistingBy;

      for (let i = 0; i < n; i++) {
        const m = runtimeRef.party[i];
        const b = bodyRefs.current[i]!;
        if (m.ledgeState === 'none') {
          m.vel.add(chainRes.deltaVels[i]);
          const fix = chainRes.posFixes[i];
          if (fix) {
            b.setTranslation({ x: fix.x, y: fix.y, z: fix.z }, true);
            m.pos.copy(fix);
          }
        }
        m.dangling = m.ledgeState === 'none' && chainRes.danglingFlags[i];
        m.bracing = m.ledgeState === 'none' && chainRes.bracingFlags[i];
      }
    } else {
      runtimeRef.party[0].dangling = false;
      runtimeRef.party[0].bracing = false;
    }

    // Apply solved velocities & sync full 13-state lifelike skeletal animation state machine!
    let allBelowVoid = true;
    let anyDeepFall = false;
    let anyLedgeHang = false;
    let maxPartyY = -999;

    for (let i = 0; i < n; i++) {
      const m = runtimeRef.party[i];
      const b = bodyRefs.current[i]!;
      b.setLinvel({ x: m.vel.x, y: m.vel.y, z: m.vel.z }, true);

      if (m.ledgeState === 'hang') anyLedgeHang = true;

      const hSpd = Math.hypot(m.vel.x, m.vel.z);
      m.anim = ((): PlayerAnimState => {
        if (m.ledgeState === 'mantle') return 'ledge_mantle';
        if (m.ledgeState === 'hang') return m.ledgeShimmyDir !== 0 ? 'ledge_shimmy' : 'ledge_hang';
        if (m.bracing) return 'brace';
        if (m.dangling) return 'dangle';
        if (!m.grounded) {
          if (m.jumpLaunchTimer > 0 && m.vel.y > 0) return 'jump_start';
          if (m.vel.y > 2.2) return 'jump_ascend';
          if (m.vel.y >= -2.2) return 'jump_apex';
          return 'fall';
        }
        if (m.landImpactTimer > 0.08 && hSpd < 4.5) return 'land';
        if (hSpd > 3.6) return 'run';
        if (hSpd > 0.35) return 'walk';
        return 'idle';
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

    runtimeRef.maxChainDistance = maxDist;
    runtimeRef.maxChainTension = maxTens;
    runtimeRef.anyDangling = anyDang;
    runtimeRef.anyLedgeHang = anyLedgeHang;
    runtimeRef.activeWinching = actWinch;
    runtimeRef.hoistingBy = hoistBy;
    runtimeRef.focusAltitudeY = Math.max(0, runtimeRef.party[leadIdx].pos.y);

    // Broadcast multi-link chain snapshot
    networkTransport.sendChainSnapshot({
      tick: runtimeRef.tick,
      partySize: n,
      maxTension: maxTens,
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
    if (n > 1 && (maxTens > 0.56 || actWinch)) {
      soundEngine.playChainTension(maxTens, actWinch);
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
        chainDistance: maxDist,
        chainEffectiveLength: minEffLen,
        chainTension: maxTens,
        anyDangling: anyDang,
        anyLedgeHang,
        activeWinching: actWinch,
        hoistingBy: hoistBy,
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
            frictionCombineRule={CoefficientCombineRule.Min}
            restitution={0}
            restitutionCombineRule={CoefficientCombineRule.Min}
          />
        </RigidBody>
      ))}
    </group>
  );
}
