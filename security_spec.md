# QuietCue Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Owner Isolation**: Every user profile (`/users/{userId}`), memory chunk (`/users/{userId}/memoryChunks/{chunkId}`), and interview session (`/users/{userId}/sessions/{sessionId}`) can ONLY be read, created, updated, or deleted by its verified owner (`request.auth != null && request.auth.token.email_verified == true && request.auth.uid == userId`).
2. **Master Gate Relational Sync**: A `memoryChunks` or `sessions` document cannot be created or modified unless its parent `/users/{userId}` document exists and has `ownerId == request.auth.uid`.
3. **Immutable Ownership & Temporal Integrity**: `ownerId` and `createdAt` can never change after creation; `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on both create and update.
4. **Zero Shadow Fields & Bounded Volumes**: Every write enforces `hasOnly(...)` key allowlists, explicit string `.size()` ceilings, valid enum values, valid document ID regexes (`^[a-zA-Z0-9_\-]+$`), and bounded arrays with first-element type validation.
5. **No Blanket List Queries**: Every `allow list` explicitly checks `resource.data.ownerId == request.auth.uid` alongside verified path ownership.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Read**: Read `/users/alice/memoryChunks/kb_1` with `auth == null`.
2. **Unverified Email Write**: Create `/users/alice` with `email_verified: false`.
3. **Cross-User Read (PII/Memory Theft)**: Authenticated `bob` tries `get` on `/users/alice/memoryChunks/kb_1`.
4. **Cross-User List Scraping**: Authenticated `bob` tries `list` on `/users/alice/sessions`.
5. **Identity Spoofing on Create**: Authenticated `alice` tries to create `/users/alice/memoryChunks/kb_2` with `ownerId: "bob"`.
6. **Orphaned Subcollection Write (Master Gate Bypass)**: Authenticated `alice` tries to create `/users/alice/memoryChunks/kb_3` before `/users/alice` exists.
7. **Shadow Field Injection (Create)**: Create `/users/alice/memoryChunks/kb_4` with extra ghost key `isAdmin: true`.
8. **Shadow Field Injection (Update)**: Update `/users/alice/memoryChunks/kb_1` adding ghost key `role: "superadmin"`.
9. **Immutable Field Tampering**: Update `/users/alice/memoryChunks/kb_1` modifying `createdAt` or `ownerId`.
10. **Client Timestamp Forgery**: Create `/users/alice/memoryChunks/kb_5` with client-supplied past timestamp instead of `request.time`.
11. **ID Poisoning**: Create `/users/alice/memoryChunks/invalid$id!with*badchars`.
12. **Resource / Array Poisoning**: Create `/users/alice/memoryChunks/kb_6` with `title` > 160 chars or `tags` array containing > 10 entries or non-string element `[123]`.
