// Typed HTTP client for Sky Chain Parkour Open Accounts, Profiles, Leaderboards, Friends & Moderation.
import { getOnlineApiOrigin } from '../platform/nativeBridge';
import { getDiscordProxyPrefix, isDiscordEnvironment } from '../platform/discordBridge';

export type AvatarPresetId =
  | 'adventurer_jade'
  | 'adventurer_amber'
  | 'adventurer_azure'
  | 'adventurer_crimson'
  | 'adventurer_ivory'
  | 'adventurer_obsidian';

export interface AvatarPresetMeta {
  id: AvatarPresetId;
  nameZh: string;
  nameEn: string;
  defaultCape: string;
  accent: string;
  symbol: string;
}

export const AVATAR_PRESETS: readonly AvatarPresetMeta[] = [
  { id: 'adventurer_jade', nameZh: '翠玉行者', nameEn: 'Jade Strider', defaultCape: '#2eb886', accent: '#62e6b4', symbol: '翠' },
  { id: 'adventurer_amber', nameZh: '琥珀旅人', nameEn: 'Amber Traveler', defaultCape: '#d4a853', accent: '#ffda93', symbol: '珀' },
  { id: 'adventurer_azure', nameZh: '苍穹游侠', nameEn: 'Azure Ranger', defaultCape: '#3a86ff', accent: '#8ecae6', symbol: '穹' },
  { id: 'adventurer_crimson', nameZh: '绯红猎手', nameEn: 'Crimson Hunter', defaultCape: '#e63946', accent: '#ff8fa3', symbol: '绯' },
  { id: 'adventurer_ivory', nameZh: '象牙圣徒', nameEn: 'Ivory Pilgrim', defaultCape: '#e8e2d5', accent: '#fff7e6', symbol: '象' },
  { id: 'adventurer_obsidian', nameZh: '黑曜影者', nameEn: 'Obsidian Shade', defaultCape: '#353a4f', accent: '#9ea8d4', symbol: '曜' },
] as const;

export const CAPE_COLOR_PRESETS: readonly string[] = [
  '#d4a853',
  '#2eb886',
  '#3a86ff',
  '#e63946',
  '#e8e2d5',
  '#353a4f',
  '#9b5de5',
  '#ff7b00',
] as const;

export interface UserProfile {
  id: string;
  user_id: string;
  email: string | null;
  is_guest: boolean;
  nickname: string;
  avatar_id: AvatarPresetId;
  cape_color: string;
  friend_code: string;
  best_altitude: number;
  best_summit_sec: number | null;
  solo_chase_wins: number;
  online_chase_wins: number;
  chase_matches: number;
  best_endless_altitude: number;
  achievements: string[];
  created_at: string;
  updated_at: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: UserProfile;
}

export type RunMode = 'solo' | 'coop' | 'endless' | 'ai_chase' | 'online_chase';

export interface RunSubmission {
  mode: RunMode;
  altitude: number;
  summit_sec?: number | null;
  won?: boolean;
  role?: 'runner' | 'chaser' | 'coop' | 'solo';
  room_id?: string | null;
  achievements?: string[];
}

export interface RunRecord {
  id: string;
  mode: RunMode;
  altitude: number;
  summit_sec: number | null;
  won: boolean;
  role: string | null;
  room_id: string | null;
  created_at: string;
}

export type LeaderboardBoard = 'summit' | 'endless' | 'chase';
export type LeaderboardScope = 'global' | 'friends';

export interface PublicPlayerStats {
  user_id: string;
  nickname: string;
  avatar_id: AvatarPresetId;
  cape_color: string;
  friend_code: string;
  is_guest: boolean;
  best_altitude: number;
  best_summit_sec: number | null;
  best_endless_altitude: number;
  solo_chase_wins: number;
  online_chase_wins: number;
  total_chase_wins: number;
  chase_matches: number;
  win_rate: number;
}

export interface LeaderboardEntry extends PublicPlayerStats {
  rank: number;
  score: number;
}

export interface LeaderboardResponse {
  board: LeaderboardBoard;
  scope: LeaderboardScope;
  entries: LeaderboardEntry[];
  myRank: number | null;
  myEntry: LeaderboardEntry | null;
  updatedAt: string;
}

export type FriendProfile = PublicPlayerStats;

