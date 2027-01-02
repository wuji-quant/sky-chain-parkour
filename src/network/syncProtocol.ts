import { getOnlineApiOrigin, getOnlineWsOrigin, isNativeApp } from '../platform/nativeBridge';
import { getDiscordProxyPrefix, isDiscordEnvironment } from '../platform/discordBridge';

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
  type:
    | 'crumble_trigger'
    | 'checkpoint_activate'
    | 'summit_reached'
    | 'respawn'
    | 'party_resize'
    | 'chase_caught'
    | 'chase_escaped'
    | 'chase_respawn';
  platformId?: string;
  elapsedMs?: number;
  checkpointId?: string;
  altitude?: number;
  partySize?: number;
  reason?: 'caught' | 'summit' | 'survived';
  catcherSlot?: number;
  runnerSlot?: number;
  targetSlot?: number;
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

export type ServerRegion = 'cn' | 'cf';
export const REGION_LABELS: Record<ServerRegion, string> = {
  cn: '国内高速服',
  cf: 'Cloudflare 全球服',
};
export const REGION_HINTS: Record<ServerRegion, string> = {
  cn: '四川直连 · 低延迟',
  cf: '443 端口 · 防拦截',
};
const REGION_STORAGE_KEY = 'skychain-region';
const STORE_KEY = 'skychain-resume-v2';

function normalizeRegion(raw: string | null | undefined): ServerRegion | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'cn' || v === 'sichuan' || v === 'direct') return 'cn';
  if (v === 'cf' || v === 'cloudflare' || v === 'global') return 'cf';
  return null;
}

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

export function parseRoomInviteFromUrl(search?: string): { roomId: string | null; region: ServerRegion | null } {
  if (typeof window === 'undefined' && search === undefined) return { roomId: null, region: null };
  try {
    const params = new URLSearchParams(search ?? window.location.search);
    const rawRoom = params.get('room');
    const cleanedRoom = rawRoom ? rawRoom.trim().toLowerCase() : null;
    const roomId = cleanedRoom && ROOM_ID_RE.test(cleanedRoom) ? cleanedRoom : null;
    const region = normalizeRegion(params.get('server') ?? params.get('region'));
    return { roomId, region };
  } catch {
    return { roomId: null, region: null };
  }
}

export function getRegionHintFromCode(code: string): ServerRegion | null {
  const cleaned = code.trim().toLowerCase();
  if (/^cd[a-z0-9]{10}$/.test(cleaned)) return 'cf';
  if (!/^[a-z0-9]{6}$/.test(cleaned)) return null;
  // Distinct room-code namespaces: Cloudflare fallback rooms always start with 'c'; Sichuan never does.
  return cleaned.startsWith('c') ? 'cf' : 'cn';
}

export function otherRegion(region: ServerRegion): ServerRegion {
  return region === 'cn' ? 'cf' : 'cn';
}

export function buildInviteUrl(roomId: string, region: ServerRegion): string {
  const origin =
    typeof window !== 'undefined' &&
    !isNativeApp() &&
    !isDiscordEnvironment() &&
    window.location.protocol.startsWith('http') &&
    window.location.hostname !== 'app.skychain.local'
      ? window.location.origin
      : 'https://play.wzdong.xyz';
  return `${origin}/?room=${encodeURIComponent(roomId.toLowerCase())}&server=${region}`;
}

function loadInitialRegion(): ServerRegion {
  if (typeof window === 'undefined') return 'cn';
  if (isDiscordEnvironment()) return 'cf';
  const fromUrl = parseRoomInviteFromUrl().region;
  if (fromUrl) return fromUrl;
  try {
    return normalizeRegion(localStorage.getItem(REGION_STORAGE_KEY)) ?? 'cn';
  } catch {
    return 'cn';
  }
}

export type RoomGameMode = 'coop' | 'chase';
export type MemberRole = 'coop' | 'runner' | 'chaser';

export interface ChaseResult {
  winner: 'runner' | 'chasers';
  reason: 'caught' | 'summit' | 'survived';
  catcherSlot?: number;
  runnerSlot: number;
  elapsedMs: number;
  runnerAltitude: number;
}

