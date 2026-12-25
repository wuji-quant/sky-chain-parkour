import { DurableObject } from 'cloudflare:workers';

const MAX_ROOM_PLAYERS = 4;
const MAX_MESSAGE_BYTES = 8192;
const ROOM_ID_RE = /^[a-z0-9_-]{1,32}$/i;

interface PeerAttachment {
  clientId: string;
  roomId: string;
  slot: number; // 0..3
  joinedAt: number;
}

interface IncomingClientMessage {
  type?: unknown;
  payload?: unknown;
  ts?: unknown;
}

function sanitizeRoomId(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!ROOM_ID_RE.test(cleaned)) return null;
  return cleaned;
}

function safeDeserialize(ws: WebSocket): PeerAttachment | null {
  try {
    const raw = ws.deserializeAttachment() as Partial<PeerAttachment> | null;
    if (
      raw &&
      typeof raw.clientId === 'string' &&
      typeof raw.roomId === 'string' &&
      typeof raw.slot === 'number' &&
      raw.slot >= 0 &&
      raw.slot < MAX_ROOM_PLAYERS
    ) {
      return raw as PeerAttachment;
    }
  } catch {
    // ignore malformed attachment
  }
  return null;
}

/**
 * Per-room Cloudflare Durable Object (`RoomDO`) using the WebSocket Hibernation API.
 * - Coordinates up to 4 real-time players per room (`slot` 0..3).
 * - Persists per-connection metadata via `serializeAttachment` so hibernation never drops room slots.
 * - Handles `join`, `leave`, `state` (player pose/anim), `chain`, `pull` (active F-winch), `event`, and `ping`.
 */
