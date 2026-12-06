# QuietCue Stealth Desktop Overlay (Zoom / Teams / Meet)

Because web browsers sandbox websites and cannot hide a browser window during an **Entire Screen** share, this lightweight Electron wrapper runs QuietCue's Headless Answer Overlay inside a native OS window with hardware compositor exclusion enabled.

## What It Enables
- **Invisible during Zoom / Meet / Teams full-screen sharing**: Uses `win.setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE` on Windows 10/11, `NSWindowSharingNone` on macOS).
- **Hidden from Taskbar, Dock & Alt+Tab**: Runs with `skipTaskbar: true` and `app.dock.hide()`.
- **Automatic Zoom / Desktop Audio Capture**: Grants desktop loopback audio automatically via Electron's `setDisplayMediaRequestHandler`—no browser tab picker required.
- **Global OS Hotkeys** (work even when Zoom is focused):
  - `Ctrl/Cmd + Shift + H` — Instant hide / show overlay
  - `Ctrl/Cmd + Shift + I` — Toggle click-through mode (click apps behind the overlay)
  - `Ctrl/Cmd + Shift + Arrow Keys` — Move overlay anywhere on screen
  - `Ctrl/Cmd + Shift + [` / `]` — Dim / brighten overlay opacity

## Quick Start (3 Steps)
```bash
cd desktop
npm install
QUIETCUE_URL="https://YOUR-QUIETCUE-URL" npm start
```

## Important Zoom Setting
To ensure Zoom excludes content-protected windows during screen sharing:
1. Open **Zoom Settings → Share Screen** (or **Video → Advanced**).
2. Enable **Advanced capture with window filtering**.
3. Keep Zoom updated to the latest release and test once in a solo meeting before your live interview.
