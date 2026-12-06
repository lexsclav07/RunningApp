/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listRoutes, listRuns, type SqlDb } from '@/data';
import { openNodeDb } from '@/data/testing/node-sqlite';

import { removeSampleData, seedSampleData } from '../sample-data';

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-sample-'));
  db = await openNodeDb(join(dir, 'test.db'));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('sample data', () => {
  it('adds a labelled route with five rated runs, and removes all of it again', async () => {
    const route = await seedSampleData(db, 1_800_000_000_000);
    expect(route.isSample).toBe(true);
    const runs = await listRuns(db, { routeId: route.id });
    expect(runs).toHaveLength(5);
    expect(runs.every((r) => r.isSample && r.source === 'simulated' && r.status === 'completed')).toBe(true);
    expect(runs.every((r) => r.effort !== null && r.effort >= 1 && r.effort <= 10)).toBe(true);
    expect(runs.some((r) => r.note)).toBe(true);
    await removeSampleData(db);
    expect(await listRoutes(db)).toHaveLength(0);
    expect(await listRuns(db)).toHaveLength(0);
  });
});
