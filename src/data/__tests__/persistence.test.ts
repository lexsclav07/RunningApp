/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  RunSession,
  buildRouteFromRecording,
  computeRunProfile,
  makeRoute,
  simulateRun,
  toEvents,
  type SessionEvent,
} from '@/core';

import {
  BackupReader,
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  deleteRoute,
  duplicateRoute,
  exportBackup,
  getActiveRun,
  getRoute,
  getRun,
  getRunEvents,
  getSettings,
  listRoutes,
  listRuns,
  migrate,
  replaceBaseline,
  BackupError,
  NOTE_MAX_LENGTH,
  SCHEMA_VERSION,
  importBackup,
  parseBackup,
  saveSettings,
  setReferenceRun,
  updateRunNotes,
  writeBackup,
  type PersistedRunConfig,
  type SqlDb,
} from '..';
import { openNodeDb } from '../testing/node-sqlite';

const RECORD: PersistedRunConfig = {
  mode: 'record',
  routeId: null,
  referenceRunId: null,
  targetFinishSec: null,
  primary: 'baseline',
  checkpointInterval: null,
  source: 'gps',
};

function recording(seed: number, speed = 3, length = 1200): SessionEvent[] {
  const route = makeRoute('loop', { length });
  const { fixes } = simulateRun(route, { speed: () => speed, startMs: 1_800_000_000_000, seed });
  return toEvents(fixes);
}

let dir: string;
let path: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-'));
  path = join(dir, 'test.db');
  db = await openNodeDb(path);
});

