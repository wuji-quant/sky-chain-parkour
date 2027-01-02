import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { SessionHub } from './sessions.mjs';
import { AccountService } from './auth.mjs';
import route from './route.json' with { type: 'json' };

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const TLS_CERT = process.env.TLS_CERT || '';
const TLS_KEY = process.env.TLS_KEY || '';
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const ALLOWED_ORIGINS = new Set([
  'https://play.wzdong.xyz',
  'https://app.skychain.local',
  'http://app.skychain.local',
  'https://localhost',
  'capacitor://localhost',
  'app://skychain',
  ...EXTRA_ORIGINS,
]);
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;

const MAX_ROOM_PLAYERS = 4;
const MAX_MESSAGE_BYTES = 8192;
const ROOM_ID_RE = /^[a-z0-9_-]{1,32}$/i;
const HEARTBEAT_MS = 5000;
const MAX_MISSED_PONGS = 2;

function isAllowedOrigin(origin) {
  if (!origin) return true; // Non-browser probes / curl / CLI smoke tests
  if (ALLOWED_ORIGINS.has(origin)) return true;
  return LOCAL_ORIGIN_RE.test(origin);
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (!origin) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

/** @type {Map<string, Map<WebSocket, {clientId:string, roomId:string, slot:number, joinedAt:number}>>} */
const rooms = new Map();
const sessions = new SessionHub();
const accounts = new AccountService();

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function sanitizeRoomId(raw) {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  return ROOM_ID_RE.test(cleaned) ? cleaned : null;
}

function totalConnections() {
  let n = 0;
  for (const room of rooms.values()) n += room.size;
  return n;
}

function broadcastJson(room, data, exclude) {
  const text = JSON.stringify(data);
  for (const [ws] of room) {
    if (exclude && ws === exclude) continue;
    if (ws.readyState !== WebSocket.OPEN) continue;
    try {
      ws.send(text);
    } catch {
      // broken sockets are cleaned up by the close/error handlers
    }
  }
}

function rejectUpgrade(socket, statusLine, body) {
  const payload = Buffer.from(body, 'utf8');
  socket.end(
    `HTTP/1.1 ${statusLine}\r\n` +
    'Content-Type: application/json; charset=utf-8\r\n' +
    `Content-Length: ${payload.length}\r\n` +
    'Connection: close\r\n' +
    '\r\n' +
    body
  );
}

let server;
if (TLS_CERT || TLS_KEY) {
  server = https.createServer({
    cert: fs.readFileSync(TLS_CERT),
    key: fs.readFileSync(TLS_KEY),
  });
} else {
  server = http.createServer();
}

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

server.on('request', (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (url.pathname === '/healthz' || url.pathname === '/health') {
    applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }
    const body = JSON.stringify({
      ok: true,
      service: 'sky-room-hub',
      region: 'cn',
      rooms: rooms.size + sessions.size,
      connections: totalConnections() + sessions.onlineCount,
      protocols: [1, 2],
      routeSummit: route.checkpoints.at(-1)?.y ?? null,
      routeCheckpoints: route.checkpoints.length,
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (!isAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'origin_forbidden', message: 'Origin not allowed' }));
      return;
    }
    if (url.pathname === '/api/rooms' && req.method === 'GET') {
      const modeFilter = url.searchParams.get('mode') || 'any';
      const includePassword = url.searchParams.get('includePassword') !== '0';
      const body = JSON.stringify({
        region: 'cn',
        rooms: sessions.listPublicRooms(modeFilter, includePassword),
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(body);
      return;
    }
    void accounts.handleRequest(req, res, url);
    return;
  }

  if (url.pathname === '/ws' || url.pathname === '/ws/') {
    res.writeHead(426, {
      'Content-Type': 'text/plain; charset=utf-8',
      Upgrade: 'websocket',
    });
    res.end('Expected Upgrade: websocket');
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
  } catch {
    socket.destroy();
    return;
  }
  if (url.pathname !== '/ws' && url.pathname !== '/ws/') {
    rejectUpgrade(socket, '404 Not Found', JSON.stringify({ error: 'not_found', message: 'Unknown WebSocket path' }));
    return;
  }

  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin)) {
    log('origin_rejected', origin);
    rejectUpgrade(
      socket,
      '403 Forbidden',
      JSON.stringify({ error: 'origin_forbidden', message: 'Origin not allowed' })
    );
    return;
  }

  const upgradeHeader = req.headers.upgrade;
  if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
    rejectUpgrade(socket, '426 Upgrade Required', JSON.stringify({ error: 'upgrade_required' }));
    return;
  }

  if (url.searchParams.get('v') === '2') {
    const action = url.searchParams.get('action') || '';
    const roomParam = url.searchParams.get('room') || '';
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.isSession = true;
      ws.isAlive = true;
      ws.missedPongs = 0;
      ws.on('pong', () => {
        ws.isAlive = true;
        ws.missedPongs = 0;
      });
      // Never log resume tokens!
      log('v2_connect', action, roomParam ? `room=${roomParam.toLowerCase()}` : '');
      ws.on('close', (code, reason) => {
        log('v2_close', action, `code=${code}`, reason ? reason.toString() : '');
      });
      sessions.accept(ws, url.searchParams);
    });
    return;
  }

  const roomId = sanitizeRoomId(url.searchParams.get('room'));
  if (!roomId) {
    rejectUpgrade(
      socket,
      '400 Bad Request',
      JSON.stringify({
        error: 'invalid_room',
        message: 'Missing or invalid ?room=<id> parameter (1-32 chars: a-z, 0-9, -, _)',
      })
    );
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req, roomId);
  });
});

