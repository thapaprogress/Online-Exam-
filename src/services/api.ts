import type { AnswerStyle, KnowledgeChunk } from '../types';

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

async function parseErrorResponse(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // Fallback to status text
  }
  return `Request failed (${response.status})`;
}

export async function transcribeAudioFile(file: File | Blob, filename = 'recording.webm'): Promise<string> {
  const formData = new FormData();
  formData.append('audio', file, filename);

  const response = await fetch('/api/transcribe', {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const data = (await response.json()) as { transcript: string };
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

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  return (await response.json()) as AnalyzeInterviewResponse;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const response = await fetch('/api/embed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const data = (await response.json()) as { embeddings: number[][] };
  return data.embeddings ?? [];
}

export interface ExtractedVaultChunk {
  title: string;
  sourceType: 'interview' | 'star_story' | 'prep_note';
  content: string;
  tags: string[];
}

export async function extractDocumentToChunks(file: File): Promise<ExtractedVaultChunk[]> {
  const formData = new FormData();
  formData.append('file', file, file.name);

  const response = await fetch('/api/extract-document', {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  const data = (await response.json()) as { chunks: ExtractedVaultChunk[] };
  return data.chunks ?? [];
}

export async function streamAnswerCue(params: {
  question: string;
  recentTranscript: string;
  contextChunks: KnowledgeChunk[];
  answerStyle: AnswerStyle;
  role?: string;
  company?: string;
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
      contextChunks: params.contextChunks.map((c) => ({
        title: c.title,
        sourceType: c.sourceType,
        content: c.content,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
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
