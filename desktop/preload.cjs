const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('quietcueDesktop', {
  isDesktop: true,
  captureScreen: () => ipcRenderer.invoke('quietcue:capture-screen'),
  setWindowMode: (mode) => ipcRenderer.invoke('quietcue:set-window-mode', mode),
  getWindowMode: () => ipcRenderer.invoke('quietcue:get-window-mode'),
  openConfigFolder: () => ipcRenderer.invoke('quietcue:open-config-folder'),
  getDesktopInfo: () => ipcRenderer.invoke('quietcue:get-desktop-info'),
  onSnapScreenHotkey: (callback) => {
    const handler = () => {
      try {
        callback();
      } catch {
        // Ignore callback errors
      }
    };
    ipcRenderer.on('quietcue:snap-screen', handler);
    return () => {
      ipcRenderer.removeListener('quietcue:snap-screen', handler);
    };
  },
  onWindowModeChanged: (callback) => {
    const handler = (_event, mode) => {
      try {
        callback(mode);
      } catch {
        // Ignore callback errors
      }
    };
    ipcRenderer.on('quietcue:window-mode-changed', handler);
    return () => {
      ipcRenderer.removeListener('quietcue:window-mode-changed', handler);
    };
  },
});
