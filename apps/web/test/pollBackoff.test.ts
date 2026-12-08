import { describe, expect, it } from 'vitest';
import {
  INITIAL_POLL_STATE,
  POLL_DELAYS_MS,
  nextPollState,
  pollDelayMs,
  statusSignature,
  type PollState,
} from '@/features/documents/pollBackoff';

function run(results: [string, number][]): number[] {
  let state: PollState = INITIAL_POLL_STATE;
  return results.map(([signature, updatedAt]) => {
    state = nextPollState(state, signature, updatedAt);
    return pollDelayMs(state);
  });
}

describe('status polling backoff (C29)', () => {
  it('backs off while statuses stay the same, capped at 30 s', () => {
    expect(POLL_DELAYS_MS).toEqual([3_000, 5_000, 10_000, 30_000]);
    expect(
      run([
        ['a:embedding', 1],
        ['a:embedding', 2],
        ['a:embedding', 3],
        ['a:embedding', 4],
        ['a:embedding', 5],
      ]),
    ).toEqual([3_000, 5_000, 10_000, 30_000, 30_000]);
  });

  it('resets to 3 s when any status changes', () => {
    expect(
      run([
        ['a:embedding', 1],
        ['a:embedding', 2],
        ['a:embedding', 3],
        ['a:ready|b:chunking', 4],
        ['a:ready|b:chunking', 5],
      ]),
    ).toEqual([3_000, 5_000, 10_000, 3_000, 5_000]);
  });

  it('advances once per new result, not on every re-render of the same result', () => {
    expect(
      run([
        ['a:embedding', 1],
        ['a:embedding', 2],
        ['a:embedding', 2],
        ['a:embedding', 2],
      ]),
    ).toEqual([3_000, 5_000, 5_000, 5_000]);
  });

  it('builds one signature per set of statuses', () => {
    expect(
      statusSignature([
        { id: 'a', status: 'ready' },
        { id: 'b', status: 'embedding' },
      ]),
    ).toBe('a:ready|b:embedding');
  });
});