wss.on('connection', (ws, req, roomId) => {
  let room = rooms.get(roomId);
  if (!room) {
    room = new Map();
    rooms.set(roomId, room);
  }

  const usedSlots = new Set();
  for (const peer of room.values()) usedSlots.add(peer.slot);
  let freeSlot = -1;
  for (let s = 0; s < MAX_ROOM_PLAYERS; s++) {
    if (!usedSlots.has(s)) {
      freeSlot = s;
      break;
    }
  }

  // Room is full: tell the client, then close with the same custom code as RoomDO (4004).
  if (freeSlot === -1) {
    try {
      ws.send(
        JSON.stringify({
          type: 'error',
          code: 'room_full',
          roomId,
          maxPlayers: MAX_ROOM_PLAYERS,
          message: `房间 ${roomId} 已满 (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS})`,
        })
      );
    } catch {
      // ignore
    }
    ws.close(4004, 'Room full');
    log('room_full', roomId, 'connections', room.size);
    return;
  }

  const meta = {
    clientId: crypto.randomUUID(),
    roomId,
    slot: freeSlot,
    joinedAt: Date.now(),
  };
  room.set(ws, meta);
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  const onlineSlots = [...usedSlots, freeSlot].sort((a, b) => a - b);
  const hostSlot = onlineSlots[0] ?? freeSlot;
  const onlineCount = onlineSlots.length;

  // 1. Welcome packet with the assigned slot and current roster.
  ws.send(
    JSON.stringify({
      type: 'welcome',
      roomId,
      clientId: meta.clientId,
      slot: freeSlot,
      hostSlot,
      onlineSlots,
      onlineCount,
      maxPlayers: MAX_ROOM_PLAYERS,
    })
  );

  // 2. Existing peers see the join.
  broadcastJson(
    room,
    {
      type: 'join',
      roomId,
      slot: freeSlot,
      hostSlot,
      onlineSlots,
      onlineCount,
      maxPlayers: MAX_ROOM_PLAYERS,
    },
    ws
  );

  log('join', roomId, 'slot', freeSlot, 'online', onlineCount);

  ws.on('message', (data) => {
    const metaNow = room.get(ws);
    if (!metaNow) return;

    let rawText;
    if (typeof data === 'string') {
      rawText = data.length <= MAX_MESSAGE_BYTES ? data : '';
    } else {
      rawText = data.byteLength <= MAX_MESSAGE_BYTES
        ? Buffer.from(data).toString('utf8')
        : '';
    }
    if (!rawText || rawText.length > MAX_MESSAGE_BYTES) return;

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return;

    try {
      switch (parsed.type) {
        case 'ping':
          ws.send(JSON.stringify({ type: 'pong', ts: parsed.ts ?? Date.now() }));
          return;

        case 'state': {
          if (!parsed.payload || typeof parsed.payload !== 'object') return;
          const snapshot = { ...parsed.payload, id: metaNow.slot };
          broadcastJson(room, { type: 'state', slot: metaNow.slot, payload: snapshot }, ws);
          return;
        }

        case 'chain':
          if (!parsed.payload || typeof parsed.payload !== 'object') return;
          broadcastJson(room, { type: 'chain', slot: metaNow.slot, payload: parsed.payload }, ws);
          return;

        case 'pull': {
          if (!parsed.payload || typeof parsed.payload !== 'object') return;
          const pullPayload = { ...parsed.payload, fromSlot: metaNow.slot };
          broadcastJson(room, { type: 'pull', slot: metaNow.slot, payload: pullPayload }, ws);
          return;
        }

        case 'event':
          if (!parsed.payload || typeof parsed.payload !== 'object') return;
          broadcastJson(room, { type: 'event', slot: metaNow.slot, payload: parsed.payload }, ws);
          return;

        default:
          return;
      }
    } catch {
      // ignore malformed messages, same as the Durable Object implementation
    }
  });

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const existing = room.get(ws);
    if (!existing) return;
    room.delete(ws);

    const remaining = [...room.values()].sort((a, b) => a.slot - b.slot);
    const remainingSlots = remaining.map((p) => p.slot);
    const newHostSlot = remainingSlots[0] ?? 0;

    broadcastJson(room, {
      type: 'leave',
      roomId: existing.roomId,
      slot: existing.slot,
      hostSlot: newHostSlot,
      onlineSlots: remainingSlots,
      onlineCount: remainingSlots.length,
      maxPlayers: MAX_ROOM_PLAYERS,
    });

    if (room.size === 0 && rooms.get(roomId) === room) rooms.delete(roomId);
    log('leave', roomId, 'slot', existing.slot, 'online', remaining.length);
  };

  ws.on('close', cleanup);
  ws.on('error', () => {
    try {
      ws.terminate();
    } catch {
      // ignore
    }
    cleanup();
  });
});

