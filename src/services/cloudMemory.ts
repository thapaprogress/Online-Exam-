import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import type {
  AnswerStyle,
  AudioCaptureMode,
  AutoScrollSpeed,
  InterviewSession,
  KnowledgeChunk,
  KnowledgeSourceType,
  UserPreferences,
} from '../types';
import { DEFAULT_PREFERENCES } from './vaultDb';
import { db, handleFirestoreError, OperationType } from './firebase';

function sanitizeId(id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || `id_${Date.now()}`;
}

function toMillis(ts: unknown, fallback = Date.now()): number {
  if (typeof ts === 'number') return ts;
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as Timestamp).toMillis === 'function') {
    return (ts as Timestamp).toMillis();
  }
  return fallback;
}

function normalizeAnswerStyle(val: unknown): AnswerStyle {
  return val === 'star_framework' || val === 'technical_deep_dive' ? val : 'concise_bullets';
}

function normalizeAudioMode(val: unknown): AudioCaptureMode {
  return val === 'mic_only' ? 'mic_only' : 'mic_and_tab';
}

function normalizeScrollSpeed(val: unknown): AutoScrollSpeed {
  return val === 'off' || val === 'slow' || val === 'fast' ? val : 'natural';
}

function normalizeSourceType(val: unknown): KnowledgeSourceType {
  return val === 'interview' || val === 'star_story' ? val : 'prep_note';
}

function buildProfileFields(prefs: UserPreferences) {
  return {
    answerStyle: normalizeAnswerStyle(prefs.answerStyle),
    defaultAudioMode: normalizeAudioMode(prefs.defaultAudioMode),
    autoDetectQuestions: Boolean(prefs.autoDetectQuestions),
    autoScrollSpeed: normalizeScrollSpeed(prefs.autoScrollSpeed),
    teleprompterLarge: Boolean(prefs.teleprompterLarge),
    cloakEnabled: Boolean(prefs.cloakEnabled),
    cloakTabTitle: (prefs.cloakTabTitle || 'Working Notes').slice(0, 80),
    camouflageTitle: (prefs.camouflageTitle || 'Architecture & Sprint Notes').slice(0, 120),
    camouflageBody: (prefs.camouflageBody || '').slice(0, 4000),
    glanceDimmed: Boolean(prefs.glanceDimmed),
    targetRole: (prefs.targetRole || '').slice(0, 120),
    targetCompany: (prefs.targetCompany || '').slice(0, 120),
  };
}