afterEach(async () => {
  await db.closeAsync().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

/** Records `events` as a completed record-mode run and saves it as a route. */
async function saveRecordedRoute(events: SessionEvent[], id = 'rec-1', isSample = false, source: 'gps' | 'simulated' = isSample ? 'simulated' : 'gps') {
  await createActiveRun(db, { id, startedAt: (events[0] as { t: number }).t, config: { ...RECORD, source }, isSample });
  await appendEvents(db, id, events);
  await completeRun(db, id, RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  const route = await createRouteFromRun(db, {
    name: 'Riverside',
    runId: id,
    geometry: built.geometry,
    climbs: built.climbs,
    profileSummary: built.summary,
    isSample,
  });
  return { route, built };
}

/** Runs `events` on `route` as a completed run. */
async function saveRouteRun(
  { route, built }: Awaited<ReturnType<typeof saveRecordedRoute>>,
  id: string,
  events: SessionEvent[],
  opts: { source: 'gps' | 'simulated'; isSample?: boolean },
) {
  const config: PersistedRunConfig = { ...RECORD, mode: 'route', routeId: route.id, referenceRunId: route.referenceRunId, source: opts.source };
  await createActiveRun(db, { id, startedAt: (events[0] as { t: number }).t, config, isSample: opts.isSample });
  await appendEvents(db, id, events);
  await completeRun(db, id, computeRunProfile(built.geometry, built.climbs, built.profile, events), route.id);
  return (await getRun(db, id))!;
}

describe('#13 A completed run persists after restarting the application', () => {
  it('reopening the database file returns the identical summary and events in order', async () => {
    const events = recording(1, 3, 2400).slice(0, 600);
    await createActiveRun(db, { id: 'run-1', startedAt: 1_800_000_000_000, config: RECORD });
    // appended in several batches, as the controller flushes them
    for (let i = 0; i < events.length; i += 37) await appendEvents(db, 'run-1', events.slice(i, i + 37));
    const summary = RunSession.replay({ mode: 'record' }, events).summary();
    await completeRun(db, 'run-1', summary);

    await db.closeAsync();
    db = await openNodeDb(path); // "restart"

    const run = await getRun(db, 'run-1');
    expect(run?.status).toBe('completed');
    expect(run?.summary).toEqual(summary);
    expect(run?.config).toEqual(RECORD);
    const back = await getRunEvents(db, 'run-1');
    expect(back).toHaveLength(600);
    expect(back).toEqual(events);
  });

  it('a long run written in one go (several statements) reads back whole and in order', async () => {
    const events = recording(24, 3, 4000);
    expect(events.length).toBeGreaterThan(1000);
    await createActiveRun(db, { id: 'long', startedAt: 1_800_000_000_000, config: RECORD });
    let writes = 0;
    const counting: SqlDb = { ...db, runAsync: (sql, params) => (writes++, db.runAsync(sql, params)) };
    await appendEvents(counting, 'long', events);
    expect(writes).toBe(Math.ceil((events.length - 2) / 500) + 1); // fixes 500 at a time, then both markers
    expect(await getRunEvents(db, 'long')).toEqual(events);
    await appendEvents(db, 'long', [{ type: 'finish', t: 1_800_000_999_000 }]);
    expect((await getRunEvents(db, 'long')).at(-1)).toEqual({ type: 'finish', t: 1_800_000_999_000 });
  });

  it('an active (interrupted) run survives a reopen and replays to the same snapshot', async () => {
    const events = recording(2).slice(0, 300);
    await createActiveRun(db, { id: 'run-2', startedAt: 1_800_000_000_000, config: RECORD });
    await appendEvents(db, 'run-2', events);
    await db.closeAsync();
    db = await openNodeDb(path);

    const active = await getActiveRun(db);
    expect(active?.run.id).toBe('run-2');
    expect(active?.events).toEqual(events);
    expect(RunSession.replay({ mode: 'record' }, active!.events).snapshot()).toEqual(
      RunSession.replay({ mode: 'record' }, events).snapshot(),
    );
  });
});

describe('routes and references', () => {
  it('creating a route links the recording as baseline and reference with a complete profile', async () => {
    const { route } = await saveRecordedRoute(recording(3));
    expect(route.baselineRunId).toBe('rec-1');
    expect(route.referenceRunId).toBe('rec-1');
    const run = await getRun(db, 'rec-1');
    expect(run?.routeId).toBe(route.id);
    expect(run?.summary?.route?.completed).toBe(true);
    expect(run?.finishSec).not.toBeNull();
    const [item] = await listRoutes(db);
    expect(item).toMatchObject({ id: route.id, name: 'Riverside', runCount: 1 });
    expect(item.bestSec).toBeCloseTo(run!.finishSec!, 6);
  });

  it('completing another run never changes the baseline; references change only explicitly', async () => {
    const { route, built } = await saveRecordedRoute(recording(4));
    const second = recording(5, 3.2);
    await createActiveRun(db, {
      id: 'run-b',
      startedAt: 1_800_000_000_000,
      config: { ...RECORD, mode: 'route', routeId: route.id, referenceRunId: 'rec-1' },
    });
    await appendEvents(db, 'run-b', second);
    const summary = RunSession.replay(
      { mode: 'route', route: { geometry: built.geometry, climbs: built.climbs }, reference: built.profile },
      second,
    ).summary();
    await completeRun(db, 'run-b', summary, route.id);

    expect((await getRoute(db, route.id))?.baselineRunId).toBe('rec-1');
    await setReferenceRun(db, route.id, 'run-b');
    const after = await getRoute(db, route.id);
    expect(after?.referenceRunId).toBe('run-b');
    expect(after?.baselineRunId).toBe('rec-1');
    await replaceBaseline(db, route.id, 'run-b');
    expect((await getRoute(db, route.id))?.baselineRunId).toBe('run-b');
  });

  it('rejects a run that did not complete the route as a reference', async () => {
    const { route, built } = await saveRecordedRoute(recording(6));
    const partial = recording(7).slice(0, 120); // ~1/3 of the loop
    await createActiveRun(db, { id: 'short', startedAt: 1, config: { ...RECORD, mode: 'route', routeId: route.id } });
    const summary = RunSession.replay(
      { mode: 'route', route: { geometry: built.geometry, climbs: built.climbs }, reference: built.profile },
      partial,
    ).summary();
    await completeRun(db, 'short', summary, route.id);
    await expect(setReferenceRun(db, route.id, 'short')).rejects.toThrow(/whole route/);
    await expect(replaceBaseline(db, route.id, 'short')).rejects.toThrow(/whole route/);
  });

  it('duplicating copies baseline/reference so deleting the original keeps the copy usable', async () => {
    const { route } = await saveRecordedRoute(recording(8));
    const copy = await duplicateRoute(db, route.id, 'Riverside (holiday)');
    await deleteRoute(db, route.id);
    expect(await getRoute(db, route.id)).toBeNull();
    expect(await getRun(db, 'rec-1')).toBeNull();
    const kept = await getRun(db, copy.baselineRunId);
    expect(kept?.routeId).toBe(copy.id);
    expect((await getRunEvents(db, copy.baselineRunId)).length).toBeGreaterThan(300);
    expect(await listRuns(db, { routeId: copy.id })).toHaveLength(1);
  });
});

describe('records: which runs count', () => {
  it('on a real route only real GPS runs set the best time; a faster simulated run is listed but never counts', async () => {
    const saved = await saveRecordedRoute(recording(16, 3));
    const sim = await saveRouteRun(saved, 'sim', recording(17, 3.6), { source: 'simulated' });
    const recFinish = (await getRun(db, 'rec-1'))!.finishSec!;
    expect(sim.finishSec!).toBeLessThan(recFinish);
    let [item] = await listRoutes(db);
    expect(item.runCount).toBe(2);
    expect(item.bestSec).toBeCloseTo(recFinish, 6);
    const real = await saveRouteRun(saved, 'real', recording(18, 3.3), { source: 'gps' });
    expect(real.finishSec!).toBeLessThan(recFinish);
    [item] = await listRoutes(db);
    expect(item.runCount).toBe(3);
    expect(item.bestSec).toBeCloseTo(real.finishSec!, 6);
  });

  it('on the sample route its sample runs count, and a real run there does not', async () => {
    const saved = await saveRecordedRoute(recording(19, 3), 'rec-1', true);
    const sample = await saveRouteRun(saved, 'sample-2', recording(20, 3.3), { source: 'simulated', isSample: true });
    await saveRouteRun(saved, 'gps-on-sample', recording(21, 3.6), { source: 'gps' });
    const [item] = await listRoutes(db);
    expect(item.runCount).toBe(3);
    expect(item.bestSec).toBeCloseTo(sample.finishSec!, 6);
  });

  it('on a route recorded with simulated GPS (no run there is real), its simulated runs count', async () => {
    const saved = await saveRecordedRoute(recording(22, 3), 'rec-1', false, 'simulated');
    const sim = await saveRouteRun(saved, 'sim', recording(23, 3.6), { source: 'simulated' });
    const [item] = await listRoutes(db);
    expect(item.bestSec).toBeCloseTo(sim.finishSec!, 6);
  });
});

describe('settings, backup, migrations', () => {
  it('settings merge over defaults and persist', async () => {
    expect((await getSettings(db)).haptics).toBe(true);
    await saveSettings(db, { haptics: false, cueThresholdSec: 8 });
    await db.closeAsync();
    db = await openNodeDb(path);
    const s = await getSettings(db);
    expect(s).toMatchObject({ haptics: false, cueThresholdSec: 8, audioCues: true });
  });

  it('backup contains routes and runs with their events', async () => {
    const events = recording(9);
    const { route } = await saveRecordedRoute(events);
    const backup = await exportBackup(db);
    expect(backup.version).toBe(2);
    expect(backup.routes.map((r) => r.id)).toEqual([route.id]);
    expect(backup.runs[0].events).toEqual(events);
  });

  it('migrate is idempotent', async () => {
    await migrate(db);
    await migrate(db);
    const v = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(v?.user_version).toBe(SCHEMA_VERSION);
  });

  it('a version 1 database upgrades in place: runs are kept, unrated and without notes', async () => {
    await saveRecordedRoute(recording(10));
    // turn the file back into a version 1 database (before effort and notes, and friends, existed)
    await db.execAsync(
      'DROP INDEX runs_ghost; ALTER TABLE runs DROP COLUMN ghost_id; ALTER TABLE runs DROP COLUMN friend_id; DROP TABLE friends;' +
        'ALTER TABLE runs DROP COLUMN effort; ALTER TABLE runs DROP COLUMN note; PRAGMA user_version = 1',
    );
    await db.closeAsync();
    db = await openNodeDb(path);
    const run = await getRun(db, 'rec-1');
    expect(run).toMatchObject({ id: 'rec-1', status: 'completed', effort: null, note: null, friendId: null, ghostId: null });
    await updateRunNotes(db, 'rec-1', { effort: 4 });
    expect((await getRun(db, 'rec-1'))?.effort).toBe(4);
  });
});

describe('effort and notes', () => {
  it('are saved, changed field by field, and cleared', async () => {
    await saveRecordedRoute(recording(11));
    expect(await getRun(db, 'rec-1')).toMatchObject({ effort: null, note: null });
    await updateRunNotes(db, 'rec-1', { effort: 7, note: '  Windy on the bridge.  ' });
    expect(await getRun(db, 'rec-1')).toMatchObject({ effort: 7, note: 'Windy on the bridge.' });
    await updateRunNotes(db, 'rec-1', { effort: 8.4 });
    expect(await getRun(db, 'rec-1')).toMatchObject({ effort: 8, note: 'Windy on the bridge.' });
    await updateRunNotes(db, 'rec-1', { note: '   ' });
    expect(await getRun(db, 'rec-1')).toMatchObject({ effort: 8, note: null });
    await updateRunNotes(db, 'rec-1', { effort: null, note: 'x'.repeat(NOTE_MAX_LENGTH + 50) });
    const run = await getRun(db, 'rec-1');
    expect(run?.effort).toBeNull();
    expect(run?.note).toHaveLength(NOTE_MAX_LENGTH);
    expect((await listRuns(db))[0].note).toHaveLength(NOTE_MAX_LENGTH);
  });

  it('effort must be 1–10', async () => {
    await saveRecordedRoute(recording(12));
    await expect(updateRunNotes(db, 'rec-1', { effort: 0 })).rejects.toThrow(RangeError);
    await expect(updateRunNotes(db, 'rec-1', { effort: 11 })).rejects.toThrow(RangeError);
    await expect(updateRunNotes(db, 'rec-1', { effort: Number.NaN })).rejects.toThrow(RangeError);
    expect((await getRun(db, 'rec-1'))?.effort).toBeNull();
  });

  it('travel with a duplicated route and into the backup', async () => {
    const { route } = await saveRecordedRoute(recording(13));
    await updateRunNotes(db, 'rec-1', { effort: 3, note: 'Easy morning.' });
    const copy = await duplicateRoute(db, route.id, 'Copy');
    expect(await getRun(db, copy.baselineRunId)).toMatchObject({ effort: 3, note: 'Easy morning.' });
    const backup = await exportBackup(db);
    expect(backup.runs.find((r) => r.id === 'rec-1')).toMatchObject({ effort: 3, note: 'Easy morning.' });
  });
});

describe('restoring a backup', () => {
  /** A route with its recording and a second, rated run; returns the backup as file text. */
  async function backupText(): Promise<{ text: string; routeId: string }> {
    const { route, built } = await saveRecordedRoute(recording(14));
    const events = recording(15, 3.1);
    await createActiveRun(db, { id: 'run-2', startedAt: (events[0] as { t: number }).t + 86_400_000, config: { ...RECORD, mode: 'route', routeId: route.id, referenceRunId: 'rec-1' } });
    await appendEvents(db, 'run-2', events);
    await completeRun(db, 'run-2', RunSession.replay({ mode: 'route', route: { geometry: built.geometry, climbs: built.climbs }, reference: built.profile }, events).summary(), route.id);
    await updateRunNotes(db, 'run-2', { effort: 6, note: 'Hot day.' });
    return { text: JSON.stringify(await exportBackup(db)), routeId: route.id };
  }

  async function otherDb(): Promise<SqlDb> {
    return openNodeDb(join(dir, `other-${Math.random()}.db`));
  }

  it('brings back every route and run exactly, with raw events, effort and notes', async () => {
    const { text, routeId } = await backupText();
    const fresh = await otherDb();
    const result = await importBackup(fresh, parseBackup(text));
    expect(result).toEqual({ routes: 1, runs: 2, alreadyHere: 0, incomplete: 0 });
    expect(await getRoute(fresh, routeId)).toEqual(await getRoute(db, routeId));
    expect(await listRuns(fresh)).toEqual(await listRuns(db));
    expect(await getRunEvents(fresh, 'run-2')).toEqual(await getRunEvents(db, 'run-2'));
    expect(await listRoutes(fresh)).toEqual(await listRoutes(db));
    await fresh.closeAsync();
  });

  it('only adds: restoring twice changes nothing, and runs already here are kept', async () => {
    const { text } = await backupText();
    const fresh = await otherDb();
    await importBackup(fresh, parseBackup(text));
    await updateRunNotes(fresh, 'run-2', { note: 'Edited after restoring.' });
    expect(await importBackup(fresh, parseBackup(text))).toEqual({ routes: 0, runs: 0, alreadyHere: 3, incomplete: 0 });
    expect((await getRun(fresh, 'run-2'))?.note).toBe('Edited after restoring.');
    // onto the original phone, which already has everything
    expect(await importBackup(db, parseBackup(text))).toMatchObject({ routes: 0, runs: 0, alreadyHere: 3 });
    await fresh.closeAsync();
  });

  it('leaves out a route whose baseline run is in neither the backup nor the phone', async () => {
    const { text } = await backupText();
    const data = JSON.parse(text);
    data.runs = data.runs.filter((r: { id: string }) => r.id !== 'rec-1');
    const fresh = await otherDb();
    expect(await importBackup(fresh, parseBackup(JSON.stringify(data)))).toEqual({ routes: 0, runs: 1, alreadyHere: 0, incomplete: 1 });
    await fresh.closeAsync();
  });

  it('is all or nothing', async () => {
    const { text } = await backupText();
    const fresh = await otherDb();
    let runInserts = 0;
    // the second run fails, after the first was written with all its events
    const failing: SqlDb = {
      ...fresh,
      runAsync: (sql, params) =>
        sql.startsWith('INSERT INTO runs (') && ++runInserts === 2 ? Promise.reject(new Error('disk full')) : fresh.runAsync(sql, params),
    };
    await expect(importBackup(failing, parseBackup(text))).rejects.toThrow('disk full');
    expect(await listRuns(fresh)).toEqual([]);
    expect(await db.getFirstAsync('SELECT 1 AS ok')).toEqual({ ok: 1 });
    expect(await fresh.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM run_fixes')).toEqual({ n: 0 });
    await fresh.closeAsync();
  });

  describe('of any size: written and read one route or run at a time', () => {
    const EXPORTED_AT = 1_800_000_500_000;

    async function streamed(target: SqlDb = db): Promise<string[]> {
      const chunks: string[] = [];
      await writeBackup(target, async (chunk) => void chunks.push(chunk), EXPORTED_AT);
      return chunks;
    }

    it('writes the same JSON as one string would, with each route and run on a line of its own', async () => {
      await backupText();
      await duplicateRoute(db, (await listRoutes(db))[0].id, 'Copy');
      const whole = await exportBackup(db, EXPORTED_AT);
      expect(whole.routes).toHaveLength(2);
      expect(whole.runs).toHaveLength(3);
      const text = (await streamed()).join('');
      expect(text.replace(/\n/g, '')).toBe(JSON.stringify(whole));
      const lines = text.split('\n');
      expect(lines).toHaveLength(2 + 3 + 3);
      expect(lines[0]).toBe(`{"version":2,"exportedAt":${EXPORTED_AT},"friends":[],"routes":[`);
      expect(lines[3]).toBe('],"runs":[');
      expect(lines[7]).toBe(']}');
      expect(parseBackup(text)).toEqual(whole);
    });

    it('never holds more than one run: each is written before the next one is read', async () => {
      await backupText();
      const log: string[] = [];
      const watched: SqlDb = {
        ...db,
        getAllAsync: (sql, params) => {
          if (sql.includes('FROM run_fixes')) log.push(`read ${params?.[0]}`);
          return db.getAllAsync(sql, params);
        },
      };
      const chunks: string[] = [];
      await writeBackup(watched, async (chunk) => {
        const id = /^,?\n\{"id":"([^"]+)","routeId"/.exec(chunk)?.[1];
        if (id) log.push(`write ${id}`);
        chunks.push(chunk);
      });
      expect(log).toEqual(['read run-2', 'write run-2', 'read rec-1', 'write rec-1']);
      expect(Math.max(...chunks.map((c) => c.length))).toBeLessThan(chunks.join('').length / 1.5);
    });

    it('reads a backup in pieces of any size, the same as all at once', async () => {
      await backupText();
      const text = (await streamed()).join('');
      const whole = parseBackup(text);
      for (const size of [1, 7, 1000, text.length]) {
        const reader = new BackupReader();
        for (let i = 0; i < text.length; i += size) reader.push(text.slice(i, i + size));
        expect(reader.end()).toEqual(whole);
      }
    });

    it('reads backups written as a single line by earlier versions, in pieces too', async () => {
      await backupText();
      const old = JSON.stringify(await exportBackup(db, EXPORTED_AT));
      const reader = new BackupReader();
      for (let i = 0; i < old.length; i += 4096) reader.push(old.slice(i, i + 4096));
      expect(reader.end()).toEqual(JSON.parse(old));
      expect(parseBackup(`${old}\n`)).toEqual(JSON.parse(old));
      expect(parseBackup(JSON.stringify(JSON.parse(old), null, 2))).toEqual(JSON.parse(old));
    });

    it('refuses a backup cut short, a damaged line, or a newer version, with the same messages', async () => {
      await backupText();
      const text = (await streamed()).join('');
      const lines = text.split('\n');
      expect(lines).toHaveLength(6);
      expect(() => parseBackup(lines.slice(0, 5).join('\n'))).toThrow('This backup is damaged and can’t be restored.');
      expect(() => parseBackup(text.slice(0, -1))).toThrow(/damaged/);
      const broken = [...lines];
      broken[3] = broken[3].replace('"status":"completed"', '"status":"active"');
      expect(() => parseBackup(broken.join('\n'))).toThrow(/damaged/);
      broken[3] = '{"id":';
      expect(() => parseBackup(broken.join('\n'))).toThrow(/damaged/);
      expect(() => parseBackup(text.replace('{"version":2,', '{"version":3,'))).toThrow(/newer version/);
      expect(() => parseBackup(`${text}\nmore`)).toThrow(/damaged/);
      expect(() => parseBackup('')).toThrow(/isn’t a Ghost Pace backup/);
    });

    it('restores many fixes in a few statements', async () => {
      const { text } = await backupText();
      const backup = parseBackup(text);
      const fixes = backup.runs.flatMap((r) => r.events).filter((e) => e.type === 'fix').length;
      expect(fixes).toBeGreaterThan(700);
      const fresh = await otherDb();
      let writes = 0;
      const counting: SqlDb = { ...fresh, runAsync: (sql, params) => (writes++, fresh.runAsync(sql, params)) };
      await importBackup(counting, backup);
      expect(writes).toBeLessThan(20);
      expect(await getRunEvents(fresh, 'run-2')).toEqual(backup.runs.find((r) => r.id === 'run-2')!.events);
      await fresh.closeAsync();
    });
  });

  it('refuses files that are not backups, damaged, or from a newer version', async () => {
    const { text } = await backupText();
    expect(() => parseBackup('not json')).toThrow(BackupError);
    expect(() => parseBackup('{"hello": 1}')).toThrow(/isn’t a Ghost Pace backup/);
    expect(() => parseBackup(JSON.stringify({ ...JSON.parse(text), version: 3 }))).toThrow(/newer version/);
    const damaged = JSON.parse(text);
    damaged.runs[0].events[3] = { type: 'fix', fix: { t: 'soon' } };
    expect(() => parseBackup(JSON.stringify(damaged))).toThrow(/damaged/);
    expect(parseBackup(text).runs).toHaveLength(2);
  });

  describe('a backup with a malformed route or run is damaged, before anything is restored', () => {
    type Data = { routes: Record<string, any>[]; runs: Record<string, any>[] };
    const edit = (text: string, f: (d: Data) => void) => {
      const d = JSON.parse(text) as Data;
      f(d);
      return JSON.stringify(d);
    };
    const bad: [string, (d: Data) => void][] = [
      ['a target whose seconds are text', (d) => (d.routes[0].target = { kind: 'improvementSeconds', seconds: 'x' })],
      ['a target of an unknown kind', (d) => (d.routes[0].target = { kind: 'pace', perKm: 300 })],
      ['a target time that is not positive', (d) => (d.routes[0].target = { kind: 'finishTime', seconds: -5 })],
      ['a target percent of 100 or more', (d) => (d.routes[0].target = { kind: 'improvementPercent', percent: 100 })],
      ['a target without its number', (d) => (d.routes[0].target = { kind: 'improvementPercent', seconds: 30 })],
      ['a negative split below 0', (d) => (d.routes[0].target = { kind: 'improvementSeconds', seconds: 30, negativeSplitPercent: -2 })],
      ['a negative split that is text', (d) => (d.routes[0].target = { kind: 'improvementSeconds', seconds: 30, negativeSplitPercent: '4' })],
      ['a target that is not an object', (d) => (d.routes[0].target = 'faster')],
      ['an unknown comparison mode', (d) => (d.routes[0].comparisonMode = 'fastest')],
      ['a route point without a latitude', (d) => delete d.routes[0].geometry.points[5].lat],
      ['a route point with a text distance', (d) => (d.routes[0].geometry.points[5].d = '120')],
      ['a route point with a text elevation', (d) => (d.routes[0].geometry.points[5].ele = 'high')],
      ['a route point that is not an object', (d) => (d.routes[0].geometry.points[5] = [1, 2])],
      ['a climb with a text gain', (d) => (d.routes[0].climbs = [{ startD: 100, endD: 300, gain: 'x', avgGrade: 0.05, maxGrade: 0.08 }])],
      ['a climb that is null', (d) => (d.routes[0].climbs = [null])],
      ['an effort above 10', (d) => (d.runs[0].effort = 11)],
      ['an effort that is not whole', (d) => (d.runs[0].effort = 2.5)],
      ['an effort that is text', (d) => (d.runs[0].effort = '5')],
      ['a note that is a number', (d) => (d.runs[0].note = 42)],
      ['a run profile that is not a list', (d) => (d.runs[0].summary.route.profile.d = 'x')],
      ['a run profile with lists of different lengths', (d) => d.runs[0].summary.route.profile.t.pop()],
      ['a run profile with a text time', (d) => (d.runs[0].summary.route.profile.t[3] = '12')],
      ['a run route summary without a profile', (d) => delete d.runs[0].summary.route.profile],
    ];
    it.each(bad)('%s', async (_label, f) => {
      const { text } = await backupText();
      expect(() => parseBackup(edit(text, f))).toThrow('This backup is damaged and can’t be restored.');
    });

    it('still accepts what older and current versions write', async () => {
      const { text } = await backupText();
      const ok: ((d: Data) => void)[] = [
        (d) => (d.routes[0].target = null),
        (d) => delete d.routes[0].target,
        (d) => (d.routes[0].target = { kind: 'improvementPercent', percent: 2.5, negativeSplitPercent: 4 }),
        (d) => (d.routes[0].target = { kind: 'finishTime', seconds: 1500, negativeSplitPercent: 0 }),
        (d) => (d.routes[0].geometry.points[5].ele = null),
        (d) => (d.routes[0].comparisonMode = 'ghost'),
        // before effort and notes existed
        (d) => d.runs.forEach((r) => (delete r.effort, delete r.note)),
        (d) => (d.runs[0].effort = 10),
        // summaries from before v1.2, and runs that were not on a route
        (d) => d.runs.forEach((r) => (delete r.summary.route.previousBestSec, delete r.summary.bestEfforts, delete r.summary.kmSplits, delete r.summary.route.climbs)),
        (d) => (d.runs[1].summary.route = null),
        (d) => (d.runs[1].summary = null),
      ];
      for (const f of ok) expect(parseBackup(edit(text, f)).routes).toHaveLength(1);
    });
  });
});
