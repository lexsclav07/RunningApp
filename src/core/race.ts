import type { RunSummary, SessionMode } from './types';

/** Final gaps smaller than this (s) are a tie. */
export const DEAD_HEAT_SEC = 0.5;

/** How a run ended against the ghost, or against the reference when there was no target. */
export interface RaceResult {
  against: 'ghost' | 'reference';
  outcome: 'won' | 'lost' | 'tie';
  /** Final gap (s), positive = won. */
  marginSec: number;
}

/**
 * The result of a run that completed its route (or, in distance mode, reached the reference's distance)
 * with a comparison, else null. Recordings have none: once saved as a route, their summary measures them
 * against themselves.
 */
export function raceResult(run: { mode: SessionMode; summary: RunSummary | null }): RaceResult | null {
  const r = run.summary?.route;
  if (run.mode === 'record' || !r?.completed) return null;
  const marginSec = r.ghostFinalAdvantage ?? r.baselineFinalAdvantage;
  if (marginSec == null) return null;
  return {
    against: r.ghostFinalAdvantage != null ? 'ghost' : 'reference',
    outcome: Math.abs(marginSec) < DEAD_HEAT_SEC ? 'tie' : marginSec > 0 ? 'won' : 'lost',
    marginSec,
  };
}

/** Wins, losses and ties, leaving out runs without a result. */
export function raceTally(results: readonly (RaceResult | null)[]): { won: number; lost: number; tied: number } {
  const count = (o: RaceResult['outcome']) => results.filter((r) => r?.outcome === o).length;
  return { won: count('won'), lost: count('lost'), tied: count('tie') };
}
