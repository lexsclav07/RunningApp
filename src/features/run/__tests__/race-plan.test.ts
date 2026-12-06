import { describe, expect, it } from '@jest/globals';

import { makeProfile, type Climb } from '@/core';

import { racePlan } from '../race-plan';

const climb = (startD: number, endD: number): Climb => ({ startD, endD, gain: 30, avgGrade: 0.05 }) as Climb;

describe('racePlan', () => {
  it('lists each kilometre of the ghost, with its pace and whether it climbs', () => {
    // 4.5 km: 5:00/km, but 6:00/km on a climb from 1.2 to 1.8 km
    const d = Array.from({ length: 450 }, (_, i) => (i + 1) * 10);
    let t = 0;
    const ghost = makeProfile(d, d.map((x) => (t += x > 1200 && x <= 1800 ? 3.6 : 3)), 4500);
    const plan = racePlan(4500, ghost, [climb(1200, 1800)]);
    expect(plan.map((p) => p.d)).toEqual([1000, 2000, 3000, 4000, 4500]);
    expect(plan[0]).toMatchObject({ elapsed: 300, split: 300, pace: 300, climb: false });
    expect(plan[1].climb).toBe(true);
    expect(plan[1].split).toBeCloseTo(600 * 0.36 + 400 * 0.3, 6); // 600 m of it climbs
    expect(plan[4].pace).toBeCloseTo(300, 6); // the last, shorter stretch still gives a per-km pace
    expect(plan[4].elapsed).toBeCloseTo(4500 * 0.3 + 6 * 60 * 0.6 - 300 * 0.6, 6);
  });

  it('uses 500 m stretches on short routes', () => {
    const ghost = makeProfile([2400], [720], 2400);
    expect(racePlan(2400, ghost, []).map((p) => p.d)).toEqual([500, 1000, 1500, 2000, 2400]);
  });
});
