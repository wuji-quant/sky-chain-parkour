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
const HUB_REGION = (process.env.HUB_REGION || '').trim() || 'cn';
const HUB_NODE = (process.env.HUB_NODE || '').trim() || undefined;
const TLS_CERT = process.env.TLS_CERT || '';
const TLS_KEY = process.env.TLS_KEY || '';
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const DEFAULT_ALLOWED_ORIGINS = [
  // Official web
  'https://play.wzdong.xyz',
  // Steam & Android native containers
  'app://skychain',
  'https://app.skychain.local',
  'http://app.skychain.local',
  'capacitor://localhost',
  'https://localhost',
  // itch.io
  'https://*.itch.zone',
  'https://*.itch.io',
  'https://*.ssl.hwcdn.net',
  // CrazyGames
  'https://*.crazygames.com',
  'https://*.1001juegos.com',
  // Discord Activities
  'https://*.discordsays.com',
  // TapTap CN H5 containers
  'https://*.taptap.cn',
  'https://*.taptap.com',
  'https://*.taptap.io',
  'https://*.tapimg.com',
  'https://*.taptapdada.com',
  'https://*.xindong.com',
];
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const WILDCARD_ORIGIN_PATTERN_RE =
  /^(https?):\/\/\*\.([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(:\d{1,5})?$/i;
const MAX_ORIGIN_LENGTH = 512;
const MAX_TOKEN_BODY_BYTES = 16 * 1024;
const MAX_DISCORD_CODE_LENGTH = 512;

const MAX_ROOM_PLAYERS = 4;
const MAX_MESSAGE_BYTES = 8192;
const ROOM_ID_RE = /^[a-z0-9_-]{1,32}$/i;
const HEARTBEAT_MS = 5000;
const MAX_MISSED_PONGS = 2;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileOriginWildcard(pattern) {
  const match = WILDCARD_ORIGIN_PATTERN_RE.exec(pattern);
  if (!match) return null;
  const scheme = match[1].toLowerCase();
  const suffix = match[2].toLowerCase();
  const port = match[3] || '';
  return new RegExp(
    `^${escapeRegExp(scheme)}:\\/\\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+${escapeRegExp(suffix)}${escapeRegExp(port)}$`,
    'i'
  );
}

function buildOriginMatcher(entries) {
  const exact = new Set();
  const wildcardSources = new Set();
  const wildcards = [];

  for (const raw of entries) {
    if (typeof raw !== 'string') continue;
    const entry = raw.trim().replace(/\/+$/, '');
    if (!entry || entry.length > MAX_ORIGIN_LENGTH) continue;
    if (entry.includes('*')) {
      const normalized = entry.toLowerCase();
      if (wildcardSources.has(normalized)) continue;
      const re = compileOriginWildcard(normalized);
      if (re) {
        wildcardSources.add(normalized);
        wildcards.push(re);
      }
    } else {
      exact.add(entry.toLowerCase());
    }
  }

  return function matchOrigin(origin) {
    if (!origin) return true; // Non-browser probes / curl / CLI smoke tests
    if (typeof origin !== 'string' || origin.length > MAX_ORIGIN_LENGTH) return false;
    if (exact.has(origin.toLowerCase())) return true;
    for (const re of wildcards) {
      if (re.test(origin)) return true;
    }
    return LOCAL_ORIGIN_RE.test(origin);
  };
}

const isAllowedOrigin = buildOriginMatcher([...DEFAULT_ALLOWED_ORIGINS, ...EXTRA_ORIGINS]);

function stripProxyPrefix(pathname) {
  if (pathname === '/.proxy' || pathname === '/.proxy/') return '/';
  if (pathname.startsWith('/.proxy/')) return pathname.slice('/.proxy'.length);
  return pathname;
}

function writeJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(new Error('body_too_large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function buildDiscordAvatarUrl(id, avatar) {
  if (!id || !avatar) return null;
  const ext = avatar.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${encodeURIComponent(id)}/${encodeURIComponent(avatar)}.${ext}?size=128`;
}

async function handleDiscordTokenHttp(req, res) {
  if (req.method !== 'POST') {
    writeJson(res, 405, { error: 'method_not_allowed', message: 'Method not allowed' });
    return;
  }

  let rawBody = '';
  try {
    rawBody = await readRequestBody(req, MAX_TOKEN_BODY_BYTES);
  } catch (err) {
    if (err?.message === 'body_too_large') {
      writeJson(res, 413, { error: 'body_too_large', message: 'Request body too large' });
      return;
    }
    writeJson(res, 400, { error: 'invalid_body', message: 'Failed to read request body' });
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    writeJson(res, 400, { error: 'invalid_json', message: 'Request body must be valid JSON' });
    return;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    writeJson(res, 400, { error: 'invalid_body', message: 'Request body must be a JSON object' });
    return;
  }

  const rawCode = parsed.code;
  if (typeof rawCode !== 'string' || !rawCode.trim() || rawCode.trim().length > MAX_DISCORD_CODE_LENGTH) {
    writeJson(res, 400, { error: 'invalid_code', message: 'Missing or invalid authorization code' });
    return;
  }
  const code = rawCode.trim();

  const clientId = (process.env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = (process.env.DISCORD_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    writeJson(res, 200, {
      configured: false,
      fallback: true,
      message: 'Discord OAuth secrets not configured; using guest nickname',
    });
    return;
  }

  let tokenResp;
  try {
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    });
    tokenResp = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
  } catch {
    writeJson(res, 502, {
      configured: true,
      error: 'discord_upstream_error',
      message: 'Failed to reach Discord OAuth endpoint',
    });
    return;
  }

  if (!tokenResp.ok) {
    writeJson(res, 502, {
      configured: true,
      error: 'discord_token_exchange_failed',
      message: 'Discord OAuth token exchange failed',
    });
    return;
  }

  let tokenPayload;
  try {
    tokenPayload = await tokenResp.json();
  } catch {
    writeJson(res, 502, {
      configured: true,
      error: 'discord_invalid_token_response',
      message: 'Invalid Discord token response',
    });
    return;
  }

  const accessToken = typeof tokenPayload?.access_token === 'string' ? tokenPayload.access_token : '';
  if (!accessToken) {
    writeJson(res, 502, {
      configured: true,
      error: 'discord_missing_access_token',
      message: 'Discord response omitted access_token',
    });
    return;
  }

  let user = null;
  try {
    const meResp = await fetch('https://discord.com/api/users/@me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (meResp.ok) {
      const me = await meResp.json();
      if (typeof me?.id === 'string' && typeof me?.username === 'string') {
        const avatar = typeof me.avatar === 'string' ? me.avatar : null;
        user = {
          id: me.id,
          username: me.username,
          global_name: typeof me.global_name === 'string' ? me.global_name : null,
          avatar,
          avatar_url: buildDiscordAvatarUrl(me.id, avatar),
        };
      }
    }
  } catch {
    // Non-fatal: Discord SDK authenticate() still supplies user profile from client RPC
  }

  writeJson(res, 200, {
    configured: true,
    access_token: accessToken,
    user,
  });
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  res.setHeader('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else if (!origin) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS');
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
    'Vary: Origin\r\n' +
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

  const strippedPathname = stripProxyPrefix(url.pathname);
  if (strippedPathname !== url.pathname) {
    url.pathname = strippedPathname;
  }

  if (url.pathname === '/healthz' || url.pathname === '/health') {
    applyCors(req, res);
    if (!isAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'origin_forbidden', message: 'Origin not allowed' }));
      return;
    }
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
      region: HUB_REGION,
      ...(HUB_NODE ? { node: HUB_NODE } : {}),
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
    if (!isAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'origin_forbidden', message: 'Origin not allowed' }));
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname === '/api/discord/token') {
      void handleDiscordTokenHttp(req, res);
      return;
    }
    if (url.pathname === '/api/rooms' && req.method === 'GET') {
      const modeFilter = url.searchParams.get('mode') || 'any';
      const includePassword = url.searchParams.get('includePassword') !== '0';
      const body = JSON.stringify({
        region: HUB_REGION,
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
    applyCors(req, res);
    if (!isAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'origin_forbidden', message: 'Origin not allowed' }));
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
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
  const strippedPathname = stripProxyPrefix(url.pathname);
  if (strippedPathname !== url.pathname) {
    url.pathname = strippedPathname;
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
