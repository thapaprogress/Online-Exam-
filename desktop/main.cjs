const fs = require('fs');
const path = require('path');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
} = require('electron');

const PREFERRED_PORT = Number(process.env.QUIETCUE_PORT) || 34817;
const EXTERNAL_URL =
  process.env.QUIETCUE_URL ||
  process.argv.find((arg) => arg.startsWith('http://') || arg.startsWith('https://')) ||
  '';

let mainWin = null;
let tray = null;
let embeddedServer = null;
let serverModule = null;
let activeServerUrl = '';
let currentMode = 'studio'; // 'studio' | 'stealth'
let clickThrough = false;
let stealthOpacity = 0.94;
let savedStudioBounds = null;
let isQuitting = false;

// Enforce single desktop instance so double-clicking the Windows icon focuses QuietCue instead of duplicating servers
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  app.exit(0);
}

function parseEnvContent(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) result[key] = val;
  }
  return result;
}

function getConfigDir() {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function ensureUserEnvTemplate() {
  const envPath = path.join(getConfigDir(), '.env');
  if (!fs.existsSync(envPath)) {
    const template = [
      '# QuietCue Local Windows Configuration',
      '# Paste your Gemini API key below or configure it inside Privacy & Settings in the app',
      'GEMINI_API_KEY=',
      '',
    ].join('\n');
    try {
      fs.writeFileSync(envPath, template, 'utf8');
    } catch {
      // Ignore write error if userData is temporarily read-only
    }
  }
  return envPath;
}

function loadLocalEnvFiles() {
  const candidatePaths = [];
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    candidatePaths.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env'));
  }
  const userEnvPath = ensureUserEnvTemplate();
  candidatePaths.push(userEnvPath);
  candidatePaths.push(path.join(__dirname, '..', '.env'));

  if (!process.env.QUIETCUE_ENV_PATH) {
    process.env.QUIETCUE_ENV_PATH = process.env.PORTABLE_EXECUTABLE_DIR
      ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env')
      : userEnvPath;
  }

  for (const envPath of candidatePaths) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const parsed = parseEnvContent(fs.readFileSync(envPath, 'utf8'));
      for (const [key, val] of Object.entries(parsed)) {
        if (val && !process.env[key]) {
          process.env[key] = val;
        }
      }
    } catch {
      // Skip unreadable candidate path
    }
  }
}

function reloadLocalEnvFiles() {
  // Explicitly reload GEMINI_API_KEY from local .env files when user updates config
  const candidatePaths = [];
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    candidatePaths.push(path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env'));
  }
  candidatePaths.push(path.join(getConfigDir(), '.env'));

  for (const envPath of candidatePaths) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const parsed = parseEnvContent(fs.readFileSync(envPath, 'utf8'));
      if (Object.prototype.hasOwnProperty.call(parsed, 'GEMINI_API_KEY')) {
        if (parsed.GEMINI_API_KEY) {
          process.env.GEMINI_API_KEY = parsed.GEMINI_API_KEY;
        } else {
          delete process.env.GEMINI_API_KEY;
        }
        break;
      }
    } catch {
      // Ignore
    }
  }

  if (serverModule && typeof serverModule.refreshGeminiClients === 'function') {
    serverModule.refreshGeminiClients();
  }
}

function resolveAssetPath(...segments) {
  if (__dirname.includes('app.asar')) {
    const unpacked = path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), ...segments);
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return path.join(__dirname, ...segments);
}

async function bootEmbeddedLocalServer() {
  if (EXTERNAL_URL) {
    activeServerUrl = EXTERNAL_URL;
    return activeServerUrl;
  }

  process.env.QUIETCUE_EMBEDDED = '1';
  const bundlePath = path.join(__dirname, 'server-bundle.cjs');
  if (!fs.existsSync(bundlePath)) {
    throw new Error(
      'Embedded server bundle missing. Run "npm run build:desktop" from the project root first.'
    );
  }

  serverModule = require(bundlePath);
  const distDir = resolveAssetPath('dist');
  embeddedServer = await serverModule.startQuietCueServer({
    port: PREFERRED_PORT,
    host: '127.0.0.1',
    distDir,
    isProd: true,
    allowPortFallback: true,
  });

  // Use localhost hostname (resolves to 127.0.0.1) so IndexedDB origin & Firebase Auth localhost popup work reliably
  activeServerUrl = `http://localhost:${embeddedServer.port}`;
  return activeServerUrl;
}

