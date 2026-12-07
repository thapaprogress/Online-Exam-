import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  FileText,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { KnowledgeChunk, KnowledgeSourceType, RetrievedChunk } from '../types';
import { formatRelativeDate, searchKnowledgeVault } from '../services/ragEngine';
import { embedTexts } from '../services/api';

interface KnowledgeVaultViewProps {
  chunks: KnowledgeChunk[];
  onSaveNote: (payload: {
    id?: string;
    title: string;
    sourceType: KnowledgeSourceType;
    content: string;
    tags: string[];
  }) => Promise<void>;
  onImportFiles: (
    files: File[],
    onProgress: (statusText: string) => void
  ) => Promise<{ filesProcessed: number; chunksAdded: number }>;
  onDeleteChunk: (id: string) => Promise<void>;
  onOpenSession: (sessionId: string) => void;
}

export function KnowledgeVaultView({
  chunks,
  onSaveNote,
  onImportFiles,
  onDeleteChunk,
  onOpenSession,
}: KnowledgeVaultViewProps) {
  const [searchInput, setSearchInput] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | KnowledgeSourceType>('all');
  const [semanticResults, setSemanticResults] = useState<RetrievedChunk[] | null>(null);
  const [isSearchingSemantic, setIsSearchingSemantic] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteSourceType, setNoteSourceType] = useState<KnowledgeSourceType>('prep_note');
  const [noteContent, setNoteContent] = useState('');
  const [noteTags, setNoteTags] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Import Files modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openCreateDrawer = (presetType: KnowledgeSourceType = 'prep_note') => {
    setEditingId(undefined);
    setNoteTitle('');
    setNoteSourceType(presetType);
    setNoteContent('');
    setNoteTags('');
    setSaveError(null);
    setDrawerOpen(true);
  };

  const openEditDrawer = (chunk: KnowledgeChunk) => {
    setEditingId(chunk.id);
    setNoteTitle(chunk.title);
    setNoteSourceType(chunk.sourceType);
    setNoteContent(chunk.content);
    setNoteTags(chunk.tags.join(', '));
    setSaveError(null);
    setDrawerOpen(true);
  };

  const addFilesToQueue = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setQueuedFiles((prev) => {
      const existingKeys = new Set(prev.map((f) => `${f.name}-${f.size}`));
      const unique = arr.filter((f) => !existingKeys.has(`${f.name}-${f.size}`));
      return [...prev, ...unique].slice(0, 10);
    });
    setImportError(null);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (queuedFiles.length === 0) return;
    setIsImporting(true);
    setImportError(null);
    setImportProgress(`Reading ${queuedFiles[0].name}...`);
    try {
      await onImportFiles(queuedFiles, (msg) => setImportProgress(msg));
      setQueuedFiles([]);
      setImportProgress('');
      setImportModalOpen(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import files.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      setSemanticResults(null);
      setSearchError(null);
      return;
    }

    setIsSearchingSemantic(true);
    setSearchError(null);
    try {
      const [queryVec] = await embedTexts([q]);
      const filteredPool =
        sourceFilter === 'all' ? chunks : chunks.filter((c) => c.sourceType === sourceFilter);
      const ranked = searchKnowledgeVault(q, filteredPool, queryVec, 20);
      setSemanticResults(ranked);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Semantic search failed.');
      const filteredPool =
        sourceFilter === 'all' ? chunks : chunks.filter((c) => c.sourceType === sourceFilter);
      setSemanticResults(searchKnowledgeVault(q, filteredPool, undefined, 20));
    } finally {
      setIsSearchingSemantic(false);
    }
  };

  const visibleEntries = useMemo(() => {
    if (semanticResults !== null && searchInput.trim()) {
      return semanticResults.filter(
        (r) => sourceFilter === 'all' || r.chunk.sourceType === sourceFilter
      );
    }

    const q = searchInput.trim().toLowerCase();
    const filtered = chunks.filter((c) => {
      if (sourceFilter !== 'all' && c.sourceType !== sourceFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.content.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    return filtered.map((chunk) => ({
      chunk,
      score: 0,
      matchType: 'keyword' as const,
    }));
  }, [chunks, searchInput, sourceFilter, semanticResults]);

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const tags = noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8);
      await onSaveNote({
        id: editingId,
        title: noteTitle.trim(),
        sourceType: noteSourceType,
        content: noteContent.trim(),
        tags,
      });
      setDrawerOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setIsSaving(false);
    }
  };

  const sourceLabel = (type: KnowledgeSourceType) => {
    if (type === 'star_story') return 'STAR Story';
    if (type === 'interview') return 'Interview Summary';
    return 'Prep Note';
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Search & Filter Toolbar */}
      <div className="border-b border-white/[0.08] bg-[#111827] px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <form onSubmit={handleSemanticSearch} className="flex items-center gap-2 flex-1 min-w-[260px] max-w-2xl">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#64748B]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  if (!e.target.value.trim()) setSemanticResults(null);
                }}
                placeholder="Semantic search across past interviews, resumes, STAR stories, and notes..."
                className="w-full rounded-lg border border-white/[0.1] bg-[#0B0F17] pl-9 pr-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={isSearchingSemantic || !searchInput.trim()}
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#172033] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#1E293B] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              {isSearchingSemantic ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                'Semantic Search'
              )}
            </button>
          </form>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setImportModalOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0B0F17] px-3.5 py-2 text-xs font-medium text-[#F1F5F9] hover:bg-[#172033] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5 text-[#60A5FA]" />
              Import Files
            </button>

            <button
              type="button"
              onClick={() => openCreateDrawer('prep_note')}
              className="flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Note
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-white/[0.08]">
            {(
              [
                ['all', `All (${chunks.length})`],
                ['star_story', `STAR Stories (${chunks.filter((c) => c.sourceType === 'star_story').length})`],
                ['interview', `Interviews (${chunks.filter((c) => c.sourceType === 'interview').length})`],
                ['prep_note', `Prep Notes (${chunks.filter((c) => c.sourceType === 'prep_note').length})`],
              ] as ['all' | KnowledgeSourceType, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setSourceFilter(value)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                  sourceFilter === value
                    ? 'bg-[#172033] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {semanticResults !== null && searchInput.trim() && (
            <div className="flex items-center gap-2 text-xs text-[#93C5FD]">
              <span>Ranked by on-device hybrid vector similarity</span>
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSemanticResults(null);
                }}
                className="text-[#94A3B8] hover:text-white underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {searchError && (
          <div className="flex items-center gap-2 rounded-md border border-[#D97706]/30 bg-[#D97706]/10 px-3 py-2 text-xs text-[#FCD34D]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{searchError} Showing local keyword matches instead.</span>
          </div>
        )}
      </div>

      {/* Vault Entries List */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        {visibleEntries.length === 0 ? (
          <div className="max-w-lg mx-auto py-14 text-center space-y-4">
            <h2 className="text-base font-semibold text-[#F1F5F9]">
              {chunks.length === 0
                ? 'Build your private interview memory'
                : 'No matching vault entries found'}
            </h2>
            <p className="text-sm text-[#94A3B8] leading-relaxed">
              {chunks.length === 0
                ? 'Import your resume (PDF), architecture notes (Markdown/TXT), slide screenshots, or audio recordings — or add STAR stories directly. Every item is split, embedded, and stored strictly on your device.'
                : 'Try broader keywords or click Semantic Search to match by meaning.'}
            </p>
            {chunks.length === 0 && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setImportError(null);
                    setImportModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] transition-colors whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import Files (PDF, MD, TXT, Audio)
                </button>
                <button
                  type="button"
                  onClick={() => openCreateDrawer('prep_note')}
                  className="rounded-lg border border-white/[0.1] bg-[#111827] px-4 py-2 text-xs font-medium text-[#E2E8F0] hover:bg-[#172033] transition-colors whitespace-nowrap"
                >
                  Add Reference Note
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {visibleEntries.map(({ chunk, score }) => (
              <article
                key={chunk.id}
                className="rounded-xl border border-white/[0.08] bg-[#111827] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm font-semibold text-[#F8FAFC] leading-snug">
                        {chunk.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                        <span>{sourceLabel(chunk.sourceType)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(chunk.updatedAt)}</span>
                        {chunk.embedding.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#60A5FA]">Vector indexed</span>
                          </>
                        )}
                        {score > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-[#E2E8F0]">
                              {Math.round(score * 100)}% relevance
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditDrawer(chunk)}
                        aria-label={`Edit ${chunk.title}`}
                        className="rounded-md p-1.5 text-[#94A3B8] hover:text-white hover:bg-white/[0.06] transition-colors"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteChunk(chunk.id)}
                        aria-label={`Delete ${chunk.title}`}
                        className="rounded-md p-1.5 text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-white/[0.06] transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-[#CBD5E1] whitespace-pre-wrap leading-relaxed line-clamp-6">
                    {chunk.content}
                  </p>
                </div>

                <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs text-[#94A3B8]">
                  <span className="truncate">
                    {chunk.tags.length > 0 ? chunk.tags.join(' · ') : 'No tags'}
                  </span>
                  {chunk.sessionId && (
                    <button
                      type="button"
                      onClick={() => onOpenSession(chunk.sessionId!)}
                      className="text-[#60A5FA] hover:underline whitespace-nowrap shrink-0"
                    >
                      View source session
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Multi-Format Import Files Modal */}
      {importModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-label="Import files into Knowledge Vault"
        >
          <div className="w-full max-w-xl rounded-xl border border-white/[0.1] bg-[#111827] overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <h2 className="text-base font-semibold text-[#F8FAFC]">
                Import Files to Knowledge Vault
              </h2>
              <button
                type="button"
                disabled={isImporting}
                onClick={() => {
                  setQueuedFiles([]);
                  setImportError(null);
                  setImportModalOpen(false);
                }}
                className="text-[#94A3B8] hover:text-white disabled:opacity-40"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleImportSubmit} className="p-6 space-y-5">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (e.dataTransfer.files?.length) {
                    addFilesToQueue(e.dataTransfer.files);
                  }
                }}
                className={`cursor-pointer rounded-lg border border-dashed px-6 py-8 text-center transition-colors ${
                  isDragging
                    ? 'border-[#3B82F6] bg-[#3B82F6]/10'
                    : 'border-white/[0.18] bg-[#0B0F17] hover:border-[#3B82F6]/60'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md,.markdown,.csv,.json,.png,.jpg,.jpeg,.webp,.mp3,.wav,.webm,.m4a,.ogg,application/pdf,text/*,image/*,audio/*"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) addFilesToQueue(e.target.files);
                    e.target.value = '';
                  }}
                />
                <Upload className="h-6 w-6 text-[#60A5FA] mx-auto mb-2.5" />
                <p className="text-sm font-medium text-[#E2E8F0]">
                  Drop files here or click to browse
                </p>
                <p className="text-xs text-[#94A3B8] mt-1">
                  Supports Resumes &amp; Docs (PDF, MD, TXT, CSV, JSON), Diagrams (PNG, JPG), and Audio (MP3, WAV, M4A, WebM)
                </p>
              </div>

              {queuedFiles.length > 0 && (
                <div className="rounded-lg border border-white/[0.08] bg-[#0B0F17] divide-y divide-white/[0.06] max-h-44 overflow-y-auto">
                  {queuedFiles.map((file, idx) => (
                    <div
                      key={`${file.name}-${file.size}`}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileText className="h-3.5 w-3.5 text-[#60A5FA] shrink-0" />
                        <span className="text-[#E2E8F0] truncate">{file.name}</span>
                        <span className="font-mono tabular-nums text-[#64748B] shrink-0">
                          {(file.size / 1024).toFixed(0)} KB
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isImporting}
                        onClick={() =>
                          setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[#94A3B8] hover:text-[#FCA5A5] disabled:opacity-40"
                        aria-label={`Remove ${file.name}`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {importError && (
                <div className="flex items-center gap-2 rounded-md border border-[#DC2626]/35 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{importError}</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
                <span className="text-xs text-[#94A3B8]">
                  Saved locally and synced to Cloud Memory when signed in
                </span>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => {
                      setQueuedFiles([]);
                      setImportModalOpen(false);
                    }}
                    className="rounded-lg border border-white/[0.1] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white disabled:opacity-40"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isImporting || queuedFiles.length === 0}
                    className="flex items-center gap-2 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    {isImporting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        {importProgress || 'Extracting & indexing...'}
                      </>
                    ) : (
                      `Import & Index (${queuedFiles.length})`
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Reference Note Modal */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6"
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? 'Edit vault entry' : 'Add reference note'}
        >
          <div className="w-full max-w-xl rounded-xl border border-white/[0.1] bg-[#111827] overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <h2 className="text-base font-semibold text-[#F8FAFC]">
                {editingId ? 'Edit Vault Entry' : 'Add Reference Context'}
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="text-[#94A3B8] hover:text-white"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1.5">
                  <label className="text-xs font-medium text-[#CBD5E1]">Title</label>
                  <input
                    type="text"
                    required
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="e.g., Payment Queue Latency Reduction (42% faster p99)"
                    className="w-full rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#CBD5E1]">Entry Type</label>
                  <select
                    value={noteSourceType}
                    onChange={(e) => setNoteSourceType(e.target.value as KnowledgeSourceType)}
                    className="w-full rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] focus:border-[#3B82F6] focus:outline-none"
                  >
                    <option value="prep_note">Prep Note</option>
                    <option value="star_story">STAR Story</option>
                    <option value="interview">Interview Note</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#CBD5E1]">
                  Details, Metrics &amp; Context
                </label>
                <textarea
                  required
                  rows={7}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Include concrete metrics, technical decisions, trade-offs, or Situation/Task/Action/Result details so QuietCue can cite them during live calls..."
                  className="w-full rounded-lg border border-white/[0.1] bg-[#0B0F17] px-3.5 py-2.5 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none leading-relaxed"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#CBD5E1]">
                  Topics / Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={noteTags}
                  onChange={(e) => setNoteTags(e.target.value)}
                  placeholder="System Design, Leadership, Kafka, Incident Response"
                  className="w-full rounded-md border border-white/[0.1] bg-[#0B0F17] px-3 py-2 text-xs text-[#F1F5F9] placeholder:text-[#64748B] focus:border-[#3B82F6] focus:outline-none"
                />
              </div>

              {saveError && (
                <div className="flex items-center gap-2 rounded-md border border-[#DC2626]/35 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#FCA5A5]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-lg border border-white/[0.1] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !noteTitle.trim() || !noteContent.trim()}
                  className="flex items-center gap-2 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Indexing locally...
                    </>
                  ) : (
                    'Save & Embed Locally'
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
