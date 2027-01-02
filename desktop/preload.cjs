'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('skychainDesktop', {
  platform: 'steam',
  isElectron: true,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  toggleFullscreen: () => ipcRenderer.invoke('skychain:toggle-fullscreen'),
  setFullscreen: (enabled) => ipcRenderer.invoke('skychain:set-fullscreen', Boolean(enabled)),
  isFullscreen: () => ipcRenderer.invoke('skychain:is-fullscreen'),
  onFullscreenChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(Boolean(state));
    ipcRenderer.on('skychain:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('skychain:fullscreen-changed', listener);
  },
  quit: () => ipcRenderer.invoke('skychain:quit'),
  openExternal: (url) => ipcRenderer.invoke('skychain:open-external', String(url || '')),
  steam: {
    isAvailable: () => ipcRenderer.invoke('skychain:steam:is-available'),
    getProfile: () => ipcRenderer.invoke('skychain:steam:get-profile'),
    unlockAchievement: (id) => ipcRenderer.invoke('skychain:steam:unlock-achievement', String(id || '')),
    getUnlockedAchievements: () => ipcRenderer.invoke('skychain:steam:get-achievements'),
    saveCloudData: (key, json) => ipcRenderer.invoke('skychain:steam:save-cloud', String(key || ''), String(json || '')),
    loadCloudData: (key) => ipcRenderer.invoke('skychain:steam:load-cloud', String(key || '')),
    deleteCloudData: (key) => ipcRenderer.invoke('skychain:steam:delete-cloud', String(key || '')),
  },
});