// Legacy peers keep their 30 s cadence. Check v2 every 5 s with 2-miss grace (~10 s)
// so transient mobile/proxy hiccups never drop healthy players before the 30 s reconnect window.
let heartbeatTick = 0;
const heartbeat = setInterval(() => {
  heartbeatTick = (heartbeatTick + 1) % 6;
  for (const ws of wss.clients) {
    if (!ws.isSession && heartbeatTick !== 0) continue;
    if (ws.isAlive === false) {
      ws.missedPongs = (ws.missedPongs || 0) + 1;
      if (!ws.isSession || ws.missedPongs >= MAX_MISSED_PONGS) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      // ignore
    }
  }
}, HEARTBEAT_MS);
heartbeat.unref();

server.on('error', (err) => {
  log('server_error', err.message);
});

server.on('clientError', (err, socket) => {
  try {
    socket.destroy();
  } catch {
    // ignore
  }
});

process.on('unhandledRejection', (reason) => {
  log('unhandled_rejection', String(reason));
});

process.on('uncaughtException', (err) => {
  log('uncaught_exception', err?.stack || String(err));
  shutdown('uncaughtException');
});

server.listen(PORT, HOST, () => {
  const proto = TLS_CERT && TLS_KEY ? 'https' : 'http';
  log(`sky-room-hub listening on ${proto}://${HOST}:${server.address().port}`);
});

function shutdown(signal) {
  log('shutting down on', signal);
  clearInterval(heartbeat);
  try {
    for (const ws of wss.clients) {
      ws.close(1001, 'Server shutting down');
    }
  } finally {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
