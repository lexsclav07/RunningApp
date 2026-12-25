import type { GpsFix, RunSummary, SessionEvent, SessionMode } from '@/core';

import type { SqlDb, SqlParam } from './sql';
import { EFFORT_MAX, NOTE_MAX_LENGTH, type PersistedRunConfig, type RunRecord, type RunStatus, type StoredRunSource } from './types';

interface RunRow {
  id: string;
  route_id: string | null;
  mode: SessionMode;
  status: RunStatus;
  source: StoredRunSource;
  started_at: number;
  ended_at: number | null;
  config_json: string;
  summary_json: string | null;
  finish_sec: number | null;
  distance_m: number | null;
  is_sample: number;
  effort: number | null;
  note: string | null;
  friend_id: string | null;
  ghost_id: string | null;
}

interface FixRow {
  seq: number;
  t: number;
  lat: number;
  lon: number;
  h_acc: number | null;
  alt: number | null;
  v_acc: number | null;
  speed: number | null;
  course: number | null;
}

interface MarkerRow {
  seq: number;
  type: 'start' | 'pause' | 'resume' | 'finish';
  t: number;
}

const RUN_COLUMNS =
  'id, route_id, mode, status, source, started_at, ended_at, config_json, summary_json, finish_sec, distance_m, is_sample, friend_id, ghost_id';
/** Columns read into a RunRecord (RUN_COLUMNS are the ones a new run is created with). */
const RUN_SELECT = `${RUN_COLUMNS}, effort, note`;

function toRecord(r: RunRow): RunRecord {
  return {
    id: r.id,
    routeId: r.route_id,
    mode: r.mode,
    status: r.status,
    source: r.source,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    config: JSON.parse(r.config_json) as PersistedRunConfig,
    summary: r.summary_json ? (JSON.parse(r.summary_json) as RunSummary) : null,
    finishSec: r.finish_sec,
    distance: r.distance_m,
    isSample: r.is_sample === 1,
    effort: r.effort ?? null,
    note: r.note ?? null,
    friendId: r.friend_id ?? null,
    ghostId: r.ghost_id ?? null,
  };
}

/**
 * Saves a run that has just started. In a transaction of its own, so it waits for one that is open (a
 * backup restoring) instead of joining it and being rolled back with it.
 */
export async function createActiveRun(
  db: SqlDb,
  args: { id: string; startedAt: number; config: PersistedRunConfig; isSample?: boolean },
): Promise<void> {
  const { id, startedAt, config } = args;
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      `INSERT INTO runs (${RUN_COLUMNS}) VALUES (?, ?, ?, 'active', ?, ?, NULL, ?, NULL, NULL, NULL, ?, NULL, NULL)`,
      [id, config.routeId, config.mode, config.source, startedAt, JSON.stringify(config), args.isSample ? 1 : 0],
    );
  });
}

/**
 * Appends events in one transaction, continuing the run's sequence. Fixes and markers share one seq, so
 * reading them back by seq restores exactly the order the session applied them in.
 */
export async function appendEvents(db: SqlDb, runId: string, events: readonly SessionEvent[]): Promise<void> {
  if (events.length === 0) return;
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<{ last: number | null }>(
      `SELECT MAX(seq) AS last FROM (SELECT seq FROM run_fixes WHERE run_id = ? UNION ALL SELECT seq FROM run_markers WHERE run_id = ?)`,
      [runId, runId],
    );
    await insertEvents(db, runId, events, (row?.last ?? -1) + 1);
  });
}

/** Rows per INSERT: 500 fixes of 10 values each stay far below SQLite's 32,766 bound values. */
const ROWS_PER_INSERT = 500;

/** Inserts rows of `width` values each, many per statement (one statement per row is slow over the bridge). */
async function insertRows(db: SqlDb, into: string, width: number, rows: readonly SqlParam[][]): Promise<void> {
  const row = `(${Array(width).fill('?').join(', ')})`;
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const part = rows.slice(i, i + ROWS_PER_INSERT);
    await db.runAsync(`INSERT INTO ${into} VALUES ${Array(part.length).fill(row).join(', ')}`, part.flat());
  }
}

/** Writes events from sequence number `seq` on, outside any transaction of its own. */
async function insertEvents(db: SqlDb, runId: string, events: readonly SessionEvent[], seq: number): Promise<void> {
  const fixes: SqlParam[][] = [];
  const markers: SqlParam[][] = [];
  for (const e of events) {
    if (e.type === 'fix') {
      const f = e.fix;
      fixes.push([runId, seq++, f.t, f.lat, f.lon, f.hAcc, f.alt, f.vAcc, f.speed, f.course]);
    } else {
      markers.push([runId, seq++, e.type, e.t]);
    }
  }
  await insertRows(db, 'run_fixes (run_id, seq, t, lat, lon, h_acc, alt, v_acc, speed, course)', 10, fixes);
  await insertRows(db, 'run_markers (run_id, seq, type, t)', 4, markers);
}

