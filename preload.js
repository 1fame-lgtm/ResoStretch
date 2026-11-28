'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function listen(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('reso', {
  init: () => ipcRenderer.invoke('init'),
  onState: (cb) => listen('state', cb),

  // écrans et résolutions (chaque appel renvoie { ok, error?, value?, state })
  refreshMonitors: () => ipcRenderer.invoke('monitors:refresh'),
  selectMonitor: (id) => ipcRenderer.invoke('monitor:select', id),
  applyMode: (id, mode) => ipcRenderer.invoke('mode:apply', id, mode),
  testMode: (id, mode) => ipcRenderer.invoke('mode:test', id, mode),
  saveDraft: (id, mode) => ipcRenderer.invoke('mode:draft', id, mode),
  revertToBase: () => ipcRenderer.invoke('base:revert'),
  useCurrentAsBase: (id) => ipcRenderer.invoke('base:useCurrent', id),
  answerConfirm: (keep) => ipcRenderer.invoke('confirm:answer', keep),
  captureScreen: (id) => ipcRenderer.invoke('capture:screen', id),

  // réglages
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  pickWallpaper: () => ipcRenderer.invoke('wallpaper:pick'),
  captureHotkey: (capturing) => ipcRenderer.send('hotkey:capture', capturing),

  // fenêtre
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  onMaximized: (cb) => listen('window:maximized', cb),
});
