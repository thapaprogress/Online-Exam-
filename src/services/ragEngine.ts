import type {
  InterviewSession,
  KnowledgeChunk,
  RetrievedChunk,
  SpeakerRole,
  TranscriptEntry,
} from '../types';

const QUESTION_STARTERS = [
  'can you',
  'could you',
  'would you',
  'will you',
  'how do you',
  'how did you',
  'how would you',
  'how have you',
  'what is',
  'what are',
  'what was',
  'what were',
  'what would',
  'what kind',
  'what made',
  'why did you',
  'why do you',
  'why would you',
  'why are you',
  'tell me',
  'tell us',
  'walk me through',
  'walk us through',
  'describe a',
  'describe how',
  'describe your',
  'talk about',
  'talk me through',
  'share an example',
  'give me an example',
  'have you ever',
  'have you worked',
  'where do you',
  'when have you',
  'explain how',
  'explain the',
  'explain your',
  'compare ',
  'what challenges',
  'what trade-offs',
  'design a ',
  'imagine you',
  'suppose you',
  "i'd love to hear",
  'let’s talk about',
  "let's talk about",
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'your', 'about',
  'what', 'when', 'where', 'which', 'would', 'could', 'should', 'into', 'they',
  'them', 'then', 'than', 'been', 'were', 'being', 'there', 'their', 'some',
  'just', 'like', 'more', 'very', 'also', 'over', 'such', 'only', 'does',
]);