export async function ensureCloudUserProfile(
  uid: string,
  fallbackPrefs: UserPreferences = DEFAULT_PREFERENCES
): Promise<UserPreferences> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        ...DEFAULT_PREFERENCES,
        ...fallbackPrefs,
        id: 'default',
        answerStyle: normalizeAnswerStyle(data.answerStyle),
        defaultAudioMode: normalizeAudioMode(data.defaultAudioMode),
        autoDetectQuestions:
          typeof data.autoDetectQuestions === 'boolean'
            ? data.autoDetectQuestions
            : fallbackPrefs.autoDetectQuestions,
        autoScrollSpeed: normalizeScrollSpeed(data.autoScrollSpeed),
        teleprompterLarge: Boolean(data.teleprompterLarge),
        cloakEnabled: Boolean(data.cloakEnabled),
        cloakTabTitle: typeof data.cloakTabTitle === 'string' ? data.cloakTabTitle : fallbackPrefs.cloakTabTitle,
        camouflageTitle:
          typeof data.camouflageTitle === 'string' ? data.camouflageTitle : fallbackPrefs.camouflageTitle,
        camouflageBody:
          typeof data.camouflageBody === 'string' ? data.camouflageBody : fallbackPrefs.camouflageBody,
        glanceDimmed: Boolean(data.glanceDimmed),
        targetRole: typeof data.targetRole === 'string' ? data.targetRole : fallbackPrefs.targetRole,
        targetCompany:
          typeof data.targetCompany === 'string' ? data.targetCompany : fallbackPrefs.targetCompany,
      };
    }

    await setDoc(userRef, {
      ownerId: uid,
      ...buildProfileFields(fallbackPrefs),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return fallbackPrefs;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function saveCloudPreferences(uid: string, prefs: UserPreferences): Promise<void> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        ownerId: uid,
        ...buildProfileFields(prefs),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    }
    await updateDoc(userRef, {
      ...buildProfileFields(prefs),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

function buildCreateMemoryChunkPayload(uid: string, chunk: KnowledgeChunk) {
  const payload: Record<string, unknown> = {
    ownerId: uid,
    sourceType: normalizeSourceType(chunk.sourceType),
    title: (chunk.title.trim() || 'Untitled Memory').slice(0, 160),
    content: (chunk.content.trim() || ' ').slice(0, 12000),
    tags: (chunk.tags ?? [])
      .filter((t) => typeof t === 'string' && t.trim().length > 0)
      .map((t) => t.trim().slice(0, 60))
      .slice(0, 10),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (chunk.sessionId) {
    payload.sessionId = sanitizeId(chunk.sessionId);
  }
  if (chunk.sessionTitle) {
    payload.sessionTitle = chunk.sessionTitle.slice(0, 160);
  }
  return payload;
}

export async function loadCloudMemoryChunks(
  uid: string,
  localChunksById: Map<string, KnowledgeChunk>
): Promise<KnowledgeChunk[]> {
  const path = `users/${uid}/memoryChunks`;
  try {
    const q = query(
      collection(db, 'users', uid, 'memoryChunks'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const localMatch = localChunksById.get(d.id);
      return {
        id: d.id,
        sourceType: normalizeSourceType(data.sourceType),
        sessionId: typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : undefined,
        sessionTitle:
          typeof data.sessionTitle === 'string' && data.sessionTitle ? data.sessionTitle : undefined,
        title: typeof data.title === 'string' ? data.title : 'Untitled Memory',
        content: typeof data.content === 'string' ? data.content : '',
        tags: Array.isArray(data.tags) ? data.tags.filter((t): t is string => typeof t === 'string') : [],
        embedding: localMatch?.embedding ?? [],
        createdAt: toMillis(data.createdAt),
        updatedAt: toMillis(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudMemoryChunk(
  uid: string,
  chunk: KnowledgeChunk,
  isUpdate = false
): Promise<void> {
  const docId = sanitizeId(chunk.id);
  const path = `users/${uid}/memoryChunks/${docId}`;
  const ref = doc(db, 'users', uid, 'memoryChunks', docId);
  try {
    await ensureCloudUserProfile(uid);
    if (isUpdate) {
      const existingSnap = await getDoc(ref);
      if (existingSnap.exists()) {
        await updateDoc(ref, {
          sourceType: normalizeSourceType(chunk.sourceType),
          title: (chunk.title.trim() || 'Untitled Memory').slice(0, 160),
          content: (chunk.content.trim() || ' ').slice(0, 12000),
          tags: (chunk.tags ?? [])
            .filter((t) => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().slice(0, 60))
            .slice(0, 10),
          updatedAt: serverTimestamp(),
        });
        return;
      }
    }
    await setDoc(ref, buildCreateMemoryChunkPayload(uid, chunk));
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function saveCloudMemoryChunksBatch(
  uid: string,
  chunks: KnowledgeChunk[]
): Promise<void> {
  if (chunks.length === 0) return;
  const basePath = `users/${uid}/memoryChunks`;
  try {
    await ensureCloudUserProfile(uid);
    for (let i = 0; i < chunks.length; i += 350) {
      const slice = chunks.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const chunk of slice) {
        const docId = sanitizeId(chunk.id);
        const ref = doc(db, 'users', uid, 'memoryChunks', docId);
        batch.set(ref, buildCreateMemoryChunkPayload(uid, chunk));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, basePath);
  }
}

export async function deleteCloudMemoryChunk(uid: string, chunkId: string): Promise<void> {
  const docId = sanitizeId(chunkId);
  const path = `users/${uid}/memoryChunks/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memoryChunks', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function buildCreateSessionPayload(uid: string, session: InterviewSession) {
  return {
    ownerId: uid,
    title: (session.title.trim() || 'Interview Session').slice(0, 160),
    company: (session.company || '').slice(0, 120),
    role: (session.role || '').slice(0, 120),
    interviewStage: (session.interviewStage || '').slice(0, 120),
    durationSec: Math.max(0, Math.min(86400, Math.round(session.durationSec || 0))),
    source: session.source === 'upload' ? 'upload' : 'live',
    status: 'ready',
    summary: (session.summary || '').slice(0, 6000),
    transcript: (session.transcript ?? []).slice(0, 500).map((t) => ({
      id: sanitizeId(t.id),
      speaker: t.speaker,
      text: (t.text || '').slice(0, 1000),
      timestampSec: Number(t.timestampSec || 0),
      createdAt: Number(t.createdAt || Date.now()),
      isQuestion: Boolean(t.isQuestion),
    })),
    keyInsights: (session.keyInsights ?? []).slice(0, 25).map((k) => ({
      category: (k.category || 'Theme').slice(0, 40),
      text: (k.text || '').slice(0, 600),
    })),
    starStories: (session.starStories ?? []).slice(0, 15).map((st) => ({
      id: sanitizeId(st.id),
      title: (st.title || '').slice(0, 160),
      situation: (st.situation || '').slice(0, 1000),
      task: (st.task || '').slice(0, 1000),
      action: (st.action || '').slice(0, 1500),
      result: (st.result || '').slice(0, 1000),
      tags: (st.tags ?? []).slice(0, 8),
      promotedToVault: Boolean(st.promotedToVault),
    })),
    qaPairs: (session.qaPairs ?? []).slice(0, 50).map((qa) => ({
      id: sanitizeId(qa.id),
      question: (qa.question || '').slice(0, 600),
      candidateAnswer: (qa.candidateAnswer || '').slice(0, 1500),
      followUpTip: (qa.followUpTip || '').slice(0, 600),
    })),
    followUpActions: (session.followUpActions ?? [])
      .filter((a) => typeof a === 'string')
      .map((a) => a.slice(0, 160))
      .slice(0, 20),
    tags: (session.tags ?? [])
      .filter((t) => typeof t === 'string')
      .map((t) => t.slice(0, 60))
      .slice(0, 15),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function loadCloudSessions(
  uid: string,
  localSessionsById: Map<string, InterviewSession>
): Promise<InterviewSession[]> {
  const path = `users/${uid}/sessions`;
  try {
    const q = query(
      collection(db, 'users', uid, 'sessions'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const localMatch = localSessionsById.get(d.id);
      return {
        id: d.id,
        title: typeof data.title === 'string' ? data.title : 'Interview Session',
        company: typeof data.company === 'string' ? data.company : '',
        role: typeof data.role === 'string' ? data.role : '',
        interviewStage: typeof data.interviewStage === 'string' ? data.interviewStage : '',
        createdAt: toMillis(data.createdAt),
        durationSec: typeof data.durationSec === 'number' ? data.durationSec : 0,
        source: data.source === 'upload' ? 'upload' : 'live',
        status: 'ready',
        transcript: Array.isArray(data.transcript) ? data.transcript : [],
        summary: typeof data.summary === 'string' ? data.summary : '',
        keyInsights: Array.isArray(data.keyInsights) ? data.keyInsights : [],
        starStories: Array.isArray(data.starStories) ? data.starStories : [],
        qaPairs: Array.isArray(data.qaPairs) ? data.qaPairs : [],
        followUpActions: Array.isArray(data.followUpActions) ? data.followUpActions : [],
        tags: Array.isArray(data.tags) ? data.tags : [],
        audioBlob: localMatch?.audioBlob,
        audioMimeType: localMatch?.audioMimeType,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudSession(
  uid: string,
  session: InterviewSession,
  isUpdate = false
): Promise<void> {
  const docId = sanitizeId(session.id);
  const path = `users/${uid}/sessions/${docId}`;
  const ref = doc(db, 'users', uid, 'sessions', docId);
  try {
    await ensureCloudUserProfile(uid);
    if (isUpdate) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        await updateDoc(ref, {
          title: (session.title.trim() || 'Interview Session').slice(0, 160),
          company: (session.company || '').slice(0, 120),
          role: (session.role || '').slice(0, 120),
          interviewStage: (session.interviewStage || '').slice(0, 120),
          summary: (session.summary || '').slice(0, 6000),
          starStories: (session.starStories ?? []).slice(0, 15).map((st) => ({
            id: sanitizeId(st.id),
            title: (st.title || '').slice(0, 160),
            situation: (st.situation || '').slice(0, 1000),
            task: (st.task || '').slice(0, 1000),
            action: (st.action || '').slice(0, 1500),
            result: (st.result || '').slice(0, 1000),
            tags: (st.tags ?? []).slice(0, 8),
            promotedToVault: Boolean(st.promotedToVault),
          })),
          tags: (session.tags ?? []).map((t) => t.slice(0, 60)).slice(0, 15),
          updatedAt: serverTimestamp(),
        });
        return;
      }
    }
    await setDoc(ref, buildCreateSessionPayload(uid, session));
  } catch (error) {
    handleFirestoreError(error, isUpdate ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteCloudSessionAndChunks(
  uid: string,
  sessionId: string,
  chunkIds: string[]
): Promise<void> {
  const docId = sanitizeId(sessionId);
  const path = `users/${uid}/sessions/${docId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'users', uid, 'sessions', docId));
    for (const cid of chunkIds.slice(0, 300)) {
      batch.delete(doc(db, 'users', uid, 'memoryChunks', sanitizeId(cid)));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function wipeCloudUserMemory(
  uid: string,
  sessionIds: string[],
  chunkIds: string[]
): Promise<void> {
  const basePath = `users/${uid}`;
  try {
    const refMap = new Map<string, ReturnType<typeof doc>>();
    for (const id of sessionIds) {
      const sanitized = sanitizeId(id);
      refMap.set(`sessions/${sanitized}`, doc(db, 'users', uid, 'sessions', sanitized));
    }
    for (const id of chunkIds) {
      const sanitized = sanitizeId(id);
      refMap.set(`memoryChunks/${sanitized}`, doc(db, 'users', uid, 'memoryChunks', sanitized));
    }

    // Also query all cloud documents so items beyond initial pagination limits are wiped
    const [sessionsSnap, chunksSnap] = await Promise.all([
      getDocs(query(collection(db, 'users', uid, 'sessions'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'users', uid, 'memoryChunks'), where('ownerId', '==', uid))),
    ]);
    for (const d of sessionsSnap.docs) {
      refMap.set(`sessions/${d.id}`, d.ref);
    }
    for (const d of chunksSnap.docs) {
      refMap.set(`memoryChunks/${d.id}`, d.ref);
    }

    const allRefs = Array.from(refMap.values());
    for (let i = 0; i < allRefs.length; i += 350) {
      const batch = writeBatch(db);
      for (const ref of allRefs.slice(i, i + 350)) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, basePath);
  }
}
