const {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  screen,
  session,
} = require('electron');

const BASE_URL =
  process.env.QUIETCUE_URL ||
  process.argv.find((arg) => arg.startsWith('http://') || arg.startsWith('https://')) ||
  'http://localhost:3000';

const HEADLESS_URL = BASE_URL.includes('mode=headless')
  ? BASE_URL
  : `${BASE_URL}${BASE_URL.includes('?') ? '&' : '?'}mode=headless&desktop=1`;

let overlayWin = null;
let clickThrough = false;
let currentOpacity = 0.94;

function createStealthOverlay() {
  const { width: screenWidth } = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.min(720, Math.floor(screenWidth * 0.56));
  const winHeight = 460;
  const initialX = Math.round((screenWidth - winWidth) / 2);
  const initialY = 24;

  overlayWin = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: initialX,
    y: initialY,
    frame: false,
    transparent: false,
    backgroundColor: '#0B0F17',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    movable: true,
    hasShadow: false,
    title: 'System Host',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  // OS-LEVEL SCREEN-SHARE INVISIBILITY:
  // Windows: SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)
  // macOS: NSWindowSharingNone
  overlayWin.setContentProtection(true);
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setOpacity(currentOpacity);

  // Auto-grant microphone + silent system loopback audio (Zoom / Teams / Meet desktop calls)
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'display-capture' || permission === 'audioCapture') {
      callback(true);
      return;
    }
    callback(false);
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
        return;
      }
    } catch (err) {
      console.error('Loopback audio source error:', err);
    }
    callback({});
  });

  overlayWin.loadURL(HEADLESS_URL);

  overlayWin.on('closed', () => {
    overlayWin = null;
  });
}

function nudgeWindow(dx, dy) {
  if (!overlayWin) return;
  const [x, y] = overlayWin.getPosition();
  overlayWin.setPosition(x + dx, y + dy);
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) {
    app.dock.hide();
  }

  createStealthOverlay();

  // Global OS hotkeys (work even while Zoom, VS Code, or Chrome is focused)
  globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (!overlayWin) return;
    if (overlayWin.isVisible()) {
      overlayWin.hide();
    } else {
      overlayWin.showInactive();
      overlayWin.setContentProtection(true);
    }
  });

  globalShortcut.register('CommandOrControl+Shift+I', () => {
    if (!overlayWin) return;
    clickThrough = !clickThrough;
    overlayWin.setIgnoreMouseEvents(clickThrough, { forward: true });
  });

  globalShortcut.register('CommandOrControl+Shift+Up', () => nudgeWindow(0, -32));
  globalShortcut.register('CommandOrControl+Shift+Down', () => nudgeWindow(0, 32));
  globalShortcut.register('CommandOrControl+Shift+Left', () => nudgeWindow(-40, 0));
  globalShortcut.register('CommandOrControl+Shift+Right', () => nudgeWindow(40, 0));

  globalShortcut.register('CommandOrControl+Shift+[', () => {
    if (!overlayWin) return;
    currentOpacity = Math.max(0.38, Number((currentOpacity - 0.1).toFixed(2)));
    overlayWin.setOpacity(currentOpacity);
  });

  globalShortcut.register('CommandOrControl+Shift+]', () => {
    if (!overlayWin) return;
    currentOpacity = Math.min(1.0, Number((currentOpacity + 0.1).toFixed(2)));
    overlayWin.setOpacity(currentOpacity);
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  app.quit();
});
