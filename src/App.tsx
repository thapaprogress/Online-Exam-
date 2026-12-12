import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BookOpen,
  Check,
  Cloud,
  Compass,
  EyeOff,
  FolderClock,
  KeyRound,
  LogIn,
  LogOut,
  Mic,
  Radio,
  Shield,
  X,
} from 'lucide-react';
import type {
  ActiveNavTab,
  AnswerStyle,
  AudioCaptureMode,
  AutoScrollSpeed,
  InterviewSession,
  KnowledgeChunk,
  KnowledgeSourceType,
  LiveCueItem,
  SpeakerRole,
  StarStory,
  TranscriptEntry,
  UserPreferences,
  VaultExportBundle,
} from './types';
import {
  DEFAULT_PREFERENCES,
  deleteChunk,
  deleteSessionAndChunks,
  exportVaultData,
  getAllChunks,
  getAllSessions,
  getPreferences,
  importVaultData,
  saveChunk,
  saveChunks,
  savePreferences,
  saveSession,
  wipeAllVaultData,
} from './services/vaultDb';
import {
  analyzeInterviewTranscript,
  embedTexts,
  extractDocumentToChunks,
  getGeminiConfig,
  inspectScreenChange,
  saveGeminiApiKey,
  streamAnswerCue,
  transcribeAudioFile,
  type GeminiConfigStatus,
} from './services/api';
import {
  getDesktopBridge,
  requestDedicatedScreenStream,
  ScreenFrameGrabber,
  type CapturedScreenFrame,
} from './services/screenVision';
import {
  buildPendingChunksFromSession,
  createId,
  detectInterviewQuestion,
  formatDuration,
  formatTranscriptForPrompt,
  getRecentInterviewerUtterance,
  parseRawTranscript,
  searchKnowledgeVault,
} from './services/ragEngine';
import {
  listAudioInputDevices,
  startDualAudioCapture,
  type ActiveAudioCapture,
  type AudioInputDeviceOption,
  type TabAudioStatus,
} from './services/audioCapture';
import { LiveStudio } from './components/LiveStudio';
import { SessionsView } from './components/SessionsView';
import { KnowledgeVaultView } from './components/KnowledgeVaultView';
import { PrivacySettingsView } from './components/PrivacySettingsView';
import { HowItWorksView } from './components/HowItWorksView';
import { CamouflageOverlay } from './components/CamouflageOverlay';
import { HeadlessOverlayContent } from './components/HeadlessOverlayContent';
import { useDocumentPiP } from './hooks/useDocumentPiP';
import { auth, signInWithGoogle, signOutUser } from './services/firebase';
import {
  deleteCloudMemoryChunk,
  deleteCloudSessionAndChunks,
  ensureCloudUserProfile,
  loadCloudMemoryChunks,
  loadCloudSessions,
  saveCloudMemoryChunk,
  saveCloudMemoryChunksBatch,
  saveCloudPreferences,
  saveCloudSession,
  wipeCloudUserMemory,
} from './services/cloudMemory';

const DEFAULT_TITLE = 'QuietCue — Private Interview Co-Pilot';
const CLOAKED_FAVICON_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'/%3E%3Cpolyline points='14 2 14 8 20 8'/%3E%3Cline x1='8' y1='13' x2='16' y2='13'/%3E%3Cline x1='8' y1='17' x2='13' y2='17'/%3E%3C/svg%3E";
const BRAND_FAVICON_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none'%3E%3Crect width='24' height='24' rx='6' fill='%230B0F17'/%3E%3Crect x='5' y='9' width='2.5' height='6' rx='1.25' fill='%233B82F6'/%3E%3Crect x='10.75' y='5.5' width='2.5' height='13' rx='1.25' fill='%23F1F5F9'/%3E%3Crect x='16.5' y='8' width='2.5' height='8' rx='1.25' fill='%2360A5FA'/%3E%3C/svg%3E";

