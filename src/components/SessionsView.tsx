import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkPlus,
  Check,
  Download,
  FileAudio,
  FileText,
  Loader2,
  Mic,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { InterviewSession, StarStory } from '../types';
import { formatDuration, formatRelativeDate } from '../services/ragEngine';

interface SessionsViewProps {
  sessions: InterviewSession[];
  selectedSessionId: string | null;
  onSelectSession: (id: string | null) => void;
  onUploadAudio: (payload: {
    file: File;
    title: string;
    company: string;
    role: string;
    interviewStage: string;
  }) => Promise<void>;
  onImportTranscript: (payload: {
    transcriptText: string;
    title: string;
    company: string;
    role: string;
    interviewStage: string;
  }) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onPromoteStarStory: (session: InterviewSession, story: StarStory) => Promise<void>;
  onStartNewLive: () => void;
  uploadStatus: {
    active: boolean;
    step: string;
    error: string | null;
  };
  onClearUploadError: () => void;
}

type DetailTab = 'insights' | 'stories' | 'qa' | 'transcript';

export function SessionsView({
  sessions,
  selectedSessionId,
  onSelectSession,
  onUploadAudio,
  onImportTranscript,
  onDeleteSession,
  onPromoteStarStory,
  onStartNewLive,
  uploadStatus,
  onClearUploadError,
}: SessionsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'live' | 'upload'>('all');
  const [detailTab, setDetailTab] = useState<DetailTab>('insights');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<'audio' | 'transcript'>('audio');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedTranscript, setPastedTranscript] = useState('');
  const [metaTitle, setMetaTitle] = useState('');
  const [metaCompany, setMetaCompany] = useState('');
  const [metaRole, setMetaRole] = useState('');
  const [metaStage, setMetaStage] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [promotingStoryId, setPromotingStoryId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? null,
    [sessions, selectedSessionId]
  );

  // Create safe object URL for local audio playback
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!selectedSession?.audioBlob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedSession.audioBlob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedSession?.id, selectedSession?.audioBlob]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (sourceFilter !== 'all' && s.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.company.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [sessions, searchQuery, sourceFilter]);

  const resetImportForm = () => {
    setSelectedFile(null);
    setPastedTranscript('');
    setMetaTitle('');
    setMetaCompany('');
    setMetaRole('');
    setMetaStage('');
    onClearUploadError();
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (importMode === 'audio') {
      if (!selectedFile) return;
      await onUploadAudio({
        file: selectedFile,
        title: metaTitle.trim(),
        company: metaCompany.trim(),
        role: metaRole.trim(),
        interviewStage: metaStage.trim(),
      });
    } else {
      if (pastedTranscript.trim().length < 20) return;
      await onImportTranscript({
        transcriptText: pastedTranscript.trim(),
        title: metaTitle.trim(),
        company: metaCompany.trim(),
        role: metaRole.trim(),
        interviewStage: metaStage.trim(),
      });
    }
    resetImportForm();
    setImportModalOpen(false);
  };

  const handleExportMarkdown = (session: InterviewSession) => {
    const lines: string[] = [
      `# ${session.title}`,
      '',
      `- **Company:** ${session.company || 'Not specified'}`,
      `- **Role:** ${session.role || 'Not specified'}`,
      `- **Stage:** ${session.interviewStage || 'Not specified'}`,
      `- **Date:** ${formatRelativeDate(session.createdAt)}`,
      `- **Duration:** ${formatDuration(session.durationSec)}`,
      '',
      '## Executive Summary',
      session.summary || 'No summary generated.',
      '',
      '## Key Insights',
      ...session.keyInsights.map((i) => `- **${i.category}:** ${i.text}`),
      '',
      '## Extracted STAR Stories',
      ...session.starStories.flatMap((st) => [
        `### ${st.title}`,
        `- **Situation:** ${st.situation}`,
        `- **Task:** ${st.task}`,
        `- **Action:** ${st.action}`,
        `- **Result:** ${st.result}`,
        '',
      ]),
      '## Questions & Coaching Tips',
      ...session.qaPairs.flatMap((qa) => [
        `### ${qa.question}`,
        `- **Answer Summary:** ${qa.candidateAnswer}`,
        `- **Refinement Tip:** ${qa.followUpTip}`,
        '',
      ]),
      '## Follow-Up Actions',
      ...session.followUpActions.map((a) => `- [ ] ${a}`),
      '',
      '## Transcript',
      ...session.transcript.map(
        (t) => `[${formatDuration(t.timestampSec)}] **${t.speaker}:** ${t.text}`
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${session.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'interview'}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handlePromoteStory = async (session: InterviewSession, story: StarStory) => {
    setPromotingStoryId(story.id);
    try {
      await onPromoteStarStory(session, story);
    } finally {
      setPromotingStoryId(null);
    }
  };

  // Detail View
  if (selectedSession) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Session Detail Header */}
        <div className="border-b border-white/[0.08] bg-[#111827] px-6 py-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteId(null);
                  onSelectSession(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-white transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Sessions
              </button>
              <h1 className="text-xl font-semibold text-[#F8FAFC] tracking-tight">
                {selectedSession.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                {selectedSession.company && <span>{selectedSession.company}</span>}
                {selectedSession.company && selectedSession.role && (
                  <span aria-hidden="true">·</span>
                )}
                {selectedSession.role && <span>{selectedSession.role}</span>}
                {selectedSession.interviewStage && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{selectedSession.interviewStage}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatDuration(selectedSession.durationSec)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatRelativeDate(selectedSession.createdAt)}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {selectedSession.source === 'live' ? 'Live Recording' : 'Imported'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => handleExportMarkdown(selectedSession)}
                className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#172033] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                Export Markdown
              </button>

              {confirmDeleteId === selectedSession.id ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await onDeleteSession(selectedSession.id);
                      setConfirmDeleteId(null);
                      onSelectSession(null);
                    }}
                    className="rounded-lg bg-[#DC2626] px-3 py-2 text-xs font-semibold text-white hover:bg-[#B91C1C] whitespace-nowrap shrink-0"
                  >
                    Confirm Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="rounded-lg border border-white/[0.1] px-2.5 py-2 text-xs text-[#94A3B8] hover:text-white whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(selectedSession.id)}
                  className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0F17] px-3 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#FCA5A5] hover:border-[#DC2626]/40 transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              )}
            </div>
          </div>

          {/* Local Audio Player (if audio was captured or uploaded locally) */}
          {audioUrl && (
            <div className="mt-4 pt-4 border-t border-white/[0.06] flex flex-wrap items-center gap-4">
              <span className="text-xs text-[#94A3B8] whitespace-nowrap">
                Local Device Audio
              </span>
              <audio
                controls
                src={audioUrl}
                className="h-8 flex-1 max-w-md accent-[#3B82F6]"
              />
            </div>
          )}

          {/* Detail Navigation Tabs */}
          <div className="mt-5 flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.08] w-fit">
            {(
              [
                ['insights', 'Summary & Insights'],
                ['stories', `STAR Stories (${selectedSession.starStories.length})`],
                ['qa', `Questions (${selectedSession.qaPairs.length})`],
                ['transcript', `Transcript (${selectedSession.transcript.length})`],
              ] as [DetailTab, string][]
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setDetailTab(tabId)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  detailTab === tabId
                    ? 'bg-[#172033] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Detail Tab Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="max-w-4xl space-y-8">
            {detailTab === 'insights' && (
              <>
                <section className="space-y-2.5">
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">Executive Summary</h2>
                  <p className="text-sm text-[#CBD5E1] leading-relaxed">
                    {selectedSession.summary || 'No summary extracted for this session.'}
                  </p>
                  {selectedSession.tags.length > 0 && (
                    <div className="pt-1 text-xs text-[#94A3B8]">
                      Topics: {selectedSession.tags.join(' · ')}
                    </div>
                  )}
                </section>

                <section className="pt-6 border-t border-white/[0.08] space-y-3">
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">
                    Extracted Interview Insights
                  </h2>
                  {selectedSession.keyInsights.length === 0 ? (
                    <p className="text-xs text-[#64748B]">No specific insights extracted.</p>
                  ) : (
                    <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#111827]">
                      {selectedSession.keyInsights.map((insight, idx) => (
                        <div key={idx} className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-baseline gap-1.5 sm:gap-4">
                          <span className="text-xs font-medium text-[#60A5FA] sm:w-28 shrink-0">
                            {insight.category}
                          </span>
                          <p className="text-sm text-[#E2E8F0] leading-relaxed flex-1">
                            {insight.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {selectedSession.followUpActions.length > 0 && (
                  <section className="pt-6 border-t border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-[#F1F5F9]">
                      Recommended Follow-Up Actions
                    </h2>
                    <ul className="space-y-2">
                      {selectedSession.followUpActions.map((action, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2.5 text-sm text-[#CBD5E1]"
                        >
                          <span className="font-mono text-xs text-[#64748B] mt-0.5 tabular-nums">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          <span>{action}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}

            {detailTab === 'stories' && (
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[#F1F5F9]">
                    Reusable STAR Stories
                  </h2>
                  <span className="text-xs text-[#94A3B8]">
                    Indexed automatically for live interview recall
                  </span>
                </div>

                {selectedSession.starStories.length === 0 ? (
                  <div className="rounded-lg border border-white/[0.08] bg-[#111827] p-6 text-sm text-[#94A3B8]">
                    No concrete behavioral STAR stories were detected in this recording.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {selectedSession.starStories.map((story) => (
                      <div
                        key={story.id}
                        className="rounded-xl border border-white/[0.08] bg-[#111827] p-5 space-y-4"
                      >
                        <div className="flex items-start justify-between gap-4 pb-3 border-b border-white/[0.06]">
                          <div className="space-y-1">
                            <h3 className="text-base font-semibold text-[#F8FAFC]">
                              {story.title}
                            </h3>
                            {story.tags.length > 0 && (
                              <p className="text-xs text-[#94A3B8]">
                                {story.tags.join(' · ')}
                              </p>
                            )}
                          </div>

                          {story.promotedToVault ? (
                            <span className="inline-flex items-center gap-1 text-xs text-[#16A34A] font-medium whitespace-nowrap shrink-0">
                              <Check className="h-3.5 w-3.5" />
                              In Vault
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={promotingStoryId === story.id}
                              onClick={() => handlePromoteStory(selectedSession, story)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-1.5 text-xs font-medium text-[#E2E8F0] hover:bg-[#172033] transition-colors whitespace-nowrap shrink-0"
                            >
                              {promotingStoryId === story.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <BookmarkPlus className="h-3.5 w-3.5 text-[#60A5FA]" />
                              )}
                              Save to Vault
                            </button>
                          )}
                        </div>

                        <dl className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                          <div className="space-y-1">
                            <dt className="text-xs font-medium text-[#94A3B8]">Situation</dt>
                            <dd className="text-[#E2E8F0] leading-relaxed">{story.situation}</dd>
                          </div>
                          <div className="space-y-1">
                            <dt className="text-xs font-medium text-[#94A3B8]">Task</dt>
                            <dd className="text-[#E2E8F0] leading-relaxed">{story.task}</dd>
                          </div>
                          <div className="space-y-1">
                            <dt className="text-xs font-medium text-[#94A3B8]">Action</dt>
                            <dd className="text-[#E2E8F0] leading-relaxed">{story.action}</dd>
                          </div>
                          <div className="space-y-1">
                            <dt className="text-xs font-medium text-[#94A3B8]">Result</dt>
                            <dd className="text-[#E2E8F0] leading-relaxed">{story.result}</dd>
                          </div>
                        </dl>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {detailTab === 'qa' && (
              <section className="space-y-4">
                <h2 className="text-sm font-semibold text-[#F1F5F9]">
                  Interviewer Questions &amp; Refinement Tips
                </h2>

                {selectedSession.qaPairs.length === 0 ? (
                  <div className="rounded-lg border border-white/[0.08] bg-[#111827] p-6 text-sm text-[#94A3B8]">
                    No distinct Q&amp;A exchanges were identified in this transcript.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {selectedSession.qaPairs.map((qa) => (
                      <div
                        key={qa.id}
                        className="rounded-xl border border-white/[0.08] bg-[#111827] p-5 space-y-3"
                      >
                        <h3 className="text-sm font-semibold text-[#F8FAFC] leading-snug">
                          {qa.question}
                        </h3>
                        <p className="text-sm text-[#CBD5E1] leading-relaxed">
                          {qa.candidateAnswer}
                        </p>
                        {qa.followUpTip && (
                          <div className="pt-3 border-t border-white/[0.06] text-xs text-[#93C5FD]">
                            <span className="font-semibold">Next-round tip: </span>
                            {qa.followUpTip}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {detailTab === 'transcript' && (
              <section className="space-y-3">
                <h2 className="text-sm font-semibold text-[#F1F5F9]">Full Transcript</h2>
                {selectedSession.transcript.length === 0 ? (
                  <p className="text-sm text-[#94A3B8]">No transcript entries recorded.</p>
                ) : (
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#111827]">
                    {selectedSession.transcript.map((entry) => (
                      <div key={entry.id} className="px-4 py-3 space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`font-medium ${
                              entry.speaker === 'Interviewer'
                                ? 'text-[#93C5FD]'
                                : 'text-[#CBD5E1]'
                            }`}
                          >
                            {entry.speaker}
                          </span>
                          <span aria-hidden="true" className="text-[#475569]">·</span>
                          <span className="font-mono tabular-nums text-[#64748B]">
                            {formatDuration(entry.timestampSec)}
                          </span>
                        </div>
                        <p className="text-sm text-[#E2E8F0] leading-relaxed">{entry.text}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Sessions Library List View
  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Toolbar */}
      <div className="border-b border-white/[0.08] bg-[#111827] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter sessions by title, company, topic, or summary..."
              className="w-full rounded-lg border border-white/[0.08] bg-[#0B0F17] pl-9 pr-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.08]">
            {(
              [
                ['all', 'All'],
                ['live', 'Live'],
                ['upload', 'Imported'],
              ] as ['all' | 'live' | 'upload', string][]
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setSourceFilter(val)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sourceFilter === val
                    ? 'bg-[#172033] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onClearUploadError();
            setImportModalOpen(true);
          }}
          className="flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
        >
          <Upload className="h-3.5 w-3.5" />
          Import Recording or Transcript
        </button>
      </div>

      {/* Processing Banner */}
      {uploadStatus.active && (
        <div className="border-b border-[#3B82F6]/30 bg-[#3B82F6]/10 px-6 py-3 flex items-center gap-2.5 text-xs text-[#93C5FD]">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>{uploadStatus.step}</span>
        </div>
      )}

      {/* Sessions Table / List */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        {filteredSessions.length === 0 ? (
          <div className="max-w-lg mx-auto py-16 text-center space-y-4">
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              {sessions.length === 0
                ? 'No interview sessions recorded yet'
                : 'No sessions match your filter'}
            </h2>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {sessions.length === 0
                ? 'Start a live studio recording or upload an existing MP3, WAV, WebM, or M4A recording to automatically transcribe, extract STAR stories, and index insights locally.'
                : 'Try clearing your search filter or switching between Live and Imported recordings.'}
            </p>
            {sessions.length === 0 && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onStartNewLive}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap"
                >
                  <Mic className="h-3.5 w-3.5" />
                  Start Live Session
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111827] px-4 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#172033] transition-colors whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload Audio File
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-[#111827] divide-y divide-white/[0.06]">
            {filteredSessions.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => {
                  setDetailTab('insights');
                  onSelectSession(session.id);
                }}
                className="w-full text-left px-5 py-4 hover:bg-white/[0.025] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2.5">
                    <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
                      {session.title}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                    {session.company && <span>{session.company}</span>}
                    {session.company && <span aria-hidden="true">·</span>}
                    {session.interviewStage && (
                      <>
                        <span>{session.interviewStage}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>{session.source === 'live' ? 'Live' : 'Imported'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {session.starStories.length} STAR · {session.qaPairs.length} Q&amp;A
                    </span>
                  </div>
                  {session.summary && (
                    <p className="text-xs text-[#94A3B8] line-clamp-1 pt-0.5 max-w-2xl">
                      {session.summary}
                    </p>
                  )}
                </div>

                <div className="flex sm:flex-col items-center sm:items-end gap-2 sm:gap-1 shrink-0 font-mono text-xs tabular-nums text-[#94A3B8]">
                  <span className="text-[#CBD5E1]">{formatDuration(session.durationSec)}</span>
                  <span>{formatRelativeDate(session.createdAt)}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Upload Audio / Import Transcript Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-label="Import interview recording or transcript"
        >
          <div className="w-full max-w-xl rounded-xl border border-white/[0.1] bg-[#111827] overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <h2 className="text-base font-semibold text-[#F8FAFC]">
                Import Past Interview
              </h2>
              <button
                type="button"
                disabled={uploadStatus.active}
                onClick={() => {
                  resetImportForm();
                  setImportModalOpen(false);
                }}
                className="text-[#94A3B8] hover:text-white disabled:opacity-40"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleImportSubmit} className="p-6 space-y-5">
              {/* Mode Switch */}
              <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.08] w-fit">
                <button
                  type="button"
                  onClick={() => setImportMode('audio')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    importMode === 'audio'
                      ? 'bg-[#172033] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <FileAudio className="h-3.5 w-3.5" />
                  Audio File (MP3 / WAV / WebM / M4A)
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('transcript')}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    importMode === 'transcript'
                      ? 'bg-[#172033] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Paste Transcript
                </button>
              </div>

              {importMode === 'audio' ? (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="cursor-pointer rounded-lg border border-dashed border-white/[0.18] bg-[#0B0F17] px-6 py-8 text-center hover:border-[#3B82F6]/60 transition-colors"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.webm,.mp3,.wav,.m4a,.ogg"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      setSelectedFile(file);
                      if (file && !metaTitle) {
                        setMetaTitle(file.name.replace(/\.[^.]+$/, ''));
                      }
                    }}
                  />
                  <FileAudio className="h-6 w-6 text-[#60A5FA] mx-auto mb-2.5" />
                  {selectedFile ? (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-[#F1F5F9]">{selectedFile.name}</p>
                      <p className="text-xs font-mono tabular-nums text-[#94A3B8]">
                        {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · Click to change file
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-[#E2E8F0]">
                        Select an interview recording to transcribe
                      </p>
                      <p className="text-xs text-[#94A3B8]">
                        Supports MP3, WAV, WebM, OGG, or M4A up to 30 MB · Saved locally only
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <textarea
                  rows={6}
                  value={pastedTranscript}
                  onChange={(e) => setPastedTranscript(e.target.value)}
                  placeholder="Paste interview transcript here (e.g., Interviewer: Tell me about a system outage you led...)"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none leading-relaxed"
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  placeholder="Session title (optional — auto-generated)"
                  className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                />
                <input
                  type="text"
                  value={metaCompany}
                  onChange={(e) => setMetaCompany(e.target.value)}
                  placeholder="Company"
                  className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                />
                <input
                  type="text"
                  value={metaRole}
                  onChange={(e) => setMetaRole(e.target.value)}
                  placeholder="Role"
                  className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                />
                <input
                  type="text"
                  value={metaStage}
                  onChange={(e) => setMetaStage(e.target.value)}
                  placeholder="Stage (e.g., Behavioral, System Design)"
                  className="rounded-md border border-white/[0.08] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {uploadStatus.error && (
                <div className="flex items-center gap-2 rounded-md border border-[#DC2626]/35 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{uploadStatus.error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  disabled={uploadStatus.active}
                  onClick={() => {
                    resetImportForm();
                    setImportModalOpen(false);
                  }}
                  className="rounded-lg border border-white/[0.1] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    uploadStatus.active ||
                    (importMode === 'audio' ? !selectedFile : pastedTranscript.trim().length < 20)
                  }
                  className="flex items-center gap-2 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  {uploadStatus.active ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {uploadStatus.step}
                    </>
                  ) : (
                    'Transcribe & Index'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
