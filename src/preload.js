const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  injectText: (text) => ipcRenderer.send('inject-text', text),
  onStartRecord: (callback) => ipcRenderer.on('hotkey-start-record', callback),
  onStopRecord: (callback) => ipcRenderer.on('hotkey-stop-record', callback)
});
