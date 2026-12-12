import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  Copy,
  Eye,
  Layers,
  Loader2,
  Maximize2,
  Mic,
  MonitorSpeaker,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PictureInPicture2,
  Play,
  ScanEye,
  Send,
  SlidersHorizontal,
  Square,
  StopCircle,
  X,
  Zap,
} from 'lucide-react';
import type {
  AnswerStyle,
  AudioCaptureMode,
  AutoScrollSpeed,
  KnowledgeChunk,
  LiveCueItem,
  SpeakerRole,
  TranscriptEntry,
} from '../types';
import type { AudioInputDeviceOption, TabAudioStatus } from '../services/audioCapture';
import { formatDuration } from '../services/ragEngine';
import { AudioWaveform } from './AudioWaveform';
import { FormattedCueText } from './FormattedCueText';

const AUTO_SCROLL_PX_PER_SEC: Record<AutoScrollSpeed, number> = {
  off: 0,
  slow: 18,
  natural: 28,
  fast: 42,
};

const AUTO_SCROLL_LABELS: Record<AutoScrollSpeed, string> = {
  off: 'Off',
  slow: 'Slow',
  natural: 'Natural',
  fast: 'Fast',
};

interface LiveStudioProps {
  isRecording: boolean;
  isConnecting: boolean;
  isFinalizing: boolean;
  elapsedSec: number;
  analyser: AnalyserNode | null;
  hasTabAudio: boolean;
  tabAudioStatus: TabAudioStatus;
  interviewerSpeaking: boolean;
  audioLevels?: { mic: number; tab: number };
  audioDevices: AudioInputDeviceOption[];
  selectedDeviceId: string;
  onSelectDeviceId: (id: string) => void;
  captureMode: AudioCaptureMode;
  onCaptureModeChange: (mode: AudioCaptureMode) => void;
  onAttachTabAudio: () => void;
  sessionMeta: {
    title: string;
    company: string;
    role: string;
    interviewStage: string;
  };
  onSessionMetaChange: (
    patch: Partial<{ title: string; company: string; role: string; interviewStage: string }>
  ) => void;
  transcript: TranscriptEntry[];
  interimText: string;
  warningMessage: string | null;
  errorMessage: string | null;
  autoDetectQuestions: boolean;
  onToggleAutoDetect: () => void;
  onStartRecording: () => void;
  onStopAndSummarize: () => void;
  onToggleSpeaker: (entryId: string) => void;
  onAddManualTranscript: (speaker: SpeakerRole, text: string) => void;
  onAnswerLatest: () => void;
  cues: LiveCueItem[];
  answerStyle: AnswerStyle;
  onAnswerStyleChange: (style: AnswerStyle) => void;
  autoScrollSpeed: AutoScrollSpeed;
  onAutoScrollSpeedChange: (speed: AutoScrollSpeed) => void;
  teleprompterLarge: boolean;
  onToggleTeleprompterLarge: () => void;
  onAskQuestion: (question: string) => void;
  onAbortCue: () => void;
  vaultChunkCount: number;
  isPipOpen: boolean;
  pipError: string | null;
  onToggleFloatingOverlay: () => void;
  onClearPipError: () => void;
  onEnterHeadlessMode: () => void;
  onOpenVault: () => void;
  onOpenPrivacyDesktop: () => void;
  screenWatchActive: boolean;
  screenSourceLabel: string;
  autoWatchScreen: boolean;
  isInspectingScreen: boolean;
  screenError: string | null;
  onToggleScreenWatch: () => void;
  onToggleAutoWatchScreen: () => void;
  onSnapAndAnswerScreen: () => void;
  onClearScreenError: () => void;
}

