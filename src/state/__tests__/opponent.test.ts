import { describe, expect, it } from '@jest/globals';

import type { RunSummary } from '@/core';
import type { RunRecord } from '@/data';

import { opponentRunId } from '../opponent';

const route = { id: 'r', referenceRunId: 'ref', baselineRunId: 'ref', isSample: false };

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
    friendId: null,
    ghostId: null,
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

  it('best is never a simulated run on a real route', () => {
    const withSim = [...runs, run('sim', 7, 400, { source: 'simulated' }), run('sample', 8, 300, { source: 'simulated', isSample: true })];
    expect(opponentRunId(route, withSim, 'best')).toBe('fast');
    expect(opponentRunId(route, withSim, 'latest')).toBe('sample'); // the last run is the last run
  });

  it('on a route recorded with simulated GPS, simulated runs count; on a sample route, sample runs', () => {
    const simRoute = [run('ref', 1, 600, { source: 'simulated' }), run('sim', 2, 550, { source: 'simulated' }), run('real', 3, 580)];
    expect(opponentRunId(route, simRoute, 'best')).toBe('sim');
    const sample = [run('ref', 1, 600, { source: 'simulated', isSample: true }), run('s2', 2, 560, { source: 'simulated', isSample: true })];
    expect(opponentRunId({ ...route, isSample: true }, sample, 'best')).toBe('s2');
  });
});
