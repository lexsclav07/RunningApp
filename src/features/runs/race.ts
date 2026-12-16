import { formatMargin, raceResult, raceTally, type GapPoint, type RaceResult } from '@/core';
import type { RunRecord } from '@/data';

/** The gap over a run, against what it raced: the ghost, or the run it was compared with. Empty when there's nothing to draw. */
export function raceSeries(run: Pick<RunRecord, 'summary'>): GapPoint[] {
  const r = run.summary?.route;
  if (!r) return [];
  if ((r.ghostSeries?.length ?? 0) >= 2) return r.ghostSeries;
  return (r.baselineSeries?.length ?? 0) >= 2 ? r.baselineSeries : [];
}

/** The newest run with a race result. Simulated runs are included; show them labelled. */
export function lastRace(runs: readonly RunRecord[]): { run: RunRecord; result: RaceResult } | null {
  let last: { run: RunRecord; result: RaceResult } | null = null;
  for (const run of runs) {
    if (last && run.startedAt <= last.run.startedAt) continue;
    const result = raceResult(run);
    if (result) last = { run, result };
  }
  return last;
}

/**
 * Wins and losses against the ghost on one route. A real route counts only real GPS runs; a sample route
 * counts its sample runs. Simulated runs never count. Null when no race counts.
 */
export function ghostRecordFor(isSampleRoute: boolean, runs: readonly RunRecord[]): { won: number; lost: number; tied: number } | null {
  const counted = runs.filter((r) => (isSampleRoute ? r.isSample : !r.isSample && r.source === 'gps'));
  const tally = raceTally(counted.map(raceResult));
  return tally.won + tally.lost + tally.tied > 0 ? tally : null;
}

/** "4–2": wins, then losses. */
export function recordText(r: { won: number; lost: number }): string {
  return `${r.won}–${r.lost}`;
}

/** "You beat your ghost by 0:14", "Your ghost won by 0:05", "Dead heat". */
export function verdict(r: RaceResult): string {
  if (r.outcome === 'tie') return 'Dead heat';
  const by = formatMargin(r.marginSec);
  return r.outcome === 'won' ? `You beat your ghost by ${by}` : `Your ghost won by ${by}`;
}

/** "Last race: you won by 0:08", "Last race: the ghost won by 0:05", "Last race: dead heat". */
export function lastRaceText(r: RaceResult): string {
  if (r.outcome === 'tie') return 'Last race: dead heat';
  return `Last race: ${r.outcome === 'won' ? 'you' : 'the ghost'} won by ${formatMargin(r.marginSec)}`;
}