export function LiveStudio({
  isRecording,
  isConnecting,
  isFinalizing,
  elapsedSec,
  analyser,
  hasTabAudio,
  tabAudioStatus,
  interviewerSpeaking,
  audioLevels,
  audioDevices,
  selectedDeviceId,
  onSelectDeviceId,
  captureMode,
  onCaptureModeChange,
  onAttachTabAudio,
  sessionMeta,
  onSessionMetaChange,
  transcript,
  interimText,
  warningMessage,
  errorMessage,
  autoDetectQuestions,
  onToggleAutoDetect,
  onStartRecording,
  onStopAndSummarize,
  onToggleSpeaker,
  onAddManualTranscript,
  onAnswerLatest,
  cues,
  answerStyle,
  onAnswerStyleChange,
  autoScrollSpeed,
  onAutoScrollSpeedChange,
  teleprompterLarge,
  onToggleTeleprompterLarge,
  onAskQuestion,
  onAbortCue,
  vaultChunkCount,
  isPipOpen,
  pipError,
  onToggleFloatingOverlay,
  onClearPipError,
  onEnterHeadlessMode,
  onOpenVault,
  onOpenPrivacyDesktop,
  screenWatchActive,
  screenSourceLabel,
  autoWatchScreen,
  isInspectingScreen,
  screenError,
  onToggleScreenWatch,
  onToggleAutoWatchScreen,
  onSnapAndAnswerScreen,
  onClearScreenError,
}: LiveStudioProps) {
  const prefersReducedMotion = useReducedMotion();
  const [questionInput, setQuestionInput] = useState('');
  const [manualLine, setManualLine] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAppUrl, setCopiedAppUrl] = useState(false);
  const [previewChunk, setPreviewChunk] = useState<KnowledgeChunk | null>(null);

  // Default transcript rail to closed so the Real-Time Answer Cue sits BIG & DEAD-CENTER immediately
  const [showTranscriptRail, setShowTranscriptRail] = useState(false);
  const [showSessionMeta, setShowSessionMeta] = useState(false);

  // Hands-free Auto-Scroll Teleprompter state
  const [hoverPaused, setHoverPaused] = useState(false);
  const [manualPaused, setManualPaused] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [atBottom, setAtBottom] = useState(false);

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const teleprompterScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollFloatRef = useRef<number>(0);
  const cueActivatedAtRef = useRef<number>(0);

  const activeCue = cues[0] ?? null;
  const previousCues = cues.slice(1, 6);
  const hasLatestSpeech = transcript.length > 0 || interimText.trim().length > 4;

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript.length, interimText]);

  // Reset teleprompter scroll position & auto-scroll state whenever a new interviewer question pops out
  useEffect(() => {
    const el = teleprompterScrollRef.current;
    if (el) el.scrollTop = 0;
    scrollFloatRef.current = 0;
    cueActivatedAtRef.current = performance.now();
    setManualPaused(false);
    setAtBottom(false);
    setPreviewChunk(null);
  }, [activeCue?.id]);

  // Track overflow inside the centered answer reading area
  useEffect(() => {
    const el = teleprompterScrollRef.current;
    if (!el) {
      setHasOverflow(false);
      return;
    }
    const overflow = el.scrollHeight > el.clientHeight + 10;
    setHasOverflow(overflow);
    if (!overflow) setAtBottom(false);
  }, [activeCue?.id, activeCue?.answer, teleprompterLarge, showTranscriptRail, previewChunk]);

  // Hands-free delta-time smooth auto-scroll teleprompter loop
  useEffect(() => {
    const speedPxPerSec = AUTO_SCROLL_PX_PER_SEC[autoScrollSpeed];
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
    let lastTimestamp = performance.now();

    const step = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;

      const el = teleprompterScrollRef.current;
      if (el) {
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll > 8 && now - cueActivatedAtRef.current >= 1100) {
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

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeCue?.id, autoScrollSpeed, hoverPaused, manualPaused, prefersReducedMotion]);

  const handleManualQuestionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = questionInput.trim();
    if (!trimmed) return;
    onAskQuestion(trimmed);
    setQuestionInput('');
  };

  const handleManualTranscriptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualLine.trim();
    if (!trimmed) return;
    onAddManualTranscript('Interviewer', trimmed);
    setManualLine('');
  };

  const handleCopyAnswer = async (cue: LiveCueItem) => {
    try {
      await navigator.clipboard.writeText(cue.answer);
      setCopiedId(cue.id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Clipboard blocked in some embedded contexts
    }
  };

  const handleCopyStandaloneUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedAppUrl(true);
      setTimeout(() => setCopiedAppUrl(false), 2000);
    } catch {
      // Fallback noop
    }
  };

  const handleScrollToTopAndResume = () => {
    const el = teleprompterScrollRef.current;
    if (el) {
      el.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
    }
    scrollFloatRef.current = 0;
    cueActivatedAtRef.current = performance.now() - 800;
    setManualPaused(false);
    setAtBottom(false);
  };

  const isScrollActivelyGliding =
    Boolean(activeCue) &&
    autoScrollSpeed !== 'off' &&
    !prefersReducedMotion &&
    !hoverPaused &&
    !manualPaused &&
    hasOverflow &&
    !atBottom;

  const hasSessionMetaValues = Boolean(
    sessionMeta.title || sessionMeta.company || sessionMeta.role || sessionMeta.interviewStage
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Compact Single-Row Studio Control Strip */}
      <div className="shrink-0 border-b border-white/[0.08] bg-[#111827] px-5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Audio Mode, Input, Live Waveform & Timer */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className="flex items-center gap-0.5 rounded-lg bg-[#0B0F17] p-0.5 border border-white/[0.08]"
              role="group"
              aria-label="Audio capture source"
            >
              <button
                type="button"
                disabled={isRecording || isConnecting}
                onClick={() => onCaptureModeChange('mic_and_tab')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  captureMode === 'mic_and_tab'
                    ? 'bg-[#172033] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                } disabled:opacity-50`}
              >
                <MonitorSpeaker className="h-3.5 w-3.5" />
                Mic + Tab
              </button>
              <button
                type="button"
                disabled={isRecording || isConnecting}
                onClick={() => onCaptureModeChange('mic_only')}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  captureMode === 'mic_only'
                    ? 'bg-[#172033] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                } disabled:opacity-50`}
              >
                <Mic className="h-3.5 w-3.5" />
                Mic Only
              </button>
            </div>

            {audioDevices.length > 0 && !isRecording && (
              <select
                value={selectedDeviceId}
                onChange={(e) => onSelectDeviceId(e.target.value)}
                aria-label="Select microphone or audio loopback input"
                className="max-w-[165px] truncate rounded-lg border border-white/[0.08] bg-[#0B0F17] px-2 py-1 text-xs text-[#CBD5E1] focus:border-[#3B82F6] focus:outline-none"
              >
                <option value="">Default Audio Input</option>
                {audioDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            )}

            {isRecording && !hasTabAudio && (
              <button
                type="button"
                onClick={onAttachTabAudio}
                className="flex items-center gap-1.5 rounded-lg border border-[#3B82F6]/40 bg-[#3B82F6]/10 px-2.5 py-1 text-xs font-medium text-[#93C5FD] hover:bg-[#3B82F6]/20 transition-colors whitespace-nowrap shrink-0"
              >
                <MonitorSpeaker className="h-3.5 w-3.5" />
                Attach Tab Audio
              </button>
            )}

            <div className="flex items-center gap-2.5">
              <AudioWaveform analyser={analyser} isRecording={isRecording} />
              <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
                <span className="text-[#F1F5F9] font-medium">
                  {formatDuration(elapsedSec)}
                </span>
                <span aria-hidden="true" className="text-[#475569]">·</span>
                {isConnecting ? (
                  <span className="text-[#D97706] flex items-center gap-1 whitespace-nowrap">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Connecting
                  </span>
                ) : isRecording ? (
                  <span className="text-[#EF4444] flex items-center gap-1.5 whitespace-nowrap">
                    <span className="h-2 w-2 rounded-full bg-[#DC2626]" />
                    {hasTabAudio ? 'Dual Isolated' : 'Mic'}
                  </span>
                ) : isFinalizing ? (
                  <span className="text-[#D97706] flex items-center gap-1 whitespace-nowrap">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Summarizing
                  </span>
                ) : (
                  <span className="text-[#94A3B8] whitespace-nowrap">Standby</span>
                )}
              </div>
            </div>
          </div>

          {/* Right: Session Info Popover, Floating Overlay, Headless Mode, Primary Start/Stop */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSessionMeta((prev) => !prev)}
              title="Set interview company, role, and stage"
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showSessionMeta || hasSessionMetaValues
                  ? 'border-[#3B82F6]/35 bg-[#3B82F6]/10 text-[#93C5FD]'
                  : 'border-white/[0.1] bg-[#0B0F17] text-[#CBD5E1] hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              {sessionMeta.company ? sessionMeta.company : 'Details'}
            </button>

            <button
              type="button"
              onClick={onToggleScreenWatch}
              title={
                screenWatchActive
                  ? `Watching: ${screenSourceLabel} (automatically attached to answers). Click to stop watching.`
                  : 'Let QuietCue see your whole screen so answers read code, slides, diagrams, and prompts'
              }
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                screenWatchActive
                  ? 'border-[#16A34A]/45 bg-[#16A34A]/15 text-[#86EFAC] hover:bg-[#16A34A]/20'
                  : 'border-white/[0.1] bg-[#0B0F17] text-[#CBD5E1] hover:text-white hover:border-white/[0.2]'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              {screenWatchActive ? 'Watching Screen' : 'Watch Screen'}
            </button>

            {screenWatchActive && (
              <button
                type="button"
                onClick={onToggleAutoWatchScreen}
                title="Automatically detect new coding problems, slides, or questions whenever your screen changes"
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  autoWatchScreen
                    ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-[#93C5FD]'
                    : 'border-white/[0.1] bg-[#0B0F17] text-[#94A3B8] hover:text-white'
                }`}
              >
                <ScanEye className="h-3.5 w-3.5" />
                Auto-Watch: {autoWatchScreen ? 'On' : 'Off'}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFloatingOverlay}
              title="Pop out an always-on-top floating answer window over Zoom, Meet, or Teams"
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                isPipOpen
                  ? 'border-[#3B82F6] bg-[#3B82F6]/20 text-[#93C5FD]'
                  : 'border-[#3B82F6]/40 bg-[#3B82F6]/10 text-[#93C5FD] hover:bg-[#3B82F6]/20'
              }`}
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              {isPipOpen ? 'Close Float' : 'Float Overlay'}
            </button>

            <button
              type="button"
              onClick={onEnterHeadlessMode}
              title="Full-screen headless answer-only mode"
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white hover:border-white/[0.2] transition-colors whitespace-nowrap shrink-0"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              Headless
            </button>

            {!isRecording ? (
              <button
                type="button"
                disabled={isConnecting || isFinalizing}
                onClick={onStartRecording}
                className="flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Mic className="h-3.5 w-3.5" />
                {isConnecting ? 'Starting...' : 'Start Live'}
              </button>
            ) : (
              <button
                type="button"
                disabled={isFinalizing}
                onClick={onStopAndSummarize}
                className="flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B91C1C] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Square className="h-3 w-3 fill-current" />
                End &amp; Summarize
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Session Metadata Drawer (hidden by default so Answer Cue starts immediately at top) */}
        {showSessionMeta && (
          <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2.5 border-t border-white/[0.06]">
            <input
              type="text"
              value={sessionMeta.title}
              onChange={(e) => onSessionMetaChange({ title: e.target.value })}
              placeholder="Session title (e.g., Staff Backend Loop)"
              className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
            />
            <input
              type="text"
              value={sessionMeta.company}
              onChange={(e) => onSessionMetaChange({ company: e.target.value })}
              placeholder="Company (e.g., Stripe)"
              className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
            />
            <input
              type="text"
              value={sessionMeta.role}
              onChange={(e) => onSessionMetaChange({ role: e.target.value })}
              placeholder="Target role (e.g., Senior Engineer)"
              className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
            />
            <input
              type="text"
              value={sessionMeta.interviewStage}
              onChange={(e) => onSessionMetaChange({ interviewStage: e.target.value })}
              placeholder="Stage (e.g., System Design, Hiring Manager)"
              className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
        )}

        {/* Active Floating Overlay Status Banner */}
        {isPipOpen && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-3 py-1.5 text-xs text-[#BFDBFE]">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="h-3.5 w-3.5 text-[#60A5FA] shrink-0" />
              <span>
                Floating Headless Overlay is active on top of your desktop. Keep this tab open for live audio capture — share only a specific window or tab in Zoom so the floating overlay stays private.
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleFloatingOverlay}
              className="text-xs font-medium text-[#93C5FD] hover:text-white whitespace-nowrap shrink-0"
            >
              Close Float
            </button>
          </div>
        )}

        {/* Document PiP Notice / Standalone Tab Hint */}
        {pipError && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#3B82F6]/35 bg-[#172033] px-3 py-1.5 text-xs text-[#CBD5E1]">
            <div className="flex items-center gap-2 min-w-0">
              <PictureInPicture2 className="h-3.5 w-3.5 text-[#60A5FA] shrink-0" />
              <span>{pipError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyStandaloneUrl}
                className="inline-flex items-center gap-1 rounded border border-white/[0.15] bg-[#0B0F17] px-2 py-0.5 text-xs text-[#E2E8F0] hover:text-white whitespace-nowrap"
              >
                {copiedAppUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedAppUrl ? 'URL Copied' : 'Copy Standalone URL'}
              </button>
              <button
                type="button"
                onClick={onOpenPrivacyDesktop}
                className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] whitespace-nowrap"
              >
                Desktop Stealth App
              </button>
              <button
                type="button"
                onClick={onClearPipError}
                aria-label="Dismiss floating overlay notice"
                className="text-[#94A3B8] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Clear warning if recording while Auto-Answer is turned off */}
        {isRecording && !autoDetectQuestions && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#D97706]/40 bg-[#D97706]/10 px-3 py-1.5 text-xs text-[#FCD34D]">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>
                Auto-Answer is Off — QuietCue is listening only and will not reply automatically.
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleAutoDetect}
              className="rounded border border-[#FCD34D]/45 bg-[#0B0F17]/70 px-2.5 py-0.5 text-xs font-semibold text-[#FEF08A] hover:bg-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
            >
              Turn Auto-Answer On
            </button>
          </div>
        )}

        {/* Actionable Audio Warnings & Errors */}
        {warningMessage && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#D97706]/30 bg-[#D97706]/10 px-3 py-1.5 text-xs text-[#FCD34D]">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{warningMessage}</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {tabAudioStatus === 'iframe_blocked' && (
                <button
                  type="button"
                  onClick={handleCopyStandaloneUrl}
                  className="inline-flex items-center gap-1 rounded border border-[#FCD34D]/35 bg-[#0B0F17]/60 px-2 py-0.5 text-xs font-medium text-[#FEF08A] hover:bg-[#0B0F17] transition-colors whitespace-nowrap"
                >
                  {copiedAppUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedAppUrl ? 'URL Copied' : 'Copy App URL'}
                </button>
              )}
              {isRecording && !hasTabAudio && tabAudioStatus !== 'iframe_blocked' && (
                <button
                  type="button"
                  onClick={onAttachTabAudio}
                  className="rounded border border-[#FCD34D]/35 bg-[#0B0F17]/60 px-2 py-0.5 text-xs font-medium text-[#FEF08A] hover:bg-[#0B0F17] transition-colors whitespace-nowrap"
                >
                  Retry Tab Audio
                </button>
              )}
            </div>
          </div>
        )}
        {screenError && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#3B82F6]/35 bg-[#172033] px-3 py-1.5 text-xs text-[#CBD5E1]">
            <div className="flex items-center gap-2 min-w-0">
              <ScanEye className="h-3.5 w-3.5 text-[#60A5FA] shrink-0" />
              <span>{screenError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyStandaloneUrl}
                className="inline-flex items-center gap-1 rounded border border-white/[0.15] bg-[#0B0F17] px-2 py-0.5 text-xs text-[#E2E8F0] hover:text-white whitespace-nowrap"
              >
                {copiedAppUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedAppUrl ? 'URL Copied' : 'Copy Standalone URL'}
              </button>
              <button
                type="button"
                onClick={onOpenPrivacyDesktop}
                className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] whitespace-nowrap"
              >
                Desktop Stealth App
              </button>
              <button
                type="button"
                onClick={onClearScreenError}
                aria-label="Dismiss screen watch notice"
                className="text-[#94A3B8] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        {errorMessage && (
          <div className="mt-2.5 flex items-center gap-2 rounded-md border border-[#DC2626]/35 bg-[#DC2626]/10 px-3 py-1.5 text-xs text-[#FCA5A5]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      {/* Main Workspace: BIG Centered Real-Time Answer Stage + Optional Collapsible Transcript Rail */}
      <div
        className={`flex-1 min-h-0 grid ${
          showTranscriptRail ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
        } divide-y lg:divide-y-0 lg:divide-x divide-white/[0.08]`}
      >
        {/* CENTERPIECE: Big, Centered Real-Time Answer Teleprompter */}
        <section
          className={`${
            showTranscriptRail ? 'lg:col-span-8 xl:col-span-9' : 'col-span-1'
          } flex flex-col min-h-0 bg-[#0B0F17]`}
        >
          {/* Slim Single-Row Teleprompter Toolbar */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5 px-5 py-2 border-b border-white/[0.08] bg-[#0D121C]">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <h2 className="font-semibold text-[#F8FAFC] whitespace-nowrap">
                Real-Time Answer
              </h2>
              <span aria-hidden="true" className="text-[#475569]">·</span>
              <button
                type="button"
                onClick={onOpenVault}
                className="text-[#94A3B8] hover:text-[#F1F5F9] transition-colors font-mono tabular-nums whitespace-nowrap"
              >
                {vaultChunkCount} vault {vaultChunkCount === 1 ? 'chunk' : 'chunks'}
              </button>
              {isRecording && (
                <>
                  <span aria-hidden="true" className="text-[#475569]">·</span>
                  <span
                    className={`whitespace-nowrap font-medium ${
                      interviewerSpeaking ? 'text-[#60A5FA]' : 'text-[#64748B]'
                    }`}
                  >
                    {interviewerSpeaking
                      ? hasTabAudio
                        ? 'Interviewer speaking'
                        : 'Speech detected'
                      : 'Listening'}
                  </span>
                  {audioLevels && (
                    <span
                      className="hidden sm:inline-flex items-center gap-2 ml-1 px-2 py-0.5 rounded bg-white/[0.04] border border-white/[0.06]"
                      title="Live dual audio meters (Me vs Interviewer)"
                    >
                      <span className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8]">
                        Me
                        <span className="w-8 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <span
                            className="block h-full bg-emerald-400 transition-all duration-75"
                            style={{ width: `${Math.round((audioLevels.mic ?? 0) * 100)}%` }}
                          />
                        </span>
                      </span>
                      {hasTabAudio && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-[#94A3B8]">
                          Int
                          <span className="w-8 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                            <span
                              className="block h-full bg-[#60A5FA] transition-all duration-75"
                              style={{ width: `${Math.round((audioLevels.tab ?? 0) * 100)}%` }}
                            />
                          </span>
                        </span>
                      )}
                    </span>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleAutoDetect}
                title={
                  autoDetectQuestions
                    ? 'Auto-Answer is On — QuietCue automatically replies when a question is spoken'
                    : 'Auto-Answer is Off — click to automatically reply to spoken questions'
                }
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  autoDetectQuestions
                    ? 'border-[#16A34A]/45 bg-[#16A34A]/15 text-[#86EFAC]'
                    : 'border-[#D97706]/45 bg-[#D97706]/15 text-[#FCD34D] hover:bg-[#D97706]/25'
                }`}
              >
                <Zap className="h-3 w-3" />
                Auto-Answer: {autoDetectQuestions ? 'On' : 'Off'}
              </button>

              <div
                className="flex items-center gap-0.5 rounded-lg bg-[#111827] p-0.5 border border-white/[0.08]"
                role="group"
                aria-label="Hands-free auto-scroll speed"
              >
                <span className="px-2 text-[11px] text-[#64748B] whitespace-nowrap hidden sm:inline">
                  Auto-Scroll
                </span>
                {(['off', 'slow', 'natural', 'fast'] as AutoScrollSpeed[]).map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => {
                      onAutoScrollSpeedChange(speed);
                      setManualPaused(false);
                    }}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      autoScrollSpeed === speed
                        ? 'bg-[#172033] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {AUTO_SCROLL_LABELS[speed]}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onToggleTeleprompterLarge}
                title="Toggle large teleprompter reading size"
                className={`rounded-lg border px-2 py-0.5 text-xs font-mono font-medium transition-colors whitespace-nowrap shrink-0 ${
                  teleprompterLarge
                    ? 'border-[#3B82F6]/45 bg-[#3B82F6]/15 text-[#93C5FD]'
                    : 'border-white/[0.08] bg-[#111827] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {teleprompterLarge ? 'A+' : 'A'}
              </button>

              <div
                className="flex items-center gap-0.5 rounded-lg bg-[#111827] p-0.5 border border-white/[0.08]"
                role="group"
                aria-label="Answer style"
              >
                {(
                  [
                    ['concise_bullets', 'Concise'],
                    ['star_framework', 'STAR'],
                    ['technical_deep_dive', 'Technical'],
                  ] as [AnswerStyle, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => onAnswerStyleChange(value)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      answerStyle === value
                        ? 'bg-[#172033] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowTranscriptRail((prev) => !prev)}
                title={showTranscriptRail ? 'Hide live transcript rail' : 'Show live transcript rail'}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-0.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                  showTranscriptRail
                    ? 'border-[#3B82F6]/35 bg-[#3B82F6]/10 text-[#93C5FD]'
                    : 'border-white/[0.08] bg-[#111827] text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {showTranscriptRail ? (
                  <PanelRightClose className="h-3.5 w-3.5" />
                ) : (
                  <PanelRightOpen className="h-3.5 w-3.5" />
                )}
                Transcript{transcript.length > 0 ? ` (${transcript.length})` : ''}
              </button>
            </div>
          </div>

          {/* BIG CENTERED ANSWER SPOTLIGHT VIEWPORT */}
          <div
            ref={teleprompterScrollRef}
            onMouseEnter={() => setHoverPaused(true)}
            onMouseLeave={() => setHoverPaused(false)}
            onWheel={() => {
              if (autoScrollSpeed !== 'off') setManualPaused(true);
            }}
            onTouchStart={() => {
              if (autoScrollSpeed !== 'off') setManualPaused(true);
            }}
            className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-8 py-6"
          >
            <div className="max-w-4xl mx-auto space-y-6">
              {!activeCue ? (
                <div className="py-16 max-w-2xl mx-auto text-center space-y-5">
                  <div className="space-y-2.5">
                    <p className="font-mono text-xs text-[#60A5FA] uppercase tracking-wider">
                      Centered Hands-Free Teleprompter
                    </p>
                    <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#F8FAFC] tracking-tight leading-snug">
                      Live interviewer answers pop out here and scroll automatically
                    </h3>
                    <p className="text-sm text-[#94A3B8] leading-relaxed max-w-xl mx-auto">
                      Click <span className="text-[#E2E8F0] font-medium">Float Overlay</span> to pop
                      a headless answer window over Zoom, Meet, or Teams, or use our{' '}
                      <button
                        type="button"
                        onClick={onOpenPrivacyDesktop}
                        className="text-[#60A5FA] hover:underline font-medium"
                      >
                        Desktop Stealth Wrapper
                      </button>{' '}
                      for OS-level screen-share invisibility.
                    </p>
                  </div>

                  {interimText && (
                    <div className="max-w-xl mx-auto rounded-lg border border-dashed border-[#3B82F6]/40 bg-[#111827] px-4 py-3 text-left flex items-center justify-between gap-3">
                      <p className="text-sm italic text-[#CBD5E1] truncate">
                        “{interimText}”
                      </p>
                      <button
                        type="button"
                        onClick={() => onAskQuestion(interimText)}
                        className="text-xs font-medium text-[#60A5FA] hover:text-[#93C5FD] whitespace-nowrap shrink-0"
                      >
                        Answer Now
                      </button>
                    </div>
                  )}

                  {vaultChunkCount === 0 && (
                    <div className="max-w-xl mx-auto rounded-xl border border-white/[0.08] bg-[#111827] p-4 flex flex-wrap items-center justify-between gap-4 text-left">
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold text-[#F1F5F9]">
                          Personalize answers with your resume &amp; past interviews
                        </p>
                        <p className="text-xs text-[#94A3B8]">
                          Import PDFs, notes, or audio recordings locally in IndexedDB.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenVault}
                        className="rounded-md bg-[#172033] border border-white/[0.1] px-3 py-1.5 text-xs font-medium text-[#F1F5F9] hover:bg-[#1E293B] transition-colors whitespace-nowrap shrink-0"
                      >
                        Import Context
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.article
                      key={activeCue.id}
                      initial={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: 14, scale: 0.985 }
                      }
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={
                        prefersReducedMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: -8, scale: 0.99 }
                      }
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="rounded-2xl border border-[#3B82F6]/40 bg-[#111827] p-6 sm:p-8 space-y-5 shadow-[0_0_0_1px_rgba(59,130,246,0.14),0_28px_60px_-24px_rgba(0,0,0,0.8)]"
                    >
                      {/* Question Spotlight Header */}
                      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-white/[0.08]">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                            <span className="font-medium text-[#93C5FD]">
                              {activeCue.screenTrigger === 'manual_snap' ||
                              activeCue.screenTrigger === 'auto_watch'
                                ? 'On-Screen Problem'
                                : 'Interviewer Question'}
                            </span>
                            {activeCue.usedScreenVision && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#86EFAC] inline-flex items-center gap-1 font-medium">
                                  <ScanEye className="h-3 w-3" />
                                  Screen Vision
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>
                              {activeCue.style === 'star_framework'
                                ? 'STAR Format'
                                : activeCue.style === 'technical_deep_dive'
                                  ? 'Technical Deep Dive'
                                  : 'Concise Spoken Cue'}
                            </span>
                            {activeCue.isStreaming && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#60A5FA] inline-flex items-center gap-1">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Streaming live
                                </span>
                              </>
                            )}
                            {autoScrollSpeed !== 'off' && hasOverflow && !prefersReducedMotion && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    isScrollActivelyGliding ? 'text-[#60A5FA]' : 'text-[#94A3B8]'
                                  }
                                >
                                  {atBottom
                                    ? 'End of cue'
                                    : hoverPaused || manualPaused
                                      ? 'Scroll paused'
                                      : `Auto-scrolling (${AUTO_SCROLL_LABELS[autoScrollSpeed]})`}
                                </span>
                              </>
                            )}
                          </div>
                          <h3
                            className={`font-display font-semibold text-[#F8FAFC] leading-snug tracking-tight ${
                              teleprompterLarge ? 'text-2xl' : 'text-xl'
                            }`}
                          >
                            {activeCue.question}
                          </h3>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {autoScrollSpeed !== 'off' && hasOverflow && !prefersReducedMotion && (
                            <>
                              <button
                                type="button"
                                onClick={() => setManualPaused((prev) => !prev)}
                                className="flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap"
                              >
                                {manualPaused ? (
                                  <>
                                    <Play className="h-3 w-3 text-[#60A5FA]" />
                                    Resume
                                  </>
                                ) : (
                                  <>
                                    <Pause className="h-3 w-3" />
                                    Pause
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={handleScrollToTopAndResume}
                                title="Jump back to Say First"
                                className="flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#94A3B8] hover:text-white transition-colors whitespace-nowrap"
                              >
                                <ArrowUp className="h-3 w-3" />
                                Top
                              </button>
                            </>
                          )}

                          {!activeCue.isStreaming && activeCue.answer && (
                            <button
                              type="button"
                              onClick={() => handleCopyAnswer(activeCue)}
                              className="flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#CBD5E1] hover:text-white transition-colors whitespace-nowrap"
                            >
                              {copiedId === activeCue.id ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  Copy
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Spoken-Ready Teleprompter Body */}
                      {activeCue.error ? (
                        <div className="rounded-lg border border-[#DC2626]/35 bg-[#DC2626]/10 p-4 text-xs text-[#FCA5A5]">
                          {activeCue.error}
                        </div>
                      ) : activeCue.answer ? (
                        <FormattedCueText
                          text={activeCue.answer}
                          largeText={teleprompterLarge}
                        />
                      ) : (
                        <div className="space-y-3 py-2">
                          <div className="h-5 w-3/4 rounded bg-white/[0.06] animate-pulse" />
                          <div className="h-4 w-5/6 rounded bg-white/[0.05] animate-pulse" />
                          <div className="h-4 w-2/3 rounded bg-white/[0.04] animate-pulse" />
                        </div>
                      )}

                      {/* Grounded Local Vault Citations */}
                      <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                        <div className="flex items-center justify-between text-xs text-[#94A3B8]">
                          <span className="font-medium text-[#CBD5E1]">
                            Retrieved Local Context ({activeCue.citations.length})
                          </span>
                          <span>On-device hybrid search</span>
                        </div>

                        {activeCue.citations.length === 0 ? (
                          <p className="text-xs text-[#64748B]">
                            No directly matching vault records found for this question; answer structured from general interview guidance.
                          </p>
                        ) : (
                          <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0B0F17]">
                            {activeCue.citations.map((item, idx) => (
                              <button
                                key={item.chunk.id}
                                type="button"
                                onClick={() =>
                                  setPreviewChunk(
                                    previewChunk?.id === item.chunk.id ? null : item.chunk
                                  )
                                }
                                className="w-full text-left px-3.5 py-2.5 hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0 flex items-center gap-2.5 text-xs">
                                  <span className="font-mono text-[#60A5FA] shrink-0">
                                    [Source {idx + 1}]
                                  </span>
                                  <span className="font-medium text-[#E2E8F0] truncate">
                                    {item.chunk.title}
                                  </span>
                                  <span aria-hidden="true" className="text-[#475569] shrink-0">·</span>
                                  <span className="text-[#94A3B8] shrink-0">
                                    {item.chunk.sourceType === 'star_story'
                                      ? 'STAR Story'
                                      : item.chunk.sourceType === 'interview'
                                        ? 'Past Interview'
                                        : 'Prep Note'}
                                  </span>
                                </div>
                                <span className="font-mono text-xs tabular-nums text-[#94A3B8] shrink-0">
                                  {Math.round(item.score * 100)}% match
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {previewChunk && (
                          <div className="rounded-lg border border-white/[0.08] bg-[#0B0F17] p-4 space-y-2">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#F1F5F9] flex items-center gap-1.5">
                                <BookOpen className="h-3.5 w-3.5 text-[#60A5FA]" />
                                {previewChunk.title}
                              </span>
                              <button
                                type="button"
                                onClick={() => setPreviewChunk(null)}
                                className="text-[#94A3B8] hover:text-white"
                              >
                                Close
                              </button>
                            </div>
                            <p className="text-xs text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                              {previewChunk.content}
                            </p>
                          </div>
                        )}
                      </div>
                    </motion.article>
                  </AnimatePresence>

                  {/* Earlier Cues in This Session */}
                  {previousCues.length > 0 && (
                    <div className="space-y-3 pt-2">
                      <h4 className="text-xs font-semibold text-[#94A3B8]">
                        Earlier Cues in Session
                      </h4>
                      <div className="space-y-3">
                        {previousCues.map((cue) => (
                          <div
                            key={cue.id}
                            className="rounded-lg border border-white/[0.06] bg-[#111827]/60 p-4 space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-sm font-medium text-[#E2E8F0]">{cue.question}</p>
                              <button
                                type="button"
                                onClick={() => onAskQuestion(cue.question)}
                                className="text-xs text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
                              >
                                Spotlight Again
                              </button>
                            </div>
                            <FormattedCueText text={cue.answer} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Bottom Centered Quick-Ask Dock (keeps top viewport 100% focused on the Answer!) */}
          <form
            onSubmit={handleManualQuestionSubmit}
            className="shrink-0 border-t border-white/[0.08] bg-[#0D121C] px-5 py-2.5"
          >
            <div className="max-w-4xl mx-auto flex items-center gap-2">
              <input
                type="text"
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                placeholder="Ask or paste any interviewer question for an instant hands-free answer..."
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2 text-sm text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
              />
              <button
                type="button"
                disabled={isInspectingScreen}
                onClick={onSnapAndAnswerScreen}
                title="Capture your whole screen right now and answer visible code, slides, or questions (Alt + S)"
                className="flex items-center gap-1.5 rounded-lg border border-[#3B82F6]/45 bg-[#3B82F6]/15 px-3 py-2 text-xs font-medium text-[#BFDBFE] hover:bg-[#3B82F6]/25 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {isInspectingScreen ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ScanEye className="h-3.5 w-3.5" />
                )}
                See Screen
              </button>
              <button
                type="button"
                disabled={!hasLatestSpeech}
                onClick={onAnswerLatest}
                title="Immediately answer the latest interviewer utterance (Alt + A)"
                className="flex items-center gap-1.5 rounded-lg border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-3 py-2 text-xs font-medium text-[#93C5FD] hover:bg-[#3B82F6]/20 disabled:opacity-35 transition-colors whitespace-nowrap shrink-0"
              >
                <Zap className="h-3.5 w-3.5" />
                Answer Latest
              </button>
              {activeCue?.isStreaming ? (
                <button
                  type="button"
                  onClick={onAbortCue}
                  className="flex items-center gap-1.5 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/15 px-3.5 py-2 text-xs font-medium text-[#FCA5A5] hover:bg-[#DC2626]/25 transition-colors whitespace-nowrap shrink-0"
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  Stop
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!questionInput.trim()}
                  className="flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="h-3.5 w-3.5" />
                  Ask
                </button>
              )}
            </div>
          </form>
        </section>

        {/* OPTIONAL SECONDARY RAIL: Compact Live Transcript Feed */}
        {showTranscriptRail && (
          <section className="lg:col-span-4 xl:col-span-3 flex flex-col min-h-0 bg-[#0D121C]">
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.08]">
              <div className="flex items-center gap-2 text-xs min-w-0">
                <h2 className="font-semibold text-[#F1F5F9] whitespace-nowrap">Live Transcript</h2>
                <span aria-hidden="true" className="text-[#475569]">·</span>
                <span className="font-mono tabular-nums text-[#94A3B8] whitespace-nowrap">
                  {transcript.length}
                </span>
              </div>

              <button
                type="button"
                onClick={onToggleAutoDetect}
                className="text-xs text-[#94A3B8] hover:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0"
              >
                Auto:{' '}
                <span className={autoDetectQuestions ? 'text-[#60A5FA] font-medium' : 'text-[#64748B]'}>
                  {autoDetectQuestions ? 'On' : 'Off'}
                </span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
              {transcript.length === 0 && !interimText ? (
                <div className="py-10 text-center space-y-2.5">
                  <p className="text-xs font-medium text-[#E2E8F0]">
                    Waiting for live conversation
                  </p>
                  <p className="text-xs text-[#94A3B8] leading-relaxed">
                    {hasTabAudio
                      ? 'Tab audio is isolated as Interviewer and your mic as Candidate.'
                      : 'Start a live session or type an interviewer question below to trigger an instant answer.'}
                  </p>
                </div>
              ) : (
                <>
                  {transcript.map((entry) => (
                    <div
                      key={entry.id}
                      className={`group rounded-lg border px-3 py-2.5 transition-colors ${
                        entry.isQuestion
                          ? 'border-[#3B82F6]/35 bg-[#111827]'
                          : 'border-white/[0.06] bg-[#111827]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 text-[11px] min-w-0">
                          <button
                            type="button"
                            onClick={() => onToggleSpeaker(entry.id)}
                            title="Click to switch speaker attribution"
                            className={`font-medium transition-colors hover:underline truncate ${
                              entry.speaker === 'Interviewer'
                                ? 'text-[#93C5FD]'
                                : entry.speaker === 'Candidate'
                                  ? 'text-[#94A3B8]'
                                  : 'text-[#CBD5E1]'
                            }`}
                          >
                            {entry.speaker}
                          </button>
                          <span aria-hidden="true" className="text-[#475569]">·</span>
                          <span className="font-mono tabular-nums text-[#64748B]">
                            {formatDuration(entry.timestampSec)}
                          </span>
                          {entry.isQuestion && (
                            <>
                              <span aria-hidden="true" className="text-[#475569]">·</span>
                              <span className="text-[#60A5FA] font-medium">Q</span>
                            </>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => onAskQuestion(entry.text)}
                          className="text-[11px] font-medium text-[#60A5FA] hover:text-[#93C5FD] transition-colors whitespace-nowrap shrink-0 flex items-center gap-0.5"
                        >
                          Answer
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      </div>
                      <p className="text-xs text-[#E2E8F0] leading-relaxed">{entry.text}</p>
                    </div>
                  ))}

                  {interimText && (
                    <div className="rounded-lg border border-dashed border-[#3B82F6]/35 bg-[#111827]/70 px-3 py-2.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#94A3B8] mb-1">
                        <span className="text-[#93C5FD] font-medium">
                          {hasTabAudio ? 'Interviewer (Live)' : 'Live Speech'}
                        </span>
                        <button
                          type="button"
                          onClick={() => onAskQuestion(interimText)}
                          className="text-[#60A5FA] hover:text-[#93C5FD] font-medium"
                        >
                          Answer Now
                        </button>
                      </div>
                      <p className="text-xs italic text-[#CBD5E1] leading-relaxed">{interimText}</p>
                    </div>
                  )}
                </>
              )}
              <div ref={transcriptEndRef} />
            </div>

            <form
              onSubmit={handleManualTranscriptSubmit}
              className="border-t border-white/[0.08] bg-[#111827] px-3.5 py-2.5 flex items-center gap-2"
            >
              <input
                type="text"
                value={manualLine}
                onChange={(e) => setManualLine(e.target.value)}
                placeholder="Type an interviewer question..."
                className="flex-1 min-w-0 rounded-md border border-white/[0.08] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!manualLine.trim()}
                className="rounded-md border border-white/[0.1] bg-[#172033] px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#1E293B] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
              >
                Ask
              </button>
            </form>
          </section>
        )}
      </div>
    </div>
  );
}
