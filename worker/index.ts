import { DurableObject } from 'cloudflare:workers';
import routeData from '../room-hub/route.json';
import { AccountDO } from './auth';
import { handleDiscordTokenRequest, stripProxyPrefix } from './discord';
import { checkProfanity, sanitizeRoomName, sanitizeText } from './moderation';

export { AccountDO };

const MAX_ROOM_PLAYERS = 4;
const MAX_MESSAGE_BYTES = 8192;
const GRACE_MS = 30_000;
const RESET_VOTE_MS = 10_000;
const SUMMIT_POSE_MAX_AGE_MS = 1500;
const CHASE_CAPTURE_DIST = 1.45;
const CHASE_CAPTURE_MAX_COMP = 0.45;
const CHASE_CAPTURE_MAX_DIST = 1.9;
const CHASE_POSE_MAX_AGE_MS = 2500;
const CHASE_DEFAULT_LEAD = 30;
const CHASE_DEFAULT_HEAD_START_MS = 6000;
const CHASE_DEFAULT_DURATION_MS = 180_000;
const DIRECTORY_TTL_MS = 2 * 60 * 60 * 1000;
const DO_LOCATION_HINT: DurableObjectLocationHint = 'apac';
const DO_APAC_OPTIONS: DurableObjectNamespaceGetDurableObjectOptions = { locationHint: DO_LOCATION_HINT };
const DIRECTORY_SINGLETON_NAME = 'directory-apac-v1';
const ROOM_ID_RE = /^[a-z0-9_-]{1,32}$/i;
const V2_ROOM_ID_RE = /^[a-z0-9]{1,32}$/i;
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

const CF_PREFIX = 'c'; // Distinct namespace: Cloudflare fallback rooms always start with 'c'
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

const CHECKPOINTS = routeData.checkpoints;
const CHECKPOINT_IDS = CHECKPOINTS.map((cp) => cp.id);
const CRUMBLE_IDS = new Set(routeData.crumbleIds);
const CRUMBLE_CYCLE_MS = routeData.crumbleCycleMs;
const VOID_RESET_Y = routeData.voidResetY;
const FOOT_OFFSET = routeData.footOffset;
const VALID_ANIMS = [
  'idle', 'walk', 'run', 'jump_start', 'jump_ascend', 'jump_apex', 'fall',
  'land', 'ledge_hang', 'ledge_shimmy', 'ledge_mantle', 'dangle', 'brace',
] as const;
const ANIM_TO_INDEX = new Map<string, number>(VALID_ANIMS.map((name, idx) => [name, idx]));

interface PeerAttachment {
  clientId: string;
  roomId: string;
  slot: number;
  joinedAt: number;
}

interface IncomingClientMessage {
  type?: unknown;
  payload?: unknown;
  ts?: unknown;
  ready?: unknown;
  casual?: unknown;
  public?: unknown;
  mode?: unknown;
  chaseLeadMeters?: unknown;
  chaseDurationMs?: unknown;
  roomName?: unknown;
  password?: unknown;
  slot?: unknown;
  t?: unknown;
  i?: unknown;
  k?: unknown;
  p?: unknown;
  v?: unknown;
  y?: unknown;
  f?: unknown;
  a?: unknown;
}

interface CompactStateWire {
  t: 's';
  i?: number;
  k: number;
  p: [number, number, number];
  v: [number, number, number];
  y: number;
  f: number;
  a: number;
}

interface ValidatedPlayerState {
  tick: number;
  id: number;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  grounded: boolean;
  bracing: boolean;
  animState: string;
}

interface PublicRoomEntry {
  roomId: string;
  roomName: string;
  hostName: string;
  count: number;
  maxPlayers: number;
  casual: boolean;
  mode: 'coop' | 'chase';
  region: 'cf';
  hasPassword: boolean;
  chaseLeadMeters: 20 | 30 | 40;
  updatedAt: number;
}

interface ChaseResult {
  winner: 'runner' | 'chasers';
  reason: 'caught' | 'summit' | 'survived';
  catcherSlot?: number;
  runnerSlot: number;
  elapsedMs: number;
  runnerAltitude: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface V2Member {
  ws: WebSocket | null;
  slot: number;
  name: string;
  token: string;
  ready: boolean;
  loaded: boolean;
  state: ValidatedPlayerState | null;
  stateRaw: string | null;
  stateAt: number;
  summitAt: number | null;
  timer: ReturnType<typeof setTimeout> | null;
}

function normalizeMode(raw: unknown): 'coop' | 'chase' {
  return raw === 'chase' ? 'chase' : 'coop';
}

function normalizeChaseLead(raw: unknown): 20 | 30 | 40 {
  const n = Number(raw);
  return n === 20 || n === 30 || n === 40 ? n : CHASE_DEFAULT_LEAD;
}

function normalizeChaseHeadStartMs(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return CHASE_DEFAULT_HEAD_START_MS;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(15_000, Math.round(n))) : CHASE_DEFAULT_HEAD_START_MS;
}

function normalizeChaseDurationMs(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return CHASE_DEFAULT_DURATION_MS;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(1000, Math.min(600_000, Math.round(n))) : CHASE_DEFAULT_DURATION_MS;
}

