const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  getConfig: () => ipcRenderer.invoke('app:getConfig'),
  saveApiKey: (apiKey) => ipcRenderer.invoke('app:saveApiKey', apiKey),
  openNewWindow: () => ipcRenderer.invoke('app:openNewWindow'),
});
