import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AnswerStyle, KnowledgeChunk } from '../types';

// Configure bundled PDF.js worker once for fast, reliable browser-side PDF text extraction
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface AnalyzeInterviewResponse {
  suggestedTitle: string;
  summary: string;
  keyInsights: { category: string; text: string }[];
  starStories: {
    title: string;
    situation: string;
    task: string;
    action: string;
    result: string;
    tags: string[];
  }[];
  qaPairs: {
    question: string;
    candidateAnswer: string;
    followUpTip: string;
  }[];
  followUpActions: string[];
  tags: string[];
}

async function parseJsonSafe<T>(response: Response): Promise<T> {
  const raw = await response.text();
  const trimmed = raw.trim();
  const looksLikeHtml =
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (!response.ok) {
    if (!looksLikeHtml && trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as { error?: string };
        if (parsed?.error) throw new Error(parsed.error);
      } catch (err) {
        if (err instanceof Error && !err.message.includes('JSON')) {
          throw err;
        }
      }
    }
    if (response.status === 413) {
      throw new Error(
        'Upload payload was too large for the proxy. Large PDFs are extracted automatically in your browser—please retry.'
      );
    }
    throw new Error(`Request failed (${response.status}). Please retry in a moment.`);
  }

  if (looksLikeHtml || !trimmed) {
    throw new Error(
      'The server returned an unexpected non-JSON response. Please refresh or retry your upload.'
    );
  }

  return JSON.parse(trimmed) as T;
}

async function extractPdfTextInBrowser(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  try {
    const pdf = await loadingTask.promise;
    const maxPages = Math.min(pdf.numPages, 120);
    const pageTexts: string[] = [];

    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageLine = textContent.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageLine) {
        pageTexts.push(`[Page ${pageNum}]\n${pageLine}`);
      }
    }

    return pageTexts.join('\n\n').trim();
  } finally {
    await loadingTask.destroy();
  }
}

export async function transcribeAudioFile(
  file: File | Blob,
  filename = 'recording.webm'
): Promise<string> {
  const formData = new FormData();
  formData.append('audio', file, filename);

  const response = await fetch('/api/transcribe', {
    method: 'POST',
    body: formData,
  });

  const data = await parseJsonSafe<{ transcript: string }>(response);
  return data.transcript;
}

export async function analyzeInterviewTranscript(payload: {
  transcript: string;
  title?: string;
  company?: string;
  role?: string;
  interviewStage?: string;
}): Promise<AnalyzeInterviewResponse> {
  const response = await fetch('/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  return parseJsonSafe<AnalyzeInterviewResponse>(response);
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const response = await fetch('/api/embed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts }),
  });

  const data = await parseJsonSafe<{ embeddings: number[][] }>(response);
  return data.embeddings ?? [];
}

export interface ExtractedVaultChunk {
  title: string;
  sourceType: 'interview' | 'star_story' | 'prep_note';
  content: string;
  tags: string[];
}

const PLAIN_TEXT_EXTS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.json',
  '.ts',
  '.tsx',
  '.js',
  '.py',
  '.yaml',
  '.yml',
]);

async function sendTextForExtraction(
  filename: string,
  text: string
): Promise<ExtractedVaultChunk[]> {
  const response = await fetch('/api/extract-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename,
      text: text.slice(0, 120000),
    }),
  });
  const data = await parseJsonSafe<{ chunks: ExtractedVaultChunk[] }>(response);
  return data.chunks ?? [];
}

