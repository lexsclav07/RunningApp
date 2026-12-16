import { statusOf } from './comparison';

/** Minimum run time (s) between reported passes. */
export const PASS_GAP_SEC = 10;

/** The runner passing what they race ('ahead' = now in front of it) or being passed, at run time `runSec`. */
export interface Pass { side: 'ahead' | 'behind'; runSec: number }

/**
 * Spots the gap changing sides. Call `update` with each reading. On-target readings (within ±2 s, see
 * `statusOf`), missing ones and unreliable ones don't decide a side. The first side decided is not a pass,
 * and a change less than PASS_GAP_SEC after a reported pass is noted without being reported.
 */
export class PassDetector {
  private side: Pass['side'] | null = null;
  private lastPassSec: number | null = null;

  update(advantage: number | null, reliable: boolean, runSec: number): Pass | null {
    if (advantage === null || !reliable) return null;
    const side = statusOf(advantage);
    if (side === 'onTarget' || side === this.side) return null;
    const first = this.side === null;
    this.side = side;
    if (first || (this.lastPassSec !== null && runSec - this.lastPassSec < PASS_GAP_SEC)) return null;
    this.lastPassSec = runSec;
    return { side, runSec };
  }

  /** Forgets the side and the last pass, e.g. when the comparison switches. */
  reset(): void {
    this.side = null;
    this.lastPassSec = null;
  }
}
