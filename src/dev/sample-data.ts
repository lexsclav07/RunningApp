import {
  buildRouteFromRecording,
  climbBests,
  computeRunProfile,
  makeRoute,
  simulateRun,
  toEvents,
  twoHills,
  type GpsFix,
  type RunSummary,
  type SessionEvent,
  type SimRoutePoint,
} from '@/core';
import {
  deleteRoute,
  deleteRun,
  insertRouteRecord,
  insertRunRecord,
  newId,
  routeGain,
  type PersistedRunConfig,
  type RouteRecord,
  type RunRecord,
  type SqlDb,
} from '@/data';
import type { RunController, StartRunOptions } from '@/state/run-controller';

/**
 * Sample data for trying the app without running: a 2.4 km loop with two steep hills and five
 * simulated runs. Everything here is flagged is_sample and shown with a "Sample" badge; simulated live
 * runs show "SIMULATED" on the run screen. None of it is real GPS.
 */
export const SAMPLE_ROUTE_NAME = 'Sample · Riverside Hills';
const SAMPLE_LENGTH = 2400;
const DAY = 86_400_000;

export function sampleRouteShape(): SimRoutePoint[] {
  return makeRoute('loop', { length: SAMPLE_LENGTH, elevation: twoHills(SAMPLE_LENGTH), origin: { lat: -33.8688, lon: 151.2093 } });
}

/** Past the end of an Anywhere race, so a simulated run reaches the friend's distance with some to spare (m). */
const ANYWHERE_SPARE_M = 300;

/** The path of a simulated Anywhere run: a loop `distance` + 300 m long, so it can finish the race. */
export function anywhereShape(distance: number): SimRoutePoint[] {
  return makeRoute('loop', { length: distance + ANYWHERE_SPARE_M, origin: { lat: -33.8688, lon: 151.2093 } });
}

/** A runner whose speed (m/s) drops on climbs and picks up a little downhill. */
export function hillRunner(base: number): (d: number, grade: number) => number {
  return (_d, grade) => Math.min(6, Math.max(1.2, base * (grade > 0 ? 1 - 3.2 * grade : 1 - 0.8 * grade)));
}

const SAMPLE_CONFIG: PersistedRunConfig = {
  mode: 'record',
  routeId: null,
  referenceRunId: null,
  targetFinishSec: null,
  primary: 'baseline',
  checkpointInterval: null,
  source: 'simulated',
};

/** A finished sample run, as it is stored: its summary measured against the sample route. */
function sampleRun(
  id: string,
  routeId: string,
  config: PersistedRunConfig,
  events: SessionEvent[],
  summary: RunSummary,
  effort: number,
  note: string | null,
): { run: RunRecord; events: SessionEvent[] } {
  const run: RunRecord = {
    id,
    routeId,
    mode: config.mode,
    status: 'completed',
    source: config.source,
    startedAt: (events[0] as { t: number }).t,
    endedAt: summary.endedAt,
    config,
    summary,
    finishSec: summary.route?.finishSec ?? null,
    distance: summary.distance,
    isSample: true,
    effort,
    note,
    friendId: null,
    ghostId: null,
  };
  return { run, events };
}

/**
 * Adds the sample route and its runs. Everything is worked out first and then written in one
 * transaction, so an app ended part-way through leaves nothing behind (never a sample run in progress).
 */
export async function seedSampleData(db: SqlDb, now = Date.now()): Promise<RouteRecord> {
  const shape = sampleRouteShape();
  const routeId = newId();
  const recId = newId();
  const first = toEvents(simulateRun(shape, { speed: hillRunner(2.85), startMs: now - 35 * DAY, seed: 101 }).fixes);
  const built = buildRouteFromRecording(first);
  const route: RouteRecord = {
    id: routeId,
    name: SAMPLE_ROUTE_NAME,
    createdAt: now,
    geometry: built.geometry,
    climbs: built.climbs,
    elevationGain: routeGain(built.geometry),
    baselineRunId: recId,
    referenceRunId: recId,
    target: null,
    comparisonMode: 'both',
    isSample: true,
  };
  const runs = [sampleRun(recId, routeId, SAMPLE_CONFIG, first, built.summary, 5, 'First time round. Took the hills steady.')];
  const later: [daysAgo: number, base: number, seed: number, effort: number, note: string | null][] = [
    [28, 2.9, 102, 6, null],
    [21, 2.97, 103, 7, 'Pushed the second hill.'],
    [13, 2.93, 104, 5, 'Tired legs, windy.'],
    [6, 3.04, 105, 8, null],
  ];
  // each run knows the best finish and hill times before it, as a real run would
  let bestSec = built.summary.route?.finishSec ?? null;
  const profiles = [built.profile];
  for (const [daysAgo, base, seed, effort, note] of later) {
    const events = toEvents(simulateRun(shape, { speed: hillRunner(base), startMs: now - daysAgo * DAY, seed }).fixes);
    const summary = computeRunProfile(built.geometry, built.climbs, built.profile, events, {
      routeBestSec: bestSec,
      climbBests: climbBests(profiles, built.climbs),
    });
    const config: PersistedRunConfig = { ...SAMPLE_CONFIG, mode: 'route', routeId, referenceRunId: recId };
    runs.push(sampleRun(newId(), routeId, config, events, summary, effort, note));
    const finish = summary.route?.finishSec ?? null;
    if (finish !== null && (bestSec === null || finish < bestSec)) bestSec = finish;
    if (summary.route?.completed) profiles.push(summary.route.profile);
  }
  await db.withTransactionAsync(async () => {
    for (const { run, events } of runs) await insertRunRecord(db, run, events);
    await insertRouteRecord(db, route);
  });
  return route;
}

export async function removeSampleData(db: SqlDb): Promise<void> {
  const routes = await db.getAllAsync<{ id: string }>('SELECT id FROM routes WHERE is_sample = 1');
  for (const r of routes) await deleteRoute(db, r.id);
  const runs = await db.getAllAsync<{ id: string }>('SELECT id FROM runs WHERE is_sample = 1');
  for (const r of runs) await deleteRun(db, r.id);
}

export async function hasSampleData(db: SqlDb): Promise<boolean> {
  return (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM routes WHERE is_sample = 1'))!.n > 0;
}

/**
 * Starts a live run fed by simulated GPS at real speed (1 fix per second, stamped with the current time),
 * following `shape` with a hill-aware runner. Holds position while paused. Returns a stop function.
 */
export async function startSimulatedRun(
  controller: RunController,
  shape: SimRoutePoint[],
  opts: Omit<StartRunOptions, 'source'> & { base?: number },
): Promise<() => void> {
  const sim = simulateRun(shape, { speed: hillRunner(opts.base ?? 3.0), startMs: 0, seed: Math.floor(Math.random() * 1e6) });
  await controller.startRun({ ...opts, source: 'simulated' });
  let k = 0;
  const id = setInterval(() => {
    const st = controller.getSnapshot();
    if (st.status !== 'active' || k >= sim.fixes.length) {
      if (st.status !== 'active') clearInterval(id);
      return;
    }
    if (st.snapshot?.phase !== 'running') return;
    const fix: GpsFix = { ...sim.fixes[k++], t: Date.now() };
    void controller.ingestFixes([fix]);
  }, 1000);
  return () => clearInterval(id);
}
