/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';
import { DEAD_HEAT_SEC, raceResult, raceTally } from '../race';
import type { RunSummary } from '../types';

type Route = NonNullable<RunSummary['route']>;

function summary(route: Partial<Route> | null): RunSummary {
  return {
    startedAt: 0,
    endedAt: 600_000,
    runSec: 600,
    movingSec: 600,
    wallSec: 600,
    distance: 2000,
    avgPaceSecPerKm: 300,
    pauses: [],
    gps: { fixes: 600, accepted: 600, meanAccuracy: 5, poorFraction: 0, gaps: 0, longestGapSec: 0 },
    elevation: null,
    route: route && {
      completed: true,
      finishSec: 600,
      profile: { d: [0, 2000], t: [0, 600] },
      splits: [],
      baselineFinalAdvantage: null,
      ghostFinalAdvantage: null,
      baselineSeries: [],
      ghostSeries: [],
      offRouteSec: 0,
      ...route,
    },
  };
}
const raced = (route: Partial<Route> | null) => raceResult({ mode: 'route', summary: summary(route) });

describe('raceResult', () => {
  it('is won or lost from half a second on, and a tie below', () => {
    expect(DEAD_HEAT_SEC).toBe(0.5);
    expect(raced({ ghostFinalAdvantage: 0.5 })).toEqual({ against: 'ghost', outcome: 'won', marginSec: 0.5 });
    expect(raced({ ghostFinalAdvantage: -0.5 })).toEqual({ against: 'ghost', outcome: 'lost', marginSec: -0.5 });
    expect(raced({ ghostFinalAdvantage: 0.49 })).toEqual({ against: 'ghost', outcome: 'tie', marginSec: 0.49 });
    expect(raced({ ghostFinalAdvantage: -0.49 })?.outcome).toBe('tie');
    expect(raced({ ghostFinalAdvantage: 0 })?.outcome).toBe('tie');
  });

  it('is against the ghost when there was one, else the reference', () => {
    expect(raced({ ghostFinalAdvantage: -5, baselineFinalAdvantage: 20 })).toEqual({
      against: 'ghost',
      outcome: 'lost',
      marginSec: -5,
    });
    expect(raced({ ghostFinalAdvantage: 0, baselineFinalAdvantage: 20 })?.against).toBe('ghost');
    expect(raced({ baselineFinalAdvantage: 20 })).toEqual({ against: 'reference', outcome: 'won', marginSec: 20 });
  });

  it('is null for an unfinished run, one without a route or comparison, and a recording', () => {
    expect(raced({ completed: false, finishSec: null, ghostFinalAdvantage: 12 })).toBeNull();
    expect(raced({})).toBeNull();
    expect(raced(null)).toBeNull();
    expect(raceResult({ mode: 'route', summary: null })).toBeNull();
    // a saved recording is measured against itself: always a 0 s gap
    expect(raceResult({ mode: 'record', summary: summary({ baselineFinalAdvantage: 0 }) })).toBeNull();
  });
});

describe('raceResult in a race by distance', () => {
  it('gives a result for a finished distance race and null when stopped short', () => {
    expect(raceResult({ mode: 'distance', summary: summary({ baselineFinalAdvantage: 12 }) })).toEqual({
      against: 'reference',
      outcome: 'won',
      marginSec: 12,
    });
    expect(raceResult({ mode: 'distance', summary: summary({ baselineFinalAdvantage: -6 }) })?.outcome).toBe('lost');
    expect(raceResult({ mode: 'distance', summary: summary({ completed: false, finishSec: null, baselineFinalAdvantage: -41 }) })).toBeNull();
  });
});

describe('raceTally', () => {
  it('counts the outcomes, leaving out runs without a result', () => {
    const won = raced({ ghostFinalAdvantage: 8 });
    const lost = raced({ baselineFinalAdvantage: -3 });
    const tie = raced({ ghostFinalAdvantage: 0.1 });
    expect(raceTally([won, null, lost, won, tie, null])).toEqual({ won: 2, lost: 1, tied: 1 });
    expect(raceTally([])).toEqual({ won: 0, lost: 0, tied: 0 });
  });
});
