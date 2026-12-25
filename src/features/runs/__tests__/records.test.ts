import { describe, expect, it } from '@jest/globals';

import type { RunSummary } from '@/core';
import type { RunRecord } from '@/data';

import { recordName, recordsFor, recordsSetByRun } from '../records';

const DAY = 86_400_000;

function run(id: string, day: number, oneKm: number, over: Partial<RunRecord> = {}): RunRecord {
  return {
    id,
    routeId: 'x',
    mode: 'route',
    status: 'completed',
    source: 'gps',
    startedAt: day * DAY,
    endedAt: day * DAY + 1_500_000,
    config: { mode: 'route', routeId: 'x', referenceRunId: 'y', targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' },
    summary: { bestEfforts: [{ distance: 1000, sec: oneKm }] } as RunSummary,
    finishSec: 1500,
    distance: 5000 + day,
    isSample: false,
    effort: null,
    note: null,
    friendId: null,
    ghostId: null,
    ...over,
  };
}

describe('records on screen', () => {
  it('names record distances', () => {
    expect([1000, 5000, 10000, 21097.5, 42195].map(recordName)).toEqual(['1 km', '5 km', '10 km', 'Half Marathon', 'Marathon']);
  });

  it('come from real runs; simulated runs neither count nor set records', () => {
    const real = run('a', 1, 300);
    const sim = run('s', 2, 200, { source: 'simulated' });
    const r = recordsFor([real, sim])!;
    expect(r.sample).toBe(false);
    expect(r.records.fastest[0]).toMatchObject({ runId: 'a', sec: 300 });
    expect(recordsSetByRun(sim, [real, sim])).toBeNull();
    expect(recordsSetByRun(real, [real, sim])).toEqual({ distances: [1000], longest: true });
  });

  it('sample runs are compared only with sample runs, and shown until there is a real run', () => {
    const s1 = run('s1', 1, 290, { isSample: true, source: 'simulated' });
    const s2 = run('s2', 2, 280, { isSample: true, source: 'simulated' });
    expect(recordsFor([s1, s2])).toMatchObject({ sample: true, records: { fastest: [{ runId: 's2' }] } });
    const real = run('a', 3, 310);
    expect(recordsFor([s1, s2, real])).toMatchObject({ sample: false, records: { fastest: [{ runId: 'a' }] } });
    expect(recordsSetByRun(real, [s1, s2, real])?.distances).toEqual([1000]); // samples don't hold real records
    expect(recordsSetByRun(s2, [s1, s2, real])?.distances).toEqual([1000]);
    expect(recordsFor([])).toBeNull();
  });
});
