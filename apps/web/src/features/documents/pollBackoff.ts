/**
 * Status polling while documents are processing (C21; deviation C29, owner decision 2026-12-08).
 *
 * Ingestion of a large contract can take minutes. Polling every 3 s throughout would spend a
 * signed-in user's request budget, so the delay backs off while nothing changes and starts again
 * at 3 s as soon as any document's status changes.
 */

export const POLL_DELAYS_MS = [3_000, 5_000, 10_000, 30_000] as const;

export interface PollState {
  /** The statuses the last poll saw, or null before the first. */
  signature: string | null;
  /** When that poll's data arrived (TanStack Query's dataUpdatedAt). */
  updatedAt: number;
  /** Index into POLL_DELAYS_MS. */
  step: number;
}

export const INITIAL_POLL_STATE: PollState = { signature: null, updatedAt: 0, step: 0 };

/** One string per set of document statuses, so any status change is a different signature. */
export function statusSignature(documents: readonly { id: string; status: string }[]): string {
  return documents.map((d) => `${d.id}:${d.status}`).join('|');
}

/**
 * Advances the backoff once per new poll result: same statuses as last time → the next, longer
 * delay (capped at the last); different statuses → back to the first delay. Calls for a result
 * already seen (same `updatedAt`) leave the state unchanged.
 */
export function nextPollState(state: PollState, signature: string, updatedAt: number): PollState {
  if (updatedAt === state.updatedAt) return state;
  if (signature !== state.signature) return { signature, updatedAt, step: 0 };
  return { signature, updatedAt, step: Math.min(state.step + 1, POLL_DELAYS_MS.length - 1) };
}

export function pollDelayMs(state: PollState): number {
  return POLL_DELAYS_MS[Math.min(state.step, POLL_DELAYS_MS.length - 1)] ?? POLL_DELAYS_MS[0];
}
