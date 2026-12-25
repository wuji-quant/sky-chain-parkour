export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export type PlayerId = 'A' | 'B';
export type PlayerAnimState = 'idle' | 'run' | 'jump' | 'fall' | 'dangle';

export interface PlayerStateSnapshot {
  id: PlayerId;
  tick: number;
  position: Vec3Tuple;
  velocity: Vec3Tuple;
  yaw: number;
  grounded: boolean;
  animState: PlayerAnimState;
}

export interface ChainStateSnapshot {
  tick: number;
  distance: number;
  tension: number;
  hoistingBy: PlayerId | null;
}

export interface LevelEventPacket {
  tick: number;
  type: 'crumble_trigger' | 'checkpoint_activate' | 'summit_reached' | 'respawn';
  platformId?: string;
  checkpointId?: string;
  altitude?: number;
}

export type NetworkEnvelope =
  | { kind: 'player'; payload: PlayerStateSnapshot }
  | { kind: 'chain'; payload: ChainStateSnapshot }
  | { kind: 'event'; payload: LevelEventPacket };

/**
 * Clean transport interface reserved for future WebRTC / WebSocket co-op sync.
 * Physics & rendering read/write through standardized snapshots without coupling to transport.
 */
export interface INetworkTransport {
  readonly mode: 'offline' | 'host' | 'client';
  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void;
  sendChainSnapshot(snapshot: ChainStateSnapshot): void;
  sendLevelEvent(event: LevelEventPacket): void;
  subscribe(handler: (envelope: NetworkEnvelope) => void): () => void;
  getLatestSnapshots(): {
    A: PlayerStateSnapshot | null;
    B: PlayerStateSnapshot | null;
    chain: ChainStateSnapshot | null;
  };
}

class LocalLoopbackTransport implements INetworkTransport {
  readonly mode = 'offline' as const;
  private listeners = new Set<(envelope: NetworkEnvelope) => void>();
  private latestA: PlayerStateSnapshot | null = null;
  private latestB: PlayerStateSnapshot | null = null;
  private latestChain: ChainStateSnapshot | null = null;

  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void {
    if (snapshot.id === 'A') this.latestA = snapshot;
    else this.latestB = snapshot;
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

  getLatestSnapshots() {
    return {
      A: this.latestA,
      B: this.latestB,
      chain: this.latestChain,
    };
  }

  private emit(envelope: NetworkEnvelope): void {
    for (const listener of this.listeners) {
      listener(envelope);
    }
  }
}

export const networkTransport: INetworkTransport = new LocalLoopbackTransport();
