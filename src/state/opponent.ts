import type { RouteRecord, RunRecord } from '@/data';

/** Which earlier run a route run is compared against. */
export type Opponent = 'reference' | 'best' | 'latest';

export const OPPONENT_LABEL: Record<Opponent, string> = { reference: 'Reference', best: 'Best Run', latest: 'Last Run' };

/**
 * The run to race for `opponent`: the route's reference, its fastest finish, or its most recent run that
 * completed the route. Falls back to the reference when there is no such run.
 */
export function opponentRunId(route: Pick<RouteRecord, 'id' | 'referenceRunId'>, runs: readonly RunRecord[], opponent: Opponent): string {
  if (opponent === 'reference') return route.referenceRunId;
  const finished = runs.filter((r) => r.routeId === route.id && r.status === 'completed' && r.finishSec !== null && r.summary?.route?.completed);
  if (finished.length === 0) return route.referenceRunId;
  const pick =
    opponent === 'best'
      ? finished.reduce((a, b) => (b.finishSec! < a.finishSec! || (b.finishSec === a.finishSec && b.startedAt < a.startedAt) ? b : a))
      : finished.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
  return pick.id;
}
