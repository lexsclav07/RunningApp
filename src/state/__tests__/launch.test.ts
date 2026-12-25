/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RunSession, buildRouteFromRecording, makeRoute, simulateRun, toEvents } from '@/core';
import { appendEvents, completeRun, createActiveRun, createRouteFromRun, type PersistedRunConfig, type SqlDb } from '@/data';
import { openNodeDb } from '@/data/testing/node-sqlite';

import { queueIncomingGhost, takeIncomingGhost } from '../incoming-ghost';
import { findUnsavedRecording, launchScreen } from '../launch';
import { setStartRequest, takeStartRequest } from '../start-link';

const T0 = 1_800_000_000_000;
const ROUTE = makeRoute('loop', { length: 1200 });
const RECORD: PersistedRunConfig = { mode: 'record', routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' };

let dir: string;
let db: SqlDb;

/** A finished recording, `daysAgo` days back; saved as a route when `routeName` is given. */
async function recording(id: string, daysAgo: number, opts: { routeName?: string; isSample?: boolean } = {}): Promise<void> {
  const startMs = T0 - daysAgo * 86_400_000;
  const events = toEvents(simulateRun(ROUTE, { speed: () => 3, startMs, seed: 5 }).fixes);
  await createActiveRun(db, { id, startedAt: startMs, config: RECORD, isSample: opts.isSample });
  await appendEvents(db, id, events);
  await completeRun(db, id, RunSession.replay({ mode: 'record' }, events).summary());
  if (opts.routeName) {
    const built = buildRouteFromRecording(events);
    await createRouteFromRun(db, { name: opts.routeName, runId: id, geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary });
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-launch-'));
  db = await openNodeDb(join(dir, 'test.db'));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('launchScreen', () => {
  it('reopens an interrupted run first', async () => {
    await recording('unsaved', 1);
    expect(await launchScreen(async () => true, db)).toBe('/live');
  });

  it('asks again for the name of a recording the app was ended on before it got one', async () => {
    await recording('saved', 3, { routeName: 'River loop' });
    await recording('older', 2);
    await recording('unsaved', 1);
    await recording('sample', 0, { isSample: true });
    expect(await findUnsavedRecording(db)).toBe('unsaved');
    expect(await launchScreen(async () => false, db)).toBe('/summary/unsaved');
  });

  it('opens nothing when every recording is a route', async () => {
    await recording('saved', 3, { routeName: 'River loop' });
    expect(await launchScreen(async () => false, db)).toBeNull();
  });

  // near the end: an incoming ghost is remembered for the rest of the app's life
  it('a ghost that arrived skips the unsaved recording, so its summary doesn’t cover the import screen', async () => {
    await recording('unsaved', 1);
    queueIncomingGhost('file:///a/x.ghostpace');
    takeIncomingGhost(); // the import screen has it already
    expect(await launchScreen(async () => false, db)).toBeNull();
    // a recovered run still comes first
    expect(await launchScreen(async () => true, db)).toBe('/live');
  });

  // last: a start link is remembered for the rest of the app's life
  it('leaves a start link to start its run, even once the Run tab has taken it', async () => {
    await recording('unsaved', 1);
    setStartRequest({ route: null, mode: 'record', initial: true });
    takeStartRequest();
    expect(await launchScreen(async () => false, db)).toBeNull();
  });
});
