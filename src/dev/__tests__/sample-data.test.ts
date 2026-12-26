/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { makeRoute } from '@/core';
import { createActiveRun, getActiveRun, insertRunRecord, listFriends, listGhosts, listRoutes, listRuns, type SqlDb } from '@/data';
import { ghostText } from '@/data/testing/ghost-fixtures';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { recordRoute } from '@/data/testing/route-fixtures';
import * as ghostImport from '@/state/ghost-import';
import { RunController, type RunControllerDeps } from '@/state/run-controller';

import { SAMPLE_FRIEND, SAMPLE_ROUTE_NAME, hasSampleData, removeSampleData, sampleRouteShape, seedSampleData } from '../sample-data';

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

  it('adds Sample Runner’s ghost on the sample route, through the real import code, marked sample', async () => {
    const planned = jest.spyOn(ghostImport, 'planImport');
    const committed = jest.spyOn(ghostImport, 'commitImport');
    // a route of yours where the sample route is: a sample ghost is never placed on it
    const mine = await recordRoute(db, sampleRouteShape(), { id: 'my-recording', name: 'My Loop', startMs: T - 40 * DAY, seed: 7 });
    const route = await seedSampleData(db, T);
    expect(planned).toHaveBeenCalledTimes(1);
    expect(committed).toHaveBeenCalledTimes(1);
    const [ghost] = await listGhosts(db);
    expect(ghost).toMatchObject({ friendName: SAMPLE_FRIEND, isSample: true, simulated: true, routeName: SAMPLE_ROUTE_NAME });
    expect(ghost.placements.map((p) => p.routeId)).toEqual([route.id]);
    expect(ghost.anywhere).not.toBeNull();
    // every row of it is sample data, and none is one of your runs
    const rows = await listRuns(db, { friends: 'only' });
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.isSample && r.config.source === 'simulated')).toBe(true);
    expect(await listRuns(db, { routeId: route.id })).toHaveLength(5);
    expect((await listGhosts(db, { routeId: mine })).length).toBe(0);
    expect((await listFriends(db)).map((f) => f.name)).toEqual([SAMPLE_FRIEND]);
    planned.mockRestore();
    committed.mockRestore();
  });

  it('Remove Sample Data deletes that friend once it has no ghosts or races', async () => {
    await seedSampleData(db, T);
    await removeSampleData(db);
    expect(await listFriends(db)).toEqual([]);
    expect(await listGhosts(db)).toEqual([]);
    expect(await listRuns(db, { friends: 'include' })).toEqual([]);
  });

  it('Remove Sample Data keeps a friend you raced, and every other friend', async () => {
    await seedSampleData(db, T);
    const plan = await ghostImport.planImport(db, ghostText({ shape: makeRoute('loop', { length: 2000 }), startMs: T - 3 * DAY, seed: 9, routeName: null }), undefined, undefined, T);
    if (plan.kind !== 'ready') throw new Error(plan.kind);
    await ghostImport.commitImport(db, plan, { kind: 'add' });
    const sample = (await listFriends(db)).find((f) => f.name === SAMPLE_FRIEND)!;
    const [ghost] = await listGhosts(db, { friendId: sample.id });
    // a simulated run of yours against the sample ghost, which isn't sample data itself
    const home = (await listRuns(db, { friends: 'only', routeId: null })).find((r) => r.friendId === sample.id)!;
    await insertRunRecord(
      db,
      {
        ...home,
        id: 'my-race',
        mode: 'distance',
        source: 'simulated',
        isSample: false,
        friendId: null,
        ghostId: null,
        config: {
          ...home.config,
          mode: 'distance',
          referenceRunId: home.id,
          opponent: 'friend',
          friend: { ghostId: ghost.ghostId, friendId: sample.id, name: SAMPLE_FRIEND, finishSec: 600, distance: 2000, simulated: true },
        },
      },
      [],
    );
    await removeSampleData(db);
    expect((await listFriends(db)).map((f) => f.name).sort()).toEqual(['Sam', SAMPLE_FRIEND]);
    expect((await listGhosts(db)).map((g) => g.friendName)).toEqual(['Sam']);
    await db.runAsync("DELETE FROM runs WHERE id = 'my-race'");
    // with the race gone, the next Remove takes the friend too
    await removeSampleData(db);
    expect((await listFriends(db)).map((f) => f.name)).toEqual(['Sam']);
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
