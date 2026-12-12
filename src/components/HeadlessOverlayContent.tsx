import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowUp,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Mic,
  MonitorSpeaker,
  Pause,
  Play,
  ScanEye,
  Send,
  Square,
  StopCircle,
  X,
  Zap,
} from 'lucide-react';
import type { AnswerStyle, AutoScrollSpeed, LiveCueItem } from '../types';
import { formatDuration } from '../services/ragEngine';
import { FormattedCueText } from './FormattedCueText';

const AUTO_SCROLL_PX_PER_SEC: Record<AutoScrollSpeed, number> = {
  off: 0,
  slow: 18,
  natural: 28,
  fast: 42,
};

const AUTO_SCROLL_ORDER: AutoScrollSpeed[] = ['off', 'slow', 'natural', 'fast'];

const AUTO_SCROLL_LABELS: Record<AutoScrollSpeed, string> = {
  off: 'Off',
  slow: 'Slow',
  natural: 'Natural',
  fast: 'Fast',
};

interface HeadlessOverlayContentProps {
  variant: 'pip' | 'in_app';
  isElectronDesktop?: boolean;
  isRecording: boolean;
  isConnecting: boolean;
  isFinalizing: boolean;
  elapsedSec: number;
  hasTabAudio: boolean;
  interviewerSpeaking: boolean;
  interimText: string;
  hasLatestSpeech: boolean;
  autoDetectQuestions: boolean;
  onToggleAutoDetect: () => void;
  activeCue: LiveCueItem | null;
  answerStyle: AnswerStyle;
  onAnswerStyleChange: (style: AnswerStyle) => void;
  autoScrollSpeed: AutoScrollSpeed;
  onAutoScrollSpeedChange: (speed: AutoScrollSpeed) => void;
  teleprompterLarge: boolean;
  onToggleTeleprompterLarge: () => void;
  onStartRecording: () => void;
  onStopAndSummarize: () => void;
  onAttachTabAudio: () => void;
  onAnswerLatest: () => void;
  onAskQuestion: (question: string) => void;
  onAbortCue: () => void;
  screenWatchActive: boolean;
  autoWatchScreen: boolean;
  isInspectingScreen: boolean;
  onToggleScreenWatch: () => void;
  onToggleAutoWatchScreen: () => void;
  onSnapAndAnswerScreen: () => void;
  onTriggerCamouflage?: () => void;
  onExit: () => void;
}

