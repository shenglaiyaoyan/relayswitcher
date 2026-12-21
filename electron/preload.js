'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rs', {
  windowMinimize: () => ipcRenderer.send('rs:win', 'minimize'),
  windowMaximize: () => ipcRenderer.send('rs:win', 'maximize'),
  windowClose: () => ipcRenderer.send('rs:win', 'close'),
  getState: () => ipcRenderer.invoke('rs:getState'),
  importAccount: (json, label) => ipcRenderer.invoke('rs:importAccount', json, label),
  deleteAccount: (id) => ipcRenderer.invoke('rs:deleteAccount', id),
  refreshAccount: (id) => ipcRenderer.invoke('rs:refreshAccount', id),
  saveRelay: (relay) => ipcRenderer.invoke('rs:saveRelay', relay),
  deleteRelay: (id) => ipcRenderer.invoke('rs:deleteRelay', id),
  testRelay: (id) => ipcRenderer.invoke('rs:testRelay', id),
  doSwitch: (opts) => ipcRenderer.invoke('rs:switch', opts),
  detectCodex: () => ipcRenderer.invoke('rs:detectCodex'),
  stopCodex: () => ipcRenderer.invoke('rs:stopCodex'),
  startCodex: () => ipcRenderer.invoke('rs:startCodex'),
  detectRivals: () => ipcRenderer.invoke('rs:detectRivals'),
  checkUpdate: () => ipcRenderer.invoke('rs:checkUpdate'),
  installUpdate: () => ipcRenderer.invoke('rs:installUpdate'),
  restartInstall: () => ipcRenderer.invoke('rs:restartInstall'),
  getVersion: () => ipcRenderer.invoke('rs:getVersion'),
  extractCatalog: () => ipcRenderer.invoke('rs:extractCatalog'),
  getCatalogInfo: () => ipcRenderer.invoke('rs:getCatalogInfo'),
  setCatalogMode: (mode) => ipcRenderer.invoke('rs:setCatalogMode', mode),
  saveCustomModel: (cm) => ipcRenderer.invoke('rs:saveCustomModel', cm),
  deleteCustomModel: (id) => ipcRenderer.invoke('rs:deleteCustomModel', id),
  importAccountsBatch: (texts) => ipcRenderer.invoke('rs:importAccountsBatch', texts),
  importRelaysFromCodex: () => ipcRenderer.invoke('rs:importRelaysFromCodex'),
  importAccountFromCodex: () => ipcRenderer.invoke('rs:importAccountFromCodex'),
  ocList: () => ipcRenderer.invoke('rs:oc:list'),
  ocSave: (p) => ipcRenderer.invoke('rs:oc:save', p),
  ocRemove: (id) => ipcRenderer.invoke('rs:oc:remove', id),
  ocReadConfig: () => ipcRenderer.invoke('rs:oc:readConfig'),
  ocTemplatesGet: () => ipcRenderer.invoke('rs:oc:templates:get'),
  ocTemplatesSave: (list) => ipcRenderer.invoke('rs:oc:templates:save', list),
  ocFetchModels: (relayId) => ipcRenderer.invoke('rs:oc:fetchModels', relayId),
  onUpdateEvent: (cb) => {
    const h = (_e, data) => cb(data);
    ipcRenderer.on('rs:update-event', h);
    return () => ipcRenderer.removeListener('rs:update-event', h);
  },
  onStateChanged: (cb) => {
    const h = () => cb();
    ipcRenderer.on('rs:state-changed', h);
    return () => ipcRenderer.removeListener('rs:state-changed', h);
  },
  listBackups: () => ipcRenderer.invoke('rs:listBackups'),
  restoreBackup: (id) => ipcRenderer.invoke('rs:restoreBackup', id),
  saveSettings: (s) => ipcRenderer.invoke('rs:saveSettings', s),
  onSwitchStep: (cb) => {
    const h = (_e, step) => cb(step);
    ipcRenderer.on('rs:switch-step', h);
    return () => ipcRenderer.removeListener('rs:switch-step', h);
  }
});
