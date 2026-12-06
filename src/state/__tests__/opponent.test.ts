import { describe, expect, it } from '@jest/globals';

import type { RunSummary } from '@/core';
import type { RunRecord } from '@/data';

import { opponentRunId } from '../opponent';

const route = { id: 'r', referenceRunId: 'ref' };

function run(id: string, day: number, finishSec: number | null, over: Partial<RunRecord> = {}): RunRecord {
  return {
    id,
    routeId: 'r',
    mode: 'route',
    status: 'completed',
    source: 'gps',
    startedAt: day * 86_400_000,
    endedAt: null,
    config: { mode: 'route', routeId: 'r', referenceRunId: 'ref', targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' },
    summary: { route: { completed: finishSec !== null } } as RunSummary,
    finishSec,
    distance: 2000,
    isSample: false,
    effort: null,
    note: null,
    ...over,
  };
}

describe('opponentRunId', () => {
  const runs = [run('ref', 1, 600), run('fast', 2, 570), run('tie', 4, 570), run('dnf', 5, null), run('last', 3, 590), run('other', 6, 500, { routeId: 'x' })];

  it('reference is the route’s reference', () => {
    expect(opponentRunId(route, runs, 'reference')).toBe('ref');
  });

  it('best is the fastest finish on this route (the earlier one on a tie)', () => {
    expect(opponentRunId(route, runs, 'best')).toBe('fast');
  });

  it('last is the most recent run that completed the route', () => {
    expect(opponentRunId(route, runs, 'latest')).toBe('tie');
  });

  it('falls back to the reference with no finished runs', () => {
    expect(opponentRunId(route, [run('dnf', 5, null)], 'best')).toBe('ref');
    expect(opponentRunId(route, [], 'latest')).toBe('ref');
  });
});
