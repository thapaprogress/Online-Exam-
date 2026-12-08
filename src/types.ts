export type SpeakerRole = 'Interviewer' | 'Candidate' | 'Unknown';

export interface TranscriptEntry {
  id: string;
  speaker: SpeakerRole;
  text: string;
  timestampSec: number;
  createdAt: number;
  isQuestion: boolean;
}

export interface SessionInsight {
  category: 'Strength' | 'Theme' | 'Priority' | 'Gap' | string;
  text: string;
}

export interface StarStory {
  id: string;
  title: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  tags: string[];
  promotedToVault?: boolean;
}

export interface QAPair {
  id: string;
  question: string;
  candidateAnswer: string;
  followUpTip: string;
}

export interface InterviewSession {
  id: string;
  title: string;
  company: string;
  role: string;
  interviewStage: string;
  createdAt: number;
  durationSec: number;
  source: 'live' | 'upload';
  status: 'recording' | 'processing' | 'ready' | 'error';
  errorMessage?: string;
  transcript: TranscriptEntry[];
  summary: string;
  keyInsights: SessionInsight[];
  starStories: StarStory[];
  qaPairs: QAPair[];
  followUpActions: string[];
  tags: string[];
  audioBlob?: Blob;
  audioMimeType?: string;
}

export type KnowledgeSourceType = 'interview' | 'star_story' | 'prep_note';

export interface KnowledgeChunk {
  id: string;
  sourceType: KnowledgeSourceType;
  sessionId?: string;
  sessionTitle?: string;
  title: string;
  content: string;
  tags: string[];
  embedding: number[];
  createdAt: number;
  updatedAt: number;
}

export interface RetrievedChunk {
  chunk: KnowledgeChunk;
  score: number;
  matchType: 'hybrid' | 'semantic' | 'keyword';
}

export type AnswerStyle = 'concise_bullets' | 'star_framework' | 'technical_deep_dive';
export type AudioCaptureMode = 'mic_and_tab' | 'mic_only';
export type AutoScrollSpeed = 'off' | 'slow' | 'natural' | 'fast';

export interface LiveCueItem {
  id: string;
  question: string;
  answer: string;
  style: AnswerStyle;
  citations: RetrievedChunk[];
  createdAt: number;
  isStreaming: boolean;
  usedScreenVision?: boolean;
  screenTrigger?: 'audio_fusion' | 'manual_snap' | 'auto_watch';
  error?: string;
}

export interface UserPreferences {
  id: 'default';
  camouflageTitle: string;
  camouflageBody: string;
  cloakTabTitle: string;
  cloakEnabled: boolean;
  autoDetectQuestions: boolean;
  answerStyle: AnswerStyle;
  autoScrollSpeed: AutoScrollSpeed;
  teleprompterLarge: boolean;
  glanceDimmed: boolean;
  defaultAudioMode: AudioCaptureMode;
  targetRole: string;
  targetCompany: string;
}

export type ActiveNavTab = 'studio' | 'sessions' | 'vault' | 'privacy' | 'guide';

export interface VaultExportBundle {
  version: 1;
  exportedAt: number;
  sessions: Omit<InterviewSession, 'audioBlob'>[];
  knowledgeChunks: KnowledgeChunk[];
  preferences: UserPreferences;
}
