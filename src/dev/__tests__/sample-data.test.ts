/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createActiveRun, getActiveRun, listRoutes, listRuns, type SqlDb } from '@/data';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { RunController, type RunControllerDeps } from '@/state/run-controller';

import { hasSampleData, removeSampleData, seedSampleData } from '../sample-data';

const T = 1_800_000_000_000;
const DAY = 86_400_000;

let dir: string;
let file: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-sample-'));
  file = join(dir, 'test.db');
  db = await openNodeDb(file);
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

/** `db`, but its third write stops until released. */
function pausedAtThirdWrite(base: SqlDb) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let reached!: () => void;
  const paused = new Promise<void>((resolve) => (reached = resolve));
  let writes = 0;
  const pausing: SqlDb = {
    ...base,
    runAsync: async (sql, params) => {
      if (++writes === 3) {
        reached();
        await gate;
      }
      return base.runAsync(sql, params);
    },
  };
  return { pausing, paused, release };
}

function controllerDeps(): RunControllerDeps {
  return {
    db: async () => db,
    location: { start: async () => 'background', stop: async () => undefined },
    feedback: { play: () => undefined, tap: () => undefined },
    liveActivity: { start: () => undefined, update: () => undefined, end: () => undefined },
    keepAwake: { on: () => undefined, off: () => undefined },
    now: () => T,
  };
}

describe('sample data', () => {
  it('adds a labelled route with five rated runs, and removes all of it again', async () => {
    const route = await seedSampleData(db, T);
    expect(route.isSample).toBe(true);
    const runs = await listRuns(db, { routeId: route.id });
    expect(runs).toHaveLength(5);
    expect(runs.every((r) => r.isSample && r.source === 'simulated' && r.status === 'completed')).toBe(true);
    expect(runs.every((r) => r.effort !== null && r.effort >= 1 && r.effort <= 10)).toBe(true);
    expect(runs.some((r) => r.note)).toBe(true);
    expect(route.baselineRunId).toBe(runs[4].id);
    expect(route.referenceRunId).toBe(runs[4].id);
    expect(route.elevationGain).toBeGreaterThan(0);
    const [item] = await listRoutes(db);
    expect(item.bestSec).toBe(Math.min(...runs.map((r) => r.finishSec!)));
    await removeSampleData(db);
    expect(await listRoutes(db)).toHaveLength(0);
    expect(await listRuns(db)).toHaveLength(0);
  });

  it('loads in one go: an app ended part-way through leaves nothing behind, and no run in progress', async () => {
    await db.execAsync('PRAGMA journal_mode = WAL');
    const { pausing, paused, release } = pausedAtThirdWrite(db);
    const loading = seedSampleData(pausing, T);
    await paused;
    // what the next launch would find if iOS ended the app now: only what was committed
    const next = await openNodeDb(file);
    expect(await listRuns(next)).toEqual([]);
    expect(await hasSampleData(next)).toBe(false);
    release();
    await loading;
    expect(await listRuns(next)).toHaveLength(5);
    expect(await hasSampleData(next)).toBe(true);
    await next.closeAsync();
  });

  it('a run started while sample data loads waits for it, and neither breaks the other', async () => {
    const { pausing, paused, release } = pausedAtThirdWrite(db);
    const loading = seedSampleData(pausing, T);
    await paused;
    const controller = new RunController(controllerDeps());
    const started = controller.startRun({ mode: 'record', source: 'simulated' }).then(() => 'started', (e: Error) => e.message);
    for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve));
    release();
    await loading;
    expect(await started).toBe('started');
    const sample = (await listRuns(db)).filter((r) => r.isSample);
    expect(sample.map((r) => r.status)).toEqual(Array(5).fill('completed'));
    const active = await getActiveRun(db);
    expect(active?.run.id).toBe(controller.getSnapshot().runId);
    expect(active?.run.isSample).toBe(false);
  });

  it('a sample run left in progress by an earlier version is never resumed, and Remove clears it', async () => {
    const config = { mode: 'route', routeId: 'gone', referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'simulated' } as const;
    await createActiveRun(db, { id: 'stuck', startedAt: T - 6 * DAY, config, isSample: true });
    expect(await getActiveRun(db)).toBeNull();
    await seedSampleData(db, T);
    await removeSampleData(db);
    expect(await listRuns(db)).toEqual([]);
  });
});
