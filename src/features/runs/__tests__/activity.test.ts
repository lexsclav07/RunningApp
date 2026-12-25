import { describe, expect, it } from '@jest/globals';

import type { RunRecord } from '@/data';

import { streakText, weeklyActivity } from '../activity';

const NOW = new Date(2026, 11, 6, 19).getTime(); // Sunday
const DAY = 86_400_000;

function run(over: Partial<RunRecord>): RunRecord {
  return {
    id: 'r',
    routeId: 'x',
    mode: 'route',
    status: 'completed',
    source: 'gps',
    startedAt: NOW - DAY,
    endedAt: NOW - DAY + 1_500_000,
    config: { mode: 'route', routeId: 'x', referenceRunId: 'y', targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' },
    summary: null,
    finishSec: 1500,
    distance: 5000,
    isSample: false,
    effort: null,
    note: null,
    friendId: null,
    ghostId: null,
    ...over,
  };
}

describe('weeklyActivity', () => {
  it('counts real GPS runs only; simulated runs never count', () => {
    const a = weeklyActivity([run({}), run({ source: 'simulated' }), run({ isSample: true, source: 'simulated' })], NOW)!;
    expect(a.sample).toBe(false);
    expect(a.summary.thisWeek.runs).toBe(1);
  });

  it('shows sample runs, labelled, until there is a real one', () => {
    const a = weeklyActivity([run({ isSample: true, source: 'simulated' }), run({ source: 'simulated' })], NOW)!;
    expect(a.sample).toBe(true);
    expect(a.summary.thisWeek.runs).toBe(1);
  });

  it('counts a run once when its route was duplicated', () => {
    // a duplicated route copies its runs, start time and all
    const a = weeklyActivity([run({ id: 'copy', routeId: 'copy' }), run({}), run({ id: 'other', startedAt: NOW - 2 * DAY })], NOW)!;
    expect(a.summary.thisWeek).toMatchObject({ runs: 2, distance: 10_000 });
  });

  it('is absent with nothing to count', () => {
    expect(weeklyActivity(undefined, NOW)).toBeNull();
    expect(weeklyActivity([], NOW)).toBeNull();
    expect(weeklyActivity([run({ source: 'simulated' })], NOW)).toBeNull();
  });
});

describe('streakText', () => {
  it('encourages the next run', () => {
    const one = weeklyActivity([run({ startedAt: NOW - 8 * DAY })], NOW)!.summary;
    expect(streakText(one)).toBe('1-week streak. One run this week keeps it going.');
    const two = weeklyActivity([run({ startedAt: NOW - 8 * DAY }), run({})], NOW)!.summary;
    expect(streakText(two)).toBe('2-week streak. Every week has a run.');
    const none = weeklyActivity([run({ startedAt: NOW - 30 * DAY })], NOW)!.summary;
    expect(streakText(none)).toBe('Run once a week to start a streak.');
  });
});