export interface BlockEntry {
  id: string;
  blocked_user_id: string | null;
  blocked_nickname: string | null;
  reason: string | null;
  created_at: string;
}

export type ReportCategory = 'profanity' | 'harassment' | 'cheating' | 'inappropriate_name' | 'other';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const TOKEN_STORAGE_KEY = 'skychain-auth-tokens-v1';

export function getApiBaseUrl(): string {
  if (isDiscordEnvironment() && typeof window !== 'undefined') {
    return `${window.location.origin}${getDiscordProxyPrefix()}`.replace(/\/+$/, '');
  }
  return getOnlineApiOrigin().replace(/\/+$/, '');
}

export function getStoredTokens(): AuthTokens | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthTokens>;
    if (typeof parsed.accessToken === 'string' && typeof parsed.refreshToken === 'string') {
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        expiresAt: Number(parsed.expiresAt) || 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveStoredTokens(resp: { accessToken: string; refreshToken: string; expiresIn?: number }): AuthTokens {
  const tokens: AuthTokens = {
    accessToken: resp.accessToken,
    refreshToken: resp.refreshToken,
    expiresAt: Date.now() + ((resp.expiresIn ?? 900) - 30) * 1000,
  };
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
  } catch {
    // ignore quota errors
  }
  return tokens;
}

export function clearStoredTokens(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

let inflightRefresh: Promise<AuthResponse | null> | null = null;

async function rawFetch<T>(
  path: string,
  init: RequestInit = {},
  accessToken?: string | null
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  const url = `${getApiBaseUrl()}${path}`;
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'network_error', '无法连接到账号服务器，请检查网络连接。');
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data.error === 'string' ? data.error : `http_${res.status}`,
      typeof data.message === 'string' ? data.message : `请求失败 (${res.status})`
    );
  }
  return data as T;
}

