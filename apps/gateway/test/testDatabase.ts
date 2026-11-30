import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { AUTH_LOOKUP_OPTIONS } from '../src/auth/authLookups.js';

/**
 * Tests inspect and arrange the users collection directly (e.g. block a user), which the
 * workspace-scope plugin would reject. This test-only alias makes those bypasses visible.
 */
export const UNSCOPED = AUTH_LOOKUP_OPTIONS;
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { ensureIndexes } from '../src/models/index.js';

// First run downloads the MongoDB binary; later runs use the cache.
export const TEST_DB_STARTUP_TIMEOUT_MS = 120_000;
const TEST_DB_NAME = 'counselflow_db';

let replSet: MongoMemoryReplSet | undefined;

/**
 * Starts a throwaway single-node replica set (tests never touch Atlas). A replica set, not a
 * standalone server, because registration uses a multi-document transaction (Chapter 3 SD 01).
 */
export async function startTestDatabase(): Promise<void> {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await connectDatabase(replSet.getUri(), TEST_DB_NAME);
  await ensureIndexes();
}

export async function stopTestDatabase(): Promise<void> {
  await disconnectDatabase();
  await replSet?.stop();
  replSet = undefined;
}

/** Empties every collection but keeps indexes, so each test starts from a clean state. */
export async function clearTestDatabase(): Promise<void> {
  const collections = await mongoose.connection.db?.collections();
  await Promise.all((collections ?? []).map((c) => c.deleteMany({})));
}
