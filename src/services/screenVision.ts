export interface CapturedScreenFrame {
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  capturedAt: number;
}

export type DesktopWindowMode = 'studio' | 'stealth';

export interface QuietCueDesktopInfo {
  mode: DesktopWindowMode;
  serverUrl: string;
  configDir: string;
  embedded: boolean;
  geminiConfigured: boolean;
}

export interface QuietCueDesktopBridge {
  isDesktop: true;
  captureScreen: () => Promise<string | null>;
  setWindowMode?: (mode: DesktopWindowMode) => Promise<DesktopWindowMode>;
  getWindowMode?: () => Promise<DesktopWindowMode>;
  openConfigFolder?: () => Promise<string>;
  getDesktopInfo?: () => Promise<QuietCueDesktopInfo>;
  onSnapScreenHotkey: (callback: () => void) => () => void;
  onWindowModeChanged?: (callback: (mode: DesktopWindowMode) => void) => () => void;
}

declare global {
  interface Window {
    quietcueDesktop?: QuietCueDesktopBridge;
  }
}

export function getDesktopBridge(): QuietCueDesktopBridge | null {
  if (typeof window !== 'undefined' && window.quietcueDesktop?.isDesktop) {
    return window.quietcueDesktop;
  }
  return null;
}

export type ScreenStreamResult =
  | { ok: true; stream: MediaStream; label: string }
  | { ok: false; reason: 'iframe_blocked' | 'cancelled' | 'unsupported'; message: string };

/**
 * Prompts the user once to pick their Entire Screen (or a specific window/tab) for real-time visual context.
 * Uses low frame rate (2–5 fps) to keep CPU/GPU overhead near zero during video calls.
 */
export async function requestDedicatedScreenStream(): Promise<ScreenStreamResult> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return {
      ok: false,
      reason: 'unsupported',
      message:
        'Screen capture is not supported in this browser. Open QuietCue in Chrome, Edge, or the Desktop Stealth App.',
    };
  }

  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 2, max: 5 },
        width: { ideal: 1920, max: 2560 },
        height: { ideal: 1080, max: 1440 },
      },
      audio: false,
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      for (const t of stream.getTracks()) t.stop();
      return {
        ok: false,
        reason: 'cancelled',
        message: 'No screen video track was selected.',
      };
    }

    const label = videoTrack.label || 'Shared Screen';
    return { ok: true, stream, label };
  } catch (err) {
    const error = err as DOMException | Error;
    const msg = (error?.message || '').toLowerCase();
    const isEmbedded = window.self !== window.top;
    const isPolicyBlocked =
      msg.includes('permissions policy') ||
      msg.includes('display-capture') ||
      msg.includes('disallowed') ||
      (error?.name === 'NotAllowedError' &&
        isEmbedded &&
        !msg.includes('cancel') &&
        !msg.includes('denied by user') &&
        !msg.includes('permission denied'));

    if (isPolicyBlocked) {
      return {
        ok: false,
        reason: 'iframe_blocked',
        message:
          'This embedded preview frame blocks full-screen capture. Open QuietCue in its own standalone browser tab (copy URL) or use the Desktop Stealth App.',
      };
    }

    return {
      ok: false,
      reason: 'cancelled',
      message: 'Screen picker was dismissed. Click "Watch Screen" anytime to let QuietCue see your screen.',
    };
  }
}

/**
 * Reusable offscreen video + canvas capture controller with lightweight grayscale pixel-diff change detection.
 */
export class ScreenFrameGrabber {
  private video: HTMLVideoElement;
  private fullCanvas: HTMLCanvasElement;
  private diffCanvas: HTMLCanvasElement;
  private currentStream: MediaStream | null = null;
  private prevSignature: Uint8Array | null = null;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.autoplay = true;

