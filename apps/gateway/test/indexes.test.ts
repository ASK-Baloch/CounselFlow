import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_DB_STARTUP_TIMEOUT_MS, startTestDatabase, stopTestDatabase } from './testDatabase.js';

interface IndexInfo {
  key: Record<string, number>;
  unique?: boolean;
  expireAfterSeconds?: number;
}

// Chapter 3 index summary for the account collections, adjusted by deviations C6 and C7
// (tokenHash replaces jwtToken/tokenCode) and the familyId/userId lookups they require.
const EXPECTED_INDEXES: Record<string, IndexInfo[]> = {
  workspaces: [{ key: { _id: 1 } }],
  users: [{ key: { _id: 1 } }, { key: { email: 1 }, unique: true }, { key: { workspaceId: 1 } }],
  sessions: [
    { key: { _id: 1 } },
    { key: { userId: 1 } },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    { key: { tokenHash: 1 }, unique: true },
    { key: { familyId: 1 } },
  ],
  password_reset_tokens: [
    { key: { _id: 1 } },
    { key: { tokenHash: 1 }, unique: true },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    { key: { userId: 1 } },
  ],
  // Chapter 3: workspaceId, status (compound with workspaceId), plus the listing order (SRS-15)
  // and a unique object key (C16).
  documents: [
    { key: { _id: 1 } },
    { key: { workspaceId: 1, status: 1 } },
    { key: { workspaceId: 1, uploadedAt: -1 } },
    { key: { storagePath: 1 }, unique: true },
  ],
  // ADR-009 / C18: the two claim paths, per-document lookups, and the retention TTL.
  jobs: [
    { key: { _id: 1 } },
    { key: { status: 1, runAfter: 1 } },
    { key: { status: 1, leaseExpiresAt: 1 } },
    { key: { documentId: 1 } },
    { key: { expireAt: 1 }, expireAfterSeconds: 0 },
  ],
  // Chapter 3: workspaceId, userId, updatedAt; C27 adds the per-document list and cascade.
  conversations: [
    { key: { _id: 1 } },
    { key: { workspaceId: 1, userId: 1, updatedAt: -1 } },
    { key: { workspaceId: 1, activeDocumentId: 1, userId: 1, updatedAt: -1 } },
  ],
  // Chapter 3: conversationId, timestamp, compound with workspaceId (C27).
  messages: [{ key: { _id: 1 } }, { key: { workspaceId: 1, conversationId: 1, timestamp: 1 } }],
};

function normalise(indexes: IndexInfo[]): string[] {
  return indexes
    .map((i) =>
      JSON.stringify({
        key: i.key,
        unique: i.unique ?? false,
        ttl: i.expireAfterSeconds ?? null,
      }),
    )
    .sort();
}

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);

describe('index registry (Chapter 3)', () => {
  it.each(Object.keys(EXPECTED_INDEXES))('%s has exactly the expected indexes', async (name) => {
    const db = mongoose.connection.db;
    if (!db) throw new Error('database not connected');
    const actual = (await db.collection(name).indexes()) as IndexInfo[];
    const expected = EXPECTED_INDEXES[name] ?? [];
    expect(normalise(actual)).toEqual(normalise(expected));
  });
});
