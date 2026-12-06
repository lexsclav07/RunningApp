import { buildCheckpoints, type Climb, type TimeProfile } from '@/core';

export interface PlanRow {
  /** Route distance at the end of this stretch (m). */
  d: number;
  /** The ghost's run time there (s). */
  elapsed: number;
  /** The ghost's time for this stretch (s) and its pace (s/km). */
  split: number;
  pace: number;
  /** The stretch climbs (overlaps a detected climb). */
  climb: boolean;
}

/** Kilometre plan (every 500 m on routes under 3 km): where the ghost is, and how fast it runs each stretch. */
export function racePlan(length: number, ghost: TimeProfile, climbs: readonly Climb[]): PlanRow[] {
  const interval = length < 3000 ? 500 : 1000;
  let prevD = 0;
  return buildCheckpoints(length, ghost, ghost, interval).map((cp) => {
    const from = prevD;
    prevD = cp.d;
    return {
      d: cp.d,
      elapsed: cp.targetElapsed,
      split: cp.targetSplit,
      pace: (cp.targetSplit / (cp.d - from)) * 1000,
      climb: climbs.some((c) => c.startD < cp.d && c.endD > from),
    };
  });
}