export class RoomDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private collectActivePeers(exclude?: WebSocket): { ws: WebSocket; meta: PeerAttachment }[] {
    const sockets = this.ctx.getWebSockets();
    const peers: { ws: WebSocket; meta: PeerAttachment }[] = [];
    for (const ws of sockets) {
      if (exclude && ws === exclude) continue;
      if (ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING) continue;
      const meta = safeDeserialize(ws);
      if (meta) {
        peers.push({ ws, meta });
      }
    }
    peers.sort((a, b) => a.meta.slot - b.meta.slot);
    return peers;
  }

  private broadcastJson(data: Record<string, unknown>, exclude?: WebSocket): void {
    const text = JSON.stringify(data);
    const peers = this.collectActivePeers(exclude);
    for (const { ws } of peers) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(text);
        }
      } catch {
        // Ignore broken peer sockets; webSocketClose/webSocketError cleans them up
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const url = new URL(request.url);
    const roomId = sanitizeRoomId(url.searchParams.get('room')) ?? 'default';

    const existingPeers = this.collectActivePeers();
    const usedSlots = new Set<number>(existingPeers.map((p) => p.meta.slot));

    let freeSlot = -1;
    for (let s = 0; s < MAX_ROOM_PLAYERS; s++) {
      if (!usedSlots.has(s)) {
        freeSlot = s;
        break;
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    // Room is full: cleanly inform client before closing with custom code 4004
    if (freeSlot === -1) {
      server.accept();
      server.send(
        JSON.stringify({
          type: 'error',
          code: 'room_full',
          roomId,
          maxPlayers: MAX_ROOM_PLAYERS,
          message: `房间 ${roomId} 已满 (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS})`,
        })
      );
      server.close(4004, 'Room full');
      return new Response(null, { status: 101, webSocket: client });
    }

    const attachment: PeerAttachment = {
      clientId: crypto.randomUUID(),
      roomId,
      slot: freeSlot,
      joinedAt: Date.now(),
    };

    // Accept into Cloudflare's Hibernation WebSocket runtime & persist slot attachment
    this.ctx.acceptWebSocket(server, [`slot:${freeSlot}`]);
    server.serializeAttachment(attachment);

    const onlineSlots = [...usedSlots, freeSlot].sort((a, b) => a - b);
    const hostSlot = onlineSlots[0] ?? freeSlot;
    const onlineCount = onlineSlots.length;

    // 1. Send welcome packet with assigned slot & current room roster to newly connected player
    server.send(
      JSON.stringify({
        type: 'welcome',
        roomId,
        clientId: attachment.clientId,
        slot: freeSlot,
        hostSlot,
        onlineSlots,
        onlineCount,
        maxPlayers: MAX_ROOM_PLAYERS,
      })
    );

    // 2. Broadcast join event to existing room peers
    this.broadcastJson(
      {
        type: 'join',
        roomId,
        slot: freeSlot,
        hostSlot,
        onlineSlots,
        onlineCount,
        maxPlayers: MAX_ROOM_PLAYERS,
      },
      server
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const meta = safeDeserialize(ws);
    if (!meta) return;

    const rawText =
      typeof message === 'string'
        ? message
        : message.byteLength <= MAX_MESSAGE_BYTES
          ? new TextDecoder().decode(message)
          : '';
    if (!rawText || rawText.length > MAX_MESSAGE_BYTES) return;

    let parsed: IncomingClientMessage;
    try {
      parsed = JSON.parse(rawText) as IncomingClientMessage;
    } catch {
      return;
    }

    if (!parsed || typeof parsed.type !== 'string') return;

    switch (parsed.type) {
      case 'ping': {
        try {
          ws.send(JSON.stringify({ type: 'pong', ts: parsed.ts ?? Date.now() }));
        } catch {
          // ignore
        }
        return;
      }

      case 'state': {
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        const snapshot = { ...(parsed.payload as Record<string, unknown>), id: meta.slot };
        this.broadcastJson({ type: 'state', slot: meta.slot, payload: snapshot }, ws);
        return;
      }

      case 'chain': {
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        this.broadcastJson({ type: 'chain', slot: meta.slot, payload: parsed.payload }, ws);
        return;
      }

      case 'pull': {
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        const pullPayload = { ...(parsed.payload as Record<string, unknown>), fromSlot: meta.slot };
        this.broadcastJson({ type: 'pull', slot: meta.slot, payload: pullPayload }, ws);
        return;
      }

      case 'event': {
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        this.broadcastJson({ type: 'event', slot: meta.slot, payload: parsed.payload }, ws);
        return;
      }

      default:
        return;
    }
  }

  private handleDisconnect(ws: WebSocket): void {
    const meta = safeDeserialize(ws);
    if (!meta) return;

    const remaining = this.collectActivePeers(ws);
    const onlineSlots = remaining.map((p) => p.meta.slot);
    const hostSlot = onlineSlots[0] ?? 0;

    this.broadcastJson(
      {
        type: 'leave',
        roomId: meta.roomId,
        slot: meta.slot,
        hostSlot,
        onlineSlots,
        onlineCount: onlineSlots.length,
        maxPlayers: MAX_ROOM_PLAYERS,
      },
      ws
    );
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    this.handleDisconnect(ws);
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.handleDisconnect(ws);
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // already closed
    }
  }
}

/**
 * Lightweight Worker entrypoint:
 * - Intercepts ONLY `/ws?room=<id>` and routes upgrades into the room's `RoomDO` Durable Object.
 * - Delegates all other HTTP requests straight to Static Assets (`env.ASSETS`) preserving SPA fallback.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/ws' || url.pathname === '/ws/') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected Upgrade: websocket', { status: 426 });
      }

      const roomId = sanitizeRoomId(url.searchParams.get('room'));
      if (!roomId) {
        return Response.json(
          { error: 'invalid_room', message: 'Missing or invalid ?room=<id> parameter (1-32 chars: a-z, 0-9, -, _)' },
          { status: 400 }
        );
      }

      const stub = env.ROOMS.getByName(roomId);
      return stub.fetch(request);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
