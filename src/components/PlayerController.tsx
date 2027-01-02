import { groundBrakeFactor, stepVertical, steerAir } from '../physics/jumpEnvelope';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  CapsuleCollider,
  CoefficientCombineRule,
  RapierRigidBody,
  RigidBody,
  useRapier,
  useBeforePhysicsStep,
} from '@react-three/rapier';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { getZoneForAltitude, PHYSICS } from '../physics/constants';
import {
  computeSlopeJumpVelocity,
  isWalkableSlopeNormal,
  normalToSlopeDeg,
  projectVelocityOntoSlope,
  simulateBunnyHopChain,
  simulateRampRunAndJump,
  simulateSingleJumpAirTurn,
} from '../physics/slopePhysics';
import { detectGrabbleLedge, detectRimStepUp, LedgeGrabInfo, probeLedgeShimmy } from '../physics/ledgeDetector';
import {
  BoostRampSample,
  sampleBoostRamp,
} from '../physics/courseMechanisms';
import { findSafeClearancePosition, findSafeSpawnPosition, hasCapsuleClearance, hasFullCapsuleClearance } from '../physics/clearanceCheck';
import { computePartySpawnPositions, getPlatformSafeInnerRadius } from '../physics/spawnSafety';
import { PartyMemberChainInput, solvePartyChainConstraints } from '../physics/chainConstraint';
import { CompanionAIController } from '../physics/companionAI';
import { ChaserAIController } from '../physics/chaserAI';
import {
  CHASE_SPAWN_PRESETS,
  CHECKPOINT_LIST,
  extractCheckpoints,
  getAllStagesForSession,
  LEVEL_STAGES,
  LevelStage,
} from '../level/levelData';
import { INITIAL_SPAWN, QualityTier, runtimeRef, useGameStore } from '../store/gameStore';
import {
  ChainStateSnapshot,
  gameRunning,
  gameSeconds,
  getSession,
  networkTransport,
  onlineGame,
  PlayerAnimState,
  PlayerStateSnapshot,
  PullEventPacket,
} from '../network/syncProtocol';
import {
  applyChainSlackDeadzoneToRemotePos,
  computeChainSlackDeadzone,
  createSmoothedPeerPose,
  HighLatencyChainDamper,
  REMOTE_POSE_STALE_MS,
  RemotePeerSmoother,
  type RemoteSmoothingStats,
  type SmoothedPeerPose,
} from '../network/remoteSmoothing';
import { bgmEngine } from '../audio/bgmEngine';
import { soundEngine } from '../audio/soundEngine';
import { getGamepadState, pollGamepad } from '../input/gamepadManager';
import {
  getInputDeviceSnapshot,
  getNextCameraPreset,
  setActiveInputDevice,
  type InputDeviceType,
} from '../input/inputState';
import { consumeTouchJumpEdge, resetTouchState, touchState } from '../input/touchState';
import { t } from '../i18n';
import { safeExitPointerLock } from '../platform/iframeHardening';
import { isTapTapMode } from '../platform/tapTapAds';
import { SOLO_BIG_FALL_THRESHOLD_M, useAdStore } from '../store/adStore';

const MAX_P = PHYSICS.MAX_PARTY_SIZE;
const WINCH_TTL_MS = 350;
const CHECKPOINTS_BY_ID = new Map(CHECKPOINT_LIST.map(cp => [cp.id, cp]));
const STAGES_BY_ID = new Map<string, LevelStage>(LEVEL_STAGES.map(s => [s.id, s]));

function toSpawnSpec(stage: LevelStage) {
  return {
    id: stage.id,
    zone: stage.zone,
    position: stage.position,
    size: stage.size,
    propTag: stage.propTag,
    isSummit: stage.isSummit,
    hasCheckpoint: Boolean(stage.checkpoint),
    spawnOffset: stage.checkpoint?.spawnOffset,
  };
}

function findStageNearTarget(target: readonly [number, number, number], checkpointId?: string): LevelStage | null {
  if (checkpointId) {
    const cp = CHECKPOINTS_BY_ID.get(checkpointId);
    if (cp) return STAGES_BY_ID.get(cp.stageId) ?? null;
  }
  let best: LevelStage | null = null;
  let bestDist = Infinity;
  for (const s of LEVEL_STAGES) {
    if (!s.checkpoint) continue;
    const d = Math.hypot(s.position[0] - target[0], s.position[1] + 1.85 - target[1], s.position[2] - target[2]);
    if (d < 6.0 && d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

function acceptCheckpoint(id: string) {
  const cp = CHECKPOINTS_BY_ID.get(id);
  const store = useGameStore.getState();
  if (!cp || store.activeCheckpointId === id || id === 'summit') return;
  store.activateCheckpoint(cp.id, cp.spawnPos, cp.label);
  if (id !== 'start') soundEngine.playCheckpointChime();
}


// Module-level zero-GC scratch pool (ZERO heap allocations inside 60Hz useFrame!)
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _windVec = new THREE.Vector3();
const _safePosTmp = new THREE.Vector3();
const _boostSample: BoostRampSample = { active: false, speedMult: 1, launchBonusVy: 0, dirX: 0, dirZ: 0 };
const _partyHandles = new Set<number>();
const _justJumped: boolean[] = [false, false, false, false];
const _wantWinchArr: boolean[] = [false, false, false, false];
const _siblingsPool: { id: number; pos: THREE.Vector3 }[] = Array.from({ length: MAX_P }, (_, id) => ({
  id,
  pos: runtimeRef.party[id].pos,
}));
const _smoothedRemotePose: SmoothedPeerPose = createSmoothedPeerPose();
const _chainInputPosPool: THREE.Vector3[] = Array.from({ length: MAX_P }, () => new THREE.Vector3());
const _chainInputsPool: PartyMemberChainInput[] = Array.from({ length: MAX_P }, (_, id) => ({
  pos: _chainInputPosPool[id],
  vel: runtimeRef.party[id].vel,
  grounded: true,
  wantWinch: false,
}));

const FOOT_RAY_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [0.24, 0],
  [-0.24, 0],
  [0, 0.24],
  [0, -0.24],
  [0.17, 0.17], [-0.17, 0.17], [0.17, -0.17], [-0.17, -0.17],
];

function filterNonPartySolid(collider: RAPIER.Collider): boolean {
  if (collider.isSensor()) return false;
  const parent = collider.parent();
  if (parent && _partyHandles.has(parent.handle)) return false;
  return true;
}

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
        qualityTier: QualityTier;
        renderScale: number;
        shadowQuality: string;
        bloomEnabled: boolean;
        grassDensity: number;
        fpsCap: number;
        activeInputDevice: InputDeviceType;
        showPerfOverlay: boolean;
        roomId: string | null;
        roomStatus: string;
        roomOnlineCount: number;
        roomLocalSlot: number;
        chainDistance: number;
        chainTension: number;
        anyDangling: boolean;
        activeWinching: boolean;
        leadPos: [number, number, number];
        leadVel: [number, number, number];
        leadGrounded: boolean;
        leadLedgeState: string;
        checkpoints: typeof CHECKPOINT_LIST;
      };
      getPerf: () => typeof runtimeRef.perf & { qualityTier: QualityTier };
      setQualityTier: (tier: QualityTier) => void;
      togglePerfOverlay: () => void;
      warpToCheckpoint: (id: string) => boolean;
      warpToPos: (x: number, y: number, z: number) => void;
      setPartySize: (size: number) => void;
      toggleMode: () => void;
      reset: (hard?: boolean) => void;
      runPhysicsSelfTest: () => {
        flat: ReturnType<typeof simulateRampRunAndJump>;
        slope35: ReturnType<typeof simulateRampRunAndJump>;
        bunnyHop: ReturnType<typeof simulateBunnyHopChain>;
        airTurn90: ReturnType<typeof simulateSingleJumpAirTurn>;
        pass: boolean;
      };
      getChainDebug: () => typeof runtimeRef.chainDebug & {
        resetNonce: number;
        peerDistances: number[];
        segmentTensions: number[];
        segmentEffLens: number[];
      };
      getPartyDebug: () => {
        pos: [number, number, number];
        vel: [number, number, number];
        grounded: boolean;
        ledgeState: string;
        capsuleClear: boolean;
        surfaceDeltaY: number | null;
      }[];
      getAudioState: () => ReturnType<typeof bgmEngine.getState>;
      getChaseState: () => {
        gameMode: string;
        chainDisabled: boolean;
        aiChaseStatus: string;
        aiChaseResult: ReturnType<typeof useGameStore.getState>['aiChaseResult'];
        telemetry: typeof runtimeRef.chase;
        aiDiagnostics: ReturnType<ChaserAIController['getDiagnostics']>;
      };
      getRemoteSmoothingStats: () => RemoteSmoothingStats;
      warpLeadForChaseTest?: (x: number, y: number, z: number) => void;
    };
  }
}

