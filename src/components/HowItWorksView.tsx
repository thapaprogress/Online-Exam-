import {
  BookOpen,
  Compass,
  Cpu,
  EyeOff,
  HelpCircle,
  Keyboard,
  Layers,
  Mic,
  Monitor,
  Radio,
  Shield,
  Sparkles,
} from 'lucide-react';

interface HowItWorksViewProps {
  geminiConfigured: boolean;
  isElectronDesktop: boolean;
  chunkCount: number;
  onOpenStudio: () => void;
  onOpenVault: () => void;
  onOpenPrivacy: () => void;
}

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Connect Gemini API Key',
    desc: 'Open Settings (top right) or Privacy & Discreet and paste your Gemini API key. Saved locally to .env with key masking.',
    icon: Cpu,
  },
  {
    step: '02',
    title: 'Seed Knowledge Vault',
    desc: 'Upload your resume, project docs, PDFs, or STAR stories. Everything is chunked, embedded with Gemini, and stored offline in IndexedDB.',
    icon: BookOpen,
  },
  {
    step: '03',
    title: 'Capture Call Audio (Dual Stream)',
    desc: 'In Live Studio, pick Tab Audio (Browser Meet/Zoom) or Desktop System Loopback + Microphone so QuietCue hears both you and the interviewer.',
    icon: Mic,
  },
  {
    step: '04',
    title: 'Enable Stealth Mode / PiP',
    desc: 'Use Windows Desktop Stealth Overlay (content-protected, invisible in screen shares) or Document Picture-in-Picture floating window.',
    icon: EyeOff,
  },
  {
    step: '05',
    title: 'Live AI Cues + Screen Watch',
    desc: 'QuietCue detects interviewer questions in real time, retrieves matching facts from your Knowledge Vault, and streams structured talking points.',
    icon: Sparkles,
  },
  {
    step: '06',
    title: 'Post-Session Summary & STAR',
    desc: 'Stop recording to generate a full summary, key insights, follow-up items, and one-click STAR story promotion back into your Vault.',
    icon: Layers,
  },
];

const SHORTCUTS = [
  {
    keys: 'Ctrl + Shift + H',
    scope: 'Global (Desktop)',
    action: 'Hide / Show Stealth Overlay or Boss Camouflage',
  },
  {
    keys: 'Ctrl + Shift + I',
    scope: 'Global (Desktop)',
    action: 'Toggle Click-Through (mouse passes to underlying window)',
  },
  {
    keys: 'Ctrl + Shift + O',
    scope: 'Global (Desktop)',
    action: 'Toggle QuietCue Studio / Stealth Window Mode',
  },
  {
    keys: 'Ctrl + Shift + G',
    scope: 'Global (Desktop)',
    action: 'Trigger / Snapshot Live Answer Cue',
  },
  {
    keys: 'Ctrl + Shift + Down',
    scope: 'Global (Desktop)',
    action: 'Step Stealth Opacity Down / Cycle Opacity',
  },
  {
    keys: 'Escape (Esc)',
    scope: 'In-App / Web',
    action: 'Emergency Boss-Screen Camouflage Toggle',
  },
];

export function HowItWorksView({
  geminiConfigured,
  isElectronDesktop,
  chunkCount,
  onOpenStudio,
  onOpenVault,
  onOpenPrivacy,
}: HowItWorksViewProps) {
  return (
    <div className="space-y-6 pb-8">
      {/* Hero Banner */}
      <section className="rounded-xl border border-slate-800/80 bg-gradient-to-br from-[#0F172A] via-[#0B1220] to-[#080C14] p-6 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300">
              <Compass className="w-3.5 h-3.5" />
              QuietCue Guide &amp; Architecture
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold text-slate-100 tracking-tight">
              How QuietCue Works
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              Private, local-first live interview &amp; coding copilot. Audio stays in volatile memory,
              knowledge chunks live locally in IndexedDB (with optional verified Firebase sync), and desktop
              Stealth Overlay hides prompts from screen-capture APIs.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onOpenStudio}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 transition-colors"
            >
              <Radio className="w-3.5 h-3.5" />
              Open Live Studio
            </button>
            <button
              type="button"
              onClick={onOpenVault}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Knowledge Vault ({chunkCount})
            </button>
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 transition-colors"
            >
              <Shield className="w-3.5 h-3.5" />
              Privacy &amp; Desktop
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-800/80 bg-[#0B0F17]/70 px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-slate-400">Gemini API Key</span>
            <span className={geminiConfigured ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
              {geminiConfigured ? 'Configured' : 'Needs Setup'}
            </span>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-[#0B0F17]/70 px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-slate-400">Runtime Mode</span>
            <span className="text-slate-200 font-medium">
              {isElectronDesktop ? 'Desktop Stealth App' : 'Web Browser App'}
            </span>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-[#0B0F17]/70 px-3.5 py-2.5 flex items-center justify-between">
            <span className="text-slate-400">Vault Memory</span>
            <span className="text-slate-200 font-medium">{chunkCount} indexed chunks</span>
          </div>
        </div>
      </section>

      {/* 6-Step Workflow */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-200 uppercase tracking-wider flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-indigo-400" />
          6-Step Session Workflow
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {WORKFLOW_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="rounded-xl border border-slate-800/80 bg-[#0F172A]/60 p-4 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-semibold text-indigo-400">
                    STEP {item.step}
                  </span>
                  <Icon className="w-4 h-4 text-slate-400" />
                </div>
                <h3 className="text-sm font-semibold text-slate-100">{item.title}</h3>
                <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Modes & Shortcuts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-xl border border-slate-800/80 bg-[#0F172A]/60 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Monitor className="w-4 h-4 text-emerald-400" />
            Core Capabilities
          </h2>
          <ul className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
            <li>
              <strong className="text-slate-100">Dual Audio + Loopback Capture:</strong> Captures
              microphone and system/tab audio into Gemini Live WebSocket (`/ws/transcribe`) for
              low-latency speaker-separated transcripts.
            </li>
            <li>
              <strong className="text-slate-100">Hybrid RAG Memory:</strong> Combines Gemini vector
              embeddings with keyword overlap over your Knowledge Vault chunks to ground answers in
              your real projects.
            </li>
            <li>
              <strong className="text-slate-100">Screen-Watch Coding Copilot:</strong> Samples key
              screen frames (`Diff` aware) so algorithm problems or system diagrams on screen are
              analyzed automatically on demand.
            </li>
            <li>
              <strong className="text-slate-100">Desktop Stealth &amp; Camouflage:</strong> Electron
              desktop mode applies OS content protection (`setContentProtection(true)`), adjustable
              opacity, click-through, and instant `Esc` camouflage.
            </li>
          </ul>
        </section>

        <section className="rounded-xl border border-slate-800/80 bg-[#0F172A]/60 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-indigo-400" />
            Keyboard Shortcuts
          </h2>
          <div className="divide-y divide-slate-800/80 text-xs">
            {SHORTCUTS.map((sc) => (
              <div key={sc.keys} className="py-2 flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-indigo-300 font-medium">{sc.keys}</div>
                  <div className="text-[11px] text-slate-500">{sc.scope}</div>
                </div>
                <div className="text-right text-slate-300">{sc.action}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

