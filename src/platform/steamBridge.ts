/**
 * Steamworks desktop bridge with graceful silent degradation.
 * When `steam_appid.txt` or `steamworks.js` is absent (or on Web / Android),
 * every method resolves cleanly using localStorage persistence with ZERO runtime errors.
 */

export type SteamAchievementId = 'first_summit' | 'flawless_climb' | 'chase_master';

export interface SteamAchievementMeta {
  id: SteamAchievementId;
  steamApiName: string;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
}

export const STEAM_ACHIEVEMENTS: Record<SteamAchievementId, SteamAchievementMeta> = {
  first_summit: {
    id: 'first_summit',
    steamApiName: 'ACH_FIRST_SUMMIT',
    titleZh: '云巅首登',
    titleEn: 'First Summit',
    descZh: '首次抵达 679m 苍穹金色神殿',
    descEn: 'Reach the 679m Celestial Sky Temple for the first time',
  },
  flawless_climb: {
    id: 'flawless_climb',
    steamApiName: 'ACH_FLAWLESS_CLIMB',
    titleZh: '无失误登顶',
    titleEn: 'Flawless Ascent',
    descZh: '在硬核模式或零失误条件下登上神殿之巅',
    descEn: 'Reach the summit without checkpoint resets or falls',
  },
  chase_master: {
    id: 'chase_master',
    steamApiName: 'ACH_CHASE_MASTER',
    titleZh: '游龙追逐大师',
    titleEn: 'Chase Master',
    descZh: '在 AI 追逐或多人追逐模式中赢得胜利',
    descEn: 'Win a match in AI Chase or Online Multiplayer Chase mode',
  },
};

export interface SteamProfile {
  available: boolean;
  steamId: string | null;
  nickname: string | null;
  source: 'steam' | 'local';
}

const LOCAL_ACHIEVEMENTS_KEY = 'skychain_achievements_v1';
const LOCAL_CLOUD_PREFIX = 'skychain_cloud_v1:';
const VALID_ACHIEVEMENTS = new Set<string>(Object.keys(STEAM_ACHIEVEMENTS));

function readLocalAchievements(): SteamAchievementId[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_ACHIEVEMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SteamAchievementId => typeof item === 'string' && VALID_ACHIEVEMENTS.has(item));
  } catch {
    return [];
  }
}

function writeLocalAchievements(list: SteamAchievementId[]): void {
  if (typeof window === 'undefined') return;
  try {
    const unique = Array.from(new Set(list));
    window.localStorage.setItem(LOCAL_ACHIEVEMENTS_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

function sanitizeCloudKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'default';
}

export async function isSteamAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.skychainDesktop?.steam) return false;
  try {
    return Boolean(await window.skychainDesktop.steam.isAvailable());
  } catch {
    return false;
  }
}

/**
 * Fetches the active Steam persona nickname & SteamID64 when Steamworks is active.
 * Degrades silently to `{ available: false, steamId: null, nickname: null, source: 'local' }`.
 */
export async function getSteamProfile(): Promise<SteamProfile> {
  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    try {
      const profile = await window.skychainDesktop.steam.getProfile();
      if (profile && profile.available) {
        return {
          available: true,
          steamId: profile.steamId ?? null,
          nickname: profile.nickname ?? null,
          source: 'steam',
        };
      }
    } catch {
      // Silent graceful fallback
    }
  }

  let fallbackName: string | null = null;
  if (typeof window !== 'undefined') {
    try {
      fallbackName = window.localStorage.getItem('skychain-name') || null;
    } catch {
      fallbackName = null;
    }
  }

  return {
    available: false,
    steamId: null,
    nickname: fallbackName,
    source: 'local',
  };
}

export function getUnlockedAchievements(): SteamAchievementId[] {
  return readLocalAchievements();
}

/**
 * Unlocks an achievement locally and forwards it to Steamworks when available.
 * Returns `true` if this achievement was newly unlocked locally.
 */
export async function unlockAchievement(id: SteamAchievementId): Promise<boolean> {
  if (!VALID_ACHIEVEMENTS.has(id)) return false;

  const existing = readLocalAchievements();
  const newlyUnlocked = !existing.includes(id);
  if (newlyUnlocked) {
    writeLocalAchievements([...existing, id]);
  }

  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    try {
      await window.skychainDesktop.steam.unlockAchievement(id);
    } catch {
      // Silent graceful fallback when Steamworks is unavailable
    }
  }

  return newlyUnlocked;
}

/**
 * Merges achievements fetched from the cloud account with local & Steam state.
 */
export async function syncAchievementsFromCloud(cloudIds: readonly string[]): Promise<SteamAchievementId[]> {
  const merged = new Set<SteamAchievementId>(readLocalAchievements());
  for (const id of cloudIds) {
    if (VALID_ACHIEVEMENTS.has(id)) {
      merged.add(id as SteamAchievementId);
    }
  }

  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    try {
      const desktopIds = await window.skychainDesktop.steam.getUnlockedAchievements();
      for (const id of desktopIds) {
        if (VALID_ACHIEVEMENTS.has(id)) merged.add(id as SteamAchievementId);
      }
    } catch {
      // Silent fallback
    }
  }

  const list = Array.from(merged);
  writeLocalAchievements(list);

  // Backfill any merged achievements into Steam silently
  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    for (const id of list) {
      try {
        await window.skychainDesktop.steam.unlockAchievement(id);
      } catch {
        // Silent fallback
      }
    }
  }

  return list;
}

/**
 * Writes structured save data to localStorage and mirrors it to Steam Cloud (or Electron userData fallback).
 */
export async function saveCloudData<T>(key: string, payload: T): Promise<boolean> {
  const safeKey = sanitizeCloudKey(key);
  let serialized: string;
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return false;
  }

  let savedLocally = false;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCAL_CLOUD_PREFIX + safeKey, serialized);
      savedLocally = true;
    } catch {
      savedLocally = false;
    }
  }

  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    try {
      const savedSteam = await window.skychainDesktop.steam.saveCloudData(safeKey, serialized);
      return savedSteam || savedLocally;
    } catch {
      return savedLocally;
    }
  }

  return savedLocally;
}

/**
 * Loads structured save data from Steam Cloud first (if available) and falls back cleanly to localStorage.
 */
export async function loadCloudData<T>(key: string): Promise<T | null> {
  const safeKey = sanitizeCloudKey(key);

  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    try {
      const remoteRaw = await window.skychainDesktop.steam.loadCloudData(safeKey);
      if (remoteRaw) {
        const parsed = JSON.parse(remoteRaw) as T;
        try {
          window.localStorage.setItem(LOCAL_CLOUD_PREFIX + safeKey, remoteRaw);
        } catch {
          // ignore local cache mirror errors
        }
        return parsed;
      }
    } catch {
      // fall through to localStorage
    }
  }

  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_CLOUD_PREFIX + safeKey);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function deleteCloudData(key: string): Promise<void> {
  const safeKey = sanitizeCloudKey(key);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LOCAL_CLOUD_PREFIX + safeKey);
    } catch {
      // ignore
    }
  }

  if (typeof window !== 'undefined' && window.skychainDesktop?.steam) {
    try {
      await window.skychainDesktop.steam.deleteCloudData(safeKey);
    } catch {
      // ignore
    }
  }
}
