import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from '@google/genai';

// Resolve directory cleanly in both ESM (tsx server.ts) and CJS (esbuild desktop bundle)
const CURRENT_DIR =
  typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_PORT = Number(process.env.PORT) || 3000;
const DEFAULT_IS_PROD = process.env.NODE_ENV === 'production';
const FALLBACK_GEMINI_KEY = '';

function createAiClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function createLiveAiClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Shared Gemini client for unary, streaming, transcription, and embedding calls
let ai = createAiClient();

// Dedicated v1beta Gemini client required for Live API (gemini-3.5-transcribe-live)
let liveAi = createLiveAiClient();

export function refreshGeminiClients() {
  ai = createAiClient();
  liveAi = createLiveAiClient();
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API authentication failed. Please verify your API key in Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota reached. Please pause briefly and try again.',
    };
  }
  if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
    return {
      status: 503,
      message: 'The AI service is momentarily busy. Please click Answer or Retry in a second.',
    };
  }
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 500,
      message: 'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: msg || 'An unexpected AI service error occurred.',
  };
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed')
  );
}

async function withTransientRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientError(err)) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

const app = express();
app.use(express.json({ limit: '20mb' }));

function isAllowedLocalOrigin(originHeader?: string): boolean {
  if (!originHeader) return true;
  if (originHeader === 'null' || originHeader.startsWith('file://')) return true;
  try {
    const parsed = new URL(originHeader);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

app.use('/api', (req, res, next) => {
  if (!isAllowedLocalOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Cross-origin requests from external sites are not allowed.' });
    return;
  }
  next();
});

// In-memory upload buffer only (zero server disk persistence)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    stateless: true,
    embedded: process.env.QUIETCUE_EMBEDDED === '1',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
  });
});

function resolveEnvFilePath(): string {
  if (process.env.QUIETCUE_ENV_PATH?.trim()) {
    return process.env.QUIETCUE_ENV_PATH.trim();
  }
  return path.join(CURRENT_DIR, '.env');
}

function maskApiKey(key?: string | null): string | null {
  const trimmed = key?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 10) return '••••••••';
  return `${trimmed.slice(0, 5)}••••${trimmed.slice(-4)}`;
}

function persistGeminiKeyToEnv(apiKey: string): string {
  const envPath = resolveEnvFilePath();
  const dir = path.dirname(envPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const sanitizedKey = apiKey.replace(/[\r\n]+/g, '').trim();
  const line = sanitizedKey ? `GEMINI_API_KEY="${sanitizedKey.replace(/"/g, '\\"')}"` : 'GEMINI_API_KEY=';
  const lines = existing ? existing.split(/\r?\n/) : [];
  let updated = false;
  const nextLines = lines.map((entry) => {
    if (/^\s*GEMINI_API_KEY\s*=/.test(entry)) {
      updated = true;
      return line;
    }
    return entry;
  });
  if (!updated) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== '') {
      nextLines.push('');
    }
    nextLines.push(line);
  }
  fs.writeFileSync(envPath, nextLines.join('\n'), 'utf8');
  return envPath;
}

app.get('/api/config/gemini', (_req, res) => {
  const current = process.env.GEMINI_API_KEY?.trim() || '';
  res.json({
    configured: Boolean(current),
    maskedKey: maskApiKey(current),
    envPath: path.basename(resolveEnvFilePath()),
  });
});

// Pre-warm AI client check & expose local PhD Knowledge Base folder for 1-click localhost import
app.get('/api/warmup', (_req, res) => {
  res.json({ ok: true, keyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()) });
});

app.get('/api/local-kb', (_req, res) => {
  const candidates = [
    path.resolve(process.cwd(), '..', 'Japan-phd', 'presentation', 'v8', 'knowledge base'),
    'd:\\Antigravity Project\\Japan-phd\\presentation\\v8\\knowledge base',
  ];
  const kbDir = candidates.find((dir) => fs.existsSync(dir));
  if (!kbDir) {
    res.json({ files: [], directory: null });
    return;
  }

  try {
    const files = fs
      .readdirSync(kbDir)
      .filter((name) => /\.(md|txt)$/i.test(name))
      .sort()
      .map((name) => {
        const fullPath = path.join(kbDir, name);
        const content = fs.readFileSync(fullPath, 'utf8').trim();
        return {
          title: name.replace(/\.(md|txt)$/i, '').replace(/_/g, ' '),
          sourceType: 'prep_note' as const,
          content,
        };
      })
      .filter((item) => item.content.length > 0);
    res.json({ files, directory: kbDir });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read local KB' });
  }
});

