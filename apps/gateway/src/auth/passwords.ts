import { randomBytes } from 'node:crypto';
import { checkPassword, type PasswordViolation } from '@counselflow/shared';
import bcrypt from 'bcrypt';
import { COMMON_PASSWORDS } from './commonPasswords.generated.js';

const commonPasswords = new Set(COMMON_PASSWORDS);

export function isCommonPassword(lowercasedPassword: string): boolean {
  return commonPasswords.has(lowercasedPassword);
}

/** Every NIST rule (deviation C11) the password breaks, including the common-password check. */
export function passwordViolations(password: string, email: string): PasswordViolation[] {
  return checkPassword(password, email, isCommonPassword);
}

export function hashPassword(password: string, cost: number): Promise<string> {
  return bcrypt.hash(password, cost);
}

export function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

// When the email is unknown (or the account is locked) we still run one bcrypt comparison
// against a throwaway hash, so response time does not reveal whether the account exists.
const dummyHashes = new Map<number, Promise<string>>();

export async function burnPasswordCheck(password: string, cost: number): Promise<void> {
  let hash = dummyHashes.get(cost);
  if (!hash) {
    hash = bcrypt.hash(randomBytes(16).toString('hex'), cost);
    dummyHashes.set(cost, hash);
  }
  await bcrypt.compare(password, await hash);
}
