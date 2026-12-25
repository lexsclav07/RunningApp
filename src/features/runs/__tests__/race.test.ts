import { describe, expect, it } from '@jest/globals';

import type { RaceResult, RunSummary } from '@/core';
import type { RunRecord } from '@/data';

import { friendLastRaceText, ghostRecordFor, lastRace, lastRaceText, raceSeries, recordText, verdict } from '../race';

const SERIES = [
  { d: 0, advantage: 0 },
  { d: 1000, advantage: 4 },
];

function run(id: string, o: { margin?: number | null; ghost?: number | null; at?: number; source?: 'gps' | 'simulated'; sample?: boolean; mode?: 'record' | 'route'; completed?: boolean } = {}): RunRecord {
  const route = {
    completed: o.completed ?? true,
    baselineFinalAdvantage: o.margin ?? null,
    ghostFinalAdvantage: o.ghost ?? null,
    baselineSeries: SERIES,
    ghostSeries: [],
  };
  return {
    id,
    mode: o.mode ?? 'route',
    source: o.source ?? 'gps',
    isSample: o.sample ?? false,
    startedAt: o.at ?? 0,
    summary: { route } as unknown as RunSummary,
  } as RunRecord;
}

const result = (marginSec: number, outcome: RaceResult['outcome']): RaceResult => ({ against: 'ghost', outcome, marginSec });

describe('race wording', () => {
  it('says who won and by how much', () => {
    expect(verdict(result(14, 'won'))).toBe('You beat your ghost by 0:14');
    expect(verdict(result(-5, 'lost'))).toBe('Your ghost won by 0:05');
    expect(verdict(result(0.2, 'tie'))).toBe('Dead heat');
    expect(lastRaceText(result(8, 'won'))).toBe('Last race: you won by 0:08');
    expect(lastRaceText(result(-5, 'lost'))).toBe('Last race: the ghost won by 0:05');
    expect(lastRaceText(result(0, 'tie'))).toBe('Last race: dead heat');
    expect(recordText({ won: 4, lost: 2 })).toBe('4–2');
  });

  it('names the friend in the last race against their ghost', () => {
    expect(friendLastRaceText(result(12, 'won'), 'Sam')).toBe('Last race: you beat Sam by 0:12');
    expect(friendLastRaceText(result(-6, 'lost'), 'Sam')).toBe('Last race: Sam won by 0:06');
    expect(friendLastRaceText(result(0.3, 'tie'), 'Sam')).toBe('Last race: dead heat with Sam');
  });
});

describe('ghostRecordFor', () => {
  const runs = [
    run('real-win', { margin: 5 }),
    run('real-loss', { margin: -5 }),
    run('real-tie', { margin: 0.1 }),
    run('simulated', { margin: 9, source: 'simulated' }),
    run('sample', { margin: 9, source: 'simulated', sample: true }),
    run('recording', { margin: 0, mode: 'record' }),
    run('unfinished', { margin: 3, completed: false }),
  ];

  it('counts only real GPS runs on a real route', () => {
    expect(ghostRecordFor(false, runs)).toEqual({ won: 1, lost: 1, tied: 1 });
  });

  it('counts the sample runs on a sample route', () => {
    expect(ghostRecordFor(true, runs)).toEqual({ won: 1, lost: 0, tied: 0 });
  });

  it('is null when nothing counts', () => {
    expect(ghostRecordFor(false, [run('s', { margin: 9, source: 'simulated' })])).toBeNull();
    expect(ghostRecordFor(false, [])).toBeNull();
  });
});

describe('lastRace', () => {
  it('is the newest run with a result, simulated ones included', () => {
    const runs = [
      run('old', { margin: 5, at: 1 }),
      run('sim', { margin: -5, at: 3, source: 'simulated' }),
      run('mid', { margin: 5, at: 2 }),
      run('dnf', { margin: 5, at: 4, completed: false }),
      run('recording', { margin: 0, at: 5, mode: 'record' }),
    ];
    expect(lastRace(runs)?.run.id).toBe('sim');
    expect(lastRace(runs)?.result.outcome).toBe('lost');
    expect(lastRace([])).toBeNull();
  });
});

describe('raceSeries', () => {
  it('prefers the ghost, then the raced run, and is empty for runs saved without one', () => {
    const ghost = [...SERIES, { d: 2000, advantage: 6 }];
    const of = (route: unknown) => raceSeries({ summary: { route } as RunSummary });
    expect(of({ ghostSeries: ghost, baselineSeries: SERIES })).toBe(ghost);
    expect(of({ ghostSeries: [], baselineSeries: SERIES })).toBe(SERIES);
    expect(of({ ghostSeries: [], baselineSeries: [SERIES[0]] })).toEqual([]);
    expect(of({})).toEqual([]);
    expect(of(null)).toEqual([]);
    expect(raceSeries({ summary: null })).toEqual([]);
  });
});