app.post('/api/config/gemini', async (req, res) => {
  try {
    const rawKey =
      typeof req.body?.apiKey === 'string'
        ? req.body.apiKey.replace(/[\r\n]+/g, '').trim()
        : '';
    const verify = req.body?.verify !== false;
    if (!rawKey) {
      res.status(400).json({ error: 'Please enter a valid Gemini API key.' });
      return;
    }

    if (verify) {
      try {
        const probe = new GoogleGenAI({ apiKey: rawKey });
        const pager = await probe.models.list({ config: { pageSize: 1 } });
        // Consume one item or page to ensure auth succeeds
        if (!pager) {
          throw new Error('Unable to reach Gemini API.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('401') || msg.includes('403')) {
          res.status(400).json({ error: 'Gemini rejected this API key. Please check the key and try again.' });
          return;
        }
        // Network/offline errors still allow saving locally if user is offline
      }
    }

    process.env.GEMINI_API_KEY = rawKey;
    refreshGeminiClients();
    const envPath = persistGeminiKeyToEnv(rawKey);
    res.json({
      ok: true,
      configured: true,
      maskedKey: maskApiKey(rawKey),
      envPath: path.basename(envPath),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save API key.' });
  }
});

app.delete('/api/config/gemini', (_req, res) => {
  try {
    delete process.env.GEMINI_API_KEY;
    refreshGeminiClients();
    const envPath = persistGeminiKeyToEnv('');
    res.json({
      ok: true,
      configured: false,
      maskedKey: null,
      envPath: path.basename(envPath),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear API key.' });
  }
});

// 1. Pre-recorded / uploaded audio transcription (gemini-3.5-transcribe)
app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No audio file provided.' });
      return;
    }

    const mimeType = req.file.mimetype || 'audio/webm';
    const allowedPrefixes = ['audio/', 'video/webm', 'application/octet-stream'];
    if (!allowedPrefixes.some((p) => mimeType.startsWith(p))) {
      res.status(400).json({ error: `Unsupported file type: ${mimeType}. Upload MP3, WAV, WebM, OGG, or M4A audio.` });
      return;
    }

    const normalizedMime = mimeType === 'video/webm' ? 'audio/webm' : mimeType === 'application/octet-stream' ? 'audio/mp3' : mimeType;
    const base64Audio = req.file.buffer.toString('base64');

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: base64Audio,
            },
          },
          {
            text: 'Transcribe this interview recording accurately verbatim. Format each turn on a new line prefixed with "Interviewer:" or "Candidate:" when speaker turns are distinguishable, preserving punctuation and technical terms.',
          },
        ],
      },
    });

    const transcript = (response.text ?? '').trim();
    if (!transcript) {
      res.status(422).json({ error: 'No intelligible speech was detected in the audio file.' });
      return;
    }

    res.json({ transcript });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 2. Structured interview summarization & insight extraction (gemini-4-hydrogen)
