# QuietCue Windows Desktop App (.exe Installer & Portable)

QuietCue runs as a completely self-contained Windows desktop application with **zero web hosting required**. It embeds its own local Express + WebSocket server strictly on `127.0.0.1` (`http://localhost:34817`), launches into **Full Studio**, and switches to an **OS-invisible Stealth Overlay** in one click or hotkey.

## Included Windows Outputs
- **`release/QuietCue-Setup-1.0.0.exe`** — Standard Windows NSIS installer (Start Menu shortcut, Desktop shortcut, and Windows Uninstaller).
- **`release/QuietCue-Portable-1.0.0.exe`** — Single-file zero-install portable executable.

---

## Option A — Build on Your Windows PC (One Command)
Requires Node.js 20+ installed once on your build machine (end users running the finished `.exe` do **not** need Node.js).

```powershell
npm install
npm run build:win
```

When complete, both executables appear in the `release/` folder.

---

## Option B — Build Automatically on GitHub Actions (No Windows PC Needed)
1. Push this repository to GitHub.
2. Open the **Actions** tab → select **Build QuietCue Windows (.exe)** → click **Run workflow** (or push a tag like `v1.0.0`).
3. Download **`QuietCue-Windows-Executables`** containing both `QuietCue-Setup-1.0.0.exe` and `QuietCue-Portable-1.0.0.exe`.

---

## First-Time Local API Key Setup (Zero Web Hosting)
QuietCue never asks for API keys inside the web UI. To activate Gemini AI on your local Windows PC:
1. Launch QuietCue.
2. Right-click the **QuietCue System Tray icon** (bottom-right clock area) and click **Open Config Folder (.env)** — or open `%APPDATA%\QuietCue\.env` (for Portable mode, you can also place a `.env` file directly next to `QuietCue-Portable-1.0.0.exe`).
3. Paste your key on the line:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   ```
4. Save the file and click **Reload Local Config (.env)** in the System Tray (or restart QuietCue).

---

## Global Windows Hotkeys (Work Even While Zoom or VS Code Is Focused)
- `Ctrl + Shift + O` — Switch between **Full Studio** and **Stealth Overlay** (keeps recording & vision alive!)
- `Ctrl + Shift + S` — Silent full-screen snap & solve (Vision AI)
- `Ctrl + Shift + H` — Instant hide / show window
- `Ctrl + Shift + I` — Toggle click-through mode (click apps underneath the overlay)
- `Ctrl + Shift + Arrow Keys` — Move Stealth Overlay anywhere on screen
- `Ctrl + Shift + [` / `]` — Adjust Stealth Overlay opacity

## Zoom Screen-Share Invisibility Check
QuietCue enables Windows `WDA_EXCLUDEFROMCAPTURE` automatically whenever Stealth Overlay is active. To ensure Zoom honors this:
1. Open **Zoom Settings → Share Screen** (or **Video → Advanced**).
2. Enable **Advanced capture with window filtering**.
3. Test once in a solo Zoom call before your live interview.
