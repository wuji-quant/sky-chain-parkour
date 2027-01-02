import { DiscordSDK, patchUrlMappings } from '@discord/embedded-app-sdk';

export interface DiscordUserProfile {
  id: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  avatarUrl: string | null;
}

export interface DiscordActivityState {
  active: boolean;
  ready: boolean;
  sdkConnected: boolean;
  instanceId: string | null;
  channelId: string | null;
  guildId: string | null;
  roomId: string | null;
  nickname: string;
  avatarUrl: string | null;
  user: DiscordUserProfile | null;
  fallbackMode: boolean;
  proxyPrefix: string;
  error: string | null;
}

interface TokenExchangeResponse {
  configured?: boolean;
  fallback?: boolean;
  message?: string;
  access_token?: string;
  user?: {
    id?: string;
    username?: string;
    global_name?: string | null;
    avatar?: string | null;
    avatar_url?: string | null;
  } | null;
}

const DEFAULT_FALLBACK_INSTANCE_ID = 'discord-local-voice';
const DEFAULT_FALLBACK_NICKNAME = 'Discord旅人';
const SDK_READY_TIMEOUT_MS = 8000;
const BASE36_5_MOD = 36 ** 5; // 60,466,176

interface BootUrlContext {
  detected: boolean;
  frameId: string | null;
  instanceId: string | null;
  channelId: string | null;
  guildId: string | null;
  platformParam: string | null;
  nameParam: string | null;
  proxyPrefix: string;
  isDiscordHost: boolean;
}

function readViteEnv(key: string): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function computeProxyPrefixFromPathname(pathname: string): string {
  if (pathname === '/.proxy' || pathname.startsWith('/.proxy/')) {
    return '/.proxy';
  }
  return '';
}

function readBootUrlContext(): BootUrlContext {
  const envDiscord = readViteEnv('VITE_TARGET_PLATFORM').toLowerCase() === 'discord';
  if (typeof window === 'undefined') {
    return {
      detected: envDiscord,
      frameId: null,
      instanceId: null,
      channelId: null,
      guildId: null,
      platformParam: null,
      nameParam: null,
      proxyPrefix: '',
      isDiscordHost: false,
    };
  }

  let frameId: string | null = null;
  let instanceId: string | null = null;
  let channelId: string | null = null;
  let guildId: string | null = null;
  let platformParam: string | null = null;
  let nameParam: string | null = null;
  let hasFrameOrInstance = false;

  try {
    const params = new URLSearchParams(window.location.search);
    hasFrameOrInstance = params.has('frame_id') || params.has('instance_id');
    frameId = params.get('frame_id')?.trim() || null;
    instanceId = params.get('instance_id')?.trim() || null;
    channelId = params.get('channel_id')?.trim() || null;
    guildId = params.get('guild_id')?.trim() || null;
    platformParam = params.get('platform')?.trim().toLowerCase() || null;
    nameParam = params.get('name')?.trim() || null;
  } catch {
    // ignore malformed URL search
  }

  const host = window.location.hostname.toLowerCase();
  const isDiscordHost = host === 'discordsays.com' || host.endsWith('.discordsays.com');
  const proxyPrefix = computeProxyPrefixFromPathname(window.location.pathname);
  const detected = envDiscord || isDiscordHost || hasFrameOrInstance || platformParam === 'discord';

  return {
    detected,
    frameId,
    instanceId,
    channelId,
    guildId,
    platformParam,
    nameParam,
    proxyPrefix,
    isDiscordHost,
  };
}

let cachedBootContext: BootUrlContext | null = null;
let discordStickyDetected = false;
let cachedProxyPrefix: string | null = null;

function getBootContext(): BootUrlContext {
  if (!cachedBootContext) {
    cachedBootContext = readBootUrlContext();
    if (cachedBootContext.detected) discordStickyDetected = true;
    if (cachedBootContext.proxyPrefix) cachedProxyPrefix = cachedBootContext.proxyPrefix;
  }
  return cachedBootContext;
}

function fmix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

/**
 * Deterministically maps a Discord voice-channel `instanceId` into a 12-char CF-prefixed
 * v2 room ID (`'cd' + 10 lowercase base36 chars`) matching `V2_ROOM_ID_RE` (`/^[a-z0-9]{1,32}$/i`).
 * Identical across every client in the same Discord voice channel.
 */
