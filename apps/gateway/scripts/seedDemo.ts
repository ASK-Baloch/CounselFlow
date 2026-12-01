/**
 * npm run seed:demo — creates the demo workspace and admin (ADR-007 decision 19).
 *
 * Reads MONGODB_URI and MONGODB_DB_NAME from apps/gateway/.env, and the demo password from
 * SEED_DEMO_PASSWORD (required, never printed). SEED_DEMO_EMAIL is optional.
 * Safe to run twice: an existing demo account is left untouched.
 */
import { DEFAULT_DEMO_EMAIL, seedDemoAccount } from '../src/auth/demoSeed.js';
import { connectDatabase, disconnectDatabase } from '../src/db/connection.js';
import { ensureIndexes } from '../src/models/index.js';

const MIN_BCRYPT_COST = 12;

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME;
  const password = process.env.SEED_DEMO_PASSWORD;
  const email = process.env.SEED_DEMO_EMAIL ?? DEFAULT_DEMO_EMAIL;
  if (!uri || !dbName) throw new Error('MONGODB_URI and MONGODB_DB_NAME must be set.');
  if (!password) {
    throw new Error(
      'Set SEED_DEMO_PASSWORD (15-64 characters, not containing the email) before running seed:demo.',
    );
  }

  await connectDatabase(uri, dbName);
  try {
    await ensureIndexes();
    const result = await seedDemoAccount({
      email,
      password,
      bcryptCost: Math.max(Number(process.env.BCRYPT_COST ?? MIN_BCRYPT_COST), MIN_BCRYPT_COST),
    });
    console.log(
      result === 'created'
        ? `Demo account created: ${email} in workspace "CounselFlow Demo".`
        : `Demo account ${email} already exists; nothing changed.`,
    );
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
