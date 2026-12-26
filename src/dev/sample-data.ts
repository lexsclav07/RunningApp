import {
  buildRouteFromRecording,
  climbBests,
  computeRunProfile,
  fitGhostToRoute,
  ghostFileText,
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
  deleteFriendIfUnused,
  deleteRoute,
  deleteRun,
  insertRouteRecord,
  insertRunRecord,
  listFriends,
  newId,
  placeGhost,
  routeGain,
  sentKeyFor,
  type PersistedRunConfig,
  type RouteRecord,
  type RunRecord,
  type SqlDb,
} from '@/data';
import { commitImport, planImport } from '@/state/ghost-import';
import type { RunController, StartRunOptions } from '@/state/run-controller';

/**
 * Sample data for trying the app without running: a 2.4 km loop with two steep hills, five simulated runs
 * and a friend's ghost on it ("Sample Runner"), so both friend races can be tried without a second phone.
 * Everything here is flagged is_sample and shown with a "Sample" badge; simulated live runs show
 * "SIMULATED" on the run screen. None of it is real GPS.
 */
export const SAMPLE_ROUTE_NAME = 'Sample · Riverside Hills';
/** The sample friend: the sender of the sample ghost, and of docs/samples/sample-ghost.ghostpace. */
export const SAMPLE_FRIEND = 'Sample Runner';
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
  // Sample Runner's run of the route, as his phone would send it, a little behind your best
  const ghostEvents = toEvents(simulateRun(shape, { speed: hillRunner(2.98), startMs: now - 9 * DAY, seed: 106 }).fixes);
  const fit = fitGhostToRoute(built, ghostEvents, { autoPause: false });
  if (!fit.fits) throw new Error('The sample ghost doesn’t fit the sample route.');
  const ghostFile = ghostFileText({
    sender: SAMPLE_FRIEND,
    run: { id: newId(), startedAt: (ghostEvents[0] as { t: number }).t, finishSec: fit.finishSec, autoPause: false, simulated: true, events: ghostEvents },
    route: { name: SAMPLE_ROUTE_NAME, geometry: built.geometry, climbs: built.climbs },
  });

  await db.withTransactionAsync(async () => {
    for (const { run, events } of runs) await insertRunRecord(db, run, events);
    await insertRouteRecord(db, route);
  });
  // his ghost goes in through the import, as a file from a friend would, but only onto the sample route:
  // a sample ghost never goes on a route of yours (and the import never matches sample routes)
  const plan = await planImport(db, ghostFile, undefined, undefined, now);
  if (plan.kind !== 'ready') throw new Error('The sample ghost couldn’t be added.');
  const { ghostId } = await commitImport(db, { ...plan, fits: [] }, { kind: 'add' }, { isSample: true, now });
  await placeGhost(db, ghostId, routeId, fit.summary, fit.finishSec);
  return route;
}

/** Removes every sample route and run, the sample ghost with them, and the sample friend once nothing is left of him. */
export async function removeSampleData(db: SqlDb): Promise<void> {
  const routes = await db.getAllAsync<{ id: string }>('SELECT id FROM routes WHERE is_sample = 1');
  for (const r of routes) await deleteRoute(db, r.id);
  const runs = await db.getAllAsync<{ id: string }>('SELECT id FROM runs WHERE is_sample = 1');
  for (const r of runs) await deleteRun(db, r.id);
  // kept while a race of yours against him is
  const friend = (await listFriends(db)).find((f) => f.sentKey === sentKeyFor(SAMPLE_FRIEND));
  if (friend) await deleteFriendIfUnused(db, friend.id);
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
