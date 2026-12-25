export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export type PlayerId = number; // 0..3 dynamic party index
export type PlayerAnimState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump_start'
  | 'jump_ascend'
  | 'jump_apex'
  | 'fall'
  | 'land'
  | 'ledge_hang'
  | 'ledge_shimmy'
  | 'ledge_mantle'
  | 'dangle'
  | 'brace';

export interface PlayerStateSnapshot {
  id: PlayerId;
  tick: number;
  position: Vec3Tuple;
  velocity: Vec3Tuple;
  yaw: number;
  grounded: boolean;
  bracing: boolean;
  animState: PlayerAnimState;
}

export interface ChainSegmentSnapshot {
  fromId: PlayerId;
  toId: PlayerId;
  distance: number;
  effectiveLength: number;
  tension: number;
  winchingBy: PlayerId | null;
}

export interface ChainStateSnapshot {
  tick: number;
  partySize: number;
  maxTension: number;
  segments: ChainSegmentSnapshot[];
}

export interface LevelEventPacket {
  tick: number;
  type: 'crumble_trigger' | 'checkpoint_activate' | 'summit_reached' | 'respawn' | 'party_resize';
  platformId?: string;
  checkpointId?: string;
  altitude?: number;
  partySize?: number;
}

export interface PullEventPacket {
  tick: number;
  fromSlot: PlayerId;
  targetSlot: PlayerId;
  active: boolean;
  effectiveLength: number;
  anchorPos: Vec3Tuple;
}

export type RoomConnectionStatus = 'offline' | 'connecting' | 'connected' | 'reconnecting' | 'fallback';

export interface RoomNetworkState {
  status: RoomConnectionStatus;
  mode: 'offline' | 'host' | 'client';
  roomId: string | null;
  localSlot: PlayerId;
  hostSlot: PlayerId;
  onlineSlots: PlayerId[];
  onlineCount: number;
  maxPlayers: number;
  fallbackReason: string | null;
}

export type NetworkEnvelope =
  | { kind: 'player'; payload: PlayerStateSnapshot }
  | { kind: 'chain'; payload: ChainStateSnapshot }
  | { kind: 'event'; payload: LevelEventPacket }
  | { kind: 'pull'; payload: PullEventPacket }
  | { kind: 'room'; payload: RoomNetworkState };

export const MAX_ROOM_PLAYERS = 4;
const ROOM_ID_RE = /^[a-z0-9_-]{1,32}$/i;

export function parseRoomIdFromUrl(search?: string): string | null {
  if (typeof window === 'undefined' && search === undefined) return null;
  try {
    const params = new URLSearchParams(search ?? window.location.search);
    const raw = params.get('room');
    if (!raw) return null;
    const cleaned = raw.trim().toLowerCase();
    return ROOM_ID_RE.test(cleaned) ? cleaned : null;
  } catch {
    return null;
  }
}

