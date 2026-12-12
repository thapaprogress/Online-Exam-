# QuietCue — Private Live Interview & Coding Co-Pilot

> **Local-first AI teleprompter & real-time interview copilot** built with **React 19 + TypeScript + Vite + Express/WebSocket + Gemini AI + IndexedDB + Electron Desktop Stealth Wrapper**.

QuietCue captures both your microphone and interviewer audio (Browser Tab audio or Desktop System Loopback), matches questions against your personal **Knowledge Vault** using hybrid RAG (Gemini embeddings + keyword scoring), optionally watches shared coding problems on screen, and streams concise, STAR, or deep technical cues in a **Stealth Overlay** or **Document Picture-in-Picture** window.

---

## Screenshots

### 1. Live Studio — Real-Time Copilot & Auto-Scroll Teleprompter
![QuietCue Live Studio](docs/screenshots/01_live_studio.png)

### 2. Knowledge Vault — Personal Context & Hybrid RAG Memory
![QuietCue Knowledge Vault](docs/screenshots/03_knowledge_vault.png)

### 3. Sessions — Transcripts, AI Summaries & STAR Story Promotion
![QuietCue Sessions](docs/screenshots/02_sessions.png)

### 4. Privacy, Camouflage & Desktop Stealth Controls
![QuietCue Privacy & Discreet](docs/screenshots/04_privacy_discreet.png)

### 5. In-App How It Works Guide
![QuietCue How It Works](docs/screenshots/05_how_it_works.png)

---

## Key Features

- **Dual-Stream Audio + Strict Speaker Separation (`/ws/transcribe`)**
  - **Mic + Tab / System Loopback:** Capture interviewer audio (`interviewer` channel) and your mic (`candidate` channel) simultaneously with strict role isolation, acoustic echo suppression, live **Me / Int** dual RMS meters, and **auto-reconnecting** Gemini Live WebSockets.
  - **Mic-Only Smart Classification + 1-Click Toggle Re-Answer:** Distinguishes interviewer questions from candidate replies automatically; clicking any speaker badge toggles `Interviewer ↔ Candidate` and can immediately trigger an answer.
- **Hybrid RAG Knowledge Vault (`IndexedDB` + optional Firebase Sync)**
  - Import resumes, project notes, PDFs (extracted client-side via `pdfjs-dist`), or audio recordings.
  - Indexed locally with Gemini embeddings + keyword matching so answers cite your real projects and metrics.
- **3 Answer Styles & Hands-Free Teleprompter**
  - Switch live between **Concise**, **STAR**, and **Technical** formats with adjustable font size and `Off` / `Slow` / `Natural` / `Fast` auto-scroll.
- **Screen-Watch Coding Copilot (`Alt + S`)**
  - Samples screen frames (with frame-diff detection) to analyze live LeetCode/system-design prompts without copy-pasting.
- **Stealth Modes & Privacy**
  - **Desktop Electron Stealth Mode (`desktop/main.cjs`):** Uses `setContentProtection(true)` so the overlay is invisible to screen-share / capture APIs on Windows, plus **Click-Through**, **Always-on-Top**, and **Adjustable Opacity**.
  - **Browser Document PiP (`Float Overlay`):** Pop out an always-on-top mini prompter directly from Chromium browsers.
  - **Boss-Screen Camouflage (`Esc × 2`):** Instantly replaces QuietCue with a clean benign productivity screen.
- **Localhost-Hardened API Server (`server.ts`)**
  - Binds to `127.0.0.1` by default (`QUIETCUE_HOST` configurable), enforces local `Origin` checks on HTTP APIs and `/ws/transcribe` WebSocket upgrades, masks API keys, and stores `.env` keys with newline sanitization.

---

## How It Works (6-Step Session Workflow)

1. **Connect Gemini API Key**
   - Click **API Key** in the top bar (or open **Privacy & Discreet**) and enter your Gemini API key. It is saved locally in `.env` and masked in UI responses.
2. **Seed Your Knowledge Vault**
   - Open **Knowledge Vault** and upload PDFs, Markdown/text docs, or add custom Q&A notes. QuietCue splits and embeds them locally in IndexedDB.
3. **Select Audio Capture Mode**
   - In **Live Studio**, choose **Mic + Tab** (share browser Meet/Zoom tab with audio) or use the **Desktop Stealth App** for automatic system loopback + mic capture.
