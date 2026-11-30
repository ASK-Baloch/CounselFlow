import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from '../src/db/connection.js';

// A throwaway in-memory MongoDB: tests never touch Atlas.
let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
}, 120_000);

afterAll(async () => {
  await disconnectDatabase();
  await mongod.stop();
});

describe('database connection', () => {
  it('reports "down" before connecting', () => {
    expect(getDatabaseStatus()).toBe('down');
  });

  it('connects to the configured database name and reports "up"', async () => {
    await connectDatabase(mongod.getUri(), 'counselflow_db');
    expect(getDatabaseStatus()).toBe('up');
    expect(mongoose.connection.db?.databaseName).toBe('counselflow_db');
  });

  it('reports "down" after disconnecting', async () => {
    await disconnectDatabase();
    expect(getDatabaseStatus()).toBe('down');
  });
});
