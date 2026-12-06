import { getRoute, insertRouteRecord } from './routes';
import { getRunEvents, insertRunRecord, listRuns } from './runs';
import type { SqlDb } from './sql';
import type { BackupV1, RouteRecord } from './types';

/** Everything the app stores (routes, runs with their raw GPS events), as plain JSON. */
export async function exportBackup(db: SqlDb): Promise<BackupV1> {
  const ids = await db.getAllAsync<{ id: string }>('SELECT id FROM routes ORDER BY created_at');
  const routes = (await Promise.all(ids.map((r) => getRoute(db, r.id)))).filter((r): r is RouteRecord => r !== null);
  const runs = await listRuns(db, { status: 'completed' });
  const withEvents = [];
  for (const run of runs) withEvents.push({ ...run, events: await getRunEvents(db, run.id) });
  return { version: 1, exportedAt: Date.now(), routes, runs: withEvents };
}

/** A backup file that can't be restored; the message is written for the runner. */
export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
    Object.setPrototypeOf(this, BackupError.prototype);
  }
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isNumOrNull = (x: unknown) => x === null || x === undefined || isNum(x);
const MARKERS = new Set(['start', 'pause', 'resume', 'finish']);

function validEvent(e: unknown): boolean {
  if (!isObj(e)) return false;
  if (e.type === 'fix') return isObj(e.fix) && isNum(e.fix.t) && isNum(e.fix.lat) && isNum(e.fix.lon);
  return MARKERS.has(e.type as string) && isNum(e.t);
}

function validRoute(r: unknown): boolean {
  return (
    isObj(r) &&
    isStr(r.id) &&
    typeof r.name === 'string' &&
    isNum(r.createdAt) &&
    isObj(r.geometry) &&
    Array.isArray(r.geometry.points) &&
    isNum(r.geometry.length) &&
    Array.isArray(r.climbs) &&
    isStr(r.baselineRunId) &&
    isStr(r.referenceRunId)
  );
}

function validRun(r: unknown): boolean {
  return (
    isObj(r) &&
    isStr(r.id) &&
    (r.mode === 'record' || r.mode === 'route') &&
    r.status === 'completed' &&
    (r.source === 'gps' || r.source === 'simulated') &&
    isNum(r.startedAt) &&
    isObj(r.config) &&
    (r.summary === null || isObj(r.summary)) &&
    isNumOrNull(r.finishSec) &&
    isNumOrNull(r.distance) &&
    Array.isArray(r.events) &&
    r.events.every(validEvent)
  );
}

/** Reads a backup file's text, checking its shape. Throws BackupError with a message for the runner. */
export function parseBackup(text: string): BackupV1 {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError('This file isn’t a Ghost Pace backup.');
  }
  if (!isObj(data) || !Array.isArray(data.routes) || !Array.isArray(data.runs)) throw new BackupError('This file isn’t a Ghost Pace backup.');
  if (data.version !== 1) throw new BackupError('This backup comes from a newer version of Ghost Pace. Update the app, then try again.');
  const badRoute = data.routes.findIndex((r) => !validRoute(r));
  const badRun = data.runs.findIndex((r) => !validRun(r));
  if (badRoute !== -1 || badRun !== -1) throw new BackupError('This backup is damaged and can’t be restored.');
  return data as unknown as BackupV1;
}

export interface RestoreResult {
  routes: number;
  runs: number;
  /** Routes and runs already on this iPhone (same id), left as they are. */
  alreadyHere: number;
  /** Routes left out because their baseline or reference run is missing from both the backup and the phone. */
  incomplete: number;
}

/**
 * Restores a backup into the database, in one transaction (all or nothing). It only adds: a route or run
 * whose id is already here is kept as it is, so restoring the same backup twice changes nothing, and
 * restoring onto a phone with newer runs merges. Each run's raw events come back with it, so every
 * summary can be recomputed as before.
 */
export async function importBackup(db: SqlDb, backup: BackupV1): Promise<RestoreResult> {
  const result: RestoreResult = { routes: 0, runs: 0, alreadyHere: 0, incomplete: 0 };
  await db.withTransactionAsync(async () => {
    const runIds = new Set((await db.getAllAsync<{ id: string }>('SELECT id FROM runs')).map((r) => r.id));
    const routeIds = new Set((await db.getAllAsync<{ id: string }>('SELECT id FROM routes')).map((r) => r.id));
    for (const { events, ...run } of backup.runs) {
      if (runIds.has(run.id)) {
        result.alreadyHere++;
        continue;
      }
      await insertRunRecord(db, { ...run, effort: run.effort ?? null, note: run.note ?? null }, events);
      runIds.add(run.id);
      result.runs++;
    }
    for (const route of backup.routes) {
      if (routeIds.has(route.id)) {
        result.alreadyHere++;
        continue;
      }
      if (!runIds.has(route.baselineRunId) || !runIds.has(route.referenceRunId)) {
        result.incomplete++;
        continue;
      }
      await insertRouteRecord(db, route);
      routeIds.add(route.id);
      result.routes++;
    }
  });
  return result;
}
