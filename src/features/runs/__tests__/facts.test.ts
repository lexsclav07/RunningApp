import { describe, expect, it } from '@jest/globals';

import { facts, sampleTag } from '../facts';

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
