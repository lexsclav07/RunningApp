/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RunSession, makeRoute, simulateRun, toEvents } from '@/core';

import { SCHEMA_VERSION, appendEvents, completeRun, createActiveRun, getRun, getRunEvents, listRuns, type PersistedRunConfig, type SqlDb } from '..';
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

let dir: string;
let path: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-schema-'));
  path = join(dir, 'test.db');
  db = await openNodeDb(path);
});

afterEach(async () => {
  await db.closeAsync().catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

/** Turns the database back into a version 2 one: before friends and friend rows existed. */
async function backToVersion2(): Promise<void> {
  await db.execAsync(`
    DROP INDEX runs_ghost;
    ALTER TABLE runs DROP COLUMN ghost_id;
    ALTER TABLE runs DROP COLUMN friend_id;
    DROP TABLE friends;
    PRAGMA user_version = 2;
  `);
}

describe('migration 3: friends and friend rows', () => {
  it('is the latest migration', () => {
    expect(SCHEMA_VERSION).toBe(3);
  });

  it('upgrades a version 2 database with rows in place: old runs read no friend and no ghost', async () => {
    const events = toEvents(simulateRun(makeRoute('loop', { length: 800 }), { speed: () => 3, startMs: 1_800_000_000_000, seed: 3 }).fixes);
    await createActiveRun(db, { id: 'old', startedAt: 1_800_000_000_000, config: RECORD });
    await appendEvents(db, 'old', events);
    await completeRun(db, 'old', RunSession.replay({ mode: 'record' }, events).summary());
    const before = await getRun(db, 'old');
    await backToVersion2();
    await db.closeAsync();

    db = await openNodeDb(path);
    expect((await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version).toBe(3);
    const after = await getRun(db, 'old');
    expect(after).toEqual({ ...before, friendId: null, ghostId: null });
    expect(after).toMatchObject({ friendId: null, ghostId: null, source: 'gps' });
    expect(await getRunEvents(db, 'old')).toEqual(events);
    expect(await listRuns(db)).toHaveLength(1);
    expect(await db.getAllAsync('SELECT * FROM friends')).toEqual([]);
  });

  it('keeps one friend per sent name, and indexes the rows of each ghost', async () => {
    await db.runAsync("INSERT INTO friends (id, name, sent_key, created_at) VALUES ('f1', 'Sam', 'sam', 1)");
    await expect(db.runAsync("INSERT INTO friends (id, name, sent_key, created_at) VALUES ('f2', 'SAM', 'sam', 2)")).rejects.toThrow(/UNIQUE/);
    const indexes = await db.getAllAsync<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name = 'runs_ghost'");
    expect(indexes).toHaveLength(1);
    expect(indexes[0].sql).toMatch(/WHERE ghost_id IS NOT NULL/);
  });
});
