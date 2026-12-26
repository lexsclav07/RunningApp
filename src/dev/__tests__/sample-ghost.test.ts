/** @jest-environment node */
/// <reference types="node" />
/**
 * The sample ghost file for reviewers (docs/samples/sample-ghost.ghostpace): built here from the
 * simulator with fixed seeds, so the committed file is always what this code makes. To rewrite it:
 *   WRITE_SAMPLE_GHOST=1 npx jest src/dev/__tests__/sample-ghost.test.ts
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fitGhostToRoute, parseGhostFile } from '@/core';
import { getRoute, type SqlDb } from '@/data';
import { openNodeDb } from '@/data/testing/node-sqlite';
import { planImport } from '@/state/ghost-import';

import { SAMPLE_FRIEND, seedSampleData } from '../sample-data';
import { SAMPLE_GHOST_ROUTE, sampleGhostText } from '../sample-ghost';

const FILE = join(__dirname, '../../../docs/samples/sample-ghost.ghostpace');

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-sample-ghost-'));
  db = await openNodeDb(join(dir, 'test.db'));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('the sample ghost file', () => {
  const text = sampleGhostText();
  if (process.env.WRITE_SAMPLE_GHOST === '1') writeFileSync(FILE, text);

  it('is a 3 km out-and-back from Sample Runner, marked simulated, that the app opens', () => {
    expect(SAMPLE_GHOST_ROUTE).toBe('Sample · Harbour Out and Back');
    const parsed = parseGhostFile(text);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.ghost.sender).toBe(SAMPLE_FRIEND);
    expect(parsed.ghost.run.simulated).toBe(true);
    expect(parsed.ghost.route?.name).toBe(SAMPLE_GHOST_ROUTE);
    expect(parsed.ghost.route!.geometry.length).toBeGreaterThan(2900);
    expect(parsed.ghost.route!.geometry.length).toBeLessThan(3100);
    // it fits its own route, so the import can add it as one
    expect(parsed.ownFit).not.toBeNull();
    expect(Math.abs(parsed.ownFit!.finishSec - parsed.ghost.run.finishSec)).toBeLessThan(1);
  });

  it('doesn’t fit the sample route, so opening it offers Add as a Route and Race Anywhere', async () => {
    const sample = await seedSampleData(db);
    const parsed = parseGhostFile(text);
    if (!parsed.ok) throw new Error(parsed.error);
    const route = (await getRoute(db, sample.id))!;
    expect(fitGhostToRoute(route, parsed.ghost.run.events, { autoPause: false }).fits).toBe(false);
    const plan = await planImport(db, text);
    expect(plan).toMatchObject({ kind: 'ready', fits: [], canAddRoute: true, existing: null });
    expect(plan.kind === 'ready' && plan.anywhere).toBeTruthy();
  });

  it('is the committed file, byte for byte', () => {
    expect(readFileSync(FILE, 'utf8')).toBe(text);
  });
});
