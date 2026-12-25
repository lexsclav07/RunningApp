import { getRoute, insertRouteRecord } from './routes';
import { getRun, getRunEvents, insertRunRecord } from './runs';
import type { SqlDb } from './sql';
import { EFFORT_MAX, type BackupV1, type RouteRecord } from './types';

type BackupRun = BackupV1['runs'][number];

/** Every route, oldest first, one at a time. */
async function eachRoute(db: SqlDb, fn: (route: RouteRecord) => Promise<void>): Promise<void> {
  for (const { id } of await db.getAllAsync<{ id: string }>('SELECT id FROM routes ORDER BY created_at, id')) {
    const route = await getRoute(db, id);
    if (route) await fn(route);
  }
}

/** Every completed run with its raw events, newest first, loading one at a time. */
async function eachRun(db: SqlDb, fn: (run: BackupRun) => Promise<void>): Promise<void> {
  for (const { id } of await db.getAllAsync<{ id: string }>("SELECT id FROM runs WHERE status = 'completed' ORDER BY started_at DESC, id")) {
    const run = await getRun(db, id);
    if (run) await fn({ ...run, events: await getRunEvents(db, id) });
  }
}

/** Everything the app stores (routes, runs with their raw GPS events), as plain JSON. Files use writeBackup. */
export async function exportBackup(db: SqlDb, exportedAt = Date.now()): Promise<BackupV1> {
  const routes: RouteRecord[] = [];
  const runs: BackupRun[] = [];
  await eachRoute(db, async (route) => void routes.push(route));
  await eachRun(db, async (run) => void runs.push(run));
  return { version: 1, exportedAt, routes, runs };
}

/**
 * Writes the backup file's text piece by piece, holding one route or run at a time, so a backup works at
 * any history size (one string of it all would pass the JavaScript engine's longest string after a few
 * hundred runs). The text is exportBackup's JSON with a line break before each route and run and before the
 * closing brackets, so it reads as the same JSON, and BackupReader can read it a line at a time:
 *
 *   {"version":1,"exportedAt":…,"routes":[
 *   {route},
 *   {route}
 *   ],"runs":[
 *   {run with its events}
 *   ]}
 */
export async function writeBackup(db: SqlDb, write: (text: string) => Promise<void>, exportedAt = Date.now()): Promise<void> {
  await write(`{"version":1,"exportedAt":${JSON.stringify(exportedAt)},"routes":[`);
  let n = 0;
  await eachRoute(db, (route) => write(`${n++ > 0 ? ',' : ''}\n${JSON.stringify(route)}`));
  await write('\n],"runs":[');
  n = 0;
  await eachRun(db, (run) => write(`${n++ > 0 ? ',' : ''}\n${JSON.stringify(run)}`));
  await write('\n]}');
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
const isPositive = (x: unknown) => isNum(x) && x > 0;
const MARKERS = new Set(['start', 'pause', 'resume', 'finish']);
const COMPARISON_MODES = new Set(['baseline', 'ghost', 'both']);

function validEvent(e: unknown): boolean {
  if (!isObj(e)) return false;
  if (e.type === 'fix') return isObj(e.fix) && isNum(e.fix.t) && isNum(e.fix.lat) && isNum(e.fix.lon);
  return MARKERS.has(e.type as string) && isNum(e.t);
}

/** None, or one of the known kinds with a usable number (screens resolve it while they draw). */
function validTarget(t: unknown): boolean {
  if (t === null || t === undefined) return true;
  if (!isObj(t)) return false;
  if (!(t.negativeSplitPercent === undefined || (isNum(t.negativeSplitPercent) && t.negativeSplitPercent >= 0))) return false;
  if (t.kind === 'finishTime' || t.kind === 'improvementSeconds') return isPositive(t.seconds);
  return t.kind === 'improvementPercent' && isPositive(t.percent) && (t.percent as number) < 100;
}

const validPoint = (p: unknown) => isObj(p) && isNum(p.lat) && isNum(p.lon) && isNum(p.d) && (p.ele === null || isNum(p.ele));
const validClimb = (c: unknown) =>
  isObj(c) && isNum(c.startD) && isNum(c.endD) && isNum(c.gain) && isNum(c.avgGrade) && isNum(c.maxGrade);

function validRoute(r: unknown): boolean {
  return (
    isObj(r) &&
    isStr(r.id) &&
    typeof r.name === 'string' &&
    isNum(r.createdAt) &&
    isObj(r.geometry) &&
    Array.isArray(r.geometry.points) &&
    r.geometry.points.every(validPoint) &&
    isNum(r.geometry.length) &&
    Array.isArray(r.climbs) &&
    r.climbs.every(validClimb) &&
    isStr(r.baselineRunId) &&
    isStr(r.referenceRunId) &&
    validTarget(r.target) &&
    COMPARISON_MODES.has(r.comparisonMode as string)
  );
}

const numbers = (x: unknown): x is number[] => Array.isArray(x) && x.every(isNum);

/**
 * Lenient: summaries from older versions lack later fields. Only a route summary's time profile is
 * required, as it is read to race against the run.
 */
function validSummary(s: unknown): boolean {
  if (s === null) return true;
  if (!isObj(s)) return false;
  if (s.route === null || s.route === undefined) return true;
  if (!isObj(s.route) || !isObj(s.route.profile)) return false;
  const { d, t } = s.route.profile;
  return numbers(d) && numbers(t) && d.length === t.length;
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
    validSummary(r.summary) &&
    isNumOrNull(r.finishSec) &&
    isNumOrNull(r.distance) &&
    (r.effort === null || r.effort === undefined || (Number.isInteger(r.effort) && (r.effort as number) >= 1 && (r.effort as number) <= EFFORT_MAX)) &&
    (r.note === null || r.note === undefined || typeof r.note === 'string') &&
    Array.isArray(r.events) &&
    r.events.every(validEvent)
  );
}