export async function extractDocumentToChunks(file: File): Promise<ExtractedVaultChunk[]> {
  const lowerName = file.name.toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : '';
  const isPdf = file.type === 'application/pdf' || ext === '.pdf';
  const isPlainText =
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    PLAIN_TEXT_EXTS.has(ext);

  // 1. Plain text / code / markdown files: send lightweight JSON text directly
  if (isPlainText) {
    const text = (await file.text()).trim();
    if (!text) throw new Error(`${file.name} is empty.`);
    return sendTextForExtraction(file.name, text);
  }

  // 2. PDF files (even 20-50 MB thesis PDFs): extract text locally in browser first to avoid upload limits
  if (isPdf) {
    try {
      const pdfText = await extractPdfTextInBrowser(file);
      if (pdfText.length >= 120) {
        return sendTextForExtraction(file.name, pdfText);
      }
    } catch {
      // Fall through to server multimodal extraction if PDF.js cannot parse this PDF
    }
  }

  // 3. Images, Audio, or Scanned PDFs: upload via multipart to server (uses Gemini Files API for >4MB)
  const formData = new FormData();
  formData.append('file', file, file.name);

  const response = await fetch('/api/extract-document', {
    method: 'POST',
    body: formData,
  });

  const data = await parseJsonSafe<{ chunks: ExtractedVaultChunk[] }>(response);
  return data.chunks ?? [];
}

export interface ScreenWatchInspection {
  hasNewQuestion: boolean;
  detectedQuestion: string;
  category: string;
  summary: string;
}

export async function inspectScreenChange(params: {
  screenImageBase64: string;
  screenImageMimeType?: string;
  lastDetectedTopic?: string;
  signal?: AbortSignal;
}): Promise<ScreenWatchInspection> {
  const response = await fetch('/api/screen-watch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      screenImageBase64: params.screenImageBase64,
      screenImageMimeType: params.screenImageMimeType ?? 'image/jpeg',
      lastDetectedTopic: params.lastDetectedTopic ?? '',
    }),
  });

  return parseJsonSafe<ScreenWatchInspection>(response);
}

export interface GeminiConfigStatus {
  configured: boolean;
  maskedKey: string | null;
  envPath: string | null;
}

export async function getGeminiConfig(): Promise<GeminiConfigStatus> {
  const response = await fetch('/api/config/gemini');
  return parseJsonSafe<GeminiConfigStatus>(response);
}

export async function saveGeminiApiKey(apiKey: string, verify = true): Promise<GeminiConfigStatus & { ok: boolean }> {
  const response = await fetch('/api/config/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, verify }),
  });
  return parseJsonSafe<GeminiConfigStatus & { ok: boolean }>(response);
}

export async function clearGeminiApiKey(): Promise<GeminiConfigStatus & { ok: boolean }> {
  const response = await fetch('/api/config/gemini', {
    method: 'DELETE',
  });
  return parseJsonSafe<GeminiConfigStatus & { ok: boolean }>(response);
}

export async function streamAnswerCue(params: {
  question: string;
  recentTranscript: string;
  contextChunks: KnowledgeChunk[];
  answerStyle: AnswerStyle;
  role?: string;
  company?: string;
  screenImageBase64?: string;
  screenImageMimeType?: string;
  screenMode?: 'audio_fusion' | 'manual_snap' | 'auto_watch';
  signal?: AbortSignal;
  onChunk: (delta: string) => void;
}): Promise<void> {
  const response = await fetch('/api/answer-stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      question: params.question,
      recentTranscript: params.recentTranscript,
      answerStyle: params.answerStyle,
      role: params.role,
      company: params.company,
      ...(params.screenImageBase64
        ? {
            screenImageBase64: params.screenImageBase64,
            screenImageMimeType: params.screenImageMimeType ?? 'image/jpeg',
            screenMode: params.screenMode ?? 'audio_fusion',
          }
        : {}),
      contextChunks: params.contextChunks.map((c) => ({
        title: c.title,
        sourceType: c.sourceType,
        content: c.content,
      })),
    }),
  });

  if (!response.ok) {
    await parseJsonSafe(response);
  }

  if (!response.body) {
    throw new Error('Streaming response body unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') return;

      try {
        const parsed = JSON.parse(payload) as { text?: string; error?: string };
        if (parsed.error) {
          throw new Error(parsed.error);
        }
        if (parsed.text) {
          params.onChunk(parsed.text);
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes('JSON')) {
          throw err;
        }
      }
    }
  }
}
