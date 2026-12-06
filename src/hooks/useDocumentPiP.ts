import { useCallback, useEffect, useRef, useState } from 'react';

interface DocumentPictureInPictureApi {
  requestWindow: (options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }) => Promise<Window>;
  window: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureApi;
  }
}

export interface UseDocumentPiPResult {
  isSupported: boolean;
  isEmbeddedIframe: boolean;
  isOpen: boolean;
  pipWindow: Window | null;
  pipContainer: HTMLElement | null;
  pipError: string | null;
  openPiP: (options?: { width?: number; height?: number; title?: string }) => Promise<boolean>;
  closePiP: () => void;
  clearError: () => void;
}

function copyStylesToWindow(targetWindow: Window) {
  const targetDoc = targetWindow.document;

  // Copy linked stylesheets (Google Fonts, bundled CSS)
  document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((linkEl) => {
    const clone = targetDoc.createElement('link');
    clone.rel = 'stylesheet';
    clone.href = linkEl.href;
    targetDoc.head.appendChild(clone);
  });

  // Copy inline style blocks (Vite dev CSS / Tailwind v4)
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join('\n');
      if (rules) {
        const styleEl = targetDoc.createElement('style');
        styleEl.textContent = rules;
        targetDoc.head.appendChild(styleEl);
      }
    } catch {
      // Cross-origin stylesheet already handled via <link> clone above
    }
  }
}

export function useDocumentPiP(defaultTitle = 'Working Notes'): UseDocumentPiPResult {
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const [pipContainer, setPipContainer] = useState<HTMLElement | null>(null);
  const [pipError, setPipError] = useState<string | null>(null);
  const pipWindowRef = useRef<Window | null>(null);

  const isSupported =
    typeof window !== 'undefined' &&
    'documentPictureInPicture' in window &&
    typeof window.documentPictureInPicture?.requestWindow === 'function';

  const isEmbeddedIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  const closePiP = useCallback(() => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
    }
    pipWindowRef.current = null;
    setPipWindow(null);
    setPipContainer(null);
  }, []);

  const openPiP = useCallback(
    async (options?: { width?: number; height?: number; title?: string }): Promise<boolean> => {
      setPipError(null);

      if (!isSupported || !window.documentPictureInPicture) {
        setPipError(
          'Always-on-top Floating Window requires Chrome or Edge desktop. Switching to Full-Viewport Headless Mode instead.'
        );
        return false;
      }

      // Close existing PiP window if reopening
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.focus();
        return true;
      }

      try {
        const win = await window.documentPictureInPicture.requestWindow({
          width: options?.width ?? 680,
          height: options?.height ?? 540,
        });

        win.document.title = options?.title || defaultTitle;
        win.document.documentElement.className = 'dark';
        win.document.documentElement.style.backgroundColor = '#0B0F17';
        win.document.body.style.margin = '0';
        win.document.body.style.padding = '0';
        win.document.body.style.backgroundColor = '#0B0F17';
        win.document.body.style.color = '#F1F5F9';
        win.document.body.style.overflow = 'hidden';

        copyStylesToWindow(win);

        const mountEl = win.document.createElement('div');
        mountEl.id = 'quietcue-pip-root';
        mountEl.style.height = '100vh';
        mountEl.style.width = '100vw';
        mountEl.style.overflow = 'hidden';
        win.document.body.appendChild(mountEl);

        const handleClose = () => {
          pipWindowRef.current = null;
          setPipWindow(null);
          setPipContainer(null);
        };

        win.addEventListener('pagehide', handleClose, { once: true });

        pipWindowRef.current = win;
        setPipWindow(win);
        setPipContainer(mountEl);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (isEmbeddedIframe || msg.toLowerCase().includes('top-level')) {
          setPipError(
            'Always-on-top floating windows must be launched from a standalone browser tab (not an embedded frame). Copy the app URL into a new Chrome/Edge tab, or use Headless Mode here.'
          );
        } else {
          setPipError(
            'Could not open floating overlay window in this browser. Using in-tab Headless Mode instead.'
          );
        }
        return false;
      }
    },
    [defaultTitle, isEmbeddedIframe, isSupported]
  );

  // Sync cloaked document title while floating window is open
  useEffect(() => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.document.title = defaultTitle;
    }
  }, [defaultTitle]);

  // Close PiP window cleanly if main app unmounts
  useEffect(() => {
    return () => {
      if (pipWindowRef.current && !pipWindowRef.current.closed) {
        pipWindowRef.current.close();
      }
    };
  }, []);

  return {
    isSupported,
    isEmbeddedIframe,
    isOpen: Boolean(pipWindow && pipContainer),
    pipWindow,
    pipContainer,
    pipError,
    openPiP,
    closePiP,
    clearError: () => setPipError(null),
  };
}