app.post('/api/analyze', async (req, res) => {
  try {
    const { transcript, title, company, role, interviewStage } = req.body as {
      transcript?: string;
      title?: string;
      company?: string;
      role?: string;
      interviewStage?: string;
    };

    if (!transcript || transcript.trim().length < 15) {
      res.status(400).json({ error: 'Transcript is too short to extract structured interview insights.' });
      return;
    }

    const contextHeader = [
      title ? `Session Title: ${title}` : '',
      company ? `Company: ${company}` : '',
      role ? `Target Role: ${role}` : '',
      interviewStage ? `Stage: ${interviewStage}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const prompt = `Analyze the following job interview transcript from the perspective of helping the candidate build a reusable personal knowledge base for future interview rounds.

${contextHeader ? contextHeader + '\n\n' : ''}Transcript:
${transcript.slice(0, 60000)}

Extract:
1. A crisp suggestedTitle if the provided title is generic.
2. An executive summary (3-4 sentences covering focus areas, interviewer priorities, and overall outcome).
3. Key insights categorized as "Strength", "Theme", "Priority", or "Gap" (3-6 sharp, actionable bullets).
4. Any concrete STAR stories (Situation, Task, Action, Result) mentioned or referenced by the candidate that can be reused in future interviews (0-5 stories).
5. Key interviewer questions paired with a concise summary of the candidate's answer and a 1-sentence followUpTip to sharpen the response next time.
6. Concrete followUpActions (2-4 items).
7. Concise topic tags (3-7 short labels, e.g., "System Design", "Leadership", "Latency Optimization").`;

    const runAnalyze = (model: string, level: ThinkingLevel) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'You are an expert technical and executive interview coach. Extract accurate, grounded insights directly from the provided transcript without inventing facts or metrics that were not mentioned.',
          thinkingConfig: { thinkingLevel: level },
          responseMimeType: 'application/json',
          responseSchema: {
          type: Type.OBJECT,
          properties: {
            suggestedTitle: { type: Type.STRING },
            summary: { type: Type.STRING },
            keyInsights: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  category: { type: Type.STRING },
                  text: { type: Type.STRING },
                },
                required: ['category', 'text'],
              },
            },
            starStories: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  situation: { type: Type.STRING },
                  task: { type: Type.STRING },
                  action: { type: Type.STRING },
                  result: { type: Type.STRING },
                  tags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['title', 'situation', 'task', 'action', 'result', 'tags'],
              },
            },
            qaPairs: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  question: { type: Type.STRING },
                  candidateAnswer: { type: Type.STRING },
                  followUpTip: { type: Type.STRING },
                },
                required: ['question', 'candidateAnswer', 'followUpTip'],
              },
            },
            followUpActions: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            'suggestedTitle',
            'summary',
            'keyInsights',
            'starStories',
            'qaPairs',
            'followUpActions',
            'tags',
          ],
        },
      },
    });

    const response = await withTransientRetry(() =>
      runAnalyze('gemini-4-hydrogen', ThinkingLevel.MEDIUM)
    ).catch((err) => {
      if (isTransientError(err)) {
        return withTransientRetry(() =>
          runAnalyze('gemini-3.1-flash-lite', ThinkingLevel.LOW)
        );
      }
      throw err;
    });

    const raw = (response.text ?? '{}').trim();
    const parsed = JSON.parse(raw);
    res.json(parsed);
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 3. Semantic embeddings for local IndexedDB vector index (gemini-embedding-2)
app.post('/api/embed', async (req, res) => {
  try {
    const { texts } = req.body as { texts?: string[] };
    if (!Array.isArray(texts) || texts.length === 0) {
      res.status(400).json({ error: 'Provide a non-empty array of texts to embed.' });
      return;
    }

    const sanitized = texts
      .slice(0, 60)
      .map((t) => (typeof t === 'string' ? t.trim().slice(0, 6000) : ''))
      .filter((t) => t.length > 0);

    if (sanitized.length === 0) {
      res.status(400).json({ error: 'All provided texts were empty.' });
      return;
    }

    const result = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: sanitized,
    });

    const embeddings = (result.embeddings ?? []).map((item) => item.values ?? []);
    res.json({ embeddings });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

const EXTRACT_CHUNKS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    chunks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          sourceType: { type: Type.STRING },
          content: { type: Type.STRING },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['title', 'sourceType', 'content', 'tags'],
      },
    },
  },
  required: ['chunks'],
};

function buildExtractionPrompt(originalName: string, sourceMaterial?: string): string {
  return `Extract reusable interview knowledge chunks from the uploaded file "${originalName}" for a job candidate's searchable interview memory vault.

Split the document into 2 to 10 focused, self-contained knowledge chunks covering every major section (for example: thesis/research architecture, methodology, algorithms/models, datasets, evaluation metrics, work roles, measurable achievements, STAR stories, or domain notes).
For each chunk return:
- title: concise, descriptive title (under 80 characters)
- sourceType: "star_story" if it describes a specific project/behavioral accomplishment with context/actions/results, "interview" if it's from a past interview/transcript, otherwise "prep_note"
- content: clean, factual, dense reference text (up to 1800 characters) preserving concrete metrics, technology names, equations/models, and outcomes verbatim (do not invent facts)
- tags: 2 to 6 short topic tags

${sourceMaterial ? `File Content:\n${sourceMaterial.slice(0, 120000)}` : 'Analyze the attached document/image thoroughly and extract all relevant facts, metrics, roles, skills, architectures, and project details.'}`;
}

async function runChunkExtraction(
  parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { mimeType: string; fileUri: string } }
  >
) {
  const invoke = (model: string, level: ThinkingLevel) =>
    ai.models.generateContent({
      model,
      contents: { parts },
      config: {
        systemInstruction:
          'You extract crisp, factual, well-structured knowledge chunks from candidate resumes, research papers, theses, project specs, notes, and interview materials without fabricating details.',
        thinkingConfig: { thinkingLevel: level },
        responseMimeType: 'application/json',
        responseSchema: EXTRACT_CHUNKS_SCHEMA,
      },
    });

  const response = await withTransientRetry(() => invoke('gemini-4-hydrogen', ThinkingLevel.LOW)).catch(
    (err) => {
      if (isTransientError(err)) {
        return withTransientRetry(() => invoke('gemini-3.1-flash-lite', ThinkingLevel.LOW));
      }
      throw err;
    }
  );

  const parsed = JSON.parse((response.text ?? '{"chunks":[]}').trim()) as {
    chunks?: { title: string; sourceType: string; content: string; tags: string[] }[];
  };

  return (parsed.chunks ?? [])
    .filter((c) => c && c.title?.trim() && c.content?.trim())
    .map((c) => ({
      title: c.title.trim().slice(0, 120),
      sourceType:
        c.sourceType === 'star_story' || c.sourceType === 'interview'
          ? c.sourceType
          : 'prep_note',
      content: c.content.trim().slice(0, 4000),
      tags: Array.isArray(c.tags)
        ? c.tags
            .filter((t) => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 40))
            .slice(0, 6)
        : [],
    }));
}

// 3a. Fast JSON extraction for browser-extracted PDFs & text documents (bypasses large binary upload limits)
app.post('/api/extract-text', async (req, res) => {
  try {
    const { filename, text } = req.body as { filename?: string; text?: string };
    const cleanText = typeof text === 'string' ? text.trim() : '';
    const originalName = typeof filename === 'string' && filename.trim() ? filename.trim() : 'document';

    if (cleanText.length < 20) {
      res.status(400).json({ error: `Not enough readable text found in ${originalName}.` });
      return;
    }

    const chunks = await runChunkExtraction([{ text: buildExtractionPrompt(originalName, cleanText) }]);
    if (chunks.length === 0) {
      res.status(422).json({ error: `Could not extract usable knowledge chunks from ${originalName}.` });
      return;
    }

    res.json({ chunks });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 3b. Extract structured knowledge chunks from uploaded binary files (Scanned PDF, Images, Audio, Docs)
app.post('/api/extract-document', upload.single('file'), async (req, res) => {
  let uploadedGeminiFileName: string | null = null;
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }

    const originalName = req.file.originalname || 'document';
    const ext = path.extname(originalName).toLowerCase();
    const mimeType = req.file.mimetype || 'application/octet-stream';

    const textExts = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.ts', '.tsx', '.js', '.py', '.yaml', '.yml']);
    const isText = mimeType.startsWith('text/') || mimeType === 'application/json' || textExts.has(ext);
    const isPdf = mimeType === 'application/pdf' || ext === '.pdf';
    const isImage = mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp'].includes(ext);
    const isAudio = mimeType.startsWith('audio/') || mimeType === 'video/webm' || ['.mp3', '.wav', '.webm', '.m4a', '.ogg'].includes(ext);

    if (!isText && !isPdf && !isImage && !isAudio) {
      res.status(400).json({
        error: `Unsupported file type (${ext || mimeType}). Upload PDF, TXT, MD, CSV, JSON, PNG/JPG, or Audio files.`,
      });
      return;
    }

    let sourceMaterial = '';
    const contentParts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { mimeType: string; fileUri: string } }
    > = [];

    const uploadViaFilesApi = async (resolvedMime: string) => {
      const blob = new Blob([new Uint8Array(req.file!.buffer)], { type: resolvedMime });
      const uploaded = await ai.files.upload({
        file: blob,
        config: { mimeType: resolvedMime, displayName: originalName.slice(0, 120) },
      });
      uploadedGeminiFileName = uploaded.name ?? null;
      return uploaded.uri ?? '';
    };

    if (isAudio) {
      const normalizedMime =
        mimeType === 'video/webm'
          ? 'audio/webm'
          : mimeType === 'application/octet-stream'
            ? 'audio/mp3'
            : mimeType;
      const audioPart =
        req.file.size > 4 * 1024 * 1024
          ? { fileData: { mimeType: normalizedMime, fileUri: await uploadViaFilesApi(normalizedMime) } }
          : { inlineData: { mimeType: normalizedMime, data: req.file.buffer.toString('base64') } };

      const transcribeResp = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: {
          parts: [audioPart, { text: 'Transcribe this audio recording accurately verbatim.' }],
        },
      });
      sourceMaterial = (transcribeResp.text ?? '').trim();
      if (!sourceMaterial) {
        res.status(422).json({ error: `No intelligible speech detected in ${originalName}.` });
        return;
      }
    } else if (isText) {
      sourceMaterial = req.file.buffer.toString('utf8').trim();
      if (!sourceMaterial) {
        res.status(422).json({ error: `${originalName} is empty.` });
        return;
      }
    } else {
      const resolvedMime = isPdf
        ? 'application/pdf'
        : mimeType.startsWith('image/')
          ? mimeType
          : ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/jpeg';

      // Use Gemini Files API for large PDFs/images (> 4 MB) so inlineData limits are never exceeded
      if (req.file.size > 4 * 1024 * 1024) {
        const fileUri = await uploadViaFilesApi(resolvedMime);
        contentParts.push({ fileData: { mimeType: resolvedMime, fileUri } });
      } else {
        contentParts.push({
          inlineData: {
            mimeType: resolvedMime,
            data: req.file.buffer.toString('base64'),
          },
        });
      }
    }

    contentParts.push({ text: buildExtractionPrompt(originalName, sourceMaterial || undefined) });

    const normalizedChunks = await runChunkExtraction(contentParts);
    if (normalizedChunks.length === 0) {
      res.status(422).json({ error: `Could not extract usable text content from ${originalName}.` });
      return;
    }

    res.json({ chunks: normalizedChunks });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  } finally {
    if (uploadedGeminiFileName) {
      ai.files.delete({ name: uploadedGeminiFileName }).catch(() => {});
    }
  }
});

// 4. Real-time streaming candidate answer cue over SSE (text + optional live screen vision)
app.post('/api/answer-stream', async (req, res) => {
  const {
    question,
    recentTranscript,
    contextChunks,
    answerStyle,
    role,
    company,
    screenImageBase64,
    screenImageMimeType,
    screenMode,
  } = req.body as {
    question?: string;
    recentTranscript?: string;
    contextChunks?: { title: string; sourceType: string; content: string }[];
    answerStyle?: string;
    role?: string;
    company?: string;
    screenImageBase64?: string;
    screenImageMimeType?: string;
    screenMode?: 'audio_fusion' | 'manual_snap' | 'auto_watch';
  };

  const hasScreenImage =
    typeof screenImageBase64 === 'string' && screenImageBase64.trim().length > 100;
  const cleanQuestion = typeof question === 'string' ? question.trim() : '';

  if (!cleanQuestion && !hasScreenImage) {
    res.status(400).json({ error: 'Question or screen snapshot is required.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(': connected\n\n');

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  const styleGuide =
    answerStyle === 'star_framework'
      ? `Format strictly for zero-effort live reading on a teleprompter:
**Say First:** 1 natural spoken hook sentence the candidate can say immediately.
**Situation / Task:** 1 crisp bullet anchoring context.
**Action:** 2 short bullets highlighting exact decisions made.
**Result:** 1 crisp bullet with concrete outcome or metric.`
      : answerStyle === 'technical_deep_dive'
        ? `Format strictly for zero-effort live reading in a technical interview:
**Say First:** 1 clear direct thesis sentence the candidate can speak immediately.
**Key Architecture & Trade-offs:** 3 crisp bold-labeled bullets covering design choices, scaling, and trade-offs.
**Concrete Proof:** 1 short bullet referencing past experience if available in context.
**Wrap-Up:** 1 brief closing line.`
        : `Format strictly for zero-effort live reading on a teleprompter (under 140 words unless writing a coding solution):
**Say First:** 1 smooth, natural opening sentence the candidate can speak word-for-word right away.
**Key Points:** 2–3 short, bold-anchored bullets with concrete facts, trade-offs, or metrics.
**Wrap-Up:** 1 brief closing line tying back to the role.`;

  const visionInstructions = hasScreenImage
    ? screenMode === 'manual_snap' || screenMode === 'auto_watch'
      ? `
Screen Vision Mode (ACTIVE — Inspect the attached live screenshot carefully):
- Identify the exact task, coding problem, bug/stack trace, SQL query, system design diagram, math equation, slide question, or multiple-choice prompt visible on the screen. Ignore any QuietCue window itself if visible.
- If a coding problem or IDE bug is visible:
  1. Start with **Say First:** giving the intuitive approach in 1 spoken sentence.
  2. Give 2–3 concise bullets on edge cases, data structures, and exact Time & Space complexity.
  3. Provide a clean, optimal, ready-to-type solution inside a fenced code block (matching the language shown in the editor, or Python/TypeScript if unspecified).
- If a multiple-choice question, quiz, chart, or architecture diagram is visible: state the exact right answer or analysis immediately in **Say First:** followed by crisp supporting reasoning.
- If no explicit question is visible, summarize what is happening on screen and give the smartest proactive talking points the candidate can say right now.`
      : `
Live Screen Context (ATTACHED):
- An up-to-date screenshot of the candidate's screen is attached alongside the spoken interviewer question.
- If the screen shows relevant code, a bug, a diagram, slides, a problem prompt, or data referenced by the interviewer (e.g. "this function", "this chart", "why is this failing"), ground your answer directly in the exact visual details you see on screen (and include a concise fenced code fix if debugging/coding).
- If the screen only shows a video call grid or unrelated apps with no problem/content relevant to the spoken question, ignore the screen and answer the spoken question naturally without mentioning the screenshot.`
    : '';

  const contextBlock =
    Array.isArray(contextChunks) && contextChunks.length > 0
      ? contextChunks
          .slice(0, 6)
          .map(
            (c, idx) =>
              `[Source ${idx + 1} | ${c.sourceType} | ${c.title}]\n${c.content.slice(0, 1400)}`
          )
          .join('\n\n')
      : 'No prior vault entries matched directly. Give a complete, confident, ready-to-speak answer tailored to the question without brackets or placeholders unless an exact personal metric is needed.';

  const systemInstruction = `You are a discreet real-time interview teleprompter giving a job candidate immediate, natural, spoken-ready answers${role ? ` for a ${role} role` : ''}${company ? ` at ${company}` : ''}.
Rules:
- Start IMMEDIATELY with **Say First:** so the candidate has their opening sentence in under a second.
- Ground answers in the candidate's Retrieved Knowledge Vault whenever relevant, citing [Source 1], [Source 2] inline.
- Never invent employers or fake metrics not in context. If answering a conceptual/technical/coding question, answer it directly, clearly, and thoroughly in first-person natural speech—never hedge or refuse.
- Keep wording crisp, conversational, and effortless to speak aloud.
${styleGuide}${visionInstructions}`;

  const userPrompt = `${
    cleanQuestion
      ? `Interviewer Question / Prompt:\n"${cleanQuestion}"`
      : 'Analyze what is currently visible on the attached screen and provide the exact real-time answer or solution the candidate needs right now.'
  }

${recentTranscript ? `Recent Conversation Context:\n${recentTranscript.slice(-2200)}\n\n` : ''}Retrieved Knowledge Vault Context:
${contextBlock}`;

  const resolvedMime =
    screenImageMimeType === 'image/png' || screenImageMimeType === 'image/webp'
      ? screenImageMimeType
      : 'image/jpeg';

  const contentsPayload = hasScreenImage
    ? {
        parts: [
          {
            inlineData: {
              mimeType: resolvedMime,
              data: screenImageBase64!.trim(),
            },
          },
          { text: userPrompt },
        ],
      }
    : userPrompt;

  const openAnswerStream = (model: string, disableThinking: boolean) =>
    ai.models.generateContentStream({
      model,
      contents: contentsPayload,
      config: {
        systemInstruction,
        maxOutputTokens: hasScreenImage ? 720 : 380,
        thinkingConfig: disableThinking ? { thinkingBudget: 0 } : { thinkingLevel: ThinkingLevel.LOW },
      },
    });

  try {
    // Use gemini-3.1-flash-lite with thinkingBudget=0 primary for sub-second real-time TTFT
    const primaryModel = 'gemini-3.1-flash-lite';
    const fallbackModel = 'gemini-4-hydrogen';

    const stream = await withTransientRetry(
      () => openAnswerStream(primaryModel, true),
      2
    ).catch((err) => {
      if (isTransientError(err)) {
        return withTransientRetry(
          () => openAnswerStream(fallbackModel, false),
          2
        );
      }
      throw err;
    });

    for await (const chunk of stream) {
      if (clientClosed) break;
      const text = chunk.text;
      if (text) {
        res.write(`data: ${JSON.stringify({ text })}\n\n`);
      }
    }

    if (!clientClosed && !res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
  } catch (err) {
    if (!clientClosed && !res.writableEnded) {
      const formatted = formatGeminiError(err);
      res.write(`data: ${JSON.stringify({ error: formatted.message })}\n\n`);
      res.end();
    }
  }
});

// 4b. Auto-Watch Screen change detector: checks whether a changed screen shows a NEW question/problem/slide
app.post('/api/screen-watch', async (req, res) => {
  try {
    const { screenImageBase64, screenImageMimeType, lastDetectedTopic } = req.body as {
      screenImageBase64?: string;
      screenImageMimeType?: string;
      lastDetectedTopic?: string;
    };

    if (!screenImageBase64 || typeof screenImageBase64 !== 'string' || screenImageBase64.length < 100) {
      res.status(400).json({ error: 'Valid screen image is required.' });
      return;
    }

    const resolvedMime =
      screenImageMimeType === 'image/png' || screenImageMimeType === 'image/webp'
        ? screenImageMimeType
        : 'image/jpeg';

    const prompt = `Inspect this screenshot from a live interview or technical assessment.
Determine if there is a clear, actionable interview question, coding problem (LeetCode/HackerRank/IDE challenge), debugging error/stack trace, SQL prompt, quiz/multiple-choice question, or technical slide/architecture diagram that needs an answer right now.

STRICT RULES:
- Return hasNewQuestion: false if the screen only shows video call faces, a chat sidebar, an empty desktop, QuietCue's own teleprompter UI, or minor scrolling of the SAME problem already answered.
- ${lastDetectedTopic ? `Previously answered on-screen topic: "${lastDetectedTopic.slice(0, 220)}". Only set hasNewQuestion: true if this is a genuinely DIFFERENT question, new slide, new error, or new coding problem.` : 'Set hasNewQuestion: true only when a clear question, coding prompt, quiz, or technical slide is visible.'}
- If hasNewQuestion is true, write a crisp, specific 1-sentence detectedQuestion capturing the exact problem title or question visible on screen.`;

    const invoke = (model: string, disableThinking: boolean) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            { inlineData: { mimeType: resolvedMime, data: screenImageBase64.trim() } },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction:
            'You are a precise screen-change classifier for live interviews. Avoid false positives on video call faces or unchanged content.',
          thinkingConfig: disableThinking ? { thinkingBudget: 0 } : { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hasNewQuestion: { type: Type.BOOLEAN },
              detectedQuestion: { type: Type.STRING },
              category: { type: Type.STRING },
              summary: { type: Type.STRING },
            },
            required: ['hasNewQuestion', 'detectedQuestion', 'category', 'summary'],
          },
        },
      });

    const response = await withTransientRetry(() => invoke('gemini-3.1-flash-lite', true)).catch(
      (err) => {
        if (isTransientError(err)) {
          return withTransientRetry(() => invoke('gemini-4-hydrogen', false));
        }
        throw err;
      }
    );

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      hasNewQuestion?: boolean;
      detectedQuestion?: string;
      category?: string;
      summary?: string;
    };

    res.json({
      hasNewQuestion: Boolean(parsed.hasNewQuestion && parsed.detectedQuestion?.trim()),
      detectedQuestion: (parsed.detectedQuestion ?? '').trim().slice(0, 280),
      category: (parsed.category ?? 'none').trim(),
      summary: (parsed.summary ?? '').trim().slice(0, 300),
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// JSON 404 & Error Middleware for all /api/* routes (prevents Express/Multer from ever returning HTML <!doctype>)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use(
  '/api',
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: 'File exceeds the 50 MB server limit. Please split or compress the file and try again.',
        });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({ error: message });
  }
);

// Create HTTP server + scoped WebSocket server for Live Transcription
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

let prodModeActive = false;

server.on('upgrade', (request, socket, head) => {
  const urlPath = (request.url ?? '').split('?')[0];
  if (urlPath === '/ws/transcribe') {
    if (!isAllowedLocalOrigin(request.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
    return;
  }
  if (prodModeActive) {
    socket.destroy();
  }
  // In dev mode, ignore non-/ws/transcribe upgrade requests so Vite HMR remains unaffected
});

wss.on('connection', async (clientWs: WebSocket, request: http.IncomingMessage) => {
  const parsedUrl = new URL(request.url ?? '/ws/transcribe', 'http://localhost');
  const rawChannel = parsedUrl.searchParams.get('channel');
  const channel: 'interviewer' | 'candidate' | 'mixed' =
    rawChannel === 'interviewer' || rawChannel === 'candidate' ? rawChannel : 'mixed';

  let closed = false;
  let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  const pendingAudioQueue: string[] = [];

  const sendSafe = (payload: Record<string, unknown>) => {
    if (!closed && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(JSON.stringify({ ...payload, channel }));
    }
  };

  clientWs.on('close', () => {
    closed = true;
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // Ignore teardown errors
      }
      liveSession = null;
    }
  });

  clientWs.on('message', (raw) => {
    if (closed) return;
    try {
      const parsed = JSON.parse(raw.toString()) as { type?: string; audio?: string };
      if (parsed.type === 'audio' && typeof parsed.audio === 'string' && parsed.audio.length > 0) {
        if (liveSession) {
          liveSession.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (pendingAudioQueue.length < 30) {
          pendingAudioQueue.push(parsed.audio);
        }
      }
    } catch {
      // Ignore malformed client frames
    }
  });

  try {
    const session = await liveAi.live.connect({
      model: 'gemini-3.5-transcribe-live',
      config: {
        responseModalities: [Modality.TEXT],
        inputAudioTranscription: {
          languageCodes: [],
        },
      },
      callbacks: {
        onopen: () => {
          sendSafe({ type: 'ready' });
        },
        onmessage: (message: LiveServerMessage) => {
          const content = message.serverContent;
          if (content?.interimInputTranscription?.text) {
            sendSafe({
              type: 'interim',
              text: content.interimInputTranscription.text,
            });
          }
          if (content?.inputTranscription?.text) {
            sendSafe({
              type: 'final',
              text: content.inputTranscription.text,
            });
          }
        },
        onerror: (err: unknown) => {
          const formatted = formatGeminiError(err);
          sendSafe({ type: 'error', message: formatted.message });
        },
        onclose: () => {
          sendSafe({ type: 'closed' });
        },
      },
    });

    if (closed) {
      session.close();
      return;
    }

    liveSession = session;

    while (pendingAudioQueue.length > 0 && !closed) {
      const chunk = pendingAudioQueue.shift();
      if (chunk) {
        liveSession.sendRealtimeInput({
          audio: { data: chunk, mimeType: 'audio/pcm;rate=16000' },
        });
      }
    }
  } catch (err) {
    const formatted = formatGeminiError(err);
    sendSafe({ type: 'error', message: formatted.message });
    clientWs.close();
  }
});

export interface StartServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  isProd?: boolean;
  allowPortFallback?: boolean;
}

export interface RunningQuietCueServer {
  server: http.Server;
  port: number;
  host: string;
  close: () => Promise<void>;
}

let staticMounted = false;

function listenOn(
  httpServer: http.Server,
  port: number,
  host: string
): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      httpServer.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.removeListener('error', onError);
      const addr = httpServer.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve(boundPort);
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(port, host);
  });
}

export async function startQuietCueServer(
  options: StartServerOptions = {}
): Promise<RunningQuietCueServer> {
  // Refresh Gemini clients so any desktop .env loaded prior to startup is picked up
  refreshGeminiClients();

  const isProd = options.isProd ?? DEFAULT_IS_PROD;
  prodModeActive = isProd;
  const host = options.host ?? process.env.QUIETCUE_HOST ?? '127.0.0.1';
  const preferredPort = options.port ?? DEFAULT_PORT;

  if (!staticMounted) {
    staticMounted = true;
    if (isProd) {
      const distPath = options.distDir ?? path.resolve(CURRENT_DIR, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  let boundPort: number;
  try {
    boundPort = await listenOn(server, preferredPort, host);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EADDRINUSE' && options.allowPortFallback && preferredPort !== 0) {
      boundPort = await listenOn(server, 0, host);
    } else {
      throw err;
    }
  }

  console.log(`QuietCue server listening on http://${host}:${boundPort}`);

  const close = async () => {
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // Ignore teardown errors
      }
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };

  return { server, port: boundPort, host, close };
}

if (process.env.QUIETCUE_EMBEDDED !== '1') {
  startQuietCueServer().catch((err) => {
    console.error('Failed to start QuietCue server:', err);
    process.exit(1);
  });
}
