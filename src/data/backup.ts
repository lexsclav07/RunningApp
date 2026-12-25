import { insertFriendRecord, listFriends } from './friends';
import { getRoute, insertRouteRecord } from './routes';
import { getRun, getRunEvents, insertRunRecord } from './runs';
import type { SqlDb } from './sql';
import { EFFORT_MAX, type Backup, type FriendRecord, type RouteRecord } from './types';

type BackupRun = Backup['runs'][number];

/** The version this app writes; it reads this one and every earlier one. */
const BACKUP_VERSION = 2;

/** Every route, oldest first, one at a time. */
async function eachRoute(db: SqlDb, fn: (route: RouteRecord) => Promise<void>): Promise<void> {
  for (const { id } of await db.getAllAsync<{ id: string }>('SELECT id FROM routes ORDER BY created_at, id')) {
    const route = await getRoute(db, id);
    if (route) await fn(route);
  }
}

/** Every completed run with its raw events, newest first, loading one at a time (friends' ghosts too). */
async function eachRun(db: SqlDb, fn: (run: BackupRun) => Promise<void>): Promise<void> {
  for (const { id } of await db.getAllAsync<{ id: string }>("SELECT id FROM runs WHERE status = 'completed' ORDER BY started_at DESC, id")) {
    const run = await getRun(db, id);
    if (run) await fn({ ...run, events: await getRunEvents(db, id) });
  }
}

/**
 * Everything the app stores (friends, routes, runs with their raw GPS events, friends' ghosts among
 * them), as plain JSON. Files use writeBackup.
 */
export async function exportBackup(db: SqlDb, exportedAt = Date.now()): Promise<Backup> {
  const friends = await listFriends(db);
  const routes: RouteRecord[] = [];
  const runs: BackupRun[] = [];
  await eachRoute(db, async (route) => void routes.push(route));
  await eachRun(db, async (run) => void runs.push(run));
  return { version: BACKUP_VERSION, exportedAt, friends, routes, runs };
}

/**
 * Writes the backup file's text piece by piece, holding one route or run at a time, so a backup works at
 * any history size (one string of it all would pass the JavaScript engine's longest string after a few
 * hundred runs). The text is exportBackup's JSON with a line break before each route and run and before the
 * closing brackets, so it reads as the same JSON, and BackupReader can read it a line at a time. The
 * friends (few, and small) are in the first line:
 *
 *   {"version":2,"exportedAt":…,"friends":[…],"routes":[
 *   {route},
 *   {route}
 *   ],"runs":[
 *   {run with its events}
 *   ]}
 */
