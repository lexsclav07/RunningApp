/** @jest-environment node */
/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RunSession, buildRouteFromRecording, computeRunProfile, makeRoute, simulateRun, toEvents } from '@/core';

import {
  addGhost,
  appendEvents,
  completeRun,
  createActiveRun,
  createRouteFromRun,
  exportBackup,
  getGhost,
  getRun,
  getRunEvents,
  importBackup,
  listFriends,
  listGhosts,
  listRoutes,
  listRuns,
  parseBackup,
  writeBackup,
  type PersistedRunConfig,
  type RouteRecord,
  type SqlDb,
} from '..';
import { additionFor, ghostText, parsedGhost } from '../testing/ghost-fixtures';
import { openNodeDb } from '../testing/node-sqlite';

/**
 * Backups, version 2: the friends travel in the header line, and their ghosts as runs with source
 * 'friend'. Restoring only adds; a friend already here (the same name sent) takes the backup's rows.
 */
const T0 = 1_800_000_000_000;
const DAY = 86_400_000;
const NOW = T0 + 30 * DAY;
const EXPORTED_AT = NOW + DAY;
const SHAPE = makeRoute('loop', { length: 1200 });
const FAR = makeRoute('outAndBack', { length: 1600, origin: { lat: 51.5, lon: -0.12 } });

const RECORD: PersistedRunConfig = {
  mode: 'record',
  routeId: null,
  referenceRunId: null,
  targetFinishSec: null,
  primary: 'baseline',
  checkpointInterval: null,
  source: 'gps',
};

/** Sam's run of your loop, and his run on a canal path far away. */
const samLoop = parsedGhost(ghostText({ shape: SHAPE, startMs: T0 + 2 * DAY, seed: 41, id: 'sam-loop', routeName: 'Sam’s Loop', speed: 3.6 }), NOW);
const samCanal = parsedGhost(ghostText({ shape: FAR, startMs: T0 + 3 * DAY, seed: 42, id: 'sam-canal', routeName: 'Canal Path' }), NOW);

let dir: string;
let db: SqlDb;
let mine: RouteRecord;

async function other(): Promise<SqlDb> {
  return openNodeDb(join(dir, `other-${Math.random()}.db`));
}

/** On `target`: your loop, Sam's two ghosts (one placed on your loop, one added as a route), and your race against him. */
async function seed(target: SqlDb): Promise<RouteRecord> {
  const events = toEvents(simulateRun(SHAPE, { speed: () => 3, startMs: T0, seed: 1 }).fixes);
  await createActiveRun(target, { id: 'rec', startedAt: T0, config: RECORD });
  await appendEvents(target, 'rec', events);
  await completeRun(target, 'rec', RunSession.replay({ mode: 'record' }, events).summary());
  const built = buildRouteFromRecording(events);
  const route = await createRouteFromRun(target, { name: 'Riverside', runId: 'rec', geometry: built.geometry, climbs: built.climbs, profileSummary: built.summary });
  await addGhost(target, additionFor(samLoop, [route]), NOW);
  await addGhost(target, additionFor(samCanal, [route], { addRoute: true }), NOW);
  const ghost = (await getGhost(target, 'sam-loop'))!;
  const placement = (await getRun(target, ghost.placements[0].runId))!;
  const race = toEvents(simulateRun(SHAPE, { speed: () => 3.3, startMs: NOW + DAY / 2, seed: 2 }).fixes);
  const config: PersistedRunConfig = {
    ...RECORD,
    mode: 'route',
    routeId: route.id,
    referenceRunId: placement.id,
    opponent: 'friend',
    friend: { ghostId: 'sam-loop', friendId: ghost.friendId, name: 'Sam', finishSec: placement.finishSec!, distance: route.geometry.length, simulated: false },
  };
  await createActiveRun(target, { id: 'vs-sam', startedAt: NOW + DAY / 2, config });
  await appendEvents(target, 'vs-sam', race);
  await completeRun(target, 'vs-sam', computeRunProfile(route.geometry, route.climbs, placement.summary!.route!.profile, race), route.id);
  return route;
}

