/** @jest-environment node */
import { describe, expect, it } from '@jest/globals';

import { activitySummary, startOfWeek, type ActivityRun } from '../index';

/** Local time (month is 1-based here). */
const at = (y: number, m: number, d: number, h = 8) => new Date(y, m - 1, d, h).getTime();
const run = (t: number, km = 5, min = 25): ActivityRun => ({ startedAt: t, distance: km * 1000, runSec: min * 60 });

// Sunday 6 December 2026, evening
const NOW = at(2026, 12, 6, 19);

describe('startOfWeek', () => {
  it('is local midnight on Monday', () => {
    expect(startOfWeek(NOW)).toBe(at(2026, 11, 30, 0));
    expect(startOfWeek(at(2026, 11, 30, 0))).toBe(at(2026, 11, 30, 0));
    expect(startOfWeek(at(2026, 11, 29, 23))).toBe(at(2026, 11, 23, 0));
    expect(new Date(startOfWeek(at(2026, 3, 31))).getDay()).toBe(1); // across a DST change in many zones
  });
});

describe('activitySummary', () => {
  it('totals this week and lists the last weeks oldest first, empty weeks included', () => {
    const s = activitySummary(
      [run(at(2026, 12, 1), 5, 26), run(at(2026, 12, 6), 8, 44), run(at(2026, 11, 24), 6, 30), run(at(2026, 11, 2), 4, 20)],
      NOW,
      8,
    );
    expect(s.thisWeek).toEqual({ start: at(2026, 11, 30, 0), runs: 2, distance: 13_000, runSec: 70 * 60 });
    expect(s.weeks).toHaveLength(8);
    expect(s.weeks.map((w) => w.runs)).toEqual([0, 0, 0, 1, 0, 0, 1, 2]);
    expect(s.weeks[0].start).toBe(at(2026, 10, 12, 0));
    for (let i = 1; i < 8; i++) expect(new Date(s.weeks[i].start).getDay()).toBe(1);
    expect(s.allTime).toEqual({ runs: 4, distance: 23_000, runSec: 120 * 60 });
  });

  it('counts the week streak, which survives a week without a run yet', () => {
    const weeks = [at(2026, 11, 10), at(2026, 11, 17), at(2026, 11, 24)].map((t) => run(t));
    expect(activitySummary(weeks, NOW).streakWeeks).toBe(3); // nothing this week yet
    expect(activitySummary([...weeks, run(at(2026, 12, 2))], NOW).streakWeeks).toBe(4);
    expect(activitySummary([run(at(2026, 11, 10)), run(at(2026, 11, 24))], NOW).streakWeeks).toBe(1); // a gap ends it
    expect(activitySummary([run(at(2026, 11, 10))], NOW).streakWeeks).toBe(0);
    expect(activitySummary([], NOW)).toMatchObject({ streakWeeks: 0, allTime: { runs: 0, distance: 0, runSec: 0 } });
  });

  it('ignores runs after this week and bad numbers', () => {
    const s = activitySummary([run(at(2026, 12, 8)), { startedAt: at(2026, 12, 2), distance: Number.NaN, runSec: -5 }], NOW);
    expect(s.thisWeek).toMatchObject({ runs: 1, distance: 0, runSec: 0 });
    expect(s.allTime.runs).toBe(1);
  });
});