export async function refreshSession(): Promise<AuthResponse | null> {
  if (inflightRefresh) return inflightRefresh;
  const current = getStoredTokens();
  if (!current?.refreshToken) return null;

  inflightRefresh = (async () => {
    try {
      const resp = await rawFetch<AuthResponse>('/api/auth/refresh', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      saveStoredTokens(resp);
      return resp;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearStoredTokens();
      }
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

async function authedFetch<T>(path: string, init: RequestInit = {}, requireAuth = true): Promise<T> {
  let tokens = getStoredTokens();
  if (tokens && tokens.expiresAt > 0 && Date.now() >= tokens.expiresAt) {
    const refreshed = await refreshSession();
    tokens = refreshed ? getStoredTokens() : tokens;
  }
  if (requireAuth && !tokens?.accessToken) {
    throw new ApiError(401, 'unauthorized', '请先登录账号。');
  }
  try {
    return await rawFetch<T>(path, init, tokens?.accessToken ?? null);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && tokens?.refreshToken) {
      const refreshed = await refreshSession();
      if (refreshed?.accessToken) {
        return rawFetch<T>(path, init, refreshed.accessToken);
      }
    }
    throw err;
  }
}

// ===== Auth Endpoints =====

export async function registerAccount(payload: {
  email: string;
  password: string;
  nickname: string;
  avatar_id?: AvatarPresetId;
  cape_color?: string;
}): Promise<AuthResponse> {
  const resp = await rawFetch<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  saveStoredTokens(resp);
  return resp;
}

export async function loginAccount(email: string, password: string): Promise<AuthResponse> {
  const resp = await rawFetch<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  saveStoredTokens(resp);
  return resp;
}

export async function createGuestAccount(nickname?: string, avatarId?: AvatarPresetId): Promise<AuthResponse> {
  const resp = await rawFetch<AuthResponse>('/api/auth/guest', {
    method: 'POST',
    body: JSON.stringify({
      ...(nickname ? { nickname } : {}),
      ...(avatarId ? { avatar_id: avatarId } : {}),
    }),
  });
  saveStoredTokens(resp);
  return resp;
}

export async function upgradeGuestAccount(payload: {
  email: string;
  password: string;
  nickname?: string;
}): Promise<AuthResponse> {
  const resp = await authedFetch<AuthResponse>('/api/auth/upgrade', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  saveStoredTokens(resp);
  return resp;
}

export async function requestPasswordReset(
  email: string,
  friendCode?: string
): Promise<{ ok: boolean; message: string; resetCode?: string; requiresFriendCode?: boolean }> {
  return rawFetch('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email, ...(friendCode ? { friendCode } : {}) }),
  });
}

export async function confirmPasswordReset(
  email: string,
  resetCode: string,
  newPassword: string
): Promise<{ ok: boolean; message: string }> {
  return rawFetch('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ email, resetCode, newPassword }),
  });
}

export async function logoutAccount(): Promise<void> {
  const tokens = getStoredTokens();
  clearStoredTokens();
  if (tokens?.refreshToken) {
    try {
      await rawFetch('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken: tokens.refreshToken }),
      });
    } catch {
      // Best-effort revoke
    }
  }
}

export async function deleteAccountPermanent(
  confirmText: string,
  password?: string
): Promise<{ ok: boolean; deleted: boolean; deletedUserId: string }> {
  const resp = await authedFetch<{ ok: boolean; deleted: boolean; deletedUserId: string }>('/api/account', {
    method: 'DELETE',
    body: JSON.stringify({ confirmText, ...(password ? { password } : {}) }),
  });
  clearStoredTokens();
  return resp;
}

// ===== Profile & Cloud Stats =====

export async function fetchProfile(): Promise<UserProfile> {
  const data = await authedFetch<{ user: UserProfile }>('/api/profile', { method: 'GET' });
  return data.user;
}

export async function updateUserProfile(patch: {
  nickname?: string;
  avatar_id?: AvatarPresetId;
  cape_color?: string;
}): Promise<UserProfile> {
  const data = await authedFetch<{ user: UserProfile }>('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
  return data.user;
}

export async function submitRunRecord(run: RunSubmission): Promise<{ run: RunRecord; user: UserProfile }> {
  return authedFetch<{ run: RunRecord; user: UserProfile }>('/api/runs', {
    method: 'POST',
    body: JSON.stringify(run),
  });
}

export async function fetchMyRuns(): Promise<RunRecord[]> {
  const data = await authedFetch<{ runs: RunRecord[] }>('/api/runs', { method: 'GET' });
  return data.runs;
}

// ===== Leaderboard & Friends =====

export async function fetchLeaderboardApi(
  board: LeaderboardBoard = 'summit',
  scope: LeaderboardScope = 'global',
  limit = 50
): Promise<LeaderboardResponse> {
  const qs = new URLSearchParams({ board, scope, limit: String(limit) });
  return authedFetch<LeaderboardResponse>(`/api/leaderboard?${qs.toString()}`, { method: 'GET' }, scope === 'friends');
}

export async function fetchFriends(): Promise<{ friendCode: string; friends: FriendProfile[] }> {
  return authedFetch('/api/friends', { method: 'GET' });
}

export async function addFriend(query: string): Promise<{ friend: FriendProfile; friends: FriendProfile[] }> {
  return authedFetch('/api/friends', {
    method: 'POST',
    body: JSON.stringify({ query }),
  });
}

export async function removeFriend(friendId: string): Promise<void> {
  await authedFetch(`/api/friends/${encodeURIComponent(friendId)}`, { method: 'DELETE' });
}

// ===== Moderation =====

export async function fetchBlocks(): Promise<BlockEntry[]> {
  const data = await authedFetch<{ blocks: BlockEntry[] }>('/api/moderation/blocks', { method: 'GET' });
  return data.blocks;
}

export async function addBlock(payload: {
  userId?: string;
  nickname?: string;
  reason?: string;
}): Promise<{ block: BlockEntry; blocks: BlockEntry[] }> {
  return authedFetch('/api/moderation/blocks', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function removeBlock(targetIdOrNickname: string): Promise<void> {
  await authedFetch(`/api/moderation/blocks/${encodeURIComponent(targetIdOrNickname)}`, {
    method: 'DELETE',
  });
}

export async function submitReport(payload: {
  targetUserId?: string;
  targetNickname?: string;
  roomId?: string;
  category: ReportCategory;
  details?: string;
}): Promise<{ ok: boolean; reportId: string; message: string }> {
  return authedFetch('/api/moderation/reports', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, false);
}

export async function checkTextModeration(
  text: string,
  kind: 'nickname' | 'roomName' = 'nickname'
): Promise<{ ok: boolean; sanitized: string; reason?: string }> {
  return rawFetch('/api/moderation/check', {
    method: 'POST',
    body: JSON.stringify({ text, kind }),
  });
}
