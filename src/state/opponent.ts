import { isFriendRun, type RouteRecord, type RunRecord } from '@/data';

import { countedRuns } from './counted-runs';

/** Which earlier run a route run is compared against. */
export type Opponent = 'reference' | 'best' | 'latest';

export const OPPONENT_LABEL: Record<Opponent, string> = { reference: 'Reference', best: 'Best Run', latest: 'Last Run' };

/**
 * The run to race for `opponent`: the route's reference, its fastest finish among the runs that count
 * (countedRuns: no simulated run on a real route), or its most recent run of yours that completed the
 * route (never a friend's ghost). Falls back to the reference when there is no such run.
 */
export function opponentRunId(
  route: Pick<RouteRecord, 'id' | 'referenceRunId' | 'baselineRunId' | 'isSample'>,
  runs: readonly RunRecord[],
  opponent: Opponent,
): string {
  if (opponent === 'reference') return route.referenceRunId;
  const finished = (opponent === 'best' ? countedRuns(route, runs) : runs.filter((r) => !isFriendRun(r))).filter(
    (r) => r.routeId === route.id && r.status === 'completed' && r.finishSec !== null && r.summary?.route?.completed,
  );
  if (finished.length === 0) return route.referenceRunId;
  const pick =
    opponent === 'best'
      ? finished.reduce((a, b) => (b.finishSec! < a.finishSec! || (b.finishSec === a.finishSec && b.startedAt < a.startedAt) ? b : a))
      : finished.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
  return pick.id;
}