function setOverlayChrome(win, isStealth) {
  if (typeof win.setTitleBarOverlay === 'function') {
    try {
      win.setTitleBarOverlay(
        isStealth
          ? { color: '#111827', symbolColor: '#111827', height: 1 }
          : { color: '#0B0F17', symbolColor: '#CBD5E1', height: 36 }
      );
    } catch {
      // Ignore on platforms where titleBarOverlay is unavailable
    }
  }
}

function applyWindowMode(mode, notifyRenderer = true) {
  if (!mainWin || mainWin.isDestroyed()) return;
  const nextMode = mode === 'stealth' ? 'stealth' : 'studio';

  if (nextMode === 'stealth') {
    if (currentMode === 'studio') {
      if (mainWin.isMaximized()) mainWin.unmaximize();
      savedStudioBounds = mainWin.getBounds();
    }

    const { width: screenW } = screen.getPrimaryDisplay().workAreaSize;
    const winW = Math.min(760, Math.floor(screenW * 0.56));
    const winH = 470;
    const targetX = Math.round((screenW - winW) / 2);
    const targetY = 24;

    currentMode = 'stealth';
    setOverlayChrome(mainWin, true);
    mainWin.setMinimumSize(460, 280);
    mainWin.setBounds({ x: targetX, y: targetY, width: winW, height: winH }, true);

    // OS-LEVEL SCREEN-SHARE INVISIBILITY (Windows WDA_EXCLUDEFROMCAPTURE / macOS NSWindowSharingNone)
    mainWin.setContentProtection(true);
    mainWin.setAlwaysOnTop(true, 'screen-saver');
    mainWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    mainWin.setSkipTaskbar(true);
    mainWin.setOpacity(stealthOpacity);
    mainWin.setTitle('System Host');
    if (process.platform === 'darwin' && app.dock) app.dock.hide();
    mainWin.showInactive();
  } else {
    currentMode = 'studio';
    clickThrough = false;
    mainWin.setIgnoreMouseEvents(false);
    mainWin.setContentProtection(false);
    mainWin.setAlwaysOnTop(false);
    mainWin.setVisibleOnAllWorkspaces(false);
    mainWin.setSkipTaskbar(false);
    mainWin.setOpacity(1.0);
    mainWin.setTitle('QuietCue');
    mainWin.setMinimumSize(920, 620);
    setOverlayChrome(mainWin, false);

    if (savedStudioBounds) {
      mainWin.setBounds(savedStudioBounds, true);
    } else {
      const { width: screenW, height: screenH } = screen.getPrimaryDisplay().workAreaSize;
      const w = Math.min(1320, Math.round(screenW * 0.86));
      const h = Math.min(860, Math.round(screenH * 0.86));
      mainWin.setBounds(
        {
          x: Math.round((screenW - w) / 2),
          y: Math.round((screenH - h) / 2),
          width: w,
          height: h,
        },
        true
      );
    }

    if (process.platform === 'darwin' && app.dock) app.dock.show();
    mainWin.show();
    mainWin.focus();
  }

  refreshTrayMenu();
  if (notifyRenderer && !mainWin.webContents.isDestroyed()) {
    mainWin.webContents.send('quietcue:window-mode-changed', currentMode);
  }
}

function nudgeWindow(dx, dy) {
  if (!mainWin || mainWin.isDestroyed()) return;
  const [x, y] = mainWin.getPosition();
  mainWin.setPosition(x + dx, y + dy);
}

function getTrayIcon() {
  const trayPath = resolveAssetPath('build', 'tray-icon.png');
  if (fs.existsSync(trayPath)) {
    const img = nativeImage.createFromPath(trayPath);
    if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
  }
  return nativeImage.createEmpty();
}