export interface Member {
  slot: number;
  name: string;
  ready: boolean;
  loaded: boolean;
  online: boolean;
  role?: MemberRole;
}
export interface OnlineSession {
  roomId: string;
  roomName?: string;
  hasPassword?: boolean;
  slot: number;
  hostSlot: number;
  mode?: RoomGameMode;
  runnerSlot?: number;
  chaseLeadMeters?: 20 | 30 | 40;
  chaseHeadStartMs?: number;
  chaseDurationMs?: number;
  chaseResult?: ChaseResult | null;
  members: Member[];
  phase: 'lobby' | 'loading' | 'playing' | 'finished';
  casual: boolean;
  public: boolean;
  round: number;
  elapsedMs: number;
  serverTime: number;
  checkpointId: string;
  lastResetMs: number;
  resetVote?: { slots: number[]; untilMs: number } | null;
}
export interface PublicRoom {
  roomId: string;
  roomName: string;
  hostName: string;
  count: number;
  maxPlayers: number;
  casual: boolean;
  mode: RoomGameMode;
  region: ServerRegion;
  hasPassword: boolean;
  chaseLeadMeters: 20 | 30 | 40;
}

type RetryAction =
  | {
      kind: 'create';
      name: string;
      isPublic: boolean;
      casual: boolean;
      mode: RoomGameMode;
      chaseLeadMeters: 20 | 30 | 40;
      roomName?: string;
      password?: string;
    }
  | { kind: 'join'; name: string; room: string; password?: string }
  | {
      kind: 'join_or_create';
      name: string;
      room: string;
      mode: RoomGameMode;
      casual: boolean;
      isPublic: boolean;
      roomName?: string;
    }
  | {
      kind: 'quickmatch';
      name: string;
      mode: RoomGameMode | 'any';
      casual?: boolean;
      chaseLeadMeters?: 20 | 30 | 40;
      roomName?: string;
    };

type MenuState = {
  session: OnlineSession | null;
  status: 'idle' | 'joining' | 'connected' | 'reconnecting';
  statusDetail: string;
  error: string;
  errorCode: string;
  errorCanSwitch: boolean;
  region: ServerRegion;
  lobbyNotice: string;
};

const initialRegion = loadInitialRegion();
let menu: MenuState = {
  session: null,
  status: 'idle',
  statusDetail: '',
  error: '',
  errorCode: '',
  errorCanSwitch: false,
  region: initialRegion,
  lobbyNotice: '',
};
let activeRoomRegion: ServerRegion = initialRegion;
let lastRetryAction: RetryAction | null = null;

const changes = new Set<() => void>();
export function watchSession(fn: () => void) {
  changes.add(fn);
  return () => {
    changes.delete(fn);
  };
}
export const getMenu = () => menu;
export const getSession = () => menu.session;
export const getRegion = () => menu.region;
export const getActiveRoomRegion = () => activeRoomRegion;
export let onlineGame = false;

function patch(data: Partial<MenuState>) {
  menu = { ...menu, ...data };
  onlineGame = !!menu.session;
  for (const fn of changes) fn();
}

export function clearError() {
  patch({ error: '', errorCode: '', errorCanSwitch: false });
}

export function setRegion(region: ServerRegion) {
  try {
    localStorage.setItem(REGION_STORAGE_KEY, region);
  } catch {
    /* optional */
  }
  patch({ region, error: '', errorCode: '', errorCanSwitch: false });
}

let stamp = 0,
  elapsed = 0;
export function gameRunning() {
  const s = getSession();
  return (
    menu.status === 'connected' && s?.phase === 'playing' && s.members.every((m) => m.online && m.loaded)
  );
}
export function gameSeconds() {
  return (elapsed + (gameRunning() ? performance.now() - stamp : 0)) / 1000;
}

function getEndpointBase(region: ServerRegion): string {
  if (isDiscordEnvironment() && typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    return `${proto}${window.location.host}`;
  }
  return getOnlineWsOrigin(region);
}

function getHttpApiBase(region: ServerRegion): string {
  if (isDiscordEnvironment() && typeof window !== 'undefined') {
    return `${window.location.origin}${getDiscordProxyPrefix()}`.replace(/\/+$/, '');
  }
  if (import.meta.env.VITE_API_ORIGIN) return String(import.meta.env.VITE_API_ORIGIN).replace(/\/+$/, '');
  const local =
    typeof window !== 'undefined' &&
    !isNativeApp() &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname);
  if (local) return window.location.origin;
  return region === 'cf' ? getOnlineApiOrigin() : 'https://ws.wzdong.xyz:37172';
}

function normalizePublicRoom(raw: Record<string, unknown>, fallbackRegion: ServerRegion): PublicRoom {
  const hostName = typeof raw.hostName === 'string' ? raw.hostName : '旅人';
  const leadNum = Number(raw.chaseLeadMeters);
  const chaseLeadMeters: 20 | 30 | 40 = leadNum === 20 || leadNum === 30 || leadNum === 40 ? leadNum : 30;
  return {
    roomId: typeof raw.roomId === 'string' ? raw.roomId : '',
    roomName: typeof raw.roomName === 'string' && raw.roomName ? raw.roomName : `${hostName}的房间`,
    hostName,
    count: Number(raw.count) || 1,
    maxPlayers: Number(raw.maxPlayers) || MAX_ROOM_PLAYERS,
    casual: raw.casual !== false,
    mode: raw.mode === 'chase' ? 'chase' : 'coop',
    region: raw.region === 'cf' ? 'cf' : raw.region === 'cn' ? 'cn' : fallbackRegion,
    hasPassword: Boolean(raw.hasPassword),
    chaseLeadMeters,
  };
}