export function PlayerController() {
  const { rapier, world, isPaused } = useRapier();
  const partySize = useGameStore((s) => s.partySize);
  const gameMode = useGameStore((s) => s.gameMode);
  const multiplayer = useRef(onlineGame).current;

  const bodyRefs = useRef<(RapierRigidBody | null)[]>([null, null, null, null]);
  const aiControllers = useMemo(() => multiplayer
    ? []
    : Array.from({ length: MAX_P }, () => new CompanionAIController()), [multiplayer]);
  const chaserAI = useMemo(() => new ChaserAIController(), []);
  const remoteSmoother = useMemo(() => new RemotePeerSmoother(MAX_P), []);
  const chainDamper = useMemo(() => new HighLatencyChainDamper(), []);
  const handledAiRestartRef = useRef(-1);
  const aiCountdownRef = useRef(0);
  const lastCountdownCeilRef = useRef(0);
  const lastOnlineRoundRef = useRef(-1);
  const onlineGateOpenedRef = useRef(false);
  const pendingChaseSoloRespawnRef = useRef<string | null>(null);

  // Reusable Rapier Ray pool (ZERO `new rapier.Ray` inside useFrame!)
  const rayRef = useRef<RAPIER.Ray | null>(null);

  const keysRef = useRef<Set<string>>(new Set());
  const rmbHeldRef = useRef(false);
  const coyoteRef = useRef<number[]>([0, 0, 0, 0]);
  const jumpBufRef = useRef<number[]>([0, 0, 0, 0]);
  const detachRef = useRef<number[]>([0, 0, 0, 0]);
  const jumpCutRef = useRef([0, 0, 0, 0]);
  const speedGlideTimerRef = useRef<number[]>([0, 0, 0, 0]);
  const ledgeInfoRef = useRef<(LedgeGrabInfo | null)[]>([null, null, null, null]);
  const ledgeCooldownRef = useRef<number[]>([0, 0, 0, 0]);
  const rimStepCooldownRef = useRef<number[]>([0, 0, 0, 0]);
  const mantleDurationRef = useRef<number[]>([
    PHYSICS.MANTLE_FAST_DURATION,
    PHYSICS.MANTLE_FAST_DURATION,
    PHYSICS.MANTLE_FAST_DURATION,
    PHYSICS.MANTLE_FAST_DURATION,
  ]);
  const mantleStartRef = useRef<THREE.Vector3[]>(
    Array.from({ length: MAX_P }, () => new THREE.Vector3())
  );
  const prevYawRef = useRef<number[]>([Math.PI, Math.PI, Math.PI, Math.PI]);
  const prevHorizSpdRef = useRef<number[]>([0, 0, 0, 0]);
  const groundNormalsRef = useRef<THREE.Vector3[]>(
    Array.from({ length: MAX_P }, () => new THREE.Vector3(0, 1, 0))
  );
  const groundSlopeDegRef = useRef<number[]>([0, 0, 0, 0]);
  const prevGroundedRef = useRef<boolean[]>([true, true, true, true]);
  const prevVyRef = useRef<number[]>([0, 0, 0, 0]);
  const footBall = useMemo(() => new rapier.Ball(PHYSICS.PLAYER_RADIUS), [rapier]);
  const hudAccumRef = useRef(0);
  const handledResetNonceRef = useRef(0);
  const prevPartySizeRef = useRef(partySize);
  const settleFramesRef = useRef(0);
  const remoteSnapshotsRef = useRef<Map<number, { snapshot: PlayerStateSnapshot; receivedAt: number }>>(new Map());
  const remotePullsRef = useRef<Map<number, { event: PullEventPacket; receivedAt: number }>>(new Map());
  const lastPullTargetRef = useRef(-1);
  const hostChainRef = useRef<{ snapshot: ChainStateSnapshot; receivedAt: number } | null>(null);
  const restoredSelfRef = useRef<PlayerStateSnapshot | null>(null);
  const lastResetRef = useRef(getSession()?.lastResetMs ?? -1);
  const resetBarrierRef = useRef(-Infinity);
  const firstFrameRef = useRef(true);
  const pendingSpawnRef = useRef<string | null>(null);
  const pendingMountWaitRef = useRef(0);
  const summitSoundRef = useRef(false);
  const tapTapPeakAltRef = useRef(0);
  const tapTapLastGroundedAltRef = useRef(0);

  function clearInput() {
    keysRef.current.clear();
    rmbHeldRef.current = false;
    jumpBufRef.current.fill(0);
    jumpCutRef.current.fill(0);
    resetTouchState();
  }

  function queueRespawn(id: string, elapsedMs: number) {
    if (elapsedMs <= lastResetRef.current) return;
    lastResetRef.current = elapsedMs;
    // Block delayed pre-reset peer poses for 900ms & activate 1.0s chain grace window!
    resetBarrierRef.current = performance.now() + 900;
    runtimeRef.chainGraceUntilMs = performance.now() + PHYSICS.CHAIN_RESET_GRACE_SEC * 1000;
    pendingSpawnRef.current = id;
    pendingMountWaitRef.current = 0;
    remoteSnapshotsRef.current.clear();
    remoteSmoother.resetBuffers();
    chainDamper.reset();
    remotePullsRef.current.clear();
    hostChainRef.current = null;
    restoredSelfRef.current = null;
    lastPullTargetRef.current = -1;
    runtimeRef.crumbleStarts.clear();
    for (const cr of runtimeRef.crumblePlatforms.values()) cr.requestedAt = undefined;
    clearInput();
  }

  useEffect(() => {
    if (!onlineGame) return;
    return networkTransport.subscribe((envelope) => {
      const session = getSession();
      if (!session) return;
      const receivedAt = performance.now();
      const restoringSelf = envelope.kind === 'player' && envelope.payload.id === session.slot;
      if (receivedAt < resetBarrierRef.current && !restoringSelf && envelope.kind !== 'event') return;
      if (envelope.kind === 'player') {
        const snapshot = envelope.payload;
        // The server returns our own pose only when restoring a seat.
        if (snapshot.id === session.slot) restoredSelfRef.current = snapshot;
        else {
          remoteSnapshotsRef.current.set(snapshot.id, { snapshot, receivedAt });
          remoteSmoother.pushSnapshot(snapshot.id, snapshot, receivedAt);
        }
      } else if (envelope.kind === 'chain') {
        const snapshot = envelope.payload;
        if (session.slot !== session.hostSlot && snapshot.partySize === session.members.length) {
          hostChainRef.current = { snapshot, receivedAt };
        }
      } else if (envelope.kind === 'pull') {
        const event = envelope.payload;
        if (session.slot === session.hostSlot && event.fromSlot !== session.slot) {
          remotePullsRef.current.set(event.fromSlot, { event, receivedAt });
        }
      } else if (envelope.kind === 'event') {
        const ev = envelope.payload;
        switch (ev.type) {
          case 'crumble_trigger': {
            if (!ev.platformId || ev.elapsedMs === undefined || ev.elapsedMs < lastResetRef.current) break;
            const beganAt = ev.elapsedMs / 1000;
            const old = runtimeRef.crumbleStarts.get(ev.platformId);
            if (old === undefined || beganAt > old) runtimeRef.crumbleStarts.set(ev.platformId, beganAt);
            break;
          }
          case 'checkpoint_activate':
            if (ev.checkpointId) acceptCheckpoint(ev.checkpointId);
            break;
          case 'respawn':
            queueRespawn(ev.checkpointId ?? session.checkpointId, ev.elapsedMs ?? session.lastResetMs);
            break;
          case 'chase_respawn':
            if (ev.targetSlot === session.slot) {
              pendingChaseSoloRespawnRef.current = ev.checkpointId ?? (session.slot === (session.runnerSlot ?? 0) ? 'chase_lead' : 'start');
            }
            break;
          case 'chase_caught':
            soundEngine.playCrumbleRumble();
            safeExitPointerLock();
            break;
          case 'chase_escaped':
            soundEngine.playSummitFanfare();
            safeExitPointerLock();
            break;
          case 'summit_reached':
            if (!summitSoundRef.current) soundEngine.playSummitFanfare();
            summitSoundRef.current = true;
            break;
        }
      }
    });
  }, []);

  const getScratchRay = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): RAPIER.Ray => {
    if (!rayRef.current) {
      rayRef.current = new rapier.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
    } else {
      rayRef.current.origin.x = ox;
      rayRef.current.origin.y = oy;
      rayRef.current.origin.z = oz;
      rayRef.current.dir.x = dx;
      rayRef.current.dir.y = dy;
      rayRef.current.dir.z = dz;
    }
    return rayRef.current;
  };

  // Spawn newly added party members cleanly via Capsule ShapeCast clearance check (NEVER inside rocks/trees!)
  useEffect(() => {
    runtimeRef.partySize = partySize;
    const prev = prevPartySizeRef.current;
    prevPartySizeRef.current = partySize;

    if (onlineGame) return;
    if (partySize > prev) {
      const timer = window.setTimeout(() => {
        for (let idx = prev; idx < partySize; idx++) {
          const b = bodyRefs.current[idx];
          const anchorIdx = Math.max(0, idx - 1);
          const anchorPos = runtimeRef.party[anchorIdx].pos;
          const ang = idx * 1.45;
          const rawX = anchorPos.x + Math.cos(ang) * 1.35;
          const rawY = anchorPos.y + 0.25;
          const rawZ = anchorPos.z + Math.sin(ang) * 1.35;

          // Verify unobstructed walkable spawn via Capsule ShapeCast!
          findSafeClearancePosition(rapier, world, rawX, rawY, rawZ, b, _safePosTmp);
          if (b) {
            b.setTranslation({ x: _safePosTmp.x, y: _safePosTmp.y, z: _safePosTmp.z }, true);
            b.setLinvel({ x: 0, y: 0, z: 0 }, true);
          }
          runtimeRef.party[idx].pos.copy(_safePosTmp);
          runtimeRef.party[idx].vel.set(0, 0, 0);
          runtimeRef.party[idx].body = b;
          aiControllers[idx].reset();
          if (idx > 0) {
            runtimeRef.segments[idx - 1].effectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
          }
        }
      }, 45);
      return () => window.clearTimeout(timer);
    } else if (partySize < prev) {
      for (let idx = partySize; idx < MAX_P; idx++) {
        runtimeRef.party[idx].body = null;
        runtimeRef.party[idx].dangling = false;
        runtimeRef.party[idx].bracing = false;
      }
    }
  }, [partySize, rapier, world]);

  const teleportParty = (target: [number, number, number], checkpointId?: string): boolean => {
    const n = runtimeRef.partySize;
    const stage = findStageNearTarget(target, checkpointId);
    const platformTopY = stage ? stage.position[1] : Math.max(0, target[1] - 1.85);
    const spawnCoords = stage
      ? computePartySpawnPositions(toSpawnSpec(stage), n)
      : Array.from({ length: n }, (_, i) => ({
          x: target[0] + (n === 1 ? 0 : (i - (n - 1) * 0.5) * 1.15),
          z: target[2] + (i % 2) * 0.35,
          minObstacleMargin: 1,
          edgeMargin: 1,
        }));
    const safePlatformBounds = stage
      ? {
          x: stage.position[0],
          z: stage.position[2],
          safeRadius: getPlatformSafeInnerRadius(toSpawnSpec(stage)),
        }
      : undefined;

    let allSurfacesFound = true;
    const placedPositions: { x: number; z: number }[] = [];
    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i];
      const desired = spawnCoords[i];
      const res = findSafeSpawnPosition(
        rapier,
        world,
        desired.x,
        platformTopY,
        desired.z,
        b,
        _safePosTmp,
        safePlatformBounds,
        placedPositions
      );
      if (!res.foundSurface) allSurfacesFound = false;

      const px = _safePosTmp.x;
      const py = _safePosTmp.y;
      const pz = _safePosTmp.z;
      placedPositions.push({ x: px, z: pz });

      if (b) {
        b.setTranslation({ x: px, y: py, z: pz }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
        b.setAngvel({ x: 0, y: 0, z: 0 }, true);
        b.resetForces(true);
      }
      runtimeRef.party[i].pos.set(px, py, pz);
      runtimeRef.party[i].vel.set(0, 0, 0);
      runtimeRef.party[i].horizAccel = 0;
      runtimeRef.party[i].turnRate = 0;
      runtimeRef.party[i].grounded = true;
      runtimeRef.party[i].dangling = false;
      runtimeRef.party[i].bracing = false;
      runtimeRef.party[i].inUpdraft = false;
      runtimeRef.party[i].inCrosswind = false;
      runtimeRef.party[i].inSpeedGlide = false;
      runtimeRef.party[i].ledgeState = 'none';
      runtimeRef.party[i].ledgeShimmyDir = 0;
      runtimeRef.party[i].mantleProgress = 0;
      runtimeRef.party[i].landImpactTimer = 0;
      runtimeRef.party[i].jumpLaunchTimer = 0;
      runtimeRef.party[i].anim = 'idle';
      ledgeInfoRef.current[i] = null;
      ledgeCooldownRef.current[i] = 0;
      rimStepCooldownRef.current[i] = 0;
      coyoteRef.current[i] = PHYSICS.COYOTE_TIME;
      jumpBufRef.current[i] = 0;
      jumpCutRef.current[i] = 0;
      detachRef.current[i] = 0;
      speedGlideTimerRef.current[i] = 0;
      prevHorizSpdRef.current[i] = 0;
      groundNormalsRef.current[i].set(0, 1, 0);
      groundSlopeDegRef.current[i] = 0;
      prevGroundedRef.current[i] = true;
      prevVyRef.current[i] = 0;
      aiControllers[i]?.reset();
    }

    for (let s = 0; s < MAX_P - 1; s++) {
      runtimeRef.segments[s].effectiveLength = PHYSICS.CHAIN_MAX_LENGTH;
      runtimeRef.segments[s].tension = 0;
      runtimeRef.segments[s].winchingBy = null;
      runtimeRef.segments[s].distance =
        s + 1 < n ? runtimeRef.party[s].pos.distanceTo(runtimeRef.party[s + 1].pos) : 0;
    }
    runtimeRef.chainResetNonce += 1;
    runtimeRef.chainGraceUntilMs = performance.now() + PHYSICS.CHAIN_RESET_GRACE_SEC * 1000;
    runtimeRef.activeWinching = false;
    runtimeRef.anyDangling = false;
    runtimeRef.hoistingBy = null;
    runtimeRef.maxChainTension = 0;
    runtimeRef.focusAltitudeY = Math.max(0, platformTopY);
    clearInput();
    settleFramesRef.current = onlineGame ? 2 : 4;
    return allSurfacesFound;
  };

  const teleportSingleSlot = (slotIdx: number, stageId: string, fallbackPos: [number, number, number]): boolean => {
    const b = bodyRefs.current[slotIdx];
    const stage = STAGES_BY_ID.get(stageId) ?? null;
    const platformTopY = stage ? stage.position[1] : Math.max(0, fallbackPos[1] - 1.85);
    const desired = stage
      ? computePartySpawnPositions(toSpawnSpec(stage), 1)[0]
      : { x: fallbackPos[0], z: fallbackPos[2] };
    const safePlatformBounds = stage
      ? { x: stage.position[0], z: stage.position[2], safeRadius: getPlatformSafeInnerRadius(toSpawnSpec(stage)) }
      : undefined;
    const res = findSafeSpawnPosition(
      rapier,
      world,
      desired.x,
      platformTopY,
      desired.z,
      b,
      _safePosTmp,
      safePlatformBounds,
      []
    );
    const px = _safePosTmp.x;
    const py = _safePosTmp.y;
    const pz = _safePosTmp.z;
    if (b) {
      b.setTranslation({ x: px, y: py, z: pz }, true);
      b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      b.setAngvel({ x: 0, y: 0, z: 0 }, true);
      b.resetForces(true);
    }
    const m = runtimeRef.party[slotIdx];
    m.pos.set(px, py, pz);
    m.vel.set(0, 0, 0);
    m.horizAccel = 0;
    m.turnRate = 0;
    m.grounded = true;
    m.dangling = false;
    m.bracing = false;
    m.inUpdraft = false;
    m.inCrosswind = false;
    m.inSpeedGlide = false;
    m.ledgeState = 'none';
    m.ledgeShimmyDir = 0;
    m.mantleProgress = 0;
    m.landImpactTimer = 0;
    m.jumpLaunchTimer = 0;
    m.anim = 'idle';
    ledgeInfoRef.current[slotIdx] = null;
    ledgeCooldownRef.current[slotIdx] = 0;
    rimStepCooldownRef.current[slotIdx] = 0;
    coyoteRef.current[slotIdx] = PHYSICS.COYOTE_TIME;
    jumpBufRef.current[slotIdx] = 0;
    jumpCutRef.current[slotIdx] = 0;
    detachRef.current[slotIdx] = 0;
    speedGlideTimerRef.current[slotIdx] = 0;
    prevHorizSpdRef.current[slotIdx] = 0;
    groundNormalsRef.current[slotIdx].set(0, 1, 0);
    groundSlopeDegRef.current[slotIdx] = 0;
    prevGroundedRef.current[slotIdx] = true;
    prevVyRef.current[slotIdx] = 0;
    return res.foundSurface;
  };

  useEffect(() => {
    const unlockAudio = () => {
      soundEngine.unlock();
      bgmEngine.unlock();
    };

    const onMouseDown = (e: MouseEvent) => {
      unlockAudio();
      if (useGameStore.getState().pauseMenuOpen || (onlineGame && !gameRunning())) return;
      if (e.button === 2) rmbHeldRef.current = true;
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 2) rmbHeldRef.current = false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      unlockAudio();
      setActiveInputDevice('kbm');
      const code = e.code;

      // F3: Toggle Live Performance Monitor Overlay!
      if (code === 'F3') {
        e.preventDefault();
        if (!e.repeat) {
          useGameStore.getState().togglePerfOverlay();
        }
        return;
      }

      if (onlineGame && !gameRunning()) return;
      if (code === 'Tab' && !onlineGame) {
        e.preventDefault();
        useGameStore.getState().toggleControlMode();
        return;
      }

      if (code === 'Escape' && !document.pointerLockElement) {
        const s = useGameStore.getState();
        s.setPauseMenuOpen(!s.pauseMenuOpen);
        return;
      }

      if (useGameStore.getState().pauseMenuOpen) return;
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
          jumpBufRef.current[leadIdx] = PHYSICS.JUMP_BUFFER_TIME + PHYSICS.DT;
        }
        if (!onlineGame && (code === 'Enter' || code === 'ShiftRight' || code === 'Numpad0')) {
          const p2Idx = leadIdx === 0 ? 1 : 0;
          if (p2Idx < s.partySize) {
            jumpBufRef.current[p2Idx] = PHYSICS.JUMP_BUFFER_TIME + PHYSICS.DT;
          }
        }
        if (code === 'KeyQ' && s.gameMode !== 'ai_chase') s.cycleLeadMember();
        if ((code === 'BracketRight' || code === 'Equal') && s.gameMode !== 'ai_chase') s.addPartyMember();
        if ((code === 'BracketLeft' || code === 'Minus') && s.gameMode !== 'ai_chase') s.removePartyMember();
        if (code === 'KeyR') s.triggerReset(e.shiftKey);
        if (code === 'KeyH') {
          s.revealControlHints();
          s.toggleHelp();
        }

        if (!onlineGame && s.gameMode !== 'ai_chase' && code.startsWith('Digit') && s.casualCheckpoints) {
          const digit = Number.parseInt(code.slice(5), 10);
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
          if (cp) s.requestWarp(cp.spawnPos, cp.label, cp.id);
        }
      }

      keysRef.current.add(code);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = clearInput;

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
          altitude: runtimeRef.altitude,
          zone: s.zone,
          partySize: s.partySize,
          activeLeadIndex: s.activeLeadIndex,
          controlMode: s.controlMode,
          casualCheckpoints: s.casualCheckpoints,
          endlessMode: s.endlessMode,
          qualityTier: s.qualityTier,
          renderScale: s.renderScale,
          shadowQuality: s.shadowQuality,
          bloomEnabled: s.bloomEnabled,
          grassDensity: s.grassDensity,
          fpsCap: s.fpsCap,
          activeInputDevice: getInputDeviceSnapshot().activeDevice,
          showPerfOverlay: s.showPerfOverlay,
          roomId: s.roomId,
          roomStatus: s.roomStatus,
          roomOnlineCount: s.roomOnlineCount,
          roomLocalSlot: s.roomLocalSlot,
          chainDistance: runtimeRef.maxChainDistance,
          chainTension: runtimeRef.maxChainTension,
          anyDangling: runtimeRef.anyDangling,
          activeWinching: runtimeRef.activeWinching,
          leadPos: (() => {
            const lm = runtimeRef.party[Math.min(s.activeLeadIndex, s.partySize - 1)];
            return [lm.pos.x, lm.pos.y, lm.pos.z] as [number, number, number];
          })(),
          leadVel: (() => {
            const lm = runtimeRef.party[Math.min(s.activeLeadIndex, s.partySize - 1)];
            return [lm.vel.x, lm.vel.y, lm.vel.z] as [number, number, number];
          })(),
          leadGrounded: runtimeRef.party[Math.min(s.activeLeadIndex, s.partySize - 1)].grounded,
          leadLedgeState: runtimeRef.party[Math.min(s.activeLeadIndex, s.partySize - 1)].ledgeState,
          checkpoints: CHECKPOINT_LIST,
        };
      },
      getPerf: () => ({
        ...runtimeRef.perf,
        qualityTier: runtimeRef.qualityTier,
      }),
      setQualityTier: (tier) => useGameStore.getState().setQualityTier(tier),
      togglePerfOverlay: () => useGameStore.getState().togglePerfOverlay(),
      warpToCheckpoint: (id: string) => {
        if (onlineGame) return false;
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
        const bunnyHop = simulateBunnyHopChain(5);
        const airTurn90 = simulateSingleJumpAirTurn(90);
        const speedRatio = slope35.steadyRunSpeed3D / Math.max(0.01, flat.steadyRunSpeed3D);
        const pass =
          speedRatio >= 0.99 &&
          !slope35.reSnappedDuringDetach &&
          slope35.peakHeightAboveTakeoff >= flat.peakHeightAboveTakeoff * 0.98 &&
          slope35.peakClearanceAboveSlope >= 1.55 &&
          bunnyHop.minMomentumRetention >= 0.96 &&
          bunnyHop.peakHeightDelta < 0.05 &&
          airTurn90.lateralDisplacement >= 5.2 &&
          airTurn90.finalAlignedSpeed >= PHYSICS.RUN_SPEED * 0.98;
        return { flat, slope35, bunnyHop, airTurn90, pass };
      },
      getChainDebug: () => {
        const n = runtimeRef.partySize;
        const peerDistances: number[] = [];
        const segmentTensions: number[] = [];
        const segmentEffLens: number[] = [];
        for (let s = 0; s < Math.max(0, n - 1); s++) {
          peerDistances.push(runtimeRef.party[s].pos.distanceTo(runtimeRef.party[s + 1].pos));
          segmentTensions.push(runtimeRef.segments[s].tension);
          segmentEffLens.push(runtimeRef.segments[s].effectiveLength);
        }
        return {
          ...runtimeRef.chainDebug,
          resetNonce: runtimeRef.chainResetNonce,
          peerDistances,
          segmentTensions,
          segmentEffLens,
        };
      },
      getPartyDebug: () => {
        const n = runtimeRef.partySize;
        const out = [];
        for (let i = 0; i < n; i++) {
          const m = runtimeRef.party[i];
          const b = bodyRefs.current[i];
          const clear = hasFullCapsuleClearance(rapier, world, m.pos.x, m.pos.y, m.pos.z, b);
          const ray = getScratchRay(m.pos.x, m.pos.y + 1.5, m.pos.z, 0, -1, 0);
          const hit = world.castRay(ray, 5.0, true, undefined, undefined, undefined, b ?? undefined, filterNonPartySolid);
          const surfaceDeltaY = hit ? m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET - (m.pos.y + 1.5 - hit.timeOfImpact) : null;
          out.push({
            pos: [m.pos.x, m.pos.y, m.pos.z] as [number, number, number],
            vel: [m.vel.x, m.vel.y, m.vel.z] as [number, number, number],
            grounded: m.grounded,
            ledgeState: m.ledgeState,
            capsuleClear: clear,
            surfaceDeltaY,
          });
        }
        return out;
      },
      getAudioState: () => bgmEngine.getState(),
      getChaseState: () => {
        const s = useGameStore.getState();
        return {
          gameMode: s.gameMode,
          chainDisabled: runtimeRef.chainDisabled,
          aiChaseStatus: s.aiChaseStatus,
          aiChaseResult: s.aiChaseResult,
          telemetry: { ...runtimeRef.chase },
          aiDiagnostics: chaserAI.getDiagnostics(),
        };
      },
      getRemoteSmoothingStats: () =>
        remoteSmoother.getDiagnostics(
          runtimeRef.network.rttMs,
          runtimeRef.network.jitterMs,
          runtimeRef.network.region
        ),
      warpLeadForChaseTest: (x: number, y: number, z: number) => {
        const s = useGameStore.getState();
        const lead = Math.min(s.activeLeadIndex, s.partySize - 1);
        const b = bodyRefs.current[lead];
        if (b) {
          b.setTranslation({ x, y, z }, true);
          b.setLinvel({ x: 0, y: 0, z: 0 }, true);
        }
        runtimeRef.party[lead].pos.set(x, y, z);
        runtimeRef.party[lead].vel.set(0, 0, 0);
        const chunk = Math.max(0, Math.floor(Math.max(0, y) / PHYSICS.CHUNK_HEIGHT));
        runtimeRef.activeChunkIdx = chunk;
        useGameStore.setState({ activeChunkIdx: chunk, zone: getZoneForAltitude(Math.max(0, y)) });
      },
    };
    return () => {
      delete window.__SKYCHAIN__;
    };
  }, [chaserAI, remoteSmoother]);

  const probeGroundSurface = (
    pos: THREE.Vector3,
    selfBody: RapierRigidBody,
    outNormal: THREE.Vector3
  ): { grounded: boolean; slopeDeg: number; groundY: number } => {
    const startY = pos.y - PHYSICS.PLAYER_FOOT_OFFSET + 0.38;
    const maxToi = 0.62;

    let bestToi = Infinity;
    let bestNx = 0;
    let bestNy = 1;
    let bestNz = 0;

    for (let i = 0; i < FOOT_RAY_OFFSETS.length; i++) {
      const ox = FOOT_RAY_OFFSETS[i][0];
      const oz = FOOT_RAY_OFFSETS[i][1];
      const ray = getScratchRay(pos.x + ox, startY, pos.z + oz, 0, -1, 0);
      const hit = world.castRayAndGetNormal(
        ray,
        maxToi,
        true,
        undefined,
        undefined,
        undefined,
        selfBody,
        filterNonPartySolid
      );
      if (!hit || !isWalkableSlopeNormal(hit.normal.y)) continue;
      // Project each contact plane back to the capsule axis. The sphere's
      // lowest point sits r(sec(theta)-1) above an inclined plane.
      const n = hit.normal;
      const toi = hit.timeOfImpact - (ox*n.x + oz*n.z)/n.y - PHYSICS.PLAYER_RADIUS*(1/n.y - 1);
      if (toi < 0.26 || toi > 0.435 || toi >= bestToi) continue;
      bestToi = toi;
      bestNx = n.x;
      bestNy = n.y;
      bestNz = n.z;
      if (i === 0) break;
    }

    if (!Number.isFinite(bestToi)) {
      const hit = world.castShape(
        {x:pos.x, y:startY+PHYSICS.PLAYER_RADIUS, z:pos.z},
        {x:0,y:0,z:0,w:1}, {x:0,y:-1,z:0}, footBall, 0, 0.435, true,
        undefined, undefined, undefined, selfBody, filterNonPartySolid
      );
      if (hit && hit.time_of_impact >= 0.26 && isWalkableSlopeNormal(hit.normal1.y)) {
        bestToi = hit.time_of_impact;
        bestNx = hit.normal1.x;
        bestNy = hit.normal1.y;
        bestNz = hit.normal1.z;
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

    const lowRay = getScratchRay(pos.x, footY + 0.08, pos.z, dx, 0, dz);
    const lowHit = world.castRayAndGetNormal(
      lowRay,
      probeDist,
      true,
      undefined,
      undefined,
      undefined,
      body,
      filterNonPartySolid
    );
    if (!lowHit || (lowHit.normal && lowHit.normal.y > 0.68)) return;

    const highRay = getScratchRay(pos.x, footY + PHYSICS.AUTOSTEP_MAX_HEIGHT + 0.06, pos.z, dx, 0, dz);
    const highHit = world.castRay(
      highRay,
      probeDist + 0.14,
      true,
      undefined,
      undefined,
      undefined,
      body,
      filterNonPartySolid
    );
    if (highHit) return;

    const downOriginY = footY + PHYSICS.AUTOSTEP_MAX_HEIGHT + 0.1;
    const downRay = getScratchRay(pos.x + dx * (probeDist + 0.08), downOriginY, pos.z + dz * (probeDist + 0.08), 0, -1, 0);
    const downHit = world.castRayAndGetNormal(
      downRay,
      PHYSICS.AUTOSTEP_MAX_HEIGHT + 0.12,
      true,
      undefined,
      undefined,
      undefined,
      body,
      filterNonPartySolid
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
    const ray = getScratchRay(pos.x + dirX * dist, pos.y - 0.08, pos.z + dirZ * dist, 0, -1, 0);
    return world.castRay(ray, 2.4, true, undefined, undefined, undefined, selfBody, filterNonPartySolid) !== null;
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
      const captureR = pad.radius;
      if (dx * dx + dz * dz <= captureR * captureR && dy >= -0.08 && dy <= 0.055 && vel.y <= 2.15) {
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
        if (onlineGame) {
          const now = gameSeconds();
          if (runtimeRef.crumbleStarts.has(cr.id) || now - (cr.requestedAt ?? -Infinity) < 1) continue;
          cr.requestedAt = now;
          networkTransport.sendLevelEvent({ tick: runtimeRef.tick, type: 'crumble_trigger', platformId: cr.id });
          continue;
        }
        cr.state = 'shaking';
        cr.timer = 0;
      }
    }
  };

  const stepController = () => {
    const dt = PHYSICS.DT;
    const store = useGameStore.getState();
    const n = store.partySize;
    runtimeRef.partySize = n;

    _partyHandles.clear();
    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i];
      if (!b) return;
      runtimeRef.party[i].body = b;
      _partyHandles.add(b.handle);
    }

    const leadIdx = Math.min(store.activeLeadIndex, n - 1);
    // A session change can race the final frame before the canvas unmounts.
    if (multiplayer !== onlineGame) return;
    const isOnlineRoom = multiplayer;
    const activeSession = isOnlineRoom ? getSession() : null;
    const isOnlineChase = isOnlineRoom && activeSession?.mode === 'chase';
    const isAiChase = !isOnlineRoom && store.gameMode === 'ai_chase';
    const isChaseMode = isOnlineChase || isAiChase;
    runtimeRef.chainDisabled = isChaseMode || n <= 1;

    if (isOnlineRoom) {
      const session = activeSession;
      if (!session || session.slot !== leadIdx || n !== session.members.length) return;
      const running = gameRunning();
      if (!running || store.pauseMenuOpen) clearInput();
      if (!running) {
        remotePullsRef.current.clear();
        hostChainRef.current = null;
      }
      runtimeRef.elapsedSec = gameSeconds();

      if (isOnlineChase) {
        const runnerSlot = session.runnerSlot ?? 0;
        const isLocalRunner = leadIdx === runnerSlot;
        const leadPreset = CHASE_SPAWN_PRESETS[session.chaseLeadMeters ?? 30] ?? CHASE_SPAWN_PRESETS[30];
        runtimeRef.chase.active = true;
        runtimeRef.chase.isOnline = true;
        runtimeRef.chase.localRole = isLocalRunner ? 'runner' : 'chaser';

        // Trigger fresh role-based spawn whenever a new round starts (including swapAndRematch!)
        if (session.phase === 'playing' && session.round !== lastOnlineRoundRef.current) {
          lastOnlineRoundRef.current = session.round;
          onlineGateOpenedRef.current = false;
          remoteSnapshotsRef.current.clear();
          remoteSmoother.resetSession();
          chainDamper.reset();
          pendingChaseSoloRespawnRef.current = isLocalRunner ? 'chase_lead' : 'start';
          pendingMountWaitRef.current = 0;
        }

        if (pendingChaseSoloRespawnRef.current) {
          const targetKind = pendingChaseSoloRespawnRef.current;
          const destStageId = targetKind === 'chase_lead' ? leadPreset.stageId : 'S01';
          const destFallback: [number, number, number] = targetKind === 'chase_lead' ? leadPreset.spawnPos : INITIAL_SPAWN;
          const destAlt = targetKind === 'chase_lead' ? leadPreset.altitude : 0;
          const targetChunk = Math.max(0, Math.floor(Math.max(0, destAlt) / PHYSICS.CHUNK_HEIGHT));
          if (Math.abs(targetChunk - store.activeChunkIdx) > 1) {
            runtimeRef.activeChunkIdx = targetChunk;
            useGameStore.setState({ activeChunkIdx: targetChunk, zone: getZoneForAltitude(Math.max(0, destAlt)) });
            pendingMountWaitRef.current += 1;
            const b = bodyRefs.current[leadIdx];
            if (b) {
              b.setLinvel({ x: 0, y: 0, z: 0 }, true);
              b.setAngvel({ x: 0, y: 0, z: 0 }, true);
            }
            firstFrameRef.current = false;
            return;
          }
          const ok = teleportSingleSlot(leadIdx, destStageId, destFallback);
          if (!ok && pendingMountWaitRef.current < 15) {
            pendingMountWaitRef.current += 1;
            firstFrameRef.current = false;
            return;
          }
          // Pre-place remote peers cleanly at their expected start positions until their first live packet arrives!
          for (let i = 0; i < n; i++) {
            if (i === leadIdx || remoteSnapshotsRef.current.has(i)) continue;
            const pPos = i === runnerSlot ? leadPreset.spawnPos : INITIAL_SPAWN;
            runtimeRef.party[i].pos.set(pPos[0], pPos[1], pPos[2]);
            bodyRefs.current[i]?.setTranslation({ x: pPos[0], y: pPos[1], z: pPos[2] }, true);
          }
          runtimeRef.focusAltitudeY = Math.max(0, destAlt);
          pendingChaseSoloRespawnRef.current = null;
          pendingMountWaitRef.current = 0;
          firstFrameRef.current = false;
          settleFramesRef.current = 2;
          return;
        }
      } else {
        if (session.checkpointId !== store.activeCheckpointId) acceptCheckpoint(session.checkpointId);
        if (session.lastResetMs > lastResetRef.current) queueRespawn(session.checkpointId, session.lastResetMs);
        if (pendingSpawnRef.current || (firstFrameRef.current && session.phase === 'playing' && !restoredSelfRef.current)) {
          const id = pendingSpawnRef.current ?? session.checkpointId;
          const cp = CHECKPOINTS_BY_ID.get(id);
          const targetPos: [number, number, number] = session.casual && cp ? cp.spawnPos : INITIAL_SPAWN;
          const targetChunk = Math.max(0, Math.floor(Math.max(0, targetPos[1] - 1.85) / PHYSICS.CHUNK_HEIGHT));
          if (Math.abs(targetChunk - store.activeChunkIdx) > 1) {
            runtimeRef.activeChunkIdx = targetChunk;
            useGameStore.setState({ activeChunkIdx: targetChunk, zone: getZoneForAltitude(Math.max(0, targetPos[1] - 1.85)) });
            pendingMountWaitRef.current += 1;
            for (let i = 0; i < n; i++) {
              const b = bodyRefs.current[i];
              if (b) {
                b.setLinvel({ x: 0, y: 0, z: 0 }, true);
                b.setAngvel({ x: 0, y: 0, z: 0 }, true);
              }
            }
            firstFrameRef.current = false;
            return;
          }
          const surfaceReady = teleportParty(targetPos, session.casual && cp ? cp.id : 'start');
          if (!surfaceReady && pendingMountWaitRef.current < 15) {
            pendingMountWaitRef.current += 1;
            firstFrameRef.current = false;
            return;
          }
          if (pendingSpawnRef.current) store.showToast('全队已返回' + (session.casual && cp ? cp.label : '起点'));
          pendingSpawnRef.current = null;
          pendingMountWaitRef.current = 0;
          firstFrameRef.current = false;
          return;
        }
      }

      // An interrupted page may remount at altitude, before the corresponding
      // chunk has been rendered. Prime its colliders before resuming movement.
      const restored = restoredSelfRef.current;
      if (restored) {
        restoredSelfRef.current = null;
        const m = runtimeRef.party[leadIdx];
        const b = bodyRefs.current[leadIdx]!;
        b.setTranslation(restored.position, true);
        b.setLinvel(restored.velocity, true);
        m.pos.copy(restored.position);
        m.vel.copy(restored.velocity);
        m.yaw = restored.yaw;
        m.grounded = restored.grounded;
        if (restored.animState !== 'ledge_hang' && restored.animState !== 'ledge_mantle') {
          m.ledgeState = 'none';
          ledgeInfoRef.current[leadIdx] = null;
        }
        m.anim = restored.animState;
        runtimeRef.tick = Math.max(runtimeRef.tick, restored.tick);
      }
      const y = runtimeRef.party[leadIdx].pos.y;
      const chunk = Math.max(0, Math.floor(y / PHYSICS.CHUNK_HEIGHT));
      if ((firstFrameRef.current || restored || Math.abs(chunk - store.activeChunkIdx) > 1) && chunk !== store.activeChunkIdx) {
        runtimeRef.activeChunkIdx = chunk;
        useGameStore.setState({ activeChunkIdx: chunk, zone: getZoneForAltitude(y) });
      }
      firstFrameRef.current = false;
      if (!running) return;
    }

    // ==================== TAPTAP VOLUNTARY REVIVE WARP (READ-ONLY PHYSICS HOOK) ====================
    if (!isOnlineRoom && isTapTapMode()) {
      const reviveWarp = useAdStore.getState().consumeReviveWarp();
      if (reviveWarp) {
        const targetAlt = Math.max(0, reviveWarp.pos[1] - 1.85);
        const targetChunk = Math.max(0, Math.floor(targetAlt / PHYSICS.CHUNK_HEIGHT));
        runtimeRef.activeChunkIdx = targetChunk;
        useGameStore.setState({
          activeChunkIdx: targetChunk,
          zone: getZoneForAltitude(targetAlt),
          pauseMenuOpen: false,
          ...(isAiChase ? { aiChaseStatus: 'running', aiChaseResult: null } : {}),
        });
        if (isAiChase) {
          teleportSingleSlot(0, reviveWarp.stageId ?? '', reviveWarp.pos);
          chaserAI.reset('S01');
          const aiDiag = chaserAI.getDiagnostics();
          runtimeRef.party[1].pos.set(aiDiag.pos[0], aiDiag.pos[1], aiDiag.pos[2]);
          runtimeRef.party[1].vel.set(0, 0, 0);
          bodyRefs.current[1]?.setTranslation({ x: aiDiag.pos[0], y: aiDiag.pos[1], z: aiDiag.pos[2] }, true);
          bodyRefs.current[1]?.setLinvel({ x: 0, y: 0, z: 0 }, true);
        } else {
          teleportParty(reviveWarp.pos);
        }
        tapTapPeakAltRef.current = targetAlt;
        tapTapLastGroundedAltRef.current = targetAlt;
        return;
      }
    }

    // ==================== SINGLE-PLAYER AI CHASE INITIALIZATION / RESTART ====================
    if (isAiChase && handledAiRestartRef.current !== store.aiChaseRestartNonce) {
      const leadPreset = CHASE_SPAWN_PRESETS[store.aiChaseLeadMeters] ?? CHASE_SPAWN_PRESETS[30];
      const targetChunk = Math.max(0, Math.floor(Math.max(0, leadPreset.altitude) / PHYSICS.CHUNK_HEIGHT));
      if (Math.abs(targetChunk - store.activeChunkIdx) > 1) {
        runtimeRef.activeChunkIdx = targetChunk;
        useGameStore.setState({
          activeChunkIdx: targetChunk,
          zone: getZoneForAltitude(Math.max(0, leadPreset.altitude)),
        });
        for (let i = 0; i < n; i++) {
          bodyRefs.current[i]?.setLinvel({ x: 0, y: 0, z: 0 }, true);
        }
        return;
      }

      const ok = teleportSingleSlot(0, leadPreset.stageId, leadPreset.spawnPos);
      if (!ok && pendingMountWaitRef.current < 15) {
        pendingMountWaitRef.current += 1;
        return;
      }
      pendingMountWaitRef.current = 0;

      chaserAI.setDifficulty(store.aiChaseDifficulty);
      chaserAI.reset('S01');
      const aiDiag = chaserAI.getDiagnostics();
      const chaserM = runtimeRef.party[1];
      chaserM.pos.set(aiDiag.pos[0], aiDiag.pos[1], aiDiag.pos[2]);
      chaserM.vel.set(0, 0, 0);
      chaserM.grounded = true;
      chaserM.anim = 'idle';
      bodyRefs.current[1]?.setTranslation({ x: aiDiag.pos[0], y: aiDiag.pos[1], z: aiDiag.pos[2] }, true);
      bodyRefs.current[1]?.setLinvel({ x: 0, y: 0, z: 0 }, true);

      aiCountdownRef.current = 3.0;
      lastCountdownCeilRef.current = 4;
      handledAiRestartRef.current = store.aiChaseRestartNonce;
      handledResetNonceRef.current = store.resetNonce;
      runtimeRef.elapsedSec = 0;
      runtimeRef.focusAltitudeY = Math.max(0, leadPreset.altitude);
      runtimeRef.chase.active = true;
      runtimeRef.chase.isOnline = false;
      runtimeRef.chase.localRole = 'runner';
      runtimeRef.chase.countdownSec = 3.0;
      runtimeRef.chase.peakRunnerAltitude = leadPreset.altitude;
      runtimeRef.chase.runnerAltitude = leadPreset.altitude;
      runtimeRef.chase.chaserAltitude = 0;
      runtimeRef.chase.dist3D = runtimeRef.party[0].pos.distanceTo(chaserM.pos);
      runtimeRef.chase.altDelta = leadPreset.altitude;
      runtimeRef.chase.dangerRatio = 0;
      useGameStore.setState({
        activeCheckpointId: 'start',
        activeCheckpointLabel: leadPreset.label,
        activeCheckpointPos: leadPreset.spawnPos,
        unlockedCheckpoints: ['start'],
        aiChaseStatus: 'countdown',
        aiChaseResult: null,
      });
      clearInput();
      tapTapPeakAltRef.current = leadPreset.altitude;
      tapTapLastGroundedAltRef.current = leadPreset.altitude;
      settleFramesRef.current = 2;
      return;
    }

    if (isAiChase && (store.aiChaseStatus === 'caught' || store.aiChaseStatus === 'escaped')) {
      for (let i = 0; i < n; i++) {
        bodyRefs.current[i]?.setLinvel({ x: 0, y: 0, z: 0 }, true);
      }
      return;
    }

    if (!isOnlineRoom && store.resetNonce !== handledResetNonceRef.current) {
      if (isAiChase) {
        const preset = CHASE_SPAWN_PRESETS[store.aiChaseLeadMeters] ?? CHASE_SPAWN_PRESETS[30];
        const cp = store.activeCheckpointId === 'start' ? undefined : CHECKPOINTS_BY_ID.get(store.activeCheckpointId);
        const ready = teleportSingleSlot(0, cp?.stageId ?? preset.stageId, cp?.spawnPos ?? preset.spawnPos);
        if (!ready && pendingMountWaitRef.current < 15) {
          pendingMountWaitRef.current++;
          return;
        }
        pendingMountWaitRef.current = 0;
        handledResetNonceRef.current = store.resetNonce;
        runtimeRef.focusAltitudeY = runtimeRef.party[0].pos.y;
        const resetAlt = Math.max(0, runtimeRef.party[0].pos.y - PHYSICS.PLAYER_FOOT_OFFSET);
        tapTapPeakAltRef.current = resetAlt;
        tapTapLastGroundedAltRef.current = resetAlt;
        return;
      }
      handledResetNonceRef.current = store.resetNonce;
      const isHard = store.hardResetRequested || !store.casualCheckpoints;
      const spawn = isHard ? INITIAL_SPAWN : store.activeCheckpointPos;
      teleportParty(spawn, isHard ? 'start' : store.activeCheckpointId);
      const resetAlt = Math.max(0, spawn[1] - 1.85);
      tapTapPeakAltRef.current = resetAlt;
      tapTapLastGroundedAltRef.current = resetAlt;
      return;
    }

    if (!isOnlineRoom && store.warpTarget) {
      const target = store.warpTarget;
      store.consumeWarp();
      teleportParty(target);
      const warpAlt = Math.max(0, target[1] - 1.85);
      tapTapPeakAltRef.current = warpAlt;
      tapTapLastGroundedAltRef.current = warpAlt;
      return;
    }

    if ((!isOnlineRoom && store.pauseMenuOpen) || settleFramesRef.current > 0) {
      if (settleFramesRef.current > 0) settleFramesRef.current -= 1;
      for (let i = 0; i < n; i++) {
        const b = bodyRefs.current[i];
        if (b) {
          b.setLinvel({ x: 0, y: 0, z: 0 }, true);
          b.setAngvel({ x: 0, y: 0, z: 0 }, true);
        }
      }
      return;
    }

    runtimeRef.tick += 1;
    for (let i = 0; i < n; i++) {
      jumpBufRef.current[i] = Math.max(0, jumpBufRef.current[i] - dt);
    }

    const localP2Idx = !isOnlineRoom && store.controlMode === 'local' && n >= 2 ? (leadIdx === 0 ? 1 : 0) : -1;
    const camYaw = runtimeRef.cameraYaw;
    _forward.set(-Math.sin(camYaw), 0, -Math.cos(camYaw));
    _right.set(Math.cos(camYaw), 0, -Math.sin(camYaw));
    const keys = keysRef.current;
    const nowSec = runtimeRef.tick * dt;
    const nowPerf = performance.now();

    for (let i = 0; i < MAX_P; i++) {
      _justJumped[i] = false;
      _wantWinchArr[i] = false;
      _chainInputsPool[i].stale = false;
      _chainInputsPool[i].winchTarget = undefined;
    }

    // Handle AI Chase 3-second start countdown (holds both Runner & AI cleanly before simultaneous takeoff!)
    const aiChaseFrozen = isAiChase && aiCountdownRef.current > 0;
    if (aiChaseFrozen) {
      aiCountdownRef.current = Math.max(0, aiCountdownRef.current - dt);
      runtimeRef.chase.countdownSec = aiCountdownRef.current;
      const ceilNow = Math.ceil(aiCountdownRef.current);
      if (ceilNow > 0 && ceilNow < lastCountdownCeilRef.current) {
        lastCountdownCeilRef.current = ceilNow;
        soundEngine.playCountdownTick(false);
      }
      if (aiCountdownRef.current <= 0) {
        lastCountdownCeilRef.current = 0;
        store.setAiChaseStatus('running');
        soundEngine.playCountdownTick(true);
        store.showToast('追捕开始！冲向 679m 苍穹神殿，善用游龙横切跳板甩开追捕者！');
      }
    } else if (isAiChase) {
      runtimeRef.chase.countdownSec = 0;
    }

    // Handle Online Chase 6-second Chaser start gate!
    let onlineChaserGated = false;
    if (isOnlineChase && activeSession) {
      const headStartSec = (activeSession.chaseHeadStartMs ?? 6000) / 1000;
      const gateRemain = Math.max(0, headStartSec - gameSeconds());
      runtimeRef.chase.countdownSec = gateRemain;
      runtimeRef.chase.remainingSec = Math.max(
        0,
        (activeSession.chaseDurationMs ?? 180000) / 1000 - gameSeconds()
      );
      const isLocalRunner = leadIdx === (activeSession.runnerSlot ?? 0);
      if (!isLocalRunner && gateRemain > 0) {
        onlineChaserGated = true;
      } else if (!isLocalRunner && !onlineGateOpenedRef.current && headStartSec > 0) {
        onlineGateOpenedRef.current = true;
        soundEngine.playCheckpointChime();
        store.showToast('起跑门禁解除，全速追击逃跑者！');
      }
    }

    for (let i = 0; i < n; i++) {
      const b = bodyRefs.current[i]!;
      const m = runtimeRef.party[i];
      if ((isOnlineRoom && i !== leadIdx) || (isAiChase && i === 1)) {
        if (isOnlineRoom && i !== leadIdx) {
          _chainInputsPool[i].stale = !remoteSmoother.hasFreshSnapshot(i, nowPerf, REMOTE_POSE_STALE_MS);
        }
        continue;
      }
      const t = b.translation();
      const v = b.linvel();
      m.pos.set(t.x, t.y, t.z);

      m.vel.set(v.x, v.y, v.z);

      detachRef.current[i] = Math.max(0, detachRef.current[i] - dt);
      ledgeCooldownRef.current[i] = Math.max(0, ledgeCooldownRef.current[i] - dt);
      rimStepCooldownRef.current[i] = Math.max(0, rimStepCooldownRef.current[i] - dt);
      m.landImpactTimer = Math.max(0, m.landImpactTimer - dt);
      m.jumpLaunchTimer = Math.max(0, m.jumpLaunchTimer - dt);

      let dYaw = m.yaw - prevYawRef.current[i];
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const instTurnRate = dYaw / Math.max(dt, 0.008);
      m.turnRate = THREE.MathUtils.lerp(m.turnRate, instTurnRate, 1 - Math.exp(-10 * dt));
      prevYawRef.current[i] = m.yaw;

      const curHSpd = Math.hypot(m.vel.x, m.vel.z);
      const instAccel = (curHSpd - prevHorizSpdRef.current[i]) / Math.max(dt, 0.008);
      m.horizAccel = THREE.MathUtils.lerp(m.horizAccel, instAccel, 1 - Math.exp(-12 * dt));
      prevHorizSpdRef.current[i] = curHSpd;

      let grounded = false;
      if (m.ledgeState === 'none' && detachRef.current[i] <= 0) {
        const surf = probeGroundSurface(m.pos, b, groundNormalsRef.current[i]);
        // Tolerate tiny Rapier contact-resolve rebound on flat touchdown so buffered bunny-hops NEVER miss a frame!
        const maxGroundedVy =
          2.15 - (m.vel.x * groundNormalsRef.current[i].x + m.vel.z * groundNormalsRef.current[i].z) /
            Math.max(0.5, groundNormalsRef.current[i].y);
        grounded = surf.grounded && m.vel.y <= maxGroundedVy;
        groundSlopeDegRef.current[i] = grounded ? surf.slopeDeg : 0;

        // Anti-penetration & spawn-hover foot flush correction: keeps boots within 8mm flush (zero sink, zero float!)
        if (grounded && surf.groundY > -9000) {
          const footY = m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET;
          const pen = surf.groundY - footY;
          if (Math.abs(pen + 0.003) > 0.001 && pen > -0.056 && pen < 0.13) {
            m.pos.y += pen + 0.003;
            b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
          }
        }
      } else {
        groundNormalsRef.current[i].set(0, 1, 0);
        groundSlopeDegRef.current[i] = 0;
      }
      m.slopeDeg = groundSlopeDegRef.current[i];

      // Clear stale jumpCut whenever grounded or already descending -> prevents phantom short hops on buffered re-jumps!
      if (grounded || m.vel.y <= 0.5) {
        jumpCutRef.current[i] = 0;
      }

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
        if (i === leadIdx) soundEngine.playLand(prevVyRef.current[i]);
      }
      prevGroundedRef.current[i] = grounded;
      prevVyRef.current[i] = m.vel.y;
      m.grounded = grounded;

      if (m.ledgeState === 'none') {
        if (runtimeRef.movingPlatforms.size > 0) {
          applyMovingPlatformCarry(b, m.pos, grounded);
        }
        checkCrumbleStep(m.pos, grounded);
      }

      coyoteRef.current[i] = grounded ? PHYSICS.COYOTE_TIME : Math.max(0, coyoteRef.current[i] - dt);

      speedGlideTimerRef.current[i] = Math.max(0, speedGlideTimerRef.current[i] - dt);
    }

    const activeSiblings = _siblingsPool.slice(0, n);
    const gp = getGamepadState();
    if (consumeTouchJumpEdge() && !aiChaseFrozen && !onlineChaserGated) {
      jumpBufRef.current[leadIdx] = PHYSICS.JUMP_BUFFER_TIME + PHYSICS.DT;
    }
    const userWinchInput =
      keys.has('KeyF') ||
      rmbHeldRef.current ||
      keys.has('ShiftLeft') ||
      keys.has('KeyE') ||
      gp.winchHeld ||
      touchState.winchHeld;

    for (let i = 0; i < n; i++) {
      const m = runtimeRef.party[i];
      const b = bodyRefs.current[i]!;

      // AI Chase Mode: Slot 1 is driven by real Platform-NavGraph A* Parkour ChaserAIController!
      if (isAiChase && i === 1) {
        const runnerM = runtimeRef.party[0];
        const aiOut = chaserAI.update({
          runnerPos: runnerM.pos,
          runnerVel: runnerM.vel,
          cameraForwardXZ: { x: _forward.x, z: _forward.z },
          obstacles: runtimeRef.obstaclePosts.values(),
          frozen: aiChaseFrozen,
          dt,
        });
        const prevSpd = prevHorizSpdRef.current[1];
        const nextSpd = Math.hypot(aiOut.vel.x, aiOut.vel.z);
        m.horizAccel = THREE.MathUtils.lerp(m.horizAccel, (nextSpd - prevSpd) / Math.max(dt, 0.008), 1 - Math.exp(-12 * dt));
        prevHorizSpdRef.current[1] = nextSpd;
        let aiDYaw = aiOut.yaw - prevYawRef.current[1];
        while (aiDYaw > Math.PI) aiDYaw -= Math.PI * 2;
        while (aiDYaw < -Math.PI) aiDYaw += Math.PI * 2;
        m.turnRate = THREE.MathUtils.lerp(m.turnRate, aiDYaw / Math.max(dt, 0.008), 1 - Math.exp(-10 * dt));
        prevYawRef.current[1] = aiOut.yaw;

        m.pos.copy(aiOut.pos);
        m.vel.copy(aiOut.vel);
        m.yaw = aiOut.yaw;
        m.grounded = aiOut.grounded;
        m.anim = aiOut.anim;
        m.landImpactTimer = aiOut.landImpactTimer;
        m.jumpLaunchTimer = aiOut.jumpLaunchTimer;
        m.dangling = false;
        m.bracing = false;
        m.ledgeState = 'none';
        b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);

        if (aiOut.justLanded) {
          const zNow = getZoneForAltitude(Math.max(0, m.pos.y));
          runtimeRef.dustQueue.push({
            x: m.pos.x,
            y: m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET,
            z: m.pos.z,
            intensity: 0.65,
            isGrass: zNow === 'tundra' || zNow === 'aqueduct',
          });
        }
        continue;
      }

      // Remote human peer driven by Adaptive Jitter Buffer + Dead Reckoning + Exponential Smoothing!
      if (isOnlineRoom && i !== leadIdx) {
        const hasPose = remoteSmoother.samplePeer(
          i,
          nowPerf,
          dt,
          runtimeRef.network.jitterMs,
          _smoothedRemotePose,
          REMOTE_POSE_STALE_MS
        );
        if (!hasPose || _smoothedRemotePose.stale) {
          _chainInputsPool[i].stale = true;
          m.vel.set(0, 0, 0);
          m.bracing = false;
          m.grounded = false;
          m.anim = 'idle';
          continue;
        }
        _chainInputsPool[i].stale = false;
        m.pos.set(_smoothedRemotePose.x, _smoothedRemotePose.y, _smoothedRemotePose.z);
        m.vel.set(_smoothedRemotePose.vx, _smoothedRemotePose.vy, _smoothedRemotePose.vz);

        const remSpd = Math.hypot(m.vel.x, m.vel.z);
        const remAccel = (remSpd - prevHorizSpdRef.current[i]) / Math.max(dt, 0.008);
        m.horizAccel = THREE.MathUtils.lerp(m.horizAccel, remAccel, 1 - Math.exp(-12 * dt));
        prevHorizSpdRef.current[i] = remSpd;

        let remDYaw = _smoothedRemotePose.yaw - prevYawRef.current[i];
        while (remDYaw > Math.PI) remDYaw -= Math.PI * 2;
        while (remDYaw < -Math.PI) remDYaw += Math.PI * 2;
        m.turnRate = THREE.MathUtils.lerp(m.turnRate, remDYaw / Math.max(dt, 0.008), 1 - Math.exp(-10 * dt));
        m.yaw = _smoothedRemotePose.yaw;
        prevYawRef.current[i] = _smoothedRemotePose.yaw;

        m.grounded = _smoothedRemotePose.grounded;
        m.bracing = _smoothedRemotePose.bracing;
        m.anim = _smoothedRemotePose.animState;
        const pull = remotePullsRef.current.get(i);
        if (pull?.event.active && nowPerf - pull.receivedAt <= WINCH_TTL_MS) {
          _wantWinchArr[i] = true;
          _chainInputsPool[i].winchTarget = pull.event.targetSlot;
        }
        b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
        continue;
      }

      let speedScale = 1.0;
      _wish.set(0, 0, 0);

      if (i === leadIdx) {
        if (aiChaseFrozen || onlineChaserGated) {
          jumpBufRef.current[i] = 0;
          _wantWinchArr[i] = false;
        } else {
          const kbX = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
          const kbZ = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
          const inX = kbX + gp.moveX + touchState.moveX;
          const inZ = kbZ + gp.moveZ + touchState.moveZ;
          const rawMag = Math.hypot(inX, inZ);
          if (rawMag > 1e-3) {
            const clampedMag = Math.min(1, rawMag);
            _wish
              .addScaledVector(_right, inX / rawMag)
              .addScaledVector(_forward, inZ / rawMag);
            if (_wish.lengthSq() > 1e-4) {
              _wish.normalize();
              m.yaw = Math.atan2(_wish.x, _wish.z);
            }
            speedScale = clampedMag;
          }
          _wantWinchArr[i] = isChaseMode ? false : userWinchInput;
        }
      } else if (i === localP2Idx) {
        const inX = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
        const inZ = (keys.has('ArrowUp') ? 1 : 0) - (keys.has('ArrowDown') ? 1 : 0);
        _wish.addScaledVector(_right, inX).addScaledVector(_forward, inZ);
        if (_wish.lengthSq() > 1e-4) {
          _wish.normalize();
          m.yaw = Math.atan2(_wish.x, _wish.z);
        }
        _wantWinchArr[i] = keys.has('ControlRight');
      } else {
        const targetLeaderIdx = i > leadIdx ? i - 1 : i + 1;
        const leader = runtimeRef.party[targetLeaderIdx];
        const toLX = leader.pos.x - m.pos.x;
        const toLZ = leader.pos.z - m.pos.z;
        const len = Math.hypot(toLX, toLZ) || 1;
        const gNear = probeAheadAtDist(m.pos, toLX / len, toLZ / len, 0.72, b);
        const gMid = probeAheadAtDist(m.pos, toLX / len, toLZ / len, 1.4, b);

        const neighborDangling =
          (i > 0 && runtimeRef.party[i - 1].dangling) ||
          (i < n - 1 && runtimeRef.party[i + 1].dangling);

        const aiOut = aiControllers[i].update({
          selfIndex: i,
          leaderPos: leader.pos,
          leaderVel: leader.vel,
          leaderGrounded: leader.grounded,
          leaderJustJumped: _justJumped[targetLeaderIdx],
          selfPos: m.pos,
          selfVel: m.vel,
          selfGrounded: m.grounded,
          groundNearAhead: gNear,
          groundMidAhead: gMid,
          anyNeighborDangling: neighborDangling,
          siblings: activeSiblings,
          obstacles: runtimeRef.obstaclePosts.values(),
          dt,
        });

        _wish.set(aiOut.moveDirX, 0, aiOut.moveDirZ);
        speedScale = aiOut.speedScale;
        _wantWinchArr[i] = aiOut.wantWinch;

        if (_wish.lengthSq() > 1e-4 && speedScale > 0.05) {
          m.yaw = Math.atan2(_wish.x, _wish.z);
        }
        if (aiOut.wantJump) {
          jumpBufRef.current[i] = PHYSICS.JUMP_BUFFER_TIME + PHYSICS.DT;
        }
      }

      // A rescue can finish a ledge climb, but only for the teammate on
      // the other end of the actively winched segment.
      const rescuer = i > 0 && runtimeRef.segments[i - 1].winchingBy === i - 1
        ? i - 1
        : i + 1 < n && runtimeRef.segments[i].winchingBy === i + 1 ? i + 1 : null;
      // ==================== LEDGE HANG & 2-PHASE MANTLE (WITH SHAPECAST CLEARANCE!) ====================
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
          const leadStickUp = gp.moveZ > 0.45 || touchState.moveZ > 0.45;
          const leadStickDown = gp.moveZ < -0.55 || touchState.moveZ < -0.55;
          const leadAnalogShimmy = gp.moveX + touchState.moveX;
          const wantClimb = isLead
            ? keys.has('KeyW') ||
              keys.has('Space') ||
              gp.jumpHeld ||
              touchState.jumpHeld ||
              leadStickUp ||
              jumpBufRef.current[i] > 0
            : isP2
              ? keys.has('ArrowUp') || keys.has('Enter') || jumpBufRef.current[i] > 0
              : true;
          const wantDrop = isLead
            ? keys.has('KeyS') || keys.has('ControlLeft') || keys.has('ControlRight') || leadStickDown
            : isP2
              ? keys.has('ArrowDown')
              : false;
          const kbShimmy = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
          const shimmyInput = isLead
            ? kbShimmy !== 0
              ? kbShimmy
              : leadAnalogShimmy > 0.35
                ? 1
                : leadAnalogShimmy < -0.35
                  ? -1
                  : 0
            : isP2
              ? (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0)
              : 0;

          if (wantDrop) {
            m.ledgeState = 'none';
            ledgeInfoRef.current[i] = null;
            ledgeCooldownRef.current[i] = 0.36;
            m.vel.set(info.wallNormal.x * 1.4, -2.2, info.wallNormal.z * 1.4);
          } else if (wantClimb || rescuer !== null) {
            // Re-validate final mantle landing spot with Capsule ShapeCast before starting climb!
            findSafeClearancePosition(
              rapier,
              world,
              info.mantleTargetPos.x,
              info.mantleTargetPos.y,
              info.mantleTargetPos.z,
              b,
              _safePosTmp
            );
            info.mantleTargetPos.copy(_safePosTmp);
            m.ledgeState = 'mantle';
            m.mantleProgress = 0;
            mantleDurationRef.current[i] =
              info.relHeight <= 1.35 ? PHYSICS.MANTLE_FAST_DURATION : PHYSICS.MANTLE_HIGH_DURATION;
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
          const dur = Math.max(0.16, mantleDurationRef.current[i]);
          m.mantleProgress = Math.min(1, m.mantleProgress + dt / dur);
          const p = m.mantleProgress;
          const startP = mantleStartRef.current[i];
          const destP = info.mantleTargetPos;
          const lipTopX = THREE.MathUtils.lerp(startP.x, destP.x, 0.28);
          const lipTopZ = THREE.MathUtils.lerp(startP.z, destP.z, 0.28);
          const lipTopY = destP.y + 0.07;

          // Snappy cubic ease-out climb curve (0.19s–0.25s total) -> zero robotic pause!
          if (p < 0.54) {
            const u = p / 0.54;
            const e = 1 - (1 - u) * (1 - u) * (1 - u);
            m.pos.set(
              THREE.MathUtils.lerp(startP.x, lipTopX, e),
              THREE.MathUtils.lerp(startP.y, lipTopY, e),
              THREE.MathUtils.lerp(startP.z, lipTopZ, e)
            );
          } else {
            const u = (p - 0.54) / 0.46;
            const e = 1 - (1 - u) * (1 - u);
            m.pos.set(
              THREE.MathUtils.lerp(lipTopX, destP.x, e),
              THREE.MathUtils.lerp(lipTopY, destP.y, e),
              THREE.MathUtils.lerp(lipTopZ, destP.z, e)
            );
          }

          m.yaw = info.facingYaw;
          m.vel.set(0, 0, 0);
          b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);

          // Early Mantle Jump Cancel (>=60% progress): press or buffer Space to vault straight into the next jump!
          const isLead = i === leadIdx;
          const isP2 = i === localP2Idx;
          const wantJumpCancel =
            p >= PHYSICS.MANTLE_CANCEL_PROGRESS && (isLead || isP2) && jumpBufRef.current[i] > 0;

          if (wantJumpCancel) {
            const launchX = THREE.MathUtils.lerp(m.pos.x, destP.x, 0.65);
            const launchY = Math.max(m.pos.y, destP.y);
            const launchZ = THREE.MathUtils.lerp(m.pos.z, destP.z, 0.65);
            if (hasCapsuleClearance(rapier, world, launchX, launchY, launchZ, b)) {
              m.pos.set(launchX, launchY, launchZ);
            } else if (findSafeClearancePosition(rapier, world, destP.x, destP.y, destP.z, b, _safePosTmp)) {
              m.pos.copy(_safePosTmp);
            }
            b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);

            const hasDir = _wish.lengthSq() > 1e-4;
            const fwdX = hasDir ? _wish.x : -info.wallNormal.x;
            const fwdZ = hasDir ? _wish.z : -info.wallNormal.z;
            const carrySpd = PHYSICS.RUN_SPEED * 0.96;
            m.vel.set(fwdX * carrySpd, PHYSICS.JUMP_VELOCITY * 0.98, fwdZ * carrySpd);
            m.ledgeState = 'none';
            m.grounded = false;
            m.mantleProgress = 0;
            m.landImpactTimer = 0;
            m.jumpLaunchTimer = 0.12;
            coyoteRef.current[i] = 0;
            jumpBufRef.current[i] = 0;
            jumpCutRef.current[i] = 0;
            detachRef.current[i] = PHYSICS.DETACH_WINDOW;
            ledgeInfoRef.current[i] = null;
            ledgeCooldownRef.current[i] = 0.2;
            _justJumped[i] = true;
            if (isLead) soundEngine.playJump();
            continue;
          }

          if (p >= 1) {
            // Final ShapeCast anti-clipping guarantee on landing!
            if (!hasCapsuleClearance(rapier, world, m.pos.x, m.pos.y, m.pos.z, b)) {
              findSafeClearancePosition(rapier, world, m.pos.x, m.pos.y, m.pos.z, b, _safePosTmp);
              m.pos.copy(_safePosTmp);
              b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
            }
            // Carry smooth forward momentum into run instead of dead-stopping at 0!
            const hasDir = _wish.lengthSq() > 1e-4;
            const carryX = hasDir ? _wish.x : -info.wallNormal.x;
            const carryZ = hasDir ? _wish.z : -info.wallNormal.z;
            const carrySpd = PHYSICS.RUN_SPEED * (hasDir ? PHYSICS.MANTLE_EXIT_CARRY_SPEED : 0.34);
            m.vel.set(carryX * carrySpd, 0, carryZ * carrySpd);

            m.ledgeState = 'none';
            m.grounded = true;
            m.mantleProgress = 0;
            coyoteRef.current[i] = PHYSICS.COYOTE_TIME;
            ledgeInfoRef.current[i] = null;
            ledgeCooldownRef.current[i] = 0.16;
            const zoneNow = getZoneForAltitude(Math.max(0, m.pos.y));
            runtimeRef.dustQueue.push({
              x: m.pos.x,
              y: m.pos.y - PHYSICS.PLAYER_FOOT_OFFSET,
              z: m.pos.z,
              intensity: 0.36,
              isGrass: zoneNow === 'tundra' || zoneNow === 'aqueduct',
            });
          }
          continue;
        }
      }

      const inUp = isInUpdraft(m.pos);
      const onBoostRamp = sampleBoostRamp(m.pos, PHYSICS.PLAYER_FOOT_OFFSET, _boostSample);
      if (onBoostRamp && _boostSample.isSkySlide) {
        speedGlideTimerRef.current[i] = Math.max(speedGlideTimerRef.current[i], 0.45);
        if (i === leadIdx) runtimeRef.fovKick = Math.max(runtimeRef.fovKick, 3.4);
      }
      m.inUpdraft = inUp;
      m.inSpeedGlide = speedGlideTimerRef.current[i] > 0 || (onBoostRamp && Boolean(_boostSample.isSkySlide));
      const gNorm = groundNormalsRef.current[i];

      // Pure Single-Jump Takeoff (zero double jump: crisp ground/coyote jump + buffered bunny-hop!)
      if (m.grounded && checkBouncePad(m.pos, m.vel, nowSec)) {
        coyoteRef.current[i] = jumpBufRef.current[i] = 0;
        detachRef.current[i] = PHYSICS.DETACH_WINDOW;
        m.jumpLaunchTimer = 0.12;
        m.grounded = false;
        _justJumped[i] = true;
        if (i === leadIdx) soundEngine.playBounce();
      } else if (jumpBufRef.current[i] > 0 && coyoteRef.current[i] > 0) {
        const boostRunSpeed = PHYSICS.RUN_SPEED * speedScale * (onBoostRamp ? _boostSample.speedMult : 1.0);
        const boostJumpVy = PHYSICS.JUMP_VELOCITY + (onBoostRamp ? _boostSample.launchBonusVy : 0);
        const jv = computeSlopeJumpVelocity(
          m.vel.x,
          m.vel.y,
          m.vel.z,
          _wish.x,
          _wish.z,
          boostRunSpeed,
          gNorm.x,
          gNorm.y,
          gNorm.z,
          boostJumpVy
        );
        m.vel.set(jv.x, jv.y, jv.z);
        m.grounded = false;
        m.landImpactTimer = 0;
        m.jumpLaunchTimer = 0.12;
        coyoteRef.current[i] = 0;
        jumpBufRef.current[i] = 0;
        detachRef.current[i] = PHYSICS.DETACH_WINDOW;
        jumpCutRef.current[i] = -1;
        _justJumped[i] = true;
        if (onBoostRamp && _boostSample.isSkySlide) {
          speedGlideTimerRef.current[i] = Math.max(speedGlideTimerRef.current[i], 0.95);
          if (i === leadIdx) runtimeRef.fovKick = Math.max(runtimeRef.fovKick, 4.8);
        }
        if (i === leadIdx) soundEngine.playJump();
      }

      const isBracingGround = m.grounded && _wantWinchArr[i] && n > 1;
      const effectiveSpeed =
        PHYSICS.RUN_SPEED *
        speedScale *
        (isBracingGround ? PHYSICS.BRACED_SPEED_MULT : onBoostRamp ? _boostSample.speedMult : 1.0);
      const hasInput = _wish.lengthSq() > 1e-4 && effectiveSpeed > 0.01;
      const onSlope =
        m.grounded && detachRef.current[i] <= 0 && groundSlopeDegRef.current[i] <= PHYSICS.MAX_CLIMB_SLOPE_DEG;

      if (onSlope) {
        if (hasInput) {
          const proj = projectVelocityOntoSlope(_wish.x, _wish.z, effectiveSpeed, gNorm.x, gNorm.y, gNorm.z);
          const curHSpdOnSlope = Math.hypot(m.vel.x, m.vel.z);
          const groundAlignDot =
            curHSpdOnSlope > 1.0 ? (m.vel.x * _wish.x + m.vel.z * _wish.z) / curHSpdOnSlope : 1.0;
          const isSharpGroundPivot = groundAlignDot < 0.45;
          const rate = isBracingGround
            ? PHYSICS.BRACED_GROUND_DECEL
            : onBoostRamp
              ? PHYSICS.GROUND_ACCEL * 1.45
              : isSharpGroundPivot
                ? PHYSICS.GROUND_ACCEL * 1.32
                : PHYSICS.GROUND_ACCEL;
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
          if (proj.slopeVy < -0.15) m.vel.y -= 0.65;
          trySmoothAutostep(b, m.pos, _wish.x, _wish.z, dt);
        } else {
          m.vel.multiplyScalar(groundBrakeFactor(m.vel.length(), isBracingGround));
        }
      } else {
        steerAir(m.vel, _wish.x, _wish.z, PHYSICS.RUN_SPEED * speedScale, _justJumped[i], m.inSpeedGlide);
      }

      const inCW = sampleCrosswind(m.pos, _windVec);
      m.inCrosswind = inCW;
      if (inCW) {
        const cwScale = isBracingGround ? 0.35 : 1.0;
        m.vel.x += _windVec.x * dt * cwScale;
        m.vel.z += _windVec.z * dt * cwScale;
      }

      const holdingJump =
        i === leadIdx
          ? keys.has('Space') || gp.jumpHeld || touchState.jumpHeld
          : i === localP2Idx
            ? keys.has('Enter') || keys.has('ShiftRight') || keys.has('Numpad0')
            : true;

      if (inUp) {
        const diff = PHYSICS.UPDRAFT_TARGET_VY - m.vel.y;
        m.vel.y += Math.sign(diff) * Math.min(Math.abs(diff), PHYSICS.UPDRAFT_ACCEL * dt);
      } else if (!m.grounded || detachRef.current[i] > 0) {
        // -1 arms a normal jump. A release, including a tap between two ticks,
        // starts a single four-step cut. Bounce pads never arm this state.
        if (!holdingJump && jumpCutRef.current[i] === -1) jumpCutRef.current[i] = PHYSICS.CUT_TICKS;
        const cutting = jumpCutRef.current[i] > 0;
        m.vel.y = stepVertical(m.vel.y, holdingJump, cutting);
        if (cutting) jumpCutRef.current[i]--;
      }

      // Tier 1: Airborne Rim Forgiveness (`0.02m .. 0.46m` below top rim) -> glides onto pillar/island lip without bonking!
      if (!m.grounded && !inUp && detachRef.current[i] <= 0 && rimStepCooldownRef.current[i] <= 0 && m.vel.y <= 0) {
        const hSpd = Math.hypot(m.vel.x, m.vel.z);
        if (_wish.lengthSq() > 0.04 || hSpd > 1.2) {
          const rx = _wish.lengthSq() > 0.04 ? _wish.x : m.vel.x;
          const rz = _wish.lengthSq() > 0.04 ? _wish.z : m.vel.z;
          const rim = detectRimStepUp(rapier, world, b, m.pos, rx, rz);
          if (rim) {
            m.pos.set(rim.targetX, rim.targetY, rim.targetZ);
            b.setTranslation({ x: rim.targetX, y: rim.targetY, z: rim.targetZ }, true);
            m.vel.y = 0;
            ledgeCooldownRef.current[i] = 0.14;
            m.grounded = true;
            coyoteRef.current[i] = PHYSICS.COYOTE_TIME;
            rimStepCooldownRef.current[i] = 0.14;
            continue;
          }
        }
      }

      // Tier 2: Cylindrical-Friendly Auto-Mantle / Ledge Grab (`0.42m .. 2.38m` -> ZERO dead zone with Rim Forgiveness!)
      if (!m.grounded && ledgeCooldownRef.current[i] <= 0 && detachRef.current[i] <= 0.04 && !inUp) {
        const beingHoistedNearEdge = m.dangling || rescuer !== null;
        if (m.vel.y <= 0.5 || beingHoistedNearEdge) {
          let px = _wish.lengthSq() > 0.04 ? _wish.x : Math.hypot(m.vel.x, m.vel.z) > 1.0 ? m.vel.x : Math.sin(m.yaw);
          let pz = _wish.lengthSq() > 0.04 ? _wish.z : Math.hypot(m.vel.x, m.vel.z) > 1.0 ? m.vel.z : Math.cos(m.yaw);
          if (rescuer !== null || (beingHoistedNearEdge && i !== leadIdx)) {
            const leadPos = runtimeRef.party[rescuer ?? leadIdx].pos;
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
            const wantAutoMantle =
              (i !== leadIdx && i !== localP2Idx) ||
              beingHoistedNearEdge ||
              _wish.lengthSq() > 0.06 ||
              holdingJump ||
              jumpBufRef.current[i] > 0;
            if (wantAutoMantle) {
              m.ledgeState = 'mantle';
              m.mantleProgress = 0;
              mantleDurationRef.current[i] =
                found.relHeight <= 1.35 ? PHYSICS.MANTLE_FAST_DURATION : PHYSICS.MANTLE_HIGH_DURATION;
              mantleStartRef.current[i].copy(m.pos);
              jumpBufRef.current[i] = 0;
              if (i === leadIdx) soundEngine.playJump();
            } else {
              m.ledgeState = 'hang';
              m.pos.copy(found.hangPos);
              b.setTranslation({ x: m.pos.x, y: m.pos.y, z: m.pos.z }, true);
            }
          }
        }
      }
    }

    // 3. Pairwise soft body anti-overlap separation (100% SKIPPED in Solo & Chase modes!)
    if (n > 1 && !runtimeRef.chainDisabled) {
      const minBodyDist = PHYSICS.PLAYER_RADIUS * 2.25;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          if (_chainInputsPool[i].stale || _chainInputsPool[j].stale) continue;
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
    }

    // 4. Multi-Link Iterative PartyChain Constraint (100% SKIPPED in Solo mode & paused during reset grace window!)
    let maxDist = 0;
    let maxTens = 0;
    let minEffLen: number = PHYSICS.CHAIN_MAX_LENGTH;
    let anyDang = false;
    let actWinch = false;
    let hoistBy: number | null = null;
    const graceActive = nowPerf < runtimeRef.chainGraceUntilMs;

    let localTarget = -1;
    if (n > 1 && !runtimeRef.chainDisabled) {
      const leader = runtimeRef.party[leadIdx];
      if (!graceActive && isOnlineRoom && _wantWinchArr[leadIdx] && leader.grounded) {
        // Select one neighboring rescue, preferring the lower dangling player.
        // No flat-ground pull and no network-supplied impulses.
        for (const i of [leadIdx - 1, leadIdx + 1]) {
          if (i < 0 || i >= n || _chainInputsPool[i].stale) continue;
          const candidate = runtimeRef.party[i];
          const continuing = runtimeRef.segments[Math.min(i, leadIdx)].winchingBy === leadIdx;
          if (candidate.grounded || candidate.pos.y >= leader.pos.y + (continuing ? 0.45 : -0.55)) continue;
          if (localTarget < 0 || candidate.pos.y < runtimeRef.party[localTarget].pos.y) localTarget = i;
        }
        _chainInputsPool[leadIdx].winchTarget = localTarget;
      }
      const rttMs = isOnlineRoom ? runtimeRef.network.rttMs : null;
      const slackDeadzoneM = isOnlineRoom && !graceActive ? computeChainSlackDeadzone(rttMs) : 0;
      const localPos = leader.pos;
      const localGrounded = leader.grounded;
      for (let i = 0; i < n; i++) {
        const m = runtimeRef.party[i];
        _chainInputsPool[i].grounded = m.grounded;
        _chainInputsPool[i].contactNormal = groundNormalsRef.current[i];
        _chainInputsPool[i].wantWinch = graceActive ? false : _wantWinchArr[i];

        if (isOnlineRoom && i !== leadIdx && slackDeadzoneM > 0 && !_chainInputsPool[i].stale) {
          const segIdx = Math.min(i, leadIdx);
          const adjacent = Math.abs(i - leadIdx) === 1;
          const segWinching = adjacent && runtimeRef.segments[segIdx]?.winchingBy !== null;
          const eitherWinching = _wantWinchArr[leadIdx] || _wantWinchArr[i] || segWinching;
          const eitherDangling =
            (!m.grounded && localGrounded && m.pos.y < localPos.y - 0.85) ||
            (!localGrounded && m.grounded && localPos.y < m.pos.y - 0.85);
          if (!eitherWinching && !eitherDangling) {
            applyChainSlackDeadzoneToRemotePos(
              localPos,
              m.pos,
              _chainInputPosPool[i],
              PHYSICS.CHAIN_REST_LENGTH,
              slackDeadzoneM
            );
          } else {
            _chainInputPosPool[i].copy(m.pos);
          }
        } else {
          _chainInputPosPool[i].copy(m.pos);
        }
      }
      const host = hostChainRef.current;
      const fromHost = host && nowPerf - host.receivedAt <= WINCH_TTL_MS ? host.snapshot.segments : [];
      const chainRes = solvePartyChainConstraints(
        _chainInputsPool.slice(0, n),
        runtimeRef.segments,
        dt,
        isOnlineRoom && store.roomMode !== 'host' ? fromHost : undefined,
        graceActive
      );
      maxDist = chainRes.maxDistance;
      if (isOnlineRoom && slackDeadzoneM > 0) {
        let visualMaxDist = 0;
        for (let s = 0; s < n - 1; s++) {
          if (_chainInputsPool[s].stale || _chainInputsPool[s + 1].stale) continue;
          const dReal = runtimeRef.party[s].pos.distanceTo(runtimeRef.party[s + 1].pos);
          runtimeRef.segments[s].distance = dReal;
          if (dReal > visualMaxDist) visualMaxDist = dReal;
        }
        maxDist = visualMaxDist;
      }
      maxTens = chainRes.maxTension;
      minEffLen = chainRes.minEffectiveLength;
      anyDang = chainRes.anyDangling;
      actWinch = chainRes.activeWinching;
      hoistBy = chainRes.hoistingBy;
      if (graceActive) chainDamper.reset();

      for (let i = 0; i < n; i++) {
        const m = runtimeRef.party[i];
        const b = bodyRefs.current[i]!;
        if (isOnlineRoom && i !== leadIdx) {
          // Remote peers remain authoritative over their own pose; still mirror dangling flag for UI
          m.dangling = chainRes.danglingFlags[i];
          continue;
        }
        if (m.ledgeState === 'none') {
          const dv = chainRes.deltaVels[i];
          if (isOnlineRoom && i === leadIdx) {
            chainDamper.filterLocalDeltaVel(dv, {
              rttMs,
              dt,
              localGrounded: m.grounded,
              maxTension: chainRes.maxTension,
              activeWinching: chainRes.activeWinching,
              anyDangling: chainRes.anyDangling,
            });
          }
          // Wall-normal anti-penetration guard: never let chain tension slam a player sideways into a pillar/wall!
          const dvH = Math.hypot(dv.x, dv.z);
          if (dvH > 0.05) {
            const wRay = getScratchRay(m.pos.x, m.pos.y - 0.1, m.pos.z, dv.x / dvH, 0, dv.z / dvH);
            const wHit = world.castRayAndGetNormal(
              wRay,
              PHYSICS.PLAYER_RADIUS + 0.14,
              true,
              undefined,
              undefined,
              undefined,
              b,
              filterNonPartySolid
            );
            if (wHit && wHit.normal && wHit.normal.y < 0.45) {
              const into = dv.x * wHit.normal.x + dv.z * wHit.normal.z;
              if (into < 0) {
                dv.x -= wHit.normal.x * into;
                dv.z -= wHit.normal.z * into;
              }
            }
          }
          m.vel.add(dv);
          const fix = chainRes.posFixes[i];
          if (fix) {
            if (isOnlineRoom && i === leadIdx) {
              chainDamper.clampLocalPosFix(m.pos, fix, {
                rttMs,
                localGrounded: m.grounded,
                activeWinching: chainRes.activeWinching,
                anyDangling: chainRes.anyDangling,
              });
            }
            if (hasFullCapsuleClearance(rapier, world, fix.x, fix.y, fix.z, b)) {
              b.setTranslation({ x: fix.x, y: fix.y, z: fix.z }, true);
              m.pos.copy(fix);
            } else if (findSafeClearancePosition(rapier, world, fix.x, fix.y, fix.z, b, _safePosTmp)) {
              b.setTranslation({ x: _safePosTmp.x, y: _safePosTmp.y, z: _safePosTmp.z }, true);
              m.pos.copy(_safePosTmp);
            }
          }
        }
        m.dangling = m.ledgeState === 'none' && chainRes.danglingFlags[i];
        m.bracing = m.ledgeState === 'none' && chainRes.bracingFlags[i];
      }
    } else {
      chainDamper.reset();
      runtimeRef.party[0].dangling = false;
      runtimeRef.party[0].bracing = false;
    }

    let allBelowVoid = true;
    let anyDeepFall = false;
    let anyLedgeHang = false;
    let anyUpdraft = false;
    let maxPartyY = -999;

    for (let i = 0; i < n; i++) {
      const m = runtimeRef.party[i];
      const b = bodyRefs.current[i]!;
      const isRemotePeer = (isOnlineRoom && i !== leadIdx) || (isAiChase && i === 1);
      if (isRemotePeer) {
        b.setLinvel({ x: 0, y: 0, z: 0 }, true);
        if (isOnlineRoom && i !== leadIdx && _chainInputsPool[i].stale) continue;
      } else {
        // Hard velocity safety clamp prevents any low-FPS/background-tab chain impulse spike while allowing Wind Cannons, Boost Rings & Launch Pads!
        const maxVyCap = m.inUpdraft || m.inSpeedGlide ? 26.0 : PHYSICS.BOUNCE_VELOCITY * 1.06;
        const maxHCap = m.inUpdraft || m.inSpeedGlide ? 26.5 : 16.5;
        m.vel.y = THREE.MathUtils.clamp(m.vel.y, PHYSICS.MAX_FALL_SPEED, maxVyCap);
        const hMag = Math.hypot(m.vel.x, m.vel.z);
        if (hMag > maxHCap) {
          const s = maxHCap / hMag;
          m.vel.x *= s;
          m.vel.z *= s;
        }
        b.setLinvel(m.vel, true);
      }

      if (m.ledgeState === 'hang') anyLedgeHang = true;
      if (m.inUpdraft) anyUpdraft = true;

      if (!isRemotePeer) {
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
      }

      if (m.pos.y >= PHYSICS.VOID_RESET_Y) allBelowVoid = false;
      if (m.pos.y < -32) anyDeepFall = true;
      if (m.pos.y > maxPartyY) maxPartyY = m.pos.y;
    }

    // Broadcast local player pose, pull rescue & (for host) chain snapshot over WebSocket when online
    if (isOnlineRoom) {
      const localM = runtimeRef.party[leadIdx];
      networkTransport.sendPlayerSnapshot({
        id: leadIdx,
        tick: runtimeRef.tick,
        position: { x: localM.pos.x, y: localM.pos.y, z: localM.pos.z },
        velocity: { x: localM.vel.x, y: localM.vel.y, z: localM.vel.z },
        yaw: localM.yaw,
        grounded: localM.grounded,
        bracing: localM.bracing,
        animState: localM.anim,
      });

      if (!isOnlineChase && store.roomMode !== 'host' && (localTarget >= 0 || lastPullTargetRef.current >= 0)) {
        const targetSlot = localTarget >= 0 ? localTarget : lastPullTargetRef.current;
        networkTransport.sendPullEvent({
          tick: runtimeRef.tick,
          fromSlot: leadIdx,
          targetSlot,
          active: localTarget >= 0,
          effectiveLength: runtimeRef.segments[Math.min(leadIdx, targetSlot)].effectiveLength,
          anchorPos: { x: localM.pos.x, y: localM.pos.y, z: localM.pos.z },
        });
      }
      lastPullTargetRef.current = isOnlineChase ? -1 : localTarget;

      if (!isOnlineChase && store.roomMode === 'host' && n > 1) {
        networkTransport.sendChainSnapshot({
          tick: runtimeRef.tick,
          partySize: n,
          maxTension: maxTens,
          segments: runtimeRef.segments.slice(0, n - 1).map((seg) => ({
            fromId: seg.fromId,
            toId: seg.toId,
            distance: seg.distance,
            effectiveLength: seg.effectiveLength,
            tension: seg.tension,
            winchingBy: seg.winchingBy,
          })),
        });
      }
    }

    // ==================== CHASE MODE TELEMETRY, PROXIMITY ALERT & CAPTURE CHECK ====================
    if (isChaseMode) {
      const runnerSlot = isOnlineChase ? (activeSession?.runnerSlot ?? 0) : 0;
      const runnerM = runtimeRef.party[runnerSlot];
      let nearestChaser = runtimeRef.party[runnerSlot === 0 ? 1 : 0];
      let minChaserDist = Infinity;
      for (let i = 0; i < n; i++) {
        if (i === runnerSlot) continue;
        const d = runnerM.pos.distanceTo(runtimeRef.party[i].pos);
        if (d < minChaserDist) {
          minChaserDist = d;
          nearestChaser = runtimeRef.party[i];
        }
      }
      if (!Number.isFinite(minChaserDist)) minChaserDist = 0;
      const rAlt = Math.max(0, runnerM.pos.y - PHYSICS.PLAYER_FOOT_OFFSET);
      const cAlt = Math.max(0, nearestChaser.pos.y - PHYSICS.PLAYER_FOOT_OFFSET);
      const localRole = leadIdx === runnerSlot ? 'runner' : 'chaser';
      const trackFrom = runtimeRef.party[leadIdx].pos;
      const trackTo = localRole === 'runner' ? nearestChaser.pos : runnerM.pos;
      const tx = trackTo.x - trackFrom.x;
      const tz = trackTo.z - trackFrom.z;
      const fwdDot = tx * _forward.x + tz * _forward.z;
      const rightDot = tx * _right.x + tz * _right.z;
      const relAngle = Math.atan2(rightDot, fwdDot);

      runtimeRef.chase.active = true;
      runtimeRef.chase.isOnline = isOnlineChase;
      runtimeRef.chase.localRole = localRole;
      runtimeRef.chase.runnerAltitude = rAlt;
      runtimeRef.chase.chaserAltitude = cAlt;
      runtimeRef.chase.peakRunnerAltitude = Math.max(runtimeRef.chase.peakRunnerAltitude, rAlt);
      runtimeRef.chase.dist3D = minChaserDist;
      runtimeRef.chase.altDelta = rAlt - cAlt;
      runtimeRef.chase.dangerRatio =
        localRole === 'runner' ? THREE.MathUtils.clamp((15.0 - minChaserDist) / 13.5, 0, 1) : 0;
      runtimeRef.chase.threatAngleRad = relAngle;
      runtimeRef.chase.threatVertical = trackTo.y - trackFrom.y > 3.0 ? 1 : trackTo.y - trackFrom.y < -3.0 ? -1 : 0;

      if (localRole === 'runner' && runtimeRef.chase.dangerRatio > 0.14 && !aiChaseFrozen) {
        soundEngine.playChaseHeartbeat(runtimeRef.chase.dangerRatio);
      }

      if (isAiChase) {
        const aiDiag = chaserAI.getDiagnostics();
        runtimeRef.chase.aiStageId = aiDiag.currentStageId;
        runtimeRef.chase.aiPhase = aiDiag.phase;
        runtimeRef.chase.aiPathHops = aiDiag.pathRemainingHops;
        runtimeRef.chase.aiJumps = aiDiag.totalJumpsExecuted;

        // Authoritative single-player AI capture (< 1.35m 3D!)
        if (!aiChaseFrozen && store.aiChaseStatus === 'running' && minChaserDist < 1.35) {
          soundEngine.playCrumbleRumble();
          store.finishAiChase('caught');
          if (isTapTapMode()) {
            const ad = useAdStore.getState();
            ad.recordBandFailure(rAlt);
            ad.offerRevive({ reason: 'chase_caught', dropMeters: 0 });
          }
          return;
        }
      }
    }

    runtimeRef.maxChainDistance = maxDist;
    runtimeRef.chainEffectiveLength = minEffLen;
    runtimeRef.maxChainTension = maxTens;
    runtimeRef.anyDangling = anyDang;
    runtimeRef.anyLedgeHang = anyLedgeHang;
    runtimeRef.activeWinching = actWinch;
    runtimeRef.hoistingBy = hoistBy;
    runtimeRef.focusAltitudeY = Math.max(0, runtimeRef.party[leadIdx].pos.y);

    const lead = runtimeRef.party[leadIdx];
    const leadSpeed = Math.hypot(lead.vel.x, lead.vel.z);
    if (lead.grounded && leadSpeed > 2.4 && !lead.bracing) {
      soundEngine.playFootstep(getZoneForAltitude(Math.max(0, lead.pos.y)));
    }
    if (n > 1 && !runtimeRef.chainDisabled && (maxTens > 0.56 || actWinch)) {
      soundEngine.playChainTension(maxTens, actWinch);
    }
    soundEngine.updateAmbience(Math.max(0, lead.pos.y), leadSpeed + (lead.inCrosswind ? 4.5 : 0), anyUpdraft);

    // The hub checks the submitted pose against the void threshold.
    if (isOnlineRoom && lead.pos.y < PHYSICS.VOID_RESET_Y) return;
    if (isAiChase && lead.pos.y < PHYSICS.VOID_RESET_Y) {
      if (isTapTapMode()) {
        useAdStore.getState().recordBandFailure(tapTapPeakAltRef.current);
      }
      store.triggerReset(false);
      return;
    }
    if (!isOnlineRoom && !isAiChase && (allBelowVoid || anyDeepFall)) {
      if (isTapTapMode()) {
        const peakAlt = tapTapPeakAltRef.current;
        const ad = useAdStore.getState();
        ad.recordBandFailure(peakAlt);
        if (peakAlt >= SOLO_BIG_FALL_THRESHOLD_M) {
          ad.offerRevive({ reason: 'big_fall', dropMeters: peakAlt });
        }
      }
      const spawn = store.casualCheckpoints ? store.activeCheckpointPos : INITIAL_SPAWN;
      teleportParty(spawn, store.casualCheckpoints ? store.activeCheckpointId : 'start');
      const respawnAlt = Math.max(0, spawn[1] - 1.85);
      tapTapPeakAltRef.current = respawnAlt;
      tapTapLastGroundedAltRef.current = respawnAlt;
      store.showToast(
        store.casualCheckpoints
          ? `坠入云海，已返回 ${store.activeCheckpointLabel}`
          : '坠入云海，硬核模式返回 0m 起点'
      );
      return;
    }

    // 10Hz Discrete Telemetry Sync & Checkpoint Detection -> ZERO React re-renders during steady play!
    hudAccumRef.current += dt;
    if (hudAccumRef.current >= 0.1) {
      const stepDt = hudAccumRef.current;
      hudAccumRef.current = 0;

      // TapTap read-only safe-platform / big-fall / 3-fail altitude-band tracker (ZERO jump physics changes!)
      if (!isOnlineRoom && isTapTapMode() && lead.grounded && lead.ledgeState === 'none') {
        const leadFootAlt = Math.max(0, lead.pos.y - PHYSICS.PLAYER_FOOT_OFFSET);
        const ad = useAdStore.getState();
        const peakDrop = tapTapPeakAltRef.current - leadFootAlt;
        if (!isAiChase && peakDrop >= SOLO_BIG_FALL_THRESHOLD_M) {
          ad.recordBandFailure(tapTapPeakAltRef.current);
          ad.offerRevive({ reason: 'big_fall', dropMeters: peakDrop });
          tapTapPeakAltRef.current = leadFootAlt;
          tapTapLastGroundedAltRef.current = leadFootAlt;
        } else {
          if (tapTapLastGroundedAltRef.current - leadFootAlt >= 4.5) {
            ad.recordBandFailure(tapTapLastGroundedAltRef.current);
          }
          if (!ad.reviveOffer && leadFootAlt >= tapTapPeakAltRef.current - 3) {
            ad.recordSafePlatform([lead.pos.x, leadFootAlt + 1.85, lead.pos.z], leadFootAlt);
          }
          tapTapPeakAltRef.current = Math.max(tapTapPeakAltRef.current, leadFootAlt);
          tapTapLastGroundedAltRef.current = leadFootAlt;
          ad.clearBandFailuresIfClimbed(leadFootAlt);
        }
      }

      const highestFootAlt = isChaseMode
        ? Math.max(0, runtimeRef.party[leadIdx].pos.y - PHYSICS.PLAYER_FOOT_OFFSET)
        : Math.max(0, maxPartyY - PHYSICS.PLAYER_FOOT_OFFSET);
      store.syncDiscreteTelemetry({
        altitude: highestFootAlt,
        chainDistance: maxDist,
        chainEffectiveLength: minEffLen,
        chainTension: maxTens,
        anyDangling: anyDang,
        anyLedgeHang,
        activeWinching: actWinch,
        hoistingBy: hoistBy,
        dt: aiChaseFrozen ? 0 : stepDt,
      });

      // The hub awards checkpoints and victory from the party's standing positions.
      if (isOnlineRoom) return;
      const activeCheckpoints = store.endlessMode
        ? extractCheckpoints(getAllStagesForSession(true, store.endlessChunksGenerated))
        : CHECKPOINT_LIST;

      for (let cIdx = 0; cIdx < activeCheckpoints.length; cIdx++) {
        const cp = activeCheckpoints[cIdx];
        if (cp.id === 'start') continue;
        let touched = false;
        const checkCount = isAiChase ? 1 : n;
        for (let i = 0; i < checkCount; i++) {
          const mp = runtimeRef.party[i].pos;
          const footY = mp.y - PHYSICS.PLAYER_FOOT_OFFSET;
          if (Math.hypot(mp.x - cp.spawnPos[0], mp.z - cp.spawnPos[2]) < 5.2 && Math.abs(footY - cp.altitude) < 2.8) {
            touched = true;
            break;
          }
        }
        if (touched) {
          if (cp.id === 'summit') {
            if (isAiChase) {
              soundEngine.playSummitFanfare();
              store.finishAiChase('escaped');
            } else if (!store.summitReached) {
              store.activateCheckpoint(cp.id, cp.spawnPos, cp.label);
              store.markSummit();
              soundEngine.playSummitFanfare();
            }
          } else if ((isAiChase || store.casualCheckpoints) && store.activeCheckpointId !== cp.id) {
            // Falling past a lower checkpoint must not overwrite the runner's save.
            if (isAiChase && (!runtimeRef.party[0].grounded ||
                cp.altitude < (CHECKPOINTS_BY_ID.get(store.activeCheckpointId)?.altitude ?? 0))) continue;
            store.activateCheckpoint(cp.id, cp.spawnPos, cp.label);
            soundEngine.playCheckpointChime();
          }
        }
      }
    }
  };
  useBeforePhysicsStep(stepController);
  useFrame(() => {
    if (isPaused && onlineGame && !gameRunning()) stepController();

    // Unified Native Gamepad API polling (works on Xbox / PlayStation / Steam Input!)
    const gp = pollGamepad(runtimeRef.mouseSensitivity);
    if (!gp.connected) return;
    if (gp.anyActivity) {
      soundEngine.unlock();
      bgmEngine.unlock();
    }

    const s = useGameStore.getState();
    if (gp.pauseJustPressed) {
      safeExitPointerLock();
      soundEngine.playUiClick();
      s.setPauseMenuOpen(!s.pauseMenuOpen);
      return;
    }

    if (s.pauseMenuOpen || (onlineGame && !gameRunning())) return;

    const leadIdx = Math.min(s.activeLeadIndex, s.partySize - 1);
    if (gp.jumpJustPressed) {
      jumpBufRef.current[leadIdx] = PHYSICS.JUMP_BUFFER_TIME + PHYSICS.DT;
    }
    if (gp.resetJustPressed && !isPaused) {
      s.triggerReset(false);
    } else if (gp.r2ResetJustPressed && !onlineGame && gameMode === 'ai_chase' && !isPaused) {
      s.triggerReset(false);
    }
    if (gp.switchLeadJustPressed && !onlineGame && s.gameMode !== 'ai_chase') {
      s.cycleLeadMember();
    }
    if (gp.helpJustPressed) {
      s.revealControlHints();
      s.toggleHelp();
    }
    if (gp.cameraPresetDelta !== 0) {
      const next = getNextCameraPreset(runtimeRef.cameraDistance, gp.cameraPresetDelta);
      s.setCameraDistance(next.distance);
      soundEngine.playUiClick();
      const presetLabel =
        next.key === 'close'
          ? t('hud.cameraClose')
          : next.key === 'wide'
            ? t('hud.cameraWide')
            : t('hud.cameraStandard');
      s.showToast(t('hud.cameraPresetToast', { preset: presetLabel, dist: next.distance.toFixed(1) }));
    }
  });

  const initialSlots = useMemo(() => {
    const startStage = STAGES_BY_ID.get('S01');
    if (startStage) return computePartySpawnPositions(toSpawnSpec(startStage), partySize);
    return Array.from({ length: partySize }, (_, i) => ({
      x: INITIAL_SPAWN[0] + (i - (partySize - 1) * 0.5) * 1.15,
      z: INITIAL_SPAWN[2] + (i % 2) * 0.35,
      minObstacleMargin: 1,
      edgeMargin: 1,
    }));
  }, [partySize]);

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
          position={[
            initialSlots[idx]?.x ?? INITIAL_SPAWN[0],
            PHYSICS.PLAYER_HALF_HEIGHT + PHYSICS.PLAYER_RADIUS + PHYSICS.SPAWN_SAFETY_CLEARANCE,
            initialSlots[idx]?.z ?? INITIAL_SPAWN[2],
          ]}
          lockRotations
          gravityScale={0}
          linearDamping={0}
          colliders={false}
          userData={{ playerId: idx }}
        >
          <CapsuleCollider
            args={[PHYSICS.PLAYER_HALF_HEIGHT, PHYSICS.PLAYER_RADIUS]}
            sensor={(onlineGame && idx !== runtimeRef.activeLeadIndex) || (gameMode === 'ai_chase' && idx === 1)}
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
