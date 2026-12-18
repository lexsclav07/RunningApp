/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SQLiteDatabase } from 'expo-sqlite';

import { RunSession, buildRouteFromRecording, computeRunProfile, makeRoute, simulateRun, toEvents, type SessionEvent } from '@/core';
import { RunController, type RunControllerDeps } from '@/state/run-controller';

import {
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  exportBackup,
  getActiveRun,
  getRunEvents,
  importBackup,
  listRuns,
  migrate,
  parseBackup,
  type BackupV1,
  type PersistedRunConfig,
  type SqlDb,
  type SqlParam,
} from '..';
import { adaptExpoDb } from '../expo-db';
import { openNodeDb } from '../testing/node-sqlite';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

const T0 = 1_800_000_000_000;
const DAY = 86_400_000;
const NOW = T0 + 40 * DAY;
const SHAPE = makeRoute('loop', { length: 1500 });
const CONFIG: PersistedRunConfig = {
  mode: 'record',
  routeId: null,
  referenceRunId: null,
  targetFinishSec: null,
  primary: 'baseline',
  checkpointInterval: null,
  source: 'gps',
};

const hop = () => new Promise<void>((resolve) => setImmediate(resolve));
const events = (seed: number, speed: number, startMs: number): SessionEvent[] =>
  toEvents(simulateRun(SHAPE, { speed: () => speed, startMs, seed }).fixes);

/** Two routes, each with its recording and three more runs: 2 routes and 8 runs in all. */
async function twoRouteBackup(): Promise<BackupV1> {
  const src = await openNodeDb(':memory:');
  for (const name of ['A', 'B']) {
    const rec = events(name === 'A' ? 1 : 2, 2.4, T0);
    const recId = `rec-${name}`;
    await createActiveRun(src, { id: recId, startedAt: T0, config: CONFIG });
    await appendEvents(src, recId, rec);
    await completeRun(src, recId, RunSession.replay({ mode: 'record' }, rec).summary());
    const built = buildRouteFromRecording(rec);
    const route = await createRouteFromRun(src, { name, runId: recId, geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary });
    for (let i = 1; i <= 3; i++) {
      const id = `run-${name}-${i}`;
      const e = events(10 * i + (name === 'A' ? 1 : 2), 2.4 + i * 0.05, T0 + i * DAY);
      await createActiveRun(src, { id, startedAt: T0 + i * DAY, config: { ...CONFIG, mode: 'route', routeId: route.id, referenceRunId: recId } });
      await appendEvents(src, id, e);
      await completeRun(src, id, computeRunProfile(built.geometry, built.climbs, built.profile, e), route.id);
    }
  }
  const backup = parseBackup(JSON.stringify(await exportBackup(src)));
  await src.closeAsync();
  return backup;
}

/**
 * expo-sqlite 58's JS API over one connection: every call is a round trip to native code, and its own
 * withTransactionAsync (node_modules/expo-sqlite/src/SQLiteDatabase.ts) runs BEGIN inside its try.
 */
function expoLikeDatabase(path: string): SQLiteDatabase {
  const raw = new DatabaseSync(path);
  const db = {
    async execAsync(sql: string) {
      await hop();
      raw.exec(sql);
    },
    async runAsync(sql: string, params: SqlParam[] = []) {
      await hop();
      const r = raw.prepare(sql).run(...params);
      await hop();
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async getAllAsync(sql: string, params: SqlParam[] = []) {
      await hop();
      return raw.prepare(sql).all(...params);
    },
    async getFirstAsync(sql: string, params: SqlParam[] = []) {
      await hop();
      return raw.prepare(sql).get(...params) ?? null;
    },
    async withTransactionAsync(task: () => Promise<void>) {
      try {
        await db.execAsync('BEGIN');
        await task();
        await db.execAsync('COMMIT');
      } catch (e) {
        try {
          await db.execAsync('ROLLBACK');
        } catch {
          // already rolled back
        }
        throw e;
      }
    },
    async closeAsync() {
      raw.close();
    },
  };
  return db as unknown as SQLiteDatabase;
}

const ADAPTERS: [string, (path: string) => Promise<SqlDb>][] = [
  ['the app (expo-sqlite)', async (path) => {
    const db = adaptExpoDb(expoLikeDatabase(path));
    await migrate(db);
    return db;
  }],
  ['the test adapter (node:sqlite)', openNodeDb],
];

function controllerDeps(db: SqlDb): RunControllerDeps {
  return {
    db: async () => db,
    location: { start: async () => 'background', stop: async () => undefined },
    feedback: { play: () => undefined, tap: () => undefined },
    liveActivity: { start: () => undefined, update: () => undefined, end: () => undefined },
    keepAwake: { on: () => undefined, off: () => undefined },
    now: () => NOW,
  };
}

/** `db`, but the restore stops at its second run until released (still inside its transaction). */
function pausedRestore(db: SqlDb, fail = false) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reached!: () => void;
  const paused = new Promise<void>((resolve) => (reached = resolve));
  let runInserts = 0;
  const gated: SqlDb = {
    ...db,
    runAsync: async (sql, params) => {
      if (sql.startsWith('INSERT INTO runs (') && ++runInserts === 2) {
        reached();
        await gate;
        if (fail) throw new Error('disk full');
      }
      return db.runAsync(sql, params);
    },
  };
  return { gated, paused, release };
}

