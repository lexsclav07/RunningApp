import { formatMargin, raceResult, raceTally, type GapPoint, type RaceResult } from '@/core';
import { isFriendRace, isFriendRun, type RunRecord } from '@/data';

/** The gap over a run, against what it raced: the ghost, or the run it was compared with. Empty when there's nothing to draw. */
export function raceSeries(run: Pick<RunRecord, 'summary'>): GapPoint[] {
  const r = run.summary?.route;
  if (!r) return [];
  if ((r.ghostSeries?.length ?? 0) >= 2) return r.ghostSeries;
  return (r.baselineSeries?.length ?? 0) >= 2 ? r.baselineSeries : [];
}

/**
 * The newest run with a race result, against your own ghost, or with `friendGhostId` against that friend's
 * ghost only. Simulated runs are included; show them labelled.
 */
export function lastRace(runs: readonly RunRecord[], friendGhostId: string | null = null): { run: RunRecord; result: RaceResult } | null {
  let last: { run: RunRecord; result: RaceResult } | null = null;
  for (const run of runs) {
    if (last && run.startedAt <= last.run.startedAt) continue;
    if (isFriendRun(run) || (friendGhostId === null ? isFriendRace(run) : run.config?.friend?.ghostId !== friendGhostId)) continue;
    const result = raceResult(run);
    if (result) last = { run, result };
  }
  return last;
}

/**
 * Wins and losses against your own ghost on one route. A real route counts only real GPS runs; a sample
 * route counts its sample runs. Simulated runs never count, and nor do races against a friend's ghost.
 * Null when no race counts.
 */
export function ghostRecordFor(isSampleRoute: boolean, runs: readonly RunRecord[]): { won: number; lost: number; tied: number } | null {
  const counted = runs.filter(
    (r) => !isFriendRun(r) && !isFriendRace(r) && (isSampleRoute ? r.isSample : !r.isSample && r.source === 'gps'),
  );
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

/** "Last race: you beat Sam by 0:12", "Last race: Sam won by 0:06", "Last race: dead heat with Sam". */
export function friendLastRaceText(r: RaceResult, name: string): string {
  if (r.outcome === 'tie') return `Last race: dead heat with ${name}`;
  const by = formatMargin(r.marginSec);
  return r.outcome === 'won' ? `Last race: you beat ${name} by ${by}` : `Last race: ${name} won by ${by}`;
}

/** "Last race: you won by 0:08", "Last race: the ghost won by 0:05", "Last race: dead heat". */
export function lastRaceText(r: RaceResult): string {
  if (r.outcome === 'tie') return 'Last race: dead heat';
  return `Last race: ${r.outcome === 'won' ? 'you' : 'the ghost'} won by ${formatMargin(r.marginSec)}`;
}
