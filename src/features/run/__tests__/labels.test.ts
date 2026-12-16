import { describe, expect, it } from '@jest/globals';

import { ghostLabel, passLine, raceName, spokenAdvantage, statusLine } from '../labels';

describe('raceName', () => {
  it('is your ghost, unless a target exists and the unscaled run is shown', () => {
    expect(raceName('ghost', true)).toBe('ghost');
    expect(raceName('baseline', true)).toBe('reference');
    expect(raceName('baseline', false)).toBe('ghost');
  });
});

describe('statusLine', () => {
  it('says which side you are on', () => {
    expect(statusLine(12, 'ghost')).toBe('AHEAD OF GHOST');
    expect(statusLine(-12, 'ghost')).toBe('BEHIND GHOST');
    expect(statusLine(12, 'reference')).toBe('AHEAD OF REFERENCE');
    expect(statusLine(-12, 'reference')).toBe('BEHIND REFERENCE');
    expect(statusLine(1.9, 'ghost')).toBe('ON TARGET');
    expect(statusLine(-1.9, 'reference')).toBe('ON TARGET');
  });
});

describe('passLine', () => {
  it('says who passed whom', () => {
    expect(passLine('ahead', 'ghost')).toBe('PASSED YOUR GHOST');
    expect(passLine('behind', 'ghost')).toBe('GHOST PASSED YOU');
    expect(passLine('ahead', 'reference')).toBe('PASSED YOUR REFERENCE');
    expect(passLine('behind', 'reference')).toBe('REFERENCE PASSED YOU');
  });
});

describe('spokenAdvantage', () => {
  it('reads the gap in words', () => {
    expect(spokenAdvantage(12, 'ghost')).toBe('12 seconds ahead of your ghost');
    expect(spokenAdvantage(-65, 'ghost')).toBe('1 minute 5 seconds behind your ghost');
    expect(spokenAdvantage(-120, 'reference')).toBe('2 minutes behind your reference run');
    expect(spokenAdvantage(1, 'ghost')).toBe('on target with your ghost');
  });
});

describe('ghostLabel', () => {
  const race = { name: 'ghost', targetSec: null, referenceSec: 1502, opponent: 'reference' } as const;

  it('names the target, or the run being raced', () => {
    expect(ghostLabel({ ...race, targetSec: 1470 })).toBe('Ghost · target 24:30');
    expect(ghostLabel(race)).toBe('Ghost · your 25:02 reference run');
    expect(ghostLabel({ ...race, opponent: 'best' })).toBe('Ghost · your 25:02 best run');
    expect(ghostLabel({ ...race, opponent: 'latest' })).toBe('Ghost · your 25:02 last run');
  });

  it('names the unscaled run while a target exists', () => {
    expect(ghostLabel({ ...race, name: 'reference', targetSec: 1470 })).toBe('Reference · 25:02');
  });

  it('copes without a time', () => {
    expect(ghostLabel({ ...race, referenceSec: null })).toBe('Ghost · your reference run');
    expect(ghostLabel({ ...race, name: 'reference', referenceSec: null })).toBe('Reference');
  });
});
