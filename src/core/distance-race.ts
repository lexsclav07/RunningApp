import type { TimeProfile } from './types';

/**
 * Run time at each distance run, for racing a run by distance anywhere ("Anywhere"). The distance is the
 * filtered GPS distance, and the run time already leaves pauses out (manual ones, and auto-paused stops
 * when the run had auto-pause on).
 * - The profile starts at (0, 0), then has one point per new total distance, at the run time of the fix
 *   that reached it.
 * - A stop stays a stop: when the next total arrives, the previous point moves to the last time spent at
 *   its distance, so the ghost waits there instead of the stop being spread over the next step.
 * - The final distance keeps the first time it was reached, so standing before tapping Finish doesn't count.
 */
export class DistanceTrack {
  private readonly d: number[] = [0];
  private readonly t: number[] = [0];
  /** Run time of the latest fix that stayed at the last distance; null when the distance just moved on. */
  private held: number | null = null;

  push(total: number, runSec: number): void {
    const n = this.d.length - 1;
    if (!(total > this.d[n])) {
      this.held = runSec;
      return;
    }
    if (this.held !== null && n > 0) this.t[n] = Math.max(this.t[n], this.held);
    this.d.push(total);
    this.t.push(Math.max(this.t[n], runSec));
    this.held = null;
  }

  /** The profile so far (d strictly increasing, t non-decreasing), or null before any distance. */
  profile(): TimeProfile | null {
    return this.d.length >= 2 ? { d: [...this.d], t: [...this.t] } : null;
  }
}
