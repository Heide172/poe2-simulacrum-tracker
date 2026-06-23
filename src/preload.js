'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  onState: (cb) => ipcRenderer.on('state', (_e, state) => cb(state)),
  excludeRun: (id, value) => ipcRenderer.invoke('exclude-run', { id, value }),
  setRevenue: (id, value) => ipcRenderer.invoke('set-revenue', { id, value }),
  setCost: (id, value) => ipcRenderer.invoke('set-cost', { id, value }),
  setPrice: (key, value) => ipcRenderer.invoke('set-price', { key, value }),
  clearCaptured: (id) => ipcRenderer.invoke('clear-captured', id),
  setAutoCapture: (on) => ipcRenderer.invoke('set-auto-capture', on),
  setOpacity: (v) => ipcRenderer.invoke('set-opacity', v),
  applyConfig: (patch) => ipcRenderer.invoke('apply-config', patch),
  pickLog: () => ipcRenderer.invoke('pick-log'),
  window: (action) => ipcRenderer.invoke('window', action),
  loadout: (action) => ipcRenderer.invoke('loadout', action),
  onLoadoutEvent: (cb) => ipcRenderer.on('loadout-event', (_e, evt) => cb(evt)),
  setGggClientId: (value) => ipcRenderer.invoke('set-ggg-client-id', value),
  setGggCharacter: (value) => ipcRenderer.invoke('set-ggg-character', value),
  gggConnect: () => ipcRenderer.invoke('ggg-connect'),
  gggDisconnect: () => ipcRenderer.invoke('ggg-disconnect'),
  gggCaptureSample: () => ipcRenderer.invoke('ggg-capture-sample'),
  captureScreen: () => ipcRenderer.invoke('capture-screen'),
});
