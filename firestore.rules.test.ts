/**
 * Phase 0 Security TDD Specification for QuietCue Firestore Rules.
 * Verifies all "Dirty Dozen" payloads are denied under firestore.rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read of memory chunk',
    operation: 'get',
    path: '/users/alice/memoryChunks/kb_1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email user profile create',
    operation: 'create',
    path: '/users/alice',
    auth: { uid: 'alice', email_verified: false },
    payload: { ownerId: 'alice' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user read of private memory chunk',
    operation: 'get',
    path: '/users/alice/memoryChunks/kb_1',
    auth: { uid: 'bob', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Cross-user list scraping of interview sessions',
    operation: 'list',
    path: '/users/alice/sessions',
    auth: { uid: 'bob', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity spoofing ownerId on create',
    operation: 'create',
    path: '/users/alice/memoryChunks/kb_2',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      ownerId: 'bob',
      sourceType: 'prep_note',
      title: 'Spoofed',
      content: 'Attempted impersonation',
      tags: ['test'],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Orphaned subcollection write without parent user doc',
    operation: 'create',
    path: '/users/ghostUser/memoryChunks/kb_3',
    auth: { uid: 'ghostUser', email_verified: true },
    payload: {
      ownerId: 'ghostUser',
      sourceType: 'prep_note',
      title: 'Orphan',
      content: 'Missing parent doc',
      tags: [],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Shadow field injection on create',
    operation: 'create',
    path: '/users/alice/memoryChunks/kb_4',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      ownerId: 'alice',
      sourceType: 'prep_note',
      title: 'Valid title',
      content: 'Valid content',
      tags: ['ai'],
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Shadow field injection on update',
    operation: 'update',
    path: '/users/alice/memoryChunks/kb_1',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      role: 'superadmin',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable createdAt / ownerId tampering on update',
    operation: 'update',
    path: '/users/alice/memoryChunks/kb_1',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      ownerId: 'bob',
      createdAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Client-forged timestamp on create',
    operation: 'create',
    path: '/users/alice/memoryChunks/kb_5',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      ownerId: 'alice',
      sourceType: 'prep_note',
      title: 'Forged time',
      content: 'Past timestamp',
      tags: [],
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'ID poisoning with invalid characters',
    operation: 'create',
    path: '/users/alice/memoryChunks/bad$id!name',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      ownerId: 'alice',
      sourceType: 'prep_note',
      title: 'Bad ID',
      content: 'Invalid doc ID',
      tags: [],
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Array type poisoning and oversized title',
    operation: 'create',
    path: '/users/alice/memoryChunks/kb_6',
    auth: { uid: 'alice', email_verified: true },
    payload: {
      ownerId: 'alice',
      sourceType: 'prep_note',
      title: 'A'.repeat(200),
      content: 'Poisoned tags array',
      tags: [12345],
    },
    expected: 'PERMISSION_DENIED',
  },
];