interface ResetVote {
  slots: number[];
  untilMs: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileOriginWildcard(pattern: string): RegExp | null {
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

type OriginMatcher = (origin: string | null) => boolean;

function buildOriginMatcher(entries: readonly string[]): OriginMatcher {
  const exact = new Set<string>();
  const wildcardSources = new Set<string>();
  const wildcards: RegExp[] = [];

  for (const raw of entries) {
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

  return (origin: string | null): boolean => {
    if (!origin) return true;
    if (origin.length > MAX_ORIGIN_LENGTH) return false;
    if (exact.has(origin.toLowerCase())) return true;
    for (const re of wildcards) {
      if (re.test(origin)) return true;
    }
    return LOCAL_ORIGIN_RE.test(origin);
  };
}

const DEFAULT_ORIGIN_MATCHER = buildOriginMatcher(DEFAULT_ALLOWED_ORIGINS);
let cachedExtraRaw = '';
let cachedOriginMatcher: OriginMatcher = DEFAULT_ORIGIN_MATCHER;

function getOriginMatcher(extraOrigins?: string): OriginMatcher {
  const raw = (extraOrigins || '').trim();
  if (!raw) return DEFAULT_ORIGIN_MATCHER;
  if (raw !== cachedExtraRaw) {
    const extras = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    cachedExtraRaw = raw;
    cachedOriginMatcher = buildOriginMatcher([...DEFAULT_ALLOWED_ORIGINS, ...extras]);
  }
  return cachedOriginMatcher;
}

function isAllowedOrigin(origin: string | null, extraOrigins?: string): boolean {
  return getOriginMatcher(extraOrigins)(origin);
}

function corsHeaders(origin: string | null, extraOrigins?: string): Headers {
  const headers = new Headers();
  headers.set('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin, extraOrigins)) {
    headers.set('Access-Control-Allow-Origin', origin);
  } else if (!origin) {
    headers.set('Access-Control-Allow-Origin', '*');
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  return headers;
}

function withCors(response: Response, origin: string | null, extraOrigins?: string): Response {
  const headers = new Headers(response.headers);
  const cors = corsHeaders(origin, extraOrigins);
  cors.forEach((value, key) => headers.set(key, value));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function hashRoomPassword(raw: string): Promise<string | null> {
  const clean = raw.trim().slice(0, 32);
  if (!clean) return null;
  const saltBytes = new Uint8Array(8);
  crypto.getRandomValues(saltBytes);
  let salt = '';
  for (let i = 0; i < saltBytes.length; i++) salt += saltBytes[i].toString(16).padStart(2, '0');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${clean}`));
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, '0');
  return `${salt}:${hex}`;
}

async function verifyRoomPassword(raw: string | null, stored: string | null): Promise<boolean> {
  if (!stored) return true;
  if (!raw) return false;
  const idx = stored.indexOf(':');
  if (idx <= 0) return false;
  const salt = stored.slice(0, idx);
  const expected = stored.slice(idx + 1);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${salt}:${raw.trim().slice(0, 32)}`)
  );
  const arr = new Uint8Array(digest);
  let actual = '';
  for (let i = 0; i < arr.length; i++) actual += arr[i].toString(16).padStart(2, '0');
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

function sanitizeRoomId(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  return ROOM_ID_RE.test(cleaned) ? cleaned : null;
}

function generateCfRoomId(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  let id = CF_PREFIX;
  for (let i = 0; i < 5; i++) id += BASE36[bytes[i] % BASE36.length];
  return id;
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function playerName(raw: string | null, slot: number): string {
  return sanitizeText(raw, 16) || '旅人' + (slot + 1);
}

function bounded(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function vector(v: unknown): Vec3 | null {
  if (!v || typeof v !== 'object') return null;
  const obj = v as Record<string, unknown>;
  if (!bounded(obj.x, -10000, 10000) || !bounded(obj.y, -10000, 10000) || !bounded(obj.z, -10000, 10000)) {
    return null;
  }
  return { x: obj.x, y: obj.y, z: obj.z };
}

function round3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}

function round2(n: number): number {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

function encodeCompactState(state: ValidatedPlayerState, slot: number): CompactStateWire {
  const a = ANIM_TO_INDEX.get(state.animState) ?? 0;
  const f = (state.grounded ? 1 : 0) | (state.bracing ? 2 : 0);
  return {
    t: 's',
    i: slot,
    k: state.tick,
    p: [round3(state.position.x), round3(state.position.y), round3(state.position.z)],
    v: [round2(state.velocity.x), round2(state.velocity.y), round2(state.velocity.z)],
    y: round3(state.yaw),
    f,
    a,
  };
}

function decodeCompactState(msg: IncomingClientMessage, slot: number): ValidatedPlayerState | null {
  if (msg.t !== 's') return null;
  if (typeof msg.k !== 'number' || !Number.isSafeInteger(msg.k) || msg.k < 0) return null;
  if (!Array.isArray(msg.p) || msg.p.length !== 3 || !Array.isArray(msg.v) || msg.v.length !== 3) {
    return null;
  }
  const [px, py, pz] = msg.p;
  const [vx, vy, vz] = msg.v;
  if (
    !bounded(px, -10000, 10000) ||
    !bounded(py, -10000, 10000) ||
    !bounded(pz, -10000, 10000) ||
    !bounded(vx, -10000, 10000) ||
    !bounded(vy, -10000, 10000) ||
    !bounded(vz, -10000, 10000) ||
    !bounded(msg.y, -10000, 10000)
  ) {
    return null;
  }
  if (typeof msg.f !== 'number' || !Number.isInteger(msg.f) || msg.f < 0 || msg.f > 3) {
    return null;
  }
  if (
    typeof msg.a !== 'number' ||
    !Number.isInteger(msg.a) ||
    msg.a < 0 ||
    msg.a >= VALID_ANIMS.length
  ) {
    return null;
  }
  return {
    tick: msg.k,
    id: slot,
    position: { x: round3(px), y: round3(py), z: round3(pz) },
    velocity: { x: round2(vx), y: round2(vy), z: round2(vz) },
    yaw: round3(msg.y),
    grounded: (msg.f & 1) !== 0,
    bracing: (msg.f & 2) !== 0,
    animState: VALID_ANIMS[msg.a],
  };
}

function computeChaseEffectiveCaptureDist(
  rPos: Vec3,
  rVel: Vec3,
  rStateAt: number,
  cPos: Vec3,
  cVel: Vec3,
  cStateAt: number,
  dist3D: number
): number {
  if (dist3D <= CHASE_CAPTURE_DIST) return CHASE_CAPTURE_DIST;
  if (dist3D > CHASE_CAPTURE_MAX_DIST) return CHASE_CAPTURE_DIST;
  const poseAgeGapSec = Math.abs(rStateAt - cStateAt) / 1000;
  const invDist = dist3D > 1e-6 ? 1 / dist3D : 0;
  const closingSpeed = Math.max(
    0,
    ((cVel.x - rVel.x) * (rPos.x - cPos.x) +
      (cVel.y - rVel.y) * (rPos.y - cPos.y) +
      (cVel.z - rVel.z) * (rPos.z - cPos.z)) *
      invDist
  );
  if (poseAgeGapSec <= 0.001 && closingSpeed <= 0.25) {
    return CHASE_CAPTURE_DIST;
  }
  const comp = Math.min(CHASE_CAPTURE_MAX_COMP, poseAgeGapSec * closingSpeed * 0.5 + 0.12);
  return Math.min(CHASE_CAPTURE_MAX_DIST, CHASE_CAPTURE_DIST + comp);
}

function validateGamePacket(
  type: 'state' | 'pull' | 'chain' | 'event',
  raw: unknown,
  slot: number,
  count: number,
  elapsedMs: number
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.tick !== 'number' || !Number.isSafeInteger(p.tick) || p.tick < 0) return null;
  const tick = p.tick;

  switch (type) {
    case 'state': {
      const position = vector(p.position);
      const velocity = vector(p.velocity);
      if (
        !position ||
        !velocity ||
        !bounded(p.yaw, -10000, 10000) ||
        typeof p.grounded !== 'boolean' ||
        typeof p.bracing !== 'boolean' ||
        typeof p.animState !== 'string' ||
        !ANIM_TO_INDEX.has(p.animState)
      ) {
        return null;
      }
      return {
        tick,
        id: slot,
        position,
        velocity,
        yaw: p.yaw,
        grounded: p.grounded,
        bracing: p.bracing,
        animState: p.animState,
      };
    }
    case 'pull': {
      const anchorPos = vector(p.anchorPos);
      if (
        !anchorPos ||
        typeof p.active !== 'boolean' ||
        !bounded(p.effectiveLength, 1, 6) ||
        typeof p.targetSlot !== 'number' ||
        !Number.isInteger(p.targetSlot) ||
        Math.abs(p.targetSlot - slot) !== 1 ||
        p.targetSlot < 0 ||
        p.targetSlot >= count
      ) {
        return null;
      }
      return {
        tick,
        fromSlot: slot,
        targetSlot: p.targetSlot,
        active: p.active,
        effectiveLength: p.effectiveLength,
        anchorPos,
      };
    }
    case 'chain': {
      if (!Array.isArray(p.segments) || p.segments.length !== count - 1 || p.partySize !== count || !bounded(p.maxTension, 0, 1)) {
        return null;
      }
      const segments: Record<string, unknown>[] = [];
      for (let i = 0; i < p.segments.length; i++) {
        const s = p.segments[i] as Record<string, unknown> | null;
        if (
          !s ||
          s.fromId !== i ||
          s.toId !== i + 1 ||
          !bounded(s.distance, 0, 10000) ||
          !bounded(s.effectiveLength, 1, 6) ||
          !bounded(s.tension, 0, 1) ||
          !(s.winchingBy === null || s.winchingBy === i || s.winchingBy === i + 1)
        ) {
          return null;
        }
        segments.push({
          fromId: s.fromId,
          toId: s.toId,
          distance: s.distance,
          effectiveLength: s.effectiveLength,
          tension: s.tension,
          winchingBy: s.winchingBy,
        });
      }
      return { tick, partySize: count, maxTension: p.maxTension, segments };
    }
    case 'event': {
      if (typeof p.type !== 'string') return null;
      const event: Record<string, unknown> = { type: p.type, tick, elapsedMs };
      if (p.type === 'crumble_trigger' && typeof p.platformId === 'string' && CRUMBLE_IDS.has(p.platformId)) {
        return { ...event, platformId: p.platformId };
      }
      if (p.altitude !== undefined) {
        if (!bounded(p.altitude, 0, 1000)) return null;
        event.altitude = p.altitude;
      }
      if (
        p.type === 'checkpoint_activate' &&
        typeof p.checkpointId === 'string' &&
        p.checkpointId !== 'summit' &&
        CHECKPOINT_IDS.indexOf(p.checkpointId) > 0
      ) {
        return { ...event, checkpointId: p.checkpointId };
      }
      if (p.type === 'summit_reached' && (p.checkpointId === undefined || p.checkpointId === 'summit')) {
        return { ...event, checkpointId: 'summit' };
      }
      return null;
    }
  }
}

function isLaterCheckpoint(next: string, current: string): boolean {
  return CHECKPOINT_IDS.indexOf(next) > CHECKPOINT_IDS.indexOf(current);
}

function standingOn(state: ValidatedPlayerState) {
  if (!state.grounded) return undefined;
  const pos = state.position;
  const footY = pos.y - FOOT_OFFSET;
  return CHECKPOINTS.find(
    (cp) =>
      Math.abs(footY - cp.y) <= 0.3 &&
      Math.abs(pos.x - cp.x) <= cp.width * 0.48 &&
      Math.abs(pos.z - cp.z) <= cp.depth * 0.48
  );
}

function sendJson(ws: WebSocket | null, packet: Record<string, unknown>): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(packet));
  } catch {
    // closed or errored socket handled by close listener
  }
}

function rejectWsUpgrade(code: number, errorCode: string, message: string): Response {
  const pair = new WebSocketPair();
  const client = pair[0];
  const server = pair[1];
  server.accept();
  sendJson(server, {
    type: 'error', code: errorCode, message,
    ...(errorCode === 'room_full' ? { maxPlayers: MAX_ROOM_PLAYERS } : {}),
  });
  try {
    server.close(code, errorCode);
  } catch {
    // ignore
  }
  return new Response(null, { status: 101, webSocket: client });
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
 * Global public-room directory for Cloudflare fallback v2 (`action=list`).
 */
export class DirectoryDO extends DurableObject<Env> {
  private entries = new Map<string, PublicRoomEntry>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private prune(now = Date.now()): void {
    for (const [id, entry] of this.entries) {
      if (now - entry.updatedAt > DIRECTORY_TTL_MS) {
        this.entries.delete(id);
      }
    }
  }

  private serializeRooms(modeFilter?: string | null, includePassword = true) {
    this.prune();
    const list: Array<Omit<PublicRoomEntry, 'updatedAt'>> = [];
    for (const e of this.entries.values()) {
      if (modeFilter === 'coop' && e.mode !== 'coop') continue;
      if (modeFilter === 'chase' && e.mode !== 'chase') continue;
      if (!includePassword && e.hasPassword) continue;
      list.push({
        roomId: e.roomId,
        roomName: e.roomName,
        hostName: e.hostName,
        count: e.count,
        maxPlayers: e.maxPlayers,
        casual: e.casual,
        mode: e.mode,
        region: 'cf',
        hasPassword: e.hasPassword,
        chaseLeadMeters: e.chaseLeadMeters,
      });
    }
    return list;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const modeFilter = url.searchParams.get('mode');
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      const rooms = this.serializeRooms(modeFilter, true);
      sendJson(server, { type: 'list', rooms });
      try {
        server.close(1000, 'Listed');
      } catch {
        // ignore
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/list' && request.method === 'GET') {
      const modeFilter = url.searchParams.get('mode');
      const includePassword = url.searchParams.get('includePassword') !== '0';
      return Response.json(
        { region: 'cf', rooms: this.serializeRooms(modeFilter, includePassword) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/quickmatch-pick' && request.method === 'GET') {
      this.prune();
      const modeFilter = url.searchParams.get('mode') || 'any';
      const candidates = [...this.entries.values()]
        .filter((e) => {
          if (e.hasPassword) return false;
          if (e.count >= e.maxPlayers) return false;
          if (modeFilter === 'coop' && e.mode !== 'coop') return false;
          if (modeFilter === 'chase' && e.mode !== 'chase') return false;
          return true;
        })
        .sort((a, b) => b.count - a.count || b.updatedAt - a.updatedAt)
        .map((e) => e.roomId);
      return Response.json({ candidates });
    }

    if (url.pathname === '/upsert' && request.method === 'POST') {
      const body = (await request.json()) as {
        roomId: string;
        roomName?: string;
        hostName: string;
        count: number;
        maxPlayers?: number;
        casual: boolean;
        mode?: 'coop' | 'chase';
        hasPassword?: boolean;
        chaseLeadMeters?: 20 | 30 | 40;
      };
      this.entries.set(body.roomId, {
        roomId: body.roomId,
        roomName: body.roomName || `${body.hostName}的房间`,
        hostName: body.hostName,
        count: body.count,
        maxPlayers: body.maxPlayers ?? MAX_ROOM_PLAYERS,
        casual: body.casual,
        mode: body.mode === 'chase' ? 'chase' : 'coop',
        region: 'cf',
        hasPassword: Boolean(body.hasPassword),
        chaseLeadMeters: normalizeChaseLead(body.chaseLeadMeters),
        updatedAt: Date.now(),
      });
      return new Response('ok');
    }

    if (url.pathname === '/delete' && request.method === 'POST') {
      const body = (await request.json()) as { roomId: string };
      this.entries.delete(body.roomId);
      return new Response('ok');
    }

    return new Response('Not found', { status: 404 });
  }
}

/**
 * Per-room Cloudflare Durable Object (`RoomDO`).
 * Supports BOTH:
 * - Legacy Protocol v1 (`?room=<id>`) using WebSocket Hibernation API
 * - Protocol v2 (`?v=2&action=create|join|resume&...`) with full lobby, round, reset-vote,
 *   checkpoint/summit validation, and 30 s reconnect-grace parity with `room-hub/sessions.mjs`.
 */
export class RoomDO extends DurableObject<Env> {
  // V2 in-memory room state (one RoomDO instance per `v2:<roomId>`)
  private v2Id: string | null = null;
  private v2Members: V2Member[] = [];
  private v2Host: V2Member | null = null;
  private v2Runner: V2Member | null = null;
  private v2Mode: 'coop' | 'chase' = 'coop';
  private v2Phase: 'lobby' | 'loading' | 'playing' | 'finished' = 'lobby';
  private v2Casual = true;
  private v2Public = false;
  private v2RoomName = '';
  private v2PasswordHash: string | null = null;
  private v2ChaseLeadMeters: 20 | 30 | 40 = CHASE_DEFAULT_LEAD;
  private v2ChaseHeadStartMs = CHASE_DEFAULT_HEAD_START_MS;
  private v2ChaseDurationMs = CHASE_DEFAULT_DURATION_MS;
  private v2ChaseResult: ChaseResult | null = null;
  private v2ChaseTimer: ReturnType<typeof setTimeout> | null = null;
  private v2Round = 0;
  private v2Accumulated = 0;
  private v2RunningSince: number | null = null;
  private v2CheckpointId = 'start';
  private v2LastResetMs = -1;
  private v2Crumbles = new Map<string, { type: 'event'; slot: number; payload: Record<string, unknown> }>();
  private v2ResetVote: ResetVote | null = null;
  private v2VoteTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  private get v2ElapsedMs(): number {
    const delta = this.v2RunningSince === null ? 0 : Math.max(0, Date.now() - this.v2RunningSince);
    return Math.floor(this.v2Accumulated + delta);
  }

  private get v2Joinable(): boolean {
    return this.v2Phase === 'lobby' && Boolean(this.v2Host?.ws) && this.v2Members.length < MAX_ROOM_PLAYERS;
  }

  private v2ClearChaseTimer(): void {
    if (this.v2ChaseTimer !== null) {
      clearTimeout(this.v2ChaseTimer);
      this.v2ChaseTimer = null;
    }
  }

  private v2ScheduleChaseTimer(): void {
    this.v2ClearChaseTimer();
    if (this.v2Mode !== 'chase' || this.v2Phase !== 'playing' || this.v2RunningSince === null) return;
    const remaining = Math.max(0, this.v2ChaseDurationMs - this.v2ElapsedMs);
    this.v2ChaseTimer = setTimeout(() => {
      this.v2ChaseTimer = null;
      if (this.v2Mode !== 'chase' || this.v2Phase !== 'playing' || this.v2RunningSince === null) return;
      if (this.v2ElapsedMs < this.v2ChaseDurationMs - 15) {
        this.v2ScheduleChaseTimer();
        return;
      }
      const rPos = this.v2Runner?.state?.position;
      const alt = rPos ? Math.max(0, rPos.y - FOOT_OFFSET) : this.v2ChaseLeadMeters;
      this.v2FinishChase('runner', 'survived', undefined, alt, 0);
    }, remaining);
  }

  private v2EnsureRunner(): void {
    if (!this.v2Members.length) {
      this.v2Runner = null;
      return;
    }
    if (!this.v2Runner || !this.v2Members.includes(this.v2Runner)) {
      this.v2Runner = this.v2Host ?? this.v2Members[0];
    }
  }

  private syncDirectory(): void {
    const roomId = this.v2Id;
    if (!roomId) return;
    const dir = this.env.DIRECTORY.getByName(DIRECTORY_SINGLETON_NAME, DO_APAC_OPTIONS);
    const shouldList = this.v2Members.length > 0 && this.v2Public && this.v2Joinable && this.v2Host;
    const task = shouldList
      ? dir.fetch('https://dir/upsert', {
          method: 'POST',
          body: JSON.stringify({
            roomId,
            roomName: this.v2RoomName || `${this.v2Host!.name}的房间`,
            hostName: this.v2Host!.name,
            count: this.v2Members.length,
            maxPlayers: MAX_ROOM_PLAYERS,
            casual: this.v2Casual,
            mode: this.v2Mode,
            hasPassword: Boolean(this.v2PasswordHash),
            chaseLeadMeters: this.v2ChaseLeadMeters,
          }),
        })
      : dir.fetch('https://dir/delete', {
          method: 'POST',
          body: JSON.stringify({ roomId }),
        });
    this.ctx.waitUntil(task.catch(() => {}));
  }

  private v2ClearVote(): void {
    if (this.v2VoteTimer !== null) {
      clearTimeout(this.v2VoteTimer);
      this.v2VoteTimer = null;
    }
    this.v2ResetVote = null;
  }

  private v2ToLobby(): void {
    this.v2ClearVote();
    this.v2ClearChaseTimer();
    this.v2Phase = 'lobby';
    this.v2Accumulated = 0;
    this.v2RunningSince = null;
    this.v2CheckpointId = 'start';
    this.v2LastResetMs = -1;
    this.v2ChaseResult = null;
    this.v2Crumbles.clear();
    this.v2EnsureRunner();
    for (const m of this.v2Members) {
      m.ready = m === this.v2Host;
      m.loaded = false;
      m.state = null;
      m.stateRaw = null;
      m.stateAt = -1;
      m.summitAt = null;
    }
  }

  private v2Pause(): void {
    this.v2ClearVote();
    this.v2ClearChaseTimer();
    for (const m of this.v2Members) m.summitAt = null;
    if (this.v2RunningSince === null) return;
    this.v2Accumulated += Math.max(0, Date.now() - this.v2RunningSince);
    this.v2RunningSince = null;
  }

  private v2Publish(): void {
    if (!this.v2Host || !this.v2Id) return;
    this.v2EnsureRunner();
    const runnerSlot = this.v2Runner ? this.v2Runner.slot : 0;
    const session = {
      type: 'session',
      roomId: this.v2Id,
      roomName: this.v2RoomName || `${this.v2Host.name}的房间`,
      hasPassword: Boolean(this.v2PasswordHash),
      hostSlot: this.v2Host.slot,
      mode: this.v2Mode,
      runnerSlot,
      chaseLeadMeters: this.v2ChaseLeadMeters,
      chaseHeadStartMs: this.v2ChaseHeadStartMs,
      chaseDurationMs: this.v2ChaseDurationMs,
      chaseResult: this.v2ChaseResult,
      members: this.v2Members.map((m) => ({
        slot: m.slot,
        name: m.name,
        ready: m.ready,
        online: Boolean(m.ws),
        loaded: m.loaded,
        role: this.v2Mode === 'chase' ? (m === this.v2Runner ? 'runner' : 'chaser') : 'coop',
      })),
      phase: this.v2Phase,
      public: this.v2Public,
      casual: this.v2Casual,
      round: this.v2Round,
      checkpointId: this.v2CheckpointId,
      lastResetMs: this.v2LastResetMs,
      resetVote: this.v2ResetVote,
      elapsedMs: this.v2ElapsedMs,
      serverTime: Date.now(),
    };
    for (const m of this.v2Members) {
      sendJson(m.ws, { ...session, slot: m.slot, token: m.token });
    }
    this.syncDirectory();
  }

  private v2BroadcastRaw(raw: string, except?: V2Member): void {
    for (const m of this.v2Members) {
      if (m === except) continue;
      const ws = m.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) continue;
      try {
        ws.send(raw);
      } catch {
        // closed or errored socket handled by close listener
      }
    }
  }

  private v2Broadcast(packet: Record<string, unknown>, except?: V2Member): void {
    this.v2BroadcastRaw(JSON.stringify(packet), except);
  }

  private v2Error(ws: WebSocket | null, message: string, code?: number, errorCode = 'invalid_action'): void {
    sendJson(ws, { type: 'error', code: errorCode, message });
    if (ws && code) {
      try {
        ws.close(code, errorCode);
      } catch {
        // ignore
      }
    }
  }

  private v2Attach(member: V2Member, ws: WebSocket): void {
    const previous = member.ws;
    member.ws = ws;
    if (previous) {
      try {
        previous.close(4009, 'Session resumed elsewhere');
      } catch {
        // ignore
      }
    }

    ws.addEventListener('message', (ev) => {
      if (member.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
      if (typeof ev.data !== 'string' || ev.data.length > MAX_MESSAGE_BYTES) {
        this.v2Error(ws, '消息格式或长度不正确。', undefined, 'invalid_message');
        return;
      }
      let msg: IncomingClientMessage;
      try {
        msg = JSON.parse(ev.data) as IncomingClientMessage;
      } catch {
        this.v2Error(ws, '消息格式不正确。', undefined, 'invalid_message');
        return;
      }
      if (msg && msg.t === 's') {
        this.v2PlayCompactState(member, msg);
        return;
      }
      if (!msg || typeof msg.type !== 'string') {
        this.v2Error(ws, '缺少消息类型。', undefined, 'invalid_message');
        return;
      }
      this.v2Handle(member, msg);
    });

    const onDisconnect = () => {
      if (member.ws !== ws) return;
      this.v2Pause();
      member.loaded = false;
      member.ws = null;
      if (member.timer !== null) clearTimeout(member.timer);
      member.timer = setTimeout(() => this.v2Remove(member, false), GRACE_MS);
      this.v2Publish();
    };
    ws.addEventListener('close', onDisconnect);
    ws.addEventListener('error', onDisconnect);

    this.v2Publish();
  }

  private v2Remove(member: V2Member, kicked: boolean): void {
    if (member.timer !== null) {
      clearTimeout(member.timer);
      member.timer = null;
    }
    const idx = this.v2Members.indexOf(member);
    if (idx === -1) return;
    this.v2Members.splice(idx, 1);
    const ws = member.ws;
    member.ws = null;
    if (kicked && ws) {
      this.v2Error(ws, '房主已将你移出房间。', 4003, 'kicked');
    } else if (ws) {
      try {
        ws.close(1000, 'Left room');
      } catch {
        // ignore
      }
    }
    if (this.v2Members.length === 0) {
      this.v2ClearVote();
      this.v2ClearChaseTimer();
      const oldId = this.v2Id;
      this.v2Id = null;
      this.v2Host = null;
      this.v2Runner = null;
      this.v2RoomName = '';
      this.v2PasswordHash = null;
      if (oldId) {
        this.ctx.waitUntil(
          this.env.DIRECTORY.getByName(DIRECTORY_SINGLETON_NAME, DO_APAC_OPTIONS)
            .fetch('https://dir/delete', { method: 'POST', body: JSON.stringify({ roomId: oldId }) })
            .catch(() => {})
        );
      }
      return;
    }
    if (member === this.v2Host) {
      this.v2Host = this.v2Members.find((m) => m.ws) ?? this.v2Members[0];
    }
    if (member === this.v2Runner) {
      this.v2Runner = this.v2Host;
    }
    this.v2ToLobby();
    this.v2Publish();
  }

  private v2Vote(slot: number): void {
    const now = this.v2ElapsedMs;
    if (!this.v2ResetVote || now >= this.v2ResetVote.untilMs) {
      this.v2ClearVote();
      const vote: ResetVote = { slots: [], untilMs: now + RESET_VOTE_MS };
      this.v2ResetVote = vote;
      const expire = () => {
        if (this.v2ResetVote !== vote) return;
        const remaining = vote.untilMs - this.v2ElapsedMs;
        if (remaining > 0) {
          this.v2VoteTimer = setTimeout(expire, remaining);
          return;
        }
        this.v2ClearVote();
        this.v2Publish();
      };
      this.v2VoteTimer = setTimeout(expire, RESET_VOTE_MS);
    }
    if (this.v2ResetVote.slots.includes(slot)) return;
    this.v2ResetVote.slots.push(slot);
    if (this.v2ResetVote.slots.length === this.v2Members.length) {
      this.v2Respawn(slot, now);
      return;
    }
    this.v2Publish();
  }

  private v2Respawn(slot: number, elapsedMs: number): void {
    this.v2ClearVote();
    this.v2LastResetMs = elapsedMs;
    this.v2Crumbles.clear();
    for (const m of this.v2Members) {
      m.state = null;
      m.stateRaw = null;
      m.stateAt = -1;
      m.summitAt = null;
    }
    this.v2Broadcast({
      type: 'event',
      slot,
      payload: { type: 'respawn', tick: 0, checkpointId: this.v2CheckpointId, elapsedMs },
    });
    this.v2Publish();
  }

  private v2Handle(member: V2Member, msg: IncomingClientMessage): void {
    const ws = member.ws;
    const isHost = member === this.v2Host;
    const inLobby = this.v2Phase === 'lobby';
    switch (msg.type) {
      case 'ping':
        sendJson(ws, {
          type: 'pong',
          ts: typeof msg.ts === 'number' && Number.isFinite(msg.ts) ? msg.ts : Date.now(),
          elapsedMs: this.v2ElapsedMs,
          serverTime: Date.now(),
        });
        return;
      case 'leave':
        this.v2Remove(member, false);
        return;
      case 'kick': {
        if (!isHost || !inLobby) {
          this.v2Error(ws, '只有房主能在大厅移出队员。', undefined, 'forbidden');
          return;
        }
        const target = this.v2Members.find((m) => m.slot === msg.slot);
        if (!target || target === member) {
          this.v2Error(ws, '请选择其他队员。', undefined, 'invalid_state');
          return;
        }
        this.v2Remove(target, true);
        return;
      }
      case 'ready':
        if (!inLobby || isHost || typeof msg.ready !== 'boolean') {
          this.v2Error(ws, '目前无法更改准备状态。', undefined, 'invalid_state');
          return;
        }
        member.ready = msg.ready;
        break;
      case 'settings':
        if (!isHost || !inLobby) {
          this.v2Error(ws, '只有房主能在大厅修改设置。', undefined, 'forbidden');
          return;
        }
        if (
          (msg.public !== undefined && typeof msg.public !== 'boolean') ||
          (msg.casual !== undefined && typeof msg.casual !== 'boolean') ||
          (msg.mode !== undefined && msg.mode !== 'coop' && msg.mode !== 'chase') ||
          (msg.chaseLeadMeters !== undefined && ![20, 30, 40].includes(Number(msg.chaseLeadMeters))) ||
          (msg.roomName !== undefined && typeof msg.roomName !== 'string') ||
          (msg.password !== undefined && typeof msg.password !== 'string')
        ) {
          this.v2Error(ws, '房间设置无效。', undefined, 'invalid_settings');
          return;
        }
        if (typeof msg.roomName === 'string') {
          const nameCheck = sanitizeRoomName(msg.roomName);
          if (!nameCheck.ok) {
            this.v2Error(ws, nameCheck.reason || '房间名称包含敏感词。', undefined, 'profanity_rejected');
            return;
          }
          this.v2RoomName = nameCheck.value;
        }
        if (msg.public !== undefined) this.v2Public = msg.public;
        {
          let rulesChanged = false;
          if (msg.casual !== undefined && this.v2Casual !== msg.casual) {
            this.v2Casual = msg.casual;
            rulesChanged = true;
          }
          if (msg.mode !== undefined && this.v2Mode !== msg.mode) {
            this.v2Mode = msg.mode;
            if (this.v2Mode === 'chase') this.v2EnsureRunner();
            rulesChanged = true;
          }
          if (msg.chaseLeadMeters !== undefined) {
            const lead = normalizeChaseLead(msg.chaseLeadMeters);
            if (this.v2ChaseLeadMeters !== lead) {
              this.v2ChaseLeadMeters = lead;
              rulesChanged = true;
            }
          }
          if (msg.chaseDurationMs !== undefined) {
            this.v2ChaseDurationMs = normalizeChaseDurationMs(msg.chaseDurationMs);
          }
          if (rulesChanged) {
            for (const m of this.v2Members) m.ready = m === this.v2Host;
          }
        }
        if (typeof msg.password === 'string') {
          const rawPw = msg.password;
          this.ctx.waitUntil(
            hashRoomPassword(rawPw).then((hashed) => {
              this.v2PasswordHash = hashed;
              this.v2Publish();
            })
          );
          return;
        }
        break;
      case 'assignRole': {
        if (!isHost || !inLobby || this.v2Mode !== 'chase') {
          this.v2Error(ws, '只能在追逐模式大厅中指定逃跑者。', undefined, 'forbidden');
          return;
        }
        const target = this.v2Members.find((m) => m.slot === msg.slot);
        if (!target) {
          this.v2Error(ws, '未找到对应玩家槽位。', undefined, 'invalid_state');
          return;
        }
        this.v2Runner = target;
        break;
      }
      case 'swapAndRematch': {
        if (!isHost || this.v2Mode !== 'chase' || this.v2Phase !== 'finished') {
          this.v2Error(ws, '当前无法交换角色重开。', undefined, 'forbidden');
          return;
        }
        if (this.v2Members.length < 2 || this.v2Members.some((m) => !m.ws)) {
          this.v2Error(ws, '需要至少两位在线玩家才能重开。', undefined, 'need_two_players');
          return;
        }
        this.v2ClearVote();
        this.v2ClearChaseTimer();
        this.v2Members.sort((a, b) => a.slot - b.slot);
        this.v2Members.forEach((m, slot) => {
          m.slot = slot;
        });
        const curIdx = Math.max(0, this.v2Runner ? this.v2Members.indexOf(this.v2Runner) : 0);
        this.v2Runner = this.v2Members[(curIdx + 1) % this.v2Members.length];
        this.v2Accumulated = 0;
        this.v2RunningSince = null;
        this.v2CheckpointId = 'start';
        this.v2LastResetMs = -1;
        this.v2ChaseResult = null;
        this.v2Crumbles.clear();
        for (const m of this.v2Members) {
          m.loaded = false;
          m.state = null;
          m.stateRaw = null;
          m.stateAt = -1;
          m.summitAt = null;
        }
        this.v2Phase = 'loading';
        this.v2Round++;
        break;
      }
      case 'start':
        if (!isHost || !inLobby) {
          this.v2Error(ws, '请由房主在大厅开始游戏。', undefined, 'forbidden');
          return;
        }
        if (this.v2Members.length < 2) {
          this.v2Error(ws, '至少需要两位玩家才能开始。', undefined, 'need_two_players');
          return;
        }
        if (this.v2Members.some((m) => !m.ws || !m.ready)) {
          this.v2Error(ws, '请等所有队员上线并准备。', undefined, 'members_not_ready');
          return;
        }
        this.v2Members.sort((a, b) => a.slot - b.slot);
        this.v2Members.forEach((m, slot) => {
          m.slot = slot;
        });
        this.v2EnsureRunner();
        this.v2ChaseResult = null;
        for (const m of this.v2Members) {
          m.state = null;
          m.stateRaw = null;
          m.stateAt = -1;
          m.summitAt = null;
        }
        this.v2Phase = 'loading';
        this.v2Round++;
        break;
      case 'loaded':
        if (this.v2Phase !== 'loading' && this.v2Phase !== 'playing') {
          this.v2Error(ws, '当前不在加载阶段。', undefined, 'invalid_state');
          return;
        }
        if (member.loaded) return;
        member.loaded = true;
        if (this.v2Members.every((m) => m.ws && m.loaded)) {
          this.v2Phase = 'playing';
          this.v2RunningSince = Date.now();
          this.v2ScheduleChaseTimer();
        }
        break;
      case 'lobby':
        if (!isHost) {
          this.v2Error(ws, '请由房主带队返回大厅。', undefined, 'forbidden');
          return;
        }
        this.v2ToLobby();
        break;
      case 'reset':
        if (this.v2RunningSince === null) {
          this.v2Error(ws, '请在全员就绪后复位。', undefined, 'invalid_state');
          return;
        }
        this.v2Vote(member.slot);
        return;
      case 'rejectReset':
        if (!this.v2ResetVote) return;
        this.v2ClearVote();
        break;
      case 'state':
      case 'pull':
      case 'chain':
      case 'event':
        this.v2Play(member, msg.type, msg.payload);
        return;
      default:
        this.v2Error(ws, '未知房间操作。', undefined, 'invalid_action');
        return;
    }
    this.v2Publish();
  }

  private v2FinishChase(
    winner: 'runner' | 'chasers',
    reason: 'caught' | 'summit' | 'survived',
    catcherSlot: number | undefined,
    runnerAltitude: number,
    tick: number
  ): void {
    if (this.v2Phase === 'finished') return;
    this.v2Pause();
    this.v2Phase = 'finished';
    const rSlot = this.v2Runner ? this.v2Runner.slot : 0;
    const roundedAlt = Math.round(Math.max(0, runnerAltitude) * 10) / 10;
    this.v2ChaseResult = {
      winner,
      reason,
      ...(catcherSlot !== undefined ? { catcherSlot } : {}),
      runnerSlot: rSlot,
      elapsedMs: this.v2ElapsedMs,
      runnerAltitude: roundedAlt,
    };
    this.v2Broadcast({
      type: 'event',
      slot: catcherSlot ?? rSlot,
      payload: {
        type: reason === 'caught' ? 'chase_caught' : 'chase_escaped',
        reason,
        ...(catcherSlot !== undefined ? { catcherSlot } : {}),
        runnerSlot: rSlot,
        altitude: roundedAlt,
        elapsedMs: this.v2ElapsedMs,
        tick,
      },
    });
    this.v2Publish();
  }

  private v2PlayCompactState(member: V2Member, msg: IncomingClientMessage): void {
    if (this.v2RunningSince === null) return;
    const elapsedMs = this.v2ElapsedMs;
    const data = decodeCompactState(msg, member.slot);
    if (!data) {
      this.v2Error(member.ws, '游戏消息无效。', undefined, 'invalid_message');
      return;
    }
    this.v2Move(member, data, elapsedMs);
  }

  private v2Play(member: V2Member, type: 'state' | 'pull' | 'chain' | 'event', payload: unknown): void {
    if (this.v2RunningSince === null) return;
    if (this.v2Mode === 'chase' && (type === 'chain' || type === 'pull')) return;
    if (type === 'chain' && member !== this.v2Host) {
      this.v2Error(member.ws, '只有房主能同步锁链。', undefined, 'forbidden');
      return;
    }
    const elapsedMs = this.v2ElapsedMs;
    const data = validateGamePacket(type, payload, member.slot, this.v2Members.length, elapsedMs);
    if (!data) {
      this.v2Error(member.ws, '游戏消息无效。', undefined, 'invalid_message');
      return;
    }
    if (type === 'state') {
      this.v2Move(member, data as unknown as ValidatedPlayerState, elapsedMs);
      return;
    }
    const packet = { type, slot: member.slot, payload: data };
    if (type !== 'event') {
      this.v2Broadcast(packet, member);
      return;
    }
    if (data.type === 'crumble_trigger' && typeof data.platformId === 'string') {
      const previous = this.v2Crumbles.get(data.platformId);
      const prevElapsed = previous?.payload.elapsedMs;
      if (typeof prevElapsed === 'number' && elapsedMs - prevElapsed < CRUMBLE_CYCLE_MS) return;
      this.v2Crumbles.set(data.platformId, packet as { type: 'event'; slot: number; payload: Record<string, unknown> });
      this.v2Broadcast(packet);
      return;
    }
    if (data.type === 'checkpoint_activate' && !this.v2Casual) {
      this.v2Error(member.ws, '硬核模式不启用存档点。', undefined, 'hardcore_no_checkpoint');
    }
  }

  private v2Move(
    member: V2Member,
    state: ValidatedPlayerState,
    elapsedMs: number
  ): void {
    const pos = state.position;

    if (this.v2Mode === 'chase') {
      if (pos.y < VOID_RESET_Y) {
        member.state = null;
        member.stateRaw = null;
        member.stateAt = -1;
        this.v2Broadcast({
          type: 'event',
          slot: member.slot,
          payload: {
            type: 'chase_respawn',
            targetSlot: member.slot,
            checkpointId: member === this.v2Runner ? 'chase_lead' : 'start',
            elapsedMs,
            tick: state.tick,
          },
        });
        return;
      }
      const raw = JSON.stringify(encodeCompactState(state, member.slot));
      member.state = state;
      member.stateRaw = raw;
      member.stateAt = elapsedMs;
      this.v2BroadcastRaw(raw, member);

      if (elapsedMs >= this.v2ChaseDurationMs) {
        const rPos = this.v2Runner?.state?.position;
        const alt = rPos ? Math.max(0, rPos.y - FOOT_OFFSET) : this.v2ChaseLeadMeters;
        this.v2FinishChase('runner', 'survived', undefined, alt, state.tick);
        return;
      }

      if (member === this.v2Runner) {
        const cp = standingOn(state);
        if (cp?.id === 'summit') {
          this.v2FinishChase('runner', 'summit', undefined, cp.y, state.tick);
          return;
        }
      }

      if (this.v2Runner?.state && elapsedMs - this.v2Runner.stateAt <= CHASE_POSE_MAX_AGE_MS) {
        const rPos = this.v2Runner.state.position;
        const rVel = this.v2Runner.state.velocity;
        for (const other of this.v2Members) {
          if (other === this.v2Runner || !other.state) continue;
          if (elapsedMs - other.stateAt > CHASE_POSE_MAX_AGE_MS) continue;
          const cPos = other.state.position;
          const cVel = other.state.velocity;
          const dist3D = Math.hypot(rPos.x - cPos.x, rPos.y - cPos.y, rPos.z - cPos.z);
          if (dist3D > CHASE_CAPTURE_MAX_DIST) continue;
          const effectiveDist = computeChaseEffectiveCaptureDist(
            rPos,
            rVel,
            this.v2Runner.stateAt,
            cPos,
            cVel,
            other.stateAt,
            dist3D
          );
          if (dist3D <= effectiveDist) {
            this.v2FinishChase(
              'chasers',
              'caught',
              other.slot,
              Math.max(0, rPos.y - FOOT_OFFSET),
              state.tick
            );
            return;
          }
        }
      }
      return;
    }

    if (pos.y < VOID_RESET_Y) {
      if (this.v2LastResetMs < 0 || elapsedMs - this.v2LastResetMs >= 1000) {
        this.v2Respawn(member.slot, elapsedMs);
      }
      return;
    }
    const raw = JSON.stringify(encodeCompactState(state, member.slot));
    member.state = state;
    member.stateRaw = raw;
    member.stateAt = elapsedMs;
    this.v2BroadcastRaw(raw, member);
    const cp = standingOn(state);
    member.summitAt = cp?.id === 'summit' ? elapsedMs : null;
    if (!cp || !isLaterCheckpoint(cp.id, this.v2CheckpointId)) return;
    const summit = cp.id === 'summit';
    if (summit) {
      if (!this.v2Members.every((m) => m.summitAt !== null && elapsedMs - m.summitAt <= SUMMIT_POSE_MAX_AGE_MS)) {
        return;
      }
      this.v2Pause();
      this.v2Phase = 'finished';
    } else if (!this.v2Casual) {
      return;
    }
    this.v2CheckpointId = cp.id;
    this.v2Broadcast({
      type: 'event',
      slot: member.slot,
      payload: {
        type: summit ? 'summit_reached' : 'checkpoint_activate',
        checkpointId: cp.id,
        altitude: cp.y,
        elapsedMs: this.v2ElapsedMs,
        tick: state.tick,
      },
    });
    this.v2Publish();
  }

  private async handleV2Fetch(url: URL): Promise<Response> {
    const action = url.searchParams.get('action');
    const roomId = url.searchParams.get('room')?.trim().toLowerCase() ?? '';
    const quickmatchTry = url.searchParams.get('quickmatchTry') === '1';

    if (action === 'create') {
      if (this.v2Id !== null && this.v2Members.length > 0) {
        return new Response('room_exists', { status: 409 });
      }
      const rawName = url.searchParams.get('name');
      if (rawName && !checkProfanity(rawName).ok) {
        return rejectWsUpgrade(4000, 'profanity_rejected', '昵称包含敏感词，请修改后重试。');
      }
      const roomNameCheck = sanitizeRoomName(url.searchParams.get('roomName'));
      if (!roomNameCheck.ok) {
        return rejectWsUpgrade(4000, 'profanity_rejected', roomNameCheck.reason || '房间名称包含敏感词。');
      }
      const rawPw = url.searchParams.get('password') ?? '';
      const passwordHash = rawPw.trim() ? await hashRoomPassword(rawPw) : null;
      if (this.v2Id !== null && this.v2Members.length > 0) {
        return new Response('room_exists', { status: 409 });
      }

      this.v2Id = roomId;
      this.v2Members = [];
      this.v2Host = null;
      this.v2Runner = null;
      this.v2Mode = normalizeMode(url.searchParams.get('mode'));
      this.v2Casual = url.searchParams.get('casual') !== '0';
      this.v2Public = url.searchParams.get('public') === '1';
      this.v2RoomName = roomNameCheck.value;
      this.v2PasswordHash = passwordHash;
      this.v2ChaseLeadMeters = normalizeChaseLead(url.searchParams.get('chaseLead'));
      this.v2ChaseHeadStartMs = normalizeChaseHeadStartMs(url.searchParams.get('chaseHeadStartMs'));
      this.v2ChaseDurationMs = normalizeChaseDurationMs(url.searchParams.get('chaseDurationMs'));
      this.v2ChaseResult = null;
      this.v2Round = 0;
      this.v2Crumbles.clear();
      this.v2ToLobby();

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();

      const member: V2Member = {
        ws: null,
        slot: 0,
        name: playerName(rawName, 0),
        token: randomToken(),
        ready: true,
        loaded: false,
        state: null,
        stateRaw: null,
        stateAt: -1,
        summitAt: null,
        timer: null,
      };
      this.v2Host = member;
      this.v2Runner = member;
      this.v2Members.push(member);
      this.v2Attach(member, server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (action === 'join_or_create') {
      const rawName = url.searchParams.get('name');
      if (rawName && !checkProfanity(rawName).ok) {
        return rejectWsUpgrade(4000, 'profanity_rejected', '昵称包含敏感词，请修改后重试。');
      }
      const rawPw = url.searchParams.get('password') ?? '';
      // Compute any optional password hash before the atomic existence check so create is zero-await atomic
      const precomputedPasswordHash = rawPw.trim() ? await hashRoomPassword(rawPw) : null;

      if (!this.v2Id || this.v2Members.length === 0) {
        const roomNameCheck = sanitizeRoomName(url.searchParams.get('roomName'));
        if (!roomNameCheck.ok) {
          return rejectWsUpgrade(4000, 'profanity_rejected', roomNameCheck.reason || '房间名称包含敏感词。');
        }
        this.v2Id = roomId;
        this.v2Members = [];
        this.v2Host = null;
        this.v2Runner = null;
        this.v2Mode = normalizeMode(url.searchParams.get('mode'));
        this.v2Casual = url.searchParams.get('casual') !== '0';
        this.v2Public = url.searchParams.get('public') === '1';
        this.v2RoomName = roomNameCheck.value;
        this.v2PasswordHash = precomputedPasswordHash;
        this.v2ChaseLeadMeters = normalizeChaseLead(url.searchParams.get('chaseLead'));
        this.v2ChaseHeadStartMs = normalizeChaseHeadStartMs(url.searchParams.get('chaseHeadStartMs'));
        this.v2ChaseDurationMs = normalizeChaseDurationMs(url.searchParams.get('chaseDurationMs'));
        this.v2ChaseResult = null;
        this.v2Round = 0;
        this.v2Crumbles.clear();
        this.v2ToLobby();

        const pair = new WebSocketPair();
        const client = pair[0];
        const server = pair[1];
        server.accept();

        const member: V2Member = {
          ws: null,
          slot: 0,
          name: playerName(rawName, 0),
          token: randomToken(),
          ready: true,
          loaded: false,
          state: null,
          stateRaw: null,
          stateAt: -1,
          summitAt: null,
          timer: null,
        };
        this.v2Host = member;
        this.v2Runner = member;
        this.v2Members.push(member);
        this.v2Attach(member, server);
        return new Response(null, { status: 101, webSocket: client });
      }

      if (this.v2Phase !== 'lobby') {
        return rejectWsUpgrade(4000, 'in_progress', '该房间正在游戏中，请等待队伍回到大厅。');
      }
      if (this.v2Members.length >= MAX_ROOM_PLAYERS) {
        return rejectWsUpgrade(4004, 'room_full', '房间已满。');
      }
      if (!this.v2Joinable) {
        return rejectWsUpgrade(4000, 'host_reconnecting', '房主正在重连，请稍后再试。');
      }
      if (this.v2PasswordHash) {
        const provided = url.searchParams.get('password');
        if (!provided) {
          return rejectWsUpgrade(4001, 'password_required', '该房间需要密码才能加入。');
        }
        if (!(await verifyRoomPassword(provided, this.v2PasswordHash))) {
          return rejectWsUpgrade(4001, 'wrong_password', '房间密码错误，请重试。');
        }
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();

      let slot = 0;
      while (this.v2Members.some((m) => m.slot === slot)) slot++;
      const member: V2Member = {
        ws: null,
        slot,
        name: playerName(rawName, slot),
        token: randomToken(),
        ready: false,
        loaded: false,
        state: null,
        stateRaw: null,
        stateAt: -1,
        summitAt: null,
        timer: null,
      };
      this.v2Members.push(member);
      this.v2Attach(member, server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (action !== 'join' && action !== 'resume') {
      return rejectWsUpgrade(4000, 'invalid_action', '房间操作无效。');
    }

    if (!this.v2Id || this.v2Members.length === 0) {
      if (quickmatchTry) return new Response('unavailable', { status: 409 });
      return rejectWsUpgrade(4000, 'room_not_found', '房间不存在或已解散，请检查房间号。');
    }

    if (action === 'resume') {
      const token = url.searchParams.get('token');
      const member = this.v2Members.find((m) => m.token === token);
      if (!member) {
        return rejectWsUpgrade(4000, 'token_expired', '重连凭据已失效，请重新加入房间。');
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      if (member.timer !== null) {
        clearTimeout(member.timer);
        member.timer = null;
      }
      this.v2Pause();
      member.loaded = false;
      this.v2Attach(member, server);
      if (this.v2Phase === 'playing') {
        for (const other of this.v2Members) {
          if (other.stateRaw && server.readyState === WebSocket.OPEN) {
            try {
              server.send(other.stateRaw);
            } catch {
              // ignore
            }
          }
        }
        for (const trigger of this.v2Crumbles.values()) {
          const trigElapsed = trigger.payload.elapsedMs;
          if (typeof trigElapsed === 'number' && this.v2ElapsedMs - trigElapsed < CRUMBLE_CYCLE_MS) {
            sendJson(server, trigger);
          }
        }
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    const rawName = url.searchParams.get('name');
    if (rawName && !checkProfanity(rawName).ok) {
      return rejectWsUpgrade(4000, 'profanity_rejected', '昵称包含敏感词，请修改后重试。');
    }

    if (quickmatchTry && (!this.v2Public || Boolean(this.v2PasswordHash) || !this.v2Joinable)) {
      return new Response('unavailable', { status: 409 });
    }

    if (this.v2Phase !== 'lobby') {
      return rejectWsUpgrade(4000, 'room_started', '游戏已开始，请等待队伍回到大厅。');
    }
    if (this.v2Members.length >= MAX_ROOM_PLAYERS) {
      return rejectWsUpgrade(4004, 'room_full', '房间已满。');
    }
    if (!this.v2Joinable) {
      return rejectWsUpgrade(4000, 'host_reconnecting', '房主正在重连，请稍后再试。');
    }
    if (this.v2PasswordHash) {
      const provided = url.searchParams.get('password');
      if (!provided) {
        return rejectWsUpgrade(4001, 'password_required', '该房间需要密码才能加入。');
      }
      if (!(await verifyRoomPassword(provided, this.v2PasswordHash))) {
        return rejectWsUpgrade(4001, 'wrong_password', '房间密码错误，请重试。');
      }
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    let slot = 0;
    while (this.v2Members.some((m) => m.slot === slot)) slot++;
    const member: V2Member = {
      ws: null,
      slot,
      name: playerName(rawName, slot),
      token: randomToken(),
      ready: false,
      loaded: false,
      state: null,
      stateRaw: null,
      stateAt: -1,
      summitAt: null,
      timer: null,
    };
    this.v2Members.push(member);
    this.v2Attach(member, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ===== Legacy Protocol v1 (kept intact for backward compatibility) =====
  private collectActivePeers(exclude?: WebSocket): { ws: WebSocket; meta: PeerAttachment }[] {
    const sockets = this.ctx.getWebSockets();
    const peers: { ws: WebSocket; meta: PeerAttachment }[] = [];
    for (const ws of sockets) {
      if (exclude && ws === exclude) continue;
      if (ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING) continue;
      const meta = safeDeserialize(ws);
      if (meta) peers.push({ ws, meta });
    }
    peers.sort((a, b) => a.meta.slot - b.meta.slot);
    return peers;
  }

  private broadcastJson(data: Record<string, unknown>, exclude?: WebSocket): void {
    const text = JSON.stringify(data);
    const peers = this.collectActivePeers(exclude);
    for (const { ws } of peers) {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(text);
      } catch {
        // Ignore broken peer sockets
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const url = new URL(request.url);
    if (url.searchParams.get('v') === '2') {
      return await this.handleV2Fetch(url);
    }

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

    if (freeSlot === -1) {
      return rejectWsUpgrade(4004, 'room_full', `房间 ${roomId} 已满 (${MAX_ROOM_PLAYERS}/${MAX_ROOM_PLAYERS})`);
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const attachment: PeerAttachment = {
      clientId: crypto.randomUUID(),
      roomId,
      slot: freeSlot,
      joinedAt: Date.now(),
    };
    this.ctx.acceptWebSocket(server, [`slot:${freeSlot}`]);
    server.serializeAttachment(attachment);

    const onlineSlots = [...usedSlots, freeSlot].sort((a, b) => a - b);
    const hostSlot = onlineSlots[0] ?? freeSlot;
    const onlineCount = onlineSlots.length;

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
      case 'ping':
        sendJson(ws, { type: 'pong', ts: parsed.ts ?? Date.now() });
        return;
      case 'state':
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        this.broadcastJson({ type: 'state', slot: meta.slot, payload: { ...(parsed.payload as Record<string, unknown>), id: meta.slot } }, ws);
        return;
      case 'chain':
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        this.broadcastJson({ type: 'chain', slot: meta.slot, payload: parsed.payload }, ws);
        return;
      case 'pull':
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        this.broadcastJson({ type: 'pull', slot: meta.slot, payload: { ...(parsed.payload as Record<string, unknown>), fromSlot: meta.slot } }, ws);
        return;
      case 'event':
        if (!parsed.payload || typeof parsed.payload !== 'object') return;
        this.broadcastJson({ type: 'event', slot: meta.slot, payload: parsed.payload }, ws);
        return;
      default:
        return;
    }
  }

  private handleDisconnect(ws: WebSocket): void {
    const meta = safeDeserialize(ws);
    if (!meta) return;
    const remaining = this.collectActivePeers(ws);
    const onlineSlots = remaining.map((p) => p.meta.slot);
    this.broadcastJson(
      {
        type: 'leave',
        roomId: meta.roomId,
        slot: meta.slot,
        hostSlot: onlineSlots[0] ?? 0,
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const rawUrl = new URL(request.url);
    const strippedPathname = stripProxyPrefix(rawUrl.pathname);
    let url = rawUrl;
    let effectiveRequest = request;
    if (strippedPathname !== rawUrl.pathname) {
      url = new URL(request.url);
      url.pathname = strippedPathname;
      effectiveRequest = new Request(url.toString(), request);
    }
    const origin = request.headers.get('Origin');

    if (url.pathname === '/healthz' || url.pathname === '/health') {
      const headers = corsHeaders(origin, env.ALLOWED_ORIGINS);
      if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) {
        return Response.json(
          { error: 'origin_forbidden', message: 'Origin not allowed' },
          { status: 403, headers }
        );
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405, headers });
      }
      headers.set('Content-Type', 'application/json; charset=utf-8');
      headers.set('Cache-Control', 'no-store');
      const body = JSON.stringify({
        ok: true,
        service: 'sky-room-hub-cf',
        region: 'cf',
        doLocationHint: DO_LOCATION_HINT,
        protocols: [1, 2],
        routeSummit: CHECKPOINTS.at(-1)?.y ?? null,
        routeCheckpoints: CHECKPOINTS.length,
        time: new Date().toISOString(),
      });
      return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
    }

    if (url.pathname.startsWith('/api/')) {
      const headers = corsHeaders(origin, env.ALLOWED_ORIGINS);
      if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) {
        return Response.json(
          { error: 'origin_forbidden', message: 'Origin not allowed' },
          { status: 403, headers }
        );
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers });
      }
      if (url.pathname === '/api/discord/token') {
        const resp = await handleDiscordTokenRequest(effectiveRequest, env);
        return withCors(resp, origin, env.ALLOWED_ORIGINS);
      }
      if (url.pathname === '/api/rooms' && request.method === 'GET') {
        const dirUrl = new URL('https://dir/list');
        const mode = url.searchParams.get('mode');
        const includePassword = url.searchParams.get('includePassword');
        if (mode) dirUrl.searchParams.set('mode', mode);
        if (includePassword) dirUrl.searchParams.set('includePassword', includePassword);
        const resp = await env.DIRECTORY.getByName(DIRECTORY_SINGLETON_NAME, DO_APAC_OPTIONS).fetch(dirUrl.toString());
        return withCors(resp, origin, env.ALLOWED_ORIGINS);
      }
      const accountResp = await env.ACCOUNTS.getByName('global').fetch(effectiveRequest);
      return withCors(accountResp, origin, env.ALLOWED_ORIGINS);
    }

    if (url.pathname === '/ws' || url.pathname === '/ws/') {
      const headers = corsHeaders(origin, env.ALLOWED_ORIGINS);
      if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) {
        return Response.json(
          { error: 'origin_forbidden', message: 'Origin not allowed' },
          { status: 403, headers }
        );
      }
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers });
      }
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        headers.set('Upgrade', 'websocket');
        return new Response('Expected Upgrade: websocket', {
          status: 426,
          headers,
        });
      }

      if (url.searchParams.get('v') === '2') {
        const action = url.searchParams.get('action');
        if (action === 'list') {
          return env.DIRECTORY.getByName(DIRECTORY_SINGLETON_NAME, DO_APAC_OPTIONS).fetch(effectiveRequest);
        }
        if (action === 'quickmatch') {
          const rawName = url.searchParams.get('name');
          if (rawName && !checkProfanity(rawName).ok) {
            return rejectWsUpgrade(4000, 'profanity_rejected', '昵称包含敏感词，请修改后重试。');
          }
          const rawRoomName = url.searchParams.get('roomName');
          if (rawRoomName && !sanitizeRoomName(rawRoomName).ok) {
            return rejectWsUpgrade(4000, 'profanity_rejected', '房间名称包含敏感词，请修改后重试。');
          }
          const modePref = url.searchParams.get('mode') || 'any';
          const dir = env.DIRECTORY.getByName(DIRECTORY_SINGLETON_NAME, DO_APAC_OPTIONS);
          const pickResp = await dir.fetch(
            `https://dir/quickmatch-pick?mode=${encodeURIComponent(modePref)}`
          );
          const { candidates = [] } = (await pickResp.json()) as { candidates?: string[] };
          for (const candidateId of candidates) {
            const joinUrl = new URL(effectiveRequest.url);
            joinUrl.searchParams.set('action', 'join');
            joinUrl.searchParams.set('room', candidateId);
            joinUrl.searchParams.set('quickmatchTry', '1');
            const stub = env.ROOMS.getByName(`v2:${candidateId}`, DO_APAC_OPTIONS);
            const resp = await stub.fetch(new Request(joinUrl.toString(), effectiveRequest));
            if (resp.status !== 409) return resp;
          }
          // No open matching public room found -> auto-create a public room and make caller host
          for (let attempt = 0; attempt < 5; attempt++) {
            const roomId = generateCfRoomId();
            const createUrl = new URL(effectiveRequest.url);
            createUrl.searchParams.set('action', 'create');
            createUrl.searchParams.set('room', roomId);
            createUrl.searchParams.set('public', '1');
            createUrl.searchParams.set('mode', modePref === 'chase' ? 'chase' : 'coop');
            createUrl.searchParams.delete('password');
            const stub = env.ROOMS.getByName(`v2:${roomId}`, DO_APAC_OPTIONS);
            const resp = await stub.fetch(new Request(createUrl.toString(), effectiveRequest));
            if (resp.status !== 409) return resp;
          }
          return rejectWsUpgrade(4000, 'create_failed', '无法分配空闲房间号，请重试。');
        }
        if (action === 'create') {
          for (let attempt = 0; attempt < 5; attempt++) {
            const roomId = generateCfRoomId();
            const forwardUrl = new URL(effectiveRequest.url);
            forwardUrl.searchParams.set('room', roomId);
            const stub = env.ROOMS.getByName(`v2:${roomId}`, DO_APAC_OPTIONS);
            const resp = await stub.fetch(new Request(forwardUrl.toString(), effectiveRequest));
            if (resp.status !== 409) return resp;
          }
          return rejectWsUpgrade(4000, 'create_failed', '无法分配空闲房间号，请重试。');
        }
        const roomId = url.searchParams.get('room')?.trim().toLowerCase() ?? '';
        if (!roomId || !V2_ROOM_ID_RE.test(roomId)) {
          return rejectWsUpgrade(4000, 'invalid_room', '房间号格式无效，请检查后重试。');
        }
        const stub = env.ROOMS.getByName(`v2:${roomId}`, DO_APAC_OPTIONS);
        return stub.fetch(effectiveRequest);
      }

      const roomId = sanitizeRoomId(url.searchParams.get('room'));
      if (!roomId) {
        return Response.json(
          { error: 'invalid_room', message: 'Missing or invalid ?room=<id> parameter (1-32 chars: a-z, 0-9, -, _)' },
          { status: 400 }
        );
      }
      const stub = env.ROOMS.getByName(roomId, DO_APAC_OPTIONS);
      return stub.fetch(effectiveRequest);
    }

    return env.ASSETS.fetch(effectiveRequest);
  },
} satisfies ExportedHandler<Env>;
