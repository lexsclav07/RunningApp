import { RunSession, buildRouteFromRecording, simulateRun, toEvents, type SimRoutePoint } from '@/core';

import { createRouteFromRun } from '../routes';
import { appendEvents, completeRun, createActiveRun } from '../runs';
import type { SqlDb } from '../sql';
import type { PersistedRunConfig } from '../types';

const RECORD: PersistedRunConfig = { mode: 'record', routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' };

/**
 * For tests: your recording of `shape` at 2.8 m/s, saved as a route named `name`, as the summary screen
 * saves one. Returns the route's id; the recording (`id`) is its baseline and reference.
 */
export async function recordRoute(
  db: SqlDb,
  shape: SimRoutePoint[],
  o: { id: string; name: string; startMs: number; seed?: number; isSample?: boolean },
): Promise<string> {
  const events = toEvents(simulateRun(shape, { speed: () => 2.8, startMs: o.startMs, seed: o.seed ?? 11 }).fixes);
  await createActiveRun(db, { id: o.id, startedAt: o.startMs, config: RECORD, isSample: o.isSample });
  await appendEvents(db, o.id, events);
  await completeRun(db, o.id, RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  const route = await createRouteFromRun(db, {
    name: o.name,
    runId: o.id,
    geometry: built.geometry,
    climbs: built.climbs,
    profileSummary: built.summary,
    isSample: o.isSample,
  });
  return route.id;
}
