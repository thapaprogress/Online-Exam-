import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  Loader2,
  Monitor,
  PictureInPicture2,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import type { UserPreferences } from '../types';
import { getDesktopBridge } from '../services/screenVision';
import {
  clearGeminiApiKey,
  saveGeminiApiKey,
  type GeminiConfigStatus,
} from '../services/api';

interface PrivacySettingsViewProps {
  preferences: UserPreferences;
  sessionCount: number;
  chunkCount: number;
  geminiConfig: GeminiConfigStatus | null;
  onGeminiConfigChange: (next: GeminiConfigStatus) => void;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  onTriggerCamouflage: () => void;
  onLaunchFloatingOverlay: () => void;
  onExportVault: () => Promise<void>;
  onImportVault: (file: File) => Promise<void>;
  onWipeVault: () => Promise<void>;
}

function buildPreconfiguredElectronMain(originUrl: string): string {
  return `const {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  screen,
  session,
} = require('electron');

const BASE_URL = process.env.QUIETCUE_URL || '${originUrl}';
const HEADLESS_URL = BASE_URL.includes('mode=headless')
  ? BASE_URL
  : \`\${BASE_URL}\${BASE_URL.includes('?') ? '&' : '?'}mode=headless&desktop=1\`;

let overlayWin = null;
let clickThrough = false;
let currentOpacity = 0.94;

function createStealthOverlay() {
  const { width: screenWidth } = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.min(720, Math.floor(screenWidth * 0.56));
  const winHeight = 460;

  overlayWin = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    x: Math.round((screenWidth - winWidth) / 2),
    y: 24,
    frame: false,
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

  // OS-LEVEL SCREEN-SHARE INVISIBILITY (Windows WDA_EXCLUDEFROMCAPTURE / macOS NSWindowSharingNone)
  overlayWin.setContentProtection(true);
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setOpacity(currentOpacity);

  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media' || permission === 'display-capture' || permission === 'audioCapture');
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (_req, cb) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        cb({ video: sources[0], audio: 'loopback' });
        return;
      }
    } catch {}
    cb({});
  });

  overlayWin.loadURL(HEADLESS_URL);
  overlayWin.on('closed', () => { overlayWin = null; });
}

function nudge(dx, dy) {
  if (!overlayWin) return;
  const [x, y] = overlayWin.getPosition();
  overlayWin.setPosition(x + dx, y + dy);
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  createStealthOverlay();

  globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (!overlayWin) return;
    if (overlayWin.isVisible()) overlayWin.hide();
    else { overlayWin.showInactive(); overlayWin.setContentProtection(true); }
  });
  globalShortcut.register('CommandOrControl+Shift+I', () => {
    if (!overlayWin) return;
    clickThrough = !clickThrough;
    overlayWin.setIgnoreMouseEvents(clickThrough, { forward: true });
  });
  globalShortcut.register('CommandOrControl+Shift+Up', () => nudge(0, -32));
  globalShortcut.register('CommandOrControl+Shift+Down', () => nudge(0, 32));
  globalShortcut.register('CommandOrControl+Shift+Left', () => nudge(-40, 0));
  globalShortcut.register('CommandOrControl+Shift+Right', () => nudge(40, 0));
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

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
`;
}