function refreshTrayMenu() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    {
      label: 'Open Full Studio',
      click: () => applyWindowMode('studio', true),
    },
    {
      label: 'Switch to Stealth Overlay (Ctrl+Shift+O)',
      click: () => applyWindowMode('stealth', true),
    },
    {
      label: 'Snap & Answer Screen (Ctrl+Shift+S)',
      click: () => {
        if (!mainWin) return;
        if (!mainWin.isVisible()) mainWin.showInactive();
        mainWin.webContents.send('quietcue:snap-screen');
      },
    },
    {
      label: 'Click-Through Mode (Ctrl+Shift+I)',
      type: 'checkbox',
      checked: clickThrough,
      click: () => {
        if (!mainWin) return;
        clickThrough = !clickThrough;
        mainWin.setIgnoreMouseEvents(clickThrough, { forward: true });
        refreshTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: 'Open Config Folder (.env)',
      click: () => {
        ensureUserEnvTemplate();
        shell.openPath(getConfigDir());
      },
    },
    {
      label: 'Reload Local Config (.env)',
      click: () => reloadLocalEnvFiles(),
    },
    { type: 'separator' },
    {
      label: 'Quit QuietCue',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setToolTip(`QuietCue — ${currentMode === 'stealth' ? 'Stealth Overlay' : 'Full Studio'}`);
  tray.setContextMenu(contextMenu);
}

function createTray() {
  try {
    tray = new Tray(getTrayIcon());
    tray.on('click', () => {
      if (!mainWin) return;
      if (mainWin.isVisible()) {
        mainWin.hide();
      } else if (currentMode === 'stealth') {
        mainWin.showInactive();
        mainWin.setContentProtection(true);
      } else {
        mainWin.show();
        mainWin.focus();
      }
    });
    refreshTrayMenu();
  } catch (err) {
    console.error('System tray initialization skipped:', err);
  }
}

function createMainWindow(baseUrl) {
  const { width: screenW, height: screenH } = screen.getPrimaryDisplay().workAreaSize;
  const initW = Math.min(1320, Math.round(screenW * 0.86));
  const initH = Math.min(860, Math.round(screenH * 0.86));
  const iconPath = resolveAssetPath('build', 'icon.png');

  mainWin = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: 920,
    minHeight: 620,
    x: Math.round((screenW - initW) / 2),
    y: Math.round((screenH - initH) / 2),
    backgroundColor: '#0B0F17',
    show: false,
    title: 'QuietCue',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'win32' ? 'hidden' : 'default',
    ...(process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: '#0B0F17',
            symbolColor: '#CBD5E1',
            height: 36,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });

  function isTrustedAppOrigin(targetOrOrigin) {
    if (!targetOrOrigin || !activeServerUrl) return false;
    try {
      const expectedOrigin = new URL(activeServerUrl).origin;
      if (typeof targetOrOrigin === 'string') {
        return new URL(targetOrOrigin).origin === expectedOrigin;
      }
      const rawUrl =
        typeof targetOrOrigin.getURL === 'function'
          ? targetOrOrigin.getURL()
          : typeof targetOrOrigin.url === 'string' && targetOrOrigin.url
            ? targetOrOrigin.url
            : typeof targetOrOrigin.origin === 'string'
              ? targetOrOrigin.origin
              : '';
      if (!rawUrl) return false;
      return new URL(rawUrl).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  function isAllowedOAuthPopupUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'accounts.google.com' ||
        host.endsWith('.firebaseapp.com') ||
        host === 'googleapis.com' ||
        host.endsWith('.googleapis.com')
      );
    } catch {
      return false;
    }
  }

  // Auto-grant microphone + silent system loopback audio only for our local QuietCue origin
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (
      isTrustedAppOrigin(webContents) &&
      (permission === 'media' || permission === 'display-capture' || permission === 'audioCapture')
    ) {
      callback(true);
      return;
    }
    callback(false);
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const trusted =
      isTrustedAppOrigin(request.frame?.top) ||
      isTrustedAppOrigin(request.frame) ||
      isTrustedAppOrigin(request.securityOrigin) ||
      isTrustedAppOrigin(mainWin?.webContents);

    if (!trusted) {
      try {
        callback({});
      } catch {
        // Ignore rejection when untrusted request is denied
      }
      return;
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
        return;
      }
    } catch (err) {
      console.error('Loopback audio source error:', err);
    }
    try {
      callback({});
    } catch {
      // Ignore rejection when no display source is available
    }
  });

  // Allow Firebase Google Sign-In OAuth popups to open cleanly in Electron
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 640,
          autoHideMenuBar: true,
          backgroundColor: '#0B0F17',
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  const targetUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}desktop=1`;
  mainWin.loadURL(targetUrl);

  mainWin.once('ready-to-show', () => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.show();
    }
  });

  mainWin.on('close', (event) => {
    if (!isQuitting && currentMode === 'stealth') {
      event.preventDefault();
      mainWin.hide();
    }
  });

  mainWin.on('closed', () => {
    mainWin = null;
  });
}

// ─── Secure IPC Handlers ──────────────────────────────────────────────────────
ipcMain.handle('quietcue:capture-screen', async () => {
  try {
    const primary = screen.getPrimaryDisplay();
    const targetW = Math.min(1600, Math.round(primary.size.width * primary.scaleFactor));
    const targetH = Math.min(900, Math.round(primary.size.height * primary.scaleFactor));
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: targetW || 1536, height: targetH || 864 },
    });
    const primarySource = sources[0];
    if (!primarySource) return null;
    const jpegBuffer = primarySource.thumbnail.toJPEG(82);
    return `data:image/jpeg;base64,${jpegBuffer.toString('base64')}`;
  } catch (err) {
    console.error('Silent screen capture error:', err);
    return null;
  }
});

ipcMain.handle('quietcue:set-window-mode', (_event, mode) => {
  applyWindowMode(mode, false);
  return currentMode;
});

ipcMain.handle('quietcue:get-window-mode', () => currentMode);

ipcMain.handle('quietcue:open-config-folder', async () => {
  ensureUserEnvTemplate();
  const dir = getConfigDir();
  await shell.openPath(dir);
  return dir;
});

ipcMain.handle('quietcue:get-desktop-info', () => ({
  mode: currentMode,
  serverUrl: activeServerUrl,
  configDir: getConfigDir(),
  embedded: !EXTERNAL_URL,
  geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
}));

app.on('second-instance', () => {
  if (!mainWin) return;
  if (!mainWin.isVisible()) mainWin.show();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.focus();
});

app.whenReady().then(async () => {
  loadLocalEnvFiles();

  try {
    const baseUrl = await bootEmbeddedLocalServer();
    createMainWindow(baseUrl);
    createTray();
  } catch (err) {
    console.error('QuietCue desktop failed to start:', err);
    app.quit();
    return;
  }

  // Global OS hotkeys (work even while Zoom, VS Code, or Chrome is focused)
  globalShortcut.register('CommandOrControl+Shift+O', () => {
    applyWindowMode(currentMode === 'stealth' ? 'studio' : 'stealth', true);
  });

  globalShortcut.register('CommandOrControl+Shift+S', () => {
    if (!mainWin) return;
    if (!mainWin.isVisible()) {
      mainWin.showInactive();
      if (currentMode === 'stealth') mainWin.setContentProtection(true);
    }
    mainWin.webContents.send('quietcue:snap-screen');
  });

  globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (!mainWin) return;
    if (mainWin.isVisible()) {
      mainWin.hide();
    } else if (currentMode === 'stealth') {
      mainWin.showInactive();
      mainWin.setContentProtection(true);
    } else {
      mainWin.show();
      mainWin.focus();
    }
  });

  globalShortcut.register('CommandOrControl+Shift+I', () => {
    if (!mainWin) return;
    clickThrough = !clickThrough;
    mainWin.setIgnoreMouseEvents(clickThrough, { forward: true });
    refreshTrayMenu();
  });

  globalShortcut.register('CommandOrControl+Shift+Up', () => nudgeWindow(0, -32));
  globalShortcut.register('CommandOrControl+Shift+Down', () => nudgeWindow(0, 32));
  globalShortcut.register('CommandOrControl+Shift+Left', () => nudgeWindow(-40, 0));
  globalShortcut.register('CommandOrControl+Shift+Right', () => nudgeWindow(40, 0));

  globalShortcut.register('CommandOrControl+Shift+[', () => {
    if (!mainWin || currentMode !== 'stealth') return;
    stealthOpacity = Math.max(0.38, Number((stealthOpacity - 0.1).toFixed(2)));
    mainWin.setOpacity(stealthOpacity);
  });

  globalShortcut.register('CommandOrControl+Shift+]', () => {
    if (!mainWin || currentMode !== 'stealth') return;
    stealthOpacity = Math.min(1.0, Number((stealthOpacity + 0.1).toFixed(2)));
    mainWin.setOpacity(stealthOpacity);
  });
});

app.on('before-quit', async () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  if (embeddedServer) {
    try {
      await embeddedServer.close();
    } catch {
      // Ignore shutdown errors
    }
    embeddedServer = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
