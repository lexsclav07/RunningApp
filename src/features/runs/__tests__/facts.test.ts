import { describe, expect, it } from '@jest/globals';

import { formatTime } from '@/ui/dates';

import { facts, sampleTag, timesToTellApart } from '../facts';

describe('facts', () => {
  it('joins what there is, and breaks lines only between facts', () => {
    expect(facts('3 runs', null, 'Ghost 1–1', undefined, '5 days ago')).toBe('3\u00a0runs\u00a0· Ghost\u00a01\u2060–\u20601\u00a0· 5\u00a0days\u00a0ago');
  });

  it('is empty without facts', () => {
    expect(facts(null, undefined, '')).toBe('');
  });
});

describe('sampleTag', () => {
  it('labels sample data once', () => {
    expect(sampleTag({ name: 'My Loop', isSample: true })).toBe('Sample');
    expect(sampleTag({ name: 'Sample · Riverside Hills', isSample: true })).toBeNull();
    expect(sampleTag({ name: 'My Loop', isSample: false })).toBeNull();
  });
});

describe('timesToTellApart', () => {
  it('gives the time of day only to runs that share their day', () => {
    const morning = new Date(2026, 10, 3, 7, 42).getTime();
    const evening = new Date(2026, 10, 3, 18, 5).getTime();
    const day = 86_400_000;
    expect(timesToTellApart([{ startedAt: evening }, { startedAt: morning }, { startedAt: morning - day }])).toEqual([
      formatTime(evening),
      formatTime(morning),
      null,
    ]);
  });
});