function triggerFileDownload(filename: string, content: string, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function PrivacySettingsView({
  preferences,
  sessionCount,
  chunkCount,
  geminiConfig,
  onGeminiConfigChange,
  onUpdatePreferences,
  onTriggerCamouflage,
  onLaunchFloatingOverlay,
  onExportVault,
  onImportVault,
  onWipeVault,
}: PrivacySettingsViewProps) {
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [savingApiKey, setSavingApiKey] = useState(false);
  const [apiKeyMsg, setApiKeyMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setApiKeyMsg({ type: 'err', text: 'Please paste a valid Gemini API key.' });
      return;
    }
    setSavingApiKey(true);
    setApiKeyMsg(null);
    try {
      const res = await saveGeminiApiKey(trimmed, true);
      onGeminiConfigChange({
        configured: res.configured,
        maskedKey: res.maskedKey,
        envPath: res.envPath,
      });
      setApiKeyInput('');
      setApiKeyMsg({ type: 'ok', text: `API key saved and active (${res.maskedKey}).` });
    } catch (err) {
      setApiKeyMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to verify and save API key.',
      });
    } finally {
      setSavingApiKey(false);
    }
  };

  const handleClearApiKey = async () => {
    setSavingApiKey(true);
    setApiKeyMsg(null);
    try {
      const res = await clearGeminiApiKey();
      onGeminiConfigChange({
        configured: res.configured,
        maskedKey: res.maskedKey,
        envPath: res.envPath,
      });
      setApiKeyMsg({ type: 'ok', text: 'Stored Gemini API key cleared.' });
    } catch (err) {
      setApiKeyMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to clear API key.',
      });
    } finally {
      setSavingApiKey(false);
    }
  };

  const desktopBridge = getDesktopBridge();
  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const buildWinCommand = 'npm install && npm run build:win';

  const handleImportChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      await onImportVault(file);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import vault backup.');
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadDesktopFiles = () => {
    const pkgJson = JSON.stringify(
      {
        name: 'quietcue-stealth-desktop',
        version: '1.0.0',
        main: 'main.cjs',
        scripts: { start: 'electron .' },
        dependencies: { electron: '^35.0.0' },
      },
      null,
      2
    );
    triggerFileDownload('main.cjs', buildPreconfiguredElectronMain(originUrl), 'application/javascript');
    window.setTimeout(() => {
      triggerFileDownload('package.json', pkgJson, 'application/json');
    }, 250);
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(buildWinCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Ignore clipboard error
    }
  };

  return (
    <div className="h-full overflow-y-auto px-6 py-8">
      <div className="max-w-4xl space-y-10">
        {/* Header */}
        <header className="space-y-1.5">
          <h1 className="text-xl font-semibold text-[#F8FAFC] tracking-tight">
            Discreet Mode, Floating Overlay &amp; Desktop Stealth
          </h1>
          <p className="text-sm text-[#94A3B8]">
            Configure browser floating overlays, OS-level screen-share invisibility for Zoom, instant camouflage, and local IndexedDB storage.
          </p>
        </header>

        {/* Section 0: Manual Gemini API Key Integration */}
        <section className="rounded-xl border border-white/[0.08] bg-[#101622] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[#34D399]" />
                <h2 className="text-sm font-semibold text-[#F8FAFC]">
                  Gemini API Key Integration
                </h2>
              </div>
              <p className="text-xs text-[#94A3B8]">
                Enter your Gemini API key below. It is saved locally on this machine and activates all AI features immediately without restarting.
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                geminiConfig?.configured
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  geminiConfig?.configured ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {geminiConfig?.configured
                ? `Connected (${geminiConfig.maskedKey ?? 'Configured'})`
                : 'Not Configured'}
            </span>
          </div>

          <form onSubmit={handleSaveApiKey} className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <input
                type={showApiKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  geminiConfig?.configured
                    ? `Current: ${geminiConfig.maskedKey} — paste a new key to replace`
                    : 'Paste your Gemini API key (e.g. AIza... or AQ....)'
                }
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2 pr-10 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:border-[#34D399]/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#E2E8F0]"
              >
                {showApiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <button
              type="submit"
              disabled={savingApiKey}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#04120E] transition-colors whitespace-nowrap"
            >
              {savingApiKey ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Save &amp; Verify Key
            </button>
            {geminiConfig?.configured && (
              <button
                type="button"
                disabled={savingApiKey}
                onClick={handleClearApiKey}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs font-medium text-rose-300 transition-colors whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </form>

          {apiKeyMsg && (
            <div
              className={`text-xs rounded-md px-3 py-2 border ${
                apiKeyMsg.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {apiKeyMsg.text}
            </div>
          )}

          {geminiConfig?.envPath && (
            <p className="text-[11px] text-[#64748B] font-mono break-all">
              Saved locally to: {geminiConfig.envPath}
            </p>
          )}
        </section>

        {/* Section 1: Floating Overlay & OS-Level Desktop Stealth Wrapper */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Monitor className="h-4 w-4 text-[#60A5FA]" />
                <h2 className="text-sm font-semibold text-[#F1F5F9]">
                  Floating Headless Overlay &amp; Zoom Screen-Share Invisibility
                </h2>
              </div>
              <p className="text-xs text-[#94A3B8]">
                Float answers directly above Zoom, Meet, or Teams—either via Chrome/Edge Document PiP or via our native Electron wrapper for full-screen-share invisibility.
              </p>
            </div>
            <button
              type="button"
              onClick={onLaunchFloatingOverlay}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#3B82F6]/40 bg-[#3B82F6]/15 px-3.5 py-2 text-xs font-medium text-[#93C5FD] hover:bg-[#3B82F6]/25 transition-colors whitespace-nowrap shrink-0"
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              Launch Browser Float
            </button>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#111827] divide-y divide-white/[0.06]">
            {/* Browser Document PiP Summary */}
            <div className="px-5 py-4 space-y-1.5 text-xs text-[#CBD5E1] leading-relaxed">
              <p className="text-sm font-medium text-[#F8FAFC]">
                Option 1 — Instant Browser Floating Overlay (Zero Install)
              </p>
              <p>
                Click <span className="text-[#F8FAFC] font-medium">Float Overlay</span> in Live Studio (in a standalone Chrome or Edge tab) to pop out an always-on-top headless answer window over Zoom or your IDE. Keep it completely private by sharing a specific{' '}
                <span className="text-[#F8FAFC] font-medium">Window</span> or{' '}
                <span className="text-[#F8FAFC] font-medium">Browser Tab</span> instead of Entire Screen.
              </p>
            </div>

            {/* Native Self-Contained Windows .exe App (Installer + Portable) */}
            <div className="px-5 py-4 space-y-3.5 text-xs text-[#CBD5E1] leading-relaxed">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-[#F8FAFC]">
                    Option 2 — Standalone Windows Desktop App (.exe Installer &amp; Portable · Zero Hosting)
                  </p>
                  <p className="text-[#94A3B8]">
                    Runs QuietCue&apos;s embedded local server directly on your Windows PC (<span className="font-mono text-[#CBD5E1]">127.0.0.1</span>) with Full Studio startup, one-click OS-invisible Stealth Overlay (<span className="font-mono text-[#CBD5E1]">WDA_EXCLUDEFROMCAPTURE</span>), silent full-screen vision, and desktop loopback audio.
                  </p>
                </div>

                {desktopBridge?.openConfigFolder ? (
                  <button
                    type="button"
                    onClick={() => {
                      void desktopBridge.openConfigFolder?.();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Open Local Config Folder (.env)
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleDownloadDesktopFiles}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Remote Launcher
                  </button>
                )}
              </div>

              <div className="rounded-lg border border-white/[0.08] bg-[#0B0F17] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <p className="text-[11px] text-[#94A3B8]">
                    Build <span className="font-mono text-[#CBD5E1]">QuietCue-Setup.exe</span> &amp; <span className="font-mono text-[#CBD5E1]">QuietCue-Portable.exe</span> on Windows (or push to GitHub to run the included Windows Actions workflow):
                  </p>
                  <code className="font-mono text-[11px] text-[#93C5FD] break-all">
                    {buildWinCommand}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCommand}
                  className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-[#111827] px-2.5 py-1 text-[11px] text-[#E2E8F0] hover:text-white whitespace-nowrap shrink-0"
                >
                  {copiedCmd ? <Check className="h-3 w-3 text-[#16A34A]" /> : <Copy className="h-3 w-3" />}
                  {copiedCmd ? 'Copied' : 'Copy Command'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-[11px] text-[#94A3B8]">
                <div className="space-y-1">
                  <p className="font-medium text-[#E2E8F0]">Global OS Shortcuts (work inside Zoom &amp; VS Code)</p>
                  <p><span className="font-mono text-[#CBD5E1]">Ctrl + Shift + O</span> · Switch Full Studio ↔ Stealth Overlay</p>
                  <p><span className="font-mono text-[#CBD5E1]">Ctrl + Shift + S</span> · Silent snap &amp; solve entire screen</p>
                  <p><span className="font-mono text-[#CBD5E1]">Ctrl + Shift + H</span> · Instant hide / show</p>
                  <p><span className="font-mono text-[#CBD5E1]">Ctrl + Shift + I</span> · Toggle click-through</p>
                </div>
                <div className="space-y-1">
                  <p className="font-medium text-[#E2E8F0]">Local Setup &amp; Zoom Setting</p>
                  <p>
                    Place <span className="font-mono text-[#CBD5E1]">GEMINI_API_KEY</span> in <span className="font-mono text-[#CBD5E1]">%APPDATA%\QuietCue\.env</span> (or next to the portable <span className="font-mono text-[#CBD5E1]">.exe</span>). In Zoom Settings → Share Screen, enable{' '}
                    <span className="text-[#E2E8F0]">Advanced capture with window filtering</span>.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: Instant Camouflage & Tab Cloaking */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-[#F1F5F9]">
                Instant Hotkey Camouflage &amp; Tab Cloaking
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Switch immediately to a neutral working-notes document without stopping active audio capture.
              </p>
            </div>
            <button
              type="button"
              onClick={onTriggerCamouflage}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#172033] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
            >
              <EyeOff className="h-3.5 w-3.5" />
              Test Camouflage Now
            </button>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#111827] divide-y divide-white/[0.06]">
            {/* Hotkey summary row */}
            <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-[#E2E8F0]">Camouflage Shortcuts</p>
                <p className="text-xs text-[#94A3B8]">
                  Works globally from any view inside QuietCue with zero animation delay.
                </p>
              </div>
              <div className="flex items-center gap-2 font-mono text-xs text-[#CBD5E1]">
                <kbd className="rounded border border-white/[0.14] bg-[#0B0F17] px-2 py-1">
                  Ctrl / ⌘ + Shift + H
                </kbd>
                <span className="text-[#64748B]">or</span>
                <kbd className="rounded border border-white/[0.14] bg-[#0B0F17] px-2 py-1">
                  Esc × 2
                </kbd>
              </div>
            </div>

            {/* Tab Cloaking Toggle */}
            <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-[#E2E8F0]">
                  Cloak Browser Tab Title &amp; Favicon
                </p>
                <p className="text-xs text-[#94A3B8]">
                  Replaces the QuietCue tab name and icon with a generic neutral document icon continuously.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={preferences.cloakEnabled}
                onClick={() => onUpdatePreferences({ cloakEnabled: !preferences.cloakEnabled })}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors ${
                  preferences.cloakEnabled
                    ? 'bg-[#3B82F6] border-[#3B82F6]'
                    : 'bg-[#0B0F17] border-white/[0.15]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white transition-transform mt-[3px] ${
                    preferences.cloakEnabled ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Cloaked Tab Title + Camouflage Document Title */}
            <div className="px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#CBD5E1]">
                  Cloaked Browser Tab Title
                </label>
                <input
                  type="text"
                  value={preferences.cloakTabTitle}
                  onChange={(e) => onUpdatePreferences({ cloakTabTitle: e.target.value })}
                  className="w-full rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#CBD5E1]">
                  Camouflage Document Heading
                </label>
                <input
                  type="text"
                  value={preferences.camouflageTitle}
                  onChange={(e) => onUpdatePreferences({ camouflageTitle: e.target.value })}
                  className="w-full rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Stateless Privacy Architecture */}
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-[#60A5FA]" />
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Zero-Cloud Local Privacy Guarantee
            </h2>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#111827] p-5 text-xs text-[#CBD5E1] leading-relaxed">
            <p>
              <strong className="text-[#F8FAFC]">Stateless AI Proxy, Zero Cloud Database:</strong>{' '}
              All interview recordings, transcripts, STAR stories, and vector embeddings live strictly inside this device&apos;s IndexedDB storage. Audio chunks and prompts are transmitted securely for real-time inference and are never persisted to any remote database.
            </p>
          </div>
        </section>

        {/* Section 3: On-Device IndexedDB Storage & Portability */}
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-[#94A3B8]" />
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              On-Device Vault Storage &amp; Data Ownership
            </h2>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#111827] divide-y divide-white/[0.06]">
            <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-[#E2E8F0]">Local IndexedDB Footprint</p>
                <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
                  {sessionCount} interview {sessionCount === 1 ? 'session' : 'sessions'} · {chunkCount} vector-indexed vault {chunkCount === 1 ? 'chunk' : 'chunks'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onExportVault}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#172033] transition-colors whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export JSON Backup
                </button>

                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={handleImportChange}
                />
                <button
                  type="button"
                  onClick={() => importInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#172033] transition-colors whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Backup
                </button>
              </div>
            </div>

            {importError && (
              <div className="px-5 py-3 flex items-center gap-2 text-xs text-[#FCA5A5] bg-[#DC2626]/10">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{importError}</span>
              </div>
            )}

            {/* Panic Wipe */}
            <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-[#FCA5A5]">Wipe Local Vault</p>
                <p className="text-xs text-[#94A3B8]">
                  Permanently erase all recordings, transcripts, insights, and prep notes stored in this browser.
                </p>
              </div>

              {confirmWipe ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await onWipeVault();
                      setConfirmWipe(false);
                    }}
                    className="rounded-lg bg-[#DC2626] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C] whitespace-nowrap"
                  >
                    Confirm Permanent Wipe
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmWipe(false)}
                    className="rounded-lg border border-white/[0.1] px-3 py-2 text-xs text-[#94A3B8] hover:text-white whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmWipe(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/35 bg-[#DC2626]/10 px-3.5 py-2 text-xs font-medium text-[#FCA5A5] hover:bg-[#DC2626]/20 transition-colors whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Wipe Local Data
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