export function createId(prefix = 'qc'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function detectInterviewQuestion(
  text: string,
  dedicatedInterviewerChannel = false
): boolean {
  const cleaned = text.trim();
  if (cleaned.length < 12) return false;
  if (cleaned.includes('?')) return true;

  const lower = cleaned.toLowerCase();
  if (
    QUESTION_STARTERS.some(
      (starter) => lower.startsWith(starter) || lower.includes(` ${starter}`)
    )
  ) {
    return true;
  }

  // On an isolated Interviewer channel (tab audio), broader prompts like
  // "So regarding Kubernetes scaling..." or "Let's discuss system reliability" should also trigger
  if (dedicatedInterviewerChannel) {
    const words = cleaned.split(/\s+/);
    if (words.length >= 6) {
      const implicitPrompts = [
        'difference between',
        'experience with',
        'familiar with',
        'approach to',
        'thoughts on',
        'let us discuss',
        "let's discuss",
        'let’s discuss',
        'dive into',
        'what about',
        'how about',
        'any experience',
        'your background',
        'your project',
        'your role',
        'trade-off',
        'tradeoff',
        'architecture',
        'implement',
        'optimize',
        'debug',
        'challenge',
        'conflict',
        'weakness',
        'strength',
      ];
      return implicitPrompts.some((phrase) => lower.includes(phrase));
    }
  }

  return false;
}

export function getRecentInterviewerUtterance(
  entries: TranscriptEntry[],
  interimText: string
): string {
  const now = Date.now();
  const recent: string[] = [];

  for (let i = entries.length - 1; i >= 0 && recent.length < 3; i--) {
    const entry = entries[i];
    if (entry.speaker === 'Candidate') break;
    if (now - entry.createdAt <= 18000 || recent.length === 0) {
      recent.unshift(entry.text.trim());
    } else {
      break;
    }
  }

  if (interimText.trim().length > 4) {
    recent.push(interimText.trim());
  }

  return recent.join(' ').trim();
}

export function parseRawTranscript(rawText: string): TranscriptEntry[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const now = Date.now();
  return lines.map((line, index) => {
    let speaker: SpeakerRole = 'Unknown';
    let content = line;

    const match = line.match(/^(Interviewer|Candidate|Speaker\s*\d+|Host|Me)\s*:\s*(.+)$/i);
    if (match) {
      const rawSpeaker = match[1].toLowerCase();
      if (rawSpeaker.includes('interviewer') || rawSpeaker.includes('host') || rawSpeaker === 'speaker 1') {
        speaker = 'Interviewer';
      } else if (rawSpeaker.includes('candidate') || rawSpeaker === 'me' || rawSpeaker === 'speaker 2') {
        speaker = 'Candidate';
      }
      content = match[2].trim();
    }

    return {
      id: createId('tr'),
      speaker,
      text: content,
      timestampSec: index * 12,
      createdAt: now + index * 1000,
      isQuestion: speaker !== 'Candidate' && detectInterviewQuestion(content),
    };
  });
}

export function formatTranscriptForPrompt(entries: TranscriptEntry[]): string {
  return entries
    .map((e) => {
      const label = e.speaker === 'Unknown' ? 'Speaker' : e.speaker;
      return `${label}: ${e.text}`;
    })
    .join('\n');
}

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

function lexicalScore(query: string, chunk: KnowledgeChunk): number {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return 0;

  const titleLower = chunk.title.toLowerCase();
  const tagsLower = chunk.tags.join(' ').toLowerCase();
  const bodyLower = chunk.content.toLowerCase();

  let hits = 0;
  for (const token of queryTokens) {
    if (titleLower.includes(token)) {
      hits += 1.5;
    } else if (tagsLower.includes(token)) {
      hits += 1.3;
    } else if (bodyLower.includes(token)) {
      hits += 1.0;
    }
  }

  const normalized = Math.min(1, hits / (queryTokens.length * 1.15));
  return normalized;
}

export function searchKnowledgeVault(
  query: string,
  chunks: KnowledgeChunk[],
  queryEmbedding?: number[],
  topK = 5
): RetrievedChunk[] {
  const trimmed = query.trim();
  if (!trimmed || chunks.length === 0) return [];

  const hasQueryEmbedding = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;

  const scored: RetrievedChunk[] = chunks.map((chunk) => {
    const lex = lexicalScore(trimmed, chunk);
    const hasChunkEmbedding = Array.isArray(chunk.embedding) && chunk.embedding.length > 0;

    if (hasQueryEmbedding && hasChunkEmbedding && queryEmbedding!.length === chunk.embedding.length) {
      const sem = Math.max(0, cosineSimilarity(queryEmbedding!, chunk.embedding));
      const combined = sem * 0.72 + lex * 0.28;
      return {
        chunk,
        score: combined,
        matchType: lex > 0.15 ? 'hybrid' : 'semantic',
      };
    }

    return {
      chunk,
      score: lex,
      matchType: 'keyword',
    };
  });

  return scored
    .filter((item) => item.score >= (hasQueryEmbedding ? 0.28 : 0.12))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function buildPendingChunksFromSession(
  session: InterviewSession
): Omit<KnowledgeChunk, 'embedding'>[] {
  const now = Date.now();
  const chunks: Omit<KnowledgeChunk, 'embedding'>[] = [];

  if (session.summary.trim()) {
    const insightLines = session.keyInsights
      .map((i) => `- [${i.category}] ${i.text}`)
      .join('\n');
    const qaLines = session.qaPairs
      .slice(0, 5)
      .map((qa) => `Q: ${qa.question}\nA: ${qa.candidateAnswer}`)
      .join('\n\n');

    chunks.push({
      id: createId('kb'),
      sourceType: 'interview',
      sessionId: session.id,
      sessionTitle: session.title,
      title: `${session.title}${session.company ? ` — ${session.company}` : ''}`,
      content: [
        `Summary: ${session.summary}`,
        insightLines ? `Key Insights:\n${insightLines}` : '',
        qaLines ? `Key Q&A:\n${qaLines}` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      tags: session.tags.slice(0, 6),
      createdAt: now,
      updatedAt: now,
    });
  }

  for (const story of session.starStories) {
    chunks.push({
      id: createId('kb'),
      sourceType: 'star_story',
      sessionId: session.id,
      sessionTitle: session.title,
      title: story.title,
      content: [
        `Situation: ${story.situation}`,
        `Task: ${story.task}`,
        `Action: ${story.action}`,
        `Result: ${story.result}`,
      ].join('\n'),
      tags: story.tags.length > 0 ? story.tags : session.tags.slice(0, 4),
      createdAt: now,
      updatedAt: now,
    });
  }

  return chunks;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatRelativeDate(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
