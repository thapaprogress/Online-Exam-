import { useEffect } from 'react';
import { ArrowLeft, FileText } from 'lucide-react';

interface CamouflageOverlayProps {
  title: string;
  body: string;
  onTitleChange: (next: string) => void;
  onBodyChange: (next: string) => void;
  onExit: () => void;
}

export function CamouflageOverlay({
  title,
  body,
  onTitleChange,
  onBodyChange,
  onExit,
}: CamouflageOverlayProps) {
  const wordCount = body.trim() ? body.trim().split(/\s+/).length : 0;
  const lineCount = body ? body.split(/\r?\n/).length : 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-[#0F1115] text-[#D1D5DB]">
      {/* Neutral plain document top bar — padded pr-40 so Electron window buttons never cover Return */}
      <header className="flex items-center justify-between border-b border-white/[0.06] bg-[#14171D] pl-6 pr-40 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="h-4 w-4 text-[#6B7280] shrink-0" />
          <span className="text-xs text-[#9CA3AF] truncate">
            Workspace / Scratchpad / Drafts
          </span>
        </div>

        <div
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="flex items-center gap-4 text-xs text-[#6B7280] font-mono tabular-nums shrink-0"
        >
          <span>
            {lineCount} lines · {wordCount} words
          </span>
          <button
            type="button"
            onClick={onExit}
            title="Restore workspace (Esc or Ctrl+Shift+H)"
            className="inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-[#1B2029] px-2.5 py-1 text-xs font-sans font-medium text-[#CBD5E1] hover:bg-[#252C38] hover:text-white transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return (Esc)
          </button>
        </div>
      </header>

      {/* Editable neutral technical notes canvas */}
      <main className="flex-1 overflow-y-auto px-6 py-10">
        <div className="max-w-3xl mx-auto space-y-5">
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            aria-label="Document title"
            className="w-full bg-transparent text-2xl font-semibold text-[#E5E7EB] focus:outline-none border-b border-transparent focus:border-white/[0.1] pb-2"
          />

          <textarea
            value={body}
            onChange={(e) => onBodyChange(e.target.value)}
            aria-label="Scratchpad notes"
            rows={22}
            className="w-full resize-none bg-transparent font-mono text-sm leading-7 text-[#CBD5E1] focus:outline-none"
          />
        </div>
      </main>
    </div>
  );
}