const NOT_A_BACKUP = 'This file isn’t a Ghost Pace backup.';
const NEWER_VERSION = 'This backup comes from a newer version of Ghost Pace. Update the app, then try again.';
const DAMAGED = 'This backup is damaged and can’t be restored.';

/** A backup's whole text in one string (an earlier version's file, which is one line, or any JSON layout). */
function parseWhole(text: string): BackupV1 {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError(NOT_A_BACKUP);
  }
  if (!isObj(data) || !Array.isArray(data.routes) || !Array.isArray(data.runs)) throw new BackupError(NOT_A_BACKUP);
  if (data.version !== 1) throw new BackupError(NEWER_VERSION);
  const badRoute = data.routes.findIndex((r) => !validRoute(r));
  const badRun = data.runs.findIndex((r) => !validRun(r));
  if (badRoute !== -1 || badRun !== -1) throw new BackupError(DAMAGED);
  return data as unknown as BackupV1;
}

/** One route or run line of writeBackup's layout ("{…}" or "{…},"), checked. */
function parseRecord(line: string, valid: (x: unknown) => boolean): unknown {
  let record: unknown;
  try {
    record = JSON.parse(line.endsWith(',') ? line.slice(0, -1) : line);
  } catch {
    throw new BackupError(DAMAGED);
  }
  if (!valid(record)) throw new BackupError(DAMAGED);
  return record;
}

/**
 * Reads a backup file from pieces of its text, split anywhere, so a large history never has to be one
 * string. A file in writeBackup's layout is read and checked a line at a time; any other text (an earlier
 * version's one-line file) is kept and read whole by end(). Throws BackupError with a message for the runner.
 */
export class BackupReader {
  private state: 'start' | 'routes' | 'runs' | 'end' | 'whole' = 'start';
  /** Text after the last line break (in 'whole' state: all of it). */
  private pending: string[] = [];
  private exportedAt = 0;
  private readonly routes: RouteRecord[] = [];
  private readonly runs: BackupRun[] = [];

  push(text: string): void {
    let from = 0;
    while (this.state !== 'whole') {
      const br = text.indexOf('\n', from);
      if (br === -1) break;
      this.pending.push(text.slice(from, br));
      from = br + 1;
      this.line(this.takePending());
    }
    if (from < text.length) this.pending.push(text.slice(from));
  }

  end(): BackupV1 {
    if (this.state === 'start' || this.state === 'whole') return parseWhole(this.pending.join(''));
    const last = this.takePending();
    if (last.trim() !== '') this.line(last);
    if (this.state !== 'end') throw new BackupError(DAMAGED);
    return { version: 1, exportedAt: this.exportedAt, routes: this.routes, runs: this.runs };
  }

  /** The text since the last line break, without a carriage return a copy may have added. */
  private takePending(): string {
    const line = this.pending.join('');
    this.pending = [];
    return line.endsWith('\r') ? line.slice(0, -1) : line;
  }

  private line(line: string): void {
    switch (this.state) {
      case 'start': {
        if (!(line.startsWith('{"version":') && line.endsWith('"routes":['))) {
          this.state = 'whole';
          this.pending = [line, '\n'];
          return;
        }
        let header: unknown;
        try {
          header = JSON.parse(`${line}]}`);
        } catch {
          throw new BackupError(NOT_A_BACKUP);
        }
        if (!isObj(header)) throw new BackupError(NOT_A_BACKUP);
        if (header.version !== 1) throw new BackupError(NEWER_VERSION);
        if (!isNum(header.exportedAt)) throw new BackupError(DAMAGED);
        this.exportedAt = header.exportedAt;
        this.state = 'routes';
        return;
      }
      case 'routes':
        if (line === '],"runs":[') this.state = 'runs';
        else this.routes.push(parseRecord(line, validRoute) as RouteRecord);
        return;
      case 'runs':
        if (line === ']}') this.state = 'end';
        else this.runs.push(parseRecord(line, validRun) as BackupRun);
        return;
      default:
        if (line.trim() !== '') throw new BackupError(DAMAGED);
    }
  }
}

/** Reads a backup file's text, checking its shape. Throws BackupError with a message for the runner. */
export function parseBackup(text: string): BackupV1 {
  const reader = new BackupReader();
  reader.push(text);
  return reader.end();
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
      await insertRunRecord(
        db,
        { ...run, effort: run.effort ?? null, note: run.note ?? null, friendId: run.friendId ?? null, ghostId: run.ghostId ?? null },
        events,
      );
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
