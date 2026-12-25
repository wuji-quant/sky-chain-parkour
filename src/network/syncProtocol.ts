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

export type NetworkEnvelope =
  | { kind: 'player'; payload: PlayerStateSnapshot }
  | { kind: 'chain'; payload: ChainStateSnapshot }
  | { kind: 'event'; payload: LevelEventPacket };

/**
 * Clean transport interface reserved for future WebRTC / WebSocket co-op sync (1-4+ players).
 */
export interface INetworkTransport {
  readonly mode: 'offline' | 'host' | 'client';
  sendPlayerSnapshot(snapshot: PlayerStateSnapshot): void;
  sendChainSnapshot(snapshot: ChainStateSnapshot): void;
  sendLevelEvent(event: LevelEventPacket): void;
  subscribe(handler: (envelope: NetworkEnvelope) => void): () => void;
  getLatestSnapshots(): {
    players: Map<PlayerId, PlayerStateSnapshot>;
    chain: ChainStateSnapshot | null;
  };
}

class LocalLoopbackTransport implements INetworkTransport {
  readonly mode = 'offline' as const;
  private listeners = new Set<(envelope: NetworkEnvelope) => void>();
  private latestPlayers = new Map<PlayerId, PlayerStateSnapshot>();
  private latestChain: ChainStateSnapshot | null = null;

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

export const networkTransport: INetworkTransport = new LocalLoopbackTransport();