4. **Launch Stealth Overlay or Float Window**
   - In Windows Desktop mode, toggle Stealth Overlay (`Ctrl + Shift + O`) with click-through (`Ctrl + Shift + I`). In Browser mode, click **Float Overlay** (Document PiP).
5. **Run Live Session & Screen Watch**
   - Click **Start Live**. QuietCue transcribes interviewer questions, runs hybrid RAG retrieval, and streams structured answers. Press `Alt + S` anytime to analyze a coding prompt on screen or `Alt + A` to answer the latest transcript turn.
6. **Review Summary & Promote STAR Stories**
   - Stop recording to auto-generate a structured summary, key insights, follow-up actions, and promote standout answers directly into your **Knowledge Vault**.

---

## Keyboard Shortcuts

| Shortcut | Scope | Action |
| --- | --- | --- |
| `Alt + S` | In-App | Capture screen & analyze problem (**See Screen**) |
| `Alt + A` | In-App | Generate answer for latest speech (**Answer Latest**) |
| `Esc × 2` / `Ctrl + Shift + H` | In-App / Global | Toggle **Camouflage** / Hide/Show Stealth Overlay |
| `Ctrl + Shift + I` | Desktop Global | Toggle **Click-Through** (mouse passes through overlay) |
| `Ctrl + Shift + O` | Desktop Global | Toggle **Studio ↔ Stealth** overlay mode |
| `Ctrl + Shift + G` | Desktop Global | Trigger / snapshot live answer cue |
| `Ctrl + Shift + ↓` | Desktop Global | Adjust stealth window opacity |

---

## Installation & Running Locally

### Prerequisites
- **Node.js 20+** and **npm** (or **Bun**)
- A **Google Gemini API Key**

### 1. Clone & Install
```bash
git clone https://github.com/thapaprogress/Online-Exam-.git
cd Online-Exam-
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env` (or configure via the in-app **API Key** modal):
```bash
cp .env.example .env
# Set GEMINI_API_KEY=your_key_here
```

### 3. Run in Development (Web App + API Server)
```bash
npm run dev
```
Open **`http://127.0.0.1:3000`** in Chrome/Edge.

### 4. Production Web Build
```bash
npm run lint
npm run build
NODE_ENV=production npm start
```

### 5. Desktop Stealth App (Windows / Electron)
```bash
# Bundle frontend + embedded server + tray/app icons
npm run build:desktop

# Package Windows NSIS installer & Portable .exe into release/
npm run build:win
```

---

## Architecture Overview

```
Online-Exam/
├── server.ts                  # Express API + /ws/transcribe Gemini Live WS proxy (127.0.0.1)
├── src/
│   ├── App.tsx                # Main workspace shell, audio/WS orchestration, Vault & cloud sync
│   ├── components/
│   │   ├── LiveStudio.tsx     # Live prompter, Screen Watch, audio meter & manual ask bar
│   │   ├── SessionsView.tsx   # Past sessions, transcripts, AI summary & STAR export
│   │   ├── KnowledgeVaultView.tsx # Local/cloud document & note indexer
│   │   ├── PrivacySettingsView.tsx # Desktop wrapper setup, camouflage & vault wipe
│   │   ├── HowItWorksView.tsx # Interactive in-app workflow & shortcut guide
│   │   ├── HeadlessOverlayContent.tsx # PiP & compact stealth HUD renderer
│   │   └── CamouflageOverlay.tsx # Instant boss-screen overlay
│   └── services/
│       ├── api.ts             # Backend fetch clients & PDF text extraction
│       ├── audioCapture.ts    # Dual-stream Mic + Tab/Loopback PCM capture
│       ├── ragEngine.ts       # Hybrid vector + keyword memory retrieval
│       ├── screenVision.ts    # Frame-diff screen watcher
│       ├── vault.ts           # Offline IndexedDB persistence
│       ├── firebase.ts        # Optional Google Auth (email_verified checked)
│       └── cloudMemory.ts     # Encrypted/owner-scoped Firestore sync & full vault wipe
├── desktop/
│   ├── main.cjs               # Electron stealth window, contentProtection, global shortcuts
│   └── preload.cjs            # Scoped contextBridge IPC API (quietcueDesktop)
├── firestore.rules            # Strict owner-only verified Firestore security rules
└── docs/screenshots/          # App UI screenshots
```