function endpoint(params: Record<string, string>, region: ServerRegion = menu.region) {
  const effectiveRegion: ServerRegion = isDiscordEnvironment() ? 'cf' : region;
  const base = getEndpointBase(effectiveRegion);
  const prefix = isDiscordEnvironment() ? getDiscordProxyPrefix() : '';
  const url = new URL(`${prefix}/ws`, base);
  url.search = new URLSearchParams({ v: '2', ...params }).toString();
  return url.href;
}

function formatTransportError(
  region: ServerRegion,
  phase: 'handshake' | 'session_wait' | 'closed',
  code: number,
  action?: string
): { message: string; errorCode: string; canSwitch: boolean } {
  const discordMode = isDiscordEnvironment();
  const label = discordMode ? 'Discord 代理线路' : REGION_LABELS[region];
  const altLabel = REGION_LABELS[otherRegion(region)];
  const portHint = discordMode
    ? '（请确认 Discord Activity 代理映射已就绪）'
    : region === 'cn'
      ? '（37172 非标端口可能被当前网络/代理拦截）'
      : '（当前网络到 Cloudflare 节点异常）';
  const actionLabel =
    action === 'create'
      ? '创建大厅'
      : action === 'join'
        ? '加入房间'
        : action === 'join_or_create'
          ? '加入语音房间'
          : action === 'list'
            ? '获取房间列表'
            : '连接';
  const switchTail = discordMode ? '，请稍后重试。' : `，可切换${altLabel}重试。`;

  if (phase === 'handshake') {
    return {
      message: `${actionLabel}超时：无法连接到${label}${portHint}${switchTail}`,
      errorCode: 'connect_timeout',
      canSwitch: !discordMode,
    };
  }
  if (phase === 'session_wait') {
    return {
      message: `已连接${label}但等待大厅响应超时，网络波动较大${discordMode ? '，请重试。' : `，请重试或切换${altLabel}。`}`,
      errorCode: 'session_timeout',
      canSwitch: !discordMode,
    };
  }
  if (code === 1006) {
    return {
      message: `无法建立到${label}的加密连接${portHint}${discordMode ? '，请稍后重试。' : `，请检查网络或切换${altLabel}。`}`,
      errorCode: 'ws_unreachable',
      canSwitch: !discordMode,
    };
  }
  return {
    message: `与${label}的连接意外断开（代码 ${code}）${discordMode ? '，请重试。' : `，请重试或切换${altLabel}。`}`,
    errorCode: `close_${code}`,
    canSwitch: !discordMode,
  };
}

export function listRooms(
  region: ServerRegion = menu.region,
  modeFilter: RoomGameMode | 'any' = 'any'
): Promise<PublicRoom[]> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let opened = false;
    const finish = (err?: Error, rooms?: PublicRoom[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        socket.close();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(rooms ?? []);
    };
    let socket: WebSocket;
    try {
      const params: Record<string, string> = { action: 'list' };
      if (modeFilter !== 'any') params.mode = modeFilter;
      socket = new WebSocket(endpoint(params, region));
    } catch {
      reject(Error(formatTransportError(region, 'closed', 1006, 'list').message));
      return;
    }
    const timeout = window.setTimeout(() => {
      finish(Error(formatTransportError(region, opened ? 'session_wait' : 'handshake', 1006, 'list').message));
    }, 7500);
    socket.onopen = () => {
      opened = true;
    };
    socket.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === 'list' && Array.isArray(data.rooms)) {
          const normalized = (data.rooms as Record<string, unknown>[]).map((r) =>
            normalizePublicRoom(r, region)
          );
          finish(undefined, normalized);
        } else {
          finish(Error(data.message || '无法获取房间列表'));
        }
      } catch {
        finish(Error('房间列表数据格式异常'));
      }
    };
    socket.onclose = (ev) => {
      if (!settled) {
        finish(Error(formatTransportError(region, 'closed', ev.code || 1006, 'list').message));
      }
    };
  });
}