const count = async (db: SqlDb, sql: string) => (await db.getFirstAsync<{ n: number }>(sql))!.n;

let backup: BackupV1;
let dir: string;

beforeAll(async () => {
  backup = await twoRouteBackup();
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-tx-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe.each(ADAPTERS)('one write at a time, on %s', (_label, open) => {
  it('a run started while a backup restores waits its turn; the restore completes and can be repeated', async () => {
    const db = await open(join(dir, 'app.db'));
    const { gated, paused, release } = pausedRestore(db);
    const restore = importBackup(gated, backup);
    await paused;
    const controller = new RunController(controllerDeps(gated));
    const started = controller.startRun({ mode: 'record', source: 'gps' }).then(() => 'started', (e: Error) => `Could Not Start: ${e.message}`);
    for (let i = 0; i < 50; i++) await hop();
    release();

    expect(await restore).toEqual({ routes: 2, runs: 8, alreadyHere: 0, incomplete: 0 });
    expect(await started).toBe('started');
    expect(await listRuns(db, { status: 'completed' })).toHaveLength(8);
    expect(await count(db, 'SELECT COUNT(*) AS n FROM run_fixes WHERE run_id NOT IN (SELECT id FROM runs)')).toBe(0);
    const active = await getActiveRun(db);
    expect(active?.run.id).toBe(controller.getSnapshot().runId);
    expect(active?.events).toEqual([{ type: 'start', t: NOW }]);
    expect(await importBackup(db, backup)).toEqual({ routes: 0, runs: 0, alreadyHere: 10, incomplete: 0 });
    await db.closeAsync();
  });

  it('a restore that fails part-way changes nothing, lets the waiting run start, and can be retried', async () => {
    const db = await open(join(dir, 'app.db'));
    const { gated, paused, release } = pausedRestore(db, true);
    const restore = importBackup(gated, backup).then(() => 'restored', (e: Error) => e.message);
    await paused;
    const controller = new RunController(controllerDeps(gated));
    const started = controller.startRun({ mode: 'record', source: 'gps' }).then(() => 'started', (e: Error) => e.message);
    for (let i = 0; i < 50; i++) await hop();
    release();

    expect(await restore).toBe('disk full');
    expect(await started).toBe('started');
    expect(await listRuns(db, { status: 'completed' })).toEqual([]);
    expect(await count(db, "SELECT COUNT(*) AS n FROM run_fixes WHERE run_id LIKE 'r%-%'")).toBe(0);
    expect((await getActiveRun(db))?.events).toEqual([{ type: 'start', t: NOW }]);
    expect(await importBackup(db, backup)).toEqual({ routes: 2, runs: 8, alreadyHere: 0, incomplete: 0 });
    await db.closeAsync();
  });

  it('transactions run whole, one after another, in the order they were asked for', async () => {
    const db = await open(join(dir, 'app.db'));
    const log: string[] = [];
    const tx = (name: string, steps: number, fail = false) =>
      db.withTransactionAsync(async () => {
        for (let i = 0; i < steps; i++) {
          log.push(`${name}${i}`);
          await db.runAsync('INSERT INTO settings (key, value_json) VALUES (?, ?)', [`${name}${i}`, '1']);
        }
        if (fail) throw new Error(`${name} failed`);
      });
    const results = await Promise.allSettled([tx('a', 3), tx('b', 2, true), tx('c', 2)]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(log).toEqual(['a0', 'a1', 'a2', 'b0', 'b1', 'c0', 'c1']);
    const keys = (await db.getAllAsync<{ key: string }>('SELECT key FROM settings ORDER BY key')).map((r) => r.key);
    expect(keys).toEqual(['a0', 'a1', 'a2', 'c0', 'c1']);
    await db.closeAsync();
  });
});

it('a restore onto a database left with stray fixes by an earlier half-finished restore succeeds', async () => {
  const db = await openNodeDb(join(dir, 'app.db'));
  const run = backup.runs[3];
  // rows an earlier, interrupted restore committed for a run whose own row it lost
  await db.runAsync('INSERT INTO run_fixes (run_id, seq, t, lat, lon) VALUES (?, 0, 1, 0, 0), (?, 1, 2, 0, 0)', [run.id, run.id]);
  await db.runAsync("INSERT INTO run_markers (run_id, seq, type, t) VALUES (?, 2, 'start', 3)", [run.id]);
  expect(await importBackup(db, backup)).toEqual({ routes: 2, runs: 8, alreadyHere: 0, incomplete: 0 });
  expect(await getRunEvents(db, run.id)).toEqual(run.events);
  await db.closeAsync();
});