    this.fullCanvas = document.createElement('canvas');
    this.diffCanvas = document.createElement('canvas');
    this.diffCanvas.width = 48;
    this.diffCanvas.height = 27;
  }

  async attachStream(stream: MediaStream | null): Promise<void> {
    if (this.currentStream === stream) return;
    this.currentStream = stream;
    this.prevSignature = null;

    if (!stream) {
      this.video.srcObject = null;
      return;
    }

    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch {
      // Autoplay may be deferred; video frames still render when readyState >= 2
    }
  }

  hasLiveVideo(): boolean {
    if (!this.currentStream) return false;
    return this.currentStream
      .getVideoTracks()
      .some((track) => track.readyState === 'live');
  }

  private async ensureVideoReady(timeoutMs = 1500): Promise<boolean> {
    if (!this.hasLiveVideo()) return false;
    if (this.video.readyState >= 2 && this.video.videoWidth > 0 && this.video.videoHeight > 0) {
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const timer = window.setTimeout(() => {
        cleanup();
        resolve(this.video.videoWidth > 0 && this.video.videoHeight > 0);
      }, timeoutMs);

      const onReady = () => {
        if (this.video.videoWidth > 0 && this.video.videoHeight > 0) {
          cleanup();
          resolve(true);
        }
      };

      const cleanup = () => {
        window.clearTimeout(timer);
        this.video.removeEventListener('loadeddata', onReady);
        this.video.removeEventListener('loadedmetadata', onReady);
      };

      this.video.addEventListener('loadeddata', onReady);
      this.video.addEventListener('loadedmetadata', onReady);
      this.video.play().catch(() => {});
    });
  }

  /**
   * Captures a crisp JPEG frame (up to 1536px wide so 10pt IDE code, equations, and slides remain legible).
   * Automatically prefers Electron's silent desktopCapturer when running inside the Stealth Desktop Wrapper.
   */
  async captureFrame(maxWidth = 1536, quality = 0.82): Promise<CapturedScreenFrame | null> {
    // 1. Electron silent full-screen capture (zero picker popup, OS-invisible overlay)
    const desktop = getDesktopBridge();
    if (desktop) {
      try {
        const dataUrl = await desktop.captureScreen();
        if (dataUrl && dataUrl.includes(',')) {
          const base64 = dataUrl.split(',')[1];
          if (base64) {
            return {
              base64,
              mimeType: 'image/jpeg',
              width: 1536,
              height: 864,
              capturedAt: Date.now(),
            };
          }
        }
      } catch {
        // Fall through to MediaStream capture if Electron IPC fails
      }
    }

    // 2. Browser live MediaStream frame snapshot
    const ready = await this.ensureVideoReady();
    if (!ready) return null;

    const srcW = this.video.videoWidth;
    const srcH = this.video.videoHeight;
    if (!srcW || !srcH) return null;

    const scale = srcW > maxWidth ? maxWidth / srcW : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    this.fullCanvas.width = targetW;
    this.fullCanvas.height = targetH;
    const ctx = this.fullCanvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    ctx.drawImage(this.video, 0, 0, targetW, targetH);
    const dataUrl = this.fullCanvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;

    return {
      base64: dataUrl.slice(commaIdx + 1),
      mimeType: 'image/jpeg',
      width: targetW,
      height: targetH,
      capturedAt: Date.now(),
    };
  }

  /**
   * Computes a lightweight 48x27 grayscale pixel delta (0.0 -> 1.0) against the previous tick.
   * Runs 100% locally in <1ms with zero network or API cost.
   */
  async sampleVisualDelta(): Promise<number> {
    const ready = await this.ensureVideoReady(600);
    if (!ready) return 0;

    const ctx = this.diffCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 0;

    ctx.drawImage(this.video, 0, 0, this.diffCanvas.width, this.diffCanvas.height);
    const { data } = ctx.getImageData(0, 0, this.diffCanvas.width, this.diffCanvas.height);

    const pixelCount = this.diffCanvas.width * this.diffCanvas.height;
    const signature = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      const offset = i * 4;
      signature[i] = Math.round(
        data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114
      );
    }

    if (!this.prevSignature) {
      this.prevSignature = signature;
      return 0;
    }

    let totalDiff = 0;
    for (let i = 0; i < pixelCount; i++) {
      totalDiff += Math.abs(signature[i] - this.prevSignature[i]);
    }
    this.prevSignature = signature;

    return totalDiff / (pixelCount * 255);
  }

  resetChangeBaseline(): void {
    this.prevSignature = null;
  }

  dispose(): void {
    this.currentStream = null;
    this.prevSignature = null;
    this.video.srcObject = null;
  }
}
