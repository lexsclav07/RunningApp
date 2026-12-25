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
  ghostFileName,
  makeRoute,
  parseGhostFile,
  simulateRun,
  toEvents,
  type SessionEvent,
} from '@/core';
import {
  addGhost,
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  getRoute,
  getRun,
  getRunEvents,
  listRuns,
  setTarget,
  updateRunNotes,
  type PersistedRunConfig,
  type SqlDb,
} from '@/data';
import { additionFor, ghostText, parsedGhost } from '@/data/testing/ghost-fixtures';
import { openNodeDb } from '@/data/testing/node-sqlite';

import { buildGhostFile, canSendRun } from '../ghost-send';
import { planImport } from '../ghost-import';

const DAY = 86_400_000;
const T0 = Math.floor((Date.now() - 30 * DAY) / DAY) * DAY + 7 * 3600_000;
const LOOP = makeRoute('loop', { length: 2000 });
const RECORD: PersistedRunConfig = { mode: 'record', routeId: null, referenceRunId: null, targetFinishSec: null, primary: 'baseline', checkpointInterval: null, source: 'gps' };

let dir: string;
let db: SqlDb;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-send-'));
  db = await openNodeDb(join(dir, 'test.db'));
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

/** Your recording of the loop, saved as "Riverside Loop". */
async function riverside(): Promise<string> {
  const events = toEvents(simulateRun(LOOP, { speed: () => 2.8, startMs: T0 - 10 * DAY, seed: 11 }).fixes);
  await createActiveRun(db, { id: 'rec', startedAt: T0 - 10 * DAY, config: RECORD });
  await appendEvents(db, 'rec', events);
  await completeRun(db, 'rec', RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  return (await createRouteFromRun(db, { name: 'Riverside Loop', runId: 'rec', geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary })).id;
}

/** A run of yours on the route, as the RunController stores it: `events` measured there against the reference. */
async function routeRun(routeId: string, id: string, events: SessionEvent[], o: { source?: 'gps' | 'simulated'; autoPause?: boolean } = {}) {
  const route = (await getRoute(db, routeId))!;
  const reference = (await getRun(db, route.referenceRunId))!.summary!.route!.profile;
  const config: PersistedRunConfig = {
    mode: 'route',
    routeId,
    referenceRunId: route.referenceRunId,
    targetFinishSec: 600,
    primary: 'ghost',
    checkpointInterval: null,
    source: o.source ?? 'gps',
    autoPause: o.autoPause ?? false,
  };
  const startedAt = (events[0] as { t: number }).t;
  await createActiveRun(db, { id, startedAt, config });
  await appendEvents(db, id, events);
  await completeRun(db, id, computeRunProfile(route.geometry, route.climbs, reference, events, { autoPause: o.autoPause }), routeId);
}

const keys = (o: object) => Object.keys(o).sort();

describe('buildGhostFile', () => {
  it('holds the run, its route and the name, and none of its notes, effort or target', async () => {
    const routeId = await riverside();
    await setTarget(db, routeId, { kind: 'improvementSeconds', seconds: 30 }, 'both');
    await routeRun(routeId, 'run1', toEvents(simulateRun(LOOP, { speed: () => 3.1, startMs: T0, seed: 4 }).fixes, { pauses: [{ fromMs: T0 + 200_000, toMs: T0 + 230_000 }] }));
    await updateRunNotes(db, 'run1', { effort: 7, note: 'Windy by the weir, secret pond' });
    const run = (await getRun(db, 'run1'))!;
    expect(canSendRun(run)).toBe(true);

    const { text, fileName } = await buildGhostFile(db, 'run1', '  Lex  ');
    expect(fileName).toBe(ghostFileName('Lex', 'Riverside Loop', run.distance!, run.startedAt));
    expect(fileName).toBe('Lex’s ghost – Riverside Loop.ghostpace');
    expect(text).not.toMatch(/weir|secret|effort|note|target|primary|reference|checkpoint|summary/i);
    const json = JSON.parse(text);
    expect(keys(json)).toEqual(['format', 'route', 'run', 'sender', 'version']);
    expect(keys(json.run)).toEqual(['autoPause', 'events', 'finishSec', 'id', 'simulated', 'startedAt']);
    expect(json).toMatchObject({ format: 'ghostpace.ghost', version: 1, sender: 'Lex', run: { id: 'run1', startedAt: run.startedAt, autoPause: false, simulated: false } });
    expect(json.run.events).toEqual(await getRunEvents(db, 'run1'));
    expect(json.run.finishSec).toBeCloseTo(run.finishSec!, 6);
    expect(json.route.name).toBe('Riverside Loop');
    expect(json.route.geometry).toEqual((await getRoute(db, routeId))!.geometry);

    // a friend's phone opens it, and finds its route and its time
    const parsed = parseGhostFile(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.ghost.route?.name).toBe('Riverside Loop');
      expect(parsed.ownFit?.finishSec).toBeCloseTo(run.finishSec!, 0);
    }
  });

  it('a run that didn’t complete its route, and a recording, have no route', async () => {
    const routeId = await riverside();
    const fixes = simulateRun(LOOP, { speed: () => 3.1, startMs: T0, seed: 4 }).fixes;
    await routeRun(routeId, 'short', toEvents(fixes.slice(0, Math.floor(fixes.length / 2))), { source: 'simulated', autoPause: true });
    expect((await getRun(db, 'short'))!.summary!.route!.completed).toBe(false);
    const short = JSON.parse((await buildGhostFile(db, 'short', 'Lex')).text);
    expect(short.route).toBeNull();
    expect(short.run).toMatchObject({ simulated: true, autoPause: true });
    expect(short.run.finishSec).toBeCloseTo(RunSession.replay({ mode: 'record', autoPause: true }, await getRunEvents(db, 'short')).summary().runSec, 6);
    expect(parseGhostFile(JSON.stringify(short)).ok).toBe(true);

    // a recording not saved as a route
    const events = toEvents(simulateRun(LOOP, { speed: () => 3, startMs: T0 + DAY, seed: 8 }).fixes);
    await createActiveRun(db, { id: 'loose', startedAt: T0 + DAY, config: RECORD });
    await appendEvents(db, 'loose', events);
    await completeRun(db, 'loose', RunSession.replay({ mode: 'record' }, events).summary());
    const loose = await buildGhostFile(db, 'loose', 'Lex');
    expect(JSON.parse(loose.text).route).toBeNull();
    expect(loose.fileName).toMatch(/^Lex’s ghost – \d+\.\d\d km, \d+ [A-Z][a-z]{2}\.ghostpace$/);
  });

  it('only your own completed runs can be sent: not sample runs, friends’ ghosts or a run still going', async () => {
    const routeId = await riverside();
    await createActiveRun(db, { id: 'sample', startedAt: T0, config: RECORD, isSample: true });
    const events = toEvents(simulateRun(LOOP, { speed: () => 3, startMs: T0, seed: 8 }).fixes);
    await appendEvents(db, 'sample', events);
    await completeRun(db, 'sample', RunSession.replay({ mode: 'record' }, events).summary());
    expect(canSendRun((await getRun(db, 'sample'))!)).toBe(false);
    await expect(buildGhostFile(db, 'sample', 'Lex')).rejects.toThrow();

    const sam = parsedGhost(ghostText({ shape: LOOP, startMs: T0, seed: 21 }), Date.now());
    await addGhost(db, additionFor(sam, [(await getRoute(db, routeId))!]));
    const friendRows = await listRuns(db, { friends: 'only' });
    expect(friendRows.length).toBeGreaterThan(0);
    for (const r of friendRows) expect(canSendRun(r)).toBe(false);
    await expect(buildGhostFile(db, friendRows[0].id, 'Lex')).rejects.toThrow();

    await createActiveRun(db, { id: 'going', startedAt: T0 + DAY, config: RECORD });
    expect(canSendRun((await getRun(db, 'going'))!)).toBe(false);
    await expect(buildGhostFile(db, 'nothing', 'Lex')).rejects.toThrow();
  });

  it('a run sent and opened again here is your own', async () => {
    const routeId = await riverside();
    await routeRun(routeId, 'run1', toEvents(simulateRun(LOOP, { speed: () => 3.1, startMs: T0, seed: 4 }).fixes));
    const { text } = await buildGhostFile(db, 'run1', 'Lex');
    expect(await planImport(db, text)).toEqual({ kind: 'own', runId: 'run1' });
  });
});