export function HeadlessOverlayContent({
  variant,
  isElectronDesktop = false,
  isRecording,
  isConnecting,
  isFinalizing,
  elapsedSec,
  hasTabAudio,
  interviewerSpeaking,
  interimText,
  hasLatestSpeech,
  autoDetectQuestions,
  onToggleAutoDetect,
  activeCue,
  answerStyle,
  onAnswerStyleChange,
  autoScrollSpeed,
  onAutoScrollSpeedChange,
  teleprompterLarge,
  onToggleTeleprompterLarge,
  onStartRecording,
  onStopAndSummarize,
  onAttachTabAudio,
  onAnswerLatest,
  onAskQuestion,
  onAbortCue,
  screenWatchActive,
  autoWatchScreen,
  isInspectingScreen,
  onToggleScreenWatch,
  onToggleAutoWatchScreen,
  onSnapAndAnswerScreen,
  onTriggerCamouflage,
  onExit,
}: HeadlessOverlayContentProps) {
  const prefersReducedMotion = useReducedMotion();
  const [opacityPct, setOpacityPct] = useState(96);
  const [questionInput, setQuestionInput] = useState('');
  const [showAskBar, setShowAskBar] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Hands-free auto-scroll state (runs via target window's rAF so PiP glides smoothly even when opener tab is backgrounded)
  const [hoverPaused, setHoverPaused] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [atBottom, setAtBottom] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const scrollFloatRef = useRef<number>(0);
  const cueActivatedAtRef = useRef<number>(0);

  // Reset scroll to top on every new question
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    scrollFloatRef.current = 0;
    cueActivatedAtRef.current = performance.now();
    setManualPaused(false);
    setAtBottom(false);
  }, [activeCue?.id]);

  // Track overflow
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      setHasOverflow(false);
      return;
    }
    const overflow = el.scrollHeight > el.clientHeight + 10;
    setHasOverflow(overflow);
    if (!overflow) setAtBottom(false);
  }, [activeCue?.id, activeCue?.answer, teleprompterLarge]);

  // Smooth delta-time auto-scroll using the portal's own Window rAF
  useEffect(() => {
    const speedPxPerSec = AUTO_SCROLL_PX_PER_SEC[autoScrollSpeed];
    const targetWin = scrollRef.current?.ownerDocument?.defaultView ?? window;

    if (
      !activeCue ||
      speedPxPerSec <= 0 ||
      prefersReducedMotion ||
      hoverPaused ||
      manualPaused
    ) {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastTs));
      lastTs = now;

      const el = scrollRef.current;
      if (el) {
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll > 8) {
          if (now - cueActivatedAtRef.current >= 1050) {
            if (Math.abs(el.scrollTop - scrollFloatRef.current) > 3) {
              scrollFloatRef.current = el.scrollTop;
            }
            if (scrollFloatRef.current < maxScroll - 0.5) {
              scrollFloatRef.current = Math.min(
                maxScroll,
                scrollFloatRef.current + (speedPxPerSec * dt) / 1000
              );
              el.scrollTop = scrollFloatRef.current;
              setAtBottom(false);
            } else {
              setAtBottom(true);
            }
          }
        }
      }

      rafId = targetWin.requestAnimationFrame(step);
    };

    rafId = targetWin.requestAnimationFrame(step);
    return () => targetWin.cancelAnimationFrame(rafId);
  }, [activeCue?.id, autoScrollSpeed, hoverPaused, manualPaused, prefersReducedMotion]);

  const cycleScrollSpeed = () => {
    const nextIdx = (AUTO_SCROLL_ORDER.indexOf(autoScrollSpeed) + 1) % AUTO_SCROLL_ORDER.length;
    onAutoScrollSpeedChange(AUTO_SCROLL_ORDER[nextIdx]);
    setManualPaused(false);
  };

  const handleCopy = async () => {
    if (!activeCue?.answer) return;
    try {
      await navigator.clipboard.writeText(activeCue.answer);
      setCopiedId(activeCue.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleSubmitAsk = (e: React.FormEvent) => {
    e.preventDefault();
    const q = questionInput.trim();
    if (!q) return;
    onAskQuestion(q);
    setQuestionInput('');
    setShowAskBar(false);
  };

  const handleScrollTop = () => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    scrollFloatRef.current = 0;
    cueActivatedAtRef.current = performance.now() - 750;
    setManualPaused(false);
    setAtBottom(false);
  };

  return (
    <div
      style={{ opacity: opacityPct / 100 }}
      className="h-full w-full flex flex-col bg-[#0B0F17] text-[#F1F5F9] select-none transition-opacity"
    >
      {/* Ultra-Minimal Headless Control Bar (draggable in Electron stealth window) */}
      <header
        style={
          isElectronDesktop
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
        className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.08] bg-[#111827]"
      >
        <div
          style={
            isElectronDesktop
              ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
              : undefined
          }
          className="flex items-center gap-2.5 min-w-0"
        >
          {!isRecording ? (
            <button
              type="button"
              disabled={isConnecting || isFinalizing}
              onClick={onStartRecording}
              className="flex items-center gap-1.5 rounded-md bg-[#3B82F6] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#2563EB] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Mic className="h-3 w-3" />
              {isConnecting ? 'Starting...' : 'Listen'}
            </button>
          ) : (
            <button
              type="button"
              disabled={isFinalizing}
              onClick={onStopAndSummarize}
              className="flex items-center gap-1.5 rounded-md bg-[#DC2626] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              Stop
            </button>
          )}

          <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums min-w-0">
            <span className="text-[#E2E8F0]">{formatDuration(elapsedSec)}</span>
            <span aria-hidden="true" className="text-[#475569]">·</span>
            {isRecording ? (
              <span
                className={`truncate ${
                  interviewerSpeaking ? 'text-[#60A5FA] font-medium' : 'text-[#94A3B8]'
                }`}
              >
                {interviewerSpeaking
                  ? hasTabAudio
                    ? 'Interviewer'
                    : 'Speech'
                  : hasTabAudio
                    ? 'Dual Isolated'
                    : 'Mic'}
              </span>
            ) : (
              <span className="text-[#64748B]">Headless</span>
            )}
          </div>

          {isRecording && !hasTabAudio && (
            <button
              type="button"
              onClick={onAttachTabAudio}
              title="Attach meeting tab audio for isolated interviewer capture"
              className="flex items-center gap-1 rounded border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-2 py-0.5 text-[11px] font-medium text-[#93C5FD] hover:bg-[#3B82F6]/20 transition-colors whitespace-nowrap shrink-0"
            >
              <MonitorSpeaker className="h-3 w-3" />
              + Tab
            </button>
          )}
        </div>

        <div
          style={
            isElectronDesktop
              ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
              : undefined
          }
          className="flex items-center gap-1.5 shrink-0"
        >
          <button
            type="button"
            onClick={onSnapAndAnswerScreen}
            disabled={isInspectingScreen}
            title="See entire screen and answer what is on screen right now (Alt + S)"
            className="flex items-center gap-1 rounded-md border border-[#3B82F6]/45 bg-[#3B82F6]/15 px-2 py-1 text-[11px] font-medium text-[#BFDBFE] hover:bg-[#3B82F6]/25 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {isInspectingScreen ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <ScanEye className="h-3 w-3" />
            )}
            See Screen
          </button>

          <button
            type="button"
            onClick={screenWatchActive ? onToggleAutoWatchScreen : onToggleScreenWatch}
            title={
              screenWatchActive
                ? autoWatchScreen
                  ? 'Auto-Watch active (answers automatically when screen changes) — click to pause'
                  : 'Screen Watch connected — click to enable Auto-Watch on screen changes'
                : 'Enable Screen Watch so answers can see your whole screen'
            }
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              screenWatchActive && autoWatchScreen
                ? 'border-[#16A34A]/45 bg-[#16A34A]/15 text-[#86EFAC]'
                : screenWatchActive
                  ? 'border-[#3B82F6]/35 bg-[#3B82F6]/10 text-[#93C5FD]'
                  : 'border-white/[0.08] bg-[#0B0F17] text-[#94A3B8] hover:text-white'
            }`}
          >
            <Eye className="h-3 w-3" />
            {screenWatchActive ? (autoWatchScreen ? 'Auto-Eye' : 'Eye On') : 'Watch'}
          </button>

          <button
            type="button"
            onClick={onToggleAutoDetect}
            title={
              autoDetectQuestions
                ? 'Auto-Answer is On — replies automatically to spoken questions'
                : 'Auto-Answer is Off — click to enable automatic replies'
            }
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              autoDetectQuestions
                ? 'border-[#16A34A]/45 bg-[#16A34A]/15 text-[#86EFAC]'
                : 'border-[#D97706]/45 bg-[#D97706]/15 text-[#FCD34D]'
            }`}
          >
            Auto: {autoDetectQuestions ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            disabled={!hasLatestSpeech}
            onClick={onAnswerLatest}
            title="Answer latest speech (Alt + A)"
            className="flex items-center gap-1 rounded-md border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-2 py-1 text-[11px] font-medium text-[#93C5FD] hover:bg-[#3B82F6]/20 disabled:opacity-35 transition-colors whitespace-nowrap"
          >
            <Zap className="h-3 w-3" />
            Now
          </button>

          <button
            type="button"
            onClick={cycleScrollSpeed}
            title="Cycle hands-free auto-scroll speed"
            className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-2 py-1 text-[11px] font-medium text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap"
          >
            Scroll: {AUTO_SCROLL_LABELS[autoScrollSpeed]}
          </button>

          <button
            type="button"
            onClick={onToggleTeleprompterLarge}
            title="Toggle large text"
            className={`rounded-md border px-2 py-1 text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
              teleprompterLarge
                ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-[#93C5FD]'
                : 'border-white/[0.08] bg-[#0B0F17] text-[#94A3B8] hover:text-white'
            }`}
          >
            {teleprompterLarge ? 'A+' : 'A'}
          </button>

          <select
            value={answerStyle}
            onChange={(e) => onAnswerStyleChange(e.target.value as AnswerStyle)}
            aria-label="Answer style"
            className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-1.5 py-1 text-[11px] text-[#CBD5E1] focus:border-[#3B82F6] focus:outline-none"
          >
            <option value="concise_bullets">Concise</option>
            <option value="star_framework">STAR</option>
            <option value="technical_deep_dive">Technical</option>
          </select>

          <label
            className="hidden sm:flex items-center gap-1.5 pl-1 text-[11px] text-[#94A3B8]"
            title="Overlay brightness / opacity"
          >
            <input
              type="range"
              min={45}
              max={100}
              value={opacityPct}
              onChange={(e) => setOpacityPct(Number(e.target.value))}
              aria-label="Overlay opacity"
              className="w-14 accent-[#3B82F6] cursor-pointer"
            />
          </label>

          {variant === 'in_app' && onTriggerCamouflage && (
            <button
              type="button"
              onClick={onTriggerCamouflage}
              title="Instant camouflage (Ctrl/Cmd + Shift + H)"
              className="rounded-md border border-white/[0.08] bg-[#0B0F17] p-1 text-[#94A3B8] hover:text-white transition-colors"
            >
              <EyeOff className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={onExit}
            title={variant === 'pip' ? 'Close floating overlay' : 'Return to full studio'}
            className="rounded-md border border-white/[0.08] bg-[#0B0F17] p-1 text-[#94A3B8] hover:text-white transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Answer-Only Auto-Scrolling Teleprompter Body */}
      <div
        ref={scrollRef}
        onMouseEnter={() => setHoverPaused(true)}
        onMouseLeave={() => setHoverPaused(false)}
        onWheel={() => {
          if (autoScrollSpeed !== 'off') setManualPaused(true);
        }}
        onTouchStart={() => {
          if (autoScrollSpeed !== 'off') setManualPaused(true);
        }}
        className="flex-1 min-h-0 overflow-y-auto px-5 py-5 select-text"
      >
        <div className="max-w-3xl mx-auto">
          {!activeCue ? (
            <div className="py-10 text-center space-y-3">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#60A5FA]">
                {variant === 'pip' ? 'Always-On-Top Floating Overlay' : 'Headless Answer Mode'}
              </p>
              <h2 className="font-display text-lg font-semibold text-[#F8FAFC]">
                Listening silently for the next interviewer question
              </h2>
              <p className="text-xs text-[#94A3B8] max-w-md mx-auto leading-relaxed">
                Keep this window near your webcam over Zoom or Meet. Answers pop out here
                automatically and glide down hands-free.
              </p>
              {interimText && (
                <p className="mt-4 rounded-lg border border-dashed border-[#3B82F6]/30 bg-[#111827] px-3.5 py-2.5 text-xs italic text-[#CBD5E1] text-left">
                  “{interimText}”
                </p>
              )}
            </div>
          ) : (
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.article
                key={activeCue.id}
                initial={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: 12, scale: 0.985 }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: -8, scale: 0.99 }
                }
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-4"
              >
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#94A3B8]">
                      <span className="text-[#93C5FD] font-medium">
                        {activeCue.screenTrigger === 'manual_snap' ||
                        activeCue.screenTrigger === 'auto_watch'
                          ? 'Screen Question'
                          : 'Question'}
                      </span>
                      {activeCue.usedScreenVision && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#86EFAC] inline-flex items-center gap-1">
                            <ScanEye className="h-3 w-3" />
                            Screen Vision
                          </span>
                        </>
                      )}
                      {activeCue.isStreaming && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#60A5FA] inline-flex items-center gap-1">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Streaming
                          </span>
                        </>
                      )}
                      {autoScrollSpeed !== 'off' && hasOverflow && !prefersReducedMotion && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className={hoverPaused || manualPaused ? 'text-[#94A3B8]' : 'text-[#60A5FA]'}>
                            {atBottom
                              ? 'End'
                              : hoverPaused || manualPaused
                                ? 'Paused'
                                : 'Auto-scrolling'}
                          </span>
                        </>
                      )}
                    </div>
                    <h2
                      className={`font-display font-semibold text-[#F8FAFC] leading-snug ${
                        teleprompterLarge ? 'text-lg' : 'text-base'
                      }`}
                    >
                      {activeCue.question}
                    </h2>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {autoScrollSpeed !== 'off' && hasOverflow && !prefersReducedMotion && (
                      <>
                        <button
                          type="button"
                          onClick={() => setManualPaused((p) => !p)}
                          className="rounded border border-white/[0.08] bg-[#111827] p-1.5 text-[#CBD5E1] hover:text-white transition-colors"
                          title={manualPaused ? 'Resume auto-scroll' : 'Pause auto-scroll'}
                        >
                          {manualPaused ? (
                            <Play className="h-3 w-3 text-[#60A5FA]" />
                          ) : (
                            <Pause className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleScrollTop}
                          className="rounded border border-white/[0.08] bg-[#111827] p-1.5 text-[#94A3B8] hover:text-white transition-colors"
                          title="Jump to Say First"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                      </>
                    )}
                    {activeCue.isStreaming ? (
                      <button
                        type="button"
                        onClick={onAbortCue}
                        className="rounded border border-[#DC2626]/40 bg-[#DC2626]/15 p-1.5 text-[#FCA5A5] hover:bg-[#DC2626]/25 transition-colors"
                        title="Stop streaming"
                      >
                        <StopCircle className="h-3 w-3" />
                      </button>
                    ) : (
                      activeCue.answer && (
                        <button
                          type="button"
                          onClick={handleCopy}
                          className="rounded border border-white/[0.08] bg-[#111827] p-1.5 text-[#CBD5E1] hover:text-white transition-colors"
                          title="Copy answer"
                        >
                          {copiedId === activeCue.id ? (
                            <Check className="h-3 w-3 text-[#16A34A]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      )
                    )}
                  </div>
                </div>

                {activeCue.error ? (
                  <div className="rounded-lg border border-[#DC2626]/35 bg-[#DC2626]/10 p-3.5 text-xs text-[#FCA5A5]">
                    {activeCue.error}
                  </div>
                ) : activeCue.answer ? (
                  <FormattedCueText text={activeCue.answer} largeText={teleprompterLarge} />
                ) : (
                  <div className="space-y-2.5 py-2">
                    <div className="h-5 w-3/4 rounded bg-white/[0.06] animate-pulse" />
                    <div className="h-4 w-5/6 rounded bg-white/[0.05] animate-pulse" />
                    <div className="h-4 w-2/3 rounded bg-white/[0.04] animate-pulse" />
                  </div>
                )}

                {interimText && (
                  <div className="pt-2 border-t border-white/[0.06] text-[11px] text-[#94A3B8] flex items-center justify-between gap-2">
                    <span className="truncate italic">Hearing: “{interimText}”</span>
                    <button
                      type="button"
                      onClick={() => onAskQuestion(interimText)}
                      className="text-[#60A5FA] hover:text-[#93C5FD] font-medium whitespace-nowrap shrink-0"
                    >
                      Answer Now
                    </button>
                  </div>
                )}
              </motion.article>
            </AnimatePresence>
          )}
        </div>
      </div>

      {/* Discreet Collapsible Quick-Ask Footer */}
      <div className="shrink-0 border-t border-white/[0.08] bg-[#0D121C] px-4 py-2">
        {showAskBar ? (
          <form onSubmit={handleSubmitAsk} className="flex items-center gap-2 max-w-3xl mx-auto">
            <input
              type="text"
              autoFocus
              value={questionInput}
              onChange={(e) => setQuestionInput(e.target.value)}
              placeholder="Type a question to answer immediately..."
              className="flex-1 rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!questionInput.trim()}
              className="flex items-center gap-1 rounded-md bg-[#3B82F6] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2563EB] disabled:opacity-40 whitespace-nowrap"
            >
              <Send className="h-3 w-3" />
              Ask
            </button>
            <button
              type="button"
              onClick={() => setShowAskBar(false)}
              className="text-xs text-[#94A3B8] hover:text-white px-1"
            >
              Close
            </button>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-3 text-[11px] text-[#64748B] max-w-3xl mx-auto">
            <span>
              {variant === 'pip'
                ? 'Alt+S snap screen · Invisible when sharing a window/tab · Hover to pause'
                : isElectronDesktop
                  ? 'OS Content Protection · ⌘⇧S snap screen · ⌘⇧H hide · ⌘⇧I click-through'
                  : 'Alt+S snap screen · Hover to pause scroll · ⌘⇧H camouflage'}
            </span>
            <button
              type="button"
              onClick={() => setShowAskBar(true)}
              className="text-[#94A3B8] hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0"
            >
              Ask manually
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