export async function fetchPublicRoomsHttp(
  region: ServerRegion = menu.region,
  modeFilter: RoomGameMode | 'any' = 'any'
): Promise<PublicRoom[]> {
  const effectiveRegion: ServerRegion = isDiscordEnvironment() ? 'cf' : region;
  try {
    const base = getHttpApiBase(effectiveRegion);
    const url = new URL(`${base}/api/rooms`);
    if (modeFilter !== 'any') url.searchParams.set('mode', modeFilter);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url.toString(), { signal: controller.signal, cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { rooms?: Record<string, unknown>[] };
        if (Array.isArray(data.rooms)) {
          return data.rooms.map((r) => normalizePublicRoom(r, effectiveRegion));
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall back to WS action=list seamlessly
  }
  return listRooms(effectiveRegion, modeFilter);
}

type Action =
  | { type: 'ready'; ready: boolean }
  | {
      type: 'settings';
      casual?: boolean;
      public?: boolean;
      mode?: RoomGameMode;
      chaseLeadMeters?: 20 | 30 | 40;
      chaseDurationMs?: number;
      roomName?: string;
      password?: string;
    }
  | { type: 'assignRole'; slot: number }
  | { type: 'kick'; slot: number }
  | { type: 'loaded' | 'leave' | 'lobby' | 'reset' | 'rejectReset' | 'start' | 'swapAndRematch' };

let ws: WebSocket | null = null;
let ticket = '',
  retryTimer = 0,
  deadline = 0;

function send(data: object) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
export function sendAction(action: Action) {
  send(action);
}

function persist(value: string) {
  try {
    if (value) {
      sessionStorage.setItem(STORE_KEY, value);
      localStorage.setItem(STORE_KEY, value);
    } else {
      sessionStorage.removeItem(STORE_KEY);
      localStorage.removeItem(STORE_KEY);
    }
  } catch {
    /* optional */
  }
}

export function resumeSaved(room: string, hintRegion?: ServerRegion | null) {
  try {
    const raw = sessionStorage.getItem(STORE_KEY) || localStorage.getItem(STORE_KEY);
    const saved = JSON.parse(raw || 'null');
    if (saved?.room === room && saved.token && (!saved.savedAt || Date.now() - saved.savedAt < 60_000)) {
      const region = hintRegion ?? normalizeRegion(saved.region) ?? menu.region;
      ticket = saved.token;
      activeRoomRegion = region;
      patch({ region });
      connect({ action: 'resume', room, token: ticket }, { region });
      return true;
    }
  } catch {
    persist('');
  }
  return false;
}

const gameListeners = new Set<(e: NetworkEnvelope) => void>();
const roomListeners = new Set<(r: RoomNetworkState) => void>();
const players = new Map<number, PlayerStateSnapshot>();
const crumbles = new Map<string, LevelEventPacket>();
let chain: ChainStateSnapshot | null = null;
let lastPose = -1000,
  lastChain = -1000,
  lastPull = -1000,
  lastIntent = '',
  lastAnim = '';
function flushGame() {
  players.clear();
  crumbles.clear();
  chain = null;
  lastPose = lastChain = lastPull = -1000;
  lastIntent = '';
  lastAnim = '';
}
const emit = (ev: NetworkEnvelope) => {
  for (const f of gameListeners) f(ev);
};
function roomState(): RoomNetworkState {
  const s = getSession();
  return {
    status: s ? 'connected' : 'offline',
    mode: !s ? 'offline' : s.slot === s.hostSlot ? 'host' : 'client',
    roomId: s?.roomId ?? null,
    localSlot: s?.slot ?? 0,
    hostSlot: s?.hostSlot ?? 0,
    // Keep reserved seats in the physics roster while the match is paused.
    onlineSlots: s?.members.map((m) => m.slot) ?? [],
    onlineCount: s?.members.filter((m) => m.online).length ?? 0,
    maxPlayers: MAX_ROOM_PLAYERS,
    fallbackReason: null,
  };
}

type Incoming =
  | ({ type: 'session'; token: string } & OnlineSession)
  | { type: 'state'; slot: number; payload: PlayerStateSnapshot }
  | { type: 'chain'; payload: ChainStateSnapshot }
  | { type: 'event'; payload: LevelEventPacket }
  | { type: 'pull'; payload: PullEventPacket }
  | { type: 'pong'; ts: number; elapsedMs: number }
  | { type: 'error'; code?: string; message: string }
  | { type: 'welcome' };

function updateRoomUrlParams(roomId: string | null, region?: ServerRegion): void {
  if (typeof window === 'undefined') return;
  // Never mutate URL search params inside Discord Activities (preserves frame_id/instance_id/platform/guild_id/channel_id)
  if (isDiscordEnvironment()) return;
  try {
    const url = new URL(window.location.href);
    if (roomId) {
      url.searchParams.set('room', roomId);
      if (region) url.searchParams.set('server', region);
    } else {
      url.searchParams.delete('room');
      url.searchParams.delete('server');
    }
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
    history.replaceState(null, '', nextUrl);
  } catch {
    // Sandboxed iframes with opaque origins may disallow replaceState
  }
}

let lastServerErrorCode = '';
let lastServerErrorMsg = '';

function handle(data: Incoming, region: ServerRegion, notice = '') {
  switch (data.type) {
    case 'session': {
      const { token, type: _, ...s } = data;
      const prev = getSession();
      if (!prev || prev.round !== s.round || s.phase === 'lobby') flushGame();
      if (token) ticket = token;
      activeRoomRegion = region;
      persist(JSON.stringify({ room: s.roomId, token: ticket, region, savedAt: Date.now() }));
      deadline = 0;
      updateRoomUrlParams(s.roomId, region);
      elapsed = s.elapsedMs;
      stamp = performance.now();
      patch({
        session: s,
        status: 'connected',
        statusDetail: '',
        error: '',
        errorCode: '',
        errorCanSwitch: false,
        region,
        lobbyNotice: notice || menu.lobbyNotice,
      });
      const r = roomState();
      for (const f of roomListeners) f(r);
      emit({ kind: 'room', payload: r });
      break;
    }
    case 'pong': {
      const now = performance.now(),
        lag = now - data.ts;
      if (gameRunning() && Number.isFinite(data.elapsedMs) && lag >= 0 && lag < 900) {
        const estimate = gameSeconds() * 1000;
        const diff = data.elapsedMs + lag / 2 - estimate;
        elapsed = estimate + (Math.abs(diff) > 300 ? diff : diff * 0.25);
        stamp = now;
      }
      break;
    }
    case 'state':
      players.set(data.slot, data.payload);
      emit({ kind: 'player', payload: data.payload });
      break;
    case 'chain':
      chain = data.payload;
      emit({ kind: 'chain', payload: chain });
      break;
    case 'pull':
      emit({ kind: 'pull', payload: data.payload });
      break;
    case 'event': {
      const p = data.payload,
        s = getSession();
      if (p.type === 'respawn') {
        flushGame();
        if (s)
          patch({
            session: {
              ...s,
              lastResetMs: p.elapsedMs ?? gameSeconds() * 1000,
              checkpointId: p.checkpointId ?? 'start',
            },
          });
      }
      if (p.type === 'crumble_trigger' && p.platformId) crumbles.set(p.platformId, p);
      if (p.type === 'checkpoint_activate' && p.checkpointId && s)
        patch({ session: { ...s, checkpointId: p.checkpointId } });
      emit({ kind: 'event', payload: p });
      break;
    }
    case 'error':
      lastServerErrorCode = data.code || '';
      lastServerErrorMsg = data.message || '操作未完成';
      patch({ error: lastServerErrorMsg, errorCode: lastServerErrorCode });
      break;
    case 'welcome':
      stop('服务器协议版本不匹配（收到 v1 握手），请切换线路或稍后重试。', 'protocol_mismatch', true);
      break;
  }
}

function stop(error = '', errorCode = '', errorCanSwitch = false) {
  clearTimeout(retryTimer);
  const old = ws;
  ws = null;
  old?.close();
  ticket = '';
  deadline = 0;
  persist('');
  flushGame();
  updateRoomUrlParams(null);
  patch({
    session: null,
    status: 'idle',
    statusDetail: '',
    error,
    errorCode,
    errorCanSwitch,
    lobbyNotice: '',
  });
}

export function leaveRoom() {
  sendAction({ type: 'leave' });
  stop();
}

export function joinRoom(name: string, room: string, explicitRegion?: ServerRegion, password?: string) {
  const cleaned = room.trim().toLowerCase();
  const prevRegion = menu.region;
  const inferred: ServerRegion = isDiscordEnvironment()
    ? 'cf'
    : (explicitRegion ?? getRegionHintFromCode(cleaned) ?? prevRegion);
  if (inferred !== prevRegion && !isDiscordEnvironment()) {
    try {
      localStorage.setItem(REGION_STORAGE_KEY, inferred);
    } catch {
      /* optional */
    }
  }
  lastRetryAction = { kind: 'join', name, room: cleaned, password };
  patch({ region: inferred, lobbyNotice: '' });
  const params: Record<string, string> = { action: 'join', room: cleaned, name };
  if (password) params.password = password;
  connect(params, {
    region: inferred,
    crossProbeAllowed: !explicitRegion && !isDiscordEnvironment(),
    autoNotice:
      !explicitRegion && !isDiscordEnvironment() && inferred !== prevRegion
        ? `已根据房间号自动对齐至${REGION_LABELS[inferred]}`
        : '',
  });
}

export function joinOrCreateRoom(
  name: string,
  roomId: string,
  options?: {
    region?: ServerRegion;
    mode?: RoomGameMode;
    casual?: boolean;
    isPublic?: boolean;
    roomName?: string;
  }
) {
  const cleaned = roomId.trim().toLowerCase();
  const region: ServerRegion = isDiscordEnvironment()
    ? 'cf'
    : (options?.region ?? getRegionHintFromCode(cleaned) ?? menu.region);
  const mode: RoomGameMode = options?.mode ?? 'coop';
  const casual = options?.casual !== false;
  const isPublic = options?.isPublic === true;
  const roomName = options?.roomName?.trim() || undefined;
  lastRetryAction = {
    kind: 'join_or_create',
    name,
    room: cleaned,
    mode,
    casual,
    isPublic,
    roomName,
  };
  patch({ region, lobbyNotice: '' });
  const params: Record<string, string> = {
    action: 'join_or_create',
    room: cleaned,
    name,
    mode,
    casual: casual ? '1' : '0',
    public: isPublic ? '1' : '0',
  };
  if (roomName) params.roomName = roomName;
  connect(params, { region });
}

export function createRoom(
  name: string,
  isPublic: boolean,
  casual: boolean,
  explicitRegion?: ServerRegion,
  mode: RoomGameMode = 'coop',
  chaseLeadMeters: 20 | 30 | 40 = 30,
  options?: { roomName?: string; password?: string }
) {
  const region: ServerRegion = isDiscordEnvironment() ? 'cf' : (explicitRegion ?? menu.region);
  lastRetryAction = {
    kind: 'create',
    name,
    isPublic,
    casual,
    mode,
    chaseLeadMeters,
    roomName: options?.roomName,
    password: options?.password,
  };
  patch({ region, lobbyNotice: '' });
  const params: Record<string, string> = {
    action: 'create',
    name,
    public: isPublic ? '1' : '0',
    casual: casual ? '1' : '0',
    mode,
  };
  if (mode === 'chase') params.chaseLead = String(chaseLeadMeters);
  if (options?.roomName?.trim()) params.roomName = options.roomName.trim();
  if (options?.password?.trim()) params.password = options.password.trim();
  connect(params, { region });
}

export function quickMatch(
  name: string,
  preferredMode: RoomGameMode | 'any' = 'any',
  options?: {
    region?: ServerRegion;
    casual?: boolean;
    chaseLeadMeters?: 20 | 30 | 40;
    roomName?: string;
  }
) {
  const region: ServerRegion = isDiscordEnvironment() ? 'cf' : (options?.region ?? menu.region);
  lastRetryAction = {
    kind: 'quickmatch',
    name,
    mode: preferredMode,
    casual: options?.casual,
    chaseLeadMeters: options?.chaseLeadMeters,
    roomName: options?.roomName,
  };
  patch({ region, lobbyNotice: '' });
  const params: Record<string, string> = {
    action: 'quickmatch',
    name,
    mode: preferredMode,
    casual: options?.casual === false ? '0' : '1',
  };
  if (options?.chaseLeadMeters) params.chaseLead = String(options.chaseLeadMeters);
  if (options?.roomName?.trim()) params.roomName = options.roomName.trim();
  connect(params, { region });
}

export function switchRegionAndRetry() {
  const next: ServerRegion = isDiscordEnvironment() ? 'cf' : otherRegion(menu.region);
  setRegion(next);
  if (!lastRetryAction) return;
  if (lastRetryAction.kind === 'create') {
    createRoom(
      lastRetryAction.name,
      lastRetryAction.isPublic,
      lastRetryAction.casual,
      next,
      lastRetryAction.mode,
      lastRetryAction.chaseLeadMeters,
      { roomName: lastRetryAction.roomName, password: lastRetryAction.password }
    );
  } else if (lastRetryAction.kind === 'quickmatch') {
    quickMatch(lastRetryAction.name, lastRetryAction.mode, {
      region: next,
      casual: lastRetryAction.casual,
      chaseLeadMeters: lastRetryAction.chaseLeadMeters,
      roomName: lastRetryAction.roomName,
    });
  } else if (lastRetryAction.kind === 'join_or_create') {
    joinOrCreateRoom(lastRetryAction.name, lastRetryAction.room, {
      region: next,
      mode: lastRetryAction.mode,
      casual: lastRetryAction.casual,
      isPublic: lastRetryAction.isPublic,
      roomName: lastRetryAction.roomName,
    });
  } else {
    joinRoom(lastRetryAction.name, lastRetryAction.room, next, lastRetryAction.password);
  }
}

interface ConnectOptions {
  region?: ServerRegion;
  attempt?: number;
  crossProbeAllowed?: boolean;
  probedFrom?: ServerRegion;
  autoNotice?: string;
}

const HANDSHAKE_TIMEOUT_MS = 9000;
const SESSION_TIMEOUT_MS = 7000;
const CONNECTED_SILENCE_MS = 12000;

function connect(params: Record<string, string>, opts: ConnectOptions = {}) {
  const region: ServerRegion = isDiscordEnvironment() ? 'cf' : (opts.region ?? menu.region);
  const attempt = opts.attempt ?? 0;
  clearTimeout(retryTimer);
  const prev = ws;
  ws = null;
  prev?.close();
  lastServerErrorCode = '';
  lastServerErrorMsg = '';

  const isResume = Boolean(getSession());
  const detail = opts.probedFrom
    ? `在${REGION_LABELS[opts.probedFrom]}未找到房间，正在检查${REGION_LABELS[region]}…`
    : attempt > 0
      ? `连接波动，正在重试${REGION_LABELS[region]}…`
      : isResume
        ? `正在重连${REGION_LABELS[region]}…`
        : `正在连接${REGION_LABELS[region]}…`;

  patch({
    status: isResume ? 'reconnecting' : 'joining',
    statusDetail: detail,
    error: '',
    errorCode: '',
    errorCanSwitch: false,
    region,
  });

  let socket: WebSocket;
  try {
    socket = new WebSocket(endpoint(params, region));
  } catch {
    const info = formatTransportError(region, 'closed', 1006, params.action);
    stop(info.message, info.errorCode, info.canSwitch);
    return;
  }

  ws = socket;
  let last = performance.now();
  let opened = false;
  let joined = false;
  let timedOutPhase: 'handshake' | 'session_wait' | 'connected' | null = null;
  let handledClose = false;

  const timer = window.setInterval(() => {
    if (ws !== socket) {
      clearInterval(timer);
      return;
    }
    const now = performance.now();
    const limit = joined ? CONNECTED_SILENCE_MS : opened ? SESSION_TIMEOUT_MS : HANDSHAKE_TIMEOUT_MS;
    if (now - last > limit) {
      timedOutPhase = joined ? 'connected' : opened ? 'session_wait' : 'handshake';
      try {
        socket.close();
      } catch {
        // ignore
      }
      closed(1006);
      return;
    }
    if (joined && socket.readyState === WebSocket.OPEN) send({ type: 'ping', ts: now });
  }, 1500);

  function closed(code: number) {
    if (handledClose) return;
    handledClose = true;
    clearInterval(timer);
    if (ws !== socket) return;
    ws = null;

    const s = getSession();
    if (code === 4009) {
      stop('已在另一个标签页或设备进入该房间。', 'replaced', false);
      return;
    }

    // Cross-route probe on explicit room_not_found so friends never get stranded by a route mismatch
    if (
      !s &&
      !joined &&
      params.action === 'join' &&
      lastServerErrorCode === 'room_not_found' &&
      opts.crossProbeAllowed &&
      !opts.probedFrom
    ) {
      const alt = otherRegion(region);
      connect(params, {
        region: alt,
        attempt: 0,
        crossProbeAllowed: false,
        probedFrom: region,
        autoNotice: `已在${REGION_LABELS[alt]}找到房间，已自动对齐线路`,
      });
      return;
    }

    // If cross-route probe also failed, report both routes truthfully
    if (!s && !joined && params.action === 'join' && opts.probedFrom) {
      const codeUpper = (params.room || '').toUpperCase();
      if (lastServerErrorCode === 'room_not_found') {
        stop(
          `国内高速服与 Cloudflare 全球服均未找到房间 ${codeUpper}，请核对房间号或确认房主仍在房间内。`,
          'room_not_found',
          false
        );
      } else {
        stop(
          `${REGION_LABELS[opts.probedFrom]}未找到房间 ${codeUpper}，且备用${REGION_LABELS[region]}暂时无法连接（代码 ${code}）。`,
          'room_not_found_alt_unreachable',
          false
        );
      }
      return;
    }

    // Explicit server-side rejection (4xxx or JSON error before close)
    if (code >= 4000 || lastServerErrorMsg) {
      const errMsg =
        lastServerErrorMsg ||
        (code === 4004
          ? '房间已满（4/4），无法加入。'
          : code === 4003
            ? '房主已将你移出房间。'
            : `连接被服务器关闭（代码 ${code}）。`);
      const canSwitch =
        !isDiscordEnvironment() &&
        ![
          'room_full',
          'room_started',
          'in_progress',
          'kicked',
          'host_reconnecting',
          'room_not_found',
          'password_required',
          'wrong_password',
          'profanity_rejected',
        ].includes(lastServerErrorCode);
      stop(errMsg, lastServerErrorCode || `close_${code}`, canSwitch);
      return;
    }

    // Pre-join transient network drop: retry once before failing
    if (!s && !joined && attempt < 1 && !timedOutPhase) {
      retryTimer = window.setTimeout(() => {
        connect(params, { ...opts, region, attempt: attempt + 1 });
      }, 800);
      patch({ status: 'joining', statusDetail: `连接波动，正在重试${REGION_LABELS[region]}…` });
      return;
    }

    if (!s || !ticket || code === 1000) {
      if (s && code === 1000) {
        stop('已离开房间。', 'left', false);
        return;
      }
      const phase: 'handshake' | 'session_wait' | 'closed' =
        timedOutPhase === 'handshake'
          ? 'handshake'
          : timedOutPhase === 'session_wait'
            ? 'session_wait'
            : 'closed';
      const info = formatTransportError(region, phase, code, params.action);
      stop(info.message, info.errorCode, info.canSwitch);
      return;
    }

    if (!deadline) deadline = Date.now() + 29000;
    if (Date.now() >= deadline) {
      stop(`重连${REGION_LABELS[region]}超时，请重新加入房间。`, 'reconnect_timeout', false);
      return;
    }
    elapsed = gameSeconds() * 1000;
    stamp = performance.now();
    patch({ status: 'reconnecting', statusDetail: `正在重连${REGION_LABELS[region]}…` });
    retryTimer = window.setTimeout(
      () => connect({ action: 'resume', room: s.roomId, token: ticket }, { region }),
      1200
    );
  }

  socket.onopen = () => {
    if (ws !== socket) return;
    opened = true;
    last = performance.now();
    if (!joined) {
      patch({ statusDetail: `已连接${REGION_LABELS[region]}，正在进入大厅…` });
    }
  };
  socket.onerror = () => {
    // Browser fires `close` right after `error`; classification happens in `closed()`.
  };
  socket.onclose = (ev) => closed(ev.code);
  socket.onmessage = (ev) => {
    if (ws !== socket) return;
    let d: Incoming;
    try {
      d = JSON.parse(ev.data) as Incoming;
    } catch {
      return;
    }
    last = performance.now();
    if (d.type === 'session') {
      joined = true;
      lastRetryAction = null;
    }
    handle(d, region, d.type === 'session' ? opts.autoNotice || '' : '');
  };
}

export const networkTransport = {
  get mode() {
    return roomState().mode;
  },
  getRoomState: roomState,
  subscribeRoomState(f: (r: RoomNetworkState) => void) {
    roomListeners.add(f);
    f(roomState());
    return () => {
      roomListeners.delete(f);
    };
  },
  subscribe(f: (e: NetworkEnvelope) => void) {
    gameListeners.add(f);
    for (const p of players.values()) f({ kind: 'player', payload: p });
    for (const p of crumbles.values())
      if (gameSeconds() * 1000 - (p.elapsedMs ?? 0) < 5600) f({ kind: 'event', payload: p });
    if (chain) f({ kind: 'chain', payload: chain });
    return () => {
      gameListeners.delete(f);
    };
  },
  getLatestSnapshots() {
    return { players, chain };
  },
  sendPlayerSnapshot(payload: PlayerStateSnapshot) {
    if (!gameRunning() || payload.id !== getSession()?.slot) return;
    const now = performance.now(),
      anim = payload.animState + '-' + payload.grounded + '-' + payload.bracing;
    if ((now - lastPose < 49 && anim === lastAnim) || (ws?.bufferedAmount ?? 0) > 32768) return;
    lastPose = now;
    lastAnim = anim;
    send({ type: 'state', payload });
  },
  sendChainSnapshot(payload: ChainStateSnapshot) {
    const now = performance.now(),
      s = getSession();
    if (
      !gameRunning() ||
      !s ||
      s.slot !== s.hostSlot ||
      now - lastChain < 65 ||
      (ws?.bufferedAmount ?? 0) > 32768
    )
      return;
    lastChain = now;
    send({ type: 'chain', payload });
  },
  sendPullEvent(payload: PullEventPacket) {
    const now = performance.now(),
      intent = payload.targetSlot + '-' + payload.active;
    if (!gameRunning() || (lastIntent === intent && now - lastPull < 65)) return;
    lastPull = now;
    lastIntent = intent;
    send({ type: 'pull', payload });
  },
  sendLevelEvent(payload: LevelEventPacket) {
    if (gameRunning()) send({ type: 'event', payload });
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    const s = getSession();
    if (menu.status === 'reconnecting' && !ws && s && ticket && (!deadline || Date.now() < deadline)) {
      clearTimeout(retryTimer);
      connect({ action: 'resume', room: s.roomId, token: ticket }, { region: activeRoomRegion });
    }
  });
}
