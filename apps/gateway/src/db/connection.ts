import mongoose from 'mongoose';

export type DatabaseStatus = 'up' | 'down';

// Fail fast at boot rather than letting requests queue against an unreachable cluster.
const SERVER_SELECTION_TIMEOUT_MS = 10_000;

// Mongoose readyState 1 means "connected"; every other state is treated as unavailable.
const MONGOOSE_CONNECTED = 1;

export async function connectDatabase(uri: string, dbName: string): Promise<void> {
  await mongoose.connect(uri, {
    dbName,
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
    // Indexes are created explicitly per model, not implicitly on every boot in production.
    autoIndex: process.env.NODE_ENV !== 'production',
  });
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}

export function getDatabaseStatus(): DatabaseStatus {
  return mongoose.connection.readyState === MONGOOSE_CONNECTED ? 'up' : 'down';
}
