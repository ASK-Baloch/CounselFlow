import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { ensureIndexes } from '../src/models/index.js';

// First run downloads the MongoDB binary; later runs use the cache.
export const TEST_DB_STARTUP_TIMEOUT_MS = 120_000;
const TEST_DB_NAME = 'counselflow_db';

let mongod: MongoMemoryServer | undefined;

/** Starts a throwaway in-memory MongoDB (tests never touch Atlas) with all model indexes. */
export async function startTestDatabase(): Promise<void> {
  mongod = await MongoMemoryServer.create();
  await connectDatabase(mongod.getUri(), TEST_DB_NAME);
  await ensureIndexes();
}

export async function stopTestDatabase(): Promise<void> {
  await disconnectDatabase();
  await mongod?.stop();
  mongod = undefined;
}

/** Empties every collection but keeps indexes, so each test starts from a clean state. */
export async function clearTestDatabase(): Promise<void> {
  const collections = await mongoose.connection.db?.collections();
  await Promise.all((collections ?? []).map((c) => c.deleteMany({})));
}
