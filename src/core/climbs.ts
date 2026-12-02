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
 * Times each climb live, like SplitTracker: entry and top crossings are interpolated between matched
 * samples. A climb is only timed if the run was below its start when matching began, so starting
 * half-way up a hill never produces a bogus "best".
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
    const span = progress - prevProgress;
    const at = (x: number) => prevRunSec + (span > 0 ? Math.min(1, Math.max(0, (x - prevProgress) / span)) : 0) * (runSec - prevRunSec);
    const out: ClimbResult[] = [];
    this.climbs.forEach((c, index) => {
      if (this.done.some((r) => r.index === index)) return;
      // entry: crossed the climb's start in this step (never on the very first sample)
      if (!this.entered.has(index) && !first && prevProgress < c.startD && progress >= c.startD) {
        this.entered.set(index, at(c.startD));
      }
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