export function deriveDiscordRoomId(instanceId: string): string {
  const normalized = (instanceId || '').trim() || DEFAULT_FALLBACK_INSTANCE_ID;

  let h1 = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    h1 ^= normalized.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  h1 = fmix32(h1 ^ normalized.length);

  const salted = `${normalized}:skychain-discord-v1`;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < salted.length; i++) {
    h2 ^= salted.charCodeAt(i);
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 = (h2 << 13) | (h2 >>> 19);
  }
  h2 = fmix32(h2 ^ h1);

  const part1 = (h1 % BASE36_5_MOD).toString(36).padStart(5, '0');
  const part2 = (h2 % BASE36_5_MOD).toString(36).padStart(5, '0');
  return `cd${part1}${part2}`;
}

export function isDiscordEnvironment(): boolean {
  if (discordStickyDetected) return true;
  if (readViteEnv('VITE_TARGET_PLATFORM').toLowerCase() === 'discord') {
    discordStickyDetected = true;
    return true;
  }
  if (typeof window === 'undefined') return false;

  const host = window.location.hostname.toLowerCase();
  if (host === 'discordsays.com' || host.endsWith('.discordsays.com')) {
    discordStickyDetected = true;
    return true;
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (
      params.has('frame_id') ||
      params.has('instance_id') ||
      params.get('platform')?.trim().toLowerCase() === 'discord'
    ) {
      discordStickyDetected = true;
      return true;
    }
  } catch {
    // ignore
  }

  return getBootContext().detected;
}

export function getDiscordProxyPrefix(): string {
  if (typeof window !== 'undefined') {
    const live = computeProxyPrefixFromPathname(window.location.pathname);
    if (live) {
      cachedProxyPrefix = live;
      return live;
    }
  }
  if (cachedProxyPrefix) return cachedProxyPrefix;
  return getBootContext().proxyPrefix;
}