export function buildRoomWebSocketUrl(roomId: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?room=${encodeURIComponent(roomId)}`;
}

/**
 * Clean transport interface supporting offline loopback AND real Cloudflare Workers + Durable Objects WebSocket sync.
 */
export interface INetworkTransport {
  readonly mode: 'offline' | 'host' | 'client';
  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void;
  sendChainSnapshot(snapshot: ChainStateSnapshot): void;
  sendPullEvent(event: PullEventPacket): void;
  sendLevelEvent(event: LevelEventPacket): void;
  subscribe(handler: (envelope: NetworkEnvelope) => void): () => void;
  getRoomState(): RoomNetworkState;
  subscribeRoomState(handler: (state: RoomNetworkState) => void): () => void;
  connectRoom(roomId: string): void;
  disconnectRoom(reason?: string): void;
  getLatestSnapshots(): {
    players: Map<PlayerId, PlayerStateSnapshot>;
    chain: ChainStateSnapshot | null;
  };
}

export class LocalLoopbackTransport implements INetworkTransport {
  readonly mode = 'offline' as const;
  private listeners = new Set<(envelope: NetworkEnvelope) => void>();
  private roomListeners = new Set<(state: RoomNetworkState) => void>();
  private latestPlayers = new Map<PlayerId, PlayerStateSnapshot>();
  private latestChain: ChainStateSnapshot | null = null;
  private roomState: RoomNetworkState = {
    status: 'offline',
    mode: 'offline',
    roomId: null,
    localSlot: 0,
    hostSlot: 0,
    onlineSlots: [],
    onlineCount: 0,
    maxPlayers: MAX_ROOM_PLAYERS,
    fallbackReason: null,
  };

  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void {
    this.latestPlayers.set(snapshot.id, snapshot);
    if (this.listeners.size > 0) {
      this.emit({ kind: 'player', payload: snapshot });
    }
  }

  sendChainSnapshot(snapshot: ChainStateSnapshot): void {
    this.latestChain = snapshot;
    if (this.listeners.size > 0) {
      this.emit({ kind: 'chain', payload: snapshot });
    }
  }

  sendPullEvent(event: PullEventPacket): void {
    if (this.listeners.size > 0) {
      this.emit({ kind: 'pull', payload: event });
    }
  }

  sendLevelEvent(event: LevelEventPacket): void {
    if (this.listeners.size > 0) {
      this.emit({ kind: 'event', payload: event });
    }
  }

  subscribe(handler: (envelope: NetworkEnvelope) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  getRoomState(): RoomNetworkState {
    return this.roomState;
  }

  subscribeRoomState(handler: (state: RoomNetworkState) => void): () => void {
    this.roomListeners.add(handler);
    handler(this.roomState);
    return () => {
      this.roomListeners.delete(handler);
    };
  }

  connectRoom(_roomId: string): void {
    // No-op in pure local loopback transport
  }

  disconnectRoom(_reason?: string): void {
    // No-op in pure local loopback transport
  }

  getLatestSnapshots() {
    return {
      players: this.latestPlayers,
      chain: this.latestChain,
    };
  }

  private emit(envelope: NetworkEnvelope): void {
    for (const listener of this.listeners) {
      listener(envelope);
    }
  }
}

interface ServerRoomMessage {
  type?: string;
  roomId?: string;
  slot?: number;
  hostSlot?: number;
  onlineSlots?: number[];
  onlineCount?: number;
  maxPlayers?: number;
  code?: string;
  message?: string;
  payload?: unknown;
}

const CONNECT_TIMEOUT_MS = 5000;
const RECONNECT_DELAYS_MS = [1200, 2500, 4500];
const STATE_SEND_INTERVAL_MS = 50; // 20Hz pose sync
const CHAIN_SEND_INTERVAL_MS = 66; // 15Hz chain sync
const PULL_SEND_INTERVAL_MS = 66; // 15Hz continuous pull sync
const KEEPALIVE_PING_MS = 25000;

/**
 * Cloudflare Workers + Durable Objects (`RoomDO`) WebSocket Transport
 * with automatic `?room=<id>` join, throttled pose/chain/pull/event sync,
 * reconnect backoff, and seamless offline fallback to `LocalLoopbackTransport`!
 */
export class WebSocketRoomTransport implements INetworkTransport {
  private fallback = new LocalLoopbackTransport();
  private listeners = new Set<(envelope: NetworkEnvelope) => void>();
  private roomListeners = new Set<(state: RoomNetworkState) => void>();
  private latestPlayers = new Map<PlayerId, PlayerStateSnapshot>();
  private latestChain: ChainStateSnapshot | null = null;

  private ws: WebSocket | null = null;
  private connectTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempts = 0;
  private hasWelcomedOnce = false;
  private manuallyClosed = false;

  private lastStateSentAt = 0;
  private lastSentAnim: PlayerAnimState | null = null;
  private lastSentGrounded: boolean | null = null;
  private lastSentBracing: boolean | null = null;
  private lastChainSentAt = 0;
  private lastPullSentAt = 0;
  private lastPullActive = false;

  private roomState: RoomNetworkState = {
    status: 'offline',
    mode: 'offline',
    roomId: null,
    localSlot: 0,
    hostSlot: 0,
    onlineSlots: [],
    onlineCount: 0,
    maxPlayers: MAX_ROOM_PLAYERS,
    fallbackReason: null,
  };

  constructor(initialRoomId?: string | null) {
    if (initialRoomId) {
      this.connectRoom(initialRoomId);
    }
  }

  get mode(): 'offline' | 'host' | 'client' {
    return this.roomState.mode;
  }

  private isConnectedOnline(): boolean {
    return this.roomState.status === 'connected' && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  private clearTimers(): void {
    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private updateRoomState(patch: Partial<RoomNetworkState>): void {
    this.roomState = { ...this.roomState, ...patch };
    for (const listener of this.roomListeners) {
      listener(this.roomState);
    }
    this.emit({ kind: 'room', payload: this.roomState });
  }

  private switchToOfflineFallback(reason: string): void {
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Fallback to offline');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.updateRoomState({
      status: 'fallback',
      mode: 'offline',
      localSlot: 0,
      hostSlot: 0,
      onlineSlots: [],
      onlineCount: 0,
      fallbackReason: reason,
    });
  }

  connectRoom(roomId: string): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      this.switchToOfflineFallback('当前环境不支持 WebSocket，已回退离线模式');
      return;
    }

    const cleaned = roomId.trim().toLowerCase();
    if (!ROOM_ID_RE.test(cleaned)) {
      this.switchToOfflineFallback('房间号格式无效，已回退离线模式');
      return;
    }

    this.manuallyClosed = false;
    this.hasWelcomedOnce = false;
    this.reconnectAttempts = 0;
    this.openSocket(cleaned, false);
  }

  private openSocket(roomId: string, isReconnect: boolean): void {
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.updateRoomState({
      status: isReconnect ? 'reconnecting' : 'connecting',
      mode: 'offline',
      roomId,
      fallbackReason: null,
    });

    let socket: WebSocket;
    try {
      socket = new WebSocket(buildRoomWebSocketUrl(roomId));
    } catch {
      this.switchToOfflineFallback('无法建立联机 WebSocket，已自动回退离线模式');
      return;
    }

    this.ws = socket;

    this.connectTimer = window.setTimeout(() => {
      if (this.ws === socket && this.roomState.status !== 'connected') {
        this.switchToOfflineFallback('联机房间连接超时，已平滑回退单人/离线模式');
      }
    }, CONNECT_TIMEOUT_MS);

    socket.onopen = () => {
      // Wait for server `welcome` packet with assigned slot before marking connected
      this.pingTimer = window.setInterval(() => {
        if (this.ws === socket && socket.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
          } catch {
            // ignore
          }
        }
      }, KEEPALIVE_PING_MS);
    };

    socket.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      let msg: ServerRoomMessage;
      try {
        msg = JSON.parse(ev.data) as ServerRoomMessage;
      } catch {
        return;
      }
      this.handleServerMessage(msg);
    };

    socket.onerror = () => {
      // onclose fires immediately after onerror in browsers and handles fallback/retry
    };

    socket.onclose = (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.clearTimers();

      if (this.manuallyClosed) {
        this.updateRoomState({
          status: 'offline',
          mode: 'offline',
          roomId: null,
          localSlot: 0,
          hostSlot: 0,
          onlineSlots: [],
          onlineCount: 0,
          fallbackReason: null,
        });
        return;
      }

      if (ev.code === 4004) {
        this.switchToOfflineFallback(this.roomState.fallbackReason ?? `房间 ${roomId} 已满 (4/4)，已切换离线模式`);
        return;
      }

      // If we were already connected and dropped mid-game, attempt bounded reconnect backoff
      if (this.hasWelcomedOnce && this.reconnectAttempts < RECONNECT_DELAYS_MS.length) {
        const delay = RECONNECT_DELAYS_MS[this.reconnectAttempts++];
        this.updateRoomState({
          status: 'reconnecting',
          mode: 'offline',
        });
        this.reconnectTimer = window.setTimeout(() => {
          if (!this.manuallyClosed) {
            this.openSocket(roomId, true);
          }
        }, delay);
        return;
      }

      this.switchToOfflineFallback(
        this.roomState.fallbackReason ?? '联机服务暂不可达，已平滑回退本地离线模式'
      );
    };
  }

  private handleServerMessage(msg: ServerRoomMessage): void {
    switch (msg.type) {
      case 'welcome': {
        if (this.connectTimer !== null) {
          window.clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
        const localSlot = typeof msg.slot === 'number' ? msg.slot : 0;
        const hostSlot = typeof msg.hostSlot === 'number' ? msg.hostSlot : 0;
        const onlineSlots = Array.isArray(msg.onlineSlots) ? msg.onlineSlots : [localSlot];
        const onlineCount = typeof msg.onlineCount === 'number' ? msg.onlineCount : onlineSlots.length;
        this.hasWelcomedOnce = true;
        this.reconnectAttempts = 0;

        this.updateRoomState({
          status: 'connected',
          mode: localSlot === hostSlot ? 'host' : 'client',
          roomId: msg.roomId ?? this.roomState.roomId,
          localSlot,
          hostSlot,
          onlineSlots,
          onlineCount,
          maxPlayers: typeof msg.maxPlayers === 'number' ? msg.maxPlayers : MAX_ROOM_PLAYERS,
          fallbackReason: null,
        });
        return;
      }

      case 'join':
      case 'leave': {
        const hostSlot = typeof msg.hostSlot === 'number' ? msg.hostSlot : this.roomState.hostSlot;
        const onlineSlots = Array.isArray(msg.onlineSlots) ? msg.onlineSlots : this.roomState.onlineSlots;
        const onlineCount = typeof msg.onlineCount === 'number' ? msg.onlineCount : onlineSlots.length;
        if (msg.type === 'leave' && typeof msg.slot === 'number') {
          this.latestPlayers.delete(msg.slot);
        }
        this.updateRoomState({
          hostSlot,
          onlineSlots,
          onlineCount,
          mode: this.roomState.localSlot === hostSlot ? 'host' : 'client',
        });
        return;
      }

      case 'state': {
        if (!msg.payload || typeof msg.payload !== 'object') return;
        const snapshot = msg.payload as PlayerStateSnapshot;
        if (typeof snapshot.id !== 'number') return;
        this.latestPlayers.set(snapshot.id, snapshot);
        this.emit({ kind: 'player', payload: snapshot });
        return;
      }

      case 'chain': {
        if (!msg.payload || typeof msg.payload !== 'object') return;
        const chain = msg.payload as ChainStateSnapshot;
        this.latestChain = chain;
        this.emit({ kind: 'chain', payload: chain });
        return;
      }

      case 'pull': {
        if (!msg.payload || typeof msg.payload !== 'object') return;
        this.emit({ kind: 'pull', payload: msg.payload as PullEventPacket });
        return;
      }

      case 'event': {
        if (!msg.payload || typeof msg.payload !== 'object') return;
        this.emit({ kind: 'event', payload: msg.payload as LevelEventPacket });
        return;
      }

      case 'error': {
        this.switchToOfflineFallback(msg.message ?? '房间拒绝加入，已切换离线模式');
        return;
      }

      default:
        return;
    }
  }

  disconnectRoom(reason?: string): void {
    this.manuallyClosed = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, reason ?? 'Client disconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.updateRoomState({
      status: 'offline',
      mode: 'offline',
      roomId: null,
      localSlot: 0,
      hostSlot: 0,
      onlineSlots: [],
      onlineCount: 0,
      fallbackReason: null,
    });
  }

  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void {
    this.latestPlayers.set(snapshot.id, snapshot);
    if (!this.isConnectedOnline()) {
      this.fallback.sendPlayerSnapshot(snapshot);
      return;
    }
    if (snapshot.id !== this.roomState.localSlot) return;

    const now = performance.now();
    const stateChanged =
      snapshot.animState !== this.lastSentAnim ||
      snapshot.grounded !== this.lastSentGrounded ||
      snapshot.bracing !== this.lastSentBracing;

    if (!stateChanged && now - this.lastStateSentAt < STATE_SEND_INTERVAL_MS) {
      return;
    }
    this.lastStateSentAt = now;
    this.lastSentAnim = snapshot.animState;
    this.lastSentGrounded = snapshot.grounded;
    this.lastSentBracing = snapshot.bracing;

    this.safeSend({ type: 'state', payload: snapshot });
  }

  sendChainSnapshot(snapshot: ChainStateSnapshot): void {
    this.latestChain = snapshot;
    if (!this.isConnectedOnline()) {
      this.fallback.sendChainSnapshot(snapshot);
      return;
    }
    if (this.roomState.mode !== 'host') return;
    const now = performance.now();
    if (now - this.lastChainSentAt < CHAIN_SEND_INTERVAL_MS) return;
    this.lastChainSentAt = now;

    this.safeSend({ type: 'chain', payload: snapshot });
  }

  sendPullEvent(event: PullEventPacket): void {
    if (!this.isConnectedOnline()) {
      this.fallback.sendPullEvent(event);
      return;
    }
    const now = performance.now();
    const toggled = event.active !== this.lastPullActive;
    if (!toggled && now - this.lastPullSentAt < PULL_SEND_INTERVAL_MS) {
      return;
    }
    this.lastPullSentAt = now;
    this.lastPullActive = event.active;
    this.safeSend({ type: 'pull', payload: event });
  }

  sendLevelEvent(event: LevelEventPacket): void {
    if (!this.isConnectedOnline()) {
      this.fallback.sendLevelEvent(event);
      return;
    }
    this.safeSend({ type: 'event', payload: event });
  }

  subscribe(handler: (envelope: NetworkEnvelope) => void): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  getRoomState(): RoomNetworkState {
    return this.roomState;
  }

  subscribeRoomState(handler: (state: RoomNetworkState) => void): () => void {
    this.roomListeners.add(handler);
    handler(this.roomState);
    return () => {
      this.roomListeners.delete(handler);
    };
  }

  getLatestSnapshots() {
    return {
      players: this.latestPlayers,
      chain: this.latestChain,
    };
  }

  private safeSend(obj: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(obj));
    } catch {
      // onclose/onerror handles teardown
    }
  }

  private emit(envelope: NetworkEnvelope): void {
    for (const listener of this.listeners) {
      listener(envelope);
    }
  }
}

function createDefaultNetworkTransport(): INetworkTransport {
  const roomFromUrl = parseRoomIdFromUrl();
  if (roomFromUrl) {
    return new WebSocketRoomTransport(roomFromUrl);
  }
  return new LocalLoopbackTransport();
}

export const networkTransport: INetworkTransport = createDefaultNetworkTransport();