export async function writeBackup(db: SqlDb, write: (text: string) => Promise<void>, exportedAt = Date.now()): Promise<void> {
  const friends = await listFriends(db);
  await write(`{"version":${BACKUP_VERSION},"exportedAt":${JSON.stringify(exportedAt)},"friends":${JSON.stringify(friends)},"routes":[`);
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
const MODES = new Set(['record', 'route', 'distance']);
const SOURCES = new Set(['gps', 'simulated', 'friend']);
const isNone = (x: unknown) => x === null || x === undefined;

const validFriend = (f: unknown) => isObj(f) && isStr(f.id) && typeof f.name === 'string' && isStr(f.sentKey) && isNum(f.createdAt);

/** The friend a race of yours was against (PersistedRunConfig.friend), or none. */
const validFriendRace = (f: unknown) =>
  isNone(f) ||
  (isObj(f) &&
    isStr(f.ghostId) &&
    isStr(f.friendId) &&
    typeof f.name === 'string' &&
    isNum(f.finishSec) &&
    isNum(f.distance) &&
    typeof f.simulated === 'boolean');

/** A friend's ghost has its friend and ghost ids; no other run has either. */
const validFriendIds = (r: Obj) => (r.source === 'friend' ? isStr(r.friendId) && isStr(r.ghostId) : isNone(r.friendId) && isNone(r.ghostId));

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
    MODES.has(r.mode as string) &&
    r.status === 'completed' &&
    SOURCES.has(r.source as string) &&
    validFriendIds(r) &&
    isNum(r.startedAt) &&
    isObj(r.config) &&
    validFriendRace(r.config.friend) &&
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

/** Versions this app reads: a later one says "newer version" (as version 1 apps do for version 2). */
const readable = (version: unknown): version is 1 | 2 => version === 1 || version === BACKUP_VERSION;

/** A backup's friends: version 1 had none. */
function friendsOf(version: 1 | 2, friends: unknown): FriendRecord[] {
  if (version === 1) return [];
  if (!Array.isArray(friends) || !friends.every(validFriend)) throw new BackupError(DAMAGED);
  return friends as FriendRecord[];
}

/** A backup's whole text in one string (an earlier version's file, which is one line, or any JSON layout). */
function parseWhole(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupError(NOT_A_BACKUP);
  }
  if (!isObj(data) || !Array.isArray(data.routes) || !Array.isArray(data.runs)) throw new BackupError(NOT_A_BACKUP);
  if (!readable(data.version)) throw new BackupError(NEWER_VERSION);
  const friends = friendsOf(data.version, data.friends);
  const badRoute = data.routes.findIndex((r) => !validRoute(r));
  const badRun = data.runs.findIndex((r) => !validRun(r));
  if (badRoute !== -1 || badRun !== -1) throw new BackupError(DAMAGED);
  return {
    version: data.version,
    exportedAt: data.exportedAt as number,
    friends,
    routes: data.routes as RouteRecord[],
    runs: data.runs as BackupRun[],
  };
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
  private version: 1 | 2 = 1;
  private exportedAt = 0;
  private friends: FriendRecord[] = [];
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

  end(): Backup {
    if (this.state === 'start' || this.state === 'whole') return parseWhole(this.pending.join(''));
    const last = this.takePending();
    if (last.trim() !== '') this.line(last);
    if (this.state !== 'end') throw new BackupError(DAMAGED);
    return { version: this.version, exportedAt: this.exportedAt, friends: this.friends, routes: this.routes, runs: this.runs };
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
        if (!readable(header.version)) throw new BackupError(NEWER_VERSION);
        if (!isNum(header.exportedAt)) throw new BackupError(DAMAGED);
        this.version = header.version;
        this.exportedAt = header.exportedAt;
        this.friends = friendsOf(header.version, header.friends);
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
export function parseBackup(text: string): Backup {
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
 * Restores a backup into the database, in one transaction (all or nothing). It only adds: a friend, route
 * or run whose id is already here is kept as it is, so restoring the same backup twice changes nothing, and
 * restoring onto a phone with newer runs merges. A friend already here under another id (the same name
 * sent, `sentKey`) takes the backup's ghosts and races, and a ghost already here (the same ghost on the
 * same route, or its home row) isn't added twice. Each run's raw events come back with it, so every
 * summary can be recomputed as before.
 */
export async function importBackup(db: SqlDb, backup: Backup): Promise<RestoreResult> {
  const result: RestoreResult = { routes: 0, runs: 0, alreadyHere: 0, incomplete: 0 };
  await db.withTransactionAsync(async () => {
    // the backup's friend ids, as they are on this phone
    const friendIds = new Map<string, string>();
    const here = await db.getAllAsync<{ id: string; sent_key: string }>('SELECT id, sent_key FROM friends');
    const hereIds = new Set(here.map((f) => f.id));
    const byKey = new Map(here.map((f) => [f.sent_key, f.id]));
    for (const f of backup.friends ?? []) {
      const known = hereIds.has(f.id) ? f.id : byKey.get(f.sentKey);
      if (known === undefined) {
        await insertFriendRecord(db, f);
        hereIds.add(f.id);
        byKey.set(f.sentKey, f.id);
      }
      friendIds.set(f.id, known ?? f.id);
    }
    const friendHere = (id: string) => friendIds.get(id) ?? id;
    const runIds = new Set((await db.getAllAsync<{ id: string }>('SELECT id FROM runs')).map((r) => r.id));
    const routeIds = new Set((await db.getAllAsync<{ id: string }>('SELECT id FROM routes')).map((r) => r.id));
    const ghostKey = (ghostId: string, routeId: string | null) => `${ghostId}|${routeId ?? ''}`;
    const ghostRows = new Set(
      (await db.getAllAsync<{ ghost_id: string; route_id: string | null }>("SELECT ghost_id, route_id FROM runs WHERE source = 'friend'")).map(
        (r) => ghostKey(r.ghost_id, r.route_id),
      ),
    );
    for (const { events, ...run } of backup.runs) {
      const ghost = run.source === 'friend' && run.ghostId ? ghostKey(run.ghostId, run.routeId) : null;
      if (runIds.has(run.id) || (ghost !== null && ghostRows.has(ghost))) {
        result.alreadyHere++;
        continue;
      }
      const config = run.config.friend ? { ...run.config, friend: { ...run.config.friend, friendId: friendHere(run.config.friend.friendId) } } : run.config;
      await insertRunRecord(
        db,
        {
          ...run,
          config,
          effort: run.effort ?? null,
          note: run.note ?? null,
          friendId: run.friendId ? friendHere(run.friendId) : null,
          ghostId: run.ghostId ?? null,
        },
        events,
      );
      if (ghost !== null) ghostRows.add(ghost);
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