function sanitizeDisplayName(raw: string | null | undefined, fallback = DEFAULT_FALLBACK_NICKNAME): string {
  const cleaned = (raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return cleaned || fallback;
}

function buildDiscordAvatarUrl(userId?: string | null, avatarHash?: string | null): string | null {
  if (!userId || !avatarHash) return null;
  const ext = avatarHash.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${encodeURIComponent(userId)}/${encodeURIComponent(avatarHash)}.${ext}?size=128`;
}

function createInitialState(): DiscordActivityState {
  const boot = getBootContext();
  if (!boot.detected) {
    return {
      active: false,
      ready: false,
      sdkConnected: false,
      instanceId: null,
      channelId: null,
      guildId: null,
      roomId: null,
      nickname: '',
      avatarUrl: null,
      user: null,
      fallbackMode: false,
      proxyPrefix: '',
      error: null,
    };
  }

  const instanceId = boot.instanceId || DEFAULT_FALLBACK_INSTANCE_ID;
  return {
    active: true,
    ready: false,
    sdkConnected: false,
    instanceId,
    channelId: boot.channelId,
    guildId: boot.guildId,
    roomId: deriveDiscordRoomId(instanceId),
    nickname: sanitizeDisplayName(boot.nameParam),
    avatarUrl: null,
    user: null,
    fallbackMode: true,
    proxyPrefix: boot.proxyPrefix,
    error: null,
  };
}

let state: DiscordActivityState = createInitialState();
let sdkInstance: DiscordSDK | null = null;
let initPromise: Promise<DiscordActivityState> | null = null;
let urlMappingsPatched = false;

const listeners = new Set<() => void>();

function updateState(patch: Partial<DiscordActivityState>): DiscordActivityState {
  state = { ...state, ...patch };
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // isolate subscriber errors
    }
  }
  return state;
}

export function getDiscordState(): DiscordActivityState {
  return state;
}

export function getDiscordSdk(): DiscordSDK | null {
  return sdkInstance;
}

export function watchDiscordState(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('discord_sdk_timeout')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function runDiscordInit(): Promise<DiscordActivityState> {
  if (!isDiscordEnvironment()) {
    return updateState({
      active: false,
      ready: false,
      sdkConnected: false,
      instanceId: null,
      channelId: null,
      guildId: null,
      roomId: null,
      nickname: '',
      avatarUrl: null,
      user: null,
      fallbackMode: false,
      proxyPrefix: '',
      error: null,
    });
  }

  const boot = getBootContext();
  const proxyPrefix = getDiscordProxyPrefix();
  const fallbackInstanceId = boot.instanceId || DEFAULT_FALLBACK_INSTANCE_ID;
  const fallbackRoomId = deriveDiscordRoomId(fallbackInstanceId);
  const fallbackNickname = sanitizeDisplayName(boot.nameParam);

  updateState({
    active: true,
    ready: false,
    sdkConnected: false,
    instanceId: fallbackInstanceId,
    channelId: boot.channelId,
    guildId: boot.guildId,
    roomId: fallbackRoomId,
    nickname: fallbackNickname,
    avatarUrl: null,
    user: null,
    fallbackMode: true,
    proxyPrefix,
    error: null,
  });

  const clientId = readViteEnv('VITE_DISCORD_CLIENT_ID');
  const hasRealDiscordFrame =
    typeof window !== 'undefined' &&
    Boolean(boot.frameId) &&
    Boolean(boot.instanceId) &&
    (boot.platformParam === 'desktop' || boot.platformParam === 'mobile');

  if (!clientId || !hasRealDiscordFrame) {
    return updateState({
      active: true,
      ready: true,
      sdkConnected: false,
      instanceId: fallbackInstanceId,
      channelId: boot.channelId,
      guildId: boot.guildId,
      roomId: fallbackRoomId,
      nickname: fallbackNickname,
      avatarUrl: null,
      user: null,
      fallbackMode: true,
      proxyPrefix,
      error: null,
    });
  }

  let sdkConnected = false;
  let instanceId = fallbackInstanceId;
  let channelId = boot.channelId;
  let guildId = boot.guildId;
  let roomId = fallbackRoomId;

  try {
    const discordSdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
    sdkInstance = discordSdk;
    await withTimeout(discordSdk.ready(), SDK_READY_TIMEOUT_MS);
    sdkConnected = true;

    if (boot.isDiscordHost && !urlMappingsPatched) {
      try {
        patchUrlMappings([{ prefix: proxyPrefix || '/', target: 'play.wzdong.xyz' }]);
        urlMappingsPatched = true;
      } catch {
        // Non-fatal: same-origin routing already handles API & WS requests cleanly
      }
    }

    instanceId = (discordSdk.instanceId || '').trim() || fallbackInstanceId;
    channelId = discordSdk.channelId ?? boot.channelId;
    guildId = discordSdk.guildId ?? boot.guildId;
    roomId = deriveDiscordRoomId(instanceId);

    updateState({
      active: true,
      ready: false,
      sdkConnected: true,
      instanceId,
      channelId,
      guildId,
      roomId,
      proxyPrefix,
    });

    const { code } = await discordSdk.commands.authorize({
      client_id: clientId,
      response_type: 'code',
      state: '',
      prompt: 'none',
      scope: ['identify'],
    });

    const tokenEndpoint = `${window.location.origin}${proxyPrefix}/api/discord/token`;
    const tokenRes = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      cache: 'no-store',
    });

    if (!tokenRes.ok) {
      return updateState({
        active: true,
        ready: true,
        sdkConnected: true,
        instanceId,
        channelId,
        guildId,
        roomId,
        nickname: fallbackNickname,
        avatarUrl: null,
        user: null,
        fallbackMode: true,
        proxyPrefix,
        error: null,
      });
    }

    const tokenData = (await tokenRes.json()) as TokenExchangeResponse;
    if (!tokenData.configured || !tokenData.access_token) {
      return updateState({
        active: true,
        ready: true,
        sdkConnected: true,
        instanceId,
        channelId,
        guildId,
        roomId,
        nickname: fallbackNickname,
        avatarUrl: null,
        user: null,
        fallbackMode: true,
        proxyPrefix,
        error: null,
      });
    }

    const auth = await discordSdk.commands.authenticate({
      access_token: tokenData.access_token,
    });

    const rpcUser = auth?.user;
    const apiUser = tokenData.user ?? null;
    const userId = rpcUser?.id || apiUser?.id || '';
    const username = rpcUser?.username || apiUser?.username || '';
    const globalName = rpcUser?.global_name ?? apiUser?.global_name ?? null;
    const avatar = rpcUser?.avatar ?? apiUser?.avatar ?? null;
    const avatarUrl = apiUser?.avatar_url ?? buildDiscordAvatarUrl(userId, avatar);
    const nickname = sanitizeDisplayName(globalName || username, fallbackNickname);

    const user: DiscordUserProfile | null = userId
      ? {
          id: userId,
          username: username || nickname,
          globalName,
          avatar,
          avatarUrl,
        }
      : null;

    return updateState({
      active: true,
      ready: true,
      sdkConnected: true,
      instanceId,
      channelId,
      guildId,
      roomId,
      nickname,
      avatarUrl,
      user,
      fallbackMode: false,
      proxyPrefix,
      error: null,
    });
  } catch {
    // Graceful silent fallback: never throw or block gameplay in Discord Activities
    return updateState({
      active: true,
      ready: true,
      sdkConnected,
      instanceId,
      channelId,
      guildId,
      roomId,
      nickname: fallbackNickname,
      avatarUrl: null,
      user: null,
      fallbackMode: true,
      proxyPrefix,
      error: null,
    });
  }
}

export function initDiscordActivity(): Promise<DiscordActivityState> {
  if (!initPromise) {
    initPromise = runDiscordInit();
  }
  return initPromise;
}