function setDocumentFavicon(href: string) {
  let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  link.href = href;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(null);
      });
  });
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveNavTab>('studio');
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [isBooting, setIsBooting] = useState(true);

  // Local IndexedDB + Persistent Cloud Memory State
  const [sessions, setSessions] = useState<InterviewSession[]>([]);
  const [chunks, setChunks] = useState<KnowledgeChunk[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<'local' | 'syncing' | 'synced' | 'error'>('local');

  // Discreet, Headless & Floating Overlay State
  const initialQuery =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isElectronDesktop = Boolean(getDesktopBridge()) || initialQuery?.get('desktop') === '1';
  const [camouflageActive, setCamouflageActive] = useState(false);
  const [headlessMode, setHeadlessMode] = useState(
    () => initialQuery?.get('mode') === 'headless'
  );

  // Audio Devices State
  const [audioDevices, setAudioDevices] = useState<AudioInputDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');

  // Live Studio State (preserved across view switches & camouflage mode)
  const [isRecording, setIsRecording] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hasTabAudio, setHasTabAudio] = useState(false);
  const [tabAudioStatus, setTabAudioStatus] = useState<TabAudioStatus>('mic_only');
  const [interviewerSpeaking, setInterviewerSpeaking] = useState(false);
  const [audioLevels, setAudioLevels] = useState<{ mic: number; tab: number }>({ mic: 0, tab: 0 });
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [sessionMeta, setSessionMeta] = useState({
    title: '',
    company: '',
    role: '',
    interviewStage: '',
  });
  const [liveTranscript, setLiveTranscript] = useState<TranscriptEntry[]>([]);
  const [interimText, setInterimText] = useState('');
  const [liveWarning, setLiveWarning] = useState<string | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [cues, setCues] = useState<LiveCueItem[]>([]);

  // Whole-Screen Vision State (reuses active display stream, dedicated browser screen, or Electron silent capture)
  const [screenWatchActive, setScreenWatchActive] = useState(() => Boolean(getDesktopBridge()));
  const [screenSourceLabel, setScreenSourceLabel] = useState(() =>
    getDesktopBridge() ? 'Stealth Full Screen' : ''
  );
  const [autoWatchScreen, setAutoWatchScreen] = useState(false);
  const [isInspectingScreen, setIsInspectingScreen] = useState(false);
  const [screenError, setScreenError] = useState<string | null>(null);

  // Import / Upload progress state
  const [uploadStatus, setUploadStatus] = useState<{
    active: boolean;
    step: string;
    error: string | null;
  }>({ active: false, step: '', error: null });

  // Brief non-intrusive toast
  const [toast, setToast] = useState<string | null>(null);

  // Refs to prevent stale closures inside audio/WebSocket/keyboard callbacks
  const captureRef = useRef<ActiveAudioCapture | null>(null);
  const micWsRef = useRef<WebSocket | null>(null);
  const tabWsRef = useRef<WebSocket | null>(null);
  const hasTabAudioRef = useRef<boolean>(false);
  const isRecordingRef = useRef<boolean>(false);
  const interviewerSpeakingRef = useRef<boolean>(false);
  const timerRef = useRef<number | null>(null);
  const interimDebounceRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const elapsedRef = useRef<number>(0);
  const cueAbortRef = useRef<AbortController | null>(null);
  const lastEscTimeRef = useRef<number>(0);
  const chunksRef = useRef<KnowledgeChunk[]>([]);
  const liveTranscriptRef = useRef<TranscriptEntry[]>([]);
  const interimTextRef = useRef<string>('');
  const preferencesRef = useRef<UserPreferences>(DEFAULT_PREFERENCES);
  const sessionMetaRef = useRef(sessionMeta);
  const authUserRef = useRef<User | null>(null);
  const cloudPrefDebounceRef = useRef<number | null>(null);
  const isStreamingCueRef = useRef(false);
  const lastAutoQuestionRef = useRef<string>('');
  const lastAutoTimeRef = useRef<number>(0);
  const lastInterviewerChannelAtRef = useRef<number>(0);

  // Screen Vision refs (kept outside React render loop for 0-jank frame grabbing & pixel-diff)
  const screenGrabberRef = useRef<ScreenFrameGrabber | null>(null);
  const dedicatedScreenStreamRef = useRef<MediaStream | null>(null);
  const sharedDisplayStreamRef = useRef<MediaStream | null>(null);
  const screenWatchActiveRef = useRef<boolean>(screenWatchActive);
  const autoWatchScreenRef = useRef<boolean>(autoWatchScreen);
  const isInspectingScreenRef = useRef<boolean>(false);
  const lastScreenCheckAtRef = useRef<number>(0);
  const lastAutoScreenTopicRef = useRef<string>('');

  chunksRef.current = chunks;
  liveTranscriptRef.current = liveTranscript;
  interimTextRef.current = interimText;
  preferencesRef.current = preferences;
  sessionMetaRef.current = sessionMeta;
  hasTabAudioRef.current = hasTabAudio;
  isRecordingRef.current = isRecording;
  authUserRef.current = authUser;
  screenWatchActiveRef.current = screenWatchActive;
  autoWatchScreenRef.current = autoWatchScreen;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3400);
  }, []);

  // Load initial local vault & enumerate audio input devices
  useEffect(() => {
    let active = true;
    Promise.all([getAllSessions(), getAllChunks(), getPreferences(), listAudioInputDevices()])
      .then(([loadedSessions, loadedChunks, loadedPrefs, devices]) => {
        if (!active) return;
        setSessions(loadedSessions);
        setChunks(loadedChunks);
        setPreferences(loadedPrefs);
        setAudioDevices(devices);
        setSessionMeta((prev) => ({
          ...prev,
          company: loadedPrefs.targetCompany || prev.company,
          role: loadedPrefs.targetRole || prev.role,
        }));

        // Warm up AI client & auto-sync local PhD Knowledge Base docs if not yet in vault
        void fetch('/api/warmup').catch(() => {});
        void fetch('/api/local-kb')
          .then((r) => (r.ok ? r.json() : null))
          .then(
            async (data: {
              files?: { title: string; sourceType: KnowledgeSourceType; content: string }[];
            } | null) => {
              if (!active || !data?.files?.length) return;
              const existingTitles = new Set(loadedChunks.map((c) => c.title));
              const missing = data.files.filter((f) => !existingTitles.has(f.title));
              if (missing.length === 0) return;

              const now = Date.now();
              const newChunks: KnowledgeChunk[] = missing.map((f, idx) => ({
                id: createId(`kb${idx}`),
                sourceType: f.sourceType,
                title: f.title,
                content: f.content,
                tags: ['phd-defense', 'local-kb'],
                embedding: [],
                createdAt: now + idx,
                updatedAt: now + idx,
              }));
              await Promise.all(newChunks.map((c) => saveChunk(c)));
              if (!active) return;
              setChunks((prev) => [...newChunks, ...prev]);
            }
          )
          .catch(() => {});
      })
      .catch(() => {
        // IndexedDB fallback handled gracefully
      })
      .finally(() => {
        if (active) setIsBooting(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const [geminiConfig, setGeminiConfig] = useState<GeminiConfigStatus | null>(null);
  const [apiKeyModalOpen, setApiKeyModalOpen] = useState(false);
  const [quickKeyInput, setQuickKeyInput] = useState('');
  const [quickKeySaving, setQuickKeySaving] = useState(false);
  const [quickKeyError, setQuickKeyError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getGeminiConfig()
      .then((cfg) => {
        if (!active) return;
        setGeminiConfig(cfg);
        if (!cfg.configured) {
          setApiKeyModalOpen(true);
        }
      })
      .catch(() => {
        // Non-blocking if health check fails transiently
      });
    return () => {
      active = false;
    };
  }, []);

  const handleQuickSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickKeyInput.trim();
    if (!trimmed) {
      setQuickKeyError('Please paste a valid Gemini API key.');
      return;
    }
    setQuickKeySaving(true);
    setQuickKeyError(null);
    try {
      const res = await saveGeminiApiKey(trimmed, true);
      setGeminiConfig({
        configured: res.configured,
        maskedKey: res.maskedKey,
        envPath: res.envPath,
      });
      setQuickKeyInput('');
      setApiKeyModalOpen(false);
    } catch (err) {
      setQuickKeyError(err instanceof Error ? err.message : 'Failed to save API key.');
    } finally {
      setQuickKeySaving(false);
    }
  };

  const pip = useDocumentPiP(
    preferences.cloakEnabled || camouflageActive
      ? preferences.cloakTabTitle.trim() || 'Working Notes'
      : 'Working Notes'
  );

  const enterStealthOverlay = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (desktop?.setWindowMode) {
      await desktop.setWindowMode('stealth');
      setHeadlessMode(true);
      return;
    }
    setHeadlessMode(true);
  }, []);

  const exitStealthOverlay = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (desktop?.setWindowMode) {
      await desktop.setWindowMode('studio');
    }
    setHeadlessMode(false);
  }, []);

  // Keep React UI synchronized with Electron global hotkey (Ctrl+Shift+O) & Windows System Tray
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.onWindowModeChanged) return;
    return desktop.onWindowModeChanged((mode) => {
      setHeadlessMode(mode === 'stealth');
    });
  }, []);

  const handleToggleFloatingOverlay = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (desktop?.setWindowMode) {
      await enterStealthOverlay();
      return;
    }

    if (pip.isOpen) {
      pip.closePiP();
      return;
    }
    const opened = await pip.openPiP({
      width: 680,
      height: 520,
      title: preferencesRef.current.cloakTabTitle.trim() || 'Working Notes',
    });
    if (opened) {
      showToast('Floating headless overlay opened above your desktop.');
    }
  }, [enterStealthOverlay, pip, showToast]);

  // Apply dynamic Tab Title & Favicon Cloaking
  useEffect(() => {
    const shouldCloak = preferences.cloakEnabled || camouflageActive;
    document.title = shouldCloak
      ? preferences.cloakTabTitle.trim() || 'Working Notes'
      : DEFAULT_TITLE;
    setDocumentFavicon(shouldCloak ? CLOAKED_FAVICON_URI : BRAND_FAVICON_URI);
  }, [preferences.cloakEnabled, preferences.cloakTabTitle, camouflageActive]);

  // Sync persistent Cloud Memory (Firestore) whenever user signs in with Google
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      authUserRef.current = user;

      if (!user) {
        setCloudSyncState('local');
        return;
      }

      setCloudSyncState('syncing');
      try {
        const [localSessions, localChunks, localPrefs] = await Promise.all([
          getAllSessions(),
          getAllChunks(),
          getPreferences(),
        ]);

        const cloudPrefs = await ensureCloudUserProfile(user.uid, localPrefs);
        setPreferences(cloudPrefs);
        void savePreferences(cloudPrefs);

        const localChunksById = new Map(localChunks.map((c) => [c.id, c]));
        const localSessionsById = new Map(localSessions.map((s) => [s.id, s]));

        const [cloudChunks, cloudSessions] = await Promise.all([
          loadCloudMemoryChunks(user.uid, localChunksById),
          loadCloudSessions(user.uid, localSessionsById),
        ]);

        // Two-way merge: preserve both existing local items and cloud items
        const cloudChunkIds = new Set(cloudChunks.map((c) => c.id));
        const localOnlyChunks = localChunks.filter((c) => !cloudChunkIds.has(c.id));
        if (localOnlyChunks.length > 0) {
          await saveCloudMemoryChunksBatch(user.uid, localOnlyChunks);
        }

        const mergedChunks = [...localOnlyChunks, ...cloudChunks].sort(
          (a, b) => b.updatedAt - a.updatedAt
        );
        if (mergedChunks.length > 0) {
          await saveChunks(mergedChunks);
        }
        setChunks(mergedChunks);

        // Hydrate missing vector embeddings locally in background for fast hybrid RAG
        const missingEmbed = mergedChunks.filter((c) => c.embedding.length === 0).slice(0, 40);
        if (missingEmbed.length > 0) {
          embedTexts(
            missingEmbed.map((c) => `${c.title}\n${c.tags.join(' ')}\n${c.content}`)
          )
            .then(async (vecs) => {
              const updated = missingEmbed.map((c, idx) => ({
                ...c,
                embedding: vecs[idx] ?? [],
              }));
              await saveChunks(updated);
              const updatedMap = new Map(updated.map((u) => [u.id, u]));
              setChunks((prev) => prev.map((item) => updatedMap.get(item.id) ?? item));
            })
            .catch(() => {});
        }

        const cloudSessionIds = new Set(cloudSessions.map((s) => s.id));
        const localOnlySessions = localSessions.filter((s) => !cloudSessionIds.has(s.id));
        for (const sess of localOnlySessions) {
          await saveCloudSession(user.uid, sess, false);
        }

        const mergedSessions = [...localOnlySessions, ...cloudSessions].sort(
          (a, b) => b.createdAt - a.createdAt
        );
        for (const sess of cloudSessions) {
          await saveSession(sess);
        }
        setSessions(mergedSessions);
        setCloudSyncState('synced');
      } catch (err) {
        console.error('Cloud memory sync failed:', err);
        setCloudSyncState('error');
      }
    });

    return () => unsubscribe();
  }, []);

  const handleGoogleSignIn = useCallback(async () => {
    try {
      await signInWithGoogle();
      showToast('Signed in — syncing your persistent Cloud Memory.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In was cancelled.';
      showToast(msg);
    }
  }, [showToast]);

  const handleGoogleSignOut = useCallback(async () => {
    try {
      await signOutUser();
      setCloudSyncState('local');
      showToast('Signed out. Local device cache remains available.');
    } catch {
      // Ignore
    }
  }, [showToast]);

  // Cleanup active capture/ws on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (interimDebounceRef.current) window.clearTimeout(interimDebounceRef.current);
      if (cloudPrefDebounceRef.current) window.clearTimeout(cloudPrefDebounceRef.current);
      cueAbortRef.current?.abort();
      micWsRef.current?.close();
      tabWsRef.current?.close();
      void captureRef.current?.stop();
    };
  }, []);

  const updatePreferences = useCallback((patch: Partial<UserPreferences>) => {
    setPreferences((prev) => {
      const next: UserPreferences = { ...prev, ...patch, id: 'default' };
      void savePreferences(next);

      const uid = authUserRef.current?.uid;
      if (uid) {
        if (cloudPrefDebounceRef.current) {
          window.clearTimeout(cloudPrefDebounceRef.current);
        }
        cloudPrefDebounceRef.current = window.setTimeout(() => {
          void saveCloudPreferences(uid, next).catch(() => {});
        }, 1200);
      }

      return next;
    });
  }, []);

  const ensureScreenGrabber = useCallback(() => {
    if (!screenGrabberRef.current) {
      screenGrabberRef.current = new ScreenFrameGrabber();
    }
    return screenGrabberRef.current;
  }, []);

  useEffect(() => {
    return () => {
      if (dedicatedScreenStreamRef.current) {
        for (const t of dedicatedScreenStreamRef.current.getTracks()) t.stop();
        dedicatedScreenStreamRef.current = null;
      }
      screenGrabberRef.current?.dispose();
    };
  }, []);

  // Generate real-time grounded answer cue with zero-lag streaming + optional Screen Vision fusion
  const askQuestion = useCallback(
    async (
      rawQuestion: string,
      options?: {
        screenFrame?: CapturedScreenFrame | null;
        screenMode?: 'audio_fusion' | 'manual_snap' | 'auto_watch';
      }
    ) => {
      const question = rawQuestion.trim();
      const explicitFrame = options?.screenFrame ?? null;
      if (!question && !explicitFrame) return;

      cueAbortRef.current?.abort();
      const controller = new AbortController();
      cueAbortRef.current = controller;
      isStreamingCueRef.current = true;

      // Audio + Screen Fusion: if Watch Screen is active and no explicit frame was supplied, silently grab one now
      let attachedFrame: CapturedScreenFrame | null = explicitFrame;
      let resolvedScreenMode: 'audio_fusion' | 'manual_snap' | 'auto_watch' | undefined =
        explicitFrame ? options?.screenMode ?? 'manual_snap' : undefined;

      if (!attachedFrame && screenWatchActiveRef.current) {
        try {
          const grabber = ensureScreenGrabber();
          const snapped = await grabber.captureFrame(1536, 0.8);
          if (snapped) {
            attachedFrame = snapped;
            resolvedScreenMode = 'audio_fusion';
          }
        } catch {
          // Proceed with text-only answer if frame grab fails
        }
      }

      if (controller.signal.aborted) return;

      const currentStyle: AnswerStyle = preferencesRef.current.answerStyle;
      const cueId = createId('cue');
      const localChunks = chunksRef.current;
      const displayQuestion =
        question || 'Live Screen Analysis & Answer';

      // Immediate synchronous local lexical retrieval (<2ms)
      const initialCitations = question
        ? searchKnowledgeVault(question, localChunks, undefined, 5)
        : [];

      const pendingCue: LiveCueItem = {
        id: cueId,
        question: displayQuestion,
        answer: '',
        style: currentStyle,
        citations: initialCitations,
        createdAt: Date.now(),
        isStreaming: true,
        usedScreenVision: Boolean(attachedFrame),
        screenTrigger: resolvedScreenMode,
      };

      setCues((prev) => [pendingCue, ...prev].slice(0, 12));

      try {
        let bestCitations = initialCitations;

        // Fast-race semantic embedding (max 280ms wait so live answer streaming starts immediately!)
        const hasEmbeddedChunks = Boolean(question) && localChunks.some((c) => c.embedding.length > 0);
        if (hasEmbeddedChunks) {
          const fastEmbedResult = await withTimeout(embedTexts([question]), 280);
          const queryVec = fastEmbedResult?.[0];
          if (!controller.signal.aborted && queryVec?.length) {
            bestCitations = searchKnowledgeVault(question, localChunks, queryVec, 5);
            setCues((prev) =>
              prev.map((item) =>
                item.id === cueId ? { ...item, citations: bestCitations } : item
              )
            );
          }
        }

        if (controller.signal.aborted) return;

        const recentTranscript = formatTranscriptForPrompt(
          liveTranscriptRef.current.slice(-10)
        );

        await streamAnswerCue({
          question,
          recentTranscript,
          contextChunks: bestCitations.map((c) => c.chunk),
          answerStyle: currentStyle,
          role: sessionMetaRef.current.role || preferencesRef.current.targetRole,
          company: sessionMetaRef.current.company || preferencesRef.current.targetCompany,
          screenImageBase64: attachedFrame?.base64,
          screenImageMimeType: attachedFrame?.mimeType,
          screenMode: resolvedScreenMode,
          signal: controller.signal,
          onChunk: (delta) => {
            setCues((prev) =>
              prev.map((item) =>
                item.id === cueId ? { ...item, answer: item.answer + delta } : item
              )
            );
          },
        });

        setCues((prev) =>
          prev.map((item) =>
            item.id === cueId ? { ...item, isStreaming: false } : item
          )
        );
      } catch (err) {
        if (controller.signal.aborted) {
          setCues((prev) =>
            prev.map((item) =>
              item.id === cueId ? { ...item, isStreaming: false } : item
            )
          );
          return;
        }

        const msg = err instanceof Error ? err.message : 'Failed to generate live answer.';
        setCues((prev) =>
          prev.map((item) =>
            item.id === cueId
              ? { ...item, isStreaming: false, error: msg }
              : item
          )
        );
      } finally {
        if (cueAbortRef.current === controller) {
          isStreamingCueRef.current = false;
        }
      }
    },
    [ensureScreenGrabber]
  );

  const abortCue = useCallback(() => {
    cueAbortRef.current?.abort();
    isStreamingCueRef.current = false;
    setCues((prev) => prev.map((c) => (c.isStreaming ? { ...c, isStreaming: false } : c)));
  }, []);

  const handleAnswerLatest = useCallback(() => {
    const latest = getRecentInterviewerUtterance(
      liveTranscriptRef.current,
      interimTextRef.current
    );
    if (latest) {
      void askQuestion(latest);
    }
  }, [askQuestion]);

  const stopDedicatedScreenStream = useCallback(() => {
    if (dedicatedScreenStreamRef.current) {
      for (const track of dedicatedScreenStreamRef.current.getTracks()) {
        track.stop();
      }
      dedicatedScreenStreamRef.current = null;
    }
  }, []);

  const startDedicatedScreenWatch = useCallback(async (): Promise<boolean> => {
    setScreenError(null);
    const grabber = ensureScreenGrabber();

    // 1. Electron desktop wrapper already has silent full-screen desktopCapturer access
    if (getDesktopBridge()) {
      setScreenWatchActive(true);
      setScreenSourceLabel('Stealth Full Screen');
      return true;
    }

    // 2. Reuse active Mic+Tab display video stream if already live (zero second picker!)
    const sharedStream = captureRef.current?.getDisplayStream() ?? sharedDisplayStreamRef.current;
    if (sharedStream && sharedStream.getVideoTracks().some((t) => t.readyState === 'live')) {
      await grabber.attachStream(sharedStream);
      const label = sharedStream.getVideoTracks()[0]?.label || 'Shared Tab / Screen';
      setScreenWatchActive(true);
      setScreenSourceLabel(label);
      return true;
    }

    // 3. Prompt once to select Entire Screen (or Window/Tab)
    const result = await requestDedicatedScreenStream();
    if (!result.ok) {
      if (result.reason !== 'cancelled') {
        setScreenError(result.message);
      } else {
        showToast(result.message);
      }
      return false;
    }

    stopDedicatedScreenStream();
    dedicatedScreenStreamRef.current = result.stream;
    await grabber.attachStream(result.stream);
    setScreenWatchActive(true);
    setScreenSourceLabel(result.label);

    const videoTrack = result.stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => {
        if (dedicatedScreenStreamRef.current === result.stream) {
          dedicatedScreenStreamRef.current = null;
        }
        const fallbackShared = captureRef.current?.getDisplayStream() ?? null;
        if (fallbackShared) {
          void grabber.attachStream(fallbackShared);
          setScreenSourceLabel(fallbackShared.getVideoTracks()[0]?.label || 'Shared Tab / Screen');
        } else {
          void grabber.attachStream(null);
          setScreenWatchActive(false);
          setAutoWatchScreen(false);
          setScreenSourceLabel('');
        }
      };
    }

    showToast('Screen Watch active — QuietCue can now see your screen in real time.');
    return true;
  }, [ensureScreenGrabber, showToast, stopDedicatedScreenStream]);

  const handleToggleScreenWatch = useCallback(async () => {
    if (screenWatchActiveRef.current) {
      stopDedicatedScreenStream();
      setScreenWatchActive(false);
      setAutoWatchScreen(false);
      setScreenSourceLabel('');
      screenGrabberRef.current?.resetChangeBaseline();
      showToast('Screen Watch turned off.');
      return;
    }
    await startDedicatedScreenWatch();
  }, [showToast, startDedicatedScreenWatch, stopDedicatedScreenStream]);

  const handleToggleAutoWatchScreen = useCallback(async () => {
    if (!screenWatchActiveRef.current) {
      const started = await startDedicatedScreenWatch();
      if (!started) return;
      setAutoWatchScreen(true);
      screenGrabberRef.current?.resetChangeBaseline();
      showToast('Auto-Watch enabled — QuietCue will answer automatically when a new problem appears on screen.');
      return;
    }

    setAutoWatchScreen((prev) => {
      const next = !prev;
      if (next) {
        screenGrabberRef.current?.resetChangeBaseline();
        showToast('Auto-Watch enabled — monitoring screen changes hands-free.');
      } else {
        showToast('Auto-Watch paused (Screen Vision still attached to answers).');
      }
      return next;
    });
  }, [showToast, startDedicatedScreenWatch]);

  const handleSnapAndAnswerScreen = useCallback(async () => {
    if (isInspectingScreenRef.current) return;
    setScreenError(null);

    if (!screenWatchActiveRef.current) {
      const started = await startDedicatedScreenWatch();
      if (!started) return;
    }

    isInspectingScreenRef.current = true;
    setIsInspectingScreen(true);
    try {
      const grabber = ensureScreenGrabber();
      const frame = await grabber.captureFrame(1536, 0.84);
      if (!frame) {
        setScreenError(
          'Could not read a live frame from your screen stream. Click "Watch Screen" to reconnect.'
        );
        return;
      }

      // If interviewer recently spoke a question, include it; otherwise inspect the screen directly
      const recentSpoken = getRecentInterviewerUtterance(
        liveTranscriptRef.current,
        interimTextRef.current
      );
      const prompt = recentSpoken
        ? `Look at my screen and help me answer this (recent speech: "${recentSpoken.slice(0, 180)}")`
        : '';

      await askQuestion(prompt, { screenFrame: frame, screenMode: 'manual_snap' });
    } finally {
      isInspectingScreenRef.current = false;
      setIsInspectingScreen(false);
    }
  }, [askQuestion, ensureScreenGrabber, startDedicatedScreenWatch]);

  // Continuous Auto-Watch Screen loop: runs lightweight local pixel-diff every 3.5s, only hits Gemini when screen changes!
  useEffect(() => {
    if (!screenWatchActive || !autoWatchScreen) return;

    const timer = window.setInterval(async () => {
      if (
        !screenWatchActiveRef.current ||
        !autoWatchScreenRef.current ||
        isStreamingCueRef.current ||
        isInspectingScreenRef.current
      ) {
        return;
      }

      const now = Date.now();
      if (now - lastScreenCheckAtRef.current < 9000) return;

      const grabber = ensureScreenGrabber();
      const desktop = getDesktopBridge();

      // Browser MediaStream (or Electron with stream): run 0-cost local pixel-diff first
      if (grabber.hasLiveVideo()) {
        const delta = await grabber.sampleVisualDelta();
        if (delta < 0.085) return;
      } else if (!desktop) {
        return;
      }

      isInspectingScreenRef.current = true;
      setIsInspectingScreen(true);
      lastScreenCheckAtRef.current = Date.now();

      try {
        const frame = await grabber.captureFrame(1440, 0.8);
        if (!frame) return;

        const inspection = await inspectScreenChange({
          screenImageBase64: frame.base64,
          screenImageMimeType: frame.mimeType,
          lastDetectedTopic: lastAutoScreenTopicRef.current,
        });

        if (
          inspection.hasNewQuestion &&
          inspection.detectedQuestion &&
          autoWatchScreenRef.current &&
          !isStreamingCueRef.current
        ) {
          lastAutoScreenTopicRef.current = inspection.detectedQuestion;
          void askQuestion(inspection.detectedQuestion, {
            screenFrame: frame,
            screenMode: 'auto_watch',
          });
        }
      } catch {
        // Silent retry on next meaningful visual change
      } finally {
        isInspectingScreenRef.current = false;
        setIsInspectingScreen(false);
      }
    }, 3500);

    return () => window.clearInterval(timer);
  }, [askQuestion, autoWatchScreen, ensureScreenGrabber, screenWatchActive]);

  // Listen for Electron Stealth Desktop global hotkey (Ctrl/Cmd + Shift + S -> Snap & Answer Screen)
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop) return;
    return desktop.onSnapScreenHotkey(() => {
      void handleSnapAndAnswerScreen();
    });
  }, [handleSnapAndAnswerScreen]);

  // Global Hotkey Listener: Ctrl/Cmd + Shift + H or double-Escape (camouflage), Alt + A (Answer Latest), Alt + S (See Screen)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setCamouflageActive((prev) => !prev);
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        handleAnswerLatest();
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSnapAndAnswerScreen();
        return;
      }

      if (e.key === 'Escape') {
        const now = Date.now();
        if (now - lastEscTimeRef.current <= 380) {
          lastEscTimeRef.current = 0;
          setCamouflageActive((prev) => !prev);
        } else {
          lastEscTimeRef.current = now;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleAnswerLatest, handleSnapAndAnswerScreen]);

  // Helper to auto-trigger a real-time cue safely with deduplication
  const maybeAutoAnswer = useCallback(
    (
      candidateText: string,
      forceManualQuestion = false,
      dedicatedInterviewerChannel = false
    ) => {
      const normalized = candidateText.trim();
      if (!normalized) return;

      const shouldAnswer =
        forceManualQuestion ||
        (preferencesRef.current.autoDetectQuestions &&
          detectInterviewQuestion(normalized, dedicatedInterviewerChannel));

      if (!shouldAnswer) return;

      const now = Date.now();
      const normalizedKey = normalized.toLowerCase().replace(/[^a-z0-9]/g, '');
      const prevKey = lastAutoQuestionRef.current.toLowerCase().replace(/[^a-z0-9]/g, '');

      // Avoid double-firing on the same utterance between interim debounce, VAD silence, and final commit
      if (
        !forceManualQuestion &&
        now - lastAutoTimeRef.current < 3500 &&
        (normalizedKey === prevKey ||
          (prevKey.length > 14 && normalizedKey.includes(prevKey)) ||
          (normalizedKey.length > 14 && prevKey.includes(normalizedKey)))
      ) {
        return;
      }

      lastAutoQuestionRef.current = normalized;
      lastAutoTimeRef.current = now;
      void askQuestion(normalized);
    },
    [askQuestion]
  );

  // Append finalized transcript entry, merging short trailing fragments cleanly & auto-answering in real time
  const appendTranscriptLine = useCallback(
    (
      speaker: SpeakerRole,
      text: string,
      isManualEntry = false,
      dedicatedInterviewerChannel = false
    ) => {
      const cleaned = text.trim();
      if (!cleaned) return;

      const prevEntries = liveTranscriptRef.current;
      const lastEntry = prevEntries[prevEntries.length - 1];
      const now = Date.now();
      const wordCount = cleaned.split(/\s+/).length;

      // Merge short trailing speech fragments (<= 5 words arriving within 3.5s) into the previous utterance
      const shouldMergeWithLast =
        !isManualEntry &&
        Boolean(lastEntry) &&
        lastEntry.speaker === speaker &&
        wordCount <= 5 &&
        now - lastEntry.createdAt <= 3500;

      if (shouldMergeWithLast && lastEntry) {
        const mergedText = `${lastEntry.text.trim()} ${cleaned}`;
        const mergedIsQuestion =
          speaker !== 'Candidate' &&
          detectInterviewQuestion(mergedText, dedicatedInterviewerChannel);

        setLiveTranscript((prev) =>
          prev.map((item, idx) =>
            idx === prev.length - 1
              ? { ...item, text: mergedText, isQuestion: mergedIsQuestion, createdAt: now }
              : item
          )
        );

        if (speaker !== 'Candidate' && (mergedIsQuestion || mergedText.split(/\s+/).length >= 4)) {
          maybeAutoAnswer(mergedText, false, true);
        }
        return;
      }

      const combinedWithPrev =
        !isManualEntry &&
        speaker !== 'Candidate' &&
        lastEntry &&
        lastEntry.speaker !== 'Candidate' &&
        now - lastEntry.createdAt <= 5000
          ? `${lastEntry.text.trim()} ${cleaned}`
          : cleaned;

      const isQuestion =
        speaker !== 'Candidate' &&
        detectInterviewQuestion(cleaned, dedicatedInterviewerChannel);

      const entry: TranscriptEntry = {
        id: createId('tr'),
        speaker,
        text: cleaned,
        timestampSec: elapsedRef.current,
        createdAt: now,
        isQuestion,
      };
      setLiveTranscript((prev) => [...prev, entry]);

      if (speaker !== 'Candidate') {
        const questionText = isQuestion ? cleaned : combinedWithPrev;
        maybeAutoAnswer(questionText, isManualEntry, dedicatedInterviewerChannel);
      }
    },
    [maybeAutoAnswer]
  );

  const handleToggleSpeaker = useCallback(
    (entryId: string) => {
      let promotedQuestion = '';
      setLiveTranscript((prev) =>
        prev.map((entry) => {
          if (entry.id !== entryId) return entry;
          const nextSpeaker: SpeakerRole =
            entry.speaker === 'Interviewer' ? 'Candidate' : 'Interviewer';
          if (nextSpeaker === 'Interviewer') {
            promotedQuestion = entry.text;
          }
          return {
            ...entry,
            speaker: nextSpeaker,
            isQuestion: nextSpeaker !== 'Candidate' && detectInterviewQuestion(entry.text),
          };
        })
      );
      if (promotedQuestion.trim()) {
        void askQuestion(promotedQuestion);
      }
    },
    [askQuestion]
  );

  // Suppress speaker-to-mic acoustic echo when Candidate mic picks up Interviewer speaker output
  const isAcousticEchoOfInterviewer = useCallback(
    (candidateText: string, entries: TranscriptEntry[]): boolean => {
      const normCand = candidateText.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
      if (normCand.length < 6) return false;
      const now = Date.now();
      const candWords = normCand.split(/\s+/).filter((w) => w.length > 2);

      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        if (now - entry.createdAt > 7000) break;
        if (entry.speaker !== 'Interviewer') continue;
        const normInt = entry.text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
        if (!normInt) continue;
        if (normInt.includes(normCand) || normCand.includes(normInt)) return true;
        if (candWords.length >= 3) {
          const intSet = new Set(normInt.split(/\s+/).filter((w) => w.length > 2));
          const overlap = candWords.filter((w) => intSet.has(w)).length;
          if (overlap / candWords.length >= 0.7) return true;
        }
      }
      return false;
    },
    []
  );

  // Open a channel-scoped live transcription WebSocket ('interviewer' | 'candidate' | 'mixed') with auto-reconnect
  const openTranscriptionSocket = useCallback(
    (channel: 'interviewer' | 'candidate' | 'mixed', attempt = 0): WebSocket => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${protocol}//${window.location.host}/ws/transcribe?channel=${channel}`
      );
      const isDedicatedInterviewer = channel === 'interviewer';
      const isCandidateOnly = channel === 'candidate';
      let reconnectScheduled = false;

      const scheduleReconnect = () => {
        if (reconnectScheduled) return;
        const stillActiveSlot =
          isRecordingRef.current &&
          (channel === 'interviewer'
            ? tabWsRef.current === ws && hasTabAudioRef.current
            : micWsRef.current === ws);
        if (!stillActiveSlot) return;

        reconnectScheduled = true;
        const delayMs = Math.min(5000, 600 * Math.pow(2, attempt));
        window.setTimeout(() => {
          const stillSameSlot =
            isRecordingRef.current &&
            (channel === 'interviewer'
              ? tabWsRef.current === ws && hasTabAudioRef.current
              : micWsRef.current === ws);
          if (!stillSameSlot) return;

          const replacement = openTranscriptionSocket(channel, Math.min(attempt + 1, 4));
          if (channel === 'interviewer') {
            tabWsRef.current = replacement;
          } else {
            micWsRef.current = replacement;
          }
        }, delayMs);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            text?: string;
            message?: string;
            channel?: string;
          };

          if (msg.type === 'ready') {
            setLiveWarning((prev) =>
              prev && prev.includes('reconnecting') ? null : prev
            );
            return;
          }

          if (msg.type === 'closed') {
            scheduleReconnect();
            return;
          }

          if (msg.type === 'interim' && typeof msg.text === 'string') {
            const interim = msg.text.trim();
            if (isDedicatedInterviewer && interim.length > 0) {
              lastInterviewerChannelAtRef.current = Date.now();
            }
            // Role isolation: when remote interviewer loopback has been active recently,
            // keep candidate mic isolated so candidate speech never overwrites interviewer questions.
            // If loopback has been silent (>15s), allow explicit questions spoken into mic (solo tests / room speakers).
            if (isCandidateOnly) {
              const loopbackRecentlyActive =
                interviewerSpeakingRef.current ||
                Date.now() - lastInterviewerChannelAtRef.current <= 15000;
              if (loopbackRecentlyActive) {
                return;
              }
              setInterimText(interim);
              if (interimDebounceRef.current) {
                window.clearTimeout(interimDebounceRef.current);
              }
              if (interim.length >= 8 && detectInterviewQuestion(interim, false)) {
                interimDebounceRef.current = window.setTimeout(() => {
                  if (!isAcousticEchoOfInterviewer(interim, liveTranscriptRef.current)) {
                    maybeAutoAnswer(interim, false, false);
                  }
                }, 500);
              }
              return;
            }
            setInterimText(interim);

            // Real-time pause debounce: 400ms after interviewer pauses on a question, stream answer immediately
            if (interimDebounceRef.current) {
              window.clearTimeout(interimDebounceRef.current);
            }
            if (interim.length >= 8) {
              interimDebounceRef.current = window.setTimeout(() => {
                maybeAutoAnswer(interim, false, isDedicatedInterviewer);
              }, 400);
            }
          } else if (msg.type === 'final' && typeof msg.text === 'string') {
            if (isDedicatedInterviewer && msg.text.trim().length > 0) {
              lastInterviewerChannelAtRef.current = Date.now();
            }
            if (isCandidateOnly) {
              if (!isAcousticEchoOfInterviewer(msg.text, liveTranscriptRef.current)) {
                const loopbackRecentlyActive =
                  interviewerSpeakingRef.current ||
                  Date.now() - lastInterviewerChannelAtRef.current <= 15000;
                const isExplicitQuestion = detectInterviewQuestion(msg.text, false);

                if (!loopbackRecentlyActive && isExplicitQuestion) {
                  if (interimDebounceRef.current) {
                    window.clearTimeout(interimDebounceRef.current);
                    interimDebounceRef.current = null;
                  }
                  setInterimText('');
                  appendTranscriptLine('Interviewer', msg.text, false, false);
                } else {
                  appendTranscriptLine('Candidate', msg.text, false, false);
                }
              }
              return;
            }
            if (interimDebounceRef.current) {
              window.clearTimeout(interimDebounceRef.current);
              interimDebounceRef.current = null;
            }
            setInterimText('');

            if (isDedicatedInterviewer) {
              appendTranscriptLine('Interviewer', msg.text, false, true);
              return;
            }

            // Mixed (mic-only) mode: distinguish Interviewer questions/prompts vs Candidate replies
            const isQuestionLike = detectInterviewQuestion(msg.text, false);
            const entries = liveTranscriptRef.current;
            const lastInterviewer = [...entries].reverse().find((e) => e.speaker === 'Interviewer');
            const recentInterviewerWindow =
              (lastInterviewer && Date.now() - lastInterviewer.createdAt <= 25000) ||
              Date.now() - lastAutoTimeRef.current <= 25000;

            if (!isQuestionLike && recentInterviewerWindow) {
              appendTranscriptLine('Candidate', msg.text, false, false);
            } else {
              appendTranscriptLine('Interviewer', msg.text, false, false);
            }
          } else if (msg.type === 'error' && msg.message) {
            setLiveWarning(
              `${msg.message} Local audio recording will still transcribe when you finish.`
            );
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        if (!isCandidateOnly && isRecordingRef.current) {
          setLiveWarning('Live transcription stream reconnecting...');
        }
        scheduleReconnect();
      };

      ws.onclose = () => {
        scheduleReconnect();
      };

      return ws;
    },
    [appendTranscriptLine, isAcousticEchoOfInterviewer, maybeAutoAnswer]
  );

  // Attach or retry browser tab audio live mid-session & upgrade to isolated dual-channel WS
  const handleAttachTabAudio = useCallback(async () => {
    if (!captureRef.current) return;
    const res = await captureRef.current.attachTabAudio();
    setTabAudioStatus(res.status);
    if (res.attached) {
      hasTabAudioRef.current = true;
      setHasTabAudio(true);
      setLiveWarning(null);

      // Upgrade sockets: tab -> dedicated interviewer channel, mic -> candidate channel
      tabWsRef.current?.close();
      tabWsRef.current = openTranscriptionSocket('interviewer');
      micWsRef.current?.close();
      micWsRef.current = openTranscriptionSocket('candidate');

      showToast('Browser tab audio connected — interviewer speech is now isolated.');
    } else if (res.message) {
      setLiveWarning(res.message);
    }
  }, [openTranscriptionSocket, showToast]);

  // Start Live Audio Capture (getDisplayMedia FIRST for fresh user gesture) + Dual-Channel Live WS
  const handleStartRecording = useCallback(async () => {
    setLiveError(null);
    setLiveWarning(null);
    setIsConnecting(true);

    try {
      // Request audio capture FIRST so getDisplayMedia runs synchronously inside the user click gesture!
      const capture = await startDualAudioCapture({
        mode: preferencesRef.current.defaultAudioMode,
        deviceId: selectedDeviceId || undefined,
        onMicPcmChunk: (base64Pcm) => {
          if (micWsRef.current && micWsRef.current.readyState === WebSocket.OPEN) {
            micWsRef.current.send(JSON.stringify({ type: 'audio', audio: base64Pcm }));
          }
        },
        onTabPcmChunk: (base64Pcm) => {
          if (tabWsRef.current && tabWsRef.current.readyState === WebSocket.OPEN) {
            tabWsRef.current.send(JSON.stringify({ type: 'audio', audio: base64Pcm }));
          }
        },
        onAudioLevels: (levels) => {
          setAudioLevels(levels);
        },
        onInterviewerSpeechChange: (speaking) => {
          const wasSpeaking = interviewerSpeakingRef.current;
          interviewerSpeakingRef.current = speaking;
          setInterviewerSpeaking(speaking);

          // VAD silence end-pointing: when interviewer stops talking (~900ms silence), immediately answer pending interim
          if (wasSpeaking && !speaking) {
            const pendingInterim = interimTextRef.current.trim();
            if (pendingInterim.length >= 8) {
              if (interimDebounceRef.current) {
                window.clearTimeout(interimDebounceRef.current);
                interimDebounceRef.current = null;
              }
              maybeAutoAnswer(pendingInterim, false, hasTabAudioRef.current);
            }
          }
        },
        onTabTrackEnded: () => {
          hasTabAudioRef.current = false;
          setHasTabAudio(false);
          setTabAudioStatus('user_cancelled');
          setInterviewerSpeaking(false);
          interviewerSpeakingRef.current = false;

          // Gracefully fall back from dual isolated channels back to mixed mic transcription
          tabWsRef.current?.close();
          tabWsRef.current = null;
          micWsRef.current?.close();
          micWsRef.current = openTranscriptionSocket('mixed');

          setLiveWarning(
            'Tab audio sharing ended. Continuing with microphone — click "Attach Tab Audio" to reconnect.'
          );
        },
        onDisplayStreamChange: (stream) => {
          sharedDisplayStreamRef.current = stream;
          const grabber = ensureScreenGrabber();
          if (stream && !dedicatedScreenStreamRef.current) {
            void grabber.attachStream(stream);
            const label = stream.getVideoTracks()[0]?.label || 'Shared Tab / Screen';
            setScreenWatchActive(true);
            setScreenSourceLabel(label);
          } else if (!stream && !dedicatedScreenStreamRef.current && !getDesktopBridge()) {
            void grabber.attachStream(null);
            setScreenWatchActive(false);
            setAutoWatchScreen(false);
            setScreenSourceLabel('');
          }
        },
      });

      captureRef.current = capture;
      hasTabAudioRef.current = capture.hasTabAudio;
      setAnalyser(capture.analyser);
      setHasTabAudio(capture.hasTabAudio);
      setTabAudioStatus(capture.tabAudioStatus);
      if (capture.warningMessage) {
        setLiveWarning(capture.warningMessage);
      }

      // Refresh audio input labels now that mic permission is granted
      listAudioInputDevices().then((devs) => setAudioDevices(devs)).catch(() => {});

      lastInterviewerChannelAtRef.current = 0;

      // Open isolated dual-channel WS when tab audio is connected, or single mixed WS for Mic Only
      if (capture.hasTabAudio) {
        tabWsRef.current = openTranscriptionSocket('interviewer');
        micWsRef.current = openTranscriptionSocket('candidate');
      } else {
        tabWsRef.current = null;
        micWsRef.current = openTranscriptionSocket('mixed');
      }

      startedAtRef.current = Date.now();
      elapsedRef.current = 0;
      setElapsedSec(0);
      isRecordingRef.current = true;
      setIsRecording(true);
      setIsConnecting(false);

      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startedAtRef.current) / 1000);
        elapsedRef.current = secs;
        setElapsedSec(secs);
      }, 1000);
    } catch (err) {
      micWsRef.current?.close();
      micWsRef.current = null;
      tabWsRef.current?.close();
      tabWsRef.current = null;
      setIsConnecting(false);
      isRecordingRef.current = false;
    setIsRecording(false);
    setAudioLevels({ mic: 0, tab: 0 });
      setInterviewerSpeaking(false);
      setLiveError(
        err instanceof Error
          ? err.message
          : 'Unable to access microphone. Please allow microphone permission in your browser.'
      );
    }
  }, [ensureScreenGrabber, maybeAutoAnswer, openTranscriptionSocket, selectedDeviceId]);

  // Shared pipeline: analyze transcript, embed chunks, persist locally to IndexedDB
  const finalizeAndIndexSession = useCallback(
    async (params: {
      transcriptEntries: TranscriptEntry[];
      durationSec: number;
      source: 'live' | 'upload';
      title: string;
      company: string;
      role: string;
      interviewStage: string;
      audioBlob?: Blob;
      audioMimeType?: string;
      onProgress?: (step: string) => void;
    }): Promise<InterviewSession> => {
      const formattedText = formatTranscriptForPrompt(params.transcriptEntries);

      params.onProgress?.('Extracting structured summary, STAR stories, and insights...');
      const analyzed = await analyzeInterviewTranscript({
        transcript: formattedText,
        title: params.title,
        company: params.company,
        role: params.role,
        interviewStage: params.interviewStage,
      });

      const sessionId = createId('sess');
      const finalTitle =
        params.title.trim() ||
        analyzed.suggestedTitle?.trim() ||
        `${params.company ? `${params.company} ` : ''}Interview Session`;

      const starStories: StarStory[] = (analyzed.starStories ?? []).map((st) => ({
        id: createId('star'),
        title: st.title,
        situation: st.situation,
        task: st.task,
        action: st.action,
        result: st.result,
        tags: st.tags ?? [],
        promotedToVault: true,
      }));

      const newSession: InterviewSession = {
        id: sessionId,
        title: finalTitle,
        company: params.company,
        role: params.role,
        interviewStage: params.interviewStage,
        createdAt: Date.now(),
        durationSec: params.durationSec,
        source: params.source,
        status: 'ready',
        transcript: params.transcriptEntries,
        summary: analyzed.summary ?? '',
        keyInsights: analyzed.keyInsights ?? [],
        starStories,
        qaPairs: (analyzed.qaPairs ?? []).map((qa) => ({
          id: createId('qa'),
          question: qa.question,
          candidateAnswer: qa.candidateAnswer,
          followUpTip: qa.followUpTip,
        })),
        followUpActions: analyzed.followUpActions ?? [],
        tags: analyzed.tags ?? [],
        audioBlob: params.audioBlob,
        audioMimeType: params.audioMimeType,
      };

      params.onProgress?.('Computing semantic embeddings for your local vault...');
      const pendingChunks = buildPendingChunksFromSession(newSession);
      let vectors: number[][] = [];
      if (pendingChunks.length > 0) {
        try {
          vectors = await embedTexts(
            pendingChunks.map((c) => `${c.title}\n${c.tags.join(' ')}\n${c.content}`)
          );
        } catch {
          vectors = pendingChunks.map(() => []);
        }
      }

      const fullChunks: KnowledgeChunk[] = pendingChunks.map((chunk, idx) => ({
        ...chunk,
        embedding: vectors[idx] ?? [],
      }));

      await saveSession(newSession);
      await saveChunks(fullChunks);

      const uid = authUserRef.current?.uid;
      if (uid) {
        await Promise.all([
          saveCloudSession(uid, newSession, false),
          saveCloudMemoryChunksBatch(uid, fullChunks),
        ]).catch(() => {});
      }

      setSessions((prev) => [newSession, ...prev]);
      setChunks((prev) => [...fullChunks, ...prev]);

      return newSession;
    },
    []
  );

  // Stop live session -> fallback transcribe audio if needed -> summarize -> save locally
  const handleStopAndSummarize = useCallback(async () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (interimDebounceRef.current) {
      window.clearTimeout(interimDebounceRef.current);
      interimDebounceRef.current = null;
    }

    isRecordingRef.current = false;
    setIsRecording(false);
    setAudioLevels({ mic: 0, tab: 0 });
    setIsFinalizing(true);
    setInterviewerSpeaking(false);
    interviewerSpeakingRef.current = false;
    setInterimText('');
    setLiveError(null);

    try {
      if (micWsRef.current) {
        micWsRef.current.close();
        micWsRef.current = null;
      }
      if (tabWsRef.current) {
        tabWsRef.current.close();
        tabWsRef.current = null;
      }

      const captureResult = captureRef.current
        ? await captureRef.current.stop()
        : { audioBlob: null, mimeType: 'audio/webm' };
      captureRef.current = null;
      hasTabAudioRef.current = false;
      setAnalyser(null);
      setHasTabAudio(false);
      setTabAudioStatus('mic_only');

      let finalEntries = [...liveTranscriptRef.current];

      if (finalEntries.length === 0 && captureResult.audioBlob && captureResult.audioBlob.size > 1000) {
        const rawTranscript = await transcribeAudioFile(
          captureResult.audioBlob,
          'live-interview.webm'
        );
        finalEntries = parseRawTranscript(rawTranscript);
      }

      if (finalEntries.length === 0) {
        setLiveWarning('No speech was captured during the session, so no summary was created.');
        setIsFinalizing(false);
        return;
      }

      const saved = await finalizeAndIndexSession({
        transcriptEntries: finalEntries,
        durationSec: elapsedRef.current,
        source: 'live',
        title: sessionMetaRef.current.title,
        company: sessionMetaRef.current.company,
        role: sessionMetaRef.current.role,
        interviewStage: sessionMetaRef.current.interviewStage,
        audioBlob: captureResult.audioBlob ?? undefined,
        audioMimeType: captureResult.mimeType,
      });

      setLiveTranscript([]);
      setElapsedSec(0);
      elapsedRef.current = 0;
      setSelectedSessionId(saved.id);
      if (!isElectronDesktop) {
        setHeadlessMode(false);
        setActiveTab('sessions');
      }
      showToast('Session summarized and indexed into your local vault.');
    } catch (err) {
      setLiveError(
        err instanceof Error ? err.message : 'Failed to summarize interview session.'
      );
    } finally {
      setIsFinalizing(false);
    }
  }, [finalizeAndIndexSession, showToast]);

  // Upload recorded audio file in Sessions view
  const handleUploadAudio = useCallback(
    async (payload: {
      file: File;
      title: string;
      company: string;
      role: string;
      interviewStage: string;
    }) => {
      setUploadStatus({ active: true, step: 'Transcribing uploaded audio...', error: null });
      try {
        const rawTranscript = await transcribeAudioFile(payload.file, payload.file.name);
        const entries = parseRawTranscript(rawTranscript);
        const saved = await finalizeAndIndexSession({
          transcriptEntries: entries,
          durationSec: Math.max(60, entries.length * 12),
          source: 'upload',
          title: payload.title,
          company: payload.company,
          role: payload.role,
          interviewStage: payload.interviewStage,
          audioBlob: payload.file,
          audioMimeType: payload.file.type || 'audio/mpeg',
          onProgress: (step) => setUploadStatus((prev) => ({ ...prev, step })),
        });

        setUploadStatus({ active: false, step: '', error: null });
        setSelectedSessionId(saved.id);
        showToast('Audio transcribed, summarized, and indexed locally.');
      } catch (err) {
        setUploadStatus({
          active: false,
          step: '',
          error: err instanceof Error ? err.message : 'Failed to process audio file.',
        });
        throw err;
      }
    },
    [finalizeAndIndexSession, showToast]
  );

  // Import pasted transcript directly
  const handleImportTranscript = useCallback(
    async (payload: {
      transcriptText: string;
      title: string;
      company: string;
      role: string;
      interviewStage: string;
    }) => {
      setUploadStatus({
        active: true,
        step: 'Extracting insights from transcript...',
        error: null,
      });
      try {
        const entries = parseRawTranscript(payload.transcriptText);
        const saved = await finalizeAndIndexSession({
          transcriptEntries: entries,
          durationSec: Math.max(60, entries.length * 10),
          source: 'upload',
          title: payload.title,
          company: payload.company,
          role: payload.role,
          interviewStage: payload.interviewStage,
          onProgress: (step) => setUploadStatus((prev) => ({ ...prev, step })),
        });

        setUploadStatus({ active: false, step: '', error: null });
        setSelectedSessionId(saved.id);
        showToast('Transcript analyzed and indexed locally.');
      } catch (err) {
        setUploadStatus({
          active: false,
          step: '',
          error: err instanceof Error ? err.message : 'Failed to analyze transcript.',
        });
        throw err;
      }
    },
    [finalizeAndIndexSession, showToast]
  );

  // Multi-format Import Files directly into Knowledge Vault (PDF, TXT, MD, CSV, JSON, Images, Audio)
  const handleImportVaultFiles = useCallback(
    async (files: File[], onProgress: (statusText: string) => void) => {
      const newlyIndexed: KnowledgeChunk[] = [];
      let filesProcessed = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        onProgress(`Extracting ${file.name} (${i + 1}/${files.length})...`);
        const extracted = await extractDocumentToChunks(file);

        onProgress(`Embedding ${extracted.length} chunks from ${file.name}...`);
        let vectors: number[][] = [];
        try {
          vectors = await embedTexts(
            extracted.map((c) => `${c.title}\n${c.tags.join(' ')}\n${c.content}`)
          );
        } catch {
          vectors = extracted.map(() => []);
        }

        const now = Date.now();
        const fileChunks: KnowledgeChunk[] = extracted.map((item, idx) => ({
          id: createId('kb'),
          sourceType: item.sourceType,
          title: item.title,
          content: item.content,
          tags: item.tags,
          embedding: vectors[idx] ?? [],
          createdAt: now,
          updatedAt: now,
        }));

        await saveChunks(fileChunks);

        const uid = authUserRef.current?.uid;
        if (uid) {
          onProgress(`Saving ${fileChunks.length} memory chunks to Cloud Memory...`);
          await saveCloudMemoryChunksBatch(uid, fileChunks).catch(() => {});
        }

        newlyIndexed.push(...fileChunks);
        filesProcessed++;
      }

      if (newlyIndexed.length > 0) {
        setChunks((prev) => [...newlyIndexed, ...prev]);
        showToast(
          `Saved ${newlyIndexed.length} indexed memory ${
            newlyIndexed.length === 1 ? 'chunk' : 'chunks'
          } from ${filesProcessed} ${filesProcessed === 1 ? 'file' : 'files'}${
            authUserRef.current ? ' (Local + Cloud Memory)' : ''
          }.`
        );
      }

      return { filesProcessed, chunksAdded: newlyIndexed.length };
    },
    [showToast]
  );

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      const associatedChunkIds = chunksRef.current
        .filter((c) => c.sessionId === sessionId)
        .map((c) => c.id);
      await deleteSessionAndChunks(sessionId);

      const uid = authUserRef.current?.uid;
      if (uid) {
        await deleteCloudSessionAndChunks(uid, sessionId, associatedChunkIds).catch(() => {});
      }

      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      setChunks((prev) => prev.filter((c) => c.sessionId !== sessionId));
      showToast('Session and associated memory chunks deleted.');
    },
    [showToast]
  );

  const handlePromoteStarStory = useCallback(
    async (session: InterviewSession, story: StarStory) => {
      const content = [
        `Situation: ${story.situation}`,
        `Task: ${story.task}`,
        `Action: ${story.action}`,
        `Result: ${story.result}`,
      ].join('\n');

      let embedding: number[] = [];
      try {
        const [vec] = await embedTexts([`${story.title}\n${story.tags.join(' ')}\n${content}`]);
        embedding = vec ?? [];
      } catch {
        embedding = [];
      }

      const now = Date.now();
      const newChunk: KnowledgeChunk = {
        id: createId('kb'),
        sourceType: 'star_story',
        sessionId: session.id,
        sessionTitle: session.title,
        title: story.title,
        content,
        tags: story.tags,
        embedding,
        createdAt: now,
        updatedAt: now,
      };

      const updatedSession: InterviewSession = {
        ...session,
        starStories: session.starStories.map((st) =>
          st.id === story.id ? { ...st, promotedToVault: true } : st
        ),
      };

      await saveChunk(newChunk);
      await saveSession(updatedSession);
      const uid = authUserRef.current?.uid;
      if (uid) {
        await Promise.all([
          saveCloudMemoryChunk(uid, newChunk, false),
          saveCloudSession(uid, updatedSession, true),
        ]).catch(() => {});
      }
      setChunks((prev) => [newChunk, ...prev]);
      setSessions((prev) =>
        prev.map((s) => (s.id === session.id ? updatedSession : s))
      );
      showToast('STAR story indexed into Knowledge Vault.');
    },
    [showToast]
  );

  const handleSaveVaultNote = useCallback(
    async (payload: {
      id?: string;
      title: string;
      sourceType: KnowledgeSourceType;
      content: string;
      tags: string[];
    }) => {
      let embedding: number[] = [];
      try {
        const [vec] = await embedTexts([
          `${payload.title}\n${payload.tags.join(' ')}\n${payload.content}`,
        ]);
        embedding = vec ?? [];
      } catch {
        embedding = [];
      }

      const now = Date.now();
      const existing = payload.id ? chunksRef.current.find((c) => c.id === payload.id) : undefined;
      const record: KnowledgeChunk = {
        id: existing?.id ?? createId('kb'),
        sourceType: payload.sourceType,
        sessionId: existing?.sessionId,
        sessionTitle: existing?.sessionTitle,
        title: payload.title,
        content: payload.content,
        tags: payload.tags,
        embedding,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      await saveChunk(record);
      const uid = authUserRef.current?.uid;
      let cloudSyncError = false;
      if (uid) {
        await saveCloudMemoryChunk(uid, record, Boolean(existing)).catch((err) => {
          console.error('Cloud memory save failed:', err);
          cloudSyncError = true;
        });
      }
      setChunks((prev) =>
        existing
          ? prev.map((c) => (c.id === record.id ? record : c))
          : [record, ...prev]
      );
      if (cloudSyncError) {
        showToast('Saved locally, but cloud sync failed. Check connection.');
      } else {
        showToast(existing ? 'Memory entry updated and synced.' : 'Memory entry saved and embedded.');
      }
    },
    [showToast]
  );

  const handleDeleteChunk = useCallback(
    async (chunkId: string) => {
      await deleteChunk(chunkId);
      const uid = authUserRef.current?.uid;
      let cloudDeleteError = false;
      if (uid) {
        await deleteCloudMemoryChunk(uid, chunkId).catch((err) => {
          console.error('Cloud memory delete failed:', err);
          cloudDeleteError = true;
        });
      }
      setChunks((prev) => prev.filter((c) => c.id !== chunkId));
      showToast(
        cloudDeleteError
          ? 'Removed locally, but cloud delete failed. Check connection.'
          : 'Entry removed from memory vault.'
      );
    },
    [showToast]
  );

  const handleExportVault = useCallback(async () => {
    const bundle = await exportVaultData();
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `quietcue-vault-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Vault backup exported.');
  }, [showToast]);

  const handleImportVault = useCallback(
    async (file: File) => {
      const text = await file.text();
      const parsed = JSON.parse(text) as VaultExportBundle;
      const stats = await importVaultData(parsed);
      const [loadedSessions, loadedChunks, loadedPrefs] = await Promise.all([
        getAllSessions(),
        getAllChunks(),
        getPreferences(),
      ]);
      const uid = authUserRef.current?.uid;
      if (uid) {
        await saveCloudMemoryChunksBatch(uid, loadedChunks).catch(() => {});
        for (const sess of loadedSessions) {
          await saveCloudSession(uid, sess, false).catch(() => {});
        }
      }
      setSessions(loadedSessions);
      setChunks(loadedChunks);
      setPreferences(loadedPrefs);
      showToast(
        `Imported ${stats.sessionsImported} sessions and ${stats.chunksImported} memory entries.`
      );
    },
    [showToast]
  );

  const handleWipeVault = useCallback(async () => {
    const uid = authUserRef.current?.uid;
    let cloudWipeError = false;
    if (uid) {
      await wipeCloudUserMemory(
        uid,
        sessions.map((s) => s.id),
        chunksRef.current.map((c) => c.id)
      ).catch((err) => {
        console.error('Cloud memory wipe failed:', err);
        cloudWipeError = true;
      });
    }
    await wipeAllVaultData();
    setSessions([]);
    setChunks([]);
    setPreferences(DEFAULT_PREFERENCES);
    setSelectedSessionId(null);
    setCues([]);
    setLiveTranscript([]);
    showToast(
      cloudWipeError
        ? 'Local memory erased, but cloud wipe failed. Retry when online.'
        : 'All stored memory data permanently erased.'
    );
  }, [sessions, showToast]);

  const breadcrumbLabel = (() => {
    if (activeTab === 'studio') return 'Live Studio';
    if (activeTab === 'sessions') {
      const activeSess = sessions.find((s) => s.id === selectedSessionId);
      return activeSess ? `Sessions / ${activeSess.title}` : 'Sessions';
    }
    if (activeTab === 'vault') return 'Knowledge Vault';
    if (activeTab === 'guide') return 'How It Works';
    return 'Privacy & Discreet';
  })();

  const navItems: {
    id: ActiveNavTab;
    label: string;
    icon: typeof Radio;
    meta?: string;
  }[] = [
    {
      id: 'studio',
      label: 'Live Studio',
      icon: Radio,
      meta: isRecording ? formatDuration(elapsedSec) : undefined,
    },
    {
      id: 'sessions',
      label: 'Sessions',
      icon: FolderClock,
      meta: sessions.length > 0 ? String(sessions.length) : undefined,
    },
    {
      id: 'vault',
      label: 'Knowledge Vault',
      icon: BookOpen,
      meta: chunks.length > 0 ? String(chunks.length) : undefined,
    },
    {
      id: 'privacy',
      label: 'Privacy & Discreet',
      icon: Shield,
    },
    {
      id: 'guide',
      label: 'How It Works',
      icon: Compass,
    },
  ];

  const activeCue = cues[0] ?? null;
  const hasLatestSpeech = liveTranscript.length > 0 || interimText.trim().length > 4;

  const headlessProps = {
    isElectronDesktop,
    isRecording,
    isConnecting,
    isFinalizing,
    elapsedSec,
    hasTabAudio,
    interviewerSpeaking,
    interimText,
    hasLatestSpeech,
    autoDetectQuestions: preferences.autoDetectQuestions,
    onToggleAutoDetect: () =>
      updatePreferences({ autoDetectQuestions: !preferences.autoDetectQuestions }),
    activeCue,
    answerStyle: preferences.answerStyle,
    onAnswerStyleChange: (style: AnswerStyle) => updatePreferences({ answerStyle: style }),
    autoScrollSpeed: preferences.autoScrollSpeed,
    onAutoScrollSpeedChange: (speed: AutoScrollSpeed) =>
      updatePreferences({ autoScrollSpeed: speed }),
    teleprompterLarge: preferences.teleprompterLarge,
    onToggleTeleprompterLarge: () =>
      updatePreferences({ teleprompterLarge: !preferences.teleprompterLarge }),
    onStartRecording: handleStartRecording,
    onStopAndSummarize: handleStopAndSummarize,
    onAttachTabAudio: handleAttachTabAudio,
    onAnswerLatest: handleAnswerLatest,
    onAskQuestion: askQuestion,
    onAbortCue: abortCue,
    screenWatchActive,
    autoWatchScreen,
    isInspectingScreen,
    onToggleScreenWatch: handleToggleScreenWatch,
    onToggleAutoWatchScreen: handleToggleAutoWatchScreen,
    onSnapAndAnswerScreen: handleSnapAndAnswerScreen,
  };

  if (headlessMode) {
    return (
      <div className="h-screen w-screen overflow-hidden bg-[#0B0F17]">
        <HeadlessOverlayContent
          {...headlessProps}
          variant="in_app"
          onTriggerCamouflage={() => setCamouflageActive(true)}
          onExit={() => {
            void exitStealthOverlay();
          }}
        />
        {camouflageActive && (
          <CamouflageOverlay
            title={preferences.camouflageTitle}
            body={preferences.camouflageBody}
            onTitleChange={(camouflageTitle) => updatePreferences({ camouflageTitle })}
            onBodyChange={(camouflageBody) => updatePreferences({ camouflageBody })}
            onExit={() => setCamouflageActive(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#0B0F17] text-[#F1F5F9] flex">
      {/* Left Sidebar Navigation (240px) */}
      <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-white/[0.08] bg-[#0E131D]">
          {/* Brand Header */}
          <div className="h-14 px-5 flex items-center border-b border-white/[0.08]">
            <button
              type="button"
              onClick={() => setActiveTab('studio')}
              className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <rect width="24" height="24" rx="6" fill="#172033" />
                <rect x="5" y="9" width="2.5" height="6" rx="1.25" fill="#3B82F6" />
                <rect x="10.75" y="5.5" width="2.5" height="13" rx="1.25" fill="#F1F5F9" />
                <rect x="16.5" y="8" width="2.5" height="8" rx="1.25" fill="#60A5FA" />
              </svg>
              <span className="font-display text-[15px] font-bold tracking-tight text-[#F8FAFC]">
                QuietCue
              </span>
            </button>
          </div>

          {/* Primary Navigation */}
          <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Workspace navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    if (item.id !== 'sessions') setSelectedSessionId(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#172033] text-[#F8FAFC]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.03]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[#60A5FA]' : 'text-[#64748B]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.meta && (
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        item.id === 'studio' && isRecording
                          ? 'text-[#EF4444]'
                          : 'text-[#64748B]'
                      }`}
                    >
                      {item.meta}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Persistent Cloud Memory Account & Hotkey Footer */}
          <div className="border-t border-white/[0.08] px-3.5 py-3 space-y-3">
            {authUser ? (
              <div className="rounded-lg border border-white/[0.08] bg-[#111827] px-3 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-[#E2E8F0] truncate">
                    <Cloud className="h-3.5 w-3.5 text-[#60A5FA] shrink-0" />
                    <span className="truncate">{authUser.displayName || authUser.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleGoogleSignOut}
                    title="Sign out of Cloud Memory"
                    className="text-[#94A3B8] hover:text-white shrink-0"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-[11px] text-[#94A3B8]">
                  {cloudSyncState === 'syncing'
                    ? 'Syncing Cloud Memory...'
                    : cloudSyncState === 'error'
                      ? 'Sync paused · Saved locally'
                      : 'Cloud Memory synced'}
                </p>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-[#3B82F6]/35 bg-[#3B82F6]/10 px-3 py-2 text-xs font-medium text-[#93C5FD] hover:bg-[#3B82F6]/20 transition-colors whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0" />
                Sign In for Cloud Memory
              </button>
            )}

            <div className="space-y-1.5 px-0.5 text-xs text-[#94A3B8]">
              <div className="flex items-center justify-between">
                <span>See screen</span>
                <span className="font-mono text-[#CBD5E1]">Alt + S</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Answer latest</span>
                <span className="font-mono text-[#CBD5E1]">Alt + A</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Quick hide</span>
                <span className="font-mono text-[#CBD5E1]">⌘⇧H / Esc×2</span>
              </div>
            </div>
          </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Top Bar Contract: Breadcrumb on left, at most 2 single-line controls on right */}
        <header
          style={
            isElectronDesktop
              ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
              : undefined
          }
          className={`h-12 shrink-0 border-b border-white/[0.08] bg-[#0B0F17] px-5 flex items-center justify-between gap-6 ${
            isElectronDesktop ? 'pr-36' : ''
          }`}
        >
          <div
            style={
              isElectronDesktop
                ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
                : undefined
            }
            className="flex items-center gap-4 min-w-0"
          >
            <div className="flex md:hidden items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    aria-label={item.label}
                    className={`p-2 rounded-md ${
                      activeTab === item.id
                        ? 'bg-[#172033] text-[#60A5FA]'
                        : 'text-[#94A3B8]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-xs text-[#94A3B8] truncate">
              <span className="font-medium text-[#E2E8F0] truncate">
                {breadcrumbLabel}
              </span>
              {isRecording && activeTab !== 'studio' && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setActiveTab('studio')}
                    className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#EF4444] hover:underline whitespace-nowrap shrink-0"
                  >
                    <span className="h-2 w-2 rounded-full bg-[#DC2626]" />
                    Recording {formatDuration(elapsedSec)}
                  </button>
                </>
              )}
            </div>
          </div>

          <div
            style={
              isElectronDesktop
                ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
                : undefined
            }
            className="flex items-center gap-2.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => setApiKeyModalOpen(true)}
              title={
                geminiConfig?.configured
                  ? `Gemini API Key active (${geminiConfig.maskedKey ?? 'Configured'})`
                  : 'Configure Gemini API Key'
              }
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                geminiConfig?.configured
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              <KeyRound className="h-3 w-3" />
              <span>{geminiConfig?.configured ? 'API Key Ready' : 'Add API Key'}</span>
            </button>
            <button
              type="button"
              onClick={() => setCamouflageActive(true)}
              title="Instant camouflage (Ctrl/Cmd + Shift + H or Esc twice)"
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111827] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:text-white hover:border-white/[0.2] transition-colors whitespace-nowrap shrink-0"
            >
              <EyeOff className="h-3.5 w-3.5" />
              Camouflage
            </button>

            {activeTab !== 'studio' && (
              <button
                type="button"
                onClick={() => setActiveTab('studio')}
                className="flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
              >
                <Mic className="h-3.5 w-3.5" />
                {isRecording ? 'Return to Live' : 'New Live Session'}
              </button>
            )}
          </div>
        </header>

        {/* Active View Viewport */}
        <main className="flex-1 min-h-0 overflow-hidden">
          {isBooting ? (
            <div className="p-6 space-y-4 max-w-4xl">
              <div className="h-8 w-64 rounded bg-white/[0.06] animate-pulse" />
              <div className="h-36 w-full rounded-xl bg-white/[0.04] animate-pulse" />
              <div className="h-36 w-full rounded-xl bg-white/[0.04] animate-pulse" />
            </div>
          ) : activeTab === 'studio' ? (
            <LiveStudio
              isRecording={isRecording}
              isConnecting={isConnecting}
              isFinalizing={isFinalizing}
              elapsedSec={elapsedSec}
              analyser={analyser}
              hasTabAudio={hasTabAudio}
              tabAudioStatus={tabAudioStatus}
              interviewerSpeaking={interviewerSpeaking}
              audioLevels={audioLevels}
              audioDevices={audioDevices}
              selectedDeviceId={selectedDeviceId}
              onSelectDeviceId={setSelectedDeviceId}
              captureMode={preferences.defaultAudioMode}
              onCaptureModeChange={(mode: AudioCaptureMode) =>
                updatePreferences({ defaultAudioMode: mode })
              }
              onAttachTabAudio={handleAttachTabAudio}
              sessionMeta={sessionMeta}
              onSessionMetaChange={(patch) => {
                setSessionMeta((prev) => ({ ...prev, ...patch }));
                if (patch.company !== undefined || patch.role !== undefined) {
                  updatePreferences({
                    ...(patch.company !== undefined ? { targetCompany: patch.company } : {}),
                    ...(patch.role !== undefined ? { targetRole: patch.role } : {}),
                  });
                }
              }}
              transcript={liveTranscript}
              interimText={interimText}
              warningMessage={liveWarning}
              errorMessage={liveError}
              autoDetectQuestions={preferences.autoDetectQuestions}
              onToggleAutoDetect={() =>
                updatePreferences({ autoDetectQuestions: !preferences.autoDetectQuestions })
              }
              onStartRecording={handleStartRecording}
              onStopAndSummarize={handleStopAndSummarize}
              onToggleSpeaker={handleToggleSpeaker}
              onAddManualTranscript={(speaker, text) =>
                appendTranscriptLine(speaker, text, true, speaker === 'Interviewer')
              }
              onAnswerLatest={handleAnswerLatest}
              cues={cues}
              answerStyle={preferences.answerStyle}
              onAnswerStyleChange={(style) => updatePreferences({ answerStyle: style })}
              autoScrollSpeed={preferences.autoScrollSpeed}
              onAutoScrollSpeedChange={(speed: AutoScrollSpeed) =>
                updatePreferences({ autoScrollSpeed: speed })
              }
              teleprompterLarge={preferences.teleprompterLarge}
              onToggleTeleprompterLarge={() =>
                updatePreferences({ teleprompterLarge: !preferences.teleprompterLarge })
              }
              onAskQuestion={askQuestion}
              onAbortCue={abortCue}
              vaultChunkCount={chunks.length}
              isPipOpen={pip.isOpen}
              pipError={pip.pipError}
              onToggleFloatingOverlay={handleToggleFloatingOverlay}
              onClearPipError={pip.clearError}
              onEnterHeadlessMode={() => {
                void enterStealthOverlay();
              }}
              onOpenVault={() => setActiveTab('vault')}
              onOpenPrivacyDesktop={() => setActiveTab('privacy')}
              screenWatchActive={screenWatchActive}
              screenSourceLabel={screenSourceLabel}
              autoWatchScreen={autoWatchScreen}
              isInspectingScreen={isInspectingScreen}
              screenError={screenError}
              onToggleScreenWatch={handleToggleScreenWatch}
              onToggleAutoWatchScreen={handleToggleAutoWatchScreen}
              onSnapAndAnswerScreen={handleSnapAndAnswerScreen}
              onClearScreenError={() => setScreenError(null)}
            />
          ) : activeTab === 'sessions' ? (
            <SessionsView
              sessions={sessions}
              selectedSessionId={selectedSessionId}
              onSelectSession={setSelectedSessionId}
              onUploadAudio={handleUploadAudio}
              onImportTranscript={handleImportTranscript}
              onDeleteSession={handleDeleteSession}
              onPromoteStarStory={handlePromoteStarStory}
              onStartNewLive={() => setActiveTab('studio')}
              uploadStatus={uploadStatus}
              onClearUploadError={() =>
                setUploadStatus((prev) => ({ ...prev, error: null }))
              }
            />
          ) : activeTab === 'vault' ? (
            <KnowledgeVaultView
              chunks={chunks}
              onSaveNote={handleSaveVaultNote}
              onImportFiles={handleImportVaultFiles}
              onDeleteChunk={handleDeleteChunk}
              onOpenSession={(sessionId) => {
                setSelectedSessionId(sessionId);
                setActiveTab('sessions');
              }}
            />
          ) : activeTab === 'guide' ? (
            <HowItWorksView
              geminiConfigured={Boolean(geminiConfig?.configured)}
              isElectronDesktop={isElectronDesktop}
              chunkCount={chunks.length}
              onOpenStudio={() => setActiveTab('studio')}
              onOpenVault={() => setActiveTab('vault')}
              onOpenPrivacy={() => setActiveTab('privacy')}
            />
          ) : (
            <PrivacySettingsView
              preferences={preferences}
              sessionCount={sessions.length}
              chunkCount={chunks.length}
              geminiConfig={geminiConfig}
              onGeminiConfigChange={setGeminiConfig}
              onUpdatePreferences={updatePreferences}
              onTriggerCamouflage={() => setCamouflageActive(true)}
              onLaunchFloatingOverlay={handleToggleFloatingOverlay}
              onExportVault={handleExportVault}
              onImportVault={handleImportVault}
              onWipeVault={handleWipeVault}
            />
          )}
        </main>
      </div>

      {/* Document Picture-in-Picture Always-On-Top Floating Headless Window Portal */}
      {pip.isOpen &&
        pip.pipContainer &&
        createPortal(
          <HeadlessOverlayContent
            {...headlessProps}
            variant="pip"
            onExit={pip.closePiP}
          />,
          pip.pipContainer
        )}

      {/* Instantaneous Camouflage Overlay (audio/WS keeps running underneath) */}
      {camouflageActive && (
        <CamouflageOverlay
          title={preferences.camouflageTitle}
          body={preferences.camouflageBody}
          onTitleChange={(camouflageTitle) => updatePreferences({ camouflageTitle })}
          onBodyChange={(camouflageBody) => updatePreferences({ camouflageBody })}
          onExit={() => setCamouflageActive(false)}
        />
      )}

      {/* Manual Gemini API Key Setup Modal */}
      {apiKeyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-white/10 bg-[#101622] p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#F8FAFC]">
                    Gemini API Key Integration
                  </h3>
                  <p className="text-xs text-[#94A3B8]">
                    {geminiConfig?.configured
                      ? `Currently active: ${geminiConfig.maskedKey}`
                      : 'Enter your Gemini API key to activate AI features.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setApiKeyModalOpen(false)}
                aria-label="Close API key modal"
                className="rounded-md p-1 text-[#64748B] hover:bg-white/5 hover:text-[#E2E8F0]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleQuickSaveApiKey} className="space-y-3">
              <input
                type="password"
                autoFocus
                value={quickKeyInput}
                onChange={(e) => setQuickKeyInput(e.target.value)}
                placeholder="Paste your Gemini API key (e.g. AIza... or AQ....)"
                className="w-full rounded-lg border border-white/10 bg-[#0B0F17] px-3.5 py-2.5 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:border-emerald-400/60 focus:outline-none"
              />
              {quickKeyError && (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {quickKeyError}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setApiKeyModalOpen(false);
                    setActiveTab('privacy');
                  }}
                  className="rounded-lg border border-white/10 px-3 py-2 text-xs text-[#94A3B8] hover:bg-white/5 hover:text-[#E2E8F0]"
                >
                  Open Settings
                </button>
                <button
                  type="submit"
                  disabled={quickKeySaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#04120E]"
                >
                  <Check className="h-3.5 w-3.5" />
                  {quickKeySaving ? 'Verifying...' : 'Save & Activate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Subtle Completion Toast */}
      {toast && !camouflageActive && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 rounded-lg border border-white/[0.12] bg-[#172033] px-4 py-2.5 text-xs text-[#F1F5F9] shadow-lg"
        >
          <Check className="h-3.5 w-3.5 text-[#16A34A] shrink-0" />
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-[#94A3B8] hover:text-white ml-1"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
