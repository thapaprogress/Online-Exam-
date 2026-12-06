import type {
  InterviewSession,
  KnowledgeChunk,
  UserPreferences,
  VaultExportBundle,
} from '../types';

const DB_NAME = 'quietcue_vault_v1';
const DB_VERSION = 1;

const STORE_SESSIONS = 'sessions';
const STORE_CHUNKS = 'knowledgeChunks';
const STORE_PREFS = 'preferences';

export const DEFAULT_PREFERENCES: UserPreferences = {
  id: 'default',
  camouflageTitle: 'Q4 Service Reliability — Working Notes',
  camouflageBody: `Overview
- Audit p95 API latency across edge ingress and worker pools before Q1 capacity planning.
- Standardize retry backoff and idempotency keys on async webhook consumers.

Open Action Items
1. Benchmark connection pool saturation under 2.5x peak burst load.
2. Consolidate structured tracing attributes (request_id, tenant_tier, region).
3. Review database read-replica failover runbook with on-call rotation.

Meeting Scratchpad
- Confirm rollback thresholds for canary deployment stage (error rate < 0.3%).
- Follow up on schema migration lock timings during off-peak window.`,
  cloakTabTitle: 'Working Notes — Scratchpad',
  cloakEnabled: false,
  autoDetectQuestions: true,
  answerStyle: 'concise_bullets',
  autoScrollSpeed: 'natural',
  teleprompterLarge: false,
  glanceDimmed: false,
  defaultAudioMode: 'mic_and_tab',
  targetRole: '',
  targetCompany: '',
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openVaultDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        const store = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const store = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
        store.createIndex('sessionId', 'sessionId', { unique: false });
        store.createIndex('sourceType', 'sourceType', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PREFS)) {
        db.createObjectStore(STORE_PREFS, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open local IndexedDB vault.'));
    };
  });

  return dbPromise;
}

function runTx<T>(
  storeNames: string | string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | T
): Promise<T> {
  return openVaultDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let resultValue: T;

        Promise.resolve(executor(tx))
          .then((val) => {
            resultValue = val;
          })
          .catch((err) => {
            try {
              tx.abort();
            } catch {
              // Ignore abort if already finished
            }
            reject(err);
          });

        tx.oncomplete = () => resolve(resultValue);
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
      })
  );
}

function reqToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

export async function getAllSessions(): Promise<InterviewSession[]> {
  return runTx(STORE_SESSIONS, 'readonly', async (tx) => {
    const store = tx.objectStore(STORE_SESSIONS);
    const items = await reqToPromise<InterviewSession[]>(store.getAll());
    return items.sort((a, b) => b.createdAt - a.createdAt);
  });
}

export async function saveSession(session: InterviewSession): Promise<void> {
  await runTx(STORE_SESSIONS, 'readwrite', async (tx) => {
    const store = tx.objectStore(STORE_SESSIONS);
    await reqToPromise(store.put(session));
  });
}

export async function deleteSessionAndChunks(sessionId: string): Promise<void> {
  await runTx([STORE_SESSIONS, STORE_CHUNKS], 'readwrite', async (tx) => {
    const sessionStore = tx.objectStore(STORE_SESSIONS);
    await reqToPromise(sessionStore.delete(sessionId));

    const chunkStore = tx.objectStore(STORE_CHUNKS);
    const index = chunkStore.index('sessionId');
    const matchingKeys = await reqToPromise<IDBValidKey[]>(index.getAllKeys(sessionId));
    for (const key of matchingKeys) {
      await reqToPromise(chunkStore.delete(key));
    }
  });
}

export async function getAllChunks(): Promise<KnowledgeChunk[]> {
  return runTx(STORE_CHUNKS, 'readonly', async (tx) => {
    const store = tx.objectStore(STORE_CHUNKS);
    const items = await reqToPromise<KnowledgeChunk[]>(store.getAll());
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

export async function saveChunk(chunk: KnowledgeChunk): Promise<void> {
  await runTx(STORE_CHUNKS, 'readwrite', async (tx) => {
    await reqToPromise(tx.objectStore(STORE_CHUNKS).put(chunk));
  });
}

export async function saveChunks(chunks: KnowledgeChunk[]): Promise<void> {
  if (chunks.length === 0) return;
  await runTx(STORE_CHUNKS, 'readwrite', async (tx) => {
    const store = tx.objectStore(STORE_CHUNKS);
    for (const chunk of chunks) {
      await reqToPromise(store.put(chunk));
    }
  });
}

export async function deleteChunk(chunkId: string): Promise<void> {
  await runTx(STORE_CHUNKS, 'readwrite', async (tx) => {
    await reqToPromise(tx.objectStore(STORE_CHUNKS).delete(chunkId));
  });
}

export async function getPreferences(): Promise<UserPreferences> {
  return runTx(STORE_PREFS, 'readonly', async (tx) => {
    const result = await reqToPromise<UserPreferences | undefined>(
      tx.objectStore(STORE_PREFS).get('default')
    );
    return { ...DEFAULT_PREFERENCES, ...(result ?? {}) };
  });
}

export async function savePreferences(prefs: UserPreferences): Promise<void> {
  await runTx(STORE_PREFS, 'readwrite', async (tx) => {
    await reqToPromise(tx.objectStore(STORE_PREFS).put({ ...prefs, id: 'default' }));
  });
}

export async function exportVaultData(): Promise<VaultExportBundle> {
  const [sessions, knowledgeChunks, preferences] = await Promise.all([
    getAllSessions(),
    getAllChunks(),
    getPreferences(),
  ]);

  // Strip binary audioBlobs for clean portable JSON export
  const portableSessions = sessions.map(({ audioBlob: _blob, ...rest }) => rest);

  return {
    version: 1,
    exportedAt: Date.now(),
    sessions: portableSessions,
    knowledgeChunks,
    preferences,
  };
}

export async function importVaultData(bundle: VaultExportBundle): Promise<{
  sessionsImported: number;
  chunksImported: number;
}> {
  if (!bundle || bundle.version !== 1 || !Array.isArray(bundle.sessions) || !Array.isArray(bundle.knowledgeChunks)) {
    throw new Error('Invalid QuietCue backup file format.');
  }

  await runTx([STORE_SESSIONS, STORE_CHUNKS, STORE_PREFS], 'readwrite', async (tx) => {
    const sessionStore = tx.objectStore(STORE_SESSIONS);
    for (const session of bundle.sessions) {
      if (session && typeof session.id === 'string') {
        await reqToPromise(sessionStore.put(session));
      }
    }

    const chunkStore = tx.objectStore(STORE_CHUNKS);
    for (const chunk of bundle.knowledgeChunks) {
      if (chunk && typeof chunk.id === 'string') {
        await reqToPromise(chunkStore.put(chunk));
      }
    }

    if (bundle.preferences) {
      await reqToPromise(
        tx.objectStore(STORE_PREFS).put({ ...DEFAULT_PREFERENCES, ...bundle.preferences, id: 'default' })
      );
    }
  });

  return {
    sessionsImported: bundle.sessions.length,
    chunksImported: bundle.knowledgeChunks.length,
  };
}

export async function wipeAllVaultData(): Promise<void> {
  await runTx([STORE_SESSIONS, STORE_CHUNKS, STORE_PREFS], 'readwrite', async (tx) => {
    await reqToPromise(tx.objectStore(STORE_SESSIONS).clear());
    await reqToPromise(tx.objectStore(STORE_CHUNKS).clear());
    await reqToPromise(tx.objectStore(STORE_PREFS).put(DEFAULT_PREFERENCES));
  });
}
