'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ipcMain } = require('electron');

const ACHIEVEMENT_API_MAP = {
  first_summit: 'ACH_FIRST_SUMMIT',
  flawless_climb: 'ACH_FLAWLESS_CLIMB',
  chase_master: 'ACH_CHASE_MASTER',
};

function sanitizeKey(key) {
  return String(key || 'default').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'default';
}

function findSteamAppId(searchDirs) {
  for (const dir of searchDirs) {
    if (!dir) continue;
    const candidate = path.join(dir, 'steam_appid.txt');
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8').trim();
        const match = raw.match(/^\d+/m);
        if (match) {
          const parsed = Number.parseInt(match[0], 10);
          if (Number.isFinite(parsed) && parsed > 0) return parsed;
        }
      }
    } catch {
      // Ignore unreadable candidates silently
    }
  }
  return null;
}

function createSteamBridge({ app }) {
  const userDataDir = app.getPath('userData');
  const localCloudDir = path.join(userDataDir, 'skychain-cloud');
  const localAchPath = path.join(localCloudDir, '_achievements.json');

  const ensureCloudDir = () => {
    try {
      fs.mkdirSync(localCloudDir, { recursive: true });
    } catch {
      // Ignore filesystem errors gracefully
    }
  };

  const readLocalAchievements = () => {
    try {
      if (!fs.existsSync(localAchPath)) return [];
      const parsed = JSON.parse(fs.readFileSync(localAchPath, 'utf8'));
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };

  const writeLocalAchievements = (list) => {
    try {
      ensureCloudDir();
      fs.writeFileSync(localAchPath, JSON.stringify(Array.from(new Set(list)), null, 2), 'utf8');
    } catch {
      // Silent fallback
    }
  };

  let steamClient = null;
  let steamAvailable = false;
  let steamAppId = null;

  const initSteam = () => {
    const searchDirs = [
      path.dirname(process.execPath),
      process.resourcesPath,
      __dirname,
      process.cwd(),
    ];
    steamAppId = findSteamAppId(searchDirs);
    if (!steamAppId) {
      steamAvailable = false;
      return;
    }

    try {
      // Optional native dependency: silently absent in standalone/unpacked builds without Steamworks SDK
      // eslint-disable-next-line global-require
      const steamworks = require('steamworks.js');
      steamClient = steamworks.init(steamAppId);
      steamAvailable = Boolean(steamClient);
    } catch {
      steamClient = null;
      steamAvailable = false;
    }
  };

  initSteam();

  const getProfile = () => {
    if (steamAvailable && steamClient?.localplayer) {
      try {
        const nickname = steamClient.localplayer.getName?.() || null;
        const steamIdObj = steamClient.localplayer.getSteamId?.();
        const steamId = steamIdObj?.steamId64 ? String(steamIdObj.steamId64) : null;
        return { available: true, steamId, nickname, source: 'steam' };
      } catch {
        // Silent degradation
      }
    }
    return { available: false, steamId: null, nickname: null, source: 'local' };
  };

  const unlockAchievement = (id) => {
    const apiName = ACHIEVEMENT_API_MAP[id];
    if (!apiName) return false;

    const current = readLocalAchievements();
    if (!current.includes(id)) {
      current.push(id);
      writeLocalAchievements(current);
    }

    if (steamAvailable && steamClient?.achievement) {
      try {
        if (!steamClient.achievement.isActivated?.(apiName)) {
          steamClient.achievement.activate?.(apiName);
        }
        return true;
      } catch {
        // Silent degradation
      }
    }
    return true;
  };

  const getUnlockedAchievements = () => {
    const merged = new Set(readLocalAchievements());
    if (steamAvailable && steamClient?.achievement) {
      for (const [id, apiName] of Object.entries(ACHIEVEMENT_API_MAP)) {
        try {
          if (steamClient.achievement.isActivated?.(apiName)) {
            merged.add(id);
          }
        } catch {
          // Ignore individual Steam query errors
        }
      }
    }
    return Array.from(merged);
  };

  const saveCloudData = (key, json) => {
    const safe = sanitizeKey(key);
    const fileName = `skychain_${safe}.json`;
    let ok = false;

    try {
      ensureCloudDir();
      fs.writeFileSync(path.join(localCloudDir, fileName), String(json), 'utf8');
      ok = true;
    } catch {
      // Ignore local disk write failure
    }

    if (steamAvailable && steamClient?.cloud) {
      try {
        const wrote = steamClient.cloud.writeFile?.(fileName, String(json));
        if (wrote) ok = true;
      } catch {
        // Silent fallback to local userData copy
      }
    }
    return ok;
  };

  const loadCloudData = (key) => {
    const safe = sanitizeKey(key);
    const fileName = `skychain_${safe}.json`;

    if (steamAvailable && steamClient?.cloud) {
      try {
        if (steamClient.cloud.fileExists?.(fileName)) {
          const data = steamClient.cloud.readFile?.(fileName);
          if (typeof data === 'string' && data.length > 0) return data;
        }
      } catch {
        // Fallback to local file
      }
    }

    try {
      const localFile = path.join(localCloudDir, fileName);
      if (fs.existsSync(localFile)) {
        return fs.readFileSync(localFile, 'utf8');
      }
    } catch {
      // Ignore read errors
    }
    return null;
  };

  const deleteCloudData = (key) => {
    const safe = sanitizeKey(key);
    const fileName = `skychain_${safe}.json`;
    let ok = false;

    try {
      const localFile = path.join(localCloudDir, fileName);
      if (fs.existsSync(localFile)) {
        fs.unlinkSync(localFile);
        ok = true;
      }
    } catch {
      // Ignore
    }

    if (steamAvailable && steamClient?.cloud) {
      try {
        if (steamClient.cloud.fileExists?.(fileName)) {
          steamClient.cloud.deleteFile?.(fileName);
          ok = true;
        }
      } catch {
        // Ignore
      }
    }
    return ok;
  };

  ipcMain.handle('skychain:steam:is-available', () => steamAvailable);
  ipcMain.handle('skychain:steam:get-profile', () => getProfile());
  ipcMain.handle('skychain:steam:unlock-achievement', (_ev, id) => unlockAchievement(id));
  ipcMain.handle('skychain:steam:get-achievements', () => getUnlockedAchievements());
  ipcMain.handle('skychain:steam:save-cloud', (_ev, key, json) => saveCloudData(key, json));
  ipcMain.handle('skychain:steam:load-cloud', (_ev, key) => loadCloudData(key));
  ipcMain.handle('skychain:steam:delete-cloud', (_ev, key) => deleteCloudData(key));

  return {
    get steamAvailable() {
      return steamAvailable;
    },
    get steamAppId() {
      return steamAppId;
    },
  };
}

module.exports = { createSteamBridge };
