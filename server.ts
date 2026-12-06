import 'dotenv/config';
import express from 'express';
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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Shared Gemini client for unary, streaming, transcription, and embedding calls
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta Gemini client required for Live API (gemini-3.5-transcribe-live)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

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
app.use(express.json({ limit: '15mb' }));

// In-memory upload buffer only (zero server disk persistence)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', stateless: true });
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
      model: 'gemini-3.5-transcribe',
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

// 3b. Extract structured knowledge chunks from uploaded documents (PDF, TXT, MD, CSV, JSON, Images, Audio)
app.post('/api/extract-document', upload.single('file'), async (req, res) => {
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
    const contentParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    if (isAudio) {
      const normalizedMime =
        mimeType === 'video/webm'
          ? 'audio/webm'
          : mimeType === 'application/octet-stream'
            ? 'audio/mp3'
            : mimeType;
      const transcribeResp = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            { inlineData: { mimeType: normalizedMime, data: req.file.buffer.toString('base64') } },
            { text: 'Transcribe this audio recording accurately verbatim.' },
          ],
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
      // PDF or Image: pass directly to Gemini multimodal extraction
      const resolvedMime = isPdf
        ? 'application/pdf'
        : mimeType.startsWith('image/')
          ? mimeType
          : ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/jpeg';
      contentParts.push({
        inlineData: {
          mimeType: resolvedMime,
          data: req.file.buffer.toString('base64'),
        },
      });
    }

    const extractionPrompt = `Extract reusable interview knowledge chunks from the uploaded file "${originalName}" for a job candidate's searchable knowledge vault.

Split the document into 1 to 8 focused, self-contained chunks (for example: distinct projects, work experience roles, technical architecture specs, measurable achievements, STAR stories, or domain notes).
For each chunk return:
- title: concise, descriptive title (under 80 characters)
- sourceType: "star_story" if it describes a specific project/behavioral accomplishment with context/actions/results, "interview" if it's from a past interview/transcript, otherwise "prep_note"
- content: clean, factual, dense reference text preserving every concrete metric, technology name, and outcome verbatim (do not invent facts)
- tags: 2 to 6 short topic tags

${sourceMaterial ? `File Content:\n${sourceMaterial.slice(0, 55000)}` : 'Analyze the attached document/image thoroughly and extract all relevant facts, metrics, roles, skills, and project details.'}`;

    contentParts.push({ text: extractionPrompt });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts: contentParts },
      config: {
        systemInstruction:
          'You extract crisp, factual, well-structured knowledge chunks from candidate resumes, project specs, notes, and interview materials without fabricating details.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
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
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{"chunks":[]}').trim()) as {
      chunks?: { title: string; sourceType: string; content: string; tags: string[] }[];
    };

    const normalizedChunks = (parsed.chunks ?? [])
      .filter((c) => c && c.title?.trim() && c.content?.trim())
      .map((c) => ({
        title: c.title.trim(),
        sourceType:
          c.sourceType === 'star_story' || c.sourceType === 'interview'
            ? c.sourceType
            : 'prep_note',
        content: c.content.trim(),
        tags: Array.isArray(c.tags) ? c.tags.slice(0, 6) : [],
      }));

    if (normalizedChunks.length === 0) {
      res.status(422).json({ error: `Could not extract usable text content from ${originalName}.` });
      return;
    }

    res.json({ chunks: normalizedChunks });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// 4. Real-time streaming candidate answer cue over SSE (gemini-4-hydrogen LOW latency)
app.post('/api/answer-stream', async (req, res) => {
  const {
    question,
    recentTranscript,
    contextChunks,
    answerStyle,
    role,
    company,
  } = req.body as {
    question?: string;
    recentTranscript?: string;
    contextChunks?: { title: string; sourceType: string; content: string }[];
    answerStyle?: string;
    role?: string;
    company?: string;
  };

  if (!question || !question.trim()) {
    res.status(400).json({ error: 'Question is required.' });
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
        : `Format strictly for zero-effort live reading on a teleprompter (under 135 words total):
**Say First:** 1 smooth, natural opening sentence the candidate can speak word-for-word right away.
**Key Points:** 2–3 short, bold-anchored bullets with concrete facts, trade-offs, or metrics.
**Wrap-Up:** 1 brief closing line tying back to the role.`;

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
- Never invent employers or fake metrics not in context. If answering a conceptual/technical question (e.g. "What is supervised learning?" or "Why YOLO?"), answer it directly, clearly, and thoroughly in first-person natural speech—never hedge or refuse.
- Keep wording crisp, conversational, and effortless to speak aloud.
${styleGuide}`;

  const userPrompt = `Interviewer Question:
"${question.trim()}"

${recentTranscript ? `Recent Conversation Context:\n${recentTranscript.slice(-2200)}\n\n` : ''}Retrieved Knowledge Vault Context:
${contextBlock}`;

  const openAnswerStream = (model: string, level: ThinkingLevel) =>
    ai.models.generateContentStream({
      model,
      contents: userPrompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: level },
      },
    });

  try {
    const stream = await withTransientRetry(
      () => openAnswerStream('gemini-3.1-flash-lite', ThinkingLevel.MINIMAL),
      2
    ).catch((err) => {
      if (isTransientError(err)) {
        return withTransientRetry(
          () => openAnswerStream('gemini-4-hydrogen', ThinkingLevel.LOW),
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

// Create HTTP server + scoped WebSocket server for Live Transcription
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const urlPath = (request.url ?? '').split('?')[0];
  if (urlPath === '/ws/transcribe') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  }
  // Ignore non-/ws/transcribe upgrade requests so Vite / other sockets remain unaffected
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
    sendSafe({ type: 'ready' });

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

async function startServer() {
  if (IS_PROD) {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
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

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`QuietCue server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QuietCue server:', err);
  process.exit(1);
});
