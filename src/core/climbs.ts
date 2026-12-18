import { timeAt } from './profile';
import type { Climb, ClimbResult, TimeProfile } from './types';

/**
 * Time (s) a run took over each climb: t(endD) − t(startD) on its time profile. Null where the profile
 * does not reach the climb's top (an unfinished run).
 */
export function climbTimes(profile: TimeProfile, climbs: readonly Climb[]): (number | null)[] {
  const reach = profile.d[profile.d.length - 1];
  return climbs.map((c) => (c.endD <= reach ? timeAt(profile, c.endD) - timeAt(profile, c.startD) : null));
}

/** Fastest time per climb over several runs' profiles (null where no run reached that climb's top). */
export function climbBests(profiles: readonly TimeProfile[], climbs: readonly Climb[]): (number | null)[] {
  const best: (number | null)[] = climbs.map(() => null);
  for (const p of profiles) {
    climbTimes(p, climbs).forEach((t, i) => {
      if (t !== null && t > 0 && (best[i] === null || t < (best[i] as number))) best[i] = t;
    });
  }
  return best;
}

/**
 * A first matched sample within this many metres of the route start counts as a step from the start at
 * run time 0, as on the (0, 0)-anchored time profile, so a climb from the very start is timed.
 */
const START_ANCHOR_M = 30;

/**
 * Times each climb live, like SplitTracker: entry and top crossings are interpolated between matched
 * samples. A climb is only timed if the run was below its start when matching began (or matching began
 * within START_ANCHOR_M of the route start), so starting half-way up a hill never produces a bogus
 * "best", and a climb from the start line gets the time History gives it (climbTimes on the profile).
 */
export class ClimbTracker {
  private readonly climbs: readonly Climb[];
  private readonly bests: readonly (number | null)[];
  private readonly entered = new Map<number, number>();
  private readonly done: ClimbResult[] = [];
  private seen = false;

  constructor(climbs: readonly Climb[], bests: readonly (number | null)[] = []) {
    this.climbs = climbs;
    this.bests = bests;
  }

  /** Advances from (prevProgress, prevRunSec) to (progress, runSec); returns climbs completed in this step. */
  update(prevProgress: number, prevRunSec: number, progress: number, runSec: number): ClimbResult[] {
    const first = !this.seen;
    this.seen = true;
    // the first sample near the start steps from (0 m, 0 s); any other first sample is only a position
    const anchored = first && progress <= START_ANCHOR_M;
    const fromD = anchored ? 0 : prevProgress;
    const fromSec = anchored ? 0 : prevRunSec;
    const span = progress - fromD;
    const at = (x: number) => fromSec + (span > 0 ? Math.min(1, Math.max(0, (x - fromD) / span)) : 0) * (runSec - fromSec);
    const out: ClimbResult[] = [];
    this.climbs.forEach((c, index) => {
      if (this.done.some((r) => r.index === index)) return;
      // entry: crossed the climb's start in this step (on a first sample, only from the route start)
      const crossed = anchored ? c.startD <= progress : !first && prevProgress < c.startD && progress >= c.startD;
      if (!this.entered.has(index) && crossed) this.entered.set(index, at(c.startD));
      const entry = this.entered.get(index);
      if (entry !== undefined && progress >= c.endD) {
        const topSec = at(c.endD);
        const sec = topSec - entry;
        const bestSec = this.bests[index] ?? null;
        const result: ClimbResult = { index, startD: c.startD, endD: c.endD, sec, topSec, bestSec, isBest: bestSec !== null && sec < bestSec };
        this.done.push(result);
        out.push(result);
      }
    });
    return out;
  }

  results(): ClimbResult[] {
    return [...this.done].sort((a, b) => a.index - b.index);
  }

  /** The previous best for climb `index`, if known. */
  bestFor(index: number): number | null {
    return this.bests[index] ?? null;
  }
}