/**
 * Inserts a run exactly as given (a restored backup), with its events, under the caller's transaction.
 * The caller makes sure the id is new. Fixes and markers already stored under that id belong to no run
 * (an interrupted restore in an earlier version could leave them); they are replaced.
 */
export async function insertRunRecord(db: SqlDb, run: RunRecord, events: readonly SessionEvent[]): Promise<void> {
  await db.runAsync('DELETE FROM run_fixes WHERE run_id = ?', [run.id]);
  await db.runAsync('DELETE FROM run_markers WHERE run_id = ?', [run.id]);
  await db.runAsync(`INSERT INTO runs (${RUN_SELECT}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    run.id,
    run.routeId,
    run.mode,
    run.status,
    run.source,
    run.startedAt,
    run.endedAt,
    JSON.stringify(run.config),
    run.summary ? JSON.stringify(run.summary) : null,
    run.finishSec,
    run.distance,
    run.isSample ? 1 : 0,
    run.friendId ?? null,
    run.ghostId ?? null,
    run.effort ?? null,
    run.note ?? null,
  ]);
  await insertEvents(db, run.id, events, 0);
}

/** All events of a run in the order they were applied. */
export async function getRunEvents(db: SqlDb, runId: string): Promise<SessionEvent[]> {
  const fixes = await db.getAllAsync<FixRow>(
    'SELECT seq, t, lat, lon, h_acc, alt, v_acc, speed, course FROM run_fixes WHERE run_id = ? ORDER BY seq',
    [runId],
  );
  const markers = await db.getAllAsync<MarkerRow>('SELECT seq, type, t FROM run_markers WHERE run_id = ? ORDER BY seq', [runId]);
  const out: { seq: number; e: SessionEvent }[] = [];
  for (const f of fixes) {
    const fix: GpsFix = { t: f.t, lat: f.lat, lon: f.lon, hAcc: f.h_acc, alt: f.alt, vAcc: f.v_acc, speed: f.speed, course: f.course };
    out.push({ seq: f.seq, e: { type: 'fix', fix } });
  }
  for (const m of markers) out.push({ seq: m.seq, e: { type: m.type, t: m.t } });
  out.sort((a, b) => a.seq - b.seq);
  return out.map((x) => x.e);
}

/**
 * The run left active by an interrupted session (crash, iOS termination), with its events. Sample runs
 * are never live (a simulated live run is not sample data), so one left active by sample data loading in
 * an earlier version is not resumed; Remove Sample Data deletes it.
 */
export async function getActiveRun(db: SqlDb): Promise<{ run: RunRecord; events: SessionEvent[] } | null> {
  const row = await db.getFirstAsync<RunRow>(
    `SELECT ${RUN_SELECT} FROM runs WHERE status = 'active' AND is_sample = 0 ORDER BY started_at DESC LIMIT 1`,
  );
  if (!row) return null;
  return { run: toRecord(row), events: await getRunEvents(db, row.id) };
}

/** Replaces an active run's stored config (its comparison was switched mid-run), so a recovery keeps it. */
export async function setRunConfig(db: SqlDb, runId: string, config: PersistedRunConfig): Promise<void> {
  await db.runAsync("UPDATE runs SET config_json = ? WHERE id = ? AND status = 'active'", [JSON.stringify(config), runId]);
}

export async function completeRun(db: SqlDb, runId: string, summary: RunSummary, routeId?: string | null): Promise<void> {
  await db.runAsync(
    `UPDATE runs SET status = 'completed', ended_at = ?, summary_json = ?, finish_sec = ?, distance_m = ?,
       route_id = COALESCE(?, route_id) WHERE id = ?`,
    [summary.endedAt, JSON.stringify(summary), summary.route?.finishSec ?? null, summary.distance, routeId ?? null, runId],
  );
}

/** Replaces a completed run's summary (e.g. after recomputing it against its new route). */
export async function updateRunSummary(db: SqlDb, runId: string, summary: RunSummary, routeId?: string | null): Promise<void> {
  await db.runAsync(
    'UPDATE runs SET summary_json = ?, finish_sec = ?, distance_m = ?, route_id = COALESCE(?, route_id) WHERE id = ?',
    [JSON.stringify(summary), summary.route?.finishSec ?? null, summary.distance, routeId ?? null, runId],
  );
}

/**
 * Sets how a run felt and/or its note; a field left out is unchanged. Effort is rounded and must be
 * 1…EFFORT_MAX (or null to clear); a note is trimmed, capped at NOTE_MAX_LENGTH, and empty means none.
 */
export async function updateRunNotes(db: SqlDb, runId: string, patch: { effort?: number | null; note?: string | null }): Promise<void> {
  if (patch.effort !== undefined) {
    const effort = patch.effort === null ? null : Math.round(patch.effort);
    if (effort !== null && !(effort >= 1 && effort <= EFFORT_MAX)) throw new RangeError(`Effort must be 1–${EFFORT_MAX}`);
    await db.runAsync('UPDATE runs SET effort = ? WHERE id = ?', [effort, runId]);
  }
  if (patch.note !== undefined) {
    const note = patch.note?.trim().slice(0, NOTE_MAX_LENGTH) || null;
    await db.runAsync('UPDATE runs SET note = ? WHERE id = ?', [note, runId]);
  }
}

/** Deletes a run and everything recorded for it. */
export async function deleteRun(db: SqlDb, runId: string): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM run_fixes WHERE run_id = ?', [runId]);
    await db.runAsync('DELETE FROM run_markers WHERE run_id = ?', [runId]);
    await db.runAsync('DELETE FROM runs WHERE id = ?', [runId]);
  });
}

/** Discarding an unfinished run removes it entirely. */
export const discardRun = deleteRun;

export async function getRun(db: SqlDb, id: string): Promise<RunRecord | null> {
  const row = await db.getFirstAsync<RunRow>(`SELECT ${RUN_SELECT} FROM runs WHERE id = ?`, [id]);
  return row ? toRecord(row) : null;
}

/**
 * Runs, newest first. Friends' ghosts (source 'friend') are left out unless `friends` asks for them
 * ('only' or 'include'), so a list of runs is always yours: their runs never reach a best, a total or a
 * choice of what to race by accident. `routeId: null` asks for the runs on no route.
 */
export async function listRuns(
  db: SqlDb,
  filter: { routeId?: string | null; status?: RunStatus; friends?: 'exclude' | 'only' | 'include' } = {},
): Promise<RunRecord[]> {
  const where: string[] = [];
  const params: SqlParam[] = [];
  const friends = filter.friends ?? 'exclude';
  if (friends === 'exclude') where.push("source <> 'friend'");
  else if (friends === 'only') where.push("source = 'friend'");
  if (filter.routeId === null) where.push('route_id IS NULL');
  else if (filter.routeId !== undefined) {
    where.push('route_id = ?');
    params.push(filter.routeId);
  }
  if (filter.status !== undefined) {
    where.push('status = ?');
    params.push(filter.status);
  }
  const rows = await db.getAllAsync<RunRow>(
    `SELECT ${RUN_SELECT} FROM runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY started_at DESC`,
    params,
  );
  return rows.map(toRecord);
}

/**
 * The newest finished recording that never became a route (the app was ended on "Name Your Route"), sample
 * runs and friends' ghosts (a ghost's home row has no route either) aside; null when there is none. One
 * indexed row, so it is cheap to ask at every launch.
 */
export async function getUnsavedRecordingId(db: SqlDb): Promise<string | null> {
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM runs WHERE status = 'completed' AND mode = 'record' AND route_id IS NULL AND is_sample = 0
        AND source <> 'friend'
      ORDER BY started_at DESC LIMIT 1`,
  );
  return row?.id ?? null;
}

/** Copies a run (row, fixes, markers) under a new id and route. A friend's ghost stays that friend's ghost. */
export async function copyRun(db: SqlDb, runId: string, newRunId: string, routeId: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO runs (${RUN_SELECT}) SELECT ?, ?, mode, status, source, started_at, ended_at, config_json, summary_json,
       finish_sec, distance_m, is_sample, friend_id, ghost_id, effort, note FROM runs WHERE id = ?`,
    [newRunId, routeId, runId],
  );
  await db.runAsync(
    `INSERT INTO run_fixes (run_id, seq, t, lat, lon, h_acc, alt, v_acc, speed, course)
       SELECT ?, seq, t, lat, lon, h_acc, alt, v_acc, speed, course FROM run_fixes WHERE run_id = ?`,
    [newRunId, runId],
  );
  await db.runAsync(
    'INSERT INTO run_markers (run_id, seq, type, t) SELECT ?, seq, type, t FROM run_markers WHERE run_id = ?',
    [newRunId, runId],
  );
}