async function text(source: SqlDb = db): Promise<string> {
  const chunks: string[] = [];
  await writeBackup(source, async (c) => void chunks.push(c), EXPORTED_AT);
  return chunks.join('');
}

/** Everything a backup restores, as the app reads it. */
async function contents(target: SqlDb) {
  const runs = await listRuns(target, { friends: 'include' });
  return {
    friends: await listFriends(target),
    routes: await listRoutes(target),
    runs,
    ghosts: await listGhosts(target),
    events: await Promise.all(runs.map((r) => getRunEvents(target, r.id))),
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ghostpace-backup-'));
  db = await openNodeDb(join(dir, 'test.db'));
  mine = await seed(db);
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(dir, { recursive: true, force: true });
});

describe('backups, version 2', () => {
  it('v2 round trip with friends, home and placement rows, and a route made from a ghost', async () => {
    const backup = await text();
    const lines = backup.split('\n');
    const [friend] = await listFriends(db);
    expect(lines[0]).toBe(`{"version":2,"exportedAt":${EXPORTED_AT},"friends":[${JSON.stringify(friend)}],"routes":[`);
    const parsed = parseBackup(backup);
    expect(parsed).toEqual(await exportBackup(db, EXPORTED_AT));
    expect(parsed.version).toBe(2);
    expect(parsed.friends).toEqual([friend]);
    expect(parsed.runs.filter((r) => r.source === 'friend')).toHaveLength(4); // 2 homes, 1 on your loop, 1 on Canal Path
    const fresh = await other();
    expect(await importBackup(fresh, parsed)).toEqual({ routes: 2, runs: 6, alreadyHere: 0, incomplete: 0 });
    expect(await contents(fresh)).toEqual(await contents(db));
    expect((await listRoutes(fresh)).find((r) => r.name === 'Canal Path')).toMatchObject({ fromFriend: 'Sam', friendGhosts: 1 });
    // restoring twice adds nothing
    expect(await importBackup(fresh, parseBackup(backup))).toEqual({ routes: 0, runs: 0, alreadyHere: 8, incomplete: 0 });
    expect(await listFriends(fresh)).toEqual([friend]);
    await fresh.closeAsync();
  });

  it('v1 files still restore', async () => {
    const plain = await other();
    const events = toEvents(simulateRun(SHAPE, { speed: () => 3, startMs: T0, seed: 5 }).fixes);
    await createActiveRun(plain, { id: 'old', startedAt: T0, config: RECORD });
    await appendEvents(plain, 'old', events);
    await completeRun(plain, 'old', RunSession.replay({ mode: 'record' }, events).summary());
    const v2 = await exportBackup(plain, EXPORTED_AT);
    // as version 1 wrote it: no friends, and runs without the friend fields
    const v1 = { version: 1, exportedAt: EXPORTED_AT, routes: v2.routes, runs: v2.runs.map(({ friendId: _f, ghostId: _g, ...r }) => r) };
    const streamed = [`{"version":1,"exportedAt":${EXPORTED_AT},"routes":[`, '],"runs":[', ...v1.runs.map((r) => JSON.stringify(r)), ']}'].join('\n');
    for (const file of [JSON.stringify(v1), streamed]) {
      const parsed = parseBackup(file);
      expect(parsed.friends).toEqual([]);
      const fresh = await other();
      expect(await importBackup(fresh, parsed)).toEqual({ routes: 0, runs: 1, alreadyHere: 0, incomplete: 0 });
      expect(await getRun(fresh, 'old')).toEqual(await getRun(plain, 'old'));
      expect(await getRun(fresh, 'old')).toMatchObject({ friendId: null, ghostId: null });
      await fresh.closeAsync();
    }
    await plain.closeAsync();
  });

  it('friends merge by sent_key, and a ghost already here isn’t added again', async () => {
    // the other phone received Sam's loop ghost itself, so it knows Sam under another id
    const phone = await other();
    await addGhost(phone, additionFor(samLoop, []), NOW);
    const [here] = await listFriends(phone);
    const [there] = await listFriends(db);
    expect(here.id).not.toBe(there.id);
    expect(here.sentKey).toBe(there.sentKey);
    const homeBefore = (await getGhost(phone, 'sam-loop'))!.homeRunId;
    await importBackup(phone, parseBackup(await text()));
    expect(await listFriends(phone)).toEqual([here]);
    const friendRows = await listRuns(phone, { friends: 'only' });
    expect(friendRows.every((r) => r.friendId === here.id)).toBe(true);
    // one home row per ghost: the phone's own stays
    expect(friendRows.filter((r) => r.ghostId === 'sam-loop' && r.routeId === null).map((r) => r.id)).toEqual([homeBefore]);
    expect((await listGhosts(phone)).map((g) => g.ghostId).sort()).toEqual(['sam-canal', 'sam-loop']);
    // your race against Sam points at the friend on this phone
    expect((await getRun(phone, 'vs-sam'))?.config.friend?.friendId).toBe(here.id);
    await phone.closeAsync();
  });

  it('a newer version is refused as newer, not as damaged', async () => {
    const backup = await text();
    expect(() => parseBackup(backup.replace('{"version":2,', '{"version":3,'))).toThrow(
      'This backup comes from a newer version of Ghost Pace. Update the app, then try again.',
    );
    const whole = JSON.stringify({ ...(await exportBackup(db, EXPORTED_AT)), version: 3 });
    expect(() => parseBackup(whole)).toThrow(/newer version/);
  });

  describe('a malformed friend or friend row is damaged', () => {
    const damaged: [string, (d: any) => void][] = [
      ['a friend without an id', (d) => delete d.friends[0].id],
      ['a friend whose name is a number', (d) => (d.friends[0].name = 7)],
      ['friends that are not a list', (d) => (d.friends = { sam: 1 })],
      ['a friend row without its ghost', (d) => (d.runs.find((r: any) => r.source === 'friend').ghostId = null)],
      ['a friend row without its friend', (d) => delete d.runs.find((r: any) => r.source === 'friend').friendId],
      ['your run with a ghost id', (d) => (d.runs.find((r: any) => r.source === 'gps').ghostId = 'x')],
      ['an unknown source', (d) => (d.runs[0].source = 'friends')],
      ['an unknown mode', (d) => (d.runs[0].mode = 'anywhere')],
      ['a race whose friend has a text time', (d) => (d.runs.find((r: any) => r.config.friend).config.friend.finishSec = '23:58')],
      ['a race whose friend has no name', (d) => delete d.runs.find((r: any) => r.config.friend).config.friend.name],
    ];
    it.each(damaged)('%s', async (_label, edit) => {
      const data = JSON.parse(JSON.stringify(await exportBackup(db, EXPORTED_AT)));
      edit(data);
      expect(() => parseBackup(JSON.stringify(data))).toThrow('This backup is damaged and can’t be restored.');
    });

    it('while distance races, and runs without the friend fields, are fine', async () => {
      const data = JSON.parse(JSON.stringify(await exportBackup(db, EXPORTED_AT)));
      const race = data.runs.find((r: any) => r.id === 'vs-sam');
      race.mode = 'distance';
      race.config.mode = 'distance';
      race.routeId = null;
      const own = data.runs.find((r: any) => r.id === 'rec');
      delete own.friendId;
      delete own.ghostId;
      expect(parseBackup(JSON.stringify(data)).runs).toHaveLength(data.runs.length);
    });
  });

  it('keeps the route of yours its ghost is placed on', async () => {
    const fresh = await other();
    await importBackup(fresh, parseBackup(await text()));
    expect((await getGhost(fresh, 'sam-loop'))?.placements.map((p) => p.routeId)).toEqual([mine.id]);
    await fresh.closeAsync();
  });
});
