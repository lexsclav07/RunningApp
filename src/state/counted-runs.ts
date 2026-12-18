import type { RouteRecord, RunRecord } from '@/data';

/**
 * The runs that count toward a route's bests (best time, hill bests, the best run to race). A sample route
 * counts its sample runs. Any other route counts real GPS runs only, so a simulated run never beats a real
 * one; when the route's own recording was simulated (made on the iOS Simulator, where no run is real), its
 * simulated runs count too. Sample runs count nowhere else.
 */
export function countedRuns<R extends Pick<RunRecord, 'id' | 'source' | 'isSample'>>(
  route: Pick<RouteRecord, 'baselineRunId' | 'isSample'>,
  runs: readonly R[],
): R[] {
  if (route.isSample) return runs.filter((r) => r.isSample);
  const simulatedRoute = runs.some((r) => r.id === route.baselineRunId && r.source === 'simulated');
  return runs.filter((r) => !r.isSample && (r.source === 'gps' || simulatedRoute));
}
